import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Readable, Writable } from "node:stream";
import puppeteer, {
  type Browser,
  type ConnectionTransport,
  type Page,
} from "puppeteer-core";
import {
  obtenerRutaSesion,
  redondearEuros,
  textoIndicaSubasta,
  type Listing,
  type Mercado,
  type ModoNavegador,
  type SearchQuery,
} from "../core/index.js";
import {
  identificarAnuncio,
  MERCADOS_REGISTRY,
  paginaRinde,
  saltarTarea,
  type AnuncioIdentificado,
  type ControlRendimiento,
  type TareaBusqueda,
} from "../markets/registry.js";
import {
  decodificarEntidadesHtml,
  normalizarUrlImagenHttps,
  parsearDetalleCashConverters,
  parsearDetalleMilanuncios,
  parsearHtmlCashConverters,
  parsearHtmlMilanuncios,
} from "../markets/parsers.js";
import {
  fechaIso,
  fusionarAnunciosJsonDom,
  iniciarCapturaJsonPasiva,
  type CapturaJsonPasiva,
  type PaginaObservable,
} from "./json-pasivo.js";
import {
  claveEnfriamientoInspeccion,
  enfriamientoRestante,
  esperarTurno,
  POLITICA_RITMO,
  registrarBloqueo,
} from "../markets/ritmo.js";

export {
  clasificarRespuestaBusqueda,
  extraerItemsVintedDeHtml,
  fusionarAnunciosJsonDom,
  iniciarCapturaJsonPasiva,
  mapearEstadoWallapop,
  parsearRespuestaJsonVinted,
  parsearRespuestaJsonWallapop,
  type CapturaJsonPasiva,
  type PaginaObservable,
  type RespuestaObservada,
} from "./json-pasivo.js";

const TIMEOUT_NAVEGADOR_MS = 15_000;
const ESPERA_RENDER_MS = 4_500;
const PAUSA_ENTRE_PAGINAS_MS = 900;

export type ModoNavegadorEfectivo = "headless" | "minimizado" | "visible";

export interface InfoNavegadorSistema {
  disponible: boolean;
  ejecutable: string | null;
  navegador: string | null;
}

export interface ResultadoBloqueoNavegador {
  bloqueado: boolean;
  motivo: string | null;
}

export interface OpcionesPaginaNavegador {
  timeoutMs?: number;
  esperarSelector?: string;
  esperaExtraMs?: number;
  bloquearImagenes?: boolean;
  modo?: ModoNavegadorEfectivo;
}

export interface ResultadoPaginaNavegador {
  ok: boolean;
  bloqueado: boolean;
  status: number | null;
  urlFinal: string;
  titulo: string;
  html: string;
  error: string | null;
  latencia_ms: number;
  modo_usado: ModoNavegadorEfectivo | null;
}

export interface ResultadoBusquedaNavegador {
  mercado: Mercado;
  fuente_datos: "navegador";
  estado: "ok" | "bloqueado" | "error";
  url_consultada: string;
  anuncios: Listing[];
  error: string | null;
  http_status: number | null;
  latencia_ms: number;
  /** Cargas de página realizadas (paginación + pasadas extra). */
  peticiones?: number;
  /** Pasadas realmente ejecutadas (en `auto` se omiten las que ya no rinden). */
  pasadas_ejecutadas?: string[];
  /** Comprobaciones JS sin CAPTCHA que el navegador completó solo (antes contaban como bloqueo). */
  retos_superados?: number;
  /**
   * Lectura pasiva del JSON que el navegador ya recibió (Wallapop y Vinted): respuestas
   * útiles leídas y anuncios distintos que traían. `0` = se usó solo el parser DOM.
   */
  json_pasivo?: { respuestas: number; anuncios: number };
}

export interface ResultadoInspeccionNavegador {
  ok: boolean;
  estado: "ok" | "bloqueado" | "error";
  anuncio: Listing | null;
  error: string | null;
  http_status: number | null;
  latencia_ms: number;
  modo_usado: ModoNavegadorEfectivo | null;
  /** Desglose textual del envío confirmado en la ficha (p. ej. punto de recogida vs domicilio). */
  envio_detalle?: string | null;
}

/**
 * Resuelve el modo efectivo de navegador (`headless`, `minimizado` o `visible`):
 * - Si el usuario pide un modo explícito distinto de `auto`, lo respeta.
 * - En `auto`:
 *   1. Respeta `MERCADILLO_NAVEGADOR_MODO` si está definido (`headless|minimizado|visible`).
 *   2. En Linux sin entorno gráfico (`!DISPLAY && !WAYLAND_DISPLAY`), usa `headless`.
 *   3. Si se consulta Wallapop o eBay en escritorio, usa `minimizado` (ventana minimizada vía CDP).
 *   4. Si solo se consulta Vinted (u otros sin requisito headed), usa `headless` silencioso.
 */
export function resolverModoNavegador(
  modoSolicitado: ModoNavegador | undefined,
  mercados: readonly Mercado[],
  opciones?: {
    platform?: NodeJS.Platform;
    env?: NodeJS.ProcessEnv;
  },
): ModoNavegadorEfectivo {
  const platform = opciones?.platform ?? process.platform;
  const env = opciones?.env ?? process.env;
  const sinGuiLinux =
    platform === "linux" && !env.DISPLAY && !env.WAYLAND_DISPLAY;

  if (
    modoSolicitado === "headless" ||
    modoSolicitado === "minimizado" ||
    modoSolicitado === "visible"
  ) {
    if (sinGuiLinux && modoSolicitado !== "headless") {
      return "headless";
    }
    return modoSolicitado;
  }

  const envModo = env.MERCADILLO_NAVEGADOR_MODO?.trim().toLowerCase();
  if (
    envModo === "headless" ||
    envModo === "minimizado" ||
    envModo === "visible"
  ) {
    if (sinGuiLinux && envModo !== "headless") return "headless";
    return envModo;
  }

  if (sinGuiLinux) return "headless";

  const requiereMinimizado = mercados.some(
    (m) => m === "wallapop" || m === "ebay",
  );
  return requiereMinimizado ? "minimizado" : "headless";
}

export function inferirNombreNavegador(ruta: string): string {
  const lower = ruta.toLowerCase();
  if (
    lower.includes("msedge") ||
    lower.includes("microsoft edge") ||
    lower.includes("microsoft-edge") ||
    lower.includes("microsoft.edge")
  ) {
    return "Microsoft Edge";
  }
  if (lower.includes("brave")) return "Brave";
  if (lower.includes("chromium")) return "Chromium";
  if (lower.includes("chrome")) return "Google Chrome";
  return path.basename(ruta);
}

export function candidatosNavegadorSistema(opciones?: {
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  homedir?: string;
}): string[] {
  const plataforma = opciones?.platform ?? process.platform;
  const env = opciones?.env ?? process.env;
  if (plataforma === "win32") {
    const localAppData = env.LOCALAPPDATA ?? "";
    const programFiles = env.PROGRAMFILES ?? "C:\\Program Files";
    const programFilesX86 =
      env["PROGRAMFILES(X86)"] ?? "C:\\Program Files (x86)";
    return [
      path.join(programFiles, "Google", "Chrome", "Application", "chrome.exe"),
      path.join(programFilesX86, "Google", "Chrome", "Application", "chrome.exe"),
      localAppData
        ? path.join(localAppData, "Google", "Chrome", "Application", "chrome.exe")
        : "",
      path.join(programFilesX86, "Microsoft", "Edge", "Application", "msedge.exe"),
      path.join(programFiles, "Microsoft", "Edge", "Application", "msedge.exe"),
      localAppData
        ? path.join(localAppData, "Microsoft", "Edge", "Application", "msedge.exe")
        : "",
      localAppData
        ? path.join(
            localAppData,
            "BraveSoftware",
            "Brave-Browser",
            "Application",
            "brave.exe",
          )
        : "",
      path.join(
        programFiles,
        "BraveSoftware",
        "Brave-Browser",
        "Application",
        "brave.exe",
      ),
    ].filter(Boolean);
  }

  const home = (opciones?.homedir ?? os.homedir()).replace(/\/$/, "");

  if (plataforma === "darwin") {
    const apps = [
      "Google Chrome.app/Contents/MacOS/Google Chrome",
      "Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
      "Chromium.app/Contents/MacOS/Chromium",
      "Brave Browser.app/Contents/MacOS/Brave Browser",
    ];
    return [
      ...apps.map((app) => `/Applications/${app}`),
      ...(home ? apps.map((app) => `${home}/Applications/${app}`) : []),
    ];
  }

  const rutas = [
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/usr/bin/microsoft-edge",
    "/usr/bin/microsoft-edge-stable",
    "/usr/bin/brave-browser",
    "/usr/bin/brave-browser-stable",
    "/snap/bin/chromium",
    "/snap/bin/brave",
    "/var/lib/flatpak/exports/bin/com.google.Chrome",
    "/var/lib/flatpak/exports/bin/org.chromium.Chromium",
    "/var/lib/flatpak/exports/bin/com.microsoft.Edge",
    "/var/lib/flatpak/exports/bin/com.brave.Browser",
  ];
  if (home) {
    rutas.push(
      `${home}/.local/share/flatpak/exports/bin/com.google.Chrome`,
      `${home}/.local/share/flatpak/exports/bin/org.chromium.Chromium`,
      `${home}/.local/share/flatpak/exports/bin/com.microsoft.Edge`,
      `${home}/.local/share/flatpak/exports/bin/com.brave.Browser`,
    );
  }
  return rutas;
}

/**
 * Flags base de Chromium adaptados al sistema operativo:
 * - Windows: sin cambios (flags estándar).
 * - macOS: añade `--use-mock-keychain` para evitar el popup del Llavero en perfiles efímeros.
 * - Linux: añade `--password-store=basic` (evita popups de Keyring/KWallet) y `--no-sandbox`
 *   solo cuando corre como `root` (p. ej. contenedores Docker).
 */
export function argumentosNavegadorSistema(opciones?: {
  platform?: NodeJS.Platform;
  isRoot?: boolean;
}): string[] {
  const plataforma = opciones?.platform ?? process.platform;
  const args = [
    "--lang=es-ES",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-extensions",
  ];

  if (plataforma === "darwin") {
    args.push("--use-mock-keychain");
  } else if (plataforma === "linux") {
    args.push("--password-store=basic");
    const isRoot =
      opciones?.isRoot ??
      (typeof process.getuid === "function" && process.getuid() === 0);
    if (isRoot) {
      args.push("--no-sandbox", "--disable-setuid-sandbox");
    }
  }

  return args;
}

/**
 * Elige dónde crear el perfil temporal `--user-data-dir`:
 * - En Windows, macOS y Linux nativo: `os.tmpdir()`.
 * - En Linux con Snap (`/snap/bin/<app>`) o Flatpak (`.../flatpak/exports/bin/<appId>`):
 *   usa un directorio accesible desde el sandbox del paquete, ya que `/tmp` del host está aislado.
 */
export function directorioBasePerfilTemporal(
  ejecutable: string,
  opciones?: {
    platform?: NodeJS.Platform;
    homedir?: string;
    tmpdir?: string;
  },
): string {
  const plataforma = opciones?.platform ?? process.platform;
  const tmpdir = opciones?.tmpdir ?? os.tmpdir();
  if (plataforma !== "linux") return tmpdir;

  const home = (opciones?.homedir ?? os.homedir()).replace(/\/$/, "");
  if (!home) return tmpdir;

  const snapMatch = ejecutable.match(/^\/snap\/bin\/([A-Za-z0-9_.-]+)$/);
  if (snapMatch?.[1]) {
    return `${home}/snap/${snapMatch[1]}/common`;
  }

  const flatpakMatch = ejecutable.match(
    /\/flatpak\/exports\/bin\/([A-Za-z0-9_.-]+)$/,
  );
  if (flatpakMatch?.[1]) {
    return `${home}/.var/app/${flatpakMatch[1]}/cache`;
  }

  return tmpdir;
}

/**
 * Detecta un navegador Chromium ya instalado en el sistema (Chrome, Edge,
 * Chromium o Brave) o la ruta configurada en `MERCADILLO_BROWSER_PATH`.
 * No descarga ningún binario.
 */
export function detectarNavegadorSistema(): InfoNavegadorSistema {
  const override = process.env.MERCADILLO_BROWSER_PATH?.trim();
  if (override) {
    if (fs.existsSync(override)) {
      return {
        disponible: true,
        ejecutable: override,
        navegador: inferirNombreNavegador(override),
      };
    }
    return { disponible: false, ejecutable: null, navegador: null };
  }

  for (const ruta of candidatosNavegadorSistema()) {
    try {
      if (fs.existsSync(ruta)) {
        return {
          disponible: true,
          ejecutable: ruta,
          navegador: inferirNombreNavegador(ruta),
        };
      }
    } catch {
      // Ignora rutas inaccesibles
    }
  }

  return { disponible: false, ejecutable: null, navegador: null };
}

/**
 * Detecta con honestidad bloqueos HTTP (403/429/503), muros de verificación
 * (Cloudflare, CloudFront, DataDome, CAPTCHA) o muros de inicio de sesión.
 * Nunca intenta evadir ni resolver retos.
 */
export function detectarBloqueoNavegador(
  status: number | null,
  title: string,
  html: string,
): ResultadoBloqueoNavegador {
  if (status === 403 || status === 429 || status === 503) {
    return {
      bloqueado: true,
      motivo: `La plataforma bloqueó el acceso automatizado (HTTP ${status}).`,
    };
  }

  const tituloNorm = (title || "").trim();
  if (
    /pardon our interruption|just a moment|un momento|attention required|access denied|the request could not be satisfied|error page\s*\|\s*ebay|verify you are human|are you a human|checking your browser|comprobaci[oó]n del navegador|bot protection|unusual traffic|security measure/i.test(
      tituloNorm,
    )
  ) {
    return {
      bloqueado: true,
      motivo: `La plataforma mostró una página de verificación o bloqueo ("${tituloNorm.slice(0, 80)}").`,
    };
  }

  const muestra = (html || "").slice(0, 25_000);
  if (
    /verificaci[oó]n de seguridad en curso|comprobaci[oó]n del navegador antes de acceder|cf-turnstile|challenge-platform|captcha-delivery|geo\.captcha-delivery|distil_r_captcha|_incapsula_resource|the request could not be satisfied|pardon our interruption|something went wrong on our end/i.test(
      muestra,
    )
  ) {
    return {
      bloqueado: true,
      motivo:
        "La plataforma mostró una verificación de seguridad o bloqueo temporal.",
    };
  }

  return { bloqueado: false, motivo: null };
}

/**
 * CAPTCHA o reto interactivo (GeeTest, hCaptcha, reCAPTCHA, Turnstile, DataDome…).
 * Si aparece, Mercadillo se detiene: nunca lo resuelve ni interactúa con él.
 */
export function tieneCaptchaInteractivo(html: string): boolean {
  return /geetest|hcaptcha|g-recaptcha|recaptcha\/api|captcha-box|cf-turnstile|captcha-delivery|px-captcha/i.test(
    (html || "").slice(0, 120_000),
  );
}

/** Tiempo máximo que se deja al navegador completar por sí solo un reto JS sin CAPTCHA. */
export const ESPERA_RETO_AUTOMATICO_MS = 12_000;

export interface ResultadoNavegacion {
  status: number | null;
  titulo: string;
  html: string;
  bloqueo: ResultadoBloqueoNavegador;
  /** El navegador pasó solo una comprobación JS (p. ej. /splashui/challenge de eBay). */
  reto_automatico: boolean;
  ms_reto: number;
}

/**
 * Navega y, si la plataforma muestra una comprobación del navegador **sin CAPTCHA**
 * (HTTP 200, p. ej. «Disculpa la interrupción…» de eBay), deja que el propio
 * navegador la complete como haría con cualquier persona: solo espera, sin clics
 * ni scripts. Si hay CAPTCHA o un HTTP 403/429/503, devuelve el bloqueo al momento.
 */
