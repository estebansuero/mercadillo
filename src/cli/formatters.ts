import type {
  AnalisisMercado,
  AnuncioAnalizado,
  CandidatoDestacado,
  RevisionAgente,
  AnuncioComparado,
  EstimacionCostePlataforma,
  FuenteDatos,
  ListarLotesResultado,
  Mercado,
  ResultadoComparacion,
  ResultadoFiltrado,
  OpcionEntrega,
} from "../core/index.js";
import type {
  EstadoSaludFuentes,
  ModoNavegadorEfectivo,
  PlanBusqueda,
  ResultadoFuenteBusqueda,
  ResultadoInspeccionAnuncio,
  ResultadoInspeccionLote,
} from "../markets/index.js";

export const FORMATOS_SALIDA = ["json", "markdown"] as const;
export type FormatoSalida = (typeof FORMATOS_SALIDA)[number];

export function formatearEuros(valor: number | null | undefined): string {
  if (valor === null || valor === undefined || !Number.isFinite(valor)) {
    return "—";
  }
  const redondeado = Math.round(valor * 100) / 100;
  const texto = Number.isInteger(redondeado)
    ? String(redondeado)
    : redondeado.toFixed(2);
  return `${texto} €`;
}

export function formatearDesviacion(pct: number | null | undefined): string {
  if (pct === null || pct === undefined || !Number.isFinite(pct)) return "—";
  const signo = pct > 0 ? "+" : "";
  return `${signo}${pct.toFixed(1)}%`;
}

/** Posición del precio en la muestra (sin veredicto): «-40.0% · P3». */
export function formatearPosicionPrecio(a: AnuncioAnalizado): string {
  if (a.relevancia === "baja") return "no relevante";
  if (a.desviacion_pct === null) return "—";
  return `${formatearDesviacion(a.desviacion_pct)} · P${a.percentil_precio}`;
}

function truncar(texto: string | null | undefined, max: number): string {
  if (!texto) return "—";
  const limpio = texto.replace(/\s+/g, " ").trim();
  if (limpio.length <= max) return limpio;
  return `${limpio.slice(0, Math.max(1, max - 1))}…`;
}

function escaparMarkdownCelda(texto: string): string {
  return texto.replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
}

function renderTablaMarkdown(
  cabeceras: string[],
  filas: string[][],
  alineacionDerecha: Set<number> = new Set(),
): string {
  if (filas.length === 0) return "_Sin resultados._";
  const header = `| ${cabeceras.map(escaparMarkdownCelda).join(" | ")} |`;
  const sep = `| ${cabeceras
    .map((_, i) => (alineacionDerecha.has(i) ? "---:" : "---"))
    .join(" | ")} |`;
  const body = filas.map(
    (f) => `| ${f.map((c) => escaparMarkdownCelda(c ?? "")).join(" | ")} |`,
  );
  return [header, sep, ...body].join("\n");
}

function formatearEnvioHonesto(
  envioConfirmado: number | null,
  envioPendiente: boolean,
): string {
  if (envioConfirmado !== null) {
    return envioConfirmado === 0 ? "0 € (conf.)" : `${formatearEuros(envioConfirmado)}`;
  }
  return envioPendiente ? "pendiente" : "—";
}

function formatearArtMasComision(anuncio: AnuncioAnalizado): string {
  if (anuncio.coste_articulo_mas_comision_eur === null) return "—";
  const prefijo =
    anuncio.sobrecoste_plataforma_estimado_eur &&
    anuncio.sobrecoste_plataforma_estimado_eur > 0 &&
    anuncio.comisiones_eur === null
      ? "~"
      : "";
  return `${prefijo}${formatearEuros(anuncio.coste_articulo_mas_comision_eur)}`;
}

function resumenEstadisticasLinea(analisis: AnalisisMercado): string {
  const e = analisis.estadisticas;
  if (e.muestra_valida === 0) {
    return `Muestra válida (precio artículo): 0 de ${e.total_anuncios} anuncios (sin precio: ${e.sin_precio}, posible ruido: ${e.posible_ruido}).`;
  }
  const partes = [
    `Muestra válida: ${e.muestra_valida}/${e.total_anuncios}`,
    `Mediana: ${formatearEuros(e.mediana_eur)}${e.anuncios_agrupados > 0 ? ` (sin agrupar Cash Converters: ${formatearEuros(e.mediana_sin_agrupar_eur)})` : ""}`,
    `P25: ${formatearEuros(e.p25_eur)}`,
    `Mín: ${formatearEuros(e.min_eur)}`,
    `Máx: ${formatearEuros(e.max_eur)}`,
  ];
  if (e.posible_ruido > 0) {
    partes.push(
      `Ruido: ${e.posible_ruido}${e.ruido_filtrado > 0 ? ` (${e.ruido_filtrado} ocultos)` : ""}`,
    );
  }
  partes.push(
    `Relevancia: ${e.relevancia.alta} alta / ${e.relevancia.dudosa} dudosa / ${e.relevancia.baja} baja (mediana sobre ${e.base_mediana})`,
  );
  const lineas = [partes.join(" · ")];
  if (e.generaciones.length > 0) {
    lineas.push(
      `Por generación: ${e.generaciones
        .map((g) => `${g.generacion}ª → mediana ${formatearEuros(g.mediana_eur)} (n=${g.muestra})`)
        .join(" · ")}`,
    );
  }
  if (e.aviso_muestra_truncada) lineas.push(`> ⚠ ${e.aviso_muestra_truncada}`);
  for (const aviso of e.avisos) {
    if (aviso !== e.aviso_muestra_truncada) lineas.push(`> ${aviso}`);
  }
  return lineas.join("\n");
}

