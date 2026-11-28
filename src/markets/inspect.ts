import {
  estimarCostePlataforma,
  InspectInputSchema,
  type EstimacionCostePlataforma,
  type InspectInput,
  type Listing,
  type Mercado,
} from "../core/index.js";
import { identificarAnuncio, MERCADOS_REGISTRY } from "./registry.js";
import {
  esPaginaVerificacion,
  fetchHtmlPublico,
  parsearDetalleCashConverters,
  parsearDetalleMilanuncios,
} from "./parsers.js";
import {
  detectarNavegadorSistema,
  inspeccionarEnNavegador,
  type ModoNavegadorEfectivo,
} from "../browser/system-browser.js";

export const MAX_BYTES_POR_IMAGEN = 180 * 1024; // 180 KB binarios
export const MAX_BYTES_TOTAL_IMAGENES = 600 * 1024; // 600 KB binarios (~800 KB base64 < 1 MB MCP cap)
const TIMEOUT_IMAGEN_MS = 5_000;

export type MimeImagenPermitido = "image/jpeg" | "image/webp" | "image/png";

export interface ImagenAdjunta {
  url: string;
  mimeType: MimeImagenPermitido;
  data: string;
  bytes: number;
}

export interface ImagenOmitida {
  url: string;
  motivo: string;
}

export interface ResultadoDescargaImagenes {
  imagenes_adjuntas: ImagenAdjunta[];
  imagenes_omitidas: ImagenOmitida[];
  total_bytes_binarios: number;
}

export interface ResultadoInspeccionAnuncio {
  ok: boolean;
  estado:
    | "ok"
    | "bloqueado"
    | "error"
    | "url_no_soportada"
    | "requiere_navegador";
  mercado: Mercado | null;
  url: string;
  modo_navegador_usado: ModoNavegadorEfectivo | null;
  anuncio: Listing | null;
  estimacion_coste: EstimacionCostePlataforma | null;
  senales_descripcion: string[];
  imagenes_adjuntas: ImagenAdjunta[];
  imagenes_omitidas: ImagenOmitida[];
  error: string | null;
  latencia_ms: number;
}

function normalizarMimeImagen(contentType: string | null): MimeImagenPermitido | null {
  if (!contentType) return null;
  const base = contentType.split(";")[0]?.trim().toLowerCase();
  if (base === "image/jpeg" || base === "image/jpg") return "image/jpeg";
  if (base === "image/webp") return "image/webp";
  if (base === "image/png") return "image/png";
  return null;
}

/**
 * Extrae señales útiles para la decisión de compra a partir de la descripción
 * completa del anuncio (desgaste, accesorios ausentes, garantía, factura, etc.).
 */
export function extraerSenalesDescripcion(descripcion: string | null): string[] {
  if (!descripcion) return [];
  const d = descripcion.toLowerCase();
  const senales: string[] = [];

  const reglas: Array<[RegExp, string]> = [
    [/sin\s+cargador|no\s+incluye\s+cargador|sin\s+cable/, "Sin cargador/cable incluido"],
    [/sin\s+caja|no\s+tiene\s+caja/, "Sin caja original"],
    [/con\s+caja|caja\s+original/, "Incluye caja original"],
    [/(?<!sin\s+)(?<!no\s+incluye\s+)(?<!no\s+tiene\s+)(?:\bfactura\b|ticket\s+de\s+compra)/, "Menciona factura/ticket"],
    [/garant[ií]a/, "Menciona garantía"],
    [/arañaz|ray[oó]n|marca[s]?\s+de\s+uso|desgaste|pequeña\s+señal|mancha/, "Menciona señales de uso o desgaste"],
    [/roto|rota|grieta|fisura|no\s+funciona|fallo|averia|para\s+piezas/, "Alerta: menciona daño o fallo"],
    [/no\s+permite\s+registro|bloqueo\s+de\s+icloud|bloqueado\s+por\s+icloud|cuenta\s+bloqueada|lista\s+negra/, "Alerta: menciona bloqueo o restricción de cuenta/registro"],
    [/bater[ií]a\s+(?:al\s+)?\d{2,3}%|salud\s+de\s+bater[ií]a/, "Menciona salud de batería"],
    [/precintad|sin\s+abrir|a\s+estrenar/, "Indica precintado o sin estrenar"],
    [/negociable|algo\s+negociable|escucho\s+ofertas/, "Precio potencialmente negociable"],
  ];

  for (const [patron, etiqueta] of reglas) {
    if (patron.test(d)) senales.push(etiqueta);
  }
  return senales;
}