export async function navegarConEsperaDeReto(
  page: Page,
  url: string,
  timeoutMs = TIMEOUT_NAVEGADOR_MS,
  esperaRetoMs = ESPERA_RETO_AUTOMATICO_MS,
): Promise<ResultadoNavegacion> {
  const res = await page.goto(url, { waitUntil: "domcontentloaded", timeout: timeoutMs });
  const status = res?.status() ?? null;
  let titulo = await page.title().catch(() => "");
  let html = await page.content().catch(() => "");
  let bloqueo = detectarBloqueoNavegador(status, titulo, html);
  if (!bloqueo.bloqueado || status !== 200 || tieneCaptchaInteractivo(html)) {
    return { status, titulo, html, bloqueo, reto_automatico: false, ms_reto: 0 };
  }

  const inicio = Date.now();
  while (Date.now() - inicio < esperaRetoMs) {
    await new Promise((r) => setTimeout(r, 500));
    titulo = await page.title().catch(() => "");
    html = await page.content().catch(() => "");
    if (tieneCaptchaInteractivo(html)) break;
    // El reto redirige a la URL original: cuando ya no hay muro, la página real está cargando.
    if (titulo && !detectarBloqueoNavegador(status, titulo, html).bloqueado) {
      await page.waitForNetworkIdle({ idleTime: 300, timeout: 4_000 }).catch(() => {});
      titulo = await page.title().catch(() => titulo);
      html = await page.content().catch(() => html);
      bloqueo = detectarBloqueoNavegador(status, titulo, html);
      if (!bloqueo.bloqueado) {
        return { status, titulo, html, bloqueo, reto_automatico: true, ms_reto: Date.now() - inicio };
      }
    }
  }
  bloqueo = detectarBloqueoNavegador(status, titulo, html);
  return { status, titulo, html, bloqueo, reto_automatico: false, ms_reto: Date.now() - inicio };
}

