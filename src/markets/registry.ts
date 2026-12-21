import {
  MERCADOS,
  SearchQuerySchema,
  type Mercado,
  type OrdenBusqueda,
  type SearchQuery,
} from "../core/index.js";

export interface FiltrosUrlSoportados {
  precio_min: boolean;
  precio_max: boolean;
  orden: boolean;
  localidad: boolean;
}

export interface DefinicionMercado {
  readonly id: Mercado;
  readonly nombre: string;
  readonly dominio: string;
  readonly dominios: readonly string[];
  readonly rutaAnuncio: RegExp;
  readonly soportaDirecto: boolean;
  readonly filtrosUrl: FiltrosUrlSoportados;
  /**
   * URL pública de resultados. `pagina` (1-based) y `tamano` solo se aplican en
   * mercados con paginación por URL (Vinted, eBay, Cash Converters, Milanuncios).
   */
  construirUrlBusqueda(query: SearchQuery, paginacion?: PaginacionUrl): string;
  /** Si la plataforma admite paginación por URL. */
  readonly paginacionUrl: boolean;
  construirConsultaWeb(query: SearchQuery): string;
}

export interface PaginacionUrl {
  pagina?: number;
  tamano?: number;
}

/**
 * Una pasada de búsqueda dentro de un mercado: la consulta (con su orden, franja
 * de precio o traducción), cuántas páginas recorrer y cuántos anuncios nuevos aportar.
 */
export interface TareaBusqueda {
  query: SearchQuery;
  paginas: number;
  limite: number;
  tamano?: number;
  etiqueta: string;
  /** En profundidad `auto`, solo se ejecuta si la pasada anterior aún aportaba anuncios relevantes. */
  condicional?: boolean;
  /**
   * Pasada de ampliación: solo se ejecuta si lo acumulado hasta ahora trae menos de
   * `UMBRAL_ESCASEZ` anuncios relevantes (consulta demasiado específica).
   */
  soloSiEscaso?: boolean;
  /**
   * Paginación conservadora (p. ej. Milanuncios en `auto`): tras la página 1, solo
   * avanza a la página siguiente si lo acumulado tiene menos de `UMBRAL_ESCASEZ` relevantes.
   */
  paginarSoloSiEscaso?: boolean;
}

/** Por debajo de este número de anuncios relevantes, se lanza la pasada de ampliación. */
export const UMBRAL_ESCASEZ = 10;

const COLORES =
  /^(?:blanc[oa]s?|negr[oa]s?|azul(?:es)?|roj[oa]s?|gris(?:es)?|rosa|verde|amarill[oa]|morad[oa]|lila|plata|platead[oa]|dorad[oa]|oro|beige|marron|naranja|granate|turquesa|white|black|blue|red|grey|gray|pink|green|silver|gold)$/;
const ESTADO = /^(?:nuev[oa]s?|usad[oa]s?|seminuev[oa]|precintad[oa]|impecable|perfecto|estado|como|segunda|mano|barat[oa]|oferta|original)$/;

/**
 * Consulta «relajada» para cuando la original es tan específica que casi no trae
 * resultados: quita color, generación («11ª generación»), capacidad («128gb») y
 * palabras de estado/venta. El filtro de relevancia sigue juzgando contra la
 * consulta ORIGINAL, así que una capacidad o generación distinta sigue saliendo `baja`.
 * Devuelve `null` si no hay nada que relajar o quedarían menos de 2 palabras.
 */
export function consultaRelajada(producto: string): string | null {
  const sinAcentos = (t: string) => t.normalize("NFD").replace(/\p{Mark}+/gu, "").toLowerCase();
  const limpio = sinAcentos(producto)
    .replace(/\b\d{1,2}\s*(?:a|ª|º|o)?\s*(?:gen\b\.?|generacion|generation)/g, " ")
    .replace(/\b(?:gen|generacion|generation)\.?\s*\d{1,2}\b/g, " ")
    .replace(/\b\d+\s?(?:gb|tb)\b/g, " ");
  const palabras = (limpio.match(/[\p{Letter}\p{Number}]+/gu) ?? []).filter(
    (w) => !COLORES.test(w) && !ESTADO.test(w) && w !== "de" && w !== "en" && w !== "con",
  );
  const original = (sinAcentos(producto).match(/[\p{Letter}\p{Number}]+/gu) ?? []).join(" ");
  const relajada = palabras.join(" ");
  if (palabras.length < 2 || relajada === original) return null;
  return relajada;
}