const NOTA_MILANUNCIOS_EXPRESS =
  "_Milanuncios con envío: se suma la comisión de Milanuncios Express (7 % + 0,10 €, mín. 1,70 €, máx. 30 €); en trato en persona no hay comisión._";

/** Nota de la comisión de Milanuncios Express si la tabla tiene anuncios de Milanuncios con envío. */
function notaMilanuncios(analisis: AnalisisMercado): string[] {
  return analisis.modalidad === "envio" &&
    analisis.anuncios.some((a) => a.mercado === "milanuncios" && a.envio_disponible !== false)
    ? ["", NOTA_MILANUNCIOS_EXPRESS]
    : [];
}

/** Estado de presupuesto legible (mismo criterio que comparar_anuncios). */
function etiquetaPresupuesto(a: AnuncioAnalizado): string | null {
  switch (a.estado_presupuesto) {
    case "dentro":
      return "dentro de presupuesto";
    case "fuera":
      return a.disponible_para_modalidad ? "fuera de presupuesto" : "no comprable ahora";
    case "por_confirmar":
      return "presupuesto por confirmar (falta el envío)";
    default:
      return null;
  }
}

export function formatearComparativa(analisis: AnalisisMercado): string[] {
  const lineas: string[] = [];
  if (analisis.resumen_por_mercado.length > 0) {
    lineas.push(
      "",
      "**Por plataforma (anuncios relevantes):** " +
        analisis.resumen_por_mercado
          .map(
            (m) =>
              `${m.mercado} ${m.anuncios} · desde ${formatearEuros(m.min_eur)} · mediana ${formatearEuros(m.mediana_eur)}${m.fuera_de_espana > 0 ? ` · ${m.fuera_de_espana} fuera de España` : ""}`,
          )
          .join(" | "),
    );
  }
  return lineas;
}

/** Lista compacta de los mejores candidatos (ref, precio limpio y comisión aparte). */
export function formatearMejoresCandidatos(
  candidatos: CandidatoDestacado[] | undefined,
): string[] {
  if (!candidatos || candidatos.length === 0) return [];
  const lineas = [
    "",
    `**Mejores candidatos (ya ordenados; refs para \`inspeccionar_lote\`):** ${candidatos.map((c) => c.ref).join(", ")}`,
  ];
  for (const c of candidatos) {
    const extras: string[] = [];
    if (c.sobrecoste_plataforma_estimado_eur) {
      extras.push(`+${formatearEuros(c.sobrecoste_plataforma_estimado_eur)} comisión`);
    }
    if (c.envio_confirmado_eur !== null) extras.push(`envío ${formatearEuros(c.envio_confirmado_eur)}`);
    if (c.desviacion_pct !== null) extras.push(`${formatearDesviacion(c.desviacion_pct)} vs mediana`);
    if (c.estado_presupuesto) extras.push(`presupuesto: ${c.estado_presupuesto}`);
    if (c.reservado === true) extras.push("reservado");
    if (c.es_subasta) extras.push("subasta");
    if (c.envio_disponible === false) extras.push("solo en mano");
    if (c.relevancia !== "alta") extras.push(`relevancia ${c.relevancia}`);
    lineas.push(
      `- \`${c.ref}\` ${formatearEuros(c.precio_eur)} · ${c.mercado} — ${truncar(c.titulo, 70)}${extras.length ? ` _(${extras.join(", ")})_` : ""}`,
    );
  }
  return lineas;
}

export function formatearRevision(revision: RevisionAgente | undefined): string[] {
  if (!revision) return [];
  const lineas: string[] = ["", "**Revisión del agente (capa 2 del filtro):** " + revision.instrucciones];
  if (revision.dudosos.length > 0) {
    lineas.push("", "_Dudosos (decide: `aceptar_ids` / `descartar_ids`):_");
    if (revision.dudosos.length > 20) {
      lineas.push("_(se listan 20; el resto está en el índice con nivel D)_");
    }
    for (const d of revision.dudosos.slice(0, 20)) {
      lineas.push(
        `- \`${d.clave}\` ${formatearEuros(d.precio_eur)} — ${truncar(d.titulo, 80)} _(${d.motivos.join("; ")})_`,
      );
    }
  }
  if (revision.precios_a_verificar.length > 0) {
    lineas.push("", "_Precios llamativos a verificar antes de recomendarlos:_");
    for (const d of revision.precios_a_verificar.slice(0, 8)) {
      lineas.push(
        `- \`${d.clave}\` ${formatearEuros(d.precio_eur)} — ${truncar(d.titulo, 70)} _(${d.motivos.join("; ")})_`,
      );
    }
  }
  if (revision.indice_lote) {
    const ind = revision.indice_lote;
    lineas.push(
      "",
      `_Índice (${ind.alcance}: ${ind.total_anuncios} anuncios: ${ind.por_nivel.alta} A, ${ind.por_nivel.dudosa} D, ${ind.por_nivel.baja} B${ind.lineas_omitidas > 0 ? `; ${ind.lineas_omitidas} líneas omitidas por tamaño` : ""}). ${ind.leyenda}_`,
      "",
      "```",
      ...ind.lineas,
      "```",
    );
    // Con el índice, la muestra de descartados es redundante.
    return lineas;
  }
  if (revision.muestra_no_relevantes.length > 0) {
    lineas.push("", "_Muestra de descartados por el filtro (recupera con `aceptar_ids` si alguno sí es):_");
    for (const d of revision.muestra_no_relevantes.slice(0, 6)) {
      lineas.push(
        `- \`${d.clave}\` ${formatearEuros(d.precio_eur)} — ${truncar(d.titulo, 70)} _(${d.motivos.slice(0, 2).join("; ")})_`,
      );
    }
  }
  return lineas;
}