/**
 * Descarga hasta `maxImagenes` fotos HTTPS validando MIME (`jpeg`/`webp`/`png`),
 * timeout de 5 s y límites estrictos de peso (180 KB/imagen, 600 KB total)
 * para mantenerse siempre por debajo del límite de 1 MB de MCP.
 */
export async function descargarImagenesSeguras(
  urls: string[],
  maxImagenes: number,
  fetchImpl: typeof fetch = fetch,
): Promise<ResultadoDescargaImagenes> {
  const limite = Math.max(1, Math.min(4, maxImagenes));
  const imagenes_adjuntas: ImagenAdjunta[] = [];
  const imagenes_omitidas: ImagenOmitida[] = [];
  let totalBytes = 0;

  for (const rawUrl of urls) {
    if (imagenes_adjuntas.length >= limite) break;

    if (!URL.canParse(rawUrl)) {
      imagenes_omitidas.push({ url: rawUrl, motivo: "URL inválida." });
      continue;
    }
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password) {
      imagenes_omitidas.push({ url: rawUrl, motivo: "Solo se permiten URLs HTTPS." });
      continue;
    }

    try {
      const res = await fetchImpl(parsed.href, {
        method: "GET",
        redirect: "follow",
        signal: AbortSignal.timeout(TIMEOUT_IMAGEN_MS),
        headers: { Accept: "image/webp,image/jpeg,image/png;q=0.9" },
      });

      if (!res.ok) {
        imagenes_omitidas.push({
          url: parsed.href,
          motivo: `HTTP ${res.status} al descargar la imagen.`,
        });
        continue;
      }

      const mime = normalizarMimeImagen(res.headers.get("content-type"));
      if (!mime) {
        imagenes_omitidas.push({
          url: parsed.href,
          motivo: `Tipo MIME no permitido (${res.headers.get("content-type") ?? "desconocido"}).`,
        });
        continue;
      }

      const contentLengthHeader = res.headers.get("content-length");
      const contentLength = contentLengthHeader
        ? Number.parseInt(contentLengthHeader, 10)
        : Number.NaN;
      if (Number.isFinite(contentLength) && contentLength > MAX_BYTES_POR_IMAGEN) {
        imagenes_omitidas.push({
          url: parsed.href,
          motivo: `Supera el límite por imagen (${Math.round(contentLength / 1024)} KB > ${MAX_BYTES_POR_IMAGEN / 1024} KB).`,
        });
        continue;
      }

      const buffer = Buffer.from(await res.arrayBuffer());
      if (buffer.byteLength === 0) {
        imagenes_omitidas.push({ url: parsed.href, motivo: "Imagen vacía." });
        continue;
      }
      if (buffer.byteLength > MAX_BYTES_POR_IMAGEN) {
        imagenes_omitidas.push({
          url: parsed.href,
          motivo: `Supera el límite por imagen (${Math.round(buffer.byteLength / 1024)} KB > ${MAX_BYTES_POR_IMAGEN / 1024} KB).`,
        });
        continue;
      }
      if (totalBytes + buffer.byteLength > MAX_BYTES_TOTAL_IMAGENES) {
        imagenes_omitidas.push({
          url: parsed.href,
          motivo: `Supera el límite total de imágenes (${MAX_BYTES_TOTAL_IMAGENES / 1024} KB).`,
        });
        continue;
      }

      totalBytes += buffer.byteLength;
      imagenes_adjuntas.push({
        url: parsed.href,
        mimeType: mime,
        data: buffer.toString("base64"),
        bytes: buffer.byteLength,
      });
    } catch (err) {
      const nombre = err instanceof Error ? err.name : "";
      imagenes_omitidas.push({
        url: parsed.href,
        motivo:
          nombre === "TimeoutError" || nombre === "AbortError"
            ? "Tiempo de espera agotado al descargar la imagen (5 s)."
            : err instanceof Error
              ? err.message
              : "Error al descargar la imagen.",
      });
    }
  }

  return {
    imagenes_adjuntas,
    imagenes_omitidas,
    total_bytes_binarios: totalBytes,
  };
}

