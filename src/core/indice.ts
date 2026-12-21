/**
 * Índice compacto del lote completo para el agente (LLM).
 *
 * El filtro de relevancia decide qué entra en la mediana, pero el agente debe
 * poder ver TODO lo que vio el filtro para detectar sus errores (falsos
 * positivos dentro de `alta` y falsos negativos dentro de `baja`). Cada línea
 * ocupa ~15-25 tokens: `ref | precio | nivel | mercado | estado | ubicación | título`.
 */

import type { Listing, Mercado } from "./schema.js";
import {
  deducirOrigen,
  esSubasta,
  evaluarAnuncio,
  type AnalizarMercadoOpciones,
} from "./scoring.js";
import { referenciasDeLotes, type LoteSesion } from "./session.js";
import type { NivelRelevancia } from "./relevance.js";

export const MAX_INDICE_DEFECTO = 1000;

const CODIGO_MERCADO: Record<Mercado, string> = {
  wallapop: "wa",
  vinted: "vi",
  milanuncios: "mi",
  ebay: "eb",
  cashconverters: "cc",
};

const LETRA_NIVEL: Record<NivelRelevancia, string> = { alta: "A", dudosa: "D", baja: "B" };
const ORDEN_NIVEL: Record<NivelRelevancia, number> = { alta: 0, dudosa: 1, baja: 2 };

export interface IndiceLote {
  /** Qué anuncios cubre: el lote completo o los que pasan los filtros de filtrar_resultados. */
  alcance: string;
  leyenda: string;
  /** Anuncios cubiertos por el índice (antes de agrupar duplicados). */
  total_anuncios: number;
  por_nivel: Record<NivelRelevancia, number>;
  lineas: string[];
  /** Líneas omitidas por `max_lineas` (muestreo uniforme por precio dentro de cada nivel). */
  lineas_omitidas: number;
}

interface Fila {
  refs: string[];
  precio: number | null;
  nivel: NivelRelevancia;
  marcas: string;
  mercado: Mercado;
  estado: string;
  ubicaciones: Set<string>;
  titulo: string;
}

/** «b1.4,b1.5,b1.6 +84»: en grupos grandes basta con unas refs para inspeccionar. */
function formatearRefs(refs: string[]): string {
  return refs.length > 4 ? `${refs.slice(0, 3).join(",")} +${refs.length - 3}` : refs.join(",");
}

function formatearUbicacion(ubicaciones: Set<string>): string {
  if (ubicaciones.size === 0) return "-";
  if (ubicaciones.size === 1) {
    const u = [...ubicaciones][0];
    return u.length > 24 ? `${u.slice(0, 23)}…` : u;
  }
  // Grupos de la misma cadena (Cash Converters): en qué tiendas hay unidades.
  const lista = [...ubicaciones].sort((a, b) => a.localeCompare(b, "es"));
  return `${lista.slice(0, 40).join(", ")}${lista.length > 40 ? ` +${lista.length - 40} más` : ""}`;
}

/** Estado declarado en la tarjeta («Muy bueno», «Usado»…), corto; «-» si no hay. */
function estadoCorto(estado: string | null): string {
  if (!estado) return "-";
  const t = estado.replace(/[\s|]+/g, " ").trim();
  if (!t) return "-";
  return t.length > 22 ? `${t.slice(0, 21)}…` : t;
}

function formatearPrecio(p: number | null): string {
  if (p === null) return "?";
  return Number.isInteger(p) ? String(p) : p.toFixed(2);
}

function limpiarTitulo(titulo: string): string {
  const t = titulo.replace(/[\s|]+/g, " ").trim();
  return t.length > 100 ? `${t.slice(0, 99)}…` : t;
}

/** Elige `n` elementos repartidos uniformemente (incluye primero y último). */
function muestreoUniforme<T>(lista: T[], n: number): T[] {
  if (n >= lista.length) return lista;
  if (n <= 0) return [];
  if (n === 1) return [lista[0]];
  const salida: T[] = [];
  const paso = (lista.length - 1) / (n - 1);
  for (let i = 0; i < n; i++) salida.push(lista[Math.round(i * paso)]);
  return salida;
}

/**
 * Construye el índice. `refDe` da la referencia corta del anuncio (`b1.17`),
 * que el agente puede usar en `aceptar_ids`, `descartar_ids` e `inspeccionar_anuncio`.
 */
