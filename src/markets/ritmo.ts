import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  normalizarTexto,
  obtenerRutaSesion,
  type FuenteDatos,
  type Listing,
  type Mercado,
  type OrdenBusqueda,
  type Profundidad,
  type SearchQueryParsed,
} from "../core/index.js";

/**
 * Ritmo educado por plataforma, compartido entre procesos (CLI y MCP):
 *
 * - `esperarTurno`: intervalo mínimo entre peticiones al mismo host.
 * - Caché en disco de páginas HTML (TTL corto) para que refinar o repetir una
 *   búsqueda no vuelva a golpear la plataforma.
 * - Enfriamiento tras un bloqueo/CAPTCHA: durante N minutos no se vuelve a
 *   consultar ese host (insistir solo alarga el bloqueo) y se informa con honestidad.
 *
 * No intenta evadir ninguna protección: solo reduce el número de peticiones.
 */

interface EstadoHost {
  ultimo_ms: number;
  bloqueado_hasta_ms: number;
}

type EstadoRitmo = Record<string, EstadoHost>;

function directorioBase(): string {
  return path.dirname(obtenerRutaSesion());
}

function rutaEstado(): string {
  return path.join(directorioBase(), "ritmo.json");
}

function leerEstado(): EstadoRitmo {
  try {
    const parsed = JSON.parse(fs.readFileSync(rutaEstado(), "utf8")) as unknown;
    if (parsed && typeof parsed === "object") return parsed as EstadoRitmo;
  } catch {
    // sin estado previo
  }
  return {};
}

function escribirEstado(estado: EstadoRitmo): void {
  try {
    fs.mkdirSync(directorioBase(), { recursive: true });
    fs.writeFileSync(rutaEstado(), JSON.stringify(estado), "utf8");
  } catch {
    // El ritmo es una cortesía: si no se puede persistir, seguimos.
  }
}

function estadoHost(estado: EstadoRitmo, host: string): EstadoHost {
  return estado[host] ?? { ultimo_ms: 0, bloqueado_hasta_ms: 0 };
}

const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Espera lo necesario para respetar `intervaloMs` desde la última petición al host. */
/**
 * Ejecuta `fn` con un cerrojo de archivo entre procesos. Varios agentes (o una CLI y
 * el servidor MCP) pueden pedir turno a la vez: sin cerrojo leían el mismo
 * `ultimo_ms` y salían juntos (en una prueba real, tres fichas de Milanuncios en
 * 3 s provocaron un CAPTCHA). Si el cerrojo queda huérfano más de 5 s, se retoma.
 */
function conCerrojo<T>(fn: () => T): T {
  const ruta = path.join(directorioBase(), "ritmo.lock");
  const limite = Date.now() + 5_000;
  let fd: number | null = null;
  while (fd === null) {
    try {
      fs.mkdirSync(directorioBase(), { recursive: true });
      fd = fs.openSync(ruta, "wx");
    } catch {
      try {
        if (Date.now() - fs.statSync(ruta).mtimeMs > 5_000) fs.unlinkSync(ruta);
      } catch {
        // otro proceso lo acaba de liberar
      }
      if (Date.now() > limite) break;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
    }
  }
  try {
    return fn();
  } finally {
    if (fd !== null) {
      fs.closeSync(fd);
      try {
        fs.unlinkSync(ruta);
      } catch {
        // ya no existe
      }
    }
  }
}

export async function esperarTurno(host: string, intervaloMs: number): Promise<number> {
  // Reserva el turno de forma atómica: escribe ya la hora a la que saldrá esta
  // petición, para que el siguiente proceso espere a partir de ella.
  const espera = conCerrojo(() => {
    const estado = leerEstado();
    const previo = estadoHost(estado, host);
    const ahora = Date.now();
    // Pequeño margen aleatorio para no generar un patrón exacto de peticiones.
    const objetivo = Math.max(
      ahora,
      previo.ultimo_ms + intervaloMs + Math.floor(Math.random() * 400),
    );
    estado[host] = { ...previo, ultimo_ms: objetivo };
    escribirEstado(estado);
    return objetivo - ahora;
  });
  if (espera > 0) await dormir(espera);
  return espera;
}