/**
 * Decide si una pasada se salta: las `condicional` cuando la anterior ya no rendía
 * (modo auto) y las `soloSiEscaso` cuando ya hay suficientes anuncios relevantes.
 */
export function saltarTarea(
  tarea: TareaBusqueda,
  control: ControlRendimiento | undefined,
  rindeAnterior: boolean,
  acumulados: Iterable<{ titulo: string }>,
): boolean {
  if (tarea.condicional && control?.adaptativo && !rindeAnterior) return true;
  if (tarea.soloSiEscaso) {
    if (!control) return true;
    let relevantes = 0;
    for (const a of acumulados) {
      if (control.esRelevante(a.titulo) && ++relevantes >= UMBRAL_ESCASEZ) return true;
    }
  }
  return false;
}

/**
 * Decide si merece la pena pedir la página siguiente dentro de una misma pasada:
 * - Si `paginarSoloSiEscaso` está activo, solo continúa cuando aún hay menos de
 *   `UMBRAL_ESCASEZ` anuncios relevantes acumulados (ahorra peticiones en hosts estrictos).
 * - En caso contrario, en modo `auto` continúa solo si la página anterior rindió.
 */
export function debeSeguirPaginando(
  tarea: TareaBusqueda,
  control: ControlRendimiento | undefined,
  rindeAnterior: boolean,
  acumulados: Iterable<{ titulo: string }>,
): boolean {
  if (tarea.paginarSoloSiEscaso) {
    if (!control) return false;
    let relevantes = 0;
    for (const a of acumulados) {
      if (control.esRelevante(a.titulo) && ++relevantes >= UMBRAL_ESCASEZ) return false;
    }
    return true;
  }
  if (control?.adaptativo && !rindeAnterior) return false;
  return true;
}

/**
 * Control de rendimiento de la búsqueda adaptativa: decide si merece la pena
 * pedir otra página o pasada según cuántos anuncios relevantes nuevos aportó la última.
 */
export interface ControlRendimiento {
  adaptativo: boolean;
  esRelevante: (titulo: string) => boolean;
  minimoRelevantes: number;
  proporcionMinima: number;
}

export function paginaRinde(
  control: ControlRendimiento | undefined,
  nuevos: { titulo: string }[],
): boolean {
  if (!control) return nuevos.length > 0;
  const relevantes = nuevos.filter((a) => control.esRelevante(a.titulo)).length;
  return (
    relevantes >= control.minimoRelevantes &&
    relevantes / Math.max(1, nuevos.length) >= control.proporcionMinima
  );
}

export interface AnuncioIdentificado {
  mercado: Mercado;
  id: string;
  url: string;
}

export interface FuentePreparada {
  mercado: Mercado;
  nombre: string;
  soporta_directo: boolean;
  url_busqueda: string;
  consulta_web: string;
  filtros_aplicados: {
    precio_min_eur: number | null;
    precio_max_eur: number | null;
    orden: OrdenBusqueda | null;
    localidad: string | null;
  };
}

export interface PlanBusqueda {
  producto: string;
  localidad: string | null;
  precio_min_eur: number | null;
  precio_max_eur: number | null;
  orden: OrdenBusqueda;
  excluir: string[];
  fuentes: FuentePreparada[];
}

function slugificar(texto: string): string {
  return (
    texto
      .normalize("NFD")
      .replace(/\p{Mark}+/gu, "")
      .toLowerCase()
      .match(/[\p{Letter}\p{Number}]+/gu)
      ?.join("-") ?? ""
  );
}

