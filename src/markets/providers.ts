import { redondearEuros, type Listing, type Mercado } from "../core/index.js";
import { identificarAnuncio, type FuentePreparada } from "./registry.js";

const TIMEOUT_PROVEEDOR_MS = 10_000;

export interface ResultadoProveedorFuente {
  mercado: Mercado;
  fuente_datos: "searxng";
  estado: "ok" | "error";
  consulta_web: string;
  anuncios: Listing[];
  error: string | null;
  http_status: number | null;
  latencia_ms: number;
}

export function obtenerUrlSearxng(): string | null {
  const raw = process.env.SEARXNG_URL?.trim();
  if (!raw || !URL.canParse(raw)) return null;
  const parsed = new URL(raw);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  return parsed.href.replace(/\/$/, "");
}

function limpiarTextoPlano(valor: unknown, maxLen: number): string | null {
  if (typeof valor !== "string") return null;
  const limpio = valor.replace(/\s+/g, " ").trim();
  return limpio ? limpio.slice(0, maxLen) : null;
}

function normalizarUrlHttps(valor: unknown): string | null {
  if (typeof valor !== "string") return null;
  const limpio = valor.trim();
  if (!limpio || !URL.canParse(limpio)) return null;
  const parsed = new URL(limpio);
  if (parsed.protocol !== "https:" || parsed.username || parsed.password) {
    return null;
  }
  return parsed.href;
}

function parsearNumeroEuros(raw: string): number | null {
  let s = raw.replace(/\s+/g, "");
  if (s.includes(",") && s.includes(".")) {
    s = s.replace(/\./g, "").replace(",", ".");
  } else if (s.includes(",")) {
    s = s.replace(",", ".");
  } else if (/^\d{1,3}(?:\.\d{3})+$/.test(s)) {
    s = s.replace(/\./g, "");
  }
  const n = Number(s);
  if (!Number.isFinite(n) || n <= 0 || n > 1_000_000) return null;
  return redondearEuros(n);
}

/**
 * Extrae una pista de precio en EUR solo cuando es inequívoca.
 * Ignora importes asociados a envío, descuentos, cuotas o rangos ambiguos.
 */
