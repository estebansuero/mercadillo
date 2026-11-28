import {
  aCentimos,
  calcularCosteEfectivo,
  desdeCentimos,
  redondearEuros,
} from "./fees.js";
import type { EtiquetaPrecio, Listing, ModalidadCompra } from "./schema.js";

/**
 * Familias de defecto/piezas: si el usuario busca cualquier variante de una familia
 * (p. ej. "roto" o "repuesto"), queda exenta toda la familia (singular/plural/género).
 */
const FAMILIAS_RUIDO_DEFECTO: readonly (readonly string[])[] = [
  ["caja vacia", "solo caja"],
  ["roto", "rota", "rotos", "rotas"],
  ["para piezas", "despiece"],
  ["repuesto", "repuestos"],
  ["averiado", "averiada", "averiados", "averiadas"],
  ["no enciende"],
  ["no funciona"],
  ["defectuoso", "defectuosa", "defectuosos", "defectuosas"],
];

/**
 * Familias de accesorios: indican ruido cuando describen el artículo principal,
 * pero no cuando el usuario busca una variante de esa familia ni cuando aparecen
 * como extra incluido ("Kindle con funda", "funda incluida", "cargador incluido").
 */
const FAMILIAS_RUIDO_ACCESORIO: readonly (readonly string[])[] = [
  ["funda", "fundas"],
  ["carcasa", "carcasas"],
  ["cristal templado"],
  ["protector", "protectores"],
  ["cargador", "cargadores"],
  ["cable", "cables"],
  ["manual", "manuales"],
];

export const PALABRAS_RUIDO_DEFECTO = FAMILIAS_RUIDO_DEFECTO.flat();
export const PALABRAS_RUIDO_ACCESORIO = FAMILIAS_RUIDO_ACCESORIO.flat();
export const PALABRAS_RUIDO = [
  ...PALABRAS_RUIDO_ACCESORIO,
  ...PALABRAS_RUIDO_DEFECTO,
];