function formatearExclusiones(excluir?: string[]): string[] {
  if (!excluir?.length) return [];
  const vistos = new Set<string>();
  const partes: string[] = [];

  for (const raw of excluir) {
    const limpio = raw.replace(/["']/g, "").trim();
    if (!limpio) continue;
    const clave = limpio.toLowerCase();
    if (vistos.has(clave)) continue;
    vistos.add(clave);
    partes.push(/\s/.test(limpio) ? `-"${limpio}"` : `-${limpio}`);
  }
  return partes;
}

function construirConsultaBase(
  sitio: string,
  query: SearchQuery,
  terminosExtra: string[] = [],
): string {
  const partes = [
    query.producto.trim(),
    ...terminosExtra,
    query.localidad?.trim() ?? "",
    ...formatearExclusiones(query.excluir),
    `site:${sitio}`,
  ].filter(Boolean);
  return partes.join(" ");
}

function crearUrl(base: string, params: Record<string, string | undefined>): string {
  const url = new URL(base);
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== "") sp.set(k, v);
  }
  url.search = sp.toString();
  return url.href;
}

export const MERCADOS_REGISTRY: Record<Mercado, DefinicionMercado> = {
  wallapop: {
    id: "wallapop",
    nombre: "Wallapop",
    dominio: "es.wallapop.com",
    dominios: ["es.wallapop.com", "wallapop.com", "www.wallapop.com"],
    rutaAnuncio: /^\/item\/[^/]+-(\d+)\/?$/,
    soportaDirecto: false,
    filtrosUrl: {
      precio_min: true,
      precio_max: true,
      orden: true,
      localidad: false,
    },
    // Sin paginación por URL: la pasada principal pulsa «Cargar más» y sigue el scroll
    // infinito en la misma pestaña (tras rechazar el banner de cookies); las pasadas por
    // orden y franjas de precio solo corren si la principal no basta.
    paginacionUrl: false,
    construirUrlBusqueda(query) {
      const ordenMap: Record<OrdenBusqueda, string> = {
        relevancia: "most_relevance",
        recientes: "newest",
        baratos: "price_low_to_high",
      };
      return crearUrl("https://es.wallapop.com/search", {
        keywords: query.producto,
        min_sale_price:
          query.precio_min_eur !== undefined ? String(query.precio_min_eur) : undefined,
        max_sale_price:
          query.precio_max_eur !== undefined ? String(query.precio_max_eur) : undefined,
        order_by: query.orden ? ordenMap[query.orden] : undefined,
      });
    },
    construirConsultaWeb(query) {
      return construirConsultaBase("es.wallapop.com/item/", query);
    },
  },

  vinted: {
    id: "vinted",
    nombre: "Vinted",
    dominio: "www.vinted.es",
    dominios: ["www.vinted.es", "vinted.es"],
    rutaAnuncio: /^\/items\/(\d+)(?:-[^/]+)?\/?$/,
    soportaDirecto: false,
    filtrosUrl: {
      precio_min: true,
      precio_max: true,
      orden: true,
      localidad: false,
    },
    paginacionUrl: true,
    construirUrlBusqueda(query, paginacion) {
      const ordenMap: Record<OrdenBusqueda, string> = {
        relevancia: "relevance",
        recientes: "newest_first",
        baratos: "price_low_to_high",
      };
      return crearUrl("https://www.vinted.es/catalog", {
        search_text: query.producto,
        currency: "EUR",
        price_from:
          query.precio_min_eur !== undefined ? String(query.precio_min_eur) : undefined,
        price_to:
          query.precio_max_eur !== undefined ? String(query.precio_max_eur) : undefined,
        order: query.orden ? ordenMap[query.orden] : undefined,
        page:
          paginacion?.pagina && paginacion.pagina > 1
            ? String(paginacion.pagina)
            : undefined,
      });
    },
    construirConsultaWeb(query) {
      return construirConsultaBase("www.vinted.es/items/", query);
    },
  },

  milanuncios: {
    id: "milanuncios",
    nombre: "Milanuncios",
    dominio: "www.milanuncios.com",
    dominios: ["www.milanuncios.com", "milanuncios.com"],
    // Excluye páginas de resultados (/anuncios/... y /anuncios-en-.../) para no confundir búsquedas con anuncios.
    rutaAnuncio: /^\/(?!anuncios(?:-en-[^/]+)?\/)[^/]+\/[^/]+-(\d{6,})\.htm\/?$/,
    soportaDirecto: true,
    filtrosUrl: {
      precio_min: true,
      precio_max: true,
      orden: true,
      localidad: true,
    },
    // Paginación SSR `?pagina=N` (41 anuncios por página; la página anuncia `<link rel="next">`).
    paginacionUrl: true,
    construirUrlBusqueda(query, paginacion) {
      const slugProducto = slugificar(query.producto);
      const slugLocalidad = query.localidad ? slugificar(query.localidad) : "";
      const base = slugProducto
        ? slugLocalidad
          ? `https://www.milanuncios.com/anuncios-en-${encodeURIComponent(slugLocalidad)}/${encodeURIComponent(slugProducto)}.htm`
          : `https://www.milanuncios.com/anuncios/${encodeURIComponent(slugProducto)}.htm`
        : "https://www.milanuncios.com/";

      const ordenMap: Record<OrdenBusqueda, string | undefined> = {
        relevancia: undefined,
        recientes: "date",
        baratos: "baratos",
      };

      return crearUrl(base, {
        desde:
          query.precio_min_eur !== undefined ? String(query.precio_min_eur) : undefined,
        hasta:
          query.precio_max_eur !== undefined ? String(query.precio_max_eur) : undefined,
        orden: query.orden ? ordenMap[query.orden] : undefined,
        pagina:
          paginacion?.pagina && paginacion.pagina > 1
            ? String(paginacion.pagina)
            : undefined,
      });
    },
    construirConsultaWeb(query) {
      return construirConsultaBase("www.milanuncios.com", query);
    },
  },

  ebay: {
    id: "ebay",
    nombre: "eBay España",
    dominio: "www.ebay.es",
    dominios: ["www.ebay.es", "ebay.es"],
    rutaAnuncio: /^\/itm\/(?:[^/]+\/)?(\d{9,})\/?$/,
    soportaDirecto: false,
    filtrosUrl: {
      precio_min: true,
      precio_max: true,
      orden: true,
      localidad: false,
    },
    paginacionUrl: true,
    construirUrlBusqueda(query, paginacion) {
      const ordenMap: Record<OrdenBusqueda, string> = {
        relevancia: "12",
        recientes: "10",
        baratos: "15",
      };
      // eBay solo admite 60, 120 o 240 resultados por página.
      const ipg = paginacion?.tamano
        ? [60, 120, 240].find((n) => n >= (paginacion.tamano as number)) ?? 240
        : undefined;
      return crearUrl("https://www.ebay.es/sch/i.html", {
        _nkw: query.producto,
        LH_ItemCondition: "3000",
        _udlo:
          query.precio_min_eur !== undefined ? String(query.precio_min_eur) : undefined,
        _udhi:
          query.precio_max_eur !== undefined ? String(query.precio_max_eur) : undefined,
        _sop: query.orden ? ordenMap[query.orden] : undefined,
        _ipg: ipg && ipg !== 60 ? String(ipg) : undefined,
        _pgn:
          paginacion?.pagina && paginacion.pagina > 1
            ? String(paginacion.pagina)
            : undefined,
      });
    },
    construirConsultaWeb(query) {
      return construirConsultaBase("www.ebay.es/itm/", query, ['"usado"']);
    },
  },

  cashconverters: {
    id: "cashconverters",
    nombre: "Cash Converters",
    dominio: "www.cashconverters.es",
    dominios: ["www.cashconverters.es", "cashconverters.es"],
    rutaAnuncio: /^\/es\/es\/segunda-mano\/([A-Za-z0-9_-]{4,})\.html\/?$/,
    soportaDirecto: true,
    filtrosUrl: {
      precio_min: true,
      precio_max: true,
      orden: true,
      localidad: false,
    },
    paginacionUrl: true,
    construirUrlBusqueda(query, paginacion) {
      const ordenMap: Record<OrdenBusqueda, string | undefined> = {
        relevancia: undefined,
        recientes: "Novedad Tienda Desde",
        baratos: "price-low-to-high",
      };
      const tamano = paginacion?.tamano ? Math.min(60, Math.max(12, paginacion.tamano)) : undefined;
      const pagina = paginacion?.pagina ?? 1;
      return crearUrl("https://www.cashconverters.es/es/es/search/", {
        q: query.producto,
        pmin:
          query.precio_min_eur !== undefined ? String(query.precio_min_eur) : undefined,
        pmax:
          query.precio_max_eur !== undefined ? String(query.precio_max_eur) : undefined,
        srule: query.orden ? ordenMap[query.orden] : undefined,
        start: tamano && pagina > 1 ? String((pagina - 1) * tamano) : undefined,
        sz: tamano ? String(tamano) : undefined,
      });
    },
    construirConsultaWeb(query) {
      return construirConsultaBase("www.cashconverters.es/es/es/segunda-mano/", query);
    },
  },
};

