import {
  MERCADOS,
  detectarRuido,
  evaluarRelevancia,
  normalizarTexto,
  SearchQuerySchema,
  type FuenteDatos,
  type Listing,
  type Mercado,
  type SearchQuery,
  type SearchQueryParsed,
  type Profundidad,
  type ConsultaRelevancia,
} from "../core/index.js";
import {
  debeSeguirPaginando,
  identificarAnuncio,
  MERCADOS_REGISTRY,
  obtenerMercado,
  paginaRinde,
  prepararBusqueda,
  consultaRelajada,
  saltarTarea,
  UMBRAL_ESCASEZ,
  type AnuncioIdentificado,
  type DefinicionMercado,
  type FiltrosUrlSoportados,
  type FuentePreparada,
  type ControlRendimiento,
  type PlanBusqueda,
  type TareaBusqueda,
} from "./registry.js";
import {
  buscarAnuncioEnCacheBusqueda,
  CACHE_BUSQUEDA_TTL_MS,
  guardarCacheBusqueda,
  leerCacheBusqueda,
  leerCacheInspeccion,
  type EntradaCacheBusqueda,
  type ResultadoCacheBusqueda,
} from "./ritmo.js";
import {
  buscarDirectoCashConverters,
  buscarDirectoMilanuncios,
  decodificarEntidadesHtml,
  esPaginaVerificacion,
  fetchHtmlPublico,
  normalizarUrlImagenHttps,
  parsearDetalleCashConverters,
  parsearDetalleMilanuncios,
  parsearHtmlCashConverters,
  parsearHtmlMilanuncios,
  type ResultadoFuenteDirecta,
} from "./parsers.js";
import {
  buscarEnSearxng,
  buscarEnSearxngFuente,
  extraerPrecioConservador,
  obtenerUrlSearxng,
  type ResultadoProveedorFuente,
} from "./providers.js";
import {
  abrirPaginaNavegador,
  buscarEnNavegadorMercado,
  cerrarNavegadorPersistente,
  conNavegadorSistema,
  detectarBloqueoNavegador,
  detectarNavegadorSistema,
  estadoNavegadorPersistente,
  extraerDetalleWallapopDeNextData,
  extraerEstadoVinted,
  type EstadoNavegadorPersistente,
  inspeccionarEnNavegador,
  resolverModoNavegador,
  type InfoNavegadorSistema,
  type ModoNavegadorEfectivo,
  type OpcionesPaginaNavegador,
  type ResultadoBloqueoNavegador,
  type ResultadoBusquedaNavegador,
  type ResultadoDetalleWallapop,
  type ResultadoInspeccionNavegador,
  type ResultadoPaginaNavegador,
} from "../browser/system-browser.js";
import {
  construirEstimacionInspeccion,
  descargarImagenesSeguras,
  completarFicha,
  inspeccionarAnuncio,
  inspeccionarLote,
  MAX_BYTES_POR_IMAGEN,
  MAX_BYTES_TOTAL_IMAGENES,
  type DependenciasInspeccionLote,
  type ImagenAdjunta,
  type ImagenOmitida,
  type MimeImagenPermitido,
  type ResultadoDescargaImagenes,
  type ResultadoInspeccionAnuncio,
  type ResultadoInspeccionLote,
  type ResultadoInspeccionLoteItem,
} from "./inspect.js";

