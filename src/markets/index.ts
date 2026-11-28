import {
  MERCADOS,
  normalizarTexto,
  SearchQuerySchema,
  type FuenteDatos,
  type Listing,
  type Mercado,
  type SearchQuery,
} from "../core/index.js";
import {
  identificarAnuncio,
  MERCADOS_REGISTRY,
  obtenerMercado,
  prepararBusqueda,
  type AnuncioIdentificado,
  type DefinicionMercado,
  type FiltrosUrlSoportados,
  type FuentePreparada,
  type PlanBusqueda,
} from "./registry.js";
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
  conNavegadorSistema,
  detectarBloqueoNavegador,
  detectarNavegadorSistema,
  inspeccionarEnNavegador,
  resolverModoNavegador,
  type InfoNavegadorSistema,
  type ModoNavegadorEfectivo,
  type OpcionesPaginaNavegador,
  type ResultadoBloqueoNavegador,
  type ResultadoBusquedaNavegador,
  type ResultadoInspeccionNavegador,
  type ResultadoPaginaNavegador,
} from "../browser/system-browser.js";
import {
  descargarImagenesSeguras,
  extraerSenalesDescripcion,
  inspeccionarAnuncio,
  MAX_BYTES_POR_IMAGEN,
  MAX_BYTES_TOTAL_IMAGENES,
  type ImagenAdjunta,
  type ImagenOmitida,
  type MimeImagenPermitido,
  type ResultadoDescargaImagenes,
  type ResultadoInspeccionAnuncio,
} from "./inspect.js";

export {
  MERCADOS_REGISTRY,
  obtenerMercado,
  identificarAnuncio,
  prepararBusqueda,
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
  abrirPaginaNavegador,
  buscarEnNavegadorMercado,
  inspeccionarEnNavegador,
  type InfoNavegadorSistema,
  type ModoNavegadorEfectivo,
  type ResultadoBloqueoNavegador,
  type OpcionesPaginaNavegador,
  type ResultadoPaginaNavegador,
  type ResultadoBusquedaNavegador,
  type ResultadoInspeccionNavegador,
  MAX_BYTES_POR_IMAGEN,
  MAX_BYTES_TOTAL_IMAGENES,
  extraerSenalesDescripcion,
  descargarImagenesSeguras,
  inspeccionarAnuncio,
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
  aviso: string;
}

function coincideExclusion(anuncio: Listing, exclusionesNorm: string[]): boolean {
  if (exclusionesNorm.length === 0) return false;
  const texto = normalizarTexto(
    `${anuncio.titulo} ${anuncio.descripcion ?? ""}`,
  );
  return exclusionesNorm.some((term) => texto.includes(term));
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
  const query = SearchQuerySchema.parse(entrada);
  const plan = prepararBusqueda(query);
  const limite = query.limite_por_mercado ?? 15;

  const searxngUrl = obtenerUrlSearxng();
  const infoNavegador = query.usar_navegador
    ? detectarNavegadorSistema()
    : { disponible: false, ejecutable: null, navegador: null };

  const fuentesDirectas = plan.fuentes.filter((f) => f.soporta_directo);
  const fuentesNoDirectas = plan.fuentes.filter((f) => !f.soporta_directo);

  const resultadosPorMercado = new Map<
    Mercado,
    {
      estado: "ok" | "bloqueado" | "error" | "requiere_busqueda_web";
      fuente_datos: FuenteDatos | null;
      anuncios: Listing[];
      error: string | null;
      latencia_ms: number | null;
    }
  >();

  let navegadorUsado: string | null = null;
  let modoNavegadorUsado: ModoNavegadorEfectivo | null = null;

  // 1 y 2 en paralelo: HTTP directo (Milanuncios/Cash Converters) + Navegador local (Vinted/Wallapop/eBay)
  const tareaDirecta = Promise.all(
    fuentesDirectas.map(async (f) => {
      const res =
        f.mercado === "cashconverters"
          ? await buscarDirectoCashConverters(query)
          : await buscarDirectoMilanuncios(query);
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
        error: null,
        latencia_ms: res.latencia_ms,
      });
    } else {
      const esBloqueo =
        res.http_status === 403 ||
        res.http_status === 429 ||
        Boolean(res.error?.toLowerCase().includes("verificación manual"));
      resultadosPorMercado.set(fuente.mercado, {
        estado: esBloqueo ? "bloqueado" : "error",
        fuente_datos: "directo",
        anuncios: [],
        error: res.error,
        latencia_ms: res.latencia_ms,
      });
      if (searxngUrl) fuentesParaSearxng.push(fuente);
    }
  }

  for (const { fuente, res } of resultadosNavegador) {
    resultadosPorMercado.set(fuente.mercado, {
      estado: res.estado,
      fuente_datos: "navegador",
      anuncios: res.anuncios,
      error: res.error,
      latencia_ms: res.latencia_ms,
    });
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
      (a) => !coincideExclusion(a, exclusionesNorm),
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
    aviso,
  };
}