export function obtenerMercado(mercado: Mercado): DefinicionMercado {
  return MERCADOS_REGISTRY[mercado];
}

/**
 * Identifica si una URL HTTPS pertenece a un anuncio válido de alguno de los
 * 5 mercados españoles soportados y devuelve su representación canónica.
 * Rechaza HTTP, puertos personalizados y credenciales embebidas.
 */
export function identificarAnuncio(valor: unknown): AnuncioIdentificado | null {
  if (typeof valor !== "string" || !URL.canParse(valor.trim())) return null;
  const url = new URL(valor.trim());
  if (url.protocol !== "https:" || url.username || url.password || url.port) {
    return null;
  }

  const host = url.hostname.toLowerCase();

  for (const mercado of MERCADOS) {
    const def = MERCADOS_REGISTRY[mercado];
    if (!def.dominios.includes(host)) continue;

    if (mercado === "cashconverters") {
      const matchDirecto = url.pathname.match(def.rutaAnuncio);
      if (matchDirecto?.[1]) {
        const id = matchDirecto[1];
        return {
          mercado,
          id,
          url: `https://${def.dominio}/es/es/segunda-mano/${id}.html`,
        };
      }
      // Cash Converters a veces enlaza productos desde páginas agrupadas con ?firstProduct=<ID>
      if (url.pathname.startsWith("/es/es/comprar/")) {
        const fp = url.searchParams.get("firstProduct")?.trim();
        if (fp && /^[A-Za-z0-9_-]{4,80}$/.test(fp)) {
          return {
            mercado,
            id: fp,
            url: `https://${def.dominio}/es/es/segunda-mano/${fp}.html`,
          };
        }
      }
      return null;
    }

    const coincidencia = url.pathname.match(def.rutaAnuncio);
    if (!coincidencia?.[1]) return null;

    const id = coincidencia[1];
    const rutaNormalizada =
      mercado === "ebay"
        ? `/itm/${id}`
        : url.pathname.replace(/\/$/, "");

    return {
      mercado,
      id,
      url: `https://${def.dominio}${rutaNormalizada}`,
    };
  }

  return null;
}