export {
  MERCADOS_REGISTRY,
  obtenerMercado,
  identificarAnuncio,
  prepararBusqueda,
  paginaRinde,
  consultaRelajada,
  saltarTarea,
  debeSeguirPaginando,
  UMBRAL_ESCASEZ,
  CACHE_BUSQUEDA_TTL_MS,
  leerCacheBusqueda,
  leerCacheInspeccion,
  guardarCacheBusqueda,
  buscarAnuncioEnCacheBusqueda,
  type EntradaCacheBusqueda,
  type ResultadoCacheBusqueda,
  type ControlRendimiento,
  type TareaBusqueda,
  type DefinicionMercado,
  type FiltrosUrlSoportados,
  type AnuncioIdentificado,
  type FuentePreparada,
  type PlanBusqueda,
  decodificarEntidadesHtml,
  esPaginaVerificacion,
  fetchHtmlPublico,
  normalizarUrlImagenHttps,
  parsearHtmlCashConverters,
  parsearDetalleCashConverters,
  parsearHtmlMilanuncios,
  parsearDetalleMilanuncios,
  buscarDirectoCashConverters,
  buscarDirectoMilanuncios,
  type ResultadoFuenteDirecta,
  obtenerUrlSearxng,
  extraerPrecioConservador,
  buscarEnSearxngFuente,
  buscarEnSearxng,
  type ResultadoProveedorFuente,
  detectarNavegadorSistema,
  detectarBloqueoNavegador,
  resolverModoNavegador,
  conNavegadorSistema,
  cerrarNavegadorPersistente,
  estadoNavegadorPersistente,
  type EstadoNavegadorPersistente,
  abrirPaginaNavegador,
  buscarEnNavegadorMercado,
  extraerDetalleWallapopDeNextData,
  extraerEstadoVinted,
  inspeccionarEnNavegador,
  type InfoNavegadorSistema,
  type ModoNavegadorEfectivo,
  type ResultadoBloqueoNavegador,
  type OpcionesPaginaNavegador,
  type ResultadoPaginaNavegador,
  type ResultadoBusquedaNavegador,
  type ResultadoDetalleWallapop,
  type ResultadoInspeccionNavegador,
  MAX_BYTES_POR_IMAGEN,
  MAX_BYTES_TOTAL_IMAGENES,
  construirEstimacionInspeccion,
  descargarImagenesSeguras,
  completarFicha,
  inspeccionarAnuncio,
  inspeccionarLote,
  type DependenciasInspeccionLote,
  type ResultadoInspeccionLote,
  type ResultadoInspeccionLoteItem,
  type MimeImagenPermitido,
  type ImagenAdjunta,
  type ImagenOmitida,
  type ResultadoDescargaImagenes,
  type ResultadoInspeccionAnuncio,
};

export interface EstadoFuenteDirectaSalud {
  mercado: "cashconverters" | "milanuncios";
  nombre: string;
  ok: boolean;
  http_status: number | null;
  anuncios_detectados: number;
  latencia_ms: number;
  error: string | null;
}

export interface EstadoSaludFuentes {
  directas: EstadoFuenteDirectaSalud[];
  navegador_sistema: InfoNavegadorSistema;
  modo_navegador_usado?: ModoNavegadorEfectivo | null;
  proveedores_opcionales: {
    searxng: { configurado: boolean; url: string | null };
  };
  mercados: Array<{
    mercado: Mercado;
    nombre: string;
    modo: "directo" | "navegador_local";
  }>;
}

export interface ResultadoFuenteBusqueda {
  mercado: Mercado;
  nombre: string;
  estado: "ok" | "bloqueado" | "error" | "requiere_busqueda_web";
  fuente_datos: FuenteDatos | null;
  anuncios_count: number;
  url_busqueda: string;
  consulta_web: string;
  error: string | null;
  latencia_ms: number | null;
  /** Cargas reales de página (paginación y pasadas extra). */
  peticiones: number | null;
  /** Pasadas ejecutadas en este mercado (principal, baratos, franjas, traducciones). */
  pasadas: string[];
  /** Pasadas omitidas en `auto` porque la anterior ya no aportaba anuncios relevantes. */
  pasadas_omitidas: string[];
  /** `true` si los anuncios se sirvieron desde la caché local de búsquedas (0 peticiones). */
  desde_cache?: boolean;
}

export interface ResultadoBusquedaFuentes {
  producto: string;
  consulta: SearchQuery;
  plan: PlanBusqueda;
  proveedores_activos: FuenteDatos[];
  navegador_usado: string | null;
  modo_navegador_usado: ModoNavegadorEfectivo | null;
  anuncios: Listing[];
  fuentes: ResultadoFuenteBusqueda[];
  mercados_sin_acceso_directo: Mercado[];
  profundidad: Profundidad;
  /** Consulta original + alternativas, o los criterios del agente (filtro de relevancia). */
  consultas: ConsultaRelevancia[];
  duracion_ms: number;
  aviso: string;
}