/** Milisegundos de enfriamiento restantes para el host (0 si puede consultarse). */
export function enfriamientoRestante(host: string): number {
  if (POLITICA_RITMO[host] && POLITICA_RITMO[host].enfriamiento_ms <= 0) return 0;
  const h = estadoHost(leerEstado(), host);
  return Math.max(0, h.bloqueado_hasta_ms - Date.now());
}

export function registrarBloqueo(host: string, enfriamientoMs: number): void {
  const estado = leerEstado();
  estado[host] = {
    ...estadoHost(estado, host),
    bloqueado_hasta_ms: Date.now() + enfriamientoMs,
  };
  escribirEstado(estado);
}

export function limpiarBloqueo(host: string): void {
  const estado = leerEstado();
  if (estado[host]?.bloqueado_hasta_ms) {
    estado[host] = { ...estadoHost(estado, host), bloqueado_hasta_ms: 0 };
    escribirEstado(estado);
  }
}

function rutaCache(url: string): string {
  const hash = crypto.createHash("sha1").update(url).digest("hex");
  return path.join(directorioBase(), "cache", `${hash}.html`);
}

export function leerCache(url: string, ttlMs: number): string | null {
  const ruta = rutaCache(url);
  try {
    const stat = fs.statSync(ruta);
    if (Date.now() - stat.mtimeMs > ttlMs) return null;
    return fs.readFileSync(ruta, "utf8");
  } catch {
    return null;
  }
}

export function guardarCache(url: string, html: string): void {
  const ruta = rutaCache(url);
  try {
    fs.mkdirSync(path.dirname(ruta), { recursive: true });
    fs.writeFileSync(ruta, html, "utf8");
    purgarCacheAntigua(path.dirname(ruta));
  } catch {
    // la caché es opcional
  }
}

let ultimaPurga = 0;
function purgarCacheAntigua(dir: string): void {
  const ahora = Date.now();
  if (ahora - ultimaPurga < 10 * 60_000) return;
  ultimaPurga = ahora;
  try {
    for (const nombre of fs.readdirSync(dir)) {
      if (!nombre.endsWith(".html") && !nombre.startsWith("inspeccion-")) continue;
      const ruta = path.join(dir, nombre);
      const stat = fs.statSync(ruta);
      if (ahora - stat.mtimeMs > 6 * 60 * 60_000) fs.unlinkSync(ruta);
    }
  } catch {
    // ignore
  }
}

/** Política por host: intervalo mínimo, TTL de caché y enfriamiento tras bloqueo. */
export const POLITICA_RITMO: Record<
  string,
  { intervalo_ms: number; cache_ttl_ms: number; enfriamiento_ms: number }
> = {
  // eBay limita por IP según el volumen: tras muchas búsquedas seguidas responde 403
  // incluso a una sola página. Espaciamos, hacemos 1 petición por búsqueda y, si
  // bloquea, no volvemos a intentarlo en 15 min (reintentar solo alarga el bloqueo).
  "www.ebay.es": {
    intervalo_ms: 6_000,
    cache_ttl_ms: 0,
    enfriamiento_ms: 15 * 60_000,
  },
  // Milanuncios (Imperva): una ráfaga de ~10 peticiones en 5 s dispara un CAPTCHA GeeTest
  // que Mercadillo nunca resuelve. Espaciamos, cacheamos y respetamos el enfriamiento.
  "www.milanuncios.com": {
    intervalo_ms: 2_500,
    cache_ttl_ms: 10 * 60_000,
    // Medido: el CAPTCHA seguía activo > 70 min después de la ráfaga.
    enfriamiento_ms: 60 * 60_000,
  },
  "www.cashconverters.es": {
    intervalo_ms: 800,
    cache_ttl_ms: 10 * 60_000,
    enfriamiento_ms: 10 * 60_000,
  },
};

/**
 * Clave de enfriamiento propia para fichas `/itm/` de eBay.
 * eBay responde 403 a las fichas individuales con mucha más facilidad que a las
 * búsquedas `/sch/i.html`: separar el enfriamiento evita que un 403 al inspeccionar
 * tumbe también las búsquedas durante 15 min.
 */