export function normalizarTexto(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/\p{Mark}+/gu, "")
    .toLowerCase()
    .replace(/[^\p{Letter}\p{Number}+]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function escaparRegex(texto: string): string {
  return texto.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function contieneTermino(
  textoNormalizado: string,
  terminoNormalizado: string,
): boolean {
  if (!terminoNormalizado) return false;
  const patron = new RegExp(
    `(?:^|\\s)${escaparRegex(terminoNormalizado)}(?:$|\\s)`,
  );
  return patron.test(textoNormalizado);
}

/**
 * Detecta si un accesorio se menciona únicamente como extra incluido junto al producto
 * (p. ej. "Kindle Paperwhite con funda y cargador", "Switch + funda",
 * "Kindle Paperwhite funda incluida", "iPhone 13 cargador incluido", "con caja").
 */
function esAccesorioComoExtra(
  tituloNormalizado: string,
  terminoNormalizado: string,
): boolean {
  const esc = escaparRegex(terminoNormalizado);
  // Si el título empieza directamente con el accesorio, es casi seguro que se vende el accesorio.
  if (new RegExp(`^${esc}(?:$|\\s)`).test(tituloNormalizado)) {
    return false;
  }
  // Precedido por "con", "incluye", "incluyendo", "mas", "+" (o encadenado con "y" tras ellos).
  const patronPrefijo = new RegExp(
    `(?:^|\\s)(?:con|incluye|incluyendo|mas|\\+)(?:\\s+[a-z0-9]+){0,3}\\s+(?:y\\s+)?${esc}(?:$|\\s)`,
  );
  if (patronPrefijo.test(tituloNormalizado)) {
    return true;
  }
  // Seguido por "incluida/incluido/incluidas/incluidos", "de regalo", "puesto/puesta", "extra".
  const patronSufijo = new RegExp(
    `\\s${esc}(?:\\s+(?:original|oficial|de\\s+cuero|de\\s+silicona))?\\s+(?:incluid[oa]s?|de\\s+regalo|puest[oa]s?|extra)(?:$|\\s)`,
  );
  return patronSufijo.test(tituloNormalizado);
}

export interface DeteccionRuido {
  es_ruido: boolean;
  motivos: string[];
}

export function detectarRuido(
  titulo: string,
  producto?: string,
  excluirExtra?: string[],
): DeteccionRuido {
  const tituloNorm = normalizarTexto(titulo);
  const productoNorm = producto ? normalizarTexto(producto) : "";
  const motivos: string[] = [];

  if (excluirExtra?.length) {
    for (const raw of excluirExtra) {
      const term = normalizarTexto(raw);
      if (term && contieneTermino(tituloNorm, term)) {
        motivos.push(raw);
      }
    }
  }

  for (const familia of FAMILIAS_RUIDO_DEFECTO) {
    if (productoNorm && familia.some((v) => contieneTermino(productoNorm, v))) {
      continue;
    }
    for (const palabra of familia) {
      if (contieneTermino(tituloNorm, palabra)) {
        motivos.push(palabra);
      }
    }
  }

  for (const familia of FAMILIAS_RUIDO_ACCESORIO) {
    if (productoNorm && familia.some((v) => contieneTermino(productoNorm, v))) {
      continue;
    }
    for (const palabra of familia) {
      if (
        contieneTermino(tituloNorm, palabra) &&
        !esAccesorioComoExtra(tituloNorm, palabra)
      ) {
        motivos.push(palabra);
      }
    }
  }

  return {
    es_ruido: motivos.length > 0,
    motivos: Array.from(new Set(motivos)),
  };
}

export function esPosibleRuido(
  titulo: string,
  producto?: string,
  excluirExtra?: string[],
): boolean {
  return detectarRuido(titulo, producto, excluirExtra).es_ruido;
}

function calcularPercentil(ordenados: number[], p: number): number {
  if (ordenados.length === 0) return 0;
  if (ordenados.length === 1) return redondearEuros(ordenados[0]);
  const indice = (ordenados.length - 1) * p;
  const bajo = Math.floor(indice);
  const alto = Math.ceil(indice);
  if (bajo === alto) return redondearEuros(ordenados[bajo]);
  const peso = indice - bajo;
  return redondearEuros(
    ordenados[bajo] + (ordenados[alto] - ordenados[bajo]) * peso,
  );
}

function clasificarPrecio(
  precio: number | null,
  mediana: number | null,
  muestraValida: number,
): { etiqueta: EtiquetaPrecio; desviacion_pct: number | null } {
  if (precio === null) {
    return { etiqueta: "sin_precio", desviacion_pct: null };
  }
  if (mediana === null || mediana <= 0 || muestraValida < 2) {
    return { etiqueta: "en_mercado", desviacion_pct: null };
  }

  const ratio = precio / mediana;
  const desviacion_pct = Math.round((ratio - 1) * 1000) / 10;

  // Exige al menos 4 anuncios válidos para marcar sospechoso (<45% de la mediana).
  if (muestraValida >= 4 && ratio < 0.45) {
    return { etiqueta: "sospechoso", desviacion_pct };
  }
  if (ratio <= 0.8) {
    return { etiqueta: "chollo", desviacion_pct };
  }
  if (ratio <= 0.95) {
    return { etiqueta: "buen_precio", desviacion_pct };
  }
  if (ratio <= 1.15) {
    return { etiqueta: "en_mercado", desviacion_pct };
  }
  return { etiqueta: "caro", desviacion_pct };
}

export interface AnalizarMercadoOpciones {
  producto?: string;
  presupuesto_eur?: number;
  precio_nuevo_eur?: number;
  excluir_ruido?: boolean;
  excluir?: string[];
  modalidad?: ModalidadCompra;
}

export interface AnuncioAnalizado extends Listing {
  etiqueta: EtiquetaPrecio;
  desviacion_pct: number | null;
  posible_ruido: boolean;
  motivos_ruido: string[];
  sobrecoste_plataforma_estimado_eur: number | null;
  coste_articulo_mas_comision_eur: number | null;
  envio_confirmado_eur: number | null;
  envio_pendiente_confirmar: boolean;
  coste_estimado_eur: number | null;
  coste_es_estimado: boolean;
  dentro_presupuesto: boolean | null;
  ahorro_vs_nuevo_eur: number | null;
}

export interface EstadisticasMercado {
  total_anuncios: number;
  muestra_valida: number;
  sin_precio: number;
  posible_ruido: number;
  ruido_filtrado: number;
  min_eur: number | null;
  p25_eur: number | null;
  mediana_eur: number | null;
  p75_eur: number | null;
  max_eur: number | null;
  media_eur: number | null;
}

export interface AnalisisMercado {
  producto: string | null;
  modalidad: ModalidadCompra;
  presupuesto_eur: number | null;
  precio_nuevo_eur: number | null;
  estadisticas: EstadisticasMercado;
  anuncios: AnuncioAnalizado[];
}

export function analizarMercado(
  listings: Listing[],
  opts: AnalizarMercadoOpciones = {},
): AnalisisMercado {
  const modalidad: ModalidadCompra = opts.modalidad ?? "envio";
  const excluirRuido = opts.excluir_ruido ?? false;
  const presupuestoCents =
    opts.presupuesto_eur !== undefined ? aCentimos(opts.presupuesto_eur) : null;
  const precioNuevoCents =
    opts.precio_nuevo_eur !== undefined ? aCentimos(opts.precio_nuevo_eur) : null;

  const evaluados = listings.map((anuncio) => {
    const ruido = detectarRuido(anuncio.titulo, opts.producto, opts.excluir);
    return { anuncio, ruido };
  });

  // Estadísticas siempre sobre precio_eur limpio (sin inventar envíos).
  const preciosValidos = evaluados
    .filter((item) => !item.ruido.es_ruido && item.anuncio.precio_eur !== null)
    .map((item) => item.anuncio.precio_eur as number)
    .sort((a, b) => a - b);

  const muestraValida = preciosValidos.length;
  const mediana =
    muestraValida > 0 ? calcularPercentil(preciosValidos, 0.5) : null;
  const p25 =
    muestraValida > 0 ? calcularPercentil(preciosValidos, 0.25) : null;
  const p75 =
    muestraValida > 0 ? calcularPercentil(preciosValidos, 0.75) : null;
  const min = muestraValida > 0 ? redondearEuros(preciosValidos[0]) : null;
  const max =
    muestraValida > 0
      ? redondearEuros(preciosValidos[preciosValidos.length - 1])
      : null;
  const media =
    muestraValida > 0
      ? desdeCentimos(
          Math.round(
            preciosValidos.reduce((acc, p) => acc + aCentimos(p), 0) /
              muestraValida,
          ),
        )
      : null;

  let totalSinPrecio = 0;
  let totalRuido = 0;
  let ruidoFiltrado = 0;
  const resultados: AnuncioAnalizado[] = [];

  for (const { anuncio, ruido } of evaluados) {
    if (anuncio.precio_eur === null) totalSinPrecio += 1;
    if (ruido.es_ruido) {
      totalRuido += 1;
      if (excluirRuido) {
        ruidoFiltrado += 1;
        continue;
      }
    }

    const { etiqueta, desviacion_pct } = clasificarPrecio(
      anuncio.precio_eur,
      mediana,
      muestraValida,
    );
    const coste = calcularCosteEfectivo(anuncio, modalidad);
    const referenciaCoste =
      coste.coste_estimado_eur ??
      coste.coste_articulo_mas_comision_eur ??
      anuncio.precio_eur;

    const dentroPresupuesto =
      presupuestoCents === null || referenciaCoste === null
        ? null
        : aCentimos(referenciaCoste) <= presupuestoCents;

    const ahorroVsNuevo =
      precioNuevoCents !== null && referenciaCoste !== null
        ? desdeCentimos(precioNuevoCents - aCentimos(referenciaCoste))
        : null;

    resultados.push({
      ...anuncio,
      etiqueta,
      desviacion_pct,
      posible_ruido: ruido.es_ruido,
      motivos_ruido: ruido.motivos,
      sobrecoste_plataforma_estimado_eur:
        coste.sobrecoste_plataforma_estimado_eur,
      coste_articulo_mas_comision_eur: coste.coste_articulo_mas_comision_eur,
      envio_confirmado_eur: coste.envio_confirmado_eur,
      envio_pendiente_confirmar: coste.envio_pendiente_confirmar,
      coste_estimado_eur: coste.coste_estimado_eur,
      coste_es_estimado: coste.estimado,
      dentro_presupuesto: dentroPresupuesto,
      ahorro_vs_nuevo_eur: ahorroVsNuevo,
    });
  }

  // Ordena: primero no-ruido, luego con precio, luego menor coste artículo+comisión.
  resultados.sort((a, b) => {
    const porRuido = Number(a.posible_ruido) - Number(b.posible_ruido);
    if (porRuido !== 0) return porRuido;
    const porPrecio =
      Number(a.precio_eur === null) - Number(b.precio_eur === null);
    if (porPrecio !== 0) return porPrecio;
    const costeA =
      a.coste_estimado_eur ??
      a.coste_articulo_mas_comision_eur ??
      a.precio_eur ??
      Infinity;
    const costeB =
      b.coste_estimado_eur ??
      b.coste_articulo_mas_comision_eur ??
      b.precio_eur ??
      Infinity;
    return costeA - costeB;
  });

  return {
    producto: opts.producto ?? null,
    modalidad,
    presupuesto_eur: opts.presupuesto_eur ?? null,
    precio_nuevo_eur: opts.precio_nuevo_eur ?? null,
    estadisticas: {
      total_anuncios: listings.length,
      muestra_valida: muestraValida,
      sin_precio: totalSinPrecio,
      posible_ruido: totalRuido,
      ruido_filtrado: ruidoFiltrado,
      min_eur: min,
      p25_eur: p25,
      mediana_eur: mediana,
      p75_eur: p75,
      max_eur: max,
      media_eur: media,
    },
    anuncios: resultados,
  };
}