/** «150 €», «~150 € (a acordar)», «no» o «?» según la opción de entrega en persona. */
export function formatearEnPersona(op: OpcionEntrega): string {
  if (op.posible === false) return "no";
  if (op.coste_eur === null) return "?";
  return op.posible === true ? formatearEuros(op.coste_eur) : `~${formatearEuros(op.coste_eur)} (a acordar)`;
}

function construirFilasAnalizadas(anuncios: AnuncioAnalizado[]): string[][] {
  return anuncios.map((a) => {
    const posicion = formatearPosicionPrecio(a);
    const ruido = a.posible_ruido
      ? `sí (${a.motivos_ruido.slice(0, 2).join(", ")})`
      : "no";
    const flags: string[] = [];
    if (a.reservado === true) flags.push("[RESERVADO]");
    if (a.es_subasta) flags.push("[SUBASTA: puja actual, puede subir]");
    const presupuesto = etiquetaPresupuesto(a);
    if (presupuesto) flags.push(presupuesto);
    if (a.origen === "fuera_ue") flags.push("⚠ fuera UE (IVA/aduana)");
    if (a.origen === "es_canarias") flags.push("⚠ Canarias/Ceuta/Melilla (DUA)");
    if (a.origen === "ue") flags.push("UE (envío internacional)");
    if (a.generacion) flags.push(`${a.generacion}ª gen`);
    if (a.promocionado === true) flags.push("promo");
    if (typeof a.favoritos === "number" && a.favoritos > 0) flags.push(`${a.favoritos} fav.`);
    if (a.estado) flags.push(truncar(a.estado, 22));
    if (a.ubicacion) flags.push(truncar(a.ubicacion, 22));
    const resumenDesc = a.descripcion ? truncar(a.descripcion, 60) : null;
    const tituloYDetalle = [
      truncar(a.titulo, 64),
      flags.length > 0 ? `(${flags.join(", ")})` : null,
      resumenDesc ? `— ${resumenDesc}` : null,
    ]
      .filter(Boolean)
      .join(" ");

    return [
      a.mercado,
      formatearEuros(a.precio_eur),
      formatearArtMasComision(a),
      a.envio_disponible === false
        ? "no (solo en mano)"
        : formatearEnvioHonesto(a.envio_confirmado_eur, a.envio_pendiente_confirmar),
      formatearEnPersona(a.entrega.en_persona),
      posicion,
      a.relevancia === "alta"
        ? "alta"
        : `${a.relevancia}${a.motivos_relevancia.length ? ` (${truncar(a.motivos_relevancia[0], 40)})` : ""}`,
      ruido,
      tituloYDetalle,
      `[ver](${a.url})`,
    ];
  });
}

export function formatearPlan(
  plan: PlanBusqueda,
  formato: FormatoSalida = "json",
): string {
  if (formato === "json") {
    return JSON.stringify(plan, null, 2);
  }

  const filtros: string[] = [`Orden: ${plan.orden}`];
  if (plan.precio_min_eur !== null) {
    filtros.push(`Mín: ${formatearEuros(plan.precio_min_eur)}`);
  }
  if (plan.precio_max_eur !== null) {
    filtros.push(`Máx: ${formatearEuros(plan.precio_max_eur)}`);
  }
  if (plan.localidad) filtros.push(`Localidad: ${plan.localidad}`);
  if (plan.excluir.length > 0) filtros.push(`Excluir: ${plan.excluir.join(", ")}`);

  const cabeceras = ["Mercado", "Acceso", "URL filtrada", "Consulta web"];
  const filas = plan.fuentes.map((f) => [
    f.nombre,
    f.soporta_directo ? "directo (HTTP)" : "navegador local / web",
    `[abrir](${f.url_busqueda})`,
    `\`${f.consulta_web}\``,
  ]);

  return [
    `### Plan de búsqueda: ${plan.producto}`,
    filtros.join(" · "),
    "",
    renderTablaMarkdown(cabeceras, filas),
  ].join("\n");
}

export interface DatosBusquedaFormateable {
  busqueda_id: string;
  producto: string;
  proveedores_activos: FuenteDatos[];
  navegador_usado: string | null;
  modo_navegador_usado: ModoNavegadorEfectivo | null;
  fuentes: ResultadoFuenteBusqueda[];
  mercados_sin_acceso_directo: Mercado[];
  analisis: AnalisisMercado;
  revision?: RevisionAgente;
  /** Mejores candidatos ya ordenados con su ref, listos para inspeccionar_lote. */
  mejores_candidatos?: CandidatoDestacado[];
  profundidad?: string;
  duracion_ms?: number;
  total_lote?: number;
  plan?: PlanBusqueda;
  aviso: string;
}