/**
 * Profundidad de búsqueda. Ambas recorren las mismas páginas y pasadas como máximo;
 * `auto` se detiene en cuanto una página o pasada deja de aportar anuncios relevantes
 * nuevos (en serie dentro de cada mercado y con pausas, en paralelo entre mercados).
 */
export const CONFIG_PROFUNDIDAD: Record<
  Profundidad,
  { paginas: number; limite: number; adaptativo: boolean }
> = {
  auto: { paginas: 4, limite: 150, adaptativo: true },
  maxima: { paginas: 4, limite: 200, adaptativo: false },
};

/** Umbral de rendimiento para seguir buscando en modo `auto`. */
export const UMBRAL_RENDIMIENTO = { minimoRelevantes: 5, proporcionMinima: 0.3 };

/**
 * Milanuncios pagina con `?pagina=N` (41 anuncios).
 * - En `auto`: pide 1 página y solo pasa a la 2.ª si hay < `UMBRAL_ESCASEZ` relevantes
 *   (evita multiplicar peticiones contra Imperva cuando la página 1 ya basta).
 * - En `maxima`: hasta 3 páginas (~123 anuncios); más allá el riesgo de CAPTCHA no compensa.
 */
export const PAGINAS_AUTO_MILANUNCIOS = 2;
export const PAGINAS_MAX_MILANUNCIOS = 3;

// eBay limita por IP con pocas peticiones: las consultas alternativas solo se lanzan
// allí si el agente lo pide expresamente con `mercados_alternativas`.
const MERCADOS_ALTERNATIVAS_DEFECTO: Mercado[] = ["vinted"];

function redondearFranja(valor: number): number {
  return valor >= 100 ? Math.round(valor / 10) * 10 : Math.round(valor);
}

/**
 * Planifica las pasadas de un mercado:
 * - principal, con paginación por URL si la plataforma la admite (en `auto` solo
 *   pasa a la siguiente página si la anterior aportó anuncios relevantes),
 * - pasada ordenada por precio ascendente (para no perderse los más baratos),
 * - Wallapop (sin paginación por URL): pasadas por orden y franjas de precio,
 * - consultas alternativas (traducciones del agente), por defecto solo en Vinted.
 * Las pasadas extra son `condicional`: en `auto` se saltan si la anterior ya no rendía.
 * Milanuncios: pasada principal paginada (`?pagina=N`, máx. 3 páginas).
 * eBay: una sola página de 240 (limita por IP las búsquedas seguidas).
 */