export const CLAVE_ENFRIAMIENTO_EBAY_FICHA = "www.ebay.es:itm";

export function claveEnfriamientoInspeccion(host: string): string {
  return host === "www.ebay.es" ? CLAVE_ENFRIAMIENTO_EBAY_FICHA : host;
}

/** TTL por defecto de la caché de búsquedas parseadas (todos los mercados). */
export const CACHE_BUSQUEDA_TTL_MS = 10 * 60_000;
const MAX_ENTRADAS_BUCKET = 4;

export interface EntradaCacheBusqueda {
  mercado: Mercado;
  fuente_datos: FuenteDatos;
  producto_norm: string;
  localidad_norm: string;
  consultas_alt_norm: string[];
  orden: OrdenBusqueda;
  profundidad: Profundidad;
  precio_min_eur: number | null;
  precio_max_eur: number | null;
  limite: number;
  completo: boolean;
  pasadas_ejecutadas: string[];
  guardado_en_ms: number;
  anuncios: Listing[];
}

export interface ResultadoCacheBusqueda {
  entrada: EntradaCacheBusqueda;
  anuncios: Listing[];
}

function obtenerTtlCacheBusquedaMs(overrideMs?: number): number {
  if (overrideMs !== undefined) return overrideMs;
  const env = process.env.MERCADILLO_CACHE_BUSQUEDA_TTL_MS;
  if (env !== undefined) {
    const parsed = Number(env);
    if (Number.isFinite(parsed) && parsed >= 0) return parsed;
  }
  return CACHE_BUSQUEDA_TTL_MS;
}

function directorioCacheBusquedas(): string {
  return path.join(directorioBase(), "cache", "busquedas");
}

function normalizarConsultasAlt(alts?: string[]): string[] {
  if (!alts?.length) return [];
  return Array.from(
    new Set(alts.map((a) => normalizarTexto(a)).filter(Boolean)),
  ).sort();
}

function claveBucketBusqueda(
  mercado: Mercado,
  productoNorm: string,
  localidadNorm: string,
  consultasAltNorm: string[],
): string {
  const payload = JSON.stringify([mercado, productoNorm, localidadNorm, consultasAltNorm]);
  return crypto.createHash("sha1").update(payload).digest("hex");
}

function rutaBucketBusqueda(
  mercado: Mercado,
  productoNorm: string,
  localidadNorm: string,
  consultasAltNorm: string[],
): string {
  const hash = claveBucketBusqueda(mercado, productoNorm, localidadNorm, consultasAltNorm);
  return path.join(directorioCacheBusquedas(), `${hash}.json`);
}

function leerBucketBusqueda(ruta: string): EntradaCacheBusqueda[] {
  try {
    const parsed = JSON.parse(fs.readFileSync(ruta, "utf8")) as unknown;
    if (Array.isArray(parsed)) return parsed as EntradaCacheBusqueda[];
  } catch {
    // sin caché o archivo corrupto
  }
  return [];
}

function ordenarLocalmente(anuncios: Listing[], orden: OrdenBusqueda): Listing[] {
  if (orden === "baratos") {
    return [...anuncios].sort((a, b) => {
      const sinPrecio = Number(a.precio_eur === null) - Number(b.precio_eur === null);
      if (sinPrecio !== 0) return sinPrecio;
      return (a.precio_eur ?? Infinity) - (b.precio_eur ?? Infinity);
    });
  }
  if (orden === "recientes") {
    return [...anuncios].sort((a, b) => {
      const tA = a.fecha_publicacion ? Date.parse(a.fecha_publicacion) : NaN;
      const tB = b.fecha_publicacion ? Date.parse(b.fecha_publicacion) : NaN;
      const vA = Number.isFinite(tA);
      const vB = Number.isFinite(tB);
      if (vA !== vB) return Number(vB) - Number(vA);
      if (vA && vB) return tB - tA;
      return 0;
    });
  }
  return anuncios;
}

function dentroDeRangoCache(
  anuncio: Listing,
  min: number | undefined,
  max: number | undefined,
): boolean {
  if (anuncio.precio_eur === null) return true;
  if (min !== undefined && anuncio.precio_eur < min) return false;
  if (max !== undefined && anuncio.precio_eur > max) return false;
  return true;
}