export function formatearBusqueda(
  datos: DatosBusquedaFormateable,
  formato: FormatoSalida = "json",
): string {
  if (formato === "json") {
    return JSON.stringify(
      {
        busqueda_id: datos.busqueda_id,
        producto: datos.producto,
        proveedores_activos: datos.proveedores_activos,
        navegador_usado: datos.navegador_usado,
        modo_navegador_usado: datos.modo_navegador_usado,
        mercados_sin_acceso_directo: datos.mercados_sin_acceso_directo,
        ...(datos.profundidad ? { profundidad: datos.profundidad } : {}),
        ...(datos.duracion_ms !== undefined ? { duracion_ms: datos.duracion_ms } : {}),
        fuentes: datos.fuentes,
        modalidad: datos.analisis.modalidad,
        presupuesto_eur: datos.analisis.presupuesto_eur,
        estadisticas: datos.analisis.estadisticas,
        resumen_por_mercado: datos.analisis.resumen_por_mercado,
        ...(datos.mejores_candidatos ? { mejores_candidatos: datos.mejores_candidatos } : {}),
        ...(datos.revision ? { revision_agente: datos.revision } : {}),
        ...(datos.total_lote !== undefined
          ? { anuncios_en_lote: datos.total_lote, anuncios_devueltos: datos.analisis.anuncios.length }
          : {}),
        anuncios: datos.analisis.anuncios,
        ...(datos.plan ? { plan: datos.plan } : {}),
        aviso: datos.aviso,
      },
      null,
      2,
    );
  }

  const cabeceras = [
    "Mercado",
    "Precio",
    `Precio + comisión plataforma (${datos.analisis.modalidad === "envio" ? "compra con envío" : "recogida en mano"})`,
    "Envío",
    "En persona / tienda",
    "vs mediana · percentil",
    "Relev.",
    "Ruido",
    "Título y resumen",
    "URL",
  ];
  const filas = construirFilasAnalizadas(datos.analisis.anuncios);
  const alinear = new Set([1, 2]);

  const resumenFuentes = datos.fuentes
    .map((f) => {
      if (f.estado === "ok") {
        const pet = f.peticiones !== null && f.peticiones !== undefined ? `, ${f.peticiones} pág.` : "";
        return `${f.mercado}: ${f.anuncios_count} (${f.fuente_datos ?? "ok"}${pet})`;
      }
      if (f.estado === "bloqueado") {
        return `${f.mercado}: bloqueado`;
      }
      if (f.estado === "requiere_busqueda_web") {
        return `${f.mercado}: web/url`;
      }
      return `${f.mercado}: error`;
    })
    .join(" · ");

  const navInfo = datos.navegador_usado
    ? ` · Navegador: ${datos.navegador_usado}${datos.modo_navegador_usado ? ` (${datos.modo_navegador_usado})` : ""}`
    : "";

  const lineas: string[] = [
    `### Búsqueda \`${datos.busqueda_id}\`: ${datos.producto}`,
    `Fuentes: ${resumenFuentes}${navInfo}${datos.profundidad ? ` · Profundidad: ${datos.profundidad}` : ""}${datos.duracion_ms !== undefined ? ` · ${(datos.duracion_ms / 1000).toFixed(1)} s` : ""}`,
    resumenEstadisticasLinea(datos.analisis),
    ...(datos.analisis.presupuesto_eur !== null
      ? [`Presupuesto: ${formatearEuros(datos.analisis.presupuesto_eur)} (marca estado_presupuesto; no oculta anuncios)`]
      : []),
    ...formatearComparativa(datos.analisis),
    ...formatearMejoresCandidatos(datos.mejores_candidatos),
    ...(datos.total_lote !== undefined && datos.total_lote > datos.analisis.anuncios.length
      ? [`_Mostrando ${datos.analisis.anuncios.length} de ${datos.total_lote} anuncios del lote (el resto sigue en sesión para filtrar)._`]
      : []),
    "",
    renderTablaMarkdown(cabeceras, filas, alinear),
    ...notaMilanuncios(datos.analisis),
    ...formatearRevision(datos.revision),
  ];

  const pendientes = datos.fuentes.filter((f) => f.estado !== "ok");
  if (pendientes.length > 0) {
    lineas.push("");
    lineas.push("**Mercados bloqueados o sin extracción directa (plan de respaldo):**");
    for (const f of pendientes) {
      const detalle = f.error ? ` _(${f.error})_` : "";
      lineas.push(
        `- **${f.nombre}** [${f.estado}]: [URL filtrada](${f.url_busqueda}) · \`${f.consulta_web}\`${detalle}`,
      );
    }
  }

  lineas.push("");
  lineas.push(
    `_Siguientes pasos (decides tú): si el resultado ya está claro, inspecciona los finalistas de una vez con \`inspeccionar_lote\` (refs de «Mejores candidatos») y enséñalos con \`mostrar_anuncios\`. Si ves ruido, variantes mezcladas o dudas de presupuesto, refina con \`filtrar_resultados\` / \`analizar_mercado\` (\`busqueda_ids: ["${datos.busqueda_id}"]\`) o \`comparar_anuncios\`._`,
  );

  return lineas.join("\n");
}

export function resumirInspeccionSinBase64(
  resultado: ResultadoInspeccionAnuncio,
): Record<string, unknown> {
  return {
    ok: resultado.ok,
    estado: resultado.estado,
    mercado: resultado.mercado,
    url: resultado.url,
    modo_navegador_usado: resultado.modo_navegador_usado,
    anuncio: resultado.anuncio,
    estimacion_coste: resultado.estimacion_coste,
    imagenes_adjuntas: resultado.imagenes_adjuntas.map((img) => ({
      url: img.url,
      mimeType: img.mimeType,
      bytes: img.bytes,
    })),
    imagenes_omitidas: resultado.imagenes_omitidas,
    error: resultado.error,
    latencia_ms: resultado.latencia_ms,
    ...(resultado.detalle_parcial
      ? {
          detalle_parcial: true,
          desde_cache_busqueda: resultado.desde_cache_busqueda ?? true,
          aviso_parcial: resultado.aviso_parcial ?? null,
        }
      : {}),
  };
}