export function construirTareas(
  query: SearchQueryParsed,
  mercado: Mercado,
  limite: number,
): TareaBusqueda[] {
  const config = CONFIG_PROFUNDIDAD[query.profundidad];
  const def = MERCADOS_REGISTRY[mercado];
  const ordenBase = query.orden ?? "relevancia";
  const mitad = Math.max(10, Math.ceil(limite / 2));

  const tamano =
    mercado === "ebay"
      ? 240
      : mercado === "cashconverters"
        ? 60
        : undefined;
  const paginas =
    mercado === "ebay"
      ? 1
      : mercado === "milanuncios"
        ? config.adaptativo
          ? PAGINAS_AUTO_MILANUNCIOS
          : Math.min(config.paginas, PAGINAS_MAX_MILANUNCIOS)
        : config.paginas;

  // eBay entrega 240 tarjetas en la única página que se pide: recortarlas al límite
  // por defecto (150) tiraba anuncios ya descargados. Solo si el agente no fijó un límite.
  const limitePrincipal =
    mercado === "ebay" && query.limite_por_mercado === undefined ? Math.max(limite, 240) : limite;

  const tareas: TareaBusqueda[] = [
    {
      query,
      paginas,
      limite: limitePrincipal,
      tamano,
      etiqueta: "principal",
      ...(mercado === "milanuncios" && config.adaptativo
        ? { paginarSoloSiEscaso: true }
        : {}),
    },
  ];
  // Milanuncios: solo la pasada principal (en `auto`, página 2 solo si hay < 10 relevantes).
  // Sin pasada ampliada ni pasadas por orden: cada petición extra acerca el CAPTCHA de Imperva.
  if (mercado === "milanuncios") return tareas;

  // Consulta demasiado específica («switch oled blanca», «kindle 11ª generación»):
  // si la principal trae < UMBRAL_ESCASEZ relevantes, una pasada con la consulta relajada.
  const relajada = consultaRelajada(query.producto);
  if (relajada) {
    tareas.push({
      query: { ...query, producto: relajada },
      paginas: 1,
      limite: mitad,
      tamano,
      etiqueta: `ampliada:${relajada}`,
      soloSiEscaso: true,
    });
  }

  const conOrden = (orden: "baratos" | "recientes"): TareaBusqueda => ({
    query: { ...query, orden },
    paginas: 1,
    limite: mitad,
    tamano,
    etiqueta: `orden:${orden}`,
    condicional: true,
  });

  if (!def.paginacionUrl) {
    // Wallapop: ~40 anuncios por carga; amplía con otros órdenes y franjas de precio.
    if (ordenBase !== "baratos") tareas.push(conOrden("baratos"));
    if (ordenBase !== "recientes") tareas.push(conOrden("recientes"));
    if (query.precio_min_eur !== undefined && query.precio_max_eur !== undefined) {
      const min = query.precio_min_eur;
      const max = query.precio_max_eur;
      const paso = (max - min) / 3;
      if (paso >= 5) {
        for (let i = 0; i < 3; i++) {
          const desde = redondearFranja(min + paso * i);
          const hasta = i === 2 ? max : redondearFranja(min + paso * (i + 1));
          tareas.push({
            query: { ...query, precio_min_eur: desde, precio_max_eur: hasta },
            paginas: 1,
            limite: mitad,
            etiqueta: `franja:${desde}-${hasta}`,
            condicional: true,
          });
        }
      }
    }
  } else if (ordenBase !== "baratos" && mercado !== "ebay") {
    tareas.push(conOrden("baratos"));
  }

  const mercadosAlt = query.mercados_alternativas ?? MERCADOS_ALTERNATIVAS_DEFECTO;
  if (mercadosAlt.includes(mercado)) {
    for (const alt of query.consultas_alternativas ?? []) {
      if (alt.trim().toLowerCase() === query.producto.trim().toLowerCase()) continue;
      // Otra consulta (otro idioma): su valor no depende de lo que rindió la original.
      tareas.push({
        query: { ...query, producto: alt },
        paginas: mercado === "ebay" ? 1 : 2,
        limite: mitad,
        tamano,
        etiqueta: `consulta:${alt}`,
      });
    }
  }
  return tareas;
}

function dentroDelRango(anuncio: Listing, query: SearchQueryParsed): boolean {
  if (anuncio.precio_eur === null) return true;
  if (query.precio_min_eur !== undefined && anuncio.precio_eur < query.precio_min_eur) {
    return false;
  }
  if (query.precio_max_eur !== undefined && anuncio.precio_eur > query.precio_max_eur) {
    return false;
  }
  return true;
}

function coincideExclusion(anuncio: Listing, exclusionesNorm: string[]): boolean {
  if (exclusionesNorm.length === 0) return false;
  // Las exclusiones de búsqueda filtran sobre el título para no descartar
  // productos completos cuya descripción dice «incluye funda y cargador original».
  const titulo = normalizarTexto(anuncio.titulo);
  return exclusionesNorm.some((term) => titulo.includes(term));
}

/**
 * Comprueba la salud de las fuentes directas públicas (Cash Converters y
 * Milanuncios), la disponibilidad del navegador local (Chrome/Edge/Chromium),
 * el modo efectivo de navegador por defecto y la configuración opcional de `SEARXNG_URL`.
 */