/**
 * Busca una entrada en caché que cubra la consulta en un mercado (incluido
 * refinado local de `precio_min_eur`, `precio_max_eur`, `orden` o `excluir`).
 */
export function leerCacheBusqueda(
  mercado: Mercado,
  query: SearchQueryParsed,
  limite: number,
  opciones: {
    soportaLocalidad: boolean;
    consultasAlternativas?: string[];
    ttlMs?: number;
  },
): ResultadoCacheBusqueda | null {
  const ttlMs = obtenerTtlCacheBusquedaMs(opciones.ttlMs);
  if (ttlMs <= 0) return null;

  const productoNorm = normalizarTexto(query.producto);
  const localidadNorm =
    opciones.soportaLocalidad && query.localidad
      ? normalizarTexto(query.localidad)
      : "";
  const altsNorm = normalizarConsultasAlt(opciones.consultasAlternativas);

  const ruta = rutaBucketBusqueda(mercado, productoNorm, localidadNorm, altsNorm);
  const ahora = Date.now();
  const ordenSolicitado: OrdenBusqueda = query.orden ?? "relevancia";

  const candidatas = leerBucketBusqueda(ruta).filter((e) => {
    if (ahora - e.guardado_en_ms > ttlMs) return false;
    // Profundidad: `maxima` cubre `auto` y `maxima`; `auto` solo cubre `auto`.
    if (query.profundidad === "maxima" && e.profundidad !== "maxima") return false;
    // Límite: si la entrada no es exhaustiva, debe cubrir al menos el límite pedido.
    if (!e.completo && e.limite < limite) return false;
    // Rango de precio: la entrada debe ser igual o más amplia que el refinado.
    const cubreMin =
      e.precio_min_eur === null ||
      (query.precio_min_eur !== undefined && query.precio_min_eur >= e.precio_min_eur);
    const cubreMax =
      e.precio_max_eur === null ||
      (query.precio_max_eur !== undefined && query.precio_max_eur <= e.precio_max_eur);
    if (!cubreMin || !cubreMax) return false;

    // Orden: exacto, ya cubierto en sus pasadas, o refinado a baratos/recientes desde relevancia.
    const cubreOrden =
      e.orden === ordenSolicitado ||
      e.pasadas_ejecutadas.includes(`orden:${ordenSolicitado}`) ||
      e.completo ||
      (e.orden === "relevancia" &&
        (ordenSolicitado === "baratos" || ordenSolicitado === "recientes"));
    return cubreOrden;
  });

  if (candidatas.length === 0) return null;

  // Prioriza coincidencia exacta de orden y, después, la más reciente.
  candidatas.sort((a, b) => {
    const exactoA = Number(a.orden === ordenSolicitado);
    const exactoB = Number(b.orden === ordenSolicitado);
    if (exactoA !== exactoB) return exactoB - exactoA;
    return b.guardado_en_ms - a.guardado_en_ms;
  });

  const elegida = candidatas[0];
  const filtrados = elegida.anuncios.filter((a) =>
    dentroDeRangoCache(a, query.precio_min_eur, query.precio_max_eur),
  );
  const ordenados =
    elegida.orden === ordenSolicitado
      ? filtrados
      : ordenarLocalmente(filtrados, ordenSolicitado);

  return {
    entrada: elegida,
    anuncios: ordenados.slice(0, limite),
  };
}

let ultimaPurgaBusquedas = 0;
function purgarCacheBusquedasAntigua(dir: string): void {
  const ahora = Date.now();
  if (ahora - ultimaPurgaBusquedas < 10 * 60_000) return;
  ultimaPurgaBusquedas = ahora;
  try {
    for (const nombre of fs.readdirSync(dir)) {
      if (!nombre.endsWith(".json")) continue;
      const ruta = path.join(dir, nombre);
      const stat = fs.statSync(ruta);
      if (ahora - stat.mtimeMs > 24 * 60 * 60_000) fs.unlinkSync(ruta);
    }
  } catch {
    // ignore
  }
}