export function construirIndiceLote(
  anuncios: Listing[],
  refDe: (anuncio: Listing) => string,
  opts: Pick<AnalizarMercadoOpciones, "producto" | "consultas" | "aceptados" | "excluir">,
  maxLineas = MAX_INDICE_DEFECTO,
): IndiceLote {
  const por_nivel: Record<NivelRelevancia, number> = { alta: 0, dudosa: 0, baja: 0 };
  const grupos = new Map<string, Fila>();

  for (const anuncio of anuncios) {
    const ev = evaluarAnuncio(anuncio, opts);
    por_nivel[ev.relevancia] += 1;
    const origen = deducirOrigen(anuncio).origen;
    const marcas = [
      LETRA_NIVEL[ev.relevancia],
      ev.aceptado ? "+ok" : "",
      ev.ruido.es_ruido ? "+r" : "",
      anuncio.garantia || anuncio.mercado === "cashconverters" ? "+g" : "",
      origen === "fuera_ue" ? "+fueraUE" : origen === "ue" ? "+ue" : origen === "es_canarias" ? "+can" : "",
      anuncio.envio_disponible === false ? "+mano" : "",
      esSubasta(anuncio) ? "+subasta" : "",
      anuncio.reservado === true ? "+res" : "",
    ].join("");
    const titulo = limpiarTitulo(anuncio.titulo);
    const estado = estadoCorto(anuncio.estado);
    const clave = [anuncio.mercado, anuncio.precio_eur, marcas, estado, titulo.toLowerCase()].join("\u0000");
    const existente = grupos.get(clave);
    const ubicacion = anuncio.ubicacion?.replace(/[\s|]+/g, " ").trim();
    if (existente) {
      existente.refs.push(refDe(anuncio));
      if (ubicacion) existente.ubicaciones.add(ubicacion);
    } else {
      grupos.set(clave, {
        refs: [refDe(anuncio)],
        precio: anuncio.precio_eur,
        nivel: ev.relevancia,
        marcas,
        mercado: anuncio.mercado,
        estado,
        ubicaciones: new Set(ubicacion ? [ubicacion] : []),
        titulo,
      });
    }
  }

  const filas = Array.from(grupos.values()).sort(
    (a, b) =>
      ORDEN_NIVEL[a.nivel] - ORDEN_NIVEL[b.nivel] ||
      (a.precio ?? Infinity) - (b.precio ?? Infinity),
  );

  let seleccion = filas;
  let lineas_omitidas = 0;
  if (maxLineas >= 0 && filas.length > maxLineas) {
    // Reparto proporcional por nivel (mínimo 1 si hay filas) y muestreo uniforme
    // por precio: el agente ve los extremos y el centro de cada nivel.
    const porNivel = (["alta", "dudosa", "baja"] as const).map((n) =>
      filas.filter((f) => f.nivel === n),
    );
    const cupos = porNivel.map((g) =>
      g.length === 0 ? 0 : Math.max(1, Math.floor((g.length / filas.length) * maxLineas)),
    );
    seleccion = porNivel.flatMap((g, i) => muestreoUniforme(g, cupos[i]));
    lineas_omitidas = filas.length - seleccion.length;
  }

  const lineas = seleccion.map(
    (f) =>
      `${formatearRefs(f.refs)} | ${formatearPrecio(f.precio)} | ${f.marcas} | ${CODIGO_MERCADO[f.mercado]} | ${f.estado} | ${formatearUbicacion(f.ubicaciones)} | ${f.titulo}`,
  );

  return {
    alcance: "lote completo",
    leyenda:
      "ref | precio € | nivel (A alta, D dudosa, B baja; +ok aceptado por ti, +r posible accesorio/defecto según una lista de palabras: confírmalo, +g garantía de tienda, +ue envío desde otro país UE, +fueraUE envío desde fuera de la UE con IVA/aduana, +can Canarias/Ceuta/Melilla, +mano solo venta en persona: sin envío, se paga en mano sin comisión, +subasta subasta de eBay: el precio es la puja actual y no cuenta en la mediana, +res reservado: no se puede comprar ahora ni cuenta en la mediana) | mercado (wa wallapop, vi vinted, mi milanuncios, eb ebay, cc cashconverters) | estado declarado en la tarjeta («-» si el mercado no lo da en la búsqueda, como Wallapop; los defectos reales solo se ven al inspeccionar) | ubicación (ciudad de la tienda, provincia o país; «-» si el mercado no la da en la búsqueda, como Wallapop o Vinted; «N sitios» si el grupo está repartido) | título. Varias refs = anuncios idénticos («+84» = 84 más iguales, no listados). Usa las refs en aceptar_ids, descartar_ids e inspeccionar_anuncio.",
    total_anuncios: anuncios.length,
    por_nivel,
    lineas,
    lineas_omitidas,
  };
}

/**
 * Índice de anuncios que proceden de lotes de sesión (refs `bN.i`); los que no
 * estén en ningún lote usan `mercado:id`. Devuelve `undefined` si `maxLineas` es 0.
 */
export function construirIndiceParaLotes(
  anuncios: Listing[],
  lotes: LoteSesion[],
  opts: Pick<AnalizarMercadoOpciones, "producto" | "consultas" | "aceptados" | "excluir">,
  maxLineas: number,
  alcance = "lote completo",
): IndiceLote | undefined {
  if (maxLineas <= 0) return undefined;
  const refs = referenciasDeLotes(lotes);
  const indice = construirIndiceLote(
    anuncios,
    (a) => refs.get(`${a.mercado}:${a.id}`) ?? `${a.mercado}:${a.id}`,
    opts,
    maxLineas,
  );
  return indice ? { ...indice, alcance } : indice;
}