export async function probarSaludFuentes(): Promise<EstadoSaludFuentes> {
  const consultaPrueba: SearchQuery = {
    producto: "kindle",
    limite_por_mercado: 3,
    usar_navegador: false,
  };

  const [cc, ma] = await Promise.all([
    buscarDirectoCashConverters(consultaPrueba),
    buscarDirectoMilanuncios(consultaPrueba),
  ]);

  const searxngUrl = obtenerUrlSearxng();
  const navegadorSistema = detectarNavegadorSistema();
  const modoNavegadorDefecto = navegadorSistema.disponible
    ? resolverModoNavegador("auto", ["wallapop", "vinted", "ebay"])
    : null;

  return {
    directas: [
      {
        mercado: "cashconverters",
        nombre: MERCADOS_REGISTRY.cashconverters.nombre,
        ok: cc.estado === "ok" && cc.anuncios.length > 0,
        http_status: cc.http_status,
        anuncios_detectados: cc.anuncios.length,
        latencia_ms: cc.latencia_ms,
        error:
          cc.error ??
          (cc.anuncios.length === 0
            ? "La página respondió 200 OK pero no se detectaron anuncios."
            : null),
      },
      {
        mercado: "milanuncios",
        nombre: MERCADOS_REGISTRY.milanuncios.nombre,
        ok: ma.estado === "ok" && ma.anuncios.length > 0,
        http_status: ma.http_status,
        anuncios_detectados: ma.anuncios.length,
        latencia_ms: ma.latencia_ms,
        error:
          ma.error ??
          (ma.anuncios.length === 0
            ? "La página respondió 200 OK pero no se detectaron anuncios."
            : null),
      },
    ],
    navegador_sistema: navegadorSistema,
    modo_navegador_usado: modoNavegadorDefecto,
    proveedores_opcionales: {
      searxng: {
        configurado: searxngUrl !== null,
        url: searxngUrl,
      },
    },
    mercados: MERCADOS.map((m) => ({
      mercado: m,
      nombre: MERCADOS_REGISTRY[m].nombre,
      modo: MERCADOS_REGISTRY[m].soportaDirecto ? "directo" : "navegador_local",
    })),
  };
}

/**
 * Orquestador principal de búsqueda (5 de 5 mercados en vivo, 100% gratuito, sin API keys):
 * 1. Adaptadores HTML públicos directos en paralelo para Milanuncios y Cash Converters.
 * 2. Navegador local del sistema (Chrome/Edge vía `puppeteer-core`) en una única
 *    instancia compartida para Vinted, Wallapop y eBay (auto-minimizado para
 *    Wallapop/eBay, headless silencioso para Vinted-only).
 * 3. Respaldo opcional 100% gratuito vía `SEARXNG_URL` para mercados bloqueados o
 *    cuando el navegador esté desactivado/no disponible.
 * 4. Deduplicación por `mercado:id` y `plan` completo garantizado como respaldo.
 */
