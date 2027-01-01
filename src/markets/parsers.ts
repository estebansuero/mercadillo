import {
  redondearEuros,
  type Listing,
  type SearchQuery,
} from "../core/index.js";
import {
  debeSeguirPaginando,
  identificarAnuncio,
  MERCADOS_REGISTRY,
  paginaRinde,
  saltarTarea,
  type ControlRendimiento,
  type TareaBusqueda,
} from "./registry.js";
import {
  enfriamientoRestante,
  esperarTurno,
  guardarCache,
  leerCache,
  limpiarBloqueo,
  POLITICA_RITMO,
  registrarBloqueo,
} from "./ritmo.js";

const TIMEOUT_DIRECTO_MS = 8_000;
const GARANTIA_CASH_CONVERTERS = "3 años de garantía";

export interface ResultadoFuenteDirecta {
  mercado: "cashconverters" | "milanuncios";
  fuente_datos: "directo";
  estado: "ok" | "error";
  url_consultada: string;
  anuncios: Listing[];
  error: string | null;
  http_status: number | null;
  latencia_ms: number;
  /** Peticiones HTTP reales realizadas (0 si salió de la caché). */
  peticiones?: number;
  desde_cache?: boolean;
  bloqueado?: boolean;
  pasadas_ejecutadas?: string[];
}

const ENTIDADES_HTML: Record<string, string> = {
  quot: '"',
  amp: "&",
  apos: "'",
  lt: "<",
  gt: ">",
  nbsp: " ",
  euro: "€",
  aacute: "á",
  eacute: "é",
  iacute: "í",
  oacute: "ó",
  uacute: "ú",
  ntilde: "ñ",
  uuml: "ü",
  Aacute: "Á",
  Eacute: "É",
  Iacute: "Í",
  Oacute: "Ó",
  Uacute: "Ú",
  Ntilde: "Ñ",
  Uuml: "Ü",
  iquest: "¿",
  iexcl: "¡",
  ordm: "º",
  ordf: "ª",
  ldquo: '"',
  rdquo: '"',
  lsquo: "'",
  rsquo: "'",
  mdash: "—",
  ndash: "–",
};

export function decodificarEntidadesHtml(texto: string): string {
  return texto.replace(
    /&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g,
    (match, ent: string) => {
      if (ent.startsWith("#x") || ent.startsWith("#X")) {
        const cp = Number.parseInt(ent.slice(2), 16);
        return Number.isFinite(cp) ? String.fromCodePoint(cp) : match;
      }
      if (ent.startsWith("#")) {
        const cp = Number.parseInt(ent.slice(1), 10);
        return Number.isFinite(cp) ? String.fromCodePoint(cp) : match;
      }
      return ENTIDADES_HTML[ent] ?? match;
    },
  );
}

function limpiarTexto(raw: unknown, maxLen: number): string | null {
  if (typeof raw !== "string") return null;
  const limpio = decodificarEntidadesHtml(raw)
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\*\*/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!limpio) return null;
  return limpio.slice(0, maxLen);
}

export function normalizarUrlImagenHttps(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  let candidata = decodificarEntidadesHtml(raw).trim();
  if (!candidata) return null;
  if (candidata.startsWith("//")) {
    candidata = `https:${candidata}`;
  } else if (
    !candidata.startsWith("http://") &&
    !candidata.startsWith("https://") &&
    /^[a-z0-9.-]+\.[a-z]{2,}\//i.test(candidata)
  ) {
    candidata = `https://${candidata}`;
  }
  if (!URL.canParse(candidata)) return null;
  const parsed = new URL(candidata);
  if (parsed.protocol !== "https:" || parsed.username || parsed.password) {
    return null;
  }
  return parsed.href;
}

function normalizarListaImagenes(raw: unknown, max = 8): string[] {
  if (!Array.isArray(raw)) return [];
  const vistas = new Set<string>();
  for (const item of raw) {
    if (vistas.size >= max) break;
    let url = normalizarUrlImagenHttps(item);
    if (!url) continue;
    // El CDN de Milanuncios requiere ?rule=... (sin él devuelve HTTP 404)
    if (
      url.includes("images.milanuncios.com/api/v1/ma-ad-media-pro/images/") &&
      !url.includes("?")
    ) {
      url = `${url}?rule=detail_640x480`;
    }
    vistas.add(url);
  }
  return Array.from(vistas);
}

function normalizarPrecio(valor: unknown): number | null {
  if (typeof valor === "number") {
    if (!Number.isFinite(valor) || valor < 0 || valor > 1_000_000) return null;
    return redondearEuros(valor);
  }
  if (typeof valor === "string") {
    const s = valor.replace(/\u00a0/g, " ").trim();
    const match = s.match(
      /(\d{1,3}(?:[.\s]\d{3})+(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?)/,
    );
    if (!match?.[1]) return null;
    let raw = match[1].replace(/\s+/g, "");
    if (raw.includes(",") && raw.includes(".")) {
      raw = raw.replace(/\./g, "").replace(",", ".");
    } else if (raw.includes(",")) {
      raw = raw.replace(",", ".");
    } else if (/^\d{1,3}(?:\.\d{3})+$/.test(raw)) {
      raw = raw.replace(/\./g, "");
    }
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0 || n > 1_000_000) return null;
    return redondearEuros(n);
  }
  return null;
}

function extraerTiendaCashConverters(bloque: string): string | null {
  const m = bloque.match(/Rec(?:[oó]|&oacute;)gelo\s+HOY\s+GRATIS\s+en\s+([^<\n]{2,80})/i);
  if (!m?.[1]) return null;
  return limpiarTexto(m[1], 120);
}