function parsearPrecioTexto(txt: string | null | undefined): number | null {
  if (!txt) return null;
  const s = txt.replace(/\u00a0/g, " ");
  const m = s.match(
    /(?:€|\bEUR)\s*(\d{1,3}(?:[.\s]\d{3})+(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?)|(\d{1,3}(?:[.\s]\d{3})+(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?)\s*(?:€|EUR\b)/i,
  );
  const rawNum = m?.[1] ?? m?.[2];
  if (!rawNum) return null;
  let numStr = rawNum.replace(/\s+/g, "");
  if (numStr.includes(",") && numStr.includes(".")) {
    numStr = numStr.replace(/\./g, "").replace(",", ".");
  } else if (numStr.includes(",")) {
    numStr = numStr.replace(",", ".");
  } else if (/^\d{1,3}(?:\.\d{3})+$/.test(numStr)) {
    numStr = numStr.replace(/\./g, "");
  }
  const n = Number(numStr);
  return Number.isFinite(n) && n >= 0 && n <= 1_000_000
    ? redondearEuros(n)
    : null;
}

function limpiarTextoBreve(
  raw: string | null | undefined,
  max: number,
): string | null {
  if (!raw) return null;
  const limpio = decodificarEntidadesHtml(raw).replace(/\s+/g, " ").trim();
  return limpio ? limpio.slice(0, max) : null;
}

function normalizarImagenEbay(url: string): string {
  // Convierte imágenes s-l1600.jpg/s-l1200.jpg en s-l500.webp (~25-60 KB, bajo el límite de 180 KB de MCP)
  if (url.includes("ebayimg.com/images/g/")) {
    return url.replace(/\/s-l\d+\.(?:jpg|jpeg|png|webp)$/i, "/s-l500.webp");
  }
  return url;
}

/**
 * Navegadores lanzados sin ninguna ventana (`--no-startup-window`): sus páginas se
 * crean por CDP en una ventana nueva minimizada y en segundo plano, de modo que
 * Chrome nunca toma el foco del teclado ni pasa a primer plano en la barra de tareas.
 */
const navegadoresSinVentana = new WeakSet<Browser>();

/**
 * Transporte CDP por tuberías (`--remote-debugging-pipe`): mensajes JSON separados
 * por `\0` en los descriptores 3 (escritura) y 4 (lectura) del proceso de Chrome.
 * A diferencia del WebSocket, las tuberías se pueden `unref()`: un navegador ocioso
 * del pool nunca impide que Node termine.
 */
class TransportePipe implements ConnectionTransport {
  onmessage?: (message: string) => void;
  onclose?: () => void;
  #escritura: Writable;
  #pendiente: Buffer[] = [];
  #cerrado = false;

  constructor(escritura: Writable, lectura: Readable) {
    this.#escritura = escritura;
    lectura.on("data", (trozo: Buffer) => this.#recibir(trozo));
    lectura.on("close", () => this.onclose?.());
    lectura.on("error", () => {});
    escritura.on("error", () => {});
  }

  send(message: string): void {
    if (this.#cerrado) return;
    this.#escritura.write(message);
    this.#escritura.write("\0");
  }

  #recibir(trozo: Buffer): void {
    if (this.#cerrado) return;
    this.#pendiente.push(trozo);
    if (trozo.indexOf(0) === -1) return;
    const todo = Buffer.concat(this.#pendiente);
    let inicio = 0;
    let fin = todo.indexOf(0);
    while (fin !== -1) {
      const mensaje = todo.toString("utf8", inicio, fin);
      setImmediate(() => this.onmessage?.(mensaje));
      inicio = fin + 1;
      fin = todo.indexOf(0, inicio);
    }
    this.#pendiente = inicio >= todo.length ? [] : [todo.subarray(inicio)];
  }

  close(): void {
    this.#cerrado = true;
  }
}

/** Activa o suelta las referencias de un proceso hijo y sus tuberías en el bucle de eventos. */
function retenerProceso(proceso: ChildProcess | null | undefined, retener: boolean): void {
  if (!proceso) return;
  try {
    if (retener) proceso.ref();
    else proceso.unref();
  } catch {
    // Proceso ya terminado
  }
  for (const flujo of proceso.stdio ?? []) {
    const conRef = flujo as unknown as { ref?: () => void; unref?: () => void } | null;
    try {
      if (retener) conRef?.ref?.();
      else conRef?.unref?.();
    } catch {
      // Flujo ya cerrado
    }
  }
}

/**
 * Lanza Chrome/Edge con interfaz real (no headless: Wallapop y eBay bloquean el
 * modo headless) pero sin crear ninguna ventana, y conecta Puppeteer por CDP
 * a través de tuberías.
 */
async function lanzarSinVentana(
  ejecutable: string,
  userDataDir: string,
  baseArgs: string[],
): Promise<{ browser: Browser; proceso: ChildProcess }> {
  const proceso = spawn(
    ejecutable,
    [
      ...baseArgs,
      `--user-data-dir=${userDataDir}`,
      "--remote-debugging-pipe",
      "--no-startup-window",
      // La ventana minimizada no está visible: evita que Chrome congele la página.
      "--disable-backgrounding-occluded-windows",
      "--disable-renderer-backgrounding",
      "--disable-background-timer-throttling",
    ],
    { windowsHide: true, stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] },
  );
  let temporizador: NodeJS.Timeout | null = null;
  try {
    const escritura = proceso.stdio[3] as Writable | null;
    const lectura = proceso.stdio[4] as Readable | null;
    if (!escritura || !lectura) {
      throw new Error("Chrome no abrió las tuberías de DevTools.");
    }
    const fallo = new Promise<never>((_, reject) => {
      temporizador = setTimeout(
        () => reject(new Error("Chrome no respondió a DevTools a tiempo.")),
        15_000,
      );
      proceso.once("error", reject);
      proceso.once("exit", (code) =>
        reject(new Error(`Chrome terminó al arrancar (código ${code}).`)),
      );
    });
    // Evita un «unhandledRejection» si Chrome se cierra más tarde de forma normal.
    fallo.catch(() => {});
    const browser = await Promise.race([
      puppeteer.connect({
        transport: new TransportePipe(escritura, lectura),
        defaultViewport: { width: 1280, height: 900 },
      }),
      fallo,
    ]);
    navegadoresSinVentana.add(browser);
    return { browser, proceso };
  } catch (err) {
    try {
      proceso.kill();
    } catch {
      // El proceso puede no haber llegado a iniciarse (p. ej. EACCES)
    }
    throw err;
  } finally {
    if (temporizador) clearTimeout(temporizador);
  }
}

/**
 * Crea una página sin robar el foco cuando el navegador se lanzó sin ventana.
 * - Por defecto, en una ventana minimizada en segundo plano.
 * - `fueraDePantalla`: ventana normal colocada muy lejos del escritorio (sin foco).
 *   Una ventana minimizada deja la página «oculta» y Chrome no pinta fotogramas, así
 *   que el scroll infinito de Wallapop (IntersectionObserver) nunca carga más anuncios.
 */
async function nuevaPagina(
  browser: Browser,
  opciones?: { fueraDePantalla?: boolean },
): Promise<Page> {
  if (!navegadoresSinVentana.has(browser)) return browser.newPage();
  const sesion = await browser.target().createCDPSession();
  try {
    let targetId: string;
    try {
      ({ targetId } = (await sesion.send("Target.createTarget", {
        url: "about:blank",
        newWindow: true,
        background: true,
        ...(opciones?.fueraDePantalla
          ? { left: -32_000, top: -32_000, width: 1280, height: 900, windowState: "normal" }
          : { windowState: "minimized" }),
      } as never)) as { targetId: string });
    } catch {
      // Versiones antiguas de Chromium o compositores (p. ej. Wayland/macOS) que no admiten
      // `windowState` en Target.createTarget: reintenta sin ese campo y minimiza por CDP.
      try {
        ({ targetId } = (await sesion.send("Target.createTarget", {
          url: "about:blank",
          newWindow: true,
          background: true,
        } as never)) as { targetId: string });
        try {
          const { windowId } = (await sesion.send("Browser.getWindowForTarget", {
            targetId,
          })) as { windowId: number };
          await sesion.send("Browser.setWindowBounds", {
            windowId,
            bounds: { windowState: "minimized" },
          });
        } catch {
          // Si el gestor de ventanas ignora la minimización (p. ej. Wayland), seguimos igualmente.
        }
      } catch {
        return browser.newPage();
      }
    }
    const target = await browser.waitForTarget(
      (t) => (t as unknown as { _targetId?: string })._targetId === targetId,
      { timeout: 10_000 },
    );
    const page = await target.page();
    if (!page) throw new Error("No se pudo abrir la pestaña en segundo plano.");
    return page;
  } finally {
    await sesion.detach().catch(() => {});
  }
}

function crearDirectorioPerfilTemporal(ejecutable: string): string {
  const baseDir = directorioBasePerfilTemporal(ejecutable);
  if (baseDir !== os.tmpdir()) {
    try {
      fs.mkdirSync(baseDir, { recursive: true });
      return fs.mkdtempSync(path.join(baseDir, "mercadillo-browser-"));
    } catch {
      // Si no se puede crear en el directorio del paquete, cae a os.tmpdir().
    }
  }
  return fs.mkdtempSync(path.join(os.tmpdir(), "mercadillo-browser-"));
}

// ─── Navegador persistente compartido (pool de una instancia por proceso) ──────

/** Tiempo de inactividad por defecto antes de cerrar el navegador compartido. */
export const IDLE_NAVEGADOR_MS_DEFECTO = 120_000;

/**
 * Milisegundos que el navegador compartido sigue abierto sin uso
 * (`MERCADILLO_BROWSER_IDLE_MS`, 2 min por defecto). `0` desactiva la persistencia:
 * se cierra en cuanto termina la última llamada que lo usa.
 */
export function leerIdleNavegadorMs(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.MERCADILLO_BROWSER_IDLE_MS?.trim();
  if (!raw) return IDLE_NAVEGADOR_MS_DEFECTO;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : IDLE_NAVEGADOR_MS_DEFECTO;
}

export type PerfilNavegador =
  | { tipo: "persistente"; dir: string }
  | { tipo: "efimero" };

/**
 * Perfil aislado propio de Mercadillo (nunca el del usuario: sin cuentas ni sesiones).
 * - Por defecto: `browser-profile/` junto al archivo de sesión (respeta `MERCADILLO_SESSION_FILE`).
 * - `MERCADILLO_BROWSER_PROFILE=efimero|false`: perfil temporal que se borra al cerrar.
 * - `MERCADILLO_BROWSER_PROFILE=<ruta>`: otro directorio aislado.
 */
export function resolverPerfilNavegador(env: NodeJS.ProcessEnv = process.env): PerfilNavegador {
  const raw = env.MERCADILLO_BROWSER_PROFILE?.trim();
  if (raw && /^(efimero|efímero|temporal|false|0|no|off)$/i.test(raw)) {
    return { tipo: "efimero" };
  }
  if (raw && !/^(true|1|s[ií]|on|persistente)$/i.test(raw)) {
    return { tipo: "persistente", dir: path.resolve(raw) };
  }
  return {
    tipo: "persistente",
    dir: path.join(path.dirname(obtenerRutaSesion()), "browser-profile"),
  };
}

/**
 * ¿Sirve un navegador vivo en modo `vivo` para una llamada que pide `pedido`?
 * - Uno con interfaz (`minimizado`/`visible`) sirve para `headless` (Vinted tras Wallapop).
 * - Uno `visible` (depuración) sirve para `minimizado`.
 * - `headless` no sirve para modos con interfaz, ni `minimizado` para `visible`
 *   (quien pide `visible` quiere ver la ventana).
 */
export function modoNavegadorCompatible(
  vivo: ModoNavegadorEfectivo,
  pedido: ModoNavegadorEfectivo,
): boolean {
  if (vivo === pedido) return true;
  if (pedido === "headless") return true;
  if (pedido === "minimizado") return vivo === "visible";
  return false;
}

function procesoVivo(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException)?.code === "EPERM";
  }
}

const ARCHIVO_CERROJO_PERFIL = "mercadillo.lock";

/**
 * Detecta si otro proceso tiene abierto el perfil persistente: el cerrojo propio de
 * Mercadillo (`mercadillo.lock` con el PID) o el de Chrome (`lockfile` exclusivo en
 * Windows, `SingletonLock` → `host-PID` en Linux/macOS). Así nunca se le «pasa» la
 * línea de comandos a un Chrome ajeno (que abriría una ventana en el otro proceso).
 */
export function perfilNavegadorOcupado(
  dir: string,
  plataforma: NodeJS.Platform = process.platform,
): boolean {
  try {
    const pid = Number.parseInt(
      fs.readFileSync(path.join(dir, ARCHIVO_CERROJO_PERFIL), "utf8").trim(),
      10,
    );
    if (pid !== process.pid && procesoVivo(pid)) return true;
  } catch {
    // Sin cerrojo propio
  }
  if (plataforma === "win32") {
    const lockfile = path.join(dir, "lockfile");
    if (fs.existsSync(lockfile)) {
      try {
        fs.closeSync(fs.openSync(lockfile, "r+"));
      } catch (err) {
        const code = (err as NodeJS.ErrnoException)?.code;
        if (code === "EBUSY" || code === "EPERM" || code === "EACCES") return true;
      }
    }
  } else {
    try {
      const destino = fs.readlinkSync(path.join(dir, "SingletonLock"));
      const pid = Number.parseInt(destino.split("-").pop() ?? "", 10);
      if (procesoVivo(pid)) return true;
    } catch {
      // Sin cerrojo de Chrome
    }
  }
  return false;
}

/** Instancia de navegador lanzada (real o simulada en tests). */
export interface InstanciaNavegadorLanzada {
  browser: Browser;
  /** Modo real (puede ser `headless` si el modo con interfaz no pudo arrancar). */
  modo: ModoNavegadorEfectivo;
  /** Cierra el navegador de forma ordenada. */
  cerrar: () => Promise<void>;
  /** `true`: el navegador mantiene vivo el proceso de Node; `false`: no lo retiene. */
  retener: (retener: boolean) => void;
  /** Cierre síncrono de emergencia (evento `exit` de Node). */
  matar: () => void;
}

export type LanzadorNavegador = (opciones: {
  ejecutable: string;
  userDataDir: string;
  modo: ModoNavegadorEfectivo;
}) => Promise<InstanciaNavegadorLanzada>;

/** Lanzador real: Chrome/Edge del sistema por tuberías CDP. */
const lanzadorSistema: LanzadorNavegador = async ({ ejecutable, userDataDir, modo }) => {
  const baseArgs = [...argumentosNavegadorSistema(), "--hide-crash-restore-bubble"];

  const desdePuppeteer = (browser: Browser, modoReal: ModoNavegadorEfectivo): InstanciaNavegadorLanzada => ({
    browser,
    modo: modoReal,
    cerrar: () => cerrarNavegadorOrdenado(browser),
    retener: (si) => retenerProceso(browser.process(), si),
    matar: () => {
      try {
        browser.process()?.kill();
      } catch {
        // Ya terminó
      }
    },
  });

  const lanzarPuppeteer = async (headless: boolean): Promise<Browser> =>
    puppeteer.launch({
      executablePath: ejecutable,
      headless,
      userDataDir,
      pipe: true,
      // El pool gestiona las señales y el cierre (evita dobles `process.exit`).
      handleSIGINT: false,
      handleSIGTERM: false,
      handleSIGHUP: false,
      args: headless ? [...baseArgs, "--disable-gpu"] : baseArgs,
    });

  if (modo === "minimizado") {
    try {
      const { browser, proceso } = await lanzarSinVentana(ejecutable, userDataDir, baseArgs);
      return {
        browser,
        modo: "minimizado",
        cerrar: async () => {
          await cerrarNavegadorOrdenado(browser);
          if (proceso.exitCode === null && proceso.signalCode === null) {
            await Promise.race([
              new Promise<void>((r) => proceso.once("exit", () => r())),
              new Promise<void>((r) => setTimeout(r, 1_500)),
            ]);
            if (proceso.exitCode === null && proceso.signalCode === null) {
              try {
                proceso.kill();
              } catch {
                // Ya terminó
              }
            }
          }
        },
        retener: (si) => retenerProceso(proceso, si),
        matar: () => {
          try {
            proceso.kill();
          } catch {
            // Ya terminó
          }
        },
      };
    } catch {
      return desdePuppeteer(await lanzarPuppeteer(true), "headless");
    }
  }
  if (modo === "visible") {
    try {
      return desdePuppeteer(await lanzarPuppeteer(false), "visible");
    } catch {
      return desdePuppeteer(await lanzarPuppeteer(true), "headless");
    }
  }
  return desdePuppeteer(await lanzarPuppeteer(true), "headless");
};

let lanzadorActual: LanzadorNavegador = lanzadorSistema;

/**
 * Solo para tests: sustituye el lanzador real por uno simulado (`null` restaura el real).
 * Cierra antes cualquier navegador compartido abierto.
 */
export async function _configurarLanzadorNavegador(
  lanzador: LanzadorNavegador | null,
): Promise<void> {
  await cerrarNavegadorPersistente();
  lanzadorActual = lanzador ?? lanzadorSistema;
  metricasPool.arranques = 0;
  metricasPool.reutilizaciones = 0;
}

interface EntradaPool {
  inst: InstanciaNavegadorLanzada;
  /** Modo con el que se pidió el lanzamiento (el real puede haber caído a headless). */
  modoPedido: ModoNavegadorEfectivo;
  perfilPersistente: boolean;
  userDataDir: string;
  /** Llamadas que tienen pestañas trabajando ahora mismo. */
  enUso: number;
  temporizador: NodeJS.Timeout | null;
  cierre: Promise<void> | null;
}

let pool: EntradaPool | null = null;
let lanzamientoEnVuelo: Promise<EntradaPool> | null = null;
/** Navegadores de un solo uso (pool ocupado en un modo incompatible). */
const desechables = new Set<EntradaPool>();
const metricasPool = { arranques: 0, reutilizaciones: 0 };
let ganchosSalidaRegistrados = false;

export interface EstadoNavegadorPersistente {
  activo: boolean;
  modo: ModoNavegadorEfectivo | null;
  perfil_persistente: boolean;
  /** Chromes arrancados por este proceso. */
  arranques: number;
  /** Llamadas atendidas con un Chrome que ya estaba abierto. */
  reutilizaciones: number;
  en_uso: number;
  idle_ms: number;
}

/** Estado del navegador compartido (métricas objetivas de arranques y reutilizaciones). */
export function estadoNavegadorPersistente(): EstadoNavegadorPersistente {
  const vivo = pool !== null && pool.cierre === null && pool.inst.browser.connected;
  return {
    activo: vivo,
    modo: vivo ? pool!.inst.modo : null,
    perfil_persistente: vivo ? pool!.perfilPersistente : false,
    arranques: metricasPool.arranques,
    reutilizaciones: metricasPool.reutilizaciones,
    en_uso: vivo ? pool!.enUso : 0,
    idle_ms: leerIdleNavegadorMs(),
  };
}

function borrarDirectorio(dir: string): void {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  } catch {
    // Ignora bloqueos transitorios de ficheros en Windows al cerrar Chrome
  }
}

function cerrarEntrada(entrada: EntradaPool): Promise<void> {
  if (entrada.cierre) return entrada.cierre;
  if (entrada.temporizador) {
    clearTimeout(entrada.temporizador);
    entrada.temporizador = null;
  }
  if (pool === entrada) pool = null;
  desechables.delete(entrada);
  entrada.cierre = (async () => {
    // Retiene el proceso mientras se cierra para terminar de forma ordenada.
    entrada.inst.retener(true);
    await entrada.inst.cerrar().catch(() => {});
    entrada.inst.retener(false);
    if (entrada.perfilPersistente) {
      try {
        const cerrojo = path.join(entrada.userDataDir, ARCHIVO_CERROJO_PERFIL);
        if (fs.readFileSync(cerrojo, "utf8").trim() === String(process.pid)) fs.rmSync(cerrojo, { force: true });
      } catch {
        // Sin cerrojo
      }
    } else {
      borrarDirectorio(entrada.userDataDir);
    }
  })();
  return entrada.cierre;
}

/**
 * Cierra el navegador compartido (y cualquier navegador de un solo uso abierto).
 * La CLI lo llama al terminar cada comando; el servidor MCP lo deja vivo hasta el
 * tiempo de inactividad o hasta que el proceso termina.
 */
export async function cerrarNavegadorPersistente(): Promise<void> {
  if (lanzamientoEnVuelo) await lanzamientoEnVuelo.catch(() => {});
  const pendientes: Promise<void>[] = [];
  if (pool) pendientes.push(cerrarEntrada(pool));
  for (const d of [...desechables]) pendientes.push(cerrarEntrada(d));
  await Promise.all(pendientes);
}

function registrarGanchosSalida(): void {
  if (ganchosSalidaRegistrados) return;
  ganchosSalidaRegistrados = true;
  // El navegador ocioso no retiene el proceso: cuando Node se queda sin trabajo,
  // `beforeExit` lo cierra limpiamente (la CLI y los tests nunca se cuelgan).
  process.on("beforeExit", () => {
    if (pool || desechables.size > 0) void cerrarNavegadorPersistente();
  });
  // Último recurso síncrono: que no quede ningún Chrome huérfano.
  process.on("exit", () => {
    for (const e of [pool, ...desechables]) {
      if (e && !e.cierre) e.inst.matar();
    }
  });
  for (const senal of ["SIGINT", "SIGTERM"] as const) {
    process.on(senal, () => {
      // Si nadie más escucha la señal, imitamos el comportamiento por defecto (salir).
      const soloNosotros = process.listenerCount(senal) <= 1;
      void cerrarNavegadorPersistente().finally(() => {
        if (soloNosotros) process.exit(senal === "SIGINT" ? 130 : 143);
      });
    });
  }
}

/**
 * Lanza una instancia: primero con el perfil aislado persistente y, si está en uso
 * por otro proceso o Chrome no arranca con él, con un perfil temporal efímero.
 */
async function lanzarEntrada(
  modo: ModoNavegadorEfectivo,
  forzarEfimero: boolean,
): Promise<EntradaPool> {
  let ejecutable: string;
  if (lanzadorActual === lanzadorSistema) {
    const info = detectarNavegadorSistema();
    if (!info.disponible || !info.ejecutable) {
      throw new Error(
        "No se encontró Chrome/Edge/Chromium instalado en el sistema (ni MERCADILLO_BROWSER_PATH).",
      );
    }
    ejecutable = info.ejecutable;
  } else {
    ejecutable = "simulado";
  }

  const perfil = resolverPerfilNavegador();
  if (!forzarEfimero && perfil.tipo === "persistente") {
    let usable = false;
    try {
      fs.mkdirSync(perfil.dir, { recursive: true });
      usable = !perfilNavegadorOcupado(perfil.dir);
    } catch {
      usable = false;
    }
    if (usable) {
      try {
        fs.writeFileSync(path.join(perfil.dir, ARCHIVO_CERROJO_PERFIL), String(process.pid), "utf8");
        const inst = await lanzadorActual({ ejecutable, userDataDir: perfil.dir, modo });
        metricasPool.arranques += 1;
        return {
          inst,
          modoPedido: modo,
          perfilPersistente: true,
          userDataDir: perfil.dir,
          enUso: 0,
          temporizador: null,
          cierre: null,
        };
      } catch {
        // Perfil bloqueado o corrupto: seguimos con uno efímero sin fallar.
        try {
          fs.rmSync(path.join(perfil.dir, ARCHIVO_CERROJO_PERFIL), { force: true });
        } catch {
          // Sin cerrojo
        }
      }
    }
  }

  const userDataDir = crearDirectorioPerfilTemporal(ejecutable);
  try {
    const inst = await lanzadorActual({ ejecutable, userDataDir, modo });
    metricasPool.arranques += 1;
    return {
      inst,
      modoPedido: modo,
      perfilPersistente: false,
      userDataDir,
      enUso: 0,
      temporizador: null,
      cierre: null,
    };
  } catch (err) {
    borrarDirectorio(userDataDir);
    throw err;
  }
}

function entradaSirve(entrada: EntradaPool, modo: ModoNavegadorEfectivo): boolean {
  return (
    modoNavegadorCompatible(entrada.inst.modo, modo) ||
    modoNavegadorCompatible(entrada.modoPedido, modo)
  );
}

function marcarEnUso(entrada: EntradaPool): void {
  if (entrada.temporizador) {
    clearTimeout(entrada.temporizador);
    entrada.temporizador = null;
  }
  entrada.enUso += 1;
  entrada.inst.retener(true);
}

async function adquirirNavegador(modo: ModoNavegadorEfectivo): Promise<EntradaPool> {
  registrarGanchosSalida();
  for (;;) {
    if (lanzamientoEnVuelo) {
      // Otra llamada ya está arrancando Chrome: se espera y se comparte.
      await lanzamientoEnVuelo.catch(() => {});
      continue;
    }
    const actual = pool;
    if (actual && (actual.cierre !== null || !actual.inst.browser.connected)) {
      await cerrarEntrada(actual);
      continue;
    }
    if (actual) {
      if (entradaSirve(actual, modo)) {
        metricasPool.reutilizaciones += 1;
        marcarEnUso(actual);
        return actual;
      }
      if (actual.enUso === 0) {
        // Vivo en headless y ahora hace falta interfaz: se relanza.
        await cerrarEntrada(actual);
        continue;
      }
      // Ocupado en un modo incompatible: navegador de un solo uso con perfil efímero
      // (cerrar el compartido rompería las pestañas que están trabajando).
      const desechable = await lanzarEntrada(modo, true);
      desechables.add(desechable);
      marcarEnUso(desechable);
      return desechable;
    }

    const lanzamiento = lanzarEntrada(modo, false);
    lanzamientoEnVuelo = lanzamiento;
    try {
      const nueva = await lanzamiento;
      pool = nueva;
      marcarEnUso(nueva);
      return nueva;
    } finally {
      lanzamientoEnVuelo = null;
    }
  }
}

async function liberarNavegador(entrada: EntradaPool): Promise<void> {
  entrada.enUso = Math.max(0, entrada.enUso - 1);
  if (entrada.enUso > 0) return;
  if (pool !== entrada || desechables.has(entrada)) {
    await cerrarEntrada(entrada);
    return;
  }
  const idleMs = leerIdleNavegadorMs();
  if (idleMs === 0 || !entrada.inst.browser.connected) {
    await cerrarEntrada(entrada);
    return;
  }
  // Ocioso: no retiene el proceso y se cierra solo tras `idleMs` sin uso.
  entrada.inst.retener(false);
  entrada.temporizador = setTimeout(() => {
    if (entrada.enUso === 0) void cerrarEntrada(entrada);
  }, idleMs);
  entrada.temporizador.unref();
}

/**
 * Ejecuta una función con el navegador local del sistema, compartido dentro del
 * proceso y con un perfil aislado propio de Mercadillo (sin cuentas del usuario).
 * - Reutiliza el Chrome ya abierto si su modo sirve; se cierra tras
 *   `MERCADILLO_BROWSER_IDLE_MS` sin uso (o al terminar si vale `0`).
 * - Llamadas simultáneas comparten un único arranque (pestañas separadas).
 * - `minimizado`: Chrome con interfaz real pero sin ventanas visibles ni robo de foco.
 * - `visible`: ventana normal (depuración).
 * - Si el lanzamiento con interfaz falla (p. ej. servidor sin GUI), cae a `headless`.
 */
export async function conNavegadorSistema<T>(
  fn: (browser: Browser, modoReal: ModoNavegadorEfectivo) => Promise<T>,
  modo: ModoNavegadorEfectivo = "headless",
): Promise<T> {
  const entrada = await adquirirNavegador(modo);
  try {
    return await fn(entrada.inst.browser, entrada.inst.modo);
  } finally {
    await liberarNavegador(entrada);
  }
}

/**
 * Cierra el navegador pidiéndoselo por CDP y esperando a que el proceso salga.
 * `browser.close()` de Puppeteer, en Windows, lanza `taskkill` sobre un Chrome que
 * ya se está cerrando y ese comando imprime «ERROR: el proceso con PID … no se pudo
 * terminar» en la consola (inofensivo, pero los agentes lo leen como un fallo grave).
 */
async function cerrarNavegadorOrdenado(browser: Browser): Promise<void> {
  const proc = browser.process();
  if (proc && proc.exitCode === null) {
    const salida = new Promise<void>((r) => proc.once("exit", () => r()));
    try {
      const sesion = await browser.target().createCDPSession();
      await sesion.send("Browser.close").catch(() => {});
    } catch {
      // Si no hay sesión CDP, browser.close() hará el cierre normal.
    }
    await Promise.race([salida, new Promise((r) => setTimeout(r, 3_000))]);
  }
  await browser.close().catch(() => {});
}

async function prepararPagina(
  browser: Browser,
  bloquearImagenes = true,
  opciones?: { fueraDePantalla?: boolean },
): Promise<Page> {
  const page = await nuevaPagina(browser, opciones);
  await page.setViewport({ width: 1280, height: 900 });
  await page.setExtraHTTPHeaders({
    "Accept-Language": "es-ES,es;q=0.9",
  });
  await page.setRequestInterception(true);
  page.on("request", (req) => {
    const rt = req.resourceType();
    if (rt === "font" || rt === "media" || (bloquearImagenes && rt === "image")) {
      req.abort().catch(() => {});
    } else {
      req.continue().catch(() => {});
    }
  });
  return page;
}

/**
 * Navega con el navegador local del sistema a una URL pública, espera el
 * renderizado básico y devuelve estado + HTML con detección honesta de bloqueos.
 */
export async function abrirPaginaNavegador(
  url: string,
  opts?: OpcionesPaginaNavegador,
  browserExterno?: Browser,
): Promise<ResultadoPaginaNavegador> {
  const timeoutMs = opts?.timeoutMs ?? TIMEOUT_NAVEGADOR_MS;
  const esperaExtraMs = opts?.esperaExtraMs ?? ESPERA_RENDER_MS;
  const bloquearImagenes = opts?.bloquearImagenes ?? true;
  const modoSolicitado = opts?.modo ?? "headless";
  const inicio = Date.now();

  const ejecutar = async (
    browser: Browser,
    modoReal: ModoNavegadorEfectivo,
  ): Promise<ResultadoPaginaNavegador> => {
    const page = await prepararPagina(browser, bloquearImagenes);
    try {
      const nav = await navegarConEsperaDeReto(page, url, timeoutMs);
      const status = nav.status;
      const tituloInicial = nav.titulo;
      const htmlInicial = nav.html;
      const bloqueoInicial = nav.bloqueo;
      if (bloqueoInicial.bloqueado) {
        return {
          ok: false,
          bloqueado: true,
          status,
          urlFinal: page.url(),
          titulo: tituloInicial,
          html: htmlInicial,
          error: bloqueoInicial.motivo,
          latencia_ms: Date.now() - inicio,
          modo_usado: modoReal,
        };
      }

      if (opts?.esperarSelector) {
        await page
          .waitForSelector(opts.esperarSelector, { timeout: esperaExtraMs })
          .catch(() => {});
      } else if (esperaExtraMs > 0) {
        await new Promise((r) => setTimeout(r, esperaExtraMs));
      }

      const titulo = await page.title().catch(() => tituloInicial);
      const html = await page.content().catch(() => htmlInicial);
      const bloqueoFinal = detectarBloqueoNavegador(status, titulo, html);
      if (bloqueoFinal.bloqueado) {
        return {
          ok: false,
          bloqueado: true,
          status,
          urlFinal: page.url(),
          titulo,
          html,
          error: bloqueoFinal.motivo,
          latencia_ms: Date.now() - inicio,
          modo_usado: modoReal,
        };
      }

      return {
        ok: true,
        bloqueado: false,
        status,
        urlFinal: page.url(),
        titulo,
        html,
        error: null,
        latencia_ms: Date.now() - inicio,
        modo_usado: modoReal,
      };
    } catch (err) {
      return {
        ok: false,
        bloqueado: false,
        status: null,
        urlFinal: url,
        titulo: "",
        html: "",
        error:
          err instanceof Error
            ? err.message
            : "Error al navegar con el navegador del sistema.",
        latencia_ms: Date.now() - inicio,
        modo_usado: modoReal,
      };
    } finally {
      await page.close().catch(() => {});
    }
  };

  if (browserExterno) {
    return ejecutar(browserExterno, modoSolicitado);
  }

  try {
    return await conNavegadorSistema(ejecutar, modoSolicitado);
  } catch (err) {
    return {
      ok: false,
      bloqueado: false,
      status: null,
      urlFinal: url,
      titulo: "",
      html: "",
      error:
        err instanceof Error
          ? err.message
          : "No se pudo iniciar el navegador del sistema.",
      latencia_ms: Date.now() - inicio,
      modo_usado: null,
    };
  }
}

interface RawCardDOM {
  href: string;
  title: string;
  alt: string;
  text: string;
  img: string;
  priceText?: string;
  shippingText?: string;
  condText?: string;
  locText?: string;
  envioFlag?: boolean | null;
}

function parsearTarjetaVinted(card: RawCardDOM): Listing | null {
  const iden = identificarAnuncio(card.href);
  if (!iden || iden.mercado !== "vinted") return null;

  const meta = card.alt || card.title || "";
  let titulo: string | null = null;
  let estado: string | null = null;
  let marca: string | null = null;
  let precioEur: number | null = null;
  let comisionesEur: number | null = null;

  if (meta) {
    const idxMarca = meta.search(/,\s*Marca:/i);
    const idxEstado = meta.search(/,\s*Estado:/i);
    const idxPrecio = meta.search(/,\s*\d+(?:[.,]\d{1,2})?\s*€/);
    const corte = [idxMarca, idxEstado, idxPrecio]
      .filter((i) => i > 0)
      .sort((a, b) => a - b)[0];
    titulo = limpiarTextoBreve(corte ? meta.slice(0, corte) : meta, 300);

    const mMarca = meta.match(/Marca:\s*([^,€]{1,80})/i);
    if (mMarca?.[1]) marca = limpiarTextoBreve(mMarca[1], 80);

    const mEstado = meta.match(/Estado:\s*([^,€]{1,80})/i);
    if (mEstado?.[1]) estado = limpiarTextoBreve(mEstado[1], 80);

    const precios = [
      ...meta.matchAll(
        /(\d{1,3}(?:[.\s]\d{3})+(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?)\s*€/g,
      ),
    ]
      .map((x) => parsearPrecioTexto(`${x[1]} €`))
      .filter((v): v is number => v !== null);

    if (precios.length >= 1) precioEur = precios[0];
    if (precios.length >= 2 && precios[1] >= precios[0]) {
      comisionesEur = redondearEuros(precios[1] - precios[0]);
    }
  }

  if (!titulo) titulo = limpiarTextoBreve(card.text, 300);
  if (!titulo) return null;
  if (precioEur === null) precioEur = parsearPrecioTexto(card.text);

  const imagen = normalizarUrlImagenHttps(card.img);
  const descPartes = [
    marca ? `Marca: ${marca}` : null,
    estado ? `Estado: ${estado}` : null,
  ].filter(Boolean);

  return {
    mercado: "vinted",
    id: iden.id,
    url: iden.url,
    titulo,
    precio_eur: precioEur,
    envio_eur: null,
    comisiones_eur: comisionesEur,
    envio_disponible: true,
    estado,
    ubicacion: null,
    fecha_publicacion: null,
    vendedor: null,
    descripcion: descPartes.length ? descPartes.join(" · ") : null,
    imagen_url: imagen,
    imagenes: imagen ? [imagen] : [],
    reservado: false,
    vendedor_valoracion: null,
    vendedor_opiniones: null,
    garantia: null,
    fuente_datos: "navegador",
  };
}

function parsearTarjetaWallapop(card: RawCardDOM): Listing | null {
  const iden = identificarAnuncio(card.href);
  if (!iden || iden.mercado !== "wallapop") return null;

  let titulo =
    limpiarTextoBreve(card.title, 300) ?? limpiarTextoBreve(card.alt, 300);
  if (titulo && /^image\s+\d+\s+of\s+\d+$/i.test(titulo)) {
    titulo = limpiarTextoBreve(card.alt, 300);
  }
  if (!titulo) {
    const lineas = (card.text || "")
      .split(/\n+/)
      .map((l) => l.trim())
      .filter(
        (l) =>
          l.length >= 3 &&
          !/^image\s+\d+/i.test(l) &&
          !/^\d+(?:[.,]\d{1,2})?\s*€$/i.test(l) &&
          !/^(?:destacado|reservado|env[ií]o disponible)$/i.test(l),
      );
    titulo = limpiarTextoBreve(lineas[0], 300);
  }
  if (!titulo) return null;

  const precioEur =
    parsearPrecioTexto(card.priceText) ?? parsearPrecioTexto(card.text);
  const imagen =
    card.img && !card.img.includes("placeholder")
      ? normalizarUrlImagenHttps(card.img)
      : null;

  const textoCompleto = card.text || "";
  const reservado = /\breservado\b/i.test(textoCompleto) ? true : false;
  const envioDisponible =
    card.envioFlag === false || /s[oó]lo\s+venta\s+en\s+persona/i.test(textoCompleto)
      ? false
      : card.envioFlag === true || /env[ií]o\s+disponible/i.test(textoCompleto)
        ? true
        : null;
  const ubicacion = limpiarTextoBreve(card.locText, 120);

  const descLineas = textoCompleto
    .split(/\n+/)
    .map((l) => l.trim())
    .filter(
      (l) =>
        l.length >= 12 &&
        l.toLowerCase() !== titulo!.toLowerCase() &&
        !/^image\s+\d+/i.test(l) &&
        !/^\d+(?:[.,]\d{1,2})?\s*€$/i.test(l),
    );
  const descripcion = limpiarTextoBreve(descLineas.join(" · "), 500);

  return {
    mercado: "wallapop",
    id: iden.id,
    url: iden.url,
    titulo,
    precio_eur: precioEur,
    envio_eur: null,
    comisiones_eur: null,
    envio_disponible: envioDisponible,
    estado: null,
    ubicacion,
    fecha_publicacion: null,
    vendedor: null,
    descripcion,
    imagen_url: imagen,
    imagenes: imagen ? [imagen] : [],
    reservado,
    vendedor_valoracion: null,
    vendedor_opiniones: null,
    garantia: null,
    fuente_datos: "navegador",
  };
}

function limpiarTituloEbay(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const limpio = decodificarEntidadesHtml(raw)
    .replace(/Se abre en una nueva ventana o pesta[ñn]a/gi, "")
    .replace(/^(?:ANUNCIO NUEVO|RECI[EÉ]N PUBLICADOS|NUEVO ANUNCIO)\s*/i, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!limpio || /^shop on ebay$/i.test(limpio)) return null;
  return limpio.slice(0, 300);
}

function extraerEnvioEbayTexto(texto: string): number | null {
  if (!texto) return null;
  if (/env[ií]o\s+gratis|gratis\s+env[ií]o|free\s+shipping/i.test(texto)) {
    return 0;
  }
  const m = texto.match(
    /(?:\+|env[ií]o\s*:?\s*)\s*(\d{1,3}(?:[.\s]\d{3})+(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?)\s*(?:€|EUR)(?:\s+de\s+env[ií]o)?/i,
  );
  if (m?.[1]) return parsearPrecioTexto(`${m[1]} EUR`);
  const m2 = texto.match(
    /(\d{1,3}(?:[.\s]\d{3})+(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?)\s*(?:€|EUR)\s+(?:de\s+)?env[ií]o/i,
  );
  if (m2?.[1]) return parsearPrecioTexto(`${m2[1]} EUR`);
  return null;
}

function parsearTarjetaEbay(card: RawCardDOM): Listing | null {
  const iden = identificarAnuncio(card.href);
  if (!iden || iden.mercado !== "ebay") return null;

  const titulo =
    limpiarTituloEbay(card.title) ?? limpiarTituloEbay(card.alt);
  if (!titulo) return null;

  const precioEur =
    parsearPrecioTexto(card.priceText) ?? parsearPrecioTexto(card.text);
  const envioEur = extraerEnvioEbayTexto(
    `${card.shippingText || ""} ${card.text || ""}`,
  );

  const estadoMatch = `${card.condText || ""} ${card.text || ""}`.match(
    /\b(Usado|De segunda mano|Como nuevo|Abierto,\s*sin usar|Reacondicionado[^|\n]{0,30}|Nuevo[^|\n]{0,20}|Para piezas[^|\n]{0,30})\b/i,
  );
  const estado = limpiarTextoBreve(estadoMatch?.[1], 120);

  const locMatch = `${card.locText || ""}\n${card.text || ""}`.match(
    /\bdesde[ \t]+([A-ZÁÉÍÓÚÑ][a-záéíóúñ]+(?:[ \t]+[A-ZÁÉÍÓÚÑa-záéíóúñ]+){0,3})(?=[ \t]*(?:[\n|·,]|$))/m,
  );
  const ubicacion =
    limpiarTextoBreve(card.locText?.replace(/^desde\s+/i, ""), 120) ??
    limpiarTextoBreve(locMatch?.[1], 120);

  const imgRaw = normalizarUrlImagenHttps(card.img);
  const imagen = imgRaw ? normalizarImagenEbay(imgRaw) : null;

  const vendedorTipo = /Vendedor\s+particular/i.test(card.text || "")
    ? "Particular"
    : /Vendedor\s+profesional/i.test(card.text || "")
      ? "Profesional"
      : null;

  const descPartes: string[] = [];
  if (card.condText) {
    const sub = limpiarTextoBreve(card.condText, 180);
    if (sub && sub.toLowerCase() !== estado?.toLowerCase()) descPartes.push(sub);
  }
  if (envioEur === 0) descPartes.push("Envío gratis");
  else if (envioEur !== null) descPartes.push(`Envío: ${envioEur} €`);
  const esSubastaCard = detectarSubastaEbay(card.text || "") === true;
  if (/c[oó]mpralo\s+ya|buy\s+it\s+now/i.test(card.text || "")) descPartes.push("Cómpralo ya");
  else if (/o\s+Mejor\s+oferta/i.test(card.text || ""))
    descPartes.push("Admite mejor oferta");
  else if (esSubastaCard) descPartes.push("Subasta");

  return {
    mercado: "ebay",
    id: iden.id,
    url: iden.url,
    titulo,
    precio_eur: precioEur,
    envio_eur: envioEur,
    comisiones_eur: 0,
    envio_disponible: true,
    estado,
    ubicacion,
    fecha_publicacion: null,
    vendedor: vendedorTipo,
    descripcion: descPartes.length ? descPartes.join(" · ") : null,
    imagen_url: imagen,
    imagenes: imagen ? [imagen] : [],
    reservado: false,
    es_subasta: esSubastaCard,
    vendedor_valoracion: null,
    vendedor_opiniones: null,
    garantia: null,
    fuente_datos: "navegador",
  };
}

/**
 * ¿Es una subasta de eBay? Lee el texto de la tarjeta o de la zona de compra de la
 * ficha: pujas («3 pujas», «Puja actual», «Pujar», «bids», «Place bid») o la palabra
 * subasta, sin compra directa («Cómpralo ya» / «Buy It Now») ni «Mejor oferta» (que es
 * precio fijo negociable). `null` si no hay texto que leer.
 */
export function detectarSubastaEbay(texto: string | null | undefined): boolean | null {
  const t = texto?.trim();
  if (!t) return null;
  if (/c[oó]mpralo\s+ya|buy\s+it\s+now|mejor\s+oferta|best\s+offer/i.test(t)) return false;
  return (
    /\bpujas?\b|\bpujar\b|puja\s+actual|\bbids?\b|current\s+bid|place\s+bid/i.test(t) ||
    textoIndicaSubasta(t)
  );
}

function selectorBusquedaPorMercado(mercado: Mercado): string {
  switch (mercado) {
    case "vinted":
      return '[data-testid="grid-item"], a[href*="/items/"]';
    case "wallapop":
      return 'a[href*="/item/"]';
    case "ebay":
      return 'li.s-card a[href*="/itm/"], li.s-item a[href*="/itm/"], a[href*="/itm/"]';
    case "cashconverters":
      return ".product-tile";
    case "milanuncios":
      return "article, a[href$='.htm']";
  }
}

async function extraerTarjetasEnPagina(
  page: Page,
  mercado: Mercado,
): Promise<RawCardDOM[]> {
  return page.evaluate((mkt: string) => {
    const out: RawCardDOM[] = [];

    if (mkt === "vinted") {
      const items = document.querySelectorAll('[data-testid="grid-item"]');
      for (const item of items) {
        const a = item.querySelector<HTMLAnchorElement>('a[href*="/items/"]');
        if (!a) continue;
        const img = item.querySelector<HTMLImageElement>("img");
        const titleEl = item.querySelector<HTMLElement>("[title]");
        out.push({
          href: a.href,
          title: titleEl?.getAttribute("title") || a.getAttribute("title") || "",
          alt: img?.getAttribute("alt") || "",
          text: (item as HTMLElement).innerText || "",
          img: img?.getAttribute("src") || img?.getAttribute("data-src") || "",
        });
      }
      if (out.length > 0) return out;
    }

    if (mkt === "wallapop") {
      const seenHrefs = new Set<string>();
      const anchors = document.querySelectorAll<HTMLAnchorElement>('a[href*="/item/"]');
      for (const a of anchors) {
        const href = a.href || "";
        if (!/\/item\/[^/]+-\d+/.test(href) || seenHrefs.has(href)) continue;

        // Sube por los ancestros hasta encontrar la tarjeta completa que contiene el precio (€) sin mezclar otros anuncios
        let card: HTMLElement = a;
        let cur: HTMLElement | null = a.parentElement;
        for (let depth = 0; depth < 7 && cur; depth++) {
          const itemHrefs = new Set(
            Array.from(cur.querySelectorAll<HTMLAnchorElement>('a[href*="/item/"]'))
              .map((el) => el.href.split("?")[0]),
          );
          if (itemHrefs.size > 1) break;
          card = cur;
          if (/€/.test(cur.innerText || "")) break;
          cur = cur.parentElement;
        }

        seenHrefs.add(href);
        const img = card.querySelector<HTMLImageElement>('img[src*="cdn.wallapop.com"], img');
        const allItemLinks = Array.from(
          card.querySelectorAll<HTMLAnchorElement>('a[href*="/item/"]'),
        );
        const label =
          allItemLinks.map((x) => x.getAttribute("aria-label") || x.getAttribute("title") || "").find((t) => t.trim().length >= 3) ||
          img?.getAttribute("alt") ||
          allItemLinks
            .map((x) => (x.textContent || "").replace(/\s+/g, " ").trim())
            .find((t) => t.length >= 3 && !/^image\s+\d+/i.test(t)) ||
          "";
        const priceEl = card.querySelector<HTMLElement>(
          '[aria-label*="price"], [class*="price"], strong',
        );
        // Wallapop marca cada tarjeta con <wallapop-badge badge-type="shippingAvailable">
        // («Envío disponible») o badge-type="faceToFace" («Sólo venta en persona»). Las dos
        // comparten la clase CSS «…__shipping…», así que no vale buscar por clase.
        const badgeEnvio = card.querySelector(
          'wallapop-badge[badge-type="shippingAvailable"], wallapop-badge[badge-type="faceToFace"]',
        );
        const tipoBadge = badgeEnvio?.getAttribute("badge-type");
        const etiquetaEnvio = card.querySelector('[aria-label*="envío" i], [aria-label*="en persona" i]');
        const textoEnvio = etiquetaEnvio?.getAttribute("aria-label") ?? "";
        const envioFlag =
          tipoBadge === "shippingAvailable"
            ? true
            : tipoBadge === "faceToFace"
              ? false
              : /s[oó]lo venta en persona/i.test(textoEnvio)
                ? false
                : /env[ií]o disponible/i.test(textoEnvio)
                  ? true
                  : null;

        out.push({
          href,
          title: label,
          alt: img?.getAttribute("alt") || "",
          text: card.innerText || "",
          img: img?.getAttribute("src") || img?.getAttribute("data-src") || "",
          priceText: priceEl?.innerText || "",
          envioFlag,
        });
      }
      return out;
    }

    if (mkt === "ebay") {
      const cards = document.querySelectorAll<HTMLElement>("li.s-card, li.s-item");
      for (const c of cards) {
        const a = c.querySelector<HTMLAnchorElement>('a[href*="/itm/"]');
        if (!a?.href) continue;
        const img = c.querySelector<HTMLImageElement>("img");
        const titleEl = c.querySelector<HTMLElement>(
          ".s-card__title, .s-item__title, h3",
        );
        const priceEl = c.querySelector<HTMLElement>(
          ".s-card__price, .s-item__price",
        );
        const shippingEl = c.querySelector<HTMLElement>(
          ".s-item__shipping, .s-item__freeXDays, [class*='shipping'], [class*='delivery']",
        );
        const condEl = c.querySelector<HTMLElement>(
          ".SECONDARY_INFO, .s-card__subtitle",
        );
        const locEl = c.querySelector<HTMLElement>(
          ".s-item__location, [class*='location']",
        );
        out.push({
          href: a.href,
          title: titleEl?.textContent || a.textContent || "",
          alt: img?.getAttribute("alt") || "",
          text: c.innerText || "",
          img: img?.getAttribute("src") || img?.getAttribute("data-src") || "",
          priceText: priceEl?.textContent || "",
          shippingText: shippingEl?.textContent || "",
          condText: condEl?.textContent || "",
          locText: locEl?.textContent || "",
        });
      }
      if (out.length > 0) return out;
    }

    const anchors = document.querySelectorAll<HTMLAnchorElement>("a[href]");
    for (const a of anchors) {
      const href = a.href || "";
      if (
        (mkt === "vinted" && !href.includes("/items/")) ||
        (mkt === "wallapop" && !href.includes("/item/")) ||
        (mkt === "ebay" && !href.includes("/itm/"))
      ) {
        continue;
      }
      const card =
        a.closest<HTMLElement>("article, li, .s-item, [data-testid='grid-item']") ??
        a.parentElement;
      const img =
        a.querySelector<HTMLImageElement>("img") ??
        card?.querySelector<HTMLImageElement>("img") ??
        null;
      const heading = card?.querySelector<HTMLElement>(
        "h1, h2, h3, h4, .s-item__title",
      );
      out.push({
        href,
        title:
          a.getAttribute("title") ||
          heading?.textContent ||
          a.textContent ||
          "",
        alt: img?.getAttribute("alt") || "",
        text: card?.innerText || a.innerText || "",
        img: img?.getAttribute("src") || img?.getAttribute("data-src") || "",
      });
    }
    return out;
  }, mercado);
}

// ─── Wallapop: banner de cookies y «Cargar más» ──────────────────────────────

type PaginaEvaluable = Pick<Page, "evaluate">;

/** Pulsaciones de «Cargar más» en la pasada principal de Wallapop (`auto` / `maxima`). */
export const CLICS_CARGAR_MAS_WALLAPOP = { auto: 3, maxima: 4 } as const;

/**
 * Cuántas veces pedir más anuncios en esta pasada: solo Wallapop y solo en la pasada
 * principal (las pasadas por orden o franja ya son consultas distintas).
 */
export function clicsCargarMasWallapop(
  mercado: Mercado,
  tarea: Pick<TareaBusqueda, "etiqueta">,
  control?: Pick<ControlRendimiento, "adaptativo">,
): number {
  if (mercado !== "wallapop" || tarea.etiqueta !== "principal") return 0;
  return control?.adaptativo === false
    ? CLICS_CARGAR_MAS_WALLAPOP.maxima
    : CLICS_CARGAR_MAS_WALLAPOP.auto;
}

/**
 * Pulsa «Rechazar todo» en el banner de consentimiento de Wallapop. Comprobado en vivo
 * (dic. 2026): es un ConsentManager dentro del shadow DOM de `#cmpwrapper`, con el
 * botón `a.cmpboxbtnno`. También cubre OneTrust/Didomi y botones por texto por si
 * Wallapop cambia de proveedor. Devuelve `true` si encontró y pulsó el botón.
 */
export async function rechazarCookiesWallapop(page: PaginaEvaluable): Promise<boolean> {
  return page.evaluate(() => {
    const raices: Array<Document | ShadowRoot> = [];
    const envoltorio = document.querySelector("#cmpwrapper");
    if (envoltorio?.shadowRoot) raices.push(envoltorio.shadowRoot);
    raices.push(document);
    const selectores = [
      "a.cmpboxbtnno",
      ".cmpboxbtnno",
      "#onetrust-reject-all-handler",
      "#didomi-notice-disagree-button",
    ];
    for (const raiz of raices) {
      for (const sel of selectores) {
        const el = raiz.querySelector<HTMLElement>(sel);
        if (el) {
          el.click();
          return true;
        }
      }
    }
    const textos =
      /^(rechazar todo|rechazar todas|rechazar cookies|continuar sin aceptar|solo esenciales|s[oó]lo las esenciales)$/i;
    for (const raiz of raices) {
      for (const el of raiz.querySelectorAll<HTMLElement>(
        "button, a[role='button'], [role='button']",
      )) {
        if (textos.test((el.textContent || "").replace(/\s+/g, " ").trim())) {
          el.click();
          return true;
        }
      }
    }
    return false;
  });
}

/** Anuncios distintos (`/item/…`) presentes ahora mismo en la búsqueda de Wallapop. */
export async function contarTarjetasWallapop(page: PaginaEvaluable): Promise<number> {
  return page.evaluate(
    () =>
      new Set(
        Array.from(document.querySelectorAll<HTMLAnchorElement>('a[href*="/item/"]')).map(
          (a) => a.href.split("?")[0],
        ),
      ).size,
  );
}

/**
 * Pide más anuncios en Wallapop: pulsa «Cargar más» (`<walla-button text="Cargar más">`,
 * con el `<button>` real en su shadow DOM) la primera vez; después Wallapop usa scroll
 * infinito, así que baja al final de la página.
 */
export async function pedirMasAnunciosWallapop(
  page: PaginaEvaluable,
): Promise<"boton" | "scroll" | "nada"> {
  return page.evaluate(() => {
    const esCargarMas = (t: string | null | undefined) =>
      /^(cargar|ver) m[aá]s( productos| anuncios)?$/i.test((t || "").replace(/\s+/g, " ").trim());
    for (const host of document.querySelectorAll<HTMLElement>("walla-button")) {
      const interno = host.shadowRoot?.querySelector<HTMLElement>("button") ?? null;
      if (
        esCargarMas(host.getAttribute("text")) ||
        esCargarMas(interno?.textContent) ||
        esCargarMas(host.textContent)
      ) {
        host.scrollIntoView?.({ block: "center" });
        (interno ?? host).click();
        return "boton";
      }
    }
    for (const b of document.querySelectorAll<HTMLElement>("button")) {
      if (esCargarMas(b.textContent)) {
        b.scrollIntoView?.({ block: "center" });
        b.click();
        return "boton";
      }
    }
    if (!document.body) return "nada";
    window.scrollTo(0, document.body.scrollHeight);
    return "scroll";
  });
}

/** Espera a que aparezcan tarjetas nuevas tras pedir más (devuelve el nuevo total). */
export async function esperarMasTarjetasWallapop(
  page: PaginaEvaluable,
  antes: number,
  timeoutMs = 6_000,
  intervaloMs = 300,
): Promise<number> {
  const limite = Date.now() + timeoutMs;
  let actual = antes;
  while (Date.now() < limite) {
    await new Promise((r) => setTimeout(r, intervaloMs));
    actual = await contarTarjetasWallapop(page).catch(() => actual);
    if (actual > antes) return actual;
  }
  return actual;
}

/**
 * Busca anuncios en un mercado concreto usando el navegador local del sistema.
 * Si la plataforma muestra verificación/bloqueo, devuelve `estado: "bloqueado"`
 * honestamente sin intentar evadirla.
 */
export async function buscarEnNavegadorMercado(
  mercado: Mercado,
  query: SearchQuery,
  browserExterno?: Browser,
  modoOverride?: ModoNavegadorEfectivo,
  tareasEntrada?: TareaBusqueda[],
  control?: ControlRendimiento,
): Promise<ResultadoBusquedaNavegador> {
  const def = MERCADOS_REGISTRY[mercado];
  const urlPrincipal = def.construirUrlBusqueda(query);
  const tareas: TareaBusqueda[] = tareasEntrada?.length
    ? tareasEntrada
    : [
        {
          query,
          paginas: 1,
          limite: query.limite_por_mercado ?? 15,
          etiqueta: "principal",
        },
      ];
  const inicio = Date.now();
  let retosSuperados = 0;

  /** Carga una URL en la pestaña y devuelve los anuncios parseados o el bloqueo. */
  const cargarPagina = async (
    page: Page,
    url: string,
    captura: CapturaJsonPasiva | null,
  ): Promise<
    | { ok: true; anuncios: Listing[]; status: number | null; url: string }
    | { ok: false; bloqueado: boolean; error: string; status: number | null; url: string }
  > => {
    // Lo capturado de la búsqueda anterior no se mezcla con esta (otra URL/consulta).
    captura?.reiniciar();
    const nav = await navegarConEsperaDeReto(page, url);
    const status = nav.status;
    const tituloInicial = nav.titulo;
    const htmlInicial = nav.html;
    if (nav.reto_automatico) retosSuperados += 1;
    if (nav.bloqueo.bloqueado) {
      return {
        ok: false,
        bloqueado: true,
        error: nav.bloqueo.motivo ?? "Bloqueo detectado",
        status,
        url: page.url(),
      };
    }

    await page
      .waitForSelector(selectorBusquedaPorMercado(mercado), {
        timeout: ESPERA_RENDER_MS,
      })
      .catch(() => {});

    // Wallapop hidrata precios/imágenes de tarjetas justo tras insertar los enlaces
    if (mercado === "wallapop") {
      await new Promise((r) => setTimeout(r, 800));
      // Con el perfil persistente el rechazo queda guardado y el banner ya no vuelve.
      await rechazarCookiesWallapop(page).catch(() => false);
    }

    const titulo = await page.title().catch(() => tituloInicial);
    const html = await page.content().catch(() => htmlInicial);
    const bloqueoFinal = detectarBloqueoNavegador(status, titulo, html);
    if (bloqueoFinal.bloqueado) {
      return {
        ok: false,
        bloqueado: true,
        error: bloqueoFinal.motivo ?? "Bloqueo detectado",
        status,
        url: page.url(),
      };
    }

    if (mercado === "milanuncios" || mercado === "cashconverters") {
      const parseados =
        mercado === "milanuncios"
          ? parsearHtmlMilanuncios(html, 500)
          : parsearHtmlCashConverters(html, 500);
      return {
        ok: true,
        anuncios: parseados.map((a) => ({ ...a, fuente_datos: "navegador" as const })),
        status,
        url: page.url(),
      };
    }

    return {
      ok: true,
      anuncios: await extraerAnunciosActuales(page, captura),
      status,
      url: page.url(),
    };
  };

  /**
   * Anuncios presentes ahora mismo en la pestaña (Vinted, Wallapop, eBay): las tarjetas
   * del DOM y, en Wallapop y Vinted, el JSON que el navegador ya recibió (fuente
   * principal; el DOM rellena huecos y es el respaldo si no llegó JSON).
   */
  const extraerAnunciosActuales = async (
    page: Page,
    captura: CapturaJsonPasiva | null,
  ): Promise<Listing[]> => {
    const tarjetas = await extraerTarjetasEnPagina(page, mercado).catch((err: unknown) => {
      if (captura?.anuncios().length) return [] as RawCardDOM[];
      throw err;
    });
    const anuncios: Listing[] = [];
    const vistos = new Set<string>();
    for (const tarjeta of tarjetas) {
      const parsed =
        mercado === "vinted"
          ? parsearTarjetaVinted(tarjeta)
          : mercado === "wallapop"
            ? parsearTarjetaWallapop(tarjeta)
            : parsearTarjetaEbay(tarjeta);
      if (!parsed || vistos.has(parsed.id)) continue;
      vistos.add(parsed.id);
      anuncios.push(parsed);
    }
    if (!captura) return anuncios;
    // Respuestas ya recibidas cuyo cuerpo aún se está leyendo: espera acotada.
    await captura.esperar();
    return fusionarAnunciosJsonDom(captura.anuncios(), anuncios);
  };

  const ejecutar = async (browser: Browser): Promise<ResultadoBusquedaNavegador> => {
    // Wallapop necesita una página que se pinte (no minimizada) para el scroll infinito.
    const page = await prepararPagina(browser, true, {
      fueraDePantalla: clicsCargarMasWallapop(mercado, { etiqueta: "principal" }, control) > 0,
    });
    // Escucha pasiva: solo lee lo que Chrome ya descarga (ninguna petición extra).
    const captura = iniciarCapturaJsonPasiva(page as unknown as PaginaObservable, mercado);
    const metricaJson = () =>
      captura
        ? { json_pasivo: { respuestas: captura.respuestasLeidas(), anuncios: captura.anunciosLeidos() } }
        : {};
    const dedup = new Map<string, Listing>();
    let peticiones = 0;
    let algunaOk = false;
    let primerFallo: { bloqueado: boolean; error: string; status: number | null; url: string } | null =
      null;
    let ultimoStatus: number | null = null;
    let urlConsultada = urlPrincipal;
    let rindeAnterior = true;
    const ejecutadas: string[] = [];

    try {
      for (const tarea of tareas) {
        if (saltarTarea(tarea, control, rindeAnterior, dedup.values())) continue;
        ejecutadas.push(tarea.etiqueta);
        const paginas = def.paginacionUrl ? Math.max(1, tarea.paginas) : 1;
        let aportados = 0;
        for (let pagina = 1; pagina <= paginas && aportados < tarea.limite; pagina++) {
          if (peticiones > 0) {
            // Pausa educada entre cargas en el mismo mercado.
            await new Promise((r) => setTimeout(r, PAUSA_ENTRE_PAGINAS_MS + Math.floor(Math.random() * 500)));
          }
          const url = def.construirUrlBusqueda(tarea.query, {
            pagina,
            tamano: tarea.tamano,
          });
          const politica = POLITICA_RITMO[def.dominio];
          if (politica) {
            const restante = enfriamientoRestante(def.dominio);
            if (restante > 0) {
              primerFallo ??= {
                bloqueado: true,
                error: `${def.nombre} bloqueó una búsqueda hace poco; Mercadillo no reintenta durante ${Math.ceil(restante / 60_000)} min para no alargar el bloqueo.`,
                status: null,
                url,
              };
              break;
            }
            await esperarTurno(def.dominio, politica.intervalo_ms);
          }
          peticiones += 1;
          let res: Awaited<ReturnType<typeof cargarPagina>>;
          try {
            res = await cargarPagina(page, url, captura);
          } catch (err) {
            res = {
              ok: false,
              bloqueado: false,
              error: err instanceof Error ? err.message : "Error al buscar con el navegador local.",
              status: null,
              url,
            };
          }
          if (!res.ok) {
            primerFallo ??= res;
            // Un bloqueo corta todo el mercado: insistir no ayuda.
            if (res.bloqueado) {
              if (politica) registrarBloqueo(def.dominio, politica.enfriamiento_ms);
              break;
            }
            continue;
          }
          algunaOk = true;
          ultimoStatus = res.status;
          if (peticiones === 1) urlConsultada = res.url;
          const nuevosLista: Listing[] = [];
          for (const a of res.anuncios) {
            if (aportados >= tarea.limite) break;
            if (dedup.has(a.id)) continue;
            dedup.set(a.id, a);
            aportados += 1;
            nuevosLista.push(a);
          }
          rindeAnterior = paginaRinde(control, nuevosLista);
          // Página sin anuncios nuevos: no hay más resultados en esta pasada.
          if (nuevosLista.length === 0) break;
          // Modo auto: si la página ya casi no trae anuncios relevantes, no pidas la siguiente.
          if (control?.adaptativo && !rindeAnterior) break;

          // Wallapop no pagina por URL: «Cargar más» y scroll infinito en la misma
          // pestaña (sin recargar la búsqueda) mientras sigan llegando anuncios relevantes.
          const clicsMax = clicsCargarMasWallapop(mercado, tarea, control);
          for (let clic = 0; clic < clicsMax && aportados < tarea.limite; clic++) {
            await new Promise((r) => setTimeout(r, PAUSA_ENTRE_PAGINAS_MS + Math.floor(Math.random() * 500)));
            const antes = await contarTarjetasWallapop(page);
            const accion = await pedirMasAnunciosWallapop(page);
            if (accion === "nada") break;
            peticiones += 1;
            const despues = await esperarMasTarjetasWallapop(page, antes);
            if (despues <= antes) break;
            // Deja que se hidraten precios e insignias de envío de las tarjetas nuevas.
            await new Promise((r) => setTimeout(r, 700));
            const nuevosMas: Listing[] = [];
            for (const a of await extraerAnunciosActuales(page, captura)) {
              if (aportados >= tarea.limite) break;
              if (dedup.has(a.id)) continue;
              dedup.set(a.id, a);
              aportados += 1;
              nuevosMas.push(a);
            }
            rindeAnterior = paginaRinde(control, nuevosMas);
            if (nuevosMas.length === 0) break;
            if (control?.adaptativo && !rindeAnterior) break;
          }
        }
        if (primerFallo?.bloqueado) break;
      }

      if (!algunaOk && primerFallo) {
        return {
          mercado,
          fuente_datos: "navegador",
          estado: primerFallo.bloqueado ? "bloqueado" : "error",
          url_consultada: primerFallo.url,
          anuncios: [],
          error: primerFallo.error,
          http_status: primerFallo.status,
          latencia_ms: Date.now() - inicio,
          peticiones,
          pasadas_ejecutadas: ejecutadas,
          retos_superados: retosSuperados,
          ...metricaJson(),
        };
      }

      return {
        mercado,
        fuente_datos: "navegador",
        estado: "ok",
        url_consultada: urlConsultada,
        anuncios: Array.from(dedup.values()),
        error: primerFallo?.bloqueado
          ? `Bloqueo parcial tras ${dedup.size} anuncios: ${primerFallo.error}`
          : null,
        http_status: ultimoStatus,
        latencia_ms: Date.now() - inicio,
        peticiones,
        pasadas_ejecutadas: ejecutadas,
        retos_superados: retosSuperados,
        ...metricaJson(),
      };
    } catch (err) {
      return {
        mercado,
        fuente_datos: "navegador",
        estado: "error",
        url_consultada: urlPrincipal,
        anuncios: [],
        error:
          err instanceof Error
            ? err.message
            : "Error al buscar con el navegador local.",
        http_status: null,
        latencia_ms: Date.now() - inicio,
        peticiones,
      };
    } finally {
      captura?.detener();
      await page.close().catch(() => {});
    }
  };

  if (browserExterno) return ejecutar(browserExterno);

  const modoResuelto =
    modoOverride ?? resolverModoNavegador(query.modo_navegador, [mercado]);

  try {
    return await conNavegadorSistema((b) => ejecutar(b), modoResuelto);
  } catch (err) {
    return {
      mercado,
      fuente_datos: "navegador",
      estado: "error",
      url_consultada: urlPrincipal,
      anuncios: [],
      error:
        err instanceof Error
          ? err.message
          : "No se pudo abrir el navegador local.",
      http_status: null,
      latencia_ms: Date.now() - inicio,
    };
  }
}

function formatearEurCorto(valor: number): string {
  return `${valor.toFixed(2).replace(".", ",")} €`;
}

function leerImporteOpcionEnvioWallapop(opcion: unknown): number | null {
  if (!opcion || typeof opcion !== "object") return null;
  const o = opcion as {
    discountCost?: { amount?: unknown; currency?: unknown } | null;
    cost?: { amount?: unknown; currency?: unknown } | null;
  };
  for (const bloque of [o.discountCost, o.cost]) {
    if (!bloque || typeof bloque !== "object") continue;
    const moneda =
      typeof bloque.currency === "string" ? bloque.currency.toUpperCase() : "EUR";
    if (moneda !== "EUR") continue;
    if (
      typeof bloque.amount === "number" &&
      Number.isFinite(bloque.amount) &&
      bloque.amount >= 0 &&
      bloque.amount <= 1_000_000
    ) {
      return redondearEuros(bloque.amount);
    }
  }
  return null;
}

function extraerEnvioWallapop(
  item: Record<string, unknown> | null,
  deliveryInfo: Record<string, unknown> | null,
  bodyText: string,
): {
  envioDisponible: boolean | null;
  envioEur: number | null;
  envioDetalle: string | null;
} {
  const shippingObj = item?.shipping as
    | {
        isShippingAllowedByUser?: unknown;
        isItemShippable?: unknown;
        userAllowsShipping?: unknown;
        itemIsShippable?: unknown;
      }
    | undefined;

  const allowedUser =
    typeof shippingObj?.isShippingAllowedByUser === "boolean"
      ? shippingObj.isShippingAllowedByUser
      : typeof shippingObj?.userAllowsShipping === "boolean"
        ? shippingObj.userAllowsShipping
        : null;
  const shippableItem =
    typeof shippingObj?.isItemShippable === "boolean"
      ? shippingObj.isItemShippable
      : typeof shippingObj?.itemIsShippable === "boolean"
        ? shippingObj.itemIsShippable
        : null;
  const deliveryAllowed =
    typeof deliveryInfo?.shippingAllowed === "boolean"
      ? deliveryInfo.shippingAllowed
      : null;

  let envioDisponible: boolean | null = null;
  if (deliveryAllowed !== null) {
    envioDisponible = deliveryAllowed;
  } else if (allowedUser !== null && shippableItem !== null) {
    envioDisponible = allowedUser && shippableItem;
  } else if (allowedUser !== null) {
    envioDisponible = allowedUser;
  } else if (shippableItem !== null) {
    envioDisponible = shippableItem;
  }

  if (envioDisponible === false) {
    return { envioDisponible: false, envioEur: null, envioDetalle: null };
  }

  const options = Array.isArray(deliveryInfo?.deliveryOptions)
    ? (deliveryInfo.deliveryOptions as Array<Record<string, unknown>>)
    : [];

  let minOffice: number | null = null;
  let minHome: number | null = null;
  let minAny: number | null = null;

  for (const opt of options) {
    const amount = leerImporteOpcionEnvioWallapop(opt);
    if (amount === null) continue;
    if (minAny === null || amount < minAny) minAny = amount;
    const method =
      typeof opt.method === "string" ? opt.method.toUpperCase() : "";
    if (method === "CARRIER_OFFICE" || method === "PICKUP_POINT") {
      if (minOffice === null || amount < minOffice) minOffice = amount;
    } else if (method === "BUYER_ADDRESS" || method === "HOME_DELIVERY") {
      if (minHome === null || amount < minHome) minHome = amount;
    }
  }

  if (minAny !== null) {
    let envioDetalle: string;
    if (minOffice !== null && minHome !== null && minOffice !== minHome) {
      envioDetalle = `Envío confirmado en ficha: ${formatearEurCorto(minOffice)} (punto de recogida) · ${formatearEurCorto(minHome)} (a domicilio).`;
    } else if (minAny === 0) {
      envioDetalle = "Envío gratis confirmado en ficha.";
    } else if (minHome !== null && minOffice === null) {
      envioDetalle = `Envío confirmado en ficha: ${formatearEurCorto(minHome)} (a domicilio).`;
    } else if (minOffice !== null && minHome === null) {
      envioDetalle = `Envío confirmado en ficha: ${formatearEurCorto(minOffice)} (punto de recogida).`;
    } else {
      envioDetalle = `Envío confirmado en ficha: ${formatearEurCorto(minAny)}.`;
    }
    return {
      envioDisponible: envioDisponible ?? true,
      envioEur: minAny,
      envioDetalle,
    };
  }

  // Respaldo DOM si no hubiera deliveryOptions en __NEXT_DATA__
  if (/Env[ií]o\s+gratis/i.test(bodyText)) {
    return {
      envioDisponible: envioDisponible ?? true,
      envioEur: 0,
      envioDetalle: "Envío gratis confirmado en ficha.",
    };
  }
  const domEnvioDesde = bodyText.match(
    /Env[ií]o[^\n]{0,60}\n\s*desde\s+(\d+(?:[.,]\d{1,2})?)\s*€/i,
  );
  if (domEnvioDesde?.[1]) {
    const parsed = parsearPrecioTexto(`${domEnvioDesde[1]} €`);
    if (parsed !== null) {
      return {
        envioDisponible: envioDisponible ?? true,
        envioEur: parsed,
        envioDetalle: `Envío confirmado en ficha desde ${formatearEurCorto(parsed)}.`,
      };
    }
  }

  return { envioDisponible, envioEur: null, envioDetalle: null };
}

function limpiarNombreVendedorWallapop(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const sinBadge = raw
    .replace(/(?:Perfil\s+verificado|Tienda\s+verificada|Wallapop\s+PRO)$/i, "")
    .trim();
  return limpiarTextoBreve(sinBadge, 110);
}

function extraerVendedorDomWallapop(bodyText: string): {
  nombre: string | null;
  esTiendaPro: boolean;
  valoracion: number | null;
  opiniones: number | null;
} {
  // 1) Formato con insignia explícita: "Enrique P.\nPerfil verificado\n4.7\n(54)"
  //    o "MultisportTech S.\nTienda verificada\n4.9\n(2739)"
  const conInsignia = bodyText.match(
    /(?:^|\n)([^\n€]{2,60}?)\s*\n?\s*(Perfil\s+verificado|Tienda\s+verificada|Wallapop\s+PRO|Profesional)\s+(\d(?:[.,]\d)?)\s*\((\d+)\)/i,
  );
  if (conInsignia) {
    const nombre = limpiarNombreVendedorWallapop(conInsignia[1]);
    const insignia = conInsignia[2] ?? "";
    const esTiendaPro = /Tienda|PRO|Profesional/i.test(insignia);
    const score = Number(conInsignia[3].replace(",", "."));
    const reviews = Number.parseInt(conInsignia[4], 10);
    return {
      nombre,
      esTiendaPro,
      valoracion: Number.isFinite(score) && score >= 0 && score <= 5 ? score : null,
      opiniones: Number.isInteger(reviews) && reviews >= 0 ? reviews : null,
    };
  }

  // 2) Formato sin insignia (p. ej. particular sin verificar): "Daniel S.\n4.9\n(228)"
  const sinInsigniaRe = /(?:^|\n)([^\n€]{2,60})\n(\d(?:[.,]\d)?)\s*\n?\s*\((\d+)\)/g;
  for (const m of bodyText.matchAll(sinInsigniaRe)) {
    const candidato = limpiarNombreVendedorWallapop(m[1]);
    if (
      !candidato ||
      !/\p{Letter}/u.test(candidato) ||
      /^(?:Estado|Env[ií]o|Editado|Denunciar|Caracter[ií]sticas|Descripci[oó]n|Destacado|Reserva|Inicio\/)/i.test(
        candidato,
      ) ||
      /\b(?:Klarna|plazos|TAE)\b/i.test(candidato)
    ) {
      continue;
    }
    const score = Number(m[2].replace(",", "."));
    const reviews = Number.parseInt(m[3], 10);
    if (Number.isFinite(score) && score >= 0 && score <= 5) {
      return {
        nombre: candidato,
        esTiendaPro: false,
        valoracion: score,
        opiniones: Number.isInteger(reviews) && reviews >= 0 ? reviews : null,
      };
    }
  }

  return { nombre: null, esTiendaPro: false, valoracion: null, opiniones: null };
}

export interface ResultadoDetalleWallapop {
  anuncio: Listing;
  envioDetalle: string | null;
}

const ESTADOS_VINTED =
  "Nuevo con etiquetas|Nuevo sin etiquetas|Muy bueno|Bueno|Satisfactorio|Como nuevo|Usado|Nuevo";

/**
 * Estado de una ficha de Vinted: primero el atributo «Estado» del DOM, luego el texto
 * de la página («Estado\nMuy bueno») y, por último, el `itemCondition` del JSON-LD
 * (solo «Nuevo»: `UsedCondition` no dice cuánto uso tiene). Función pura para pruebas.
 */
export function extraerEstadoVinted(fuentes: {
  atributos?: string | null;
  texto?: string | null;
  itemCondition?: unknown;
}): string | null {
  const enAtributo = (fuentes.atributos ?? "").match(
    new RegExp(`(?:^|\\n|Estado\\s*:?\\s*)(${ESTADOS_VINTED})\\b`, "i"),
  );
  if (enAtributo?.[1]) return limpiarTextoBreve(enAtributo[1], 120);
  const enTexto = (fuentes.texto ?? "").match(
    new RegExp(`Estado\\s*:?\\s*\\n?\\s*(${ESTADOS_VINTED})\\b`, "i"),
  );
  if (enTexto?.[1]) return limpiarTextoBreve(enTexto[1], 120);
  if (typeof fuentes.itemCondition === "string" && /NewCondition/i.test(fuentes.itemCondition)) {
    return "Nuevo";
  }
  return null;
}

/**
 * Extrae el detalle completo de un anuncio de Wallapop a partir de `#__NEXT_DATA__`
 * (`item`, `itemSeller`, `itemDeliveryInfo`), `JSON-LD` y respaldo DOM.
 * Función pura exportada para pruebas offline.
 */
export function extraerDetalleWallapopDeNextData(
  nextDataRaw: string | null,
  identificado: AnuncioIdentificado,
  dom: {
    h1: string;
    bodyText: string;
    imgs: string[];
    jsonLds: string[];
    seller?: string;
  },
): ResultadoDetalleWallapop | null {
  let item: Record<string, unknown> | null = null;
  let seller: Record<string, unknown> | null = null;
  let deliveryInfo: Record<string, unknown> | null = null;

  if (nextDataRaw) {
    try {
      const parsed = JSON.parse(nextDataRaw) as {
        props?: {
          pageProps?: {
            item?: Record<string, unknown>;
            itemSeller?: Record<string, unknown>;
            user?: Record<string, unknown>;
            seller?: Record<string, unknown>;
            itemDeliveryInfo?: Record<string, unknown>;
          };
        };
      };
      const pageProps = parsed?.props?.pageProps;
      item = pageProps?.item ?? null;
      seller =
        pageProps?.itemSeller ??
        pageProps?.user ??
        pageProps?.seller ??
        (item?.seller as Record<string, unknown> | undefined) ??
        (item?.user as Record<string, unknown> | undefined) ??
        null;
      deliveryInfo = pageProps?.itemDeliveryInfo ?? null;
    } catch {
      item = null;
    }
  }

  let productLd: Record<string, unknown> | null = null;
  for (const rawLd of dom.jsonLds) {
    try {
      const parsed = JSON.parse(rawLd) as Record<string, unknown>;
      if (parsed?.["@type"] === "Product") {
        productLd = parsed;
        break;
      }
    } catch {
      // Ignora JSON-LD inválido
    }
  }

  const titleObj = item?.title as { original?: unknown } | string | undefined;
  const titulo =
    limpiarTextoBreve(
      typeof titleObj === "string"
        ? titleObj
        : typeof titleObj?.original === "string"
          ? titleObj.original
          : null,
      300,
    ) ??
    limpiarTextoBreve(
      typeof productLd?.name === "string" ? productLd.name : null,
      300,
    ) ??
    limpiarTextoBreve(dom.h1, 300);

  if (!titulo) return null;

  const descObj = item?.description as
    | { original?: unknown }
    | string
    | undefined;
  const descripcion = limpiarTextoBreve(
    typeof descObj === "string"
      ? descObj
      : typeof descObj?.original === "string"
        ? descObj.original
        : null,
    4000,
  );

  const priceObj = item?.price as
    | { cash?: { amount?: unknown }; amount?: unknown }
    | number
    | undefined;
  const offers = productLd?.offers as Record<string, unknown> | undefined;
  const rawPrice =
    typeof priceObj === "number"
      ? priceObj
      : priceObj?.cash?.amount ?? priceObj?.amount ?? offers?.price;

  const precioEur =
    typeof rawPrice === "number" && Number.isFinite(rawPrice)
      ? redondearEuros(rawPrice)
      : typeof rawPrice === "string"
        ? parsearPrecioTexto(`${rawPrice} €`)
        : parsearPrecioTexto(dom.bodyText);

  const conditionObj = item?.condition as { text?: unknown; iconText?: unknown } | undefined;
  const estadoDeCondition =
    typeof conditionObj?.text === "string"
      ? conditionObj.text
      : typeof conditionObj?.iconText === "string"
        ? conditionObj.iconText
        : null;
  const characteristics =
    typeof item?.characteristics === "string" ? item.characteristics : "";
  const estadoDeChars = characteristics.split("·")[0]?.trim() || null;
  const estadoDomMatch = dom.bodyText.match(
    /Estado\s+(Sin abrir|Nuevo|Como nuevo|En buen estado|Buen estado|Bueno|En condiciones aceptables|Lo ha dado todo)/i,
  );
  const estado =
    limpiarTextoBreve(estadoDeCondition, 120) ??
    limpiarTextoBreve(estadoDeChars, 120) ??
    limpiarTextoBreve(estadoDomMatch?.[1], 120);

  const locObj = item?.location as
    | { city?: unknown; postalCode?: unknown; region?: unknown }
    | undefined;
  const locBreadMatch = dom.bodyText.match(
    /Inicio\/\s*[^/\n]+\/\s*([^/\n]{2,60})\//,
  );
  // Ciudad y código postal: el agente los compara con dónde vive el usuario para
  // sugerir quedar en persona.
  const cp =
    typeof locObj?.postalCode === "string" || typeof locObj?.postalCode === "number"
      ? String(locObj.postalCode).trim()
      : "";
  const ciudad =
    limpiarTextoBreve(typeof locObj?.city === "string" ? locObj.city : null, 120) ??
    limpiarTextoBreve(locBreadMatch?.[1], 120);
  const ubicacion = ciudad && /^\d{5}$/.test(cp) ? `${ciudad} (${cp})` : ciudad;

  const flagsObj = item?.flags as { reserved?: unknown; sold?: unknown } | undefined;
  const reservedObj = item?.reserved as { flag?: unknown } | boolean | undefined;
  const availability =
    typeof offers?.availability === "string" ? offers.availability : "";
  let reservado: boolean | null = null;
  if (
    flagsObj?.reserved === true ||
    flagsObj?.sold === true ||
    reservedObj === true ||
    (typeof reservedObj === "object" && reservedObj?.flag === true) ||
    /SoldOut|OutOfStock/i.test(availability)
  ) {
    reservado = true;
  } else if (/InStock/i.test(availability) || flagsObj?.reserved === false) {
    reservado = false;
  }

  const { envioDisponible, envioEur, envioDetalle } = extraerEnvioWallapop(
    item,
    deliveryInfo,
    dom.bodyText,
  );

  // Vendedor y reputación: primero pageProps.itemSeller (particulares + PRO/tienda),
  // después JSON-LD y respaldo DOM (con o sin insignia "Perfil verificado" / "Tienda verificada").
  const sellerStats = seller?.stats as
    | {
        ratingAverage?: unknown;
        ratings?: { reviews?: unknown };
        counters?: { reviews?: unknown };
      }
    | undefined;
  const sellerNameJson =
    typeof seller?.microName === "string"
      ? seller.microName
      : typeof seller?.micro_name === "string"
        ? seller.micro_name
        : typeof seller?.commercialName === "string"
          ? seller.commercialName
          : typeof seller?.commercial_name === "string"
            ? seller.commercial_name
            : typeof seller?.name === "string"
              ? seller.name
              : null;
  const offersSeller = offers?.seller as { name?: unknown } | undefined;
  const sellerNameLd =
    typeof offersSeller?.name === "string" ? offersSeller.name : null;

  const sellerDom = extraerVendedorDomWallapop(dom.bodyText);
  const esTiendaPro =
    (typeof seller?.sellerType === "string" &&
      /^(?:shop|pro|professional)$/i.test(seller.sellerType)) ||
    (typeof seller?.badgeType === "string" &&
      /^(?:shop|pro)$/i.test(seller.badgeType)) ||
    Boolean(seller?.extraInfoPro && typeof seller.extraInfoPro === "object") ||
    sellerDom.esTiendaPro ||
    Boolean(dom.seller && /Tienda\s+verificada|Wallapop\s+PRO/i.test(dom.seller));

  const nombreVendedorBase =
    limpiarNombreVendedorWallapop(sellerNameJson) ??
    sellerDom.nombre ??
    limpiarNombreVendedorWallapop(sellerNameLd) ??
    limpiarNombreVendedorWallapop(dom.seller);

  const vendedor =
    nombreVendedorBase && esTiendaPro && !/\(PRO\)$/i.test(nombreVendedorBase)
      ? `${nombreVendedorBase} (PRO)`.slice(0, 120)
      : nombreVendedorBase;

  const rawReviews =
    typeof sellerStats?.counters?.reviews === "number"
      ? sellerStats.counters.reviews
      : typeof seller?.reviewsCount === "number"
        ? seller.reviewsCount
        : sellerDom.opiniones;
  const vendedorOpiniones =
    rawReviews !== null && Number.isInteger(rawReviews) && rawReviews >= 0
      ? rawReviews
      : null;

  let rawScore: number | null = null;
  if (typeof sellerStats?.ratingAverage === "number") {
    rawScore = sellerStats.ratingAverage;
  } else if (typeof seller?.rating === "number") {
    rawScore = seller.rating;
  } else if (
    typeof sellerStats?.ratings?.reviews === "number" &&
    sellerStats.ratings.reviews > 5 &&
    sellerStats.ratings.reviews <= 100
  ) {
    rawScore = sellerStats.ratings.reviews / 20;
  } else if (sellerDom.valoracion !== null) {
    rawScore = sellerDom.valoracion;
  }
  if (rawScore !== null && rawScore > 5 && rawScore <= 100) {
    rawScore = rawScore / 20;
  }
  const vendedorValoracion =
    rawScore !== null &&
    Number.isFinite(rawScore) &&
    rawScore >= 0 &&
    rawScore <= 5 &&
    !(rawScore === 0 && vendedorOpiniones === 0)
      ? Math.round(rawScore * 100) / 100
      : null;

  const fechaModIso = fechaIso(item?.modifiedDate);
  const fechaCreacionIso = fechaIso(item?.creationDate ?? item?.createdDate);
  // La ficha solo muestra «Editado hace…»: no es la publicación. Si falta, la completa la búsqueda.
  const fechaPublicacion = fechaCreacionIso;

  const nextImgs: string[] = [];
  if (Array.isArray(item?.images)) {
    for (const imgEntry of item.images) {
      if (typeof imgEntry === "string") {
        nextImgs.push(imgEntry);
        continue;
      }
      if (!imgEntry || typeof imgEntry !== "object") continue;
      const urls = (imgEntry as { urls?: Record<string, unknown> }).urls;
      const candidata = urls?.medium ?? urls?.big ?? urls?.small;
      if (typeof candidata === "string") nextImgs.push(candidata);
    }
  }
  const ldImgs: string[] = [];
  if (typeof productLd?.image === "string") ldImgs.push(productLd.image);
  else if (Array.isArray(productLd?.image)) {
    for (const i of productLd.image) if (typeof i === "string") ldImgs.push(i);
  }
  // Fotos SOLO del anuncio principal: `item.images` de __NEXT_DATA__ y, si falta, el
  // JSON-LD del producto. Las imágenes del DOM (que incluyen tarjetas de «similares» y
  // «recomendados») solo se usan como último recurso y ya vienen limitadas a la galería.
  const fuenteImagenes =
    nextImgs.length > 0 ? nextImgs : ldImgs.length > 0 ? ldImgs : dom.imgs;
  const imagenes = Array.from(
    new Set(
      fuenteImagenes
        .filter((u) => !u.includes("placeholder") && u.includes("cdn.wallapop.com"))
        .map((u) => normalizarUrlImagenHttps(u))
        .filter((u): u is string => u !== null),
    ),
  ).slice(0, 8);

  const vistas =
    typeof item?.views === "number" && Number.isInteger(item.views) && item.views >= 0
      ? item.views
      : null;
  const favoritos =
    typeof item?.favorites === "number" &&
    Number.isInteger(item.favorites) &&
    item.favorites >= 0
      ? item.favorites
      : null;

  return {
    anuncio: {
      mercado: "wallapop",
      id: identificado.id,
      url: identificado.url,
      titulo,
      precio_eur: precioEur,
      envio_eur: envioEur,
      comisiones_eur: null,
      envio_disponible: envioDisponible,
      estado,
      ubicacion,
      fecha_publicacion: fechaPublicacion,
      ...(fechaModIso ? { fecha_modificacion: fechaModIso } : {}),
      vendedor,
      descripcion,
      imagen_url: imagenes[0] ?? null,
      imagenes,
      reservado,
      ...(vistas !== null ? { vistas } : {}),
      ...(favoritos !== null ? { favoritos } : {}),
      vendedor_valoracion: vendedorValoracion,
      vendedor_opiniones: vendedorOpiniones,
      garantia: null,
      fuente_datos: "navegador",
    },
    envioDetalle,
  };
}

/**
 * Inspecciona un anuncio individual en el navegador local del sistema
 * (principalmente Vinted, Wallapop y eBay).
 */
export async function inspeccionarEnNavegador(
  identificado: AnuncioIdentificado,
  modoSolicitado: ModoNavegador = "auto",
): Promise<ResultadoInspeccionNavegador> {
  const inicio = Date.now();
  const modoResuelto = resolverModoNavegador(modoSolicitado, [
    identificado.mercado,
  ]);

  // Mismo ritmo educado que la búsqueda, pero en eBay el enfriamiento de fichas
  // `/itm/` es independiente para que un 403 en una ficha no tumbe las búsquedas.
  const host = new URL(identificado.url).hostname.toLowerCase();
  const claveBloqueo = claveEnfriamientoInspeccion(host);
  const politica = POLITICA_RITMO[host];
  if (politica) {
    const restanteHost = enfriamientoRestante(host);
    const restanteFicha =
      claveBloqueo !== host ? enfriamientoRestante(claveBloqueo) : 0;
    const restante = Math.max(restanteHost, restanteFicha);
    if (restante > 0) {
      const minutos = Math.ceil(restante / 60_000);
      const error =
        restanteHost === 0 && claveBloqueo !== host
          ? `${host} bloqueó una ficha hace poco; Mercadillo no reintenta abrir fichas durante ${minutos} min para no alargar el bloqueo (las búsquedas siguen activas).`
          : `${host} bloqueó una petición hace poco; Mercadillo no reintenta durante ${minutos} min para no alargar el bloqueo.`;
      return {
        ok: false,
        estado: "bloqueado",
        anuncio: null,
        error,
        http_status: null,
        latencia_ms: Date.now() - inicio,
        modo_usado: null,
      };
    }
  }

  try {
    return await conNavegadorSistema(async (browser, modoReal) => {
      const page = await prepararPagina(browser, true);
      try {
        if (politica) await esperarTurno(host, politica.intervalo_ms);
        const nav = await navegarConEsperaDeReto(page, identificado.url);
        const status = nav.status;
        const tituloInicial = nav.titulo;
        const htmlInicial = nav.html;
        const bloqueoInicial = nav.bloqueo;
        if (bloqueoInicial.bloqueado && politica) {
          registrarBloqueo(claveBloqueo, politica.enfriamiento_ms);
        }
        if (bloqueoInicial.bloqueado) {
          return {
            ok: false,
            estado: "bloqueado",
            anuncio: null,
            error: bloqueoInicial.motivo,
            http_status: status,
            latencia_ms: Date.now() - inicio,
            modo_usado: modoReal,
          };
        }

        await page
          .waitForSelector("h1, script[type='application/ld+json']", {
            timeout: ESPERA_RENDER_MS,
          })
          .catch(() => {});

        if (identificado.mercado === "wallapop") {
          await new Promise((r) => setTimeout(r, 800));
          await rechazarCookiesWallapop(page).catch(() => false);
        }

        const tituloPag = await page.title().catch(() => tituloInicial);
        const html = await page.content().catch(() => htmlInicial);
        const bloqueoFinal = detectarBloqueoNavegador(status, tituloPag, html);
        if (bloqueoFinal.bloqueado) {
          if (politica) {
            registrarBloqueo(claveBloqueo, politica.enfriamiento_ms);
          }
          return {
            ok: false,
            estado: "bloqueado",
            anuncio: null,
            error: bloqueoFinal.motivo,
            http_status: status,
            latencia_ms: Date.now() - inicio,
            modo_usado: modoReal,
          };
        }

        if (identificado.mercado === "milanuncios") {
          const parsed = parsearDetalleMilanuncios(html, identificado.url);
          if (parsed) {
            return {
              ok: true,
              estado: "ok",
              anuncio: { ...parsed, fuente_datos: "navegador" },
              error: null,
              http_status: status,
              latencia_ms: Date.now() - inicio,
              modo_usado: modoReal,
            };
          }
        }
        if (identificado.mercado === "cashconverters") {
          const parsed = parsearDetalleCashConverters(html, identificado.url);
          if (parsed) {
            return {
              ok: true,
              estado: "ok",
              anuncio: { ...parsed, fuente_datos: "navegador" },
              error: null,
              http_status: status,
              latencia_ms: Date.now() - inicio,
              modo_usado: modoReal,
            };
          }
        }

        const dom = await page.evaluate((mkt: string) => {
          const jsonLds: string[] = [];
          for (const s of document.querySelectorAll(
            'script[type="application/ld+json"]',
          )) {
            if (s.textContent) jsonLds.push(s.textContent);
          }
          const nextData =
            document.querySelector("#__NEXT_DATA__")?.textContent || null;
          const h1 = document.querySelector("h1")?.textContent?.trim() || "";
          const descEl = document.querySelector(
            '[itemprop="description"], [data-testid="item-description"], .item-description, .x-item-description, .ux-layout-section-evo__item--table-view',
          );
          const desc = descEl?.textContent?.trim() || "";
          const bodyText = (document.body?.innerText || "").slice(0, 7000);
          const ebayShipping =
            document
              .querySelector(".ux-labels-values--shipping, [class*='shipping']")
              ?.textContent?.replace(/\s+/g, " ")
              .trim() || "";
          const ebayCondition =
            document
              .querySelector(
                ".x-item-condition-text, [data-testid='x-item-condition-text']",
              )
              ?.textContent?.replace(/\s+/g, " ")
              .trim() || "";
          const ebaySeller =
            document
              .querySelector(
                ".x-sellercard-atf__info__about-seller, [data-testid='ux-seller-section']",
              )
              ?.textContent?.replace(/\s+/g, " ")
              .trim() || "";
          // Zona de precio y compra: dice si es subasta («Puja actual», «Pujar») o
          // compra directa («Cómpralo ya»), sin mezclar artículos similares de la página.
          const ebayBuyBox = Array.from(
            document.querySelectorAll(
              ".x-buybox, [data-testid='x-buybox'], .x-price-section, .x-bid-price, .x-bid-action, [data-testid='x-bid-price'], [data-testid='x-bin-action']",
            ),
          )
            .map((el) => el.textContent?.replace(/\s+/g, " ").trim() || "")
            .join(" · ")
            .slice(0, 1500);

          const imgs: string[] = [];
          for (const img of document.querySelectorAll<HTMLImageElement>("img")) {
            const src =
              img.getAttribute("src") || img.getAttribute("data-src") || "";
            if (!src.startsWith("https://")) continue;
            if (mkt === "vinted") {
              if (!src.includes("vinted.net") || !src.includes("/f800/"))
                continue;
            } else if (mkt === "wallapop") {
              if (!src.includes("cdn.wallapop.com")) continue;
              // Las tarjetas de «similares/recomendados» enlazan a otros /item/ y viven
              // en secciones propias: sus fotos no son del anuncio.
              if (img.closest('a[href*="/item/"]')) continue;
              let relacionada = false;
              let nodo: Element | null = img.parentElement;
              for (let i = 0; nodo && i < 14; i++, nodo = nodo.parentElement) {
                const marca = `${nodo.getAttribute("class") || ""} ${nodo.getAttribute("data-testid") || ""} ${nodo.getAttribute("aria-label") || ""} ${nodo.id || ""}`;
                if (/similar|related|recommend|relacionad|recomendad|otros-productos|more-items/i.test(marca)) {
                  relacionada = true;
                  break;
                }
              }
              if (relacionada) continue;
            } else if (mkt === "ebay") {
              if (!src.includes("ebayimg.com/images/g/")) continue;
            }
            imgs.push(src);
          }

          let seller = "";
          for (const a of document.querySelectorAll<HTMLAnchorElement>(
            'a[href*="/member/"], a[href*="/user/"]',
          )) {
            const href = a.getAttribute("href") || "";
            if (/\/member\/(?:signup|login)/i.test(href)) continue;
            if (mkt === "vinted" && !/\/member\/\d+/.test(href)) continue;
            const txt = a.textContent?.trim() || "";
            if (txt) {
              seller = txt;
              break;
            }
          }

          // Vinted: id del vendedor para leer su ubicación en el perfil.
          let vendedorId = "";
          for (const a of document.querySelectorAll<HTMLAnchorElement>("a[href]")) {
            const href = a.getAttribute("href") || "";
            const m =
              href.match(/receiver_id=(\d+)/) ??
              (/\/member\/(?:signup|login)/i.test(href) ? null : href.match(/\/member\/(\d+)/));
            if (m?.[1]) {
              vendedorId = m[1];
              break;
            }
          }

          // Vinted: el bloque de atributos (Marca, Talla, Estado…) suele quedar más allá
          // de los primeros 7000 caracteres (menú de categorías): se lee aparte.
          let vintedEstado = "";
          let vintedDetalle = "";
          if (mkt === "vinted") {
            vintedEstado = Array.from(
              document.querySelectorAll(
                '[data-testid="item-attributes-status"], [data-testid*="item-attributes-status"], [data-testid*="item-status"], [itemprop="itemCondition"]',
              ),
            )
              .map((el) => el.textContent?.replace(/\s+/g, " ").trim() || "")
              .filter(Boolean)
              .join("\n")
              .slice(0, 400);
            const completo = document.body?.innerText || "";
            const idx = completo.search(/\nEstado\s*\n|\nEstado\s*:/);
            vintedDetalle = idx >= 0 ? completo.slice(Math.max(0, idx - 400), idx + 600) : "";
          }

          return {
            jsonLds,
            nextData,
            h1,
            desc,
            bodyText,
            vintedEstado,
            vintedDetalle,
            imgs,
            seller,
            vendedorId,
            ebayShipping,
            ebayCondition,
            ebaySeller,
            ebayBuyBox,
          };
        }, identificado.mercado);

        // Rama dedicada Wallapop (__NEXT_DATA__ + JSON-LD + DOM)
        if (identificado.mercado === "wallapop") {
          const wpRes = extraerDetalleWallapopDeNextData(
            dom.nextData,
            identificado,
            dom,
          );
          if (wpRes) {
            return {
              ok: true,
              estado: "ok",
              anuncio: wpRes.anuncio,
              error: null,
              http_status: status,
              latencia_ms: Date.now() - inicio,
              modo_usado: modoReal,
              envio_detalle: wpRes.envioDetalle,
            };
          }
        }

        let productLd: Record<string, unknown> | null = null;
        for (const rawLd of dom.jsonLds) {
          try {
            const parsed = JSON.parse(rawLd) as Record<string, unknown>;
            if (parsed?.["@type"] === "Product") {
              productLd = parsed;
              break;
            }
          } catch {
            // Ignora JSON-LD inválido
          }
        }

        const offers = productLd?.offers as Record<string, unknown> | undefined;
        const titulo =
          limpiarTextoBreve(
            typeof productLd?.name === "string" ? productLd.name : null,
            300,
          ) ??
          limpiarTextoBreve(dom.h1, 300) ??
          limpiarTextoBreve(tituloPag, 300);

        if (!titulo) {
          return {
            ok: false,
            estado: "error",
            anuncio: null,
            error: "No se pudo extraer información del anuncio en la página.",
            http_status: status,
            latencia_ms: Date.now() - inicio,
            modo_usado: modoReal,
          };
        }

        const rawPrice = offers?.price;
        const precioEur =
          typeof rawPrice === "number" && Number.isFinite(rawPrice)
            ? redondearEuros(rawPrice)
            : typeof rawPrice === "string"
              ? parsearPrecioTexto(`${rawPrice} €`)
              : parsearPrecioTexto(dom.bodyText);

        let envioEur: number | null = null;
        if (identificado.mercado === "ebay") {
          const shippingDetails = Array.isArray(offers?.shippingDetails)
            ? (offers.shippingDetails as Array<Record<string, unknown>>)
            : [];
          const rateVal = (
            shippingDetails[0]?.shippingRate as
              | { value?: unknown; currency?: unknown }
              | undefined
          )?.value;
          if (typeof rateVal === "number" && Number.isFinite(rateVal)) {
            envioEur = redondearEuros(rateVal);
          } else if (typeof rateVal === "string") {
            envioEur = parsearPrecioTexto(`${rateVal} EUR`);
          }
          if (envioEur === null) {
            envioEur = extraerEnvioEbayTexto(dom.ebayShipping);
          }
        }

        let comisionesEur: number | null =
          identificado.mercado === "ebay" ? 0 : null;
        if (identificado.mercado === "vinted" && precioEur !== null) {
          const mTasa = dom.bodyText.match(
            /(\d+(?:[.,]\d{1,2})?)\s*€\s*incl\.\s*tasa\s+de\s+Vinted/i,
          );
          const conTasa = mTasa?.[1]
            ? parsearPrecioTexto(`${mTasa[1]} €`)
            : null;
          if (conTasa !== null && conTasa >= precioEur) {
            comisionesEur = redondearEuros(conTasa - precioEur);
          }
        }

        let descripcion =
          limpiarTextoBreve(
            typeof productLd?.description === "string"
              ? productLd.description
              : null,
            4000,
          ) ?? limpiarTextoBreve(dom.desc, 4000);
        if (identificado.mercado === "ebay" && descripcion) {
          // Limpia repetición estándar de la definición de estado de eBay si hay notas del vendedor
          const notasMatch = dom.desc.match(/Notas del vendedor\s*([^\n]{3,600})/i);
          if (notasMatch?.[1]) {
            descripcion = limpiarTextoBreve(
              `Notas del vendedor: ${notasMatch[1]} · ${dom.ebayShipping}`,
              4000,
            );
          }
        }

        let estado: string | null = null;
        if (identificado.mercado === "ebay") {
          const mCond = dom.ebayCondition.match(
            /^(Usado|De segunda mano|Nuevo|Como nuevo|Abierto,\s*sin usar|Reacondicionado|Para piezas)/i,
          );
          estado = limpiarTextoBreve(mCond?.[1], 120);
        } else if (identificado.mercado === "vinted") {
          estado = extraerEstadoVinted({
            atributos: dom.vintedEstado,
            texto: `${dom.vintedDetalle}\n${dom.bodyText}`,
            itemCondition: offers?.itemCondition,
          });
        } else {
          const estadoMatch = dom.bodyText.match(
            /Estado\s*\n?\s*(Nuevo con etiquetas|Nuevo sin etiquetas|Muy bueno|Bueno|Satisfactorio|Como nuevo|Usado|Nuevo)/i,
          );
          estado = limpiarTextoBreve(estadoMatch?.[1], 120);
        }

        let ubicacion: string | null = null;
        if (identificado.mercado === "ebay") {
          const mLoc = dom.ebayShipping.match(
            /Ubicado en:\s*([^.\n]{2,90}?)(?:Entrega:|Las\s+|$)/i,
          );
          ubicacion = limpiarTextoBreve(mLoc?.[1], 120);
        } else if (identificado.mercado === "vinted" && dom.vendedorId) {
          // La ficha de Vinted no dice dónde está el vendedor; su perfil sí («Francia»,
          // «Madrid, España»…). Sirve al agente para sugerir quedar si está cerca.
          try {
            await page.goto(`https://www.vinted.es/member/${dom.vendedorId}`, {
              waitUntil: "domcontentloaded",
              timeout: 15_000,
            });
            const perfil = await page.evaluate(() => (document.body?.innerText || "").slice(0, 3000));
            const mPerfil = perfil.match(/Sobre m[ií]:\s*\n\s*([^\n]{2,80})/i);
            ubicacion = limpiarTextoBreve(mPerfil?.[1], 120);
          } catch {
            // Sin ubicación: el agente lo verá como desconocida.
          }
        }

        let vendedor = limpiarTextoBreve(dom.seller, 120);
        let vendedorOpiniones: number | null = null;
        if (identificado.mercado === "ebay" && dom.ebaySeller) {
          const mSell = dom.ebaySeller.match(/^([^\s(]{2,60})\s*\((\d+)\)/);
          if (mSell?.[1]) {
            vendedor = limpiarTextoBreve(mSell[1], 120);
            const op = Number.parseInt(mSell[2], 10);
            if (Number.isInteger(op) && op >= 0) vendedorOpiniones = op;
          }
        }

        const fechaMatch = `${dom.bodyText}\n${dom.vintedDetalle}`.match(/Subido\s+([^\n·]{3,40})/i);
        const fechaPublicacion = limpiarTextoBreve(fechaMatch?.[1], 80);

        const availability =
          typeof offers?.availability === "string" ? offers.availability : "";
        let reservado: boolean | null = null;
        if (/InStock/i.test(availability)) {
          reservado = false;
        } else if (/SoldOut|OutOfStock/i.test(availability)) {
          reservado = true;
        } else if (/\bVendido\b|\bReservado\b/i.test(dom.bodyText.slice(0, 500))) {
          reservado = true;
        }

        const ldImages: string[] = [];
        if (typeof productLd?.image === "string") ldImages.push(productLd.image);
        else if (Array.isArray(productLd?.image)) {
          for (const i of productLd.image) {
            if (typeof i === "string") ldImages.push(i);
          }
        }
        const imagenes = Array.from(
          new Set(
            [...ldImages, ...dom.imgs]
              .map((u) => normalizarUrlImagenHttps(u))
              .filter((u): u is string => u !== null)
              .map((u) =>
                identificado.mercado === "ebay" ? normalizarImagenEbay(u) : u,
              ),
          ),
        ).slice(0, 8);

        const anuncio: Listing = {
          mercado: identificado.mercado,
          id: identificado.id,
          url: identificado.url,
          titulo,
          precio_eur: precioEur,
          envio_eur: envioEur,
          comisiones_eur: comisionesEur,
          envio_disponible:
            identificado.mercado === "vinted" ||
            identificado.mercado === "ebay"
              ? true
              : null,
          estado,
          ubicacion,
          fecha_publicacion: fechaPublicacion,
          vendedor,
          descripcion,
          imagen_url: imagenes[0] ?? null,
          imagenes,
          reservado,
          ...(identificado.mercado === "ebay"
            ? { es_subasta: detectarSubastaEbay(dom.ebayBuyBox) }
            : {}),
          vendedor_valoracion: null,
          vendedor_opiniones: vendedorOpiniones,
          garantia: null,
          fuente_datos: "navegador",
        };

        return {
          ok: true,
          estado: "ok",
          anuncio,
          error: null,
          http_status: status,
          latencia_ms: Date.now() - inicio,
          modo_usado: modoReal,
        };
      } catch (err) {
        return {
          ok: false,
          estado: "error",
          anuncio: null,
          error:
            err instanceof Error
              ? err.message
              : "Error al inspeccionar el anuncio con el navegador local.",
          http_status: null,
          latencia_ms: Date.now() - inicio,
          modo_usado: modoReal,
        };
      } finally {
        await page.close().catch(() => {});
      }
    }, modoResuelto);
  } catch (err) {
    return {
      ok: false,
      estado: "error",
      anuncio: null,
      error:
        err instanceof Error
          ? err.message
          : "No se pudo abrir el navegador local.",
      http_status: null,
      latencia_ms: Date.now() - inicio,
      modo_usado: null,
    };
  }
}