function lineaPresupuesto(resultado: ResultadoInspeccionAnuncio): string[] {
  const p = resultado.presupuesto_inspeccion;
  if (!p) return [];
  const partes = Object.entries(p).map(([m, e]) => `${m} ${e.restantes}/${e.limite}`);
  return [`- Presupuesto de inspecciones (fichas en vivo que quedan en esta hora): ${partes.join(" · ")}`];
}

export function formatearInspeccion(
  resultado: ResultadoInspeccionAnuncio,
  formato: FormatoSalida = "json",
): string {
  const resumido = resumirInspeccionSinBase64(resultado);
  if (formato === "json") {
    return JSON.stringify(resumido, null, 2);
  }

  if (!resultado.ok || !resultado.anuncio) {
    return [
      `### Inspección fallida [${resultado.estado}]`,
      `- URL: ${resultado.url}`,
      ...(resultado.mercado ? [`- Mercado: ${resultado.mercado}`] : []),
      ...(resultado.modo_navegador_usado
        ? [`- Modo navegador: ${resultado.modo_navegador_usado}`]
        : []),
      `- Detalle: ${resultado.error ?? "No se pudo inspeccionar el anuncio."}`,
      `- Latencia: ${resultado.latencia_ms} ms`,
      ...lineaPresupuesto(resultado),
    ].join("\n");
  }

  const a = resultado.anuncio;
  const est = resultado.estimacion_coste;
  const envioTexto =
    a.envio_disponible === false
      ? "no disponible (solo recogida)"
      : formatearEnvioHonesto(
          a.envio_eur ?? est?.envio_confirmado_eur ?? null,
          (a.envio_eur ?? est?.envio_confirmado_eur ?? null) === null,
        );
  const comisionTexto =
    a.comisiones_eur !== null
      ? formatearEuros(a.comisiones_eur)
      : est?.comisiones_estimadas_eur !== null && est?.comisiones_estimadas_eur !== undefined
        ? est.estimado && est.comisiones_estimadas_eur > 0
          ? `~${formatearEuros(est.comisiones_estimadas_eur)}`
          : formatearEuros(est.comisiones_estimadas_eur)
        : "—";
  const lineas: string[] = [
    `### Ficha de anuncio (${a.mercado}): ${a.titulo}${resultado.detalle_parcial ? " *(datos de búsqueda)*" : ""}`,
    `- URL: ${a.url}${resultado.modo_navegador_usado ? ` · Modo navegador: ${resultado.modo_navegador_usado}` : ""}`,
    `- Precio: **${formatearEuros(a.precio_eur)}** · Envío: **${envioTexto}** · Comisión o protección al comprador: **${comisionTexto}**`,
  ];
  if (resultado.desde_cache_inspeccion) {
    lineas.push("- Nota: ficha reutilizada de una inspección de hace menos de 30 min (no gasta presupuesto).");
  }
  if (resultado.entrega) {
    const { envio, en_persona } = resultado.entrega;
    lineas.push(
      `- Con envío: ${envio.posible === false ? "no" : envio.coste_eur !== null ? `**${formatearEuros(envio.coste_eur)}**` : "pendiente"} (${envio.detalle})`,
      `- En persona / tienda: ${en_persona.posible === false ? "no" : en_persona.coste_eur !== null ? `**${formatearEuros(en_persona.coste_eur)}**` : "?"} (${en_persona.detalle})`,
    );
  }
  lineas.push(...lineaPresupuesto(resultado));
  if (resultado.detalle_parcial) {
    lineas.push(
      `- Nota: ficha parcial recuperada de la búsqueda reciente (la página individual no estuvo disponible${resultado.aviso_parcial ? `: ${resultado.aviso_parcial}` : ""}).`,
    );
  }

  const meta: string[] = [];
  if (a.reservado !== null) meta.push(`Reservado: ${a.reservado ? "SÍ" : "no"}`);
  if (a.estado) meta.push(`Estado: ${a.estado}`);
  if (a.ubicacion) meta.push(`Ubicación: ${a.ubicacion}`);
  if (a.garantia) meta.push(`Garantía: ${a.garantia}`);
  if (a.promocionado === true) meta.push("Promocionado: sí");
  if (a.fecha_publicacion) meta.push(`Publicado: ${a.fecha_publicacion}`);
  if (a.fecha_modificacion && a.fecha_modificacion !== a.fecha_publicacion) {
    meta.push(`Editado: ${a.fecha_modificacion}`);
  }
  if (a.vendedor) {
    const rep =
      a.vendedor_valoracion !== null
        ? ` (${a.vendedor_valoracion.toFixed(2)}★${a.vendedor_opiniones !== null ? ` / ${a.vendedor_opiniones} op.` : ""})`
        : "";
    meta.push(`Vendedor: ${a.vendedor}${rep}`);
  }
  if (typeof a.vistas === "number") meta.push(`Vistas: ${a.vistas}`);
  if (typeof a.favoritos === "number") meta.push(`Favoritos: ${a.favoritos}`);
  if (meta.length > 0) lineas.push(`- ${meta.join(" · ")}`);


  if (est?.nota) {
    lineas.push(`- Coste plataforma: _${est.nota}_`);
  }

  if (a.descripcion) {
    lineas.push("", "**Descripción:**", a.descripcion);
  }

  if (a.imagenes.length > 0) {
    const kbTotal = Math.round(
      resultado.imagenes_adjuntas.reduce((acc, i) => acc + i.bytes, 0) / 1024,
    );
    lineas.push(
      "",
      `- Fotos detectadas: ${a.imagenes.length} · Adjuntas: ${resultado.imagenes_adjuntas.length}${resultado.imagenes_adjuntas.length > 0 ? ` (${kbTotal} KB)` : ""}`,
    );
    if (resultado.imagenes_omitidas.length > 0) {
      lineas.push(
        `- Fotos omitidas (${resultado.imagenes_omitidas.length}): ${resultado.imagenes_omitidas
          .slice(0, 3)
          .map((o) => o.motivo)
          .join("; ")}`,
      );
    }
  }

  return lineas.join("\n");
}

