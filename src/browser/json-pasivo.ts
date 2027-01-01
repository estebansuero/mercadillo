/**
 * Lectura 100 % pasiva del JSON interno que el propio navegador ya descarga al abrir
 * la búsqueda de Wallapop y Vinted.
 *
 * Mercadillo no hace ninguna petición extra: no llama a las APIs, no firma cabeceras ni
 * toca el WAF. Solo escucha (`page.on("response")`) lo que Chrome recibe al cargar la
 * página y al pulsar «Cargar más», y lo combina con el parser DOM de siempre, que sigue
 * siendo el respaldo automático si el JSON no llega o cambia de forma.
 *
 * Esquemas observados en vivo (dic. 2026):
 * - Wallapop: `api.wallapop.com/api/v3/search/section` → `data.section.items[]` con
 *   `id`, `title`, `description`, `price{amount,currency}`, `images[].urls`,
 *   `reserved.flag`, `location{city,postal_code,region,region2,country_code}`,
 *   `shipping{item_is_shippable,user_allows_shipping}`, `web_slug`, `created_at`,
 *   `modified_at`, `is_refurbished.flag`, `has_warranty.flag`. No trae el estado de
 *   conservación (solo existe como filtro de búsqueda).
 * - Vinted: la página del catálogo llega por SSR (RSC de Next.js en
 *   `self.__next_f.push`), sin XHR de catálogo: `items.items[].productItem` con `id`,
 *   `title`, `url`, `price{amount,currencyCode}`, `serviceFee`, `totalItemPrice`,
 *   `user{id,isBusiness}`, `photos[]`, `thumbnailUrl` e `itemBox{firstLine,secondLine,
 *   accessibilityLabel,badge}`. No trae la ubicación del vendedor.
 */

import {
  extraerGarantiaDeTexto,
  redondearEuros,
  type Listing,
  type Mercado,
} from "../core/index.js";
import { decodificarEntidadesHtml, normalizarUrlImagenHttps } from "../markets/parsers.js";
import { identificarAnuncio } from "../markets/registry.js";

type Obj = Record<string, unknown>;

const MAX_DESCRIPCION_BUSQUEDA = 1000;
const MAX_IMAGENES_BUSQUEDA = 8;