/**
 * Inspecciona en profundidad un anuncio individual de cualquiera de los 5
 * mercados españoles:
 * - Milanuncios y Cash Converters vía HTML público directo (con reputación,
 *   descripción completa, desgaste, garantía y fotos).
 * - Vinted, Wallapop y eBay vía navegador local del sistema si está
 *   habilitado y disponible (auto-minimizado para Wallapop/eBay, headless para Vinted).
 */
export async function inspeccionarAnuncio(
  entrada: InspectInput,
): Promise<ResultadoInspeccionAnuncio> {
  const inicio = Date.now();
  const parsed = InspectInputSchema.parse(entrada);
  const identificado = identificarAnuncio(parsed.url);

  if (!identificado) {
    return {
      ok: false,
      estado: "url_no_soportada",
      mercado: null,
      url: parsed.url,
      modo_navegador_usado: null,
      anuncio: null,
      estimacion_coste: null,
      senales_descripcion: [],
      imagenes_adjuntas: [],
      imagenes_omitidas: [],
      error:
        "La URL no corresponde a un anuncio compatible de Wallapop, Vinted, Milanuncios, eBay España o Cash Converters.",
      latencia_ms: Date.now() - inicio,
    };
  }

  const def = MERCADOS_REGISTRY[identificado.mercado];
  let anuncio: Listing | null = null;
  let estado: ResultadoInspeccionAnuncio["estado"] = "ok";
  let error: string | null = null;
  let modoNavegadorUsado: ModoNavegadorEfectivo | null = null;

  if (def.soportaDirecto) {
    const res = await fetchHtmlPublico(identificado.url, def.dominios);
    if (!res.ok) {
      estado = res.status === 403 || res.status === 429 ? "bloqueado" : "error";
      error = res.error;
    } else {
      anuncio =
        identificado.mercado === "milanuncios"
          ? parsearDetalleMilanuncios(res.html, identificado.url)
          : parsearDetalleCashConverters(res.html, identificado.url);
      if (!anuncio) {
        if (esPaginaVerificacion(res.html)) {
          estado = "bloqueado";
          error =
            "La plataforma solicitó verificación manual en esta ficha. Inténtalo más tarde o revisa el enlace directamente.";
        } else {
          estado = "error";
          error =
            "La página respondió 200 OK pero no se pudo extraer el detalle del anuncio (puede haber sido retirado).";
        }
      }
    }
  } else {
    if (!parsed.usar_navegador) {
      estado = "requiere_navegador";
      error = `${def.nombre} requiere el navegador local del sistema (usar_navegador=true) para inspeccionar anuncios.`;
    } else if (!detectarNavegadorSistema().disponible) {
      estado = "requiere_navegador";
      error = `No se detectó Chrome/Edge/Chromium en el sistema para inspeccionar ${def.nombre}.`;
    } else {
      const resNav = await inspeccionarEnNavegador(
        identificado,
        parsed.modo_navegador,
      );
      estado = resNav.estado;
      anuncio = resNav.anuncio;
      error = resNav.error;
      modoNavegadorUsado = resNav.modo_usado;
    }
  }

  if (!anuncio) {
    return {
      ok: false,
      estado,
      mercado: identificado.mercado,
      url: identificado.url,
      modo_navegador_usado: modoNavegadorUsado,
      anuncio: null,
      estimacion_coste: null,
      senales_descripcion: [],
      imagenes_adjuntas: [],
      imagenes_omitidas: [],
      error,
      latencia_ms: Date.now() - inicio,
    };
  }

  const estimacion_coste =
    anuncio.precio_eur !== null
      ? estimarCostePlataforma(anuncio.mercado, anuncio.precio_eur, "envio")
      : null;

  const senales_descripcion = extraerSenalesDescripcion(anuncio.descripcion);

  let imagenes_adjuntas: ImagenAdjunta[] = [];
  let imagenes_omitidas: ImagenOmitida[] = [];
  if (parsed.incluir_imagenes && anuncio.imagenes.length > 0) {
    const desc = await descargarImagenesSeguras(
      anuncio.imagenes,
      parsed.max_imagenes,
    );
    imagenes_adjuntas = desc.imagenes_adjuntas;
    imagenes_omitidas = desc.imagenes_omitidas;
  }

  return {
    ok: true,
    estado: "ok",
    mercado: identificado.mercado,
    url: identificado.url,
    modo_navegador_usado: modoNavegadorUsado,
    anuncio,
    estimacion_coste,
    senales_descripcion,
    imagenes_adjuntas,
    imagenes_omitidas,
    error: null,
    latencia_ms: Date.now() - inicio,
  };
}