function extraerImagenTileCashConverters(bloque: string): string | null {
  const imgMatch =
    bloque.match(/<img[^>]*class=["'][^"']*tile-image[^"']*["'][^>]*>/i) ??
    bloque.match(/<img[^>]*src=["']https:\/\/images\.cashconverters\.es\/[^"']+["'][^>]*>/i);
  if (!imgMatch?.[0]) return null;
  const srcMatch =
    imgMatch[0].match(/data-src=["']([^"']+)["']/i) ??
    imgMatch[0].match(/src=["']([^"']+)["']/i);
  return normalizarUrlImagenHttps(srcMatch?.[1] ?? null);
}

function construirDescripcionTileCashConverters(
  bloque: string,
  categoria: string | null,
): string | null {
  const partes: string[] = [];
  if (categoria) partes.push(`Categoría: ${categoria}`);

  const oldPriceMatch = bloque.match(/<del[^>]*>([\s\S]*?)<\/del>/i);
  const oldPrice = limpiarTexto(oldPriceMatch?.[1], 40);
  if (oldPrice) partes.push(`Antes: ${oldPrice}`);

  const promoMatch = bloque.match(
    /class=["'][^"']*promotion-name[^"']*["'][^>]*>([\s\S]*?)<\/div>/i,
  );
  const promo = limpiarTexto(promoMatch?.[1], 80);
  if (promo) partes.push(`Promo: ${promo}`);

  if (/Env(?:&iacute;|í)o\s+a\s+domicilio\s+disponible/i.test(bloque)) {
    partes.push("Envío a domicilio disponible (gratis >= 50 €)");
  }
  if (/Recogida\s+en\s+tienda/i.test(bloque)) {
    partes.push("Recogida en tienda gratis");
  }

  return partes.length ? partes.join(" · ").slice(0, 4000) : null;
}

function extraerReservadoCashConverters(bloque: string): boolean | null {
  if (/class=["'][^"']*tile-body\s+available[^"']*["']/i.test(bloque)) {
    return false;
  }
  if (
    /class=["'][^"']*tile-body[^"']*unavailable[^"']*["']/i.test(bloque) ||
    /out-of-stock|no\s+disponible/i.test(bloque)
  ) {
    return true;
  }
  return null;
}

/**
 * Extrae anuncios públicos del HTML de resultados de Cash Converters España.
 * Aprovecha `data-product-datalayer` + metadatos de tarjeta (tienda, imagen,
 * promoción, precio anterior y garantía de 3 años). Función pura para tests offline.
 */
export function parsearHtmlCashConverters(html: string, limite = 20): Listing[] {
  if (!html || limite <= 0) return [];
  const resultados = new Map<string, Listing>();

  // 1. Parseo por bloques .product-tile (combina datalayer + tienda + imagen + promo)
  const bloques = html.split(
    /(?=<div[^>]*\bclass=["'][^"']*product-tile[^"']*["'])/i,
  );
  for (const bloque of bloques.slice(1)) {
    if (resultados.size >= limite) break;

    const dlMatch = bloque.match(/data-product-datalayer=(["'])([\s\S]*?)\1/i);
    let data: Record<string, unknown> | null = null;
    if (dlMatch?.[2]) {
      try {
        data = JSON.parse(decodificarEntidadesHtml(dlMatch[2])) as Record<
          string,
          unknown
        >;
      } catch {
        data = null;
      }
    }

    const pidRaw =
      (typeof data?.id === "string" ? data.id.trim() : "") ||
      bloque.match(/data-pid=["']([A-Za-z0-9_-]{4,80})["']/i)?.[1] ||
      "";

    let iden = pidRaw
      ? identificarAnuncio(
          `https://www.cashconverters.es/es/es/segunda-mano/${pidRaw}.html`,
        )
      : null;

    if (!iden) {
      const hrefMatch = bloque.match(
        /href=["']([^"']*(?:\/es\/es\/segunda-mano\/[^"']+\.html|firstProduct=[^"'&]+)[^"']*)["']/i,
      );
      if (hrefMatch?.[1]) {
        try {
          iden = identificarAnuncio(
            new URL(hrefMatch[1], "https://www.cashconverters.es").href,
          );
        } catch {
          iden = null;
        }
      }
    }

    if (!iden || iden.mercado !== "cashconverters" || resultados.has(iden.id)) {
      continue;
    }

    const tituloMatch =
      bloque.match(/<a[^>]*class=["'][^"']*\blink\b[^"']*["'][^>]*>([\s\S]*?)<\/a>/i) ??
      bloque.match(/title=["']([^"']{3,300})["']/i);
    const titulo =
      limpiarTexto(data?.name, 300) ?? limpiarTexto(tituloMatch?.[1], 300);
    if (!titulo) continue;

    const dataPriceMatch = bloque.match(
      /data-price=["']?(\d+(?:\.\d{1,2})?)["']?/i,
    );
    const euroPriceMatch = bloque.match(
      /(\d{1,3}(?:\.\d{3})*(?:,\d{2})?)\s*(?:€|&euro;)/i,
    );
    const precio =
      normalizarPrecio(data?.price) ??
      normalizarPrecio(dataPriceMatch?.[1] ?? euroPriceMatch?.[1] ?? null);

    const statusMatch = bloque.match(
      /<div[^>]*class=["'][^"']*\bstatus\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i,
    );
    const estado =
      limpiarTexto(data?.variant, 120) ?? limpiarTexto(statusMatch?.[1], 120);
    const categoria = limpiarTexto(data?.category, 200);
    const ubicacion = extraerTiendaCashConverters(bloque);
    const imagen = extraerImagenTileCashConverters(bloque);
    const descripcion = construirDescripcionTileCashConverters(bloque, categoria);
    const reservado = extraerReservadoCashConverters(bloque);

    resultados.set(iden.id, {
      mercado: "cashconverters",
      id: iden.id,
      url: iden.url,
      titulo,
      precio_eur: precio,
      envio_eur: precio !== null && precio >= 50 ? 0 : null,
      comisiones_eur: 0,
      envio_disponible: true,
      estado,
      ubicacion,
      fecha_publicacion: null,
      vendedor: "Cash Converters",
      descripcion,
      imagen_url: imagen,
      imagenes: imagen ? [imagen] : [],
      reservado,
      vendedor_valoracion: null,
      vendedor_opiniones: null,
      garantia: GARANTIA_CASH_CONVERTERS,
      fuente_datos: "directo",
    });
  }

  // 2. Fallback si el HTML tiene data-product-datalayer sin contenedor .product-tile
  if (resultados.size === 0) {
    const regexDatalayer = /data-product-datalayer=(["'])([\s\S]*?)\1/gi;
    for (const match of html.matchAll(regexDatalayer)) {
      if (resultados.size >= limite) break;
      const rawAttr = match[2];
      if (!rawAttr) continue;
      try {
        const data = JSON.parse(decodificarEntidadesHtml(rawAttr)) as Record<
          string,
          unknown
        >;
        const pid = typeof data.id === "string" ? data.id.trim() : "";
        if (!pid) continue;

        const iden = identificarAnuncio(
          `https://www.cashconverters.es/es/es/segunda-mano/${pid}.html`,
        );
        if (!iden || iden.mercado !== "cashconverters" || resultados.has(iden.id)) {
          continue;
        }

        const titulo = limpiarTexto(data.name, 300);
        if (!titulo) continue;
        const precio = normalizarPrecio(data.price);
        const estado = limpiarTexto(data.variant, 120);
        const categoria = limpiarTexto(data.category, 200);

        resultados.set(iden.id, {
          mercado: "cashconverters",
          id: iden.id,
          url: iden.url,
          titulo,
          precio_eur: precio,
          envio_eur: precio !== null && precio >= 50 ? 0 : null,
          comisiones_eur: 0,
          envio_disponible: true,
          estado,
          ubicacion: null,
          fecha_publicacion: null,
          vendedor: "Cash Converters",
          descripcion: categoria ? `Categoría: ${categoria}` : null,
          imagen_url: null,
          imagenes: [],
          reservado: null,
          vendedor_valoracion: null,
          vendedor_opiniones: null,
          garantia: GARANTIA_CASH_CONVERTERS,
          fuente_datos: "directo",
        });
      } catch {
        // Ignora bloques JSON malformados
      }
    }
  }

  return Array.from(resultados.values());
}

/**
 * Extrae todos los detalles públicos de una ficha de producto de Cash Converters
 * (`/es/es/segunda-mano/<ID>.html`). Función pura para tests offline.
 */
export function parsearDetalleCashConverters(
  html: string,
  urlAnuncio: string,
): Listing | null {
  const iden = identificarAnuncio(urlAnuncio);
  if (!iden || iden.mercado !== "cashconverters" || !html) return null;

  let productLd: Record<string, unknown> | null = null;
  for (const match of html.matchAll(
    /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi,
  )) {
    try {
      const parsed = JSON.parse(match[1].trim()) as Record<string, unknown>;
      if (parsed?.["@type"] === "Product") {
        productLd = parsed;
        break;
      }
    } catch {
      // Ignora bloques LD no válidos
    }
  }

  let dl: Record<string, unknown> | null = null;
  const dlMatch = html.match(/data-product-datalayer=(["'])([\s\S]*?)\1/i);
  if (dlMatch?.[2]) {
    try {
      dl = JSON.parse(decodificarEntidadesHtml(dlMatch[2])) as Record<
        string,
        unknown
      >;
    } catch {
      dl = null;
    }
  }

  const titulo =
    limpiarTexto(dl?.name, 300) ??
    limpiarTexto(productLd?.name, 300) ??
    limpiarTexto(html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1], 300);
  if (!titulo) return null;

  const offers = productLd?.offers as Record<string, unknown> | undefined;
  const precio =
    normalizarPrecio(dl?.price) ??
    normalizarPrecio(offers?.price) ??
    normalizarPrecio(
      html.match(/data-price=["']?(\d+(?:\.\d{1,2})?)["']?/i)?.[1],
    );

  const estado =
    limpiarTexto(dl?.variant, 120) ??
    limpiarTexto(
      html.match(/Estado:\s*([^<\n]{2,60})/i)?.[1],
      120,
    );

  const ubicacion = extraerTiendaCashConverters(html);

  const descBlock = html.match(
    /<div[^>]*id=["']collapse-description["'][^>]*>([\s\S]*?)<\/div>/i,
  )?.[1];
  const partesDesc: string[] = [];
  const descLimpia = limpiarTexto(descBlock, 3500);
  if (descLimpia) partesDesc.push(descLimpia);

  const oldPrice = limpiarTexto(
    html.match(/<del[^>]*>([\s\S]*?)<\/del>/i)?.[1],
    40,
  );
  if (oldPrice) partesDesc.push(`Precio anterior: ${oldPrice}`);

  const categoria = limpiarTexto(dl?.category, 200);
  if (categoria && !descLimpia) partesDesc.push(`Categoría: ${categoria}`);

  const disponibilidadRaw =
    typeof offers?.availability === "string" ? offers.availability : "";
  let reservado: boolean | null = null;
  if (/InStock/i.test(disponibilidadRaw)) reservado = false;
  else if (/OutOfStock|SoldOut/i.test(disponibilidadRaw)) reservado = true;

  // Fotos reales del producto en Cash Converters CDN (deduplicando por imagen base y usando ?d=large para peso óptimo)
  const fotosBase = new Set<string>();
  for (const m of html.matchAll(
    /https:\/\/images\.cashconverters\.es\/productslive\/[^"'\s)<>]+/gi,
  )) {
    const limpia = normalizarUrlImagenHttps(m[0]);
    if (!limpia) continue;
    const u = new URL(limpia);
    const base = `${u.origin}${u.pathname}`;
    if (!fotosBase.has(base)) {
      fotosBase.add(base);
    }
    if (fotosBase.size >= 8) break;
  }
  const imagenes = Array.from(fotosBase, (base) => `${base}?d=large`);

  const garantia =
    /3\s+a(?:&ntilde;|ñ)os\s+de\s+garant(?:&iacute;|í)a|Garant(?:&iacute;|í)a\s+3\s+a(?:&ntilde;|ñ)os/i.test(
      html,
    )
      ? GARANTIA_CASH_CONVERTERS
      : GARANTIA_CASH_CONVERTERS;

  return {
    mercado: "cashconverters",
    id: iden.id,
    url: iden.url,
    titulo,
    precio_eur: precio,
    envio_eur: precio !== null && precio >= 50 ? 0 : null,
    comisiones_eur: 0,
    envio_disponible: true,
    estado,
    ubicacion,
    fecha_publicacion: null,
    vendedor: "Cash Converters",
    descripcion: partesDesc.length ? partesDesc.join(" · ").slice(0, 4000) : null,
    imagen_url: imagenes[0] ?? null,
    imagenes,
    reservado,
    vendedor_valoracion: null,
    vendedor_opiniones: null,
    garantia,
    fuente_datos: "directo",
  };
}

function extraerInitialPropsMilanuncios(
  html: string,
): Record<string, unknown> | null {
  const marcador = html.match(
    /window\.__INITIAL_PROPS__\s*=\s*JSON\.parse\(\s*(["'])/,
  );
  if (marcador && marcador.index !== undefined && marcador[1]) {
    const quote = marcador[1];
    const start = marcador.index + marcador[0].length;
    let i = start;
    while (i < html.length) {
      const ch = html[i];
      if (ch === "\\") {
        i += 2;
        continue;
      }
      if (ch === quote) break;
      i++;
    }
    if (i < html.length) {
      const contenido = html.slice(start, i);
      try {
        const cadenaDesescapada =
          quote === '"'
            ? (JSON.parse(`"${contenido}"`) as string)
            : contenido
                .replace(/\\'/g, "'")
                .replace(/\\"/g, '"')
                .replace(/\\\\/g, "\\");
        const parsed = JSON.parse(cadenaDesescapada);
        if (parsed && typeof parsed === "object") {
          return parsed as Record<string, unknown>;
        }
      } catch {
        // Intenta formato alternativo
      }
    }
  }

  const matchObj = html.match(
    /window\.__INITIAL_PROPS__\s*=\s*(\{[\s\S]*?\})\s*;\s*<\/script>/i,
  );
  if (matchObj?.[1]) {
    try {
      const parsed = JSON.parse(matchObj[1]);
      if (parsed && typeof parsed === "object") {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return null;
    }
  }

  return null;
}

const MENSAJE_VERIFICACION_MANUAL =
  "La plataforma solicitó verificación manual en la página pública. Usa el plan de búsqueda, intenta de nuevo más tarde o configura SEARXNG_URL.";

/**
 * Detecta páginas intersticiales de verificación o bloqueo temporal (p. ej.
 * "Pardon Our Interruption" con HTTP 200) para reportar el estado con honestidad
 * y activar el respaldo por búsqueda web o enlaces filtrados.
 */
export function esPaginaVerificacion(html: string): boolean {
  if (!html) return false;
  const titulo = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "";
  if (
    /pardon our interruption|just a moment|attention required|access denied|verify you are human|are you a human|checking your browser|unusual traffic|bot protection/i.test(
      titulo,
    )
  ) {
    return true;
  }
  const muestra = html.slice(0, 20_000);
  return /(?:cf-turnstile|challenge-platform|captcha-delivery|geo\.captcha-delivery|distil_r_captcha|_incapsula_resource|pardon our interruption)/i.test(
    muestra,
  );
}

function formatearUbicacionMilanuncios(ad: Record<string, unknown>): string | null {
  const loc = ad.location as Record<string, { name?: unknown }> | undefined;
  const cityObj = (loc?.city ?? ad.city) as { name?: unknown } | undefined;
  const provObj = (loc?.province ?? ad.province) as { name?: unknown } | undefined;
  const ciudad = limpiarTexto(cityObj?.name, 60);
  const provincia = limpiarTexto(provObj?.name, 60);

  if (ciudad && provincia && ciudad.toLowerCase() !== provincia.toLowerCase()) {
    return `${ciudad}, ${provincia}`.slice(0, 120);
  }
  return ciudad ?? provincia ?? null;
}

function extraerEstadoMilanuncios(ad: Record<string, unknown>): string | null {
  if (Array.isArray(ad.attributes)) {
    for (const attr of ad.attributes) {
      if (!attr || typeof attr !== "object") continue;
      const a = attr as { type?: unknown; valueFormatted?: unknown; fieldFormatted?: unknown };
      const tipo = typeof a.type === "string" ? a.type.toLowerCase() : "";
      const campo = typeof a.fieldFormatted === "string" ? a.fieldFormatted.toLowerCase() : "";
      if (tipo === "itemcondition" || campo.includes("estado")) {
        const texto = limpiarTexto(a.valueFormatted, 120);
        if (texto) return texto;
      }
    }
  }
  if (Array.isArray(ad.tags)) {
    for (const tag of ad.tags) {
      if (!tag || typeof tag !== "object") continue;
      const t = tag as { type?: unknown; text?: unknown };
      const tipo = typeof t.type === "string" ? t.type.toLowerCase() : "";
      if (tipo.includes("estado")) {
        const texto = limpiarTexto(t.text, 120);
        if (texto) return texto;
      }
    }
  }
  if (ad.isNew === true) return "Nuevo";
  return null;
}

function parsearReservadoMilanuncios(valor: unknown): boolean | null {
  if (typeof valor === "boolean") return valor;
  if (typeof valor === "string") {
    const up = valor.toUpperCase();
    if (up === "RESERVED" || up === "TRUE") return true;
    if (up === "RELEASED" || up === "FALSE") return false;
  }
  return null;
}

/**
 * Extrae anuncios públicos del HTML de resultados de Milanuncios, incluyendo
 * descripción completa, imágenes HTTPS, estado de reserva y vendedor.
 */
export function parsearHtmlMilanuncios(html: string, limite = 20): Listing[] {
  if (!html || limite <= 0) return [];
  const resultados = new Map<string, Listing>();

  const props = extraerInitialPropsMilanuncios(html);
  const adListPagination = props?.adListPagination as
    | { adList?: { ads?: unknown[] } }
    | undefined;
  const ads = Array.isArray(adListPagination?.adList?.ads)
    ? adListPagination.adList.ads
    : [];

  for (const rawAd of ads) {
    if (resultados.size >= limite) break;
    if (!rawAd || typeof rawAd !== "object") continue;
    const ad = rawAd as Record<string, unknown>;

    const rawUrl = typeof ad.url === "string" ? ad.url.trim() : "";
    if (!rawUrl) continue;

    let absUrl: string;
    try {
      absUrl = new URL(rawUrl, "https://www.milanuncios.com").href;
    } catch {
      continue;
    }

    const iden = identificarAnuncio(absUrl);
    if (!iden || iden.mercado !== "milanuncios" || resultados.has(iden.id)) {
      continue;
    }

    const titulo = limpiarTexto(ad.title, 300);
    if (!titulo) continue;

    const priceObj = ad.price as
      | number
      | { cashPrice?: { value?: unknown }; value?: unknown }
      | undefined;
    const rawPrice =
      typeof priceObj === "number"
        ? priceObj
        : priceObj?.cashPrice?.value ?? priceObj?.value ?? null;
    const precio = normalizarPrecio(rawPrice);

    const ubicacion = formatearUbicacionMilanuncios(ad);
    const estado = extraerEstadoMilanuncios(ad);
    const envioDisponible =
      typeof ad.isShippable === "boolean"
        ? ad.isShippable
        : typeof ad.shippingType === "string" && ad.shippingType.length > 0
          ? true
          : null;
    const fechaPub =
      limpiarTexto(ad.publicationDate, 80) ?? limpiarTexto(ad.publishDate, 80);
    const fechaMod = limpiarTexto(ad.updateDate, 80);
    const fecha = fechaPub ?? fechaMod;

    const handleVendedor = limpiarTexto(ad.seoTitle, 80);
    const tipoVendedor =
      ad.sellerType === "professional"
        ? "Profesional"
        : ad.sellerType === "private"
          ? "Particular"
          : null;
    const vendedor =
      handleVendedor && tipoVendedor
        ? `${handleVendedor} (${tipoVendedor})`.slice(0, 120)
        : handleVendedor ?? tipoVendedor;

    const descripcion = limpiarTexto(ad.description, 4000);
    const imagenes = normalizarListaImagenes(ad.images, 8);
    const reservado = parsearReservadoMilanuncios(ad.isReserved);

    resultados.set(iden.id, {
      mercado: "milanuncios",
      id: iden.id,
      url: iden.url,
      titulo,
      precio_eur: precio,
      envio_eur: null,
      // null salvo «solo en mano»: con envío se estima la comisión de Milanuncios Express.
      comisiones_eur: envioDisponible === false ? 0 : null,
      envio_disponible: envioDisponible,
      estado,
      ubicacion,
      fecha_publicacion: fecha,
      ...(fechaMod ? { fecha_modificacion: fechaMod } : {}),
      vendedor,
      descripcion,
      imagen_url: imagenes[0] ?? null,
      imagenes,
      reservado,
      vendedor_valoracion: null,
      vendedor_opiniones: null,
      garantia: null,
      fuente_datos: "directo",
    });
  }

  // Fallback: bloques <article> cuando no exista __INITIAL_PROPS__
  if (resultados.size === 0) {
    const articles = html.match(/<article\b[\s\S]*?<\/article>/gi) ?? [];
    for (const bloque of articles) {
      if (resultados.size >= limite) break;
      const hrefMatch = bloque.match(/href=["']([^"']+\.htm)["']/i);
      if (!hrefMatch?.[1]) continue;

      let iden = null;
      try {
        const abs = new URL(hrefMatch[1], "https://www.milanuncios.com").href;
        iden = identificarAnuncio(abs);
      } catch {
        continue;
      }
      if (!iden || iden.mercado !== "milanuncios" || resultados.has(iden.id)) {
        continue;
      }

      const tituloMatch =
        bloque.match(/<h[23][^>]*>([\s\S]*?)<\/h[23]>/i) ??
        bloque.match(/<a[^>]*href=["'][^"']+\.htm["'][^>]*>([\s\S]*?)<\/a>/i);
      const titulo = limpiarTexto(tituloMatch?.[1], 300);
      if (!titulo) continue;

      const precioMatch = bloque.match(
        /(\d{1,3}(?:\.\d{3})*(?:,\d{1,2})?)\s*(?:€|&euro;)/i,
      );
      const precio = normalizarPrecio(precioMatch?.[1] ?? null);
      const imgMatch = bloque.match(/<img[^>]*src=["']([^"']+)["']/i);
      const imagen = normalizarUrlImagenHttps(imgMatch?.[1] ?? null);

      resultados.set(iden.id, {
        mercado: "milanuncios",
        id: iden.id,
        url: iden.url,
        titulo,
        precio_eur: precio,
        envio_eur: null,
        comisiones_eur: null,
        envio_disponible: null,
        estado: null,
        ubicacion: null,
        fecha_publicacion: null,
        vendedor: null,
        descripcion: null,
        imagen_url: imagen,
        imagenes: imagen ? [imagen] : [],
        reservado: null,
        vendedor_valoracion: null,
        vendedor_opiniones: null,
        garantia: null,
        fuente_datos: "directo",
      });
    }
  }

  return Array.from(resultados.values());
}

/**
 * Extrae el detalle completo de un anuncio individual de Milanuncios
 * (`window.__INITIAL_PROPS__.ad`), incluyendo reputación del vendedor,
 * atributos, descripción íntegra y fotos. Función pura para tests offline.
 */
export function parsearDetalleMilanuncios(
  html: string,
  urlAnuncio: string,
): Listing | null {
  const iden = identificarAnuncio(urlAnuncio);
  if (!iden || iden.mercado !== "milanuncios" || !html) return null;

  const props = extraerInitialPropsMilanuncios(html);
  const ad = props?.ad as Record<string, unknown> | undefined;
  if (!ad || typeof ad !== "object") return null;

  const titulo = limpiarTexto(ad.title, 300);
  if (!titulo) return null;

  const priceObj = ad.price as
    | number
    | { cashPrice?: { value?: unknown }; value?: unknown }
    | undefined;
  const rawPrice =
    typeof priceObj === "number"
      ? priceObj
      : priceObj?.cashPrice?.value ?? priceObj?.value ?? null;
  const precio = normalizarPrecio(rawPrice);

  const author = ad.author as Record<string, unknown> | undefined;
  const nombreVendedor = limpiarTexto(author?.userName, 80);
  const sellerTypeObj = ad.sellerType as
    | string
    | { value?: string; isPrivate?: boolean }
    | undefined;
  const tipoStr =
    typeof sellerTypeObj === "string"
      ? sellerTypeObj
      : sellerTypeObj?.value ?? (sellerTypeObj?.isPrivate ? "private" : undefined);
  const tipoVendedor =
    tipoStr === "professional"
      ? "Profesional"
      : tipoStr === "private"
        ? "Particular"
        : null;
  const vendedor =
    nombreVendedor && tipoVendedor
      ? `${nombreVendedor} (${tipoVendedor})`.slice(0, 120)
      : nombreVendedor ?? tipoVendedor;

  const rawScore = author?.score;
  const vendedorValoracion =
    typeof rawScore === "number" &&
    Number.isFinite(rawScore) &&
    rawScore >= 0 &&
    rawScore <= 5
      ? Math.round(rawScore * 100) / 100
      : null;

  const rawReviews = author?.reviewCount;
  const vendedorOpiniones =
    typeof rawReviews === "number" &&
    Number.isInteger(rawReviews) &&
    rawReviews >= 0
      ? rawReviews
      : null;

  const imagenes = normalizarListaImagenes(ad.images, 8);
  const envioDisponible =
    typeof ad.isShippable === "boolean"
      ? ad.isShippable
      : typeof ad.shippingType === "string" && ad.shippingType.length > 0
        ? true
        : null;

  const descripcion = limpiarTexto(ad.description, 4000);
  const fechaPub =
    limpiarTexto(ad.publicationDate, 80) ?? limpiarTexto(ad.publishDate, 80);
  const fechaMod = limpiarTexto(ad.updateDate, 80);
  const fecha = fechaPub ?? fechaMod;

  return {
    mercado: "milanuncios",
    id: iden.id,
    url: iden.url,
    titulo,
    precio_eur: precio,
    envio_eur: null,
    comisiones_eur: envioDisponible === false ? 0 : null,
    envio_disponible: envioDisponible,
    estado: extraerEstadoMilanuncios(ad),
    ubicacion: formatearUbicacionMilanuncios(ad),
    fecha_publicacion: fecha,
    ...(fechaMod ? { fecha_modificacion: fechaMod } : {}),
    vendedor,
    descripcion,
    imagen_url: imagenes[0] ?? null,
    imagenes,
    reservado: parsearReservadoMilanuncios(ad.isReserved),
    vendedor_valoracion: vendedorValoracion,
    vendedor_opiniones: vendedorOpiniones,
    garantia: null,
    fuente_datos: "directo",
  };
}

export async function fetchHtmlPublico(
  url: string,
  dominiosPermitidos: readonly string[],
  timeoutMs = TIMEOUT_DIRECTO_MS,
): Promise<
  | { ok: true; html: string; status: number; urlFinal: string }
  | { ok: false; status: number | null; error: string }
> {
  try {
    const respuesta = await fetch(url, {
      method: "GET",
      redirect: "follow",
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        Accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "es-ES,es;q=0.9",
      },
    });

    const urlFinal = respuesta.url || url;
    if (URL.canParse(urlFinal)) {
      const parsed = new URL(urlFinal);
      const host = parsed.hostname.toLowerCase();
      if (parsed.protocol !== "https:" || !dominiosPermitidos.includes(host)) {
        return {
          ok: false,
          status: respuesta.status,
          error: `Redirección inesperada fuera del dominio permitido (${host}).`,
        };
      }
    }

    if (!respuesta.ok) {
      return {
        ok: false,
        status: respuesta.status,
        error: `HTTP ${respuesta.status} al consultar la página pública.`,
      };
    }

    const html = await respuesta.text();
    return { ok: true, html, status: respuesta.status, urlFinal };
  } catch (err) {
    const nombre = err instanceof Error ? err.name : "";
    const mensaje =
      nombre === "TimeoutError" || nombre === "AbortError"
        ? `Tiempo de espera agotado (${timeoutMs} ms).`
        : err instanceof Error
          ? err.message
          : "Error de red desconocido.";
    return { ok: false, status: null, error: mensaje };
  }
}

/**
 * `fetchHtmlPublico` con ritmo educado por host (intervalo mínimo compartido
 * entre procesos), caché corta en disco y enfriamiento tras verificación/CAPTCHA.
 */
export async function fetchHtmlConRitmo(
  url: string,
  dominiosPermitidos: readonly string[],
): Promise<
  | { ok: true; html: string; status: number; urlFinal: string; desde_cache: boolean }
  | { ok: false; status: number | null; error: string; bloqueado: boolean }
> {
  const host = URL.canParse(url) ? new URL(url).hostname.toLowerCase() : "";
  const politica = POLITICA_RITMO[host];
  if (!politica) {
    const r = await fetchHtmlPublico(url, dominiosPermitidos);
    return r.ok
      ? { ...r, desde_cache: false }
      : { ...r, bloqueado: r.status === 403 || r.status === 429 };
  }

  const cache = leerCache(url, politica.cache_ttl_ms);
  if (cache) {
    return { ok: true, html: cache, status: 200, urlFinal: url, desde_cache: true };
  }

  const restante = enfriamientoRestante(host);
  if (restante > 0) {
    const min = Math.ceil(restante / 60_000);
    return {
      ok: false,
      status: null,
      bloqueado: true,
      error: `${host} pidió una verificación (CAPTCHA) hace poco; Mercadillo no lo reintenta durante ${min} min más para no alargar el bloqueo. Usa la consulta_web del plan o SEARXNG_URL.`,
    };
  }

  await esperarTurno(host, politica.intervalo_ms);
  const r = await fetchHtmlPublico(url, dominiosPermitidos);
  if (!r.ok) {
    const bloqueado = r.status === 403 || r.status === 429;
    if (bloqueado) registrarBloqueo(host, politica.enfriamiento_ms);
    return { ...r, bloqueado };
  }
  if (esPaginaVerificacion(r.html)) {
    registrarBloqueo(host, politica.enfriamiento_ms);
    return {
      ok: false,
      status: r.status,
      bloqueado: true,
      error: `${MENSAJE_VERIFICACION_MANUAL} (enfriamiento de ${Math.round(politica.enfriamiento_ms / 60_000)} min activado)`,
    };
  }
  limpiarBloqueo(host);
  guardarCache(url, r.html);
  return { ...r, desde_cache: false };
}

function dentroDeRango(anuncio: Listing, query: SearchQuery): boolean {
  if (anuncio.precio_eur === null) return true;
  if (query.precio_min_eur !== undefined && anuncio.precio_eur < query.precio_min_eur) {
    return false;
  }
  if (query.precio_max_eur !== undefined && anuncio.precio_eur > query.precio_max_eur) {
    return false;
  }
  return true;
}

function tareasPorDefecto(query: SearchQuery): TareaBusqueda[] {
  return [
    {
      query,
      paginas: 1,
      limite: query.limite_por_mercado ?? 15,
      etiqueta: "principal",
    },
  ];
}

/**
 * Cash Converters por HTTP directo con paginación (`start`/`sz`) y varias pasadas.
 */
export async function buscarDirectoCashConverters(
  query: SearchQuery,
  tareas: TareaBusqueda[] = tareasPorDefecto(query),
  control?: ControlRendimiento,
): Promise<ResultadoFuenteDirecta> {
  const inicio = Date.now();
  const def = MERCADOS_REGISTRY.cashconverters;
  const urlPrincipal = def.construirUrlBusqueda(query);
  const dedup = new Map<string, Listing>();
  let peticiones = 0;
  let primerError: { error: string; status: number | null } | null = null;
  let algunaOk = false;
  let rindeAnterior = true;
  const ejecutadas: string[] = [];

  for (const tarea of tareas) {
    if (saltarTarea(tarea, control, rindeAnterior, dedup.values())) continue;
    ejecutadas.push(tarea.etiqueta);
    const tamano = tarea.tamano ?? (tarea.limite > 24 || tarea.paginas > 1 ? 60 : undefined);
    let aportados = 0;
    for (let pagina = 1; pagina <= tarea.paginas && aportados < tarea.limite; pagina++) {
      const url = def.construirUrlBusqueda(tarea.query, { pagina, tamano });
      const res = await fetchHtmlConRitmo(url, def.dominios);
      peticiones += 1;
      if (!res.ok) {
        primerError ??= { error: res.error, status: res.status };
        break;
      }
      const parseados = parsearHtmlCashConverters(res.html, 500);
      if (parseados.length === 0 && esPaginaVerificacion(res.html)) {
        primerError ??= { error: MENSAJE_VERIFICACION_MANUAL, status: res.status };
        break;
      }
      algunaOk = true;
      const nuevosLista: Listing[] = [];
      for (const a of parseados) {
        if (aportados >= tarea.limite) break;
        if (dedup.has(a.id) || !dentroDeRango(a, tarea.query)) continue;
        dedup.set(a.id, a);
        aportados += 1;
        nuevosLista.push(a);
      }
      rindeAnterior = paginaRinde(control, nuevosLista);
      if (nuevosLista.length === 0 || (tamano !== undefined && parseados.length < tamano)) break;
      if (control?.adaptativo && !rindeAnterior) break;
    }
  }

  const latencia_ms = Date.now() - inicio;
  if (!algunaOk && primerError) {
    return {
      mercado: "cashconverters",
      fuente_datos: "directo",
      estado: "error",
      url_consultada: urlPrincipal,
      anuncios: [],
      error: primerError.error,
      http_status: primerError.status,
      latencia_ms,
      peticiones,
      pasadas_ejecutadas: ejecutadas,
    };
  }
  return {
    mercado: "cashconverters",
    fuente_datos: "directo",
    estado: "ok",
    url_consultada: urlPrincipal,
    anuncios: Array.from(dedup.values()),
    error: null,
    http_status: 200,
    latencia_ms,
    peticiones,
    pasadas_ejecutadas: ejecutadas,
  };
}

/** Milanuncios anuncia la página siguiente con `<link rel="next" href="...?pagina=N">`. */
export function tieneSiguientePaginaMilanuncios(html: string): boolean {
  return /<link[^>]+rel=["']next["'][^>]*>/i.test(html.slice(0, 60_000));
}

/**
 * Milanuncios por HTTP directo con paginación `?pagina=N` (41 anuncios por página),
 * filtros de precio y orden en la URL (`desde`, `hasta`, `orden`). Usa el ritmo
 * educado por host (intervalo, caché y enfriamiento tras CAPTCHA) de `ritmo.ts`.
 */
export async function buscarDirectoMilanuncios(
  query: SearchQuery,
  tareas: TareaBusqueda[] = tareasPorDefecto(query),
  control?: ControlRendimiento,
): Promise<ResultadoFuenteDirecta> {
  const inicio = Date.now();
  const def = MERCADOS_REGISTRY.milanuncios;
  const urlPrincipal = def.construirUrlBusqueda(query);
  const dedup = new Map<string, Listing>();
  let peticiones = 0;
  let desdeCache = true;
  let urlConsultada = urlPrincipal;
  let primerError: { error: string; status: number | null; bloqueado: boolean } | null = null;
  let algunaOk = false;
  let rindeAnterior = true;
  const ejecutadas: string[] = [];

  for (const tarea of tareas) {
    if (saltarTarea(tarea, control, rindeAnterior, dedup.values())) continue;
    ejecutadas.push(tarea.etiqueta);
    let aportados = 0;
    for (let pagina = 1; pagina <= Math.max(1, tarea.paginas) && aportados < tarea.limite; pagina++) {
      const url = def.construirUrlBusqueda(tarea.query, { pagina });
      const res = await fetchHtmlConRitmo(url, def.dominios);
      if (!res.ok) {
        peticiones += 1;
        primerError ??= { error: res.error, status: res.status, bloqueado: res.bloqueado };
        break;
      }
      if (!res.desde_cache) {
        peticiones += 1;
        desdeCache = false;
      }
      const parseados = parsearHtmlMilanuncios(res.html, 500);
      if (parseados.length === 0 && esPaginaVerificacion(res.html)) {
        primerError ??= { error: MENSAJE_VERIFICACION_MANUAL, status: res.status, bloqueado: true };
        break;
      }
      if (!algunaOk) urlConsultada = res.urlFinal;
      algunaOk = true;
      const nuevosLista: Listing[] = [];
      for (const a of parseados) {
        if (aportados >= tarea.limite) break;
        if (dedup.has(a.id) || !dentroDeRango(a, tarea.query)) continue;
        dedup.set(a.id, a);
        aportados += 1;
        nuevosLista.push(a);
      }
      rindeAnterior = paginaRinde(control, nuevosLista);
      if (nuevosLista.length === 0 || !tieneSiguientePaginaMilanuncios(res.html)) break;
      if (!debeSeguirPaginando(tarea, control, rindeAnterior, dedup.values())) break;
    }
    if (primerError?.bloqueado) break;
  }

  const latencia_ms = Date.now() - inicio;
  if (!algunaOk && primerError) {
    return {
      mercado: "milanuncios",
      fuente_datos: "directo",
      estado: "error",
      url_consultada: urlPrincipal,
      anuncios: [],
      error: primerError.error,
      http_status: primerError.status,
      latencia_ms,
      peticiones,
      pasadas_ejecutadas: ejecutadas,
      bloqueado: primerError.bloqueado,
    };
  }
  return {
    mercado: "milanuncios",
    fuente_datos: "directo",
    estado: "ok",
    url_consultada: urlConsultada,
    anuncios: Array.from(dedup.values()),
    error: primerError
      ? `Bloqueo parcial tras ${dedup.size} anuncios: ${primerError.error}`
      : null,
    http_status: 200,
    latencia_ms,
    peticiones,
    pasadas_ejecutadas: ejecutadas,
    desde_cache: desdeCache,
  };
}