function esObj(v: unknown): v is Obj {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Los RSC de Next.js marcan los huecos con la cadena `"$undefined"`. */
function definido(v: unknown): unknown {
  return v === "$undefined" ? undefined : v;
}

function texto(v: unknown, max: number): string | null {
  const v2 = definido(v);
  if (typeof v2 !== "string") return null;
  const limpio = decodificarEntidadesHtml(v2).replace(/\s+/g, " ").trim();
  return limpio ? limpio.slice(0, max) : null;
}

function bandera(v: unknown): boolean | null {
  const v2 = definido(v);
  if (typeof v2 === "boolean") return v2;
  if (esObj(v2) && typeof v2.flag === "boolean") return v2.flag;
  return null;
}

function importe(v: unknown): number | null {
  const v2 = definido(v);
  let n: number | null = null;
  if (typeof v2 === "number") n = v2;
  else if (typeof v2 === "string" && /^\s*\d+(?:[.,]\d{1,2})?\s*$/.test(v2)) {
    n = Number(v2.trim().replace(",", "."));
  }
  return n !== null && Number.isFinite(n) && n >= 0 && n <= 1_000_000 ? redondearEuros(n) : null;
}

/** Importe en euros de `{amount, currency|currency_code|currencyCode}` (o un número suelto). */
function importeEur(v: unknown): number | null {
  const v2 = definido(v);
  if (!esObj(v2)) return importe(v2);
  const moneda = [v2.currency, v2.currency_code, v2.currencyCode].find((m) => typeof m === "string");
  if (typeof moneda === "string" && moneda.toUpperCase() !== "EUR") return null;
  return importe(v2.amount);
}

export function fechaIso(v: unknown): string | null {
  const v2 = definido(v);
  let ms: number | null = null;
  if (typeof v2 === "number" && Number.isFinite(v2)) {
    // Milisegundos (Wallapop) o segundos (APIs con timestamps Unix).
    ms = v2 > 1e12 ? v2 : v2 * 1000;
  } else if (typeof v2 === "string" && v2.trim()) {
    const t = Date.parse(v2);
    ms = Number.isFinite(t) ? t : null;
  }
  // Descarta valores absurdos (antes de 2005 o en el futuro lejano).
  if (ms === null || ms < Date.UTC(2005, 0, 1) || ms > Date.now() + 86_400_000) return null;
  return new Date(ms).toISOString();
}

function imagenesUnicas(urls: Array<unknown>, filtro?: (u: string) => boolean): string[] {
  const out: string[] = [];
  for (const raw of urls) {
    const u = normalizarUrlImagenHttps(definido(raw));
    if (!u || u.includes("placeholder") || (filtro && !filtro(u)) || out.includes(u)) continue;
    out.push(u);
    if (out.length >= MAX_IMAGENES_BUSQUEDA) break;
  }
  return out;
}

// ─── Wallapop ─────────────────────────────────────────────────────────────────

/**
 * Estados de conservación de Wallapop (ids del filtro «Estado» de la búsqueda) con el
 * texto que muestra la propia web en español.
 */
const ESTADOS_WALLAPOP: Record<string, string> = {
  un_opened: "Sin abrir",
  unopened: "Sin abrir",
  new: "Nuevo",
  as_good_as_new: "Como nuevo",
  good: "En buen estado",
  fair: "En condiciones aceptables",
  has_given_it_all: "Lo ha dado todo",
};

const TEXTOS_ESTADO_WALLAPOP = new Map(
  Object.values(ESTADOS_WALLAPOP).map((t) => [t.toLowerCase(), t]),
);

/**
 * Estado de Wallapop en el español natural de la web («Como nuevo», «En buen estado»…)
 * a partir de su id (`as_good_as_new`), del texto ya traducido o de un objeto
 * `{id|value|text|title}`. `null` si no se reconoce (nunca se inventa).
 */
export function mapearEstadoWallapop(raw: unknown): string | null {
  const v = definido(raw);
  if (esObj(v)) {
    for (const k of ["id", "value", "text", "title"]) {
      const r = mapearEstadoWallapop(v[k]);
      if (r) return r;
    }
    return null;
  }
  if (typeof v !== "string") return null;
  const t = v.trim();
  if (!t) return null;
  const porId = ESTADOS_WALLAPOP[t.toLowerCase().replace(/[\s-]+/g, "_")];
  if (porId) return porId;
  return TEXTOS_ESTADO_WALLAPOP.get(t.toLowerCase()) ?? null;
}

function itemsWallapop(json: unknown): unknown[] {
  if (Array.isArray(json)) return json;
  if (!esObj(json)) return [];
  const data = esObj(json.data) ? json.data : null;
  const section = data && esObj(data.section) ? data.section : null;
  const candidatos = [
    section?.items,
    esObj(section?.payload) ? (section.payload as Obj).items : undefined,
    data?.items,
    json.search_objects,
    json.items,
  ];
  for (const c of candidatos) if (Array.isArray(c)) return c;
  return [];
}

function ubicacionWallapop(loc: unknown): string | null {
  if (!esObj(loc)) return null;
  const ciudad = texto(loc.city, 100);
  const cp =
    typeof loc.postal_code === "string" || typeof loc.postal_code === "number"
      ? String(loc.postal_code).trim()
      : typeof loc.postalCode === "string"
        ? loc.postalCode.trim()
        : "";
  // Mismo formato que la ficha («Ciudad (CP)»): el agente lo compara con dónde vive el
  // usuario para sugerir quedar en persona.
  if (ciudad) return /^\d{5}$/.test(cp) ? `${ciudad} (${cp})` : ciudad;
  return texto(loc.region2, 120) ?? texto(loc.region, 120);
}

/**
 * Convierte la respuesta JSON de la búsqueda de Wallapop que recibió el navegador
 * (`/api/v3/search/section`, o la antigua `search_objects`) en anuncios. Tolera campos
 * ausentes: lo que no venga queda en `null` y lo completa el DOM o la ficha.
 */
export function parsearRespuestaJsonWallapop(json: unknown): Listing[] {
  const out: Listing[] = [];
  const vistos = new Set<string>();
  for (const raw of itemsWallapop(json)) {
    if (!esObj(raw)) continue;
    const it = esObj(raw.content) && raw.web_slug === undefined ? (raw.content as Obj) : raw;
    const slug = typeof it.web_slug === "string" ? it.web_slug.trim() : "";
    if (!slug || !/^[\w-]+$/.test(slug)) continue;
    const iden = identificarAnuncio(`https://es.wallapop.com/item/${slug}`);
    if (!iden || iden.mercado !== "wallapop" || vistos.has(iden.id)) continue;
    const titulo = texto(it.title, 300);
    if (!titulo) continue;
    vistos.add(iden.id);

    const descripcion = texto(it.description, MAX_DESCRIPCION_BUSQUEDA);

    const envio = esObj(it.shipping) ? it.shipping : null;
    const permite = bandera(envio?.user_allows_shipping ?? envio?.userAllowsShipping);
    const enviable = bandera(envio?.item_is_shippable ?? envio?.itemIsShippable);
    const envioDisponible =
      permite !== null && enviable !== null ? permite && enviable : (permite ?? enviable);

    const reservadoFlag = bandera(it.reserved);
    const vendido = bandera(it.sold);
    const reservado = reservadoFlag === true || vendido === true ? true : reservadoFlag;

    const imagenes = imagenesUnicas(
      (Array.isArray(it.images) ? it.images : []).map((img) => {
        if (typeof img === "string") return img;
        const urls = esObj(img) && esObj(img.urls) ? img.urls : null;
        return urls?.medium ?? urls?.big ?? urls?.small ?? (esObj(img) ? img.original : null);
      }),
      (u) => u.includes("wallapop.com"),
    );

    const estado =
      mapearEstadoWallapop(it.condition) ??
      mapearEstadoWallapop(esObj(it.type_attributes) ? (it.type_attributes as Obj).condition : null) ??
      (bandera(it.is_refurbished) === true ? "Reacondicionado" : null);

    const garantia =
      extraerGarantiaDeTexto(descripcion) ??
      extraerGarantiaDeTexto(titulo) ??
      (bandera(it.has_warranty) === true ? "Con garantía (según Wallapop)" : null);

    const fechaModificacion = fechaIso(it.modified_at ?? it.modifiedAt);
    const bump = esObj(it.bump) ? (it.bump as Obj) : null;
    const promocionado =
      bump && typeof bump.type === "string" && bump.type.trim() !== ""
        ? bump.type.trim().toLowerCase() !== "none"
        : null;

    out.push({
      mercado: "wallapop",
      id: iden.id,
      url: iden.url,
      titulo,
      precio_eur: importeEur(it.price),
      envio_eur: null,
      comisiones_eur: null,
      envio_disponible: envioDisponible,
      estado,
      ubicacion: ubicacionWallapop(it.location),
      fecha_publicacion: fechaIso(it.created_at ?? it.creation_date),
      ...(fechaModificacion ? { fecha_modificacion: fechaModificacion } : {}),
      // `is_top_profile` es la insignia «Perfil top» (reputación), también en particulares.
      vendedor: null,
      descripcion,
      imagen_url: imagenes[0] ?? null,
      imagenes,
      reservado,
      ...(promocionado !== null ? { promocionado } : {}),
      vendedor_valoracion: null,
      vendedor_opiniones: null,
      garantia,
      fuente_datos: "navegador",
    });
  }
  return out;
}

// ─── Vinted ───────────────────────────────────────────────────────────────────

const ESTADOS_VINTED_JSON = [
  "Nuevo con etiquetas",
  "Nuevo sin etiquetas",
  "Muy bueno",
  "Satisfactorio",
  "Bueno",
  "Como nuevo",
  "Usado",
  "Nuevo",
];

function estadoVintedConocido(raw: string | null): string | null {
  if (!raw) return null;
  for (const e of ESTADOS_VINTED_JSON) {
    if (new RegExp(`(?:^|[\\s·,/|])${e}(?:$|[\\s·,/|])`, "i").test(raw)) return e;
  }
  return null;
}

/** Recorre el texto desde `inicio` (un `[` o `{`) hasta su cierre, respetando cadenas. */
function cortarJsonBalanceado(s: string, inicio: number): string | null {
  let profundidad = 0;
  let enCadena = false;
  let escape = false;
  for (let j = inicio; j < s.length; j++) {
    const c = s[j];
    if (enCadena) {
      if (escape) escape = false;
      else if (c === "\\") escape = true;
      else if (c === '"') enCadena = false;
      continue;
    }
    if (c === '"') enCadena = true;
    else if (c === "[" || c === "{") profundidad++;
    else if (c === "]" || c === "}") {
      profundidad--;
      if (profundidad === 0) return s.slice(inicio, j + 1);
    }
  }
  return null;
}

/**
 * Anuncios del catálogo de Vinted embebidos por SSR en el HTML de la página (RSC de
 * Next.js: `self.__next_f.push([1,"…"])`). Admite el HTML completo o el texto RSC ya
 * concatenado. Devuelve los objetos crudos (`{id, productItem}`).
 */
export function extraerItemsVintedDeHtml(html: string): unknown[] {
  if (!html) return [];
  let rsc = "";
  const re = /self\.__next_f\.push\((\[[\s\S]*?\])\)\s*;?\s*<\/script>/g;
  for (const m of html.matchAll(re)) {
    try {
      const arr = JSON.parse(m[1]) as unknown[];
      if (typeof arr[1] === "string") rsc += arr[1];
    } catch {
      // Trozo no JSON: se ignora.
    }
  }
  if (!rsc) rsc = html;
  const marcador = '"items":{"items":[';
  const out: unknown[] = [];
  let idx = rsc.indexOf(marcador);
  while (idx >= 0) {
    const inicio = idx + marcador.length - 1;
    const trozo = cortarJsonBalanceado(rsc, inicio);
    if (trozo) {
      try {
        const arr = JSON.parse(trozo) as unknown;
        if (Array.isArray(arr)) out.push(...arr);
      } catch {
        // Bloque corrupto: el DOM cubre.
      }
    }
    idx = rsc.indexOf(marcador, inicio + 1);
  }
  return out;
}

function itemsVinted(entrada: unknown): unknown[] {
  if (typeof entrada === "string") return extraerItemsVintedDeHtml(entrada);
  if (Array.isArray(entrada)) return entrada;
  if (!esObj(entrada)) return [];
  if (Array.isArray(entrada.items)) return entrada.items;
  if (esObj(entrada.items) && Array.isArray((entrada.items as Obj).items)) {
    return (entrada.items as Obj).items as unknown[];
  }
  return [];
}

function urlAbsolutaVinted(raw: unknown): string | null {
  const u = definido(raw);
  if (typeof u !== "string" || !u.trim()) return null;
  if (u.startsWith("/")) return `https://www.vinted.es${u}`;
  return u;
}

/**
 * Convierte el catálogo de Vinted que recibió el navegador (JSON SSR de la página o una
 * respuesta `/api/v2/catalog/items`) en anuncios: precio, comisión de protección real
 * (`serviceFee` / `total − precio`), estado, tipo de vendedor, reservado e imágenes.
 */
export function parsearRespuestaJsonVinted(entrada: unknown): Listing[] {
  const out: Listing[] = [];
  const vistos = new Set<string>();
  for (const raw of itemsVinted(entrada)) {
    if (!esObj(raw)) continue;
    const it = esObj(raw.productItem) ? (raw.productItem as Obj) : raw;
    const urlAbs = urlAbsolutaVinted(it.url ?? it.path);
    const iden = urlAbs ? identificarAnuncio(urlAbs) : null;
    if (!iden || iden.mercado !== "vinted" || vistos.has(iden.id)) continue;
    const titulo = texto(it.title, 300);
    if (!titulo) continue;
    vistos.add(iden.id);

    const precio = importeEur(it.price);
    const fee = importeEur(it.serviceFee ?? it.service_fee);
    const total = importeEur(it.totalItemPrice ?? it.total_item_price);
    const comisiones =
      fee !== null
        ? fee
        : precio !== null && total !== null && total >= precio
          ? redondearEuros(total - precio)
          : null;

    const caja = esObj(it.itemBox) ? (it.itemBox as Obj) : null;
    const etiqueta = texto(caja?.accessibilityLabel, 400) ?? "";
    const estado =
      estadoVintedConocido(texto(it.status, 120)) ??
      estadoVintedConocido(etiqueta.match(/estado:\s*([^,]+)/i)?.[1]?.trim() ?? null) ??
      estadoVintedConocido(texto(caja?.secondLine, 120));
    const marca =
      texto(it.brand_title ?? it.brandTitle, 80) ??
      texto(etiqueta.match(/marca:\s*([^,]+)/i)?.[1], 80) ??
      texto(caja?.firstLine, 80);

    const usuario = esObj(it.user) ? (it.user as Obj) : null;
    const login = texto(usuario?.login, 100);
    const negocio = bandera(usuario?.isBusiness ?? usuario?.business);
    const vendedor = login
      ? negocio
        ? `${login} (PRO)`.slice(0, 120)
        : login
      : negocio === true
        ? "Profesional"
        : negocio === false
          ? "Particular"
          : null;

    const badge = definido(caja?.badge);
    const textoBadge = esObj(badge) ? texto(badge.title ?? badge.text, 80) : texto(badge, 80);
    const reservadoFlag = bandera(it.is_reserved ?? it.isReserved ?? it.reserved);
    const reservado =
      reservadoFlag === true || (textoBadge !== null && /reservad|reserved|vendid|sold/i.test(textoBadge))
        ? true
        : (reservadoFlag ?? false);

    // Miniatura del tamaño de la tarjeta (310×430, ligera) para cada foto que traiga.
    const fotos = Array.isArray(it.photos) ? it.photos : esObj(it.photo) ? [it.photo] : [];
    const urlsFotos = fotos.map((f) => {
      if (!esObj(f)) return f;
      const miniaturas = Array.isArray(f.thumbnails) ? f.thumbnails : [];
      const media = miniaturas.find(
        (t) => esObj(t) && (t.type === "thumb310x430" || t.type === "thumb310x430_c"),
      );
      return esObj(media) ? media.url : f.url;
    });
    const imagenes = imagenesUnicas(
      [it.thumbnailUrl, ...urlsFotos],
      (u) => u.includes("vinted"),
    );

    const descPartes = [marca ? `Marca: ${marca}` : null, estado ? `Estado: ${estado}` : null].filter(
      Boolean,
    );

    const rawFav = definido(
      it.favouriteCount ?? it.favourite_count ?? it.favoriteCount ?? it.favorite_count,
    );
    const favNum =
      typeof rawFav === "number"
        ? rawFav
        : typeof rawFav === "string" && /^\d+$/.test(rawFav.trim())
          ? Number.parseInt(rawFav.trim(), 10)
          : Number.NaN;
    const favoritos = Number.isInteger(favNum) && favNum >= 0 ? favNum : null;
    const promocionado = bandera(it.isPromoted ?? it.is_promoted);

    out.push({
      mercado: "vinted",
      id: iden.id,
      url: iden.url,
      titulo,
      precio_eur: precio,
      envio_eur: null,
      comisiones_eur: comisiones,
      envio_disponible: true,
      estado,
      ubicacion: texto(usuario?.city ?? it.city, 120),
      fecha_publicacion: fechaIso(it.created_at_ts ?? it.createdAt),
      vendedor,
      descripcion: descPartes.length ? descPartes.join(" · ") : null,
      imagen_url: imagenes[0] ?? null,
      imagenes,
      reservado,
      ...(favoritos !== null ? { favoritos } : {}),
      ...(promocionado !== null ? { promocionado } : {}),
      vendedor_valoracion: null,
      vendedor_opiniones: null,
      garantia: null,
      fuente_datos: "navegador",
    });
  }
  return out;
}

// ─── Fusión JSON + DOM ───────────────────────────────────────────────────────

const CAMPOS_RELLENABLES = [
  "precio_eur",
  "envio_eur",
  "comisiones_eur",
  "envio_disponible",
  "estado",
  "ubicacion",
  "fecha_publicacion",
  "fecha_modificacion",
  "vendedor",
  "descripcion",
  "imagen_url",
  "reservado",
  "vistas",
  "favoritos",
  "promocionado",
  "garantia",
] as const satisfies readonly (keyof Listing)[];

/**
 * Une lo capturado del JSON con lo leído en el DOM. El JSON es la fuente principal
 * (más campos y más fiables); el DOM rellena sus huecos y aporta los anuncios que solo
 * aparecieron en pantalla. Sin JSON, devuelve el DOM tal cual (respaldo automático).
 */
export function fusionarAnunciosJsonDom(json: Listing[], dom: Listing[]): Listing[] {
  if (json.length === 0) return dom;
  const domPorId = new Map<string, Listing>();
  for (const d of dom) if (!domPorId.has(d.id)) domPorId.set(d.id, d);
  const out: Listing[] = [];
  const vistos = new Set<string>();
  for (const j of json) {
    if (vistos.has(j.id)) continue;
    vistos.add(j.id);
    const d = domPorId.get(j.id);
    if (!d) {
      out.push(j);
      continue;
    }
    const combinado: Listing = { ...j };
    const destino = combinado as Record<string, unknown>;
    for (const campo of CAMPOS_RELLENABLES) {
      if (
        (combinado[campo] === null || combinado[campo] === undefined) &&
        d[campo] !== null &&
        d[campo] !== undefined
      ) {
        destino[campo] = d[campo];
      }
    }
    if (combinado.imagenes.length === 0 && d.imagenes.length > 0) combinado.imagenes = d.imagenes;
    out.push(combinado);
  }
  for (const d of dom) {
    if (vistos.has(d.id)) continue;
    vistos.add(d.id);
    out.push(d);
  }
  return out;
}

// ─── Captura pasiva en la pestaña ────────────────────────────────────────────

/** Lo mínimo de `HTTPResponse` de Puppeteer que usa la captura (permite simularla en tests). */
export interface RespuestaObservada {
  url(): string;
  status(): number;
  text(): Promise<string>;
  request(): { resourceType(): string };
}

/** Lo mínimo de `Page` que usa la captura: suscribirse y desuscribirse de `response`. */
export interface PaginaObservable {
  on(evento: "response", manejador: (res: RespuestaObservada) => void): unknown;
  off(evento: "response", manejador: (res: RespuestaObservada) => void): unknown;
}

export interface CapturaJsonPasiva {
  /** Descarta lo capturado (se llama antes de cada navegación a otra URL de búsqueda). */
  reiniciar(): void;
  /** Espera, como mucho `timeoutMs`, a que terminen de leerse las respuestas ya recibidas. */
  esperar(timeoutMs?: number): Promise<void>;
  /** Anuncios capturados desde el último `reiniciar`, en orden de llegada y sin duplicados. */
  anuncios(): Listing[];
  /** Respuestas JSON útiles leídas en toda la vida de la pestaña. */
  respuestasLeidas(): number;
  /** Anuncios distintos leídos del JSON en toda la vida de la pestaña. */
  anunciosLeidos(): number;
  /** Quita el listener y descarta lo que llegue después. Idempotente. */
  detener(): void;
}

type TipoRespuesta = "json" | "documento";

/**
 * ¿Es una respuesta que interesa? Solo lo que la propia web pide para pintar la
 * búsqueda: Wallapop → `api.wallapop.com/api/v3/search/section` (y variantes);
 * Vinted → el documento HTML del catálogo (SSR) o `/api/v2/catalog/items`.
 */
export function clasificarRespuestaBusqueda(
  mercado: Mercado,
  url: string,
  tipoRecurso: string,
): TipoRespuesta | null {
  if (!URL.canParse(url)) return null;
  const u = new URL(url);
  const host = u.hostname.toLowerCase();
  if (mercado === "wallapop") {
    return host === "api.wallapop.com" &&
      /^\/api\/v3\/(?:general\/)?search(?:\/section)?\/?$/.test(u.pathname)
      ? "json"
      : null;
  }
  if (mercado === "vinted") {
    if (!/(?:^|\.)vinted\.[a-z.]+$/.test(host)) return null;
    if (/\/api\/v2\/catalog\/items\/?$/.test(u.pathname)) return "json";
    if (tipoRecurso === "document" && /^\/catalog(?:\/|$)/.test(u.pathname)) return "documento";
  }
  return null;
}

/**
 * Empieza a escuchar pasivamente las respuestas de la pestaña. Solo Wallapop y Vinted;
 * para el resto de mercados devuelve `null` (siguen con su parser de siempre).
 */
export function iniciarCapturaJsonPasiva(
  page: PaginaObservable,
  mercado: Mercado,
): CapturaJsonPasiva | null {
  if (mercado !== "wallapop" && mercado !== "vinted") return null;
  let generacion = 0;
  let detenida = false;
  let respuestas = 0;
  const vistosTotal = new Set<string>();
  let capturados = new Map<string, Listing>();
  const pendientes = new Set<Promise<void>>();

  const manejador = (res: RespuestaObservada): void => {
    if (detenida) return;
    let tipo: TipoRespuesta | null;
    let status: number;
    try {
      tipo = clasificarRespuestaBusqueda(mercado, res.url(), res.request().resourceType());
      status = res.status();
    } catch {
      return;
    }
    if (!tipo || status < 200 || status >= 300) return;
    const gen = generacion;
    const lectura = (async () => {
      try {
        const cuerpo = await res.text();
        if (gen !== generacion || detenida) return;
        const lista =
          mercado === "wallapop"
            ? parsearRespuestaJsonWallapop(JSON.parse(cuerpo))
            : parsearRespuestaJsonVinted(tipo === "documento" ? cuerpo : JSON.parse(cuerpo));
        if (gen !== generacion || detenida || lista.length === 0) return;
        respuestas += 1;
        for (const a of lista) {
          vistosTotal.add(a.id);
          if (!capturados.has(a.id)) capturados.set(a.id, a);
        }
      } catch {
        // La pestaña navegó o se cerró antes de leer el cuerpo, o el JSON cambió de forma:
        // no pasa nada, el parser DOM cubre esta página.
      }
    })();
    pendientes.add(lectura);
    void lectura.finally(() => pendientes.delete(lectura));
  };

  page.on("response", manejador);

  return {
    reiniciar() {
      generacion += 1;
      capturados = new Map();
    },
    async esperar(timeoutMs = 2_000) {
      const limite = Date.now() + timeoutMs;
      while (pendientes.size > 0 && !detenida) {
        const restante = limite - Date.now();
        if (restante <= 0) return;
        let temporizador: NodeJS.Timeout | undefined;
        await Promise.race([
          Promise.allSettled([...pendientes]),
          new Promise<void>((r) => {
            // Sin `unref`: si fuera lo único vivo, Node saldría a mitad de la espera.
            temporizador = setTimeout(r, restante);
          }),
        ]);
        if (temporizador) clearTimeout(temporizador);
      }
    },
    anuncios() {
      return Array.from(capturados.values());
    },
    respuestasLeidas() {
      return respuestas;
    },
    anunciosLeidos() {
      return vistosTotal.size;
    },
    detener() {
      if (detenida) return;
      detenida = true;
      generacion += 1;
      try {
        page.off("response", manejador);
      } catch {
        // Pestaña ya cerrada.
      }
    },
  };
}
