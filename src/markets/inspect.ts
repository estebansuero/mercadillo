import {
  buscarAnuncioEnSesion,
  PATRON_REFERENCIA,
  resolverReferencia,
  calcularCosteEfectivo,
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
    | "requiere_navegador"
    | "presupuesto_agotado";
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
 * Extrae señales útiles para la decisión de compra a partir de la descripción
 * completa del anuncio (desgaste, accesorios ausentes, garantía, factura, etc.).
 */
export function extraerSenalesDescripcion(
  descripcion: string | null,
  estadoDeclarado?: string | null,
): string[] {
  const senales: string[] = [];

  // Estado declarado por la plataforma (Wallapop «Lo ha dado todo», Vinted «Satisfactorio»…).
  if (estadoDeclarado) {
    const e = normalizarSenal(estadoDeclarado);
    if (/lo ha dado todo|para piezas|aceptable|satisfactorio|satisfaisant|discreto|usato con difetti|fair|poor/.test(e)) {
      senales.push(`Alerta: estado declarado bajo («${estadoDeclarado}»)`);
    }
  }

  if (!descripcion) return senales;
  const d = normalizarSenal(descripcion);

  const reglas: Array<{ patron: RegExp; etiqueta: string; negable: boolean }> = [
    {
      // «sin cables» (plural) suele significar «inalámbrico», no que falte el cable.
      patron: /\b(?:sin\s+(?:el\s+)?cargador|sin\s+(?:el\s+)?cable(?!s)\b|no\s+(?:incluye|trae|viene\s+con)\s+(?:el\s+|ningun\s+)?(?:cargador|cable)|without\s+charger|sans\s+chargeur|senza\s+caricabatterie)/,
      etiqueta: "Sin cargador/cable incluido",
      negable: false,
    },
    {
      patron: /\b(?:sin\s+(?:la\s+)?caja|no\s+tiene\s+(?:la\s+)?caja|without\s+box|sans\s+boite|senza\s+scatola)\b/,
      etiqueta: "Sin caja original",
      negable: false,
    },
    {
      patron: /\b(?:con\s+(?:su\s+)?caja|caja\s+original|original\s+box|boite\s+d\s?origine|scatola\s+originale)\b/,
      etiqueta: "Incluye caja original",
      negable: true,
    },
    {
      patron: /\b(?:factura|ticket\s+de\s+compra|receipt|facture|fattura|scontrino)\b/,
      etiqueta: "Menciona factura/ticket",
      negable: true,
    },
    {
      patron: /\b(?:garantia|warranty|garantie|garanzia)\b/,
      etiqueta: "Menciona garantía",
      negable: true,
    },
    {
      patron: /\b(?:aranaz\w*|pequena\s+senal\w*|senales\s+de\s+uso|rayon\w*|rayad[oa]s?|marcas?\s+de\s+uso|desgast\w*|golpe\w*|abolladur\w*|manchas?|scratch\w*|dents?|rayure\w*|graffi\w*|segni\s+di\s+usura|traces?\s+d\s?usure)\b/,
      etiqueta: "Menciona señales de uso o desgaste",
      negable: true,
    },
    {
      patron: /\b(?:rot[oa]s?|grieta\w*|fisura\w*|no\s+funciona\w*|fall[oa]s?|averi\w*|para\s+piezas|recambios?|repuestos?|deteriorad[oa]s?|no\s+dura|no\s+carga|no\s+enciende|defectuos[oa]s?|para\s+reparar|broken|not\s+working|for\s+parts|faulty|cracked|spares|casse[es]?|en\s+panne|ne\s+fonctionne\s+pas|dysfonctionnement|pour\s+pieces|hors\s+service|rott[oa]|non\s+funziona|guasto|per\s+ricambi|difettos[oa]|nao\s+funciona|avariad[oa]|defekt|kaputt)\b/,
      etiqueta: "Alerta: menciona daño o fallo",
      negable: true,
    },
    {
      patron: /\b(?:no\s+permite\s+registro|bloqueo\s+de\s+icloud|bloqueado\s+por\s+icloud|icloud\s+bloqueado|cuenta\s+bloqueada|lista\s+negra|imei\s+bloqueado|blacklist\w*|icloud\s+lock\w*|activation\s+lock)\b/,
      etiqueta: "Alerta: menciona bloqueo o restricción de cuenta/registro",
      negable: true,
    },
    {
      patron: /\b(?:bateria|battery|batterie|batteria)\s+(?:al\s+|a\s+|at\s+|de\s+)?\d{2,3}\s?%|salud\s+de\s+(?:la\s+)?bateria|battery\s+health|etat\s+de\s+la\s+batterie/,
      etiqueta: "Menciona salud de batería",
      negable: false,
    },
    {
      patron: /\b(?:precintad\w*|sin\s+abrir|a\s+estrenar|sealed|neuf\s+sous\s+blister|sigillat\w*)\b/,
      etiqueta: "Indica precintado o sin estrenar",
      negable: true,
    },
    {
      patron: /\b(?:negociable|escucho\s+ofertas|acepto\s+ofertas|o\.?b\.?o|negociabile|prix\s+a\s+debattre)\b/,
      etiqueta: "Precio potencialmente negociable",
      negable: true,
    },
    {
      patron: /\b(?:sin\s+probar|no\s+probad[oa]|untested|non\s+teste|non\s+testat[oa])\b/,
      etiqueta: "Alerta: sin probar",
      negable: false,
    },
  ];

  for (const { patron, etiqueta, negable } of reglas) {
    if (coincideSinNegar(d, patron, negable)) senales.push(etiqueta);
  }

  // Salud de batería baja (< 80 %): en móviles suele implicar cambio pronto.
  const bat = d.match(/\b(?:bateria|battery|batterie|batteria)\s+(?:al\s+|a\s+|at\s+|de\s+)?(\d{2,3})\s?%/);
  if (bat?.[1] && Number(bat[1]) < 80) {
    senales.push(`Alerta: salud de batería baja (${bat[1]} %)`);
  }

  return senales;
}

function normalizarSenal(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/\p{Mark}+/gu, "")
    .toLowerCase()
    .replace(/[’'`]/g, " ");
}

const NEGADORES =
  /(?:^|[\s(])(?:no|sin|ningun[oa]?|ni|nada\s+de|cero|nunca|jamas|without|no\s+tiene|not|never|sans|aucun[e]?|pas\s+de|senza|nessun[oa]?|keine?|nenhum[a]?)(?:\s+\S+){0,3}\s*$/;

/**
 * Devuelve true si hay alguna coincidencia que no esté negada en la misma
 * cláusula («No tiene ningún arañazo», «sin fallos», «nunca ha estado roto»).
 */
function coincideSinNegar(texto: string, patron: RegExp, negable: boolean): boolean {
  const global = new RegExp(patron.source, patron.flags.includes("g") ? patron.flags : `${patron.flags}g`);
  for (const m of texto.matchAll(global)) {
    if (!negable) return true;
    const inicio = m.index ?? 0;
    // La coincidencia ya empieza por negación («no funciona», «no dura»): es la señal en sí.
    if (/^(?:no|sin|non|ne|not|nao)\b/.test(m[0])) return true;
    const previo = texto.slice(Math.max(0, inicio - 40), inicio);
    const clausula = previo.split(/[.;:!?\n,]|\b(?:pero|aunque|but|mais|ma)\b/).pop() ?? "";
    if (!NEGADORES.test(clausula)) return true;
  }
  return false;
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
        senales_descripcion: [],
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
      anuncio = respaldo;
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
      senales_descripcion: [],
      imagenes_adjuntas: [],
      imagenes_omitidas: [],
      error,
      latencia_ms: Date.now() - inicio,
    };
  }

  const estimacion_coste = construirEstimacionInspeccion(anuncio, envioDetalle);

  const senales_descripcion = extraerSenalesDescripcion(
    anuncio.descripcion,
    anuncio.estado,
  );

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
    senales_descripcion,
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
