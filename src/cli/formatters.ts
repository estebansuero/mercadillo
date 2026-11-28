import type {
  AnalisisMercado,
  AnuncioAnalizado,
  AnuncioComparado,
  EstimacionCostePlataforma,
  EtiquetaPrecio,
  FuenteDatos,
  ListarLotesResultado,
  Mercado,
  ResultadoComparacion,
  ResultadoFiltrado,
} from "../core/index.js";
import type {
  EstadoSaludFuentes,
  ModoNavegadorEfectivo,
  PlanBusqueda,
  ResultadoFuenteBusqueda,
  ResultadoInspeccionAnuncio,
} from "../markets/index.js";

export const FORMATOS_SALIDA = ["json", "markdown"] as const;
export type FormatoSalida = (typeof FORMATOS_SALIDA)[number];

const ETIQUETAS_LEGIBLES: Record<EtiquetaPrecio, string> = {
  chollo: "CHOLLO",
  buen_precio: "buen precio",
  en_mercado: "en mercado",
  caro: "caro",
  sospechoso: "SOSPECHOSO",
  sin_precio: "sin precio",
};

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

export function formatearEtiqueta(etiqueta: EtiquetaPrecio): string {
  return ETIQUETAS_LEGIBLES[etiqueta] ?? etiqueta;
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
    `Mediana: ${formatearEuros(e.mediana_eur)}`,
    `P25: ${formatearEuros(e.p25_eur)}`,
    `Mín: ${formatearEuros(e.min_eur)}`,
    `Máx: ${formatearEuros(e.max_eur)}`,
  ];
  if (e.posible_ruido > 0) {
    partes.push(
      `Ruido: ${e.posible_ruido}${e.ruido_filtrado > 0 ? ` (${e.ruido_filtrado} ocultos)` : ""}`,
    );
  }
  return partes.join(" · ");
}