/** Guarda los anuncios parseados de un mercado para reutilizarlos al refinar búsquedas. */
export function guardarCacheBusqueda(
  mercado: Mercado,
  query: SearchQueryParsed,
  datos: {
    fuente_datos: FuenteDatos;
    soportaLocalidad: boolean;
    consultasAlternativas?: string[];
    limite: number;
    pasadas_ejecutadas: string[];
    anuncios: Listing[];
  },
): void {
  if (datos.anuncios.length === 0) return;

  const productoNorm = normalizarTexto(query.producto);
  const localidadNorm =
    datos.soportaLocalidad && query.localidad
      ? normalizarTexto(query.localidad)
      : "";
  const altsNorm = normalizarConsultasAlt(datos.consultasAlternativas);
  const orden: OrdenBusqueda = query.orden ?? "relevancia";
  const minEur = query.precio_min_eur ?? null;
  const maxEur = query.precio_max_eur ?? null;

  const nueva: EntradaCacheBusqueda = {
    mercado,
    fuente_datos: datos.fuente_datos,
    producto_norm: productoNorm,
    localidad_norm: localidadNorm,
    consultas_alt_norm: altsNorm,
    orden,
    profundidad: query.profundidad,
    precio_min_eur: minEur,
    precio_max_eur: maxEur,
    limite: datos.limite,
    completo: datos.anuncios.length < datos.limite,
    pasadas_ejecutadas: datos.pasadas_ejecutadas,
    guardado_en_ms: Date.now(),
    anuncios: datos.anuncios,
  };

  const ruta = rutaBucketBusqueda(mercado, productoNorm, localidadNorm, altsNorm);
  try {
    const dir = path.dirname(ruta);
    fs.mkdirSync(dir, { recursive: true });
    const ttl = Math.max(obtenerTtlCacheBusquedaMs(), 60_000);
    const ahora = Date.now();
    const previas = leerBucketBusqueda(ruta).filter(
      (e) =>
        ahora - e.guardado_en_ms <= ttl &&
        !(
          e.orden === nueva.orden &&
          e.profundidad === nueva.profundidad &&
          e.precio_min_eur === nueva.precio_min_eur &&
          e.precio_max_eur === nueva.precio_max_eur
        ),
    );
    const actualizadas = [nueva, ...previas].slice(0, MAX_ENTRADAS_BUCKET);
    fs.writeFileSync(ruta, JSON.stringify(actualizadas), "utf8");
    purgarCacheBusquedasAntigua(dir);
  } catch {
    // la caché es opcional
  }
}

/**
 * Busca un anuncio concreto en las búsquedas cacheadas recientes (hasta 24 h),
 * útil como respaldo si la ficha individual se bloquea y aún no se guardó lote.
 */
export function buscarAnuncioEnCacheBusqueda(
  mercado: Mercado,
  id: string,
  maxEdadMs = 24 * 60 * 60_000,
): Listing | null {
  const dir = directorioCacheBusquedas();
  let archivos: Array<{ ruta: string; mtimeMs: number }> = [];
  try {
    const ahora = Date.now();
    for (const nombre of fs.readdirSync(dir)) {
      if (!nombre.endsWith(".json")) continue;
      const ruta = path.join(dir, nombre);
      const stat = fs.statSync(ruta);
      if (ahora - stat.mtimeMs <= maxEdadMs) {
        archivos.push({ ruta, mtimeMs: stat.mtimeMs });
      }
    }
  } catch {
    return null;
  }

  archivos.sort((a, b) => b.mtimeMs - a.mtimeMs);
  for (const archivo of archivos) {
    const entradas = leerBucketBusqueda(archivo.ruta);
    for (const e of entradas) {
      if (e.mercado !== mercado) continue;
      const encontrado = e.anuncios.find((a) => a.mercado === mercado && a.id === id);
      if (encontrado) return encontrado;
    }
  }
  return null;
}

// ─── Presupuesto de inspecciones (el agente decide cuántas fichas abrir) ─────

