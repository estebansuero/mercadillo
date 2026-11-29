import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import puppeteer, { type Browser, type Page } from "puppeteer-core";
import {
  redondearEuros,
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
  enfriamientoRestante,
  esperarTurno,
  POLITICA_RITMO,
  registrarBloqueo,
} from "../markets/ritmo.js";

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
}

export interface ResultadoInspeccionNavegador {
  ok: boolean;
  estado: "ok" | "bloqueado" | "error";
  anuncio: Listing | null;
  error: string | null;
  http_status: number | null;
  latencia_ms: number;
  modo_usado: ModoNavegadorEfectivo | null;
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

function inferirNombreNavegador(ruta: string): string {
  const lower = ruta.toLowerCase();
  if (lower.includes("msedge") || lower.includes("microsoft edge")) {
    return "Microsoft Edge";
  }
  if (lower.includes("brave")) return "Brave";
  if (lower.includes("chromium")) return "Chromium";
  if (lower.includes("chrome")) return "Google Chrome";
  return path.basename(ruta);
}

function candidatosNavegadorSistema(): string[] {
  const plataforma = process.platform;
  if (plataforma === "win32") {
    const localAppData = process.env.LOCALAPPDATA ?? "";
    const programFiles = process.env.PROGRAMFILES ?? "C:\\Program Files";
    const programFilesX86 =
      process.env["PROGRAMFILES(X86)"] ?? "C:\\Program Files (x86)";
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

  if (plataforma === "darwin") {
    return [
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
      "/Applications/Chromium.app/Contents/MacOS/Chromium",
      "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
    ];
  }

  return [
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/usr/bin/microsoft-edge",
    "/usr/bin/brave-browser",
    "/snap/bin/chromium",
  ];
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
 * Lanza Chrome/Edge con interfaz real (no headless: Wallapop y eBay bloquean el
 * modo headless) pero sin crear ninguna ventana, y conecta Puppeteer por CDP.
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
      "--remote-debugging-port=0",
      "--no-startup-window",
      // La ventana minimizada no está visible: evita que Chrome congele la página.
      "--disable-backgrounding-occluded-windows",
      "--disable-renderer-backgrounding",
      "--disable-background-timer-throttling",
    ],
    { windowsHide: true, stdio: ["ignore", "ignore", "pipe"] },
  );
  try {
    const endpoint = await new Promise<string>((resolve, reject) => {
      let buffer = "";
      const temporizador = setTimeout(
        () => reject(new Error("Chrome no expuso el endpoint de DevTools a tiempo.")),
        15_000,
      );
      proceso.once("exit", (code) => {
        clearTimeout(temporizador);
        reject(new Error(`Chrome terminó al arrancar (código ${code}).`));
      });
      proceso.stderr?.on("data", (d: Buffer) => {
        buffer += d.toString();
        const m = buffer.match(/DevTools listening on (ws:\/\/\S+)/);
        if (m?.[1]) {
          clearTimeout(temporizador);
          resolve(m[1]);
        }
      });
    });
    const browser = await puppeteer.connect({
      browserWSEndpoint: endpoint,
      defaultViewport: { width: 1280, height: 900 },
    });
    navegadoresSinVentana.add(browser);
    return { browser, proceso };
  } catch (err) {
    proceso.kill();
    throw err;
  }
}

/** Crea una página sin robar el foco cuando el navegador se lanzó sin ventana. */
async function nuevaPagina(browser: Browser): Promise<Page> {
  if (!navegadoresSinVentana.has(browser)) return browser.newPage();
  const sesion = await browser.target().createCDPSession();
  try {
    const { targetId } = (await sesion.send("Target.createTarget", {
      url: "about:blank",
      newWindow: true,
      background: true,
      windowState: "minimized",
    } as never)) as { targetId: string };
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

/**
 * Ejecuta una función con una instancia efímera y aislada del navegador local
 * del sistema (perfil temporal limpio en `os.tmpdir()` que se elimina al cerrar).
 * - `minimizado`: Chrome con interfaz real pero sin ventanas visibles ni robo de foco.
 * - `visible`: ventana normal (depuración).
 * - Si el lanzamiento con interfaz falla (p. ej. servidor sin GUI), cae a `headless`.
 */
export async function conNavegadorSistema<T>(
  fn: (browser: Browser, modoReal: ModoNavegadorEfectivo) => Promise<T>,
  modo: ModoNavegadorEfectivo = "headless",
): Promise<T> {
  const info = detectarNavegadorSistema();
  if (!info.disponible || !info.ejecutable) {
    throw new Error(
      "No se encontró Chrome/Edge/Chromium instalado en el sistema (ni MERCADILLO_BROWSER_PATH).",
    );
  }

  const userDataDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "mercadillo-browser-"),
  );

  const baseArgs = [
    "--lang=es-ES",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-extensions",
  ];

  let browser: Browser;
  let proceso: ChildProcess | null = null;
  let modoReal: ModoNavegadorEfectivo = modo;

  const lanzarHeadless = () =>
    puppeteer.launch({
      executablePath: info.ejecutable as string,
      headless: true,
      userDataDir,
      args: [...baseArgs, "--disable-gpu"],
    });

  if (modo === "headless") {
    browser = await lanzarHeadless();
  } else if (modo === "minimizado") {
    try {
      ({ browser, proceso } = await lanzarSinVentana(info.ejecutable, userDataDir, baseArgs));
    } catch {
      modoReal = "headless";
      browser = await lanzarHeadless();
    }
  } else {
    try {
      browser = await puppeteer.launch({
        executablePath: info.ejecutable,
        headless: false,
        userDataDir,
        args: baseArgs,
      });
    } catch {
      modoReal = "headless";
      browser = await lanzarHeadless();
    }
  }

  try {
    return await fn(browser, modoReal);
  } finally {
    await browser.close().catch(() => {});
    if (proceso && proceso.exitCode === null) {
      await new Promise((r) => setTimeout(r, 300));
      if (proceso.exitCode === null) proceso.kill();
    }
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 3 });
    } catch {
      // Ignora bloqueos transitorios de ficheros en Windows al cerrar Chrome
    }
  }
}