/** Lote de inspecciones sin los datos base64 de las fotos (para JSON y `structuredContent`). */
export function resumirInspeccionLoteSinBase64(
  lote: ResultadoInspeccionLote,
): Record<string, unknown> {
  return {
    ok: lote.ok,
    total_objetivos: lote.total_objetivos,
    inspeccionados_ok: lote.inspeccionados_ok,
    duplicados_omitidos: lote.duplicados_omitidos,
    grupos: lote.grupos,
    modo_navegador_lote: lote.modo_navegador_lote,
    imagenes: lote.imagenes,
    navegador: lote.navegador,
    presupuesto_inspeccion: lote.presupuesto_inspeccion,
    tiempo_agotado: lote.tiempo_agotado,
    latencia_ms: lote.latencia_ms,
    resultados: lote.resultados.map((r) => ({
      objetivo: r.objetivo,
      ...resumirInspeccionSinBase64(r),
    })),
  };
}

export function formatearInspeccionLote(
  lote: ResultadoInspeccionLote,
  formato: FormatoSalida = "json",
): string {
  if (formato === "json") {
    return JSON.stringify(resumirInspeccionLoteSinBase64(lote), null, 2);
  }
  const mercados = lote.grupos
    .map((g) => `${g.mercado ?? "?"} ×${g.objetivos}`)
    .join(" · ");
  const cabecera: string[] = [
    `## Inspección de ${lote.total_objetivos} finalistas (${lote.inspeccionados_ok} ok)`,
    `- Mercados en paralelo (en serie dentro de cada uno): ${mercados}`,
    `- Duración: ${lote.latencia_ms} ms${lote.modo_navegador_lote ? ` · Modo navegador: ${lote.modo_navegador_lote}` : ""} · Navegador compartido: ${lote.navegador.arranques} arranque(s), ${lote.navegador.reutilizaciones} reutilización(es)`,
  ];
  if (lote.duplicados_omitidos.length > 0) {
    cabecera.push(`- Repetidos omitidos: ${lote.duplicados_omitidos.join(", ")}`);
  }
  if (lote.imagenes.solicitadas) {
    cabecera.push(
      `- Fotos: ${lote.imagenes.adjuntas} adjuntas (${Math.round(lote.imagenes.total_bytes_binarios / 1024)} KB de ${Math.round(lote.imagenes.tope_bytes_binarios / 1024)} KB del lote)${lote.imagenes.omitidas_por_cupo > 0 ? ` · ${lote.imagenes.omitidas_por_cupo} omitidas por el cupo` : ""}`,
    );
  }
  if (lote.tiempo_agotado) {
    cabecera.push("- Aviso: se agotó el tiempo del lote; alguna ficha no se abrió (ver abajo).");
  }
  const partes = Object.entries(lote.presupuesto_inspeccion).map(
    ([m, e]) => `${m} ${e.restantes}/${e.limite}`,
  );
  cabecera.push(`- Presupuesto de inspecciones (fichas en vivo que quedan en esta hora): ${partes.join(" · ")}`);

  const fichas = lote.resultados.map((r) => {
    // El presupuesto ya va en la cabecera: no se repite en cada ficha.
    const md = formatearInspeccion({ ...r, presupuesto_inspeccion: undefined }, "markdown");
    return `#### ${r.objetivo}\n${md}`;
  });
  return [cabecera.join("\n"), ...fichas].join("\n\n");
}

export function formatearAnalisis(
  analisis: AnalisisMercado,
  formato: FormatoSalida = "json",
  meta?: {
    busqueda_ids?: string[];
    lotes_no_encontrados?: string[];
    revision?: RevisionAgente;
  },
): string {
  if (formato === "json") {
    return JSON.stringify(
      {
        ...(meta?.busqueda_ids ? { busqueda_ids: meta.busqueda_ids } : {}),
        ...(meta?.lotes_no_encontrados?.length
          ? { lotes_no_encontrados: meta.lotes_no_encontrados }
          : {}),
        ...analisis,
        ...(meta?.revision ? { revision_agente: meta.revision } : {}),
      },
      null,
      2,
    );
  }

  const cabeceras = [
    "Mercado",
    "Precio",
    `Precio + comisión plataforma (${analisis.modalidad === "envio" ? "compra con envío" : "recogida en mano"})`,
    "Envío",
    "En persona / tienda",
    "vs mediana · percentil",
    "Relev.",
    "Ruido",
    "Título y resumen",
    "URL",
  ];
  const filas = construirFilasAnalizadas(analisis.anuncios);
  const alinear = new Set([1, 2]);

  const titulo = [
    "Análisis de mercado",
    analisis.producto ? `: ${analisis.producto}` : "",
    meta?.busqueda_ids?.length ? ` (${meta.busqueda_ids.join(", ")})` : "",
  ].join("");

  const detalles: string[] = [resumenEstadisticasLinea(analisis)];
  const extras: string[] = [];
  if (analisis.presupuesto_eur !== null) {
    extras.push(`Presupuesto: ${formatearEuros(analisis.presupuesto_eur)}`);
  }
  if (analisis.precio_nuevo_eur !== null) {
    extras.push(`Precio nuevo ref.: ${formatearEuros(analisis.precio_nuevo_eur)}`);
  }
  if (analisis.inclusiones_agente) {
    const inc = analisis.inclusiones_agente;
    const activos = [
      inc.incluir_subastas ? "subastas" : "",
      inc.incluir_reservados ? "reservados" : "",
      inc.incluir_solo_recogida ? "solo recogida" : "",
    ].filter(Boolean);
    extras.push(`Incluidos por petición: ${activos.join(", ")}`);
  }
  if (extras.length > 0) detalles.push(extras.join(" · "));
  if (meta?.lotes_no_encontrados?.length) {
    detalles.push(`Lotes no encontrados: ${meta.lotes_no_encontrados.join(", ")}`);
  }

  return [
    `### ${titulo}`,
    ...detalles,
    ...formatearComparativa(analisis),
    "",
    renderTablaMarkdown(cabeceras, filas, alinear),
    ...notaMilanuncios(analisis),
    ...formatearRevision(meta?.revision),
  ].join("\n");
}