export async function buscarEnFuentes(
  entrada: SearchQuery,
): Promise<ResultadoBusquedaFuentes> {
  const inicioBusqueda = Date.now();
  const query = SearchQuerySchema.parse(entrada);
  const plan = prepararBusqueda(query);
  const config = CONFIG_PROFUNDIDAD[query.profundidad];
  const limite = query.limite_por_mercado ?? config.limite;
  const consultasRelevancia: ConsultaRelevancia[] = query.criterios_relevancia
    ? [query.criterios_relevancia]
    : [query.producto, ...(query.consultas_alternativas ?? [])];
  // Para decidir si se piden más páginas (no para la mediana) basta con que acepte el
  // anuncio cualquiera de los dos: los criterios del agente, escritos antes de ver
  // ningún título, o el análisis automático del texto. Así unos criterios pobres no
  // cortan la búsqueda antes de tiempo (en una prueba real, una lista de modelos mal
  // escrita aceptaba 0 de 294 anuncios y la paginación paró en la primera página).
  const consultasPaginacion: ConsultaRelevancia[] = query.criterios_relevancia
    ? [query.criterios_relevancia, query.producto, ...(query.consultas_alternativas ?? [])]
    : consultasRelevancia;
  const control: ControlRendimiento = {
    adaptativo: config.adaptativo,
    esRelevante: (titulo) =>
      evaluarRelevancia(titulo, consultasPaginacion).nivel !== "baja" &&
      !detectarRuido(titulo, query.producto, query.excluir).es_ruido,
    ...UMBRAL_RENDIMIENTO,
  };
  const tareasPorMercado = new Map<Mercado, TareaBusqueda[]>(
    plan.fuentes.map((f) => [f.mercado, construirTareas(query, f.mercado, limite)]),
  );

  const searxngUrl = obtenerUrlSearxng();
  const infoNavegador = query.usar_navegador
    ? detectarNavegadorSistema()
    : { disponible: false, ejecutable: null, navegador: null };

  const mercadosAlt = query.mercados_alternativas ?? MERCADOS_ALTERNATIVAS_DEFECTO;
  const limiteParaMercado = (mercado: Mercado): number =>
    mercado === "ebay" && query.limite_por_mercado === undefined
      ? Math.max(limite, 240)
      : limite;
  const altsParaMercado = (mercado: Mercado): string[] | undefined =>
    mercadosAlt.includes(mercado) ? query.consultas_alternativas : undefined;

  const resultadosPorMercado = new Map<
    Mercado,
    {
      estado: "ok" | "bloqueado" | "error" | "requiere_busqueda_web";
      fuente_datos: FuenteDatos | null;
      anuncios: Listing[];
      error: string | null;
      latencia_ms: number | null;
      peticiones?: number;
      pasadas_ejecutadas?: string[];
      desde_cache?: boolean;
    }
  >();

  // 0. Caché local de búsquedas (todos los mercados): si una búsqueda reciente
  //    cubre la consulta o su refinado (precio, orden, excluir), evitamos golpear
  //    la plataforma y ni siquiera lanzamos el navegador si todos aciertan caché.
  const fuentesDirectas: FuentePreparada[] = [];
  const fuentesNoDirectas: FuentePreparada[] = [];

  for (const f of plan.fuentes) {
    const def = MERCADOS_REGISTRY[f.mercado];
    const puedeUsarCache = f.soporta_directo || infoNavegador.disponible;
    const hit = puedeUsarCache
      ? leerCacheBusqueda(f.mercado, query, limiteParaMercado(f.mercado), {
          soportaLocalidad: def.filtrosUrl.localidad,
          consultasAlternativas: altsParaMercado(f.mercado),
        })
      : null;

    if (hit) {
      resultadosPorMercado.set(f.mercado, {
        estado: "ok",
        fuente_datos: hit.entrada.fuente_datos,
        anuncios: hit.anuncios,
        error: null,
        latencia_ms: 0,
        peticiones: 0,
        pasadas_ejecutadas: hit.entrada.pasadas_ejecutadas,
        desde_cache: true,
      });
      continue;
    }

    if (f.soporta_directo) {
      fuentesDirectas.push(f);
    } else {
      fuentesNoDirectas.push(f);
    }
  }

  let navegadorUsado: string | null = null;
  let modoNavegadorUsado: ModoNavegadorEfectivo | null = null;

  // 1 y 2 en paralelo: HTTP directo (Milanuncios/Cash Converters) + Navegador local (Vinted/Wallapop/eBay)
  const tareaDirecta = Promise.all(
    fuentesDirectas.map(async (f) => {
      const tareas = tareasPorMercado.get(f.mercado);
      const res =
        f.mercado === "cashconverters"
          ? await buscarDirectoCashConverters(query, tareas, control)
          : await buscarDirectoMilanuncios(query, tareas, control);
      return { fuente: f, res };
    }),
  );

  const tareaNavegador = (async () => {
    if (fuentesNoDirectas.length === 0 || !infoNavegador.disponible) {
      return [] as Array<{
        fuente: FuentePreparada;
        res: ResultadoBusquedaNavegador;
      }>;
    }
    navegadorUsado = infoNavegador.navegador;
    const modoObjetivo = resolverModoNavegador(
      query.modo_navegador,
      fuentesNoDirectas.map((f) => f.mercado),
    );
    try {
      return await conNavegadorSistema(async (browser, modoReal) => {
        modoNavegadorUsado = modoReal;
        return Promise.all(
          fuentesNoDirectas.map(async (f) => ({
            fuente: f,
            res: await buscarEnNavegadorMercado(
              f.mercado,
              query,
              browser,
              modoReal,
              tareasPorMercado.get(f.mercado),
              control,
            ),
          })),
        );
      }, modoObjetivo);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : "No se pudo ejecutar el navegador local del sistema.";
      return fuentesNoDirectas.map((f) => ({
        fuente: f,
        res: {
          mercado: f.mercado,
          fuente_datos: "navegador" as const,
          estado: "error" as const,
          url_consultada: f.url_busqueda,
          anuncios: [],
          error: msg,
          http_status: null,
          latencia_ms: 0,
        },
      }));
    }
  })();

  const [resultadosDirectos, resultadosNavegador] = await Promise.all([
    tareaDirecta,
    tareaNavegador,
  ]);

  const fuentesParaSearxng: FuentePreparada[] = [];

  for (const { fuente, res } of resultadosDirectos) {
    if (res.estado === "ok") {
      resultadosPorMercado.set(fuente.mercado, {
        estado: "ok",
        fuente_datos: "directo",
        anuncios: res.anuncios,
        error: res.error,
        latencia_ms: res.latencia_ms,
        peticiones: res.peticiones,
        pasadas_ejecutadas: res.pasadas_ejecutadas,
        desde_cache: res.desde_cache,
      });
      if (!res.error && res.anuncios.length > 0) {
        guardarCacheBusqueda(fuente.mercado, query, {
          fuente_datos: "directo",
          soportaLocalidad: MERCADOS_REGISTRY[fuente.mercado].filtrosUrl.localidad,
          consultasAlternativas: altsParaMercado(fuente.mercado),
          limite: limiteParaMercado(fuente.mercado),
          pasadas_ejecutadas:
            res.pasadas_ejecutadas ??
            (tareasPorMercado.get(fuente.mercado) ?? []).map((t) => t.etiqueta),
          anuncios: res.anuncios,
        });
      }
    } else {
      const esBloqueo =
        res.bloqueado === true ||
        res.http_status === 403 ||
        res.http_status === 429 ||
        Boolean(res.error?.toLowerCase().includes("verificación manual"));
      resultadosPorMercado.set(fuente.mercado, {
        estado: esBloqueo ? "bloqueado" : "error",
        fuente_datos: "directo",
        anuncios: [],
        error: res.error,
        latencia_ms: res.latencia_ms,
        peticiones: res.peticiones,
      });
      if (searxngUrl) fuentesParaSearxng.push(fuente);
    }
  }

  for (const { fuente, res } of resultadosNavegador) {
    const pasadasNav =
      "pasadas_ejecutadas" in res ? res.pasadas_ejecutadas : undefined;
    resultadosPorMercado.set(fuente.mercado, {
      estado: res.estado,
      fuente_datos: "navegador",
      anuncios: res.anuncios,
      error: res.error,
      latencia_ms: res.latencia_ms,
      peticiones: "peticiones" in res ? res.peticiones : undefined,
      pasadas_ejecutadas: pasadasNav,
    });
    if (res.estado === "ok" && !res.error && res.anuncios.length > 0) {
      guardarCacheBusqueda(fuente.mercado, query, {
        fuente_datos: "navegador",
        soportaLocalidad: MERCADOS_REGISTRY[fuente.mercado].filtrosUrl.localidad,
        consultasAlternativas: altsParaMercado(fuente.mercado),
        limite: limiteParaMercado(fuente.mercado),
        pasadas_ejecutadas:
          pasadasNav ??
          (tareasPorMercado.get(fuente.mercado) ?? []).map((t) => t.etiqueta),
        anuncios: res.anuncios,
      });
    }
    if (res.estado !== "ok" && searxngUrl) {
      fuentesParaSearxng.push(fuente);
    }
  }

  if (fuentesNoDirectas.length > 0 && !infoNavegador.disponible) {
    for (const f of fuentesNoDirectas) {
      if (searxngUrl) {
        fuentesParaSearxng.push(f);
      } else {
        resultadosPorMercado.set(f.mercado, {
          estado: "requiere_busqueda_web",
          fuente_datos: null,
          anuncios: [],
          error: query.usar_navegador
            ? "No se detectó Chrome/Edge instalado; usa las consultas site: o configura SEARXNG_URL."
            : "Navegador local desactivado (--sin-navegador); usa las consultas site: o configura SEARXNG_URL.",
          latencia_ms: null,
        });
      }
    }
  }

  // 3. Respaldo opcional vía SearXNG (100% gratuito)
  if (searxngUrl && fuentesParaSearxng.length > 0) {
    const resultadosSearx = await buscarEnSearxng(
      fuentesParaSearxng,
      limite,
      searxngUrl,
    );
    for (const r of resultadosSearx) {
      const previo = resultadosPorMercado.get(r.mercado);
      if (r.estado === "ok" && r.anuncios.length > 0) {
        resultadosPorMercado.set(r.mercado, {
          estado: "ok",
          fuente_datos: "searxng",
          anuncios: r.anuncios,
          error: null,
          latencia_ms: r.latencia_ms,
        });
      } else if (!previo) {
        resultadosPorMercado.set(r.mercado, {
          estado: r.estado,
          fuente_datos: "searxng",
          anuncios: r.anuncios,
          error: r.error,
          latencia_ms: r.latencia_ms,
        });
      }
    }
  }

  // 4. Combinar, filtrar exclusiones del usuario y deduplicar por mercado:id
  const exclusionesNorm = (query.excluir ?? [])
    .map((e) => normalizarTexto(e))
    .filter(Boolean);

  const dedup = new Map<string, Listing>();
  const proveedoresSet = new Set<FuenteDatos>();
  const fuentesSalida: ResultadoFuenteBusqueda[] = [];
  const sinAccesoDirecto: Mercado[] = [];

  for (const f of plan.fuentes) {
    const r = resultadosPorMercado.get(f.mercado) ?? {
      estado: "requiere_busqueda_web" as const,
      fuente_datos: null,
      anuncios: [],
      error: null,
      latencia_ms: null,
    };

    const filtrados = r.anuncios.filter(
      (a) => !coincideExclusion(a, exclusionesNorm) && dentroDelRango(a, query),
    );

    if (r.estado === "ok" && r.fuente_datos) {
      proveedoresSet.add(r.fuente_datos);
    }
    if (r.estado !== "ok") {
      sinAccesoDirecto.push(f.mercado);
    }

    for (const anuncio of filtrados) {
      const clave = `${anuncio.mercado}:${anuncio.id}`;
      if (!dedup.has(clave)) {
        dedup.set(clave, anuncio);
      }
    }

    fuentesSalida.push({
      mercado: f.mercado,
      nombre: f.nombre,
      estado: r.estado,
      fuente_datos: r.fuente_datos,
      anuncios_count: filtrados.length,
      url_busqueda: f.url_busqueda,
      consulta_web: f.consulta_web,
      error: r.error,
      latencia_ms: r.latencia_ms,
      peticiones: r.peticiones ?? null,
      pasadas:
        r.pasadas_ejecutadas ?? (tareasPorMercado.get(f.mercado) ?? []).map((t) => t.etiqueta),
      pasadas_omitidas: r.pasadas_ejecutadas
        ? (tareasPorMercado.get(f.mercado) ?? [])
            .map((t) => t.etiqueta)
            .filter((e) => !r.pasadas_ejecutadas?.includes(e))
        : [],
      ...(r.desde_cache ? { desde_cache: true } : {}),
    });
  }

  const aviso =
    sinAccesoDirecto.length > 0
      ? `Algunas plataformas (${sinAccesoDirecto.join(", ")}) bloquearon el acceso automatizado o requieren búsqueda web. Usa las consultas site: del plan con tu agente (o SEARXNG_URL) y registra hallazgos con registrar_anuncios.`
      : "Confirma envío exacto, disponibilidad y estado real inspeccionando los 3-5 finalistas con inspeccionar_anuncio antes de comprar.";

  return {
    producto: query.producto,
    consulta: query,
    plan,
    proveedores_activos: Array.from(proveedoresSet),
    navegador_usado: navegadorUsado,
    modo_navegador_usado: modoNavegadorUsado,
    anuncios: Array.from(dedup.values()),
    fuentes: fuentesSalida,
    mercados_sin_acceso_directo: sinAccesoDirecto,
    profundidad: query.profundidad,
    consultas: consultasRelevancia,
    duracion_ms: Date.now() - inicioBusqueda,
    aviso,
  };
}

export {
  estadoPresupuestoInspeccion,
  PRESUPUESTO_INSPECCION,
  VENTANA_PRESUPUESTO_MS,
  CACHE_INSPECCION_TTL_MS,
  type EstadoPresupuestoInspeccion,
} from "./ritmo.js";