async function prepararPagina(
  browser: Browser,
  bloquearImagenes = true,
): Promise<Page> {
  const page = await nuevaPagina(browser);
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
    card.envioFlag === true || /env[ií]o\s+disponible/i.test(textoCompleto)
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
  if (/¡C[oó]mpralo ya!/i.test(card.text || "")) descPartes.push("Cómpralo ya");
  else if (/o\s+Mejor\s+oferta/i.test(card.text || ""))
    descPartes.push("Admite mejor oferta");
  else if (/\bpujas?\b/i.test(card.text || "")) descPartes.push("Subasta");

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
    vendedor_valoracion: null,
    vendedor_opiniones: null,
    garantia: null,
    fuente_datos: "navegador",
  };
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
        const shippingIcon = card.querySelector(
          '[aria-label*="envío" i], [title*="envío" i], [class*="shipping" i], [data-testid*="shipping" i]',
        );

        out.push({
          href,
          title: label,
          alt: img?.getAttribute("alt") || "",
          text: card.innerText || "",
          img: img?.getAttribute("src") || img?.getAttribute("data-src") || "",
          priceText: priceEl?.innerText || "",
          envioFlag: shippingIcon ? true : null,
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
  ): Promise<
    | { ok: true; anuncios: Listing[]; status: number | null; url: string }
    | { ok: false; bloqueado: boolean; error: string; status: number | null; url: string }
  > => {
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

    const tarjetas = await extraerTarjetasEnPagina(page, mercado);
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
    return { ok: true, anuncios, status, url: page.url() };
  };

  const ejecutar = async (browser: Browser): Promise<ResultadoBusquedaNavegador> => {
    const page = await prepararPagina(browser, true);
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
            res = await cargarPagina(page, url);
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

function extraerDetalleWallapopDeNextData(
  nextDataRaw: string | null,
  identificado: AnuncioIdentificado,
  dom: {
    h1: string;
    bodyText: string;
    imgs: string[];
    jsonLds: string[];
  },
): Listing | null {
  let item: Record<string, unknown> | null = null;
  let user: Record<string, unknown> | null = null;

  if (nextDataRaw) {
    try {
      const parsed = JSON.parse(nextDataRaw) as {
        props?: {
          pageProps?: {
            item?: Record<string, unknown>;
            user?: Record<string, unknown>;
          };
        };
      };
      item = parsed?.props?.pageProps?.item ?? null;
      user =
        parsed?.props?.pageProps?.user ??
        (item?.user as Record<string, unknown> | undefined) ??
        null;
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

  const characteristics =
    typeof item?.characteristics === "string" ? item.characteristics : "";
  const estadoDeChars = characteristics.split("·")[0]?.trim() || null;
  const estadoDomMatch = dom.bodyText.match(
    /Estado\s+(Sin abrir|Nuevo|Como nuevo|En buen estado|Bueno|En condiciones aceptables|Lo ha dado todo)/i,
  );
  const estado =
    limpiarTextoBreve(estadoDeChars, 120) ??
    limpiarTextoBreve(estadoDomMatch?.[1], 120);

  const locObj = item?.location as
    | { city?: unknown; postalCode?: unknown; region?: unknown }
    | undefined;
  const locBreadMatch = dom.bodyText.match(
    /Inicio\/\s*[^/\n]+\/\s*([^/\n]{2,60})\//,
  );
  const ubicacion =
    limpiarTextoBreve(
      typeof locObj?.city === "string" ? locObj.city : null,
      120,
    ) ?? limpiarTextoBreve(locBreadMatch?.[1], 120);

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
  } else if (/InStock/i.test(availability)) {
    reservado = false;
  }

  const shippingObj = item?.shipping as
    | { userAllowsShipping?: unknown; itemIsShippable?: unknown }
    | undefined;
  const envioDisponible =
    typeof shippingObj?.userAllowsShipping === "boolean"
      ? shippingObj.userAllowsShipping
      : typeof shippingObj?.itemIsShippable === "boolean"
        ? shippingObj.itemIsShippable
        : null;

  const userMicroName =
    typeof user?.microName === "string"
      ? user.microName
      : typeof user?.name === "string"
        ? user.name
        : null;
  const sellerRatingDom = dom.bodyText.match(
    /([A-ZÁÉÍÓÚÑ][^\n]{1,40}?)\s+Perfil verificado\s+(\d(?:[.,]\d)?)\s*\((\d+)\)/,
  );
  const vendedor =
    limpiarTextoBreve(userMicroName, 120) ??
    limpiarTextoBreve(sellerRatingDom?.[1], 120);

  const rawScore =
    typeof user?.rating === "number"
      ? user.rating
      : sellerRatingDom?.[2]
        ? Number(sellerRatingDom[2].replace(",", "."))
        : null;
  const vendedorValoracion =
    rawScore !== null && Number.isFinite(rawScore) && rawScore >= 0 && rawScore <= 5
      ? Math.round(rawScore * 100) / 100
      : null;

  const rawReviews =
    typeof user?.reviewsCount === "number"
      ? user.reviewsCount
      : sellerRatingDom?.[3]
        ? Number.parseInt(sellerRatingDom[3], 10)
        : null;
  const vendedorOpiniones =
    rawReviews !== null && Number.isInteger(rawReviews) && rawReviews >= 0
      ? rawReviews
      : null;

  const fechaMatch = dom.bodyText.match(/Editado\s+([^\n]{3,40})/i);
  const fechaPublicacion = limpiarTextoBreve(fechaMatch?.[1], 80);

  const nextImgs: string[] = [];
  if (Array.isArray(item?.images)) {
    for (const imgEntry of item.images) {
      if (!imgEntry || typeof imgEntry !== "object") continue;
      const urls = (imgEntry as { urls?: Record<string, unknown> }).urls;
      const candidata = urls?.medium ?? urls?.big ?? urls?.small;
      if (typeof candidata === "string") nextImgs.push(candidata);
    }
  }
  const imagenes = Array.from(
    new Set(
      [...nextImgs, ...dom.imgs]
        .filter((u) => !u.includes("placeholder") && u.includes("cdn.wallapop.com"))
        .map((u) => normalizarUrlImagenHttps(u))
        .filter((u): u is string => u !== null),
    ),
  ).slice(0, 8);

  return {
    mercado: "wallapop",
    id: identificado.id,
    url: identificado.url,
    titulo,
    precio_eur: precioEur,
    envio_eur: null,
    comisiones_eur: null,
    envio_disponible: envioDisponible,
    estado,
    ubicacion,
    fecha_publicacion: fechaPublicacion,
    vendedor,
    descripcion,
    imagen_url: imagenes[0] ?? null,
    imagenes,
    reservado,
    vendedor_valoracion: vendedorValoracion,
    vendedor_opiniones: vendedorOpiniones,
    garantia: null,
    fuente_datos: "navegador",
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

  // Mismo ritmo educado que la búsqueda: inspeccionar 5 fichas seguidas sin pausa
  // provocaba 403 en eBay, y reintentar durante el bloqueo solo lo alarga.
  const host = new URL(identificado.url).hostname.toLowerCase();
  const politica = POLITICA_RITMO[host];
  if (politica) {
    const restante = enfriamientoRestante(host);
    if (restante > 0) {
      return {
        ok: false,
        estado: "bloqueado",
        anuncio: null,
        error: `${host} bloqueó una petición hace poco; Mercadillo no reintenta durante ${Math.ceil(restante / 60_000)} min para no alargar el bloqueo.`,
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
          registrarBloqueo(host, politica.enfriamiento_ms);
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
        }

        const tituloPag = await page.title().catch(() => tituloInicial);
        const html = await page.content().catch(() => htmlInicial);
        const bloqueoFinal = detectarBloqueoNavegador(status, tituloPag, html);
        if (bloqueoFinal.bloqueado) {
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

          return {
            jsonLds,
            nextData,
            h1,
            desc,
            bodyText,
            imgs,
            seller,
            ebayShipping,
            ebayCondition,
            ebaySeller,
          };
        }, identificado.mercado);

        // Rama dedicada Wallapop (__NEXT_DATA__ + JSON-LD + DOM)
        if (identificado.mercado === "wallapop") {
          const wpAnuncio = extraerDetalleWallapopDeNextData(
            dom.nextData,
            identificado,
            dom,
          );
          if (wpAnuncio) {
            return {
              ok: true,
              estado: "ok",
              anuncio: wpAnuncio,
              error: null,
              http_status: status,
              latencia_ms: Date.now() - inicio,
              modo_usado: modoReal,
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

        const fechaMatch = dom.bodyText.match(/Subido\s+([^\n·]{3,40})/i);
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