/**
 * Construye el plan de búsqueda estructurado (URLs con filtros y consultas web
 * optimizadas) para los mercados seleccionados.
 */
export function prepararBusqueda(entrada: SearchQuery): PlanBusqueda {
  const query = SearchQuerySchema.parse(entrada);
  const orden: OrdenBusqueda = query.orden ?? "relevancia";
  const seleccionados = Array.from(new Set(query.mercados ?? MERCADOS));

  const queryNormalizada: SearchQuery = {
    ...query,
    orden,
  };

  return {
    producto: query.producto,
    localidad: query.localidad ?? null,
    precio_min_eur: query.precio_min_eur ?? null,
    precio_max_eur: query.precio_max_eur ?? null,
    orden,
    excluir: query.excluir ?? [],
    fuentes: seleccionados.map((mercado) => {
      const def = MERCADOS_REGISTRY[mercado];
      return {
        mercado,
        nombre: def.nombre,
        soporta_directo: def.soportaDirecto,
        url_busqueda: def.construirUrlBusqueda(queryNormalizada),
        consulta_web: def.construirConsultaWeb(queryNormalizada),
        filtros_aplicados: {
          precio_min_eur: def.filtrosUrl.precio_min ? query.precio_min_eur ?? null : null,
          precio_max_eur: def.filtrosUrl.precio_max ? query.precio_max_eur ?? null : null,
          orden: def.filtrosUrl.orden ? orden : null,
          localidad: def.filtrosUrl.localidad ? query.localidad ?? null : null,
        },
      };
    }),
  };
}