/**
 * Fichas que se pueden abrir en vivo por mercado en una ventana de 60 min.
 * El agente elige cuántos finalistas inspeccionar; el código solo impide que una
 * ráfaga de fichas provoque un bloqueo (eBay por IP, Milanuncios con CAPTCHA).
 */
export const PRESUPUESTO_INSPECCION: Record<Mercado, number> = {
  wallapop: 20,
  vinted: 20,
  cashconverters: 25,
  ebay: 8,
  milanuncios: 8,
};
export const VENTANA_PRESUPUESTO_MS = 60 * 60_000;
/** Una ficha inspeccionada se reutiliza sin coste durante este tiempo. */
export const CACHE_INSPECCION_TTL_MS = 30 * 60_000;

export interface EstadoPresupuestoMercado {
  limite: number;
  usadas: number;
  restantes: number;
}

export type EstadoPresupuestoInspeccion = Record<Mercado, EstadoPresupuestoMercado>;

function rutaInspecciones(): string {
  return path.join(directorioBase(), "inspecciones.json");
}

function leerInspecciones(ahora: number): Partial<Record<Mercado, number[]>> {
  try {
    const parsed = JSON.parse(fs.readFileSync(rutaInspecciones(), "utf8")) as Record<string, unknown>;
    const salida: Partial<Record<Mercado, number[]>> = {};
    for (const mercado of Object.keys(PRESUPUESTO_INSPECCION) as Mercado[]) {
      const lista = parsed?.[mercado];
      if (Array.isArray(lista)) {
        salida[mercado] = lista.filter(
          (t): t is number => typeof t === "number" && ahora - t < VENTANA_PRESUPUESTO_MS,
        );
      }
    }
    return salida;
  } catch {
    return {};
  }
}

export function estadoPresupuestoInspeccion(ahora = Date.now()): EstadoPresupuestoInspeccion {
  const usadas = leerInspecciones(ahora);
  const salida = {} as EstadoPresupuestoInspeccion;
  for (const [mercado, limite] of Object.entries(PRESUPUESTO_INSPECCION) as [Mercado, number][]) {
    const n = usadas[mercado]?.length ?? 0;
    salida[mercado] = { limite, usadas: n, restantes: Math.max(0, limite - n) };
  }
  return salida;
}

export function quedaPresupuestoInspeccion(mercado: Mercado, ahora = Date.now()): boolean {
  return estadoPresupuestoInspeccion(ahora)[mercado].restantes > 0;
}

/** Anota una ficha abierta en vivo (haya salido bien o no: la petición se hizo). */
export function registrarInspeccion(mercado: Mercado, ahora = Date.now()): void {
  const estado = leerInspecciones(ahora);
  estado[mercado] = [...(estado[mercado] ?? []), ahora];
  try {
    fs.mkdirSync(directorioBase(), { recursive: true });
    fs.writeFileSync(rutaInspecciones(), JSON.stringify(estado), "utf8");
  } catch {
    // Es una cortesía: si no se puede persistir, seguimos.
  }
}

export interface InspeccionCacheada {
  anuncio: Listing;
  envio_detalle: string | null;
  guardado_ms: number;
}

function rutaCacheInspeccion(url: string): string {
  const hash = crypto.createHash("sha1").update(url).digest("hex");
  return path.join(directorioBase(), "cache", `inspeccion-${hash}.json`);
}

export function leerCacheInspeccion(url: string, ahora = Date.now()): InspeccionCacheada | null {
  try {
    const parsed = JSON.parse(fs.readFileSync(rutaCacheInspeccion(url), "utf8")) as InspeccionCacheada;
    if (!parsed?.anuncio || ahora - parsed.guardado_ms > CACHE_INSPECCION_TTL_MS) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function guardarCacheInspeccion(url: string, anuncio: Listing, envioDetalle: string | null): void {
  const ruta = rutaCacheInspeccion(url);
  try {
    fs.mkdirSync(path.dirname(ruta), { recursive: true });
    const datos: InspeccionCacheada = { anuncio, envio_detalle: envioDetalle, guardado_ms: Date.now() };
    fs.writeFileSync(ruta, JSON.stringify(datos), "utf8");
    purgarCacheAntigua(path.dirname(ruta));
  } catch {
    // la caché es opcional
  }
}