export function extraerPrecioConservador(
  titulo: string,
  descripcion: string | null,
): number | null {
  const buscarUnico = (texto: string): number | null => {
    const limpio = texto.replace(/\u00a0/g, " ");
    const regex =
      /(?:€|\bEUR)\s*(\d{1,3}(?:[.\s]\d{3})+(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?)|(\d{1,3}(?:[.\s]\d{3})+(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?)\s*(?:€|EUR\b)/gi;

    const precios = new Set<number>();
    for (const match of limpio.matchAll(regex)) {
      const idx = match.index ?? 0;
      const antes = limpio.slice(Math.max(0, idx - 28), idx).toLowerCase();
      const despues = limpio
        .slice(idx + match[0].length, idx + match[0].length + 14)
        .toLowerCase();

      if (
        /(?:env[ií]o|portes|gastos|ahorr\w*|descuento|antes|rebaja|cuota|desde|hasta|entre)\s*:?\s*$/i.test(
          antes,
        ) ||
        /^\s*(?:\/\s*mes|al\s+mes|de\s+env[ií]o)/i.test(despues)
      ) {
        continue;
      }

      const rawNum = match[1] ?? match[2];
      if (!rawNum) continue;
      const n = parsearNumeroEuros(rawNum);
      if (n !== null) precios.add(n);
    }

    return precios.size === 1 ? [...precios][0] : null;
  };

  const enTitulo = buscarUnico(titulo);
  if (enTitulo !== null) return enTitulo;
  if (descripcion) return buscarUnico(descripcion);
  return null;
}

/**
 * Proveedor web opcional y 100% gratuito basado en una instancia local o propia
 * de SearXNG configurada mediante `SEARXNG_URL`.
 */
export async function buscarEnSearxngFuente(
  fuente: FuentePreparada,
  limite: number,
  baseUrl: string,
): Promise<ResultadoProveedorFuente> {
  const inicio = Date.now();
  const url = new URL(`${baseUrl.replace(/\/$/, "")}/search`);
  url.search = new URLSearchParams({
    format: "json",
    q: fuente.consulta_web,
    language: "es-ES",
  }).toString();

  try {
    const respuesta = await fetch(url, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(TIMEOUT_PROVEEDOR_MS),
      redirect: "follow",
    });

    const latencia_ms = Date.now() - inicio;
    if (!respuesta.ok) {
      return {
        mercado: fuente.mercado,
        fuente_datos: "searxng",
        estado: "error",
        consulta_web: fuente.consulta_web,
        anuncios: [],
        error: `SearXNG respondió con HTTP ${respuesta.status}.`,
        http_status: respuesta.status,
        latencia_ms,
      };
    }

    const datos = (await respuesta.json()) as { results?: unknown };
    if (!datos || !Array.isArray(datos.results)) {
      return {
        mercado: fuente.mercado,
        fuente_datos: "searxng",
        estado: "error",
        consulta_web: fuente.consulta_web,
        anuncios: [],
        error: "SearXNG devolvió una respuesta JSON inesperada.",
        http_status: respuesta.status,
        latencia_ms,
      };
    }

    const anuncios = new Map<string, Listing>();
    for (const item of datos.results) {
      if (anuncios.size >= limite) break;
      if (!item || typeof item !== "object") continue;
      const r = item as Record<string, unknown>;

      const iden = identificarAnuncio(r.url);
      if (!iden || iden.mercado !== fuente.mercado || anuncios.has(iden.id)) {
        continue;
      }

      const titulo = limpiarTextoPlano(r.title, 300) ?? iden.url;
      const descripcion = limpiarTextoPlano(r.content ?? r.snippet, 4000);
      const precio = extraerPrecioConservador(titulo, descripcion);
      const imagen = normalizarUrlHttps(r.img_src ?? r.thumbnail);

      anuncios.set(iden.id, {
        mercado: fuente.mercado,
        id: iden.id,
        url: iden.url,
        titulo,
        precio_eur: precio,
        envio_eur: null,
        comisiones_eur: null,
        envio_disponible: null,
        estado: null,
        ubicacion: null,
        fecha_publicacion: limpiarTextoPlano(r.publishedDate, 80),
        vendedor: null,
        descripcion,
        imagen_url: imagen,
        imagenes: imagen ? [imagen] : [],
        reservado: null,
        vendedor_valoracion: null,
        vendedor_opiniones: null,
        garantia: null,
        fuente_datos: "searxng",
      });
    }

    return {
      mercado: fuente.mercado,
      fuente_datos: "searxng",
      estado: "ok",
      consulta_web: fuente.consulta_web,
      anuncios: Array.from(anuncios.values()),
      error: null,
      http_status: respuesta.status,
      latencia_ms,
    };
  } catch (err) {
    const nombre = err instanceof Error ? err.name : "";
    return {
      mercado: fuente.mercado,
      fuente_datos: "searxng",
      estado: "error",
      consulta_web: fuente.consulta_web,
      anuncios: [],
      error:
        nombre === "TimeoutError" || nombre === "AbortError"
          ? `SearXNG tardó más de ${TIMEOUT_PROVEEDOR_MS / 1000} segundos.`
          : err instanceof Error
            ? `Error al consultar SearXNG: ${err.message}`
            : "Error desconocido al consultar SearXNG.",
      http_status: null,
      latencia_ms: Date.now() - inicio,
    };
  }
}

export async function buscarEnSearxng(
  fuentes: FuentePreparada[],
  limite: number,
  baseUrl: string,
): Promise<ResultadoProveedorFuente[]> {
  return Promise.all(
    fuentes.map((fuente) => buscarEnSearxngFuente(fuente, limite, baseUrl)),
  );
}
