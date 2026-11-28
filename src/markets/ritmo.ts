import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { obtenerRutaSesion } from "../core/index.js";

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
export async function esperarTurno(host: string, intervaloMs: number): Promise<number> {
  const estado = leerEstado();
  const previo = estadoHost(estado, host);
  const ahora = Date.now();
  // Pequeño margen aleatorio para no generar un patrón exacto de peticiones.
  const objetivo = previo.ultimo_ms + intervaloMs + Math.floor(Math.random() * 400);
  const espera = Math.max(0, objetivo - ahora);
  if (espera > 0) await dormir(espera);
  const actualizado = leerEstado();
  actualizado[host] = { ...estadoHost(actualizado, host), ultimo_ms: Date.now() };
  escribirEstado(actualizado);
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
      if (!nombre.endsWith(".html")) continue;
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
  "www.cashconverters.es": {
    intervalo_ms: 800,
    cache_ttl_ms: 10 * 60_000,
    enfriamiento_ms: 10 * 60_000,
  },
};
