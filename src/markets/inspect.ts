import {
  buscarAnuncioEnSesion,
  PATRON_REFERENCIA,
  resolverReferencia,
  calcularCosteEfectivo,
  deducirOrigen,
  opcionesEntrega,
  type OpcionesEntrega,
  estimarCostePlataforma,
  extraerGarantiaDeTexto,
  fusionarConDatosPrevios,
  InspectInputSchema,
  InspectBatchInputSchema,
  resolverReferencia as resolverReferenciaLote,
  type EstimacionCostePlataforma,
  type InspectBatchInput,
  type InspectInput,
  type Listing,
  type Mercado,
} from "../core/index.js";
import { identificarAnuncio, MERCADOS_REGISTRY } from "./registry.js";
import {
  esPaginaVerificacion,
  fetchHtmlConRitmo,
  parsearDetalleCashConverters,
  parsearDetalleMilanuncios,
} from "./parsers.js";
import {
  buscarAnuncioEnCacheBusqueda,
  estadoPresupuestoInspeccion,
  guardarCacheInspeccion,
  leerCacheInspeccion,
  quedaPresupuestoInspeccion,
  registrarInspeccion,
  VENTANA_PRESUPUESTO_MS,
  type EstadoPresupuestoInspeccion,
} from "./ritmo.js";
import {
  detectarNavegadorSistema,
  estadoNavegadorPersistente,
  inspeccionarEnNavegador,
  resolverModoNavegador,
  type EstadoNavegadorPersistente,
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
    | "requiere_navegador"
    | "presupuesto_agotado";
  mercado: Mercado | null;
  url: string;
  modo_navegador_usado: ModoNavegadorEfectivo | null;
  anuncio: Listing | null;
  estimacion_coste: EstimacionCostePlataforma | null;
  /** Comprar con envío o en persona / en tienda, con el coste de cada vía. */
  entrega?: OpcionesEntrega;
  imagenes_adjuntas: ImagenAdjunta[];
  imagenes_omitidas: ImagenOmitida[];
  error: string | null;
  latencia_ms: number;
  /** `true` si la ficha en vivo falló/estaba bloqueada y se devolvieron los datos de la búsqueda reciente. */
  detalle_parcial?: boolean;
  /** `true` si el anuncio proviene de la sesión o caché local de búsquedas. */
  desde_cache_busqueda?: boolean;
  /** Motivo por el que no se pudo abrir la ficha completa en vivo cuando `detalle_parcial` es `true`. */
  aviso_parcial?: string | null;
  /** `true` si la ficha se reutilizó de una inspección reciente (no gasta presupuesto). */
  desde_cache_inspeccion?: boolean;
  /** Fichas que aún se pueden abrir en vivo por mercado en la ventana actual. */
  presupuesto_inspeccion?: EstadoPresupuestoInspeccion;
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
 * Descarga hasta `maxImagenes` fotos HTTPS validando MIME (`jpeg`/`webp`/`png`),
 * timeout de 5 s y límites estrictos de peso (180 KB/imagen, 600 KB total)
 * para mantenerse siempre por debajo del límite de 1 MB de MCP.
 * `presupuestoBytes` reduce el total permitido (cupo de un anuncio dentro de un lote).
 */
export async function descargarImagenesSeguras(
  urls: string[],
  maxImagenes: number,
  fetchImpl: typeof fetch = fetch,
  presupuestoBytes: number = MAX_BYTES_TOTAL_IMAGENES,
): Promise<ResultadoDescargaImagenes> {
  const limite = Math.max(1, Math.min(4, maxImagenes));
  const tope = Math.max(0, Math.min(MAX_BYTES_TOTAL_IMAGENES, Math.floor(presupuestoBytes)));
  const motivoTope =
    tope < MAX_BYTES_TOTAL_IMAGENES
      ? `Supera el cupo de imágenes de este anuncio en el lote (${Math.round(tope / 1024)} KB; tope global ${MAX_BYTES_TOTAL_IMAGENES / 1024} KB).`
      : `Supera el límite total de imágenes (${MAX_BYTES_TOTAL_IMAGENES / 1024} KB).`;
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
      if (totalBytes + buffer.byteLength > tope) {
        imagenes_omitidas.push({ url: parsed.href, motivo: motivoTope });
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

function formatearEurNota(valor: number): string {
  return valor === 0
    ? "gratis (0 €)"
    : `${valor.toFixed(2).replace(".", ",")} €`;
}

/**
 * Construye la estimación de coste de una ficha inspeccionada combinando la
 * política de comisiones de la plataforma con los datos reales extraídos de la
 * ficha (`envio_disponible`, `envio_eur`, `comisiones_eur` y desglose opcional).
 */
export function construirEstimacionInspeccion(
  anuncio: Listing,
  envioDetalle?: string | null,
): EstimacionCostePlataforma | null {
  if (anuncio.precio_eur === null) return null;

  if (anuncio.envio_disponible === false) {
    const recogida = estimarCostePlataforma(
      anuncio.mercado,
      anuncio.precio_eur,
      "recogida",
    );
    return {
      ...recogida,
      nota: "El anuncio no admite envío (solo recogida en mano): 0 € de envío y 0 € de comisión.",
    };
  }

  const base = estimarCostePlataforma(anuncio.mercado, anuncio.precio_eur, "envio");
  const eff = calcularCosteEfectivo(
    {
      mercado: anuncio.mercado,
      precio_eur: anuncio.precio_eur,
      envio_eur: anuncio.envio_eur,
      comisiones_eur: anuncio.comisiones_eur,
    },
    "envio",
  );

  let nota = base.nota;
  if (envioDetalle) {
    const sinPendiente = base.nota
      .replace(/\s*El envío depende[^.]*\.$/i, "")
      .trim();
    nota = sinPendiente ? `${sinPendiente} ${envioDetalle}` : envioDetalle;
  } else if (anuncio.envio_eur !== null && base.envio_eur === null) {
    const sinPendiente = base.nota
      .replace(/\s*(?:El envío|el envío|para pedidos < 50 € el envío)[^.]*\.$/i, "")
      .trim();
    const sufijo = `Envío confirmado en ficha: ${formatearEurNota(anuncio.envio_eur)}.`;
    nota = sinPendiente ? `${sinPendiente} ${sufijo}` : sufijo;
  }

  return {
    mercado: anuncio.mercado,
    modalidad: "envio",
    precio_eur: base.precio_eur,
    envio_eur: eff.envio_eur,
    envio_confirmado_eur: eff.envio_confirmado_eur,
    envio_pendiente_confirmar: eff.envio_pendiente_confirmar,
    comisiones_estimadas_eur: eff.comisiones_eur,
    sobrecoste_plataforma_estimado_eur: eff.sobrecoste_plataforma_estimado_eur,
    coste_articulo_mas_comision_eur: eff.coste_articulo_mas_comision_eur,
    total_estimado_eur: eff.coste_estimado_eur,
    estimado: eff.estimado,
    nota,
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
/**
 * Ficha lista para devolver: completa los huecos con lo que ya se sabía de la búsqueda
 * (`previo`, sin machacar nada con null) y, si no trae garantía, la busca en la
 * descripción («1 año de garantía», «garantía hasta…»; nunca «sin garantía»).
 */
export function completarFicha(anuncio: Listing, previo: Listing | null | undefined): Listing {
  const combinado = fusionarConDatosPrevios(anuncio, previo);
  if (combinado.garantia) return combinado;
  const garantia =
    extraerGarantiaDeTexto(combinado.descripcion) ?? extraerGarantiaDeTexto(combinado.titulo);
  return garantia ? { ...combinado, garantia } : combinado;
}

export async function inspeccionarAnuncio(
  entrada: InspectInput,
): Promise<ResultadoInspeccionAnuncio> {
  const resultado = await inspeccionarAnuncioSinPresupuesto(entrada);
  return { ...resultado, presupuesto_inspeccion: estadoPresupuestoInspeccion() };
}

async function inspeccionarAnuncioSinPresupuesto(
  entrada: InspectInput,
): Promise<ResultadoInspeccionAnuncio> {
  const inicio = Date.now();
  const parsed = InspectInputSchema.parse(entrada);
  // Referencia corta del índice (`b1.17`) → URL del anuncio guardado en sesión.
  if (PATRON_REFERENCIA.test(parsed.url)) {
    const anuncio = resolverReferencia(parsed.url);
    if (!anuncio) {
      return {
        ok: false,
        estado: "error",
        mercado: null,
        url: parsed.url,
        modo_navegador_usado: null,
        anuncio: null,
        estimacion_coste: null,
          imagenes_adjuntas: [],
        imagenes_omitidas: [],
        error: `La referencia ${parsed.url} no está en la sesión (el lote caducó o no existe). Usa la URL del anuncio.`,
        latencia_ms: Date.now() - inicio,
      };
    }
    parsed.url = anuncio.url;
  }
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
  let envioDetalle: string | null = null;
  let desdeCacheInspeccion = false;
  const cacheada = leerCacheInspeccion(identificado.url);

  if (cacheada) {
    anuncio = cacheada.anuncio;
    envioDetalle = cacheada.envio_detalle;
    desdeCacheInspeccion = true;
  } else if (!quedaPresupuestoInspeccion(identificado.mercado)) {
    const limite = estadoPresupuestoInspeccion()[identificado.mercado].limite;
    estado = "presupuesto_agotado";
    error = `Presupuesto de inspecciones de ${def.nombre} agotado (${limite} fichas en ${VENTANA_PRESUPUESTO_MS / 60_000} min) para no provocar un bloqueo. Elige entre los finalistas ya inspeccionados o entrega el enlace directo.`;
  } else if (def.soportaDirecto) {
    registrarInspeccion(identificado.mercado);
    const res = await fetchHtmlConRitmo(identificado.url, def.dominios);
    if (!res.ok) {
      estado = res.bloqueado ? "bloqueado" : "error";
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
    if (parsed.usar_navegador && detectarNavegadorSistema().disponible) {
      registrarInspeccion(identificado.mercado);
    }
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
      envioDetalle = resNav.envio_detalle ?? null;
    }
  }

  let detalleParcial = false;
  let avisoParcial: string | null = null;

  if (anuncio) {
    // La ficha manda, pero si llega sin estado/ubicación/fotos que la búsqueda sí
    // tenía (Vinted), se conservan: nunca se machaca un dato conocido con null.
    anuncio = completarFicha(
      anuncio,
      buscarAnuncioEnSesion(identificado.mercado, identificado.id) ??
        buscarAnuncioEnCacheBusqueda(identificado.mercado, identificado.id),
    );
  }

  if (anuncio && !desdeCacheInspeccion && estado === "ok") {
    guardarCacheInspeccion(identificado.url, anuncio, envioDetalle);
  }

  if (
    !anuncio &&
    (estado === "bloqueado" || estado === "error" || estado === "presupuesto_agotado")
  ) {
    const respaldo =
      buscarAnuncioEnSesion(identificado.mercado, identificado.id) ??
      buscarAnuncioEnCacheBusqueda(identificado.mercado, identificado.id);
    if (respaldo) {
      anuncio = completarFicha(respaldo, null);
      detalleParcial = true;
      avisoParcial = error;
      estado = "ok";
      error = null;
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
      imagenes_adjuntas: [],
      imagenes_omitidas: [],
      error,
      latencia_ms: Date.now() - inicio,
    };
  }

  const estimacion_coste = construirEstimacionInspeccion(anuncio, envioDetalle);


  let imagenes_adjuntas: ImagenAdjunta[] = [];
  let imagenes_omitidas: ImagenOmitida[] = [];
  const urlsImagenes =
    anuncio.imagenes.length > 0
      ? anuncio.imagenes
      : anuncio.imagen_url
        ? [anuncio.imagen_url]
        : [];
  if (parsed.incluir_imagenes && urlsImagenes.length > 0) {
    const desc = await descargarImagenesSeguras(
      urlsImagenes,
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
    entrega: opcionesEntrega({
      ...anuncio,
      origen: deducirOrigen(anuncio).origen,
      envio_eur: anuncio.envio_eur ?? estimacion_coste?.envio_confirmado_eur ?? null,
    }),
    imagenes_adjuntas,
    imagenes_omitidas,
    error: null,
    latencia_ms: Date.now() - inicio,
    ...(desdeCacheInspeccion ? { desde_cache_inspeccion: true } : {}),
    ...(detalleParcial
      ? {
          detalle_parcial: true,
          desde_cache_busqueda: true,
          aviso_parcial: avisoParcial,
        }
      : {}),
  };
}

// ─── Inspección agrupada de finalistas ──────────────────────────────────────

export interface ResultadoInspeccionLoteItem extends ResultadoInspeccionAnuncio {
  /** Objetivo tal como lo pidió el agente (URL o referencia `b1.4`). */
  objetivo: string;
}

export interface ResultadoInspeccionLote {
  ok: boolean;
  /** Objetivos distintos inspeccionados (sin repetidos). */
  total_objetivos: number;
  inspeccionados_ok: number;
  /** Objetivos repetidos (misma URL o referencia) que no se volvieron a abrir. */
  duplicados_omitidos: string[];
  /** Un resultado por objetivo distinto, en el orden pedido. */
  resultados: ResultadoInspeccionLoteItem[];
  /** Mercados del lote: distintos en paralelo, cada uno en serie. */
  grupos: Array<{ mercado: Mercado | null; objetivos: number }>;
  modo_navegador_lote: ModoNavegadorEfectivo | null;
  imagenes: {
    solicitadas: boolean;
    tope_bytes_binarios: number;
    total_bytes_binarios: number;
    adjuntas: number;
    omitidas_por_cupo: number;
  };
  /** Arranques y reutilizaciones del navegador compartido al terminar el lote. */
  navegador: EstadoNavegadorPersistente;
  presupuesto_inspeccion: EstadoPresupuestoInspeccion;
  tiempo_agotado: boolean;
  latencia_ms: number;
}

export interface DependenciasInspeccionLote {
  inspeccionar?: (entrada: InspectInput) => Promise<ResultadoInspeccionAnuncio>;
  descargarImagenes?: (
    urls: string[],
    maxImagenes: number,
    presupuestoBytes: number,
  ) => Promise<ResultadoDescargaImagenes>;
}

interface ObjetivoLote {
  objetivo: string;
  url: string;
  mercado: Mercado | null;
}

function resultadoFallidoLote(
  obj: ObjetivoLote,
  error: string,
  inicio: number,
): ResultadoInspeccionLoteItem {
  return {
    objetivo: obj.objetivo,
    ok: false,
    estado: "error",
    mercado: obj.mercado,
    url: obj.url,
    modo_navegador_usado: null,
    anuncio: null,
    estimacion_coste: null,
    imagenes_adjuntas: [],
    imagenes_omitidas: [],
    error,
    latencia_ms: Date.now() - inicio,
  };
}

/**
 * Inspecciona de una vez varios finalistas (1 a 10 URLs o referencias `b1.4`):
 * - Mercados distintos en paralelo (pestañas separadas del mismo Chrome compartido).
 * - En serie dentro de cada mercado, con el ritmo por host y el presupuesto de fichas.
 * - Repetidos una sola vez, respetando el orden pedido.
 * - Con `incluir_imagenes`, reparte el tope global de 600 KB entre todos los anuncios.
 */
export async function inspeccionarLote(
  entrada: InspectBatchInput,
  deps: DependenciasInspeccionLote = {},
): Promise<ResultadoInspeccionLote> {
  const inicio = Date.now();
  const parsed = InspectBatchInputSchema.parse(entrada);
  const inspeccionar = deps.inspeccionar ?? inspeccionarAnuncio;
  const descargar =
    deps.descargarImagenes ??
    ((urls: string[], max: number, presupuesto: number) =>
      descargarImagenesSeguras(urls, max, fetch, presupuesto));

  // 1. Resolver referencias y quitar repetidos (misma ficha) conservando el orden.
  const unicos: ObjetivoLote[] = [];
  const duplicados: string[] = [];
  const vistos = new Set<string>();
  for (const bruto of parsed.objetivos) {
    const objetivo = bruto.trim();
    let url = objetivo;
    if (PATRON_REFERENCIA.test(objetivo)) {
      const anuncio = resolverReferenciaLote(objetivo);
      if (anuncio) url = anuncio.url;
    }
    const identificado = identificarAnuncio(url);
    const clave = identificado ? identificado.url : url;
    if (vistos.has(clave)) {
      duplicados.push(objetivo);
      continue;
    }
    vistos.add(clave);
    unicos.push({
      objetivo,
      url: identificado?.url ?? url,
      mercado: identificado?.mercado ?? null,
    });
  }

  // 2. Un único modo de navegador para todo el lote: si alguna ficha necesita interfaz
  //    (Wallapop/eBay), Vinted comparte ese mismo Chrome en vez de lanzar otro.
  const mercadosNavegador = Array.from(
    new Set(
      unicos
        .map((o) => o.mercado)
        .filter((m): m is Mercado => m !== null && !MERCADOS_REGISTRY[m].soportaDirecto),
    ),
  );
  const modoLote: ModoNavegadorEfectivo | null =
    mercadosNavegador.length > 0
      ? resolverModoNavegador(parsed.modo_navegador, mercadosNavegador)
      : null;

  // 3. Agrupar por mercado: grupos en paralelo, objetivos de un grupo en serie.
  const grupos = new Map<string, ObjetivoLote[]>();
  unicos.forEach((o, i) => {
    const clave = o.mercado ?? `sin-mercado:${i}`;
    grupos.set(clave, [...(grupos.get(clave) ?? []), o]);
  });

  const limite = inicio + parsed.timeout_ms;
  let tiempoAgotado = false;
  const porObjetivo = new Map<ObjetivoLote, ResultadoInspeccionLoteItem>();

  await Promise.all(
    Array.from(grupos.values()).map(async (grupo) => {
      for (const obj of grupo) {
        const restante = limite - Date.now();
        if (restante <= 0) {
          tiempoAgotado = true;
          porObjetivo.set(
            obj,
            resultadoFallidoLote(
              obj,
              `No se abrió: se agotó el tiempo del lote (${parsed.timeout_ms} ms). Vuelve a pedir esta ficha sola si la necesitas.`,
              Date.now(),
            ),
          );
          continue;
        }
        const inicioObj = Date.now();
        let temporizador: NodeJS.Timeout | null = null;
        const caducidad = new Promise<null>((resolve) => {
          temporizador = setTimeout(() => resolve(null), restante);
        });
        try {
          const res = await Promise.race([
            inspeccionar({
              url: PATRON_REFERENCIA.test(obj.url) ? obj.objetivo : obj.url,
              incluir_imagenes: false,
              usar_navegador: parsed.usar_navegador,
              ...(modoLote ? { modo_navegador: modoLote } : { modo_navegador: parsed.modo_navegador }),
            }),
            caducidad,
          ]);
          if (res === null) {
            tiempoAgotado = true;
            porObjetivo.set(
              obj,
              resultadoFallidoLote(
                obj,
                `La ficha no terminó dentro del tiempo del lote (${parsed.timeout_ms} ms).`,
                inicioObj,
              ),
            );
          } else {
            porObjetivo.set(obj, { objetivo: obj.objetivo, ...res });
          }
        } catch (err) {
          porObjetivo.set(
            obj,
            resultadoFallidoLote(
              obj,
              err instanceof Error ? err.message : "Error al inspeccionar el anuncio.",
              inicioObj,
            ),
          );
        } finally {
          if (temporizador) clearTimeout(temporizador);
        }
      }
    }),
  );

  const resultados = unicos.map((o) => porObjetivo.get(o)!);

  // 4. Fotos: reparto justo del tope global entre los anuncios con fotos (lo que uno
  //    no gasta pasa a los siguientes), para no superar nunca el límite de 1 MB de MCP.
  let totalBytes = 0;
  let adjuntas = 0;
  let omitidasPorCupo = 0;
  if (parsed.incluir_imagenes) {
    const conFotos = resultados.filter(
      (r) => r.ok && r.anuncio && (r.anuncio.imagenes.length > 0 || r.anuncio.imagen_url),
    );
    let restanteBytes = MAX_BYTES_TOTAL_IMAGENES;
    for (let i = 0; i < conFotos.length; i++) {
      const r = conFotos[i];
      const anuncio = r.anuncio!;
      const urls =
        anuncio.imagenes.length > 0 ? anuncio.imagenes : anuncio.imagen_url ? [anuncio.imagen_url] : [];
      const cupo = Math.floor(restanteBytes / (conFotos.length - i));
      const desc = await descargar(urls, parsed.max_imagenes_por_anuncio, cupo);
      r.imagenes_adjuntas = desc.imagenes_adjuntas;
      r.imagenes_omitidas = desc.imagenes_omitidas;
      restanteBytes -= desc.total_bytes_binarios;
      totalBytes += desc.total_bytes_binarios;
      adjuntas += desc.imagenes_adjuntas.length;
      omitidasPorCupo += desc.imagenes_omitidas.filter((o) => /cupo|límite total/i.test(o.motivo)).length;
    }
  }

  const presupuesto = estadoPresupuestoInspeccion();
  for (const r of resultados) r.presupuesto_inspeccion = presupuesto;

  return {
    ok: resultados.some((r) => r.ok),
    total_objetivos: unicos.length,
    inspeccionados_ok: resultados.filter((r) => r.ok).length,
    duplicados_omitidos: duplicados,
    resultados,
    grupos: Array.from(grupos.values()).map((g) => ({ mercado: g[0].mercado, objetivos: g.length })),
    modo_navegador_lote: modoLote,
    imagenes: {
      solicitadas: parsed.incluir_imagenes,
      tope_bytes_binarios: MAX_BYTES_TOTAL_IMAGENES,
      total_bytes_binarios: totalBytes,
      adjuntas,
      omitidas_por_cupo: omitidasPorCupo,
    },
    navegador: estadoNavegadorPersistente(),
    presupuesto_inspeccion: presupuesto,
    tiempo_agotado: tiempoAgotado,
    latencia_ms: Date.now() - inicio,
  };
}