export function formatearFiltrado(
  filtrado: ResultadoFiltrado,
  analisis: AnalisisMercado,
  formato: FormatoSalida = "json",
  revision?: RevisionAgente,
): string {
  if (formato === "json") {
    return JSON.stringify(
      {
        busqueda_ids: filtrado.busqueda_ids,
        lotes_no_encontrados: filtrado.lotes_no_encontrados,
        producto: filtrado.producto,
        total_antes: filtrado.total_antes,
        total_despues: filtrado.total_despues,
        descartados_ocultos: filtrado.descartados_ocultos,
        ocultos_por_relevancia: filtrado.ocultos_por_relevancia,
        estadisticas: analisis.estadisticas,
        ...(revision ? { revision_agente: revision } : {}),
        anuncios: analisis.anuncios,
      },
      null,
      2,
    );
  }

  const cabeceras = [
    "Mercado",
    "Precio",
    `Precio + comisión plataforma (${analisis.modalidad === "envio" ? "compra con envío" : "recogida en mano"})`,
    "Envío",
    "En persona / tienda",
    "vs mediana · percentil",
    "Relev.",
    "Ruido",
    "Título y resumen",
    "URL",
  ];
  const filas = construirFilasAnalizadas(analisis.anuncios);
  const alinear = new Set([1, 2]);

  const resumen = [
    `Lotes: ${filtrado.busqueda_ids.join(", ") || "—"}`,
    `Resultados: ${filtrado.total_despues} de ${filtrado.total_antes}`,
    ...(filtrado.descartados_ocultos > 0
      ? [`Descartados ocultos: ${filtrado.descartados_ocultos}`]
      : []),
    ...(filtrado.ocultos_por_relevancia > 0
      ? [`Ocultos por relevancia < ${filtrado.relevancia_minima}: ${filtrado.ocultos_por_relevancia}`]
      : []),
  ].join(" · ");

  const lineas = [
    `### Resultados filtrados${filtrado.producto ? `: ${filtrado.producto}` : ""}`,
    resumen,
    resumenEstadisticasLinea(analisis),
    ...formatearComparativa(analisis),
    "",
    renderTablaMarkdown(cabeceras, filas, alinear),
    ...notaMilanuncios(analisis),
    ...formatearRevision(revision),
  ];

  if (filtrado.lotes_no_encontrados.length > 0) {
    lineas.push("");
    lineas.push(`Aviso: lotes no encontrados: ${filtrado.lotes_no_encontrados.join(", ")}`);
  }

  return lineas.join("\n");
}

function construirFilasComparacion(anuncios: AnuncioComparado[]): string[][] {
  return anuncios.map((a) => {
    const envio = formatearEnvioHonesto(
      a.envio_confirmado_eur,
      a.envio_pendiente_confirmar,
    );
    const comision =
      a.comisiones_eur !== null
        ? formatearEuros(a.comisiones_eur)
        : a.sobrecoste_plataforma_estimado_eur !== null
          ? `~${formatearEuros(a.sobrecoste_plataforma_estimado_eur)}`
          : "—";
    const artMasCom =
      a.coste_con_comision_estimada_eur !== null
        ? formatearEuros(a.coste_con_comision_estimada_eur)
        : "—";
    const totalConfirmado = formatearEuros(a.coste_total_eur);
    const presupuesto =
      a.estado_presupuesto === "por_confirmar" &&
      a.estado_presupuesto_estimado === "fuera"
        ? "fuera (est.)"
        : (a.estado_presupuesto ?? a.estado_presupuesto_estimado ?? "—");
    const ahorro =
      a.ahorro_eur !== null
        ? formatearEuros(a.ahorro_eur)
        : a.ahorro_estimado_eur !== null
          ? `~${formatearEuros(a.ahorro_estimado_eur)}`
          : "—";

    return [
      a.mercado ?? "—",
      formatearEuros(a.precio_eur),
      comision,
      artMasCom,
      envio,
      totalConfirmado,
      presupuesto,
      ahorro,
      `${a.es_subasta ? "[SUBASTA] " : ""}${truncar(a.titulo, 48)}`,
      `[ver](${a.url})`,
    ];
  });
}