function construirFilasAnalizadas(anuncios: AnuncioAnalizado[]): string[][] {
  return anuncios.map((a) => {
    const etiqueta =
      a.desviacion_pct !== null
        ? `${formatearEtiqueta(a.etiqueta)} (${formatearDesviacion(a.desviacion_pct)})`
        : formatearEtiqueta(a.etiqueta);
    const ruido = a.posible_ruido
      ? `sí (${a.motivos_ruido.slice(0, 2).join(", ")})`
      : "no";
    const flags: string[] = [];
    if (a.reservado === true) flags.push("[RESERVADO]");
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
      formatearEnvioHonesto(a.envio_confirmado_eur, a.envio_pendiente_confirmar),
      etiqueta,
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
        fuentes: datos.fuentes,
        estadisticas: datos.analisis.estadisticas,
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
    `Art.+Com. (${datos.analisis.modalidad})`,
    "Envío",
    "Etiqueta",
    "Ruido",
    "Título y resumen",
    "URL",
  ];
  const filas = construirFilasAnalizadas(datos.analisis.anuncios);
  const alinear = new Set([1, 2]);

  const resumenFuentes = datos.fuentes
    .map((f) => {
      if (f.estado === "ok") {
        return `${f.mercado}: ${f.anuncios_count} (${f.fuente_datos ?? "ok"})`;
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
    `Fuentes: ${resumenFuentes}${navInfo}`,
    resumenEstadisticasLinea(datos.analisis),
    "",
    renderTablaMarkdown(cabeceras, filas, alinear),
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
    `_Paso siguiente: refina al instante con \`filtrar_resultados\` (\`busqueda_ids: ["${datos.busqueda_id}"]\`) e inspecciona los 3-5 finalistas con \`inspeccionar_anuncio\` para confirmar envío real y detalles._`,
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
    senales_descripcion: resultado.senales_descripcion,
    imagenes_adjuntas: resultado.imagenes_adjuntas.map((img) => ({
      url: img.url,
      mimeType: img.mimeType,
      bytes: img.bytes,
    })),
    imagenes_omitidas: resultado.imagenes_omitidas,
    error: resultado.error,
    latencia_ms: resultado.latencia_ms,
  };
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
    ].join("\n");
  }

  const a = resultado.anuncio;
  const est = resultado.estimacion_coste;
  const lineas: string[] = [
    `### Ficha de anuncio (${a.mercado}): ${a.titulo}`,
    `- URL: ${a.url}${resultado.modo_navegador_usado ? ` · Modo navegador: ${resultado.modo_navegador_usado}` : ""}`,
    `- Precio: **${formatearEuros(a.precio_eur)}** · Envío: **${formatearEnvioHonesto(a.envio_eur ?? est?.envio_confirmado_eur ?? null, (a.envio_eur ?? est?.envio_confirmado_eur ?? null) === null)}** · Comisión: **${a.comisiones_eur !== null ? formatearEuros(a.comisiones_eur) : est?.comisiones_estimadas_eur !== null && est?.comisiones_estimadas_eur !== undefined ? `~${formatearEuros(est.comisiones_estimadas_eur)}` : "—"}**`,
  ];

  const meta: string[] = [];
  if (a.reservado !== null) meta.push(`Reservado: ${a.reservado ? "SÍ" : "no"}`);
  if (a.estado) meta.push(`Estado: ${a.estado}`);
  if (a.ubicacion) meta.push(`Ubicación: ${a.ubicacion}`);
  if (a.garantia) meta.push(`Garantía: ${a.garantia}`);
  if (a.vendedor) {
    const rep =
      a.vendedor_valoracion !== null
        ? ` (${a.vendedor_valoracion.toFixed(2)}★${a.vendedor_opiniones !== null ? ` / ${a.vendedor_opiniones} op.` : ""})`
        : "";
    meta.push(`Vendedor: ${a.vendedor}${rep}`);
  }
  if (meta.length > 0) lineas.push(`- ${meta.join(" · ")}`);

  if (resultado.senales_descripcion.length > 0) {
    lineas.push(`- Señales detectadas: ${resultado.senales_descripcion.join(" · ")}`);
  }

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

export function formatearAnalisis(
  analisis: AnalisisMercado,
  formato: FormatoSalida = "json",
  meta?: { busqueda_ids?: string[]; lotes_no_encontrados?: string[] },
): string {
  if (formato === "json") {
    return JSON.stringify(
      {
        ...(meta?.busqueda_ids ? { busqueda_ids: meta.busqueda_ids } : {}),
        ...(meta?.lotes_no_encontrados?.length
          ? { lotes_no_encontrados: meta.lotes_no_encontrados }
          : {}),
        ...analisis,
      },
      null,
      2,
    );
  }

  const cabeceras = [
    "Mercado",
    "Precio",
    `Art.+Com. (${analisis.modalidad})`,
    "Envío",
    "Etiqueta",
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
  if (extras.length > 0) detalles.push(extras.join(" · "));
  if (meta?.lotes_no_encontrados?.length) {
    detalles.push(`Lotes no encontrados: ${meta.lotes_no_encontrados.join(", ")}`);
  }

  return [
    `### ${titulo}`,
    ...detalles,
    "",
    renderTablaMarkdown(cabeceras, filas, alinear),
  ].join("\n");
}

export function formatearFiltrado(
  filtrado: ResultadoFiltrado,
  analisis: AnalisisMercado,
  formato: FormatoSalida = "json",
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
        estadisticas: analisis.estadisticas,
        anuncios: analisis.anuncios,
      },
      null,
      2,
    );
  }

  const cabeceras = [
    "Mercado",
    "Precio",
    `Art.+Com. (${analisis.modalidad})`,
    "Envío",
    "Etiqueta",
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
  ].join(" · ");

  const lineas = [
    `### Resultados filtrados${filtrado.producto ? `: ${filtrado.producto}` : ""}`,
    resumen,
    resumenEstadisticasLinea(analisis),
    "",
    renderTablaMarkdown(cabeceras, filas, alinear),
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
      a.estado_presupuesto ?? a.estado_presupuesto_estimado ?? "—";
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
      truncar(a.titulo, 48),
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
    "Art.+Com.",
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
    "Art.+Com.",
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