export function formatearComparacion(
  resultado: ResultadoComparacion,
  formato: FormatoSalida = "json",
): string {
  if (formato === "json") {
    return JSON.stringify(resultado, null, 2);
  }

  const cabeceras = [
    "Mercado",
    "Precio",
    "Comisión",
    "Precio + comisión plataforma",
    "Envío",
    "Total conf.",
    "Presup.",
    "Ahorro",
    "Título",
    "URL",
  ];
  const filas = construirFilasComparacion(resultado.anuncios);
  const alinear = new Set([1, 2, 3, 5, 7]);

  const meta: string[] = [`Modalidad: ${resultado.modalidad}`];
  if (resultado.presupuesto_eur !== null) {
    meta.push(`Presupuesto: ${formatearEuros(resultado.presupuesto_eur)}`);
  }
  if (resultado.precio_nuevo_eur !== null) {
    meta.push(`Ref. nuevo: ${formatearEuros(resultado.precio_nuevo_eur)}`);
  }

  return [
    "### Comparación de anuncios",
    meta.join(" · "),
    "",
    renderTablaMarkdown(cabeceras, filas, alinear),
    "",
    "_Nota: los gastos de envío nunca se inventan; cuando figuran como `pendiente`, confirma el envío real en la ficha con `inspeccionar_anuncio`._",
    ...(resultado.modalidad === "envio" &&
    resultado.anuncios.some((a) => a.mercado === "milanuncios")
      ? [NOTA_MILANUNCIOS_EXPRESS]
      : []),
  ].join("\n");
}

export function formatearEstimacion(
  est: EstimacionCostePlataforma,
  formato: FormatoSalida = "json",
): string {
  if (formato === "json") {
    return JSON.stringify(est, null, 2);
  }

  const cabeceras = [
    "Mercado",
    "Modalidad",
    "Precio",
    "Comisión est.",
    "Precio + comisión plataforma",
    "Envío",
    "Total conf.",
  ];
  const filas = [
    [
      est.mercado,
      est.modalidad,
      formatearEuros(est.precio_eur),
      formatearEuros(est.comisiones_estimadas_eur),
      formatearEuros(est.coste_articulo_mas_comision_eur),
      formatearEnvioHonesto(est.envio_confirmado_eur, est.envio_pendiente_confirmar),
      formatearEuros(est.total_estimado_eur),
    ],
  ];
  const alinear = new Set([2, 3, 4, 6]);

  return [
    `### Estimación de plataforma: ${est.mercado} (${est.modalidad})`,
    "",
    renderTablaMarkdown(cabeceras, filas, alinear),
    "",
    `_${est.nota}_`,
  ].join("\n");
}

export function formatearSalud(
  salud: EstadoSaludFuentes,
  sesion: ListarLotesResultado,
  formato: FormatoSalida = "json",
): string {
  if (formato === "json") {
    return JSON.stringify({ salud, sesion }, null, 2);
  }

  const cabDirectas = ["Fuente directa", "Estado", "HTTP", "Anuncios", "Latencia", "Detalle"];
  const filasDirectas = salud.directas.map((d) => [
    d.nombre,
    d.ok ? "OK" : "ERROR",
    d.http_status !== null ? String(d.http_status) : "—",
    String(d.anuncios_detectados),
    `${d.latencia_ms} ms`,
    d.error ?? "operativo",
  ]);

  const cabMercados = ["Mercado", "Nombre", "Modo"];
  const filasMercados = salud.mercados.map((m) => [
    m.mercado,
    m.nombre,
    m.modo === "directo" ? "directo (HTML público)" : "navegador local / web",
  ]);

  const navTxt = salud.navegador_sistema.disponible
    ? `${salud.navegador_sistema.navegador ?? "disponible"} (\`${salud.navegador_sistema.ejecutable}\`)${salud.modo_navegador_usado ? ` · modo efectivo: \`${salud.modo_navegador_usado}\`` : ""}`
    : "no detectado (opcional: instala Chrome/Edge o define MERCADILLO_BROWSER_PATH)";

  const searxTxt = salud.proveedores_opcionales.searxng.configurado
    ? `configurado (${salud.proveedores_opcionales.searxng.url})`
    : "no configurado (opcional: SEARXNG_URL)";

  const lineas: string[] = [
    "### Estado de fuentes (Mercadillo)",
    "",
    renderTablaMarkdown(cabDirectas, filasDirectas, new Set([2, 3, 4])),
    "",
    `- Navegador del sistema: ${navTxt}`,
    `- SearXNG opcional: ${searxTxt}`,
    "",
    renderTablaMarkdown(cabMercados, filasMercados),
    "",
    `Sesión (TTL 24 h · \`${sesion.ruta_sesion}\`): ${sesion.lotes.length} lote(s) activo(s), ${sesion.descartados.length} descartado(s).`,
  ];

  if (sesion.lotes.length > 0) {
    lineas.push(
      `Lotes recientes: ${sesion.lotes
        .map((l) => `${l.id} (${l.producto}: ${l.total_anuncios})`)
        .join(", ")}`,
    );
  }

  lineas.push(
    "",
    "> Si Mercadillo te resulta útil, una ⭐ en https://github.com/estebansuero/mercadillo ayuda mucho al proyecto.",
  );

  return lineas.join("\n");
}

export function formatearSesion(
  sesion: ListarLotesResultado,
  formato: FormatoSalida = "json",
): string {
  if (formato === "json") {
    return JSON.stringify(sesion, null, 2);
  }

  const cabeceras = ["ID", "Producto", "Mercados", "Anuncios", "Creado", "Expira"];
  const filas = sesion.lotes.map((l) => [
    l.id,
    truncar(l.producto, 36),
    l.mercados.join(", ") || "—",
    String(l.total_anuncios),
    l.creado_en.slice(0, 19).replace("T", " "),
    l.expira_en.slice(0, 19).replace("T", " "),
  ]);

  return [
    "### Sesión actual (TTL 24 h)",
    `Archivo: \`${sesion.ruta_sesion}\` · Descartados: ${sesion.descartados.length}`,
    "",
    sesion.lotes.length > 0
      ? renderTablaMarkdown(cabeceras, filas, new Set([3]))
      : "_No hay lotes activos en la sesión._",
  ].join("\n");
}
