import {
  aCentimos,
  calcularCosteEfectivo,
  desdeCentimos,
  opcionesEntrega,
  redondearEuros,
  type OpcionesEntrega,
} from "./fees.js";
import type { IndiceLote } from "./indice.js";
import type { EstadoPresupuesto, Listing, ModalidadCompra } from "./schema.js";
import {
  evaluarRelevancia,
  extraerGeneracion,
  rangoRelevancia,
  type ConsultaRelevancia,
  type NivelRelevancia,
} from "./relevance.js";

/**
 * Familias de defecto/piezas: si el usuario busca cualquier variante de una familia
 * (p. ej. "roto" o "repuesto"), queda exenta toda la familia (singular/plural/género).
 */
const FAMILIAS_RUIDO_DEFECTO: readonly (readonly string[])[] = [
  ["caja vacia", "solo caja", "empty box", "box only", "boite vide", "scatola vuota"],
  ["roto", "rota", "rotos", "rotas", "rotto", "rotta", "broken", "casse", "cassee", "kaputt"],
  ["para piezas", "despiece", "for parts", "pour pieces", "per ricambi", "para pecas", "spares or repair", "fur bastler"],
  ["repuesto", "repuestos", "recambio", "recambios", "ricambi", "ricambio"],
  ["averiado", "averiada", "averiados", "averiadas", "avariado", "guasto", "en panne", "hors service", "defekt"],
  ["no enciende", "ne s allume pas", "non si accende", "not turning on"],
  ["no funciona", "not working", "ne fonctionne pas", "non funziona", "nao funciona", "dysfonctionnement"],
  ["defectuoso", "defectuosa", "defectuosos", "defectuosas", "defectueux", "defectueuse", "difettoso", "faulty"],
  ["para reparar", "a reparar", "da riparare", "a reparer"],
  // Servicios de reparación anunciados como si fueran el producto («Reparación Switch OLED»).
  [
    "reparacion", "reparaciones", "reparation", "reparations", "riparazione", "riparazioni",
    "reparatie", "repair", "repair service", "repairs", "servicio de reparacion",
  ],
];

/**
 * Familias de accesorios: indican ruido cuando describen el artículo principal,
 * pero no cuando el usuario busca una variante de esa familia ni cuando aparecen
 * como extra incluido ("Kindle con funda", "funda incluida", "cargador incluido").
 */
const FAMILIAS_RUIDO_ACCESORIO: readonly (readonly string[])[] = [
  ["funda", "fundas", "housse", "coque", "etui", "custodia", "cover", "case", "capa", "hulle"],
  ["carcasa", "carcasas"],
  ["estuche", "estuches"],
  ["cristal templado", "verre trempe", "vetro temperato", "tempered glass"],
  ["protector", "protectores"],
  ["cargador", "cargadores", "chargeur", "caricabatterie", "charger", "carregador"],
  ["cable", "cables", "cavo"],
  ["manual", "manuales"],
  [
    "mando", "mandos", "joystick", "joysticks", "manette", "manettes", "controller",
    "controllers", "pro controller", "joy con", "joy cons", "joycon", "joycons", "gamepad",
  ],
  ["cabezal", "cabezales", "cepillo", "cepillos", "brosse", "spazzola"],
  ["soporte", "soportes"],
  ["cuadro", "frameset", "frame set", "telaio"],
  ["correa", "correas", "bracciale", "strap", "bracelet"],
  ["pegatina", "pegatinas", "skin", "skins", "vinilo"],
  // «Cuerpo»/«corpo» a secas es el producto entero en cámaras («Sony A7 III solo
  // cuerpo»): solo cuentan las formas que no dejan duda (aspiradoras sin accesorios).
  ["cuerpo motor", "solo motor", "bloc moteur", "block moteur", "corpo motore"],
  ["motor", "moteur", "motore"],
  ["bateria", "baterias", "batterie", "battery", "batteria"],
  ["base de carga", "dock", "docking", "station de charge"],
  ["empunadura", "mango", "grip", "grips", "controller grip"],
  ["accesorios", "accesorio", "accessoires", "accessori", "accessories", "recambio original"],
];

/**
 * Términos ambiguos que también describen el producto completo («bici con cuadro
 * de carbono», «reloj con correa»): solo cuentan como ruido al inicio del título
 * o precedidos de «solo/only/seulement».
 */
const RUIDO_SOLO_AL_INICIO = new Set([
  "motor", "moteur", "motore", "bateria", "baterias", "batterie", "battery",
  "batteria", "base de carga", "dock", "docking", "station de charge", "empunadura",
  "mango", "accesorios", "accesorio", "accessoires", "accessori", "accessories",
  "mando", "mandos", "joystick", "joysticks", "manette", "manettes", "controller",
  "controllers", "pro controller", "joy con", "joy cons", "joycon", "joycons", "gamepad",
  "grip", "grips", "cabezal", "cabezales",
  "cepillo", "cepillos", "brosse", "spazzola", "soporte", "soportes", "cuadro",
  "frameset", "frame set", "telaio", "correa", "correas", "bracciale", "strap",
  "bracelet", "skin", "skins", "vinilo",
]);

/**
 * Lotes o paquetes de juegos/accesorios sin la consola («Lotto giochi Switch»,
 * «Qware 16 pakket»). Cuentan como ruido al inicio del título o cuando el título no
 * nombra el producto buscado; nunca cuando van como extra («Switch OLED + lote de juegos»).
 */
const RUIDO_LOTE_SIN_PRODUCTO: readonly string[] = [
  "lote de juegos", "lote juegos", "lot de jeux", "lot jeux", "lotto giochi", "lotto di giochi",
  "pakket", "spellen", "spellenpakket", "games bundle", "lot of games", "spielepaket",
];

/** Si el producto buscado ya es un juego o un lote, los lotes de juegos no son ruido. */
const EXENCION_LOTES = [
  "juego", "juegos", "jeu", "jeux", "gioco", "giochi", "spel", "spellen", "game", "games",
  "spiel", "spiele", "lote", "lot", "lotto", "pakket", "pack", "bundle",
];

export const PALABRAS_RUIDO_DEFECTO = FAMILIAS_RUIDO_DEFECTO.flat();
export const PALABRAS_RUIDO_ACCESORIO = FAMILIAS_RUIDO_ACCESORIO.flat();
export const PALABRAS_RUIDO = [
  ...PALABRAS_RUIDO_ACCESORIO,
  ...PALABRAS_RUIDO_DEFECTO,
  ...RUIDO_LOTE_SIN_PRODUCTO,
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
    `(?:^|\\s)(?:con|incluye|incluyendo|mas|y|\\+|with|avec|com|mit|met|inkl|incl|inclusief|incluso|e)(?:\\s+[a-z0-9]+){0,3}\\s+(?:y\\s+|and\\s+|et\\s+)?${esc}(?:$|\\s)`,
  );
  if (patronPrefijo.test(tituloNormalizado)) {
    return true;
  }
  // Seguido por "incluida/incluido/incluidas/incluidos", "de regalo", "puesto/puesta", "extra".
  const patronSufijo = new RegExp(
    `\\s${esc}(?:\\s+(?:original|oficial|de\\s+cuero|de\\s+silicona|de\\s+pared))?\\s+(?:incluid[oa]s?|de\\s+regalo|puest[oa]s?|extra|included|inclus[e]?|inclus[oa]|inclusi|incluse|offert[e]?|in\\s+regalo)(?:$|\\s)`,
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

  // Si el usuario busca expresamente algo roto/para piezas, ningún defecto es ruido.
  const buscaDefectuoso =
    Boolean(productoNorm) &&
    FAMILIAS_RUIDO_DEFECTO.some((f) => f.some((v) => contieneTermino(productoNorm, v)));

  for (const familia of FAMILIAS_RUIDO_DEFECTO) {
    if (buscaDefectuoso) break;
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
      if (!contieneTermino(tituloNorm, palabra)) continue;
      // «Controller DJ/MIDI» es un aparato completo, no un mando suelto.
      if (
        (palabra === "controller" || palabra === "controllers") &&
        /(?:^|\s)controllers?\s+(?:dj|midi|daw)(?:$|\s)/.test(tituloNorm)
      ) {
        continue;
      }
      if (RUIDO_SOLO_AL_INICIO.has(palabra)) {
        if (empiezaPorTermino(tituloNorm, palabra)) motivos.push(palabra);
        continue;
      }
      if (!esAccesorioComoExtra(tituloNorm, palabra)) {
        motivos.push(palabra);
      }
    }
  }

  // Lotes/paquetes de juegos o accesorios sin la consola: ruido al inicio del título o
  // si el título no nombra el producto; nunca como extra de un bundle con la consola.
  const buscaLote =
    Boolean(productoNorm) &&
    (EXENCION_LOTES.some((v) => contieneTermino(productoNorm, v)) ||
      RUIDO_LOTE_SIN_PRODUCTO.some((v) => contieneTermino(productoNorm, v)));
  if (!buscaLote) {
    const nombraProducto = tituloNombraProducto(tituloNorm, productoNorm);
    for (const palabra of RUIDO_LOTE_SIN_PRODUCTO) {
      if (!contieneTermino(tituloNorm, palabra)) continue;
      if (empiezaPorTermino(tituloNorm, palabra)) {
        motivos.push(palabra);
      } else if (!esAccesorioComoExtra(tituloNorm, palabra) && !nombraProducto) {
        motivos.push(palabra);
      }
    }
  }

  return {
    es_ruido: motivos.length > 0,
    motivos: Array.from(new Set(motivos)),
  };
}

/**
 * ¿El título empieza por el término (admite «nuevo», «pack», «2x», «pareja de»…) o lo
 * precede «solo/only»? Así se distingue «Mando Pro Switch» (accesorio) de
 * «Switch OLED con mando» (bundle).
 */
function empiezaPorTermino(tituloNorm: string, termino: string): boolean {
  const esc = escaparRegex(termino);
  const alInicio = new RegExp(
    `^(?:(?:nuevo|nueva|nuevos|nuevas|original|originales|oficial|new|neuf|nuovo|nuova|pack|set|kit|lote|lot|lotto|par|pareja|paire|coppia|\\d+x?|x\\d+|de|of|di)\\s+){0,3}${esc}(?:$|\\s)|(?:^|\\s)(?:solo|only|seulement|just)\\s+(?:el\\s+|la\\s+|los\\s+|las\\s+|the\\s+|le\\s+|les\\s+)?${esc}(?:$|\\s)`,
  );
  return alInicio.test(tituloNorm);
}

/** Palabras vacías que no cuentan al comprobar si un título nombra el producto. */
const VACIAS_PRODUCTO = new Set(["de", "del", "la", "el", "los", "las", "the", "y", "con", "para"]);

/**
 * ¿El título nombra el producto buscado? Exige todas sus palabras significativas salvo
 * la primera (suele ser la marca: «Switch OLED» basta para «Nintendo Switch OLED»).
 */
function tituloNombraProducto(tituloNorm: string, productoNorm: string): boolean {
  if (!productoNorm) return false;
  const palabras = productoNorm.split(" ").filter((p) => p && !VACIAS_PRODUCTO.has(p));
  if (palabras.length === 0) return false;
  const exigidas = palabras.length >= 2 ? palabras.slice(1) : palabras;
  return exigidas.every((p) => contieneTermino(tituloNorm, p));
}

export function esPosibleRuido(
  titulo: string,
  producto?: string,
  excluirExtra?: string[],
): boolean {
  return detectarRuido(titulo, producto, excluirExtra).es_ruido;
}

const PATRON_SUBASTA = /\bsubasta\b|\bauction\b|\b\d+\s*pujas?\b|\b\d+\s*bids?\b/i;
const PATRON_COMPRA_DIRECTA = /c[oó]mpralo\s+ya|buy\s+it\s+now/i;

/**
 * ¿El texto de una tarjeta o ficha de eBay describe una subasta? Cuenta las pujas
 * («3 pujas», «0 bids») o la palabra subasta/auction, salvo que haya compra directa
 * («Cómpralo ya» / «Buy It Now»): entonces el precio mostrado sí se puede pagar ya.
 */
export function textoIndicaSubasta(texto: string | null | undefined): boolean {
  if (!texto) return false;
  return PATRON_SUBASTA.test(texto) && !PATRON_COMPRA_DIRECTA.test(texto);
}

/**
 * Subasta: el precio es la puja actual y puede subir, así que no sirve como
 * precio de mercado ni como «chollo». Vale el dato explícito `es_subasta` o, en
 * eBay, lo que digan el título, el estado o la descripción.
 */
export function esSubasta(
  anuncio: Pick<Listing, "mercado" | "titulo"> &
    Partial<Pick<Listing, "es_subasta" | "descripcion" | "estado">>,
): boolean {
  if (anuncio.es_subasta === true) return true;
  if (anuncio.es_subasta === false || anuncio.mercado !== "ebay") return false;
  return textoIndicaSubasta(
    [anuncio.titulo, anuncio.estado, anuncio.descripcion].filter(Boolean).join(" · "),
  );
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

/**
 * Posición del precio en la muestra válida: solo datos, sin veredicto. Si es
 * chollo, precio razonable o sospechoso lo decide el agente, que puede ver el
 * estado y las fotos; el precio por sí solo no dice nada del estado.
 */
function posicionPrecio(
  precio: number | null,
  mediana: number | null,
  ordenados: readonly number[],
): { desviacion_pct: number | null; percentil_precio: number | null } {
  if (precio === null || mediana === null || mediana <= 0 || ordenados.length < 2) {
    return { desviacion_pct: null, percentil_precio: null };
  }
  const desviacion_pct = Math.round((precio / mediana - 1) * 1000) / 10;
  const masBaratos = ordenados.filter((p) => p < precio).length;
  return {
    desviacion_pct,
    percentil_precio: Math.round((masBaratos / ordenados.length) * 100),
  };
}

/** Por debajo de este % de la mediana, el precio es tan bajo que pide explicación. */
export const DESVIACION_MUY_BAJA_PCT = -55;
/** Desde aquí, el precio es lo bastante bajo como para inspeccionarlo antes de recomendarlo. */
export const DESVIACION_A_VERIFICAR_PCT = -20;

export interface AnalizarMercadoOpciones {
  producto?: string;
  /**
   * Consultas equivalentes para el filtro de relevancia (producto original,
   * traducciones, variantes de lotes combinados o criterios estructurados del
   * agente). Si se omite o está vacío, usa `producto`.
   */
  consultas?: ConsultaRelevancia[];
  /** Claves `mercado:id` (o URL/id) confirmadas como relevantes por el agente. */
  aceptados?: ReadonlySet<string>;
  presupuesto_eur?: number;
  precio_nuevo_eur?: number;
  excluir_ruido?: boolean;
  excluir?: string[];
  modalidad?: ModalidadCompra;
  /** Si es true (por defecto), oculta los anuncios de relevancia baja de `anuncios`. */
  ocultar_no_relevantes?: boolean;
  /**
   * Rango de precio con el que se hizo la búsqueda (o el filtro) que generó la
   * muestra. Con `precio_max_eur` (o un `precio_min_eur` alto) la mediana solo ve
   * una parte del mercado y se avisa en `estadisticas.aviso_muestra_truncada`.
   */
  rango_busqueda?: RangoBusqueda | null;
  /**
   * Override del agente (por defecto `false`): las subastas de eBay cuentan como
   * comprables en la mediana, el orden y el presupuesto. Siguen con `es_subasta: true`
   * (el precio es la puja actual y puede subir hasta el cierre).
   */
  incluir_subastas?: boolean;
  /**
   * Override del agente (por defecto `false`): los reservados cuentan como comprables
   * en la mediana, el orden y el presupuesto. Siguen con `reservado: true`.
   */
  incluir_reservados?: boolean;
  /**
   * Override del agente (por defecto `false`), solo con modalidad `envio`: los de
   * «solo venta en persona» cuentan como comprables en la mediana, el orden y el
   * presupuesto. Siguen con `envio_disponible: false`.
   */
  incluir_solo_recogida?: boolean;
}

/** Overrides que el agente activó en el análisis y cuántos anuncios entraron por cada uno. */
export interface InclusionesAgente {
  incluir_subastas: boolean;
  incluir_reservados: boolean;
  incluir_solo_recogida: boolean;
  /** Anuncios relevantes con precio que entraron en la mediana gracias a cada override. */
  incluidos: { reservados: number; subastas: number; solo_recogida: number };
}

export interface RangoBusqueda {
  precio_min_eur?: number | null;
  precio_max_eur?: number | null;
}

export type OrigenAnuncio = "es" | "es_canarias" | "ue" | "fuera_ue";

export interface AnuncioAnalizado extends Listing {
  /** % respecto a la mediana de referencia (la de su generación si la muestra las mezcla). */
  desviacion_pct: number | null;
  /** % de la muestra válida más barato que este anuncio (0 = el más barato). */
  percentil_precio: number | null;
  /** Anuncios de la muestra válida exactamente a este mismo precio (incluido este). */
  mismo_precio: number;
  relevancia: NivelRelevancia;
  motivos_relevancia: string[];
  generacion: string | null;
  origen: OrigenAnuncio | null;
  alerta_origen: string | null;
  posible_ruido: boolean;
  motivos_ruido: string[];
  sobrecoste_plataforma_estimado_eur: number | null;
  coste_articulo_mas_comision_eur: number | null;
  envio_confirmado_eur: number | null;
  envio_pendiente_confirmar: boolean;
  coste_estimado_eur: number | null;
  coste_es_estimado: boolean;
  /**
   * `true` solo con el coste total confirmado (o el envío gratis confirmado) dentro del
   * presupuesto; `null` si no hay presupuesto o falta confirmar el envío; `false` si se
   * pasa o no se puede comprar en esta modalidad (reservado, subasta, solo en mano).
   */
  dentro_presupuesto: boolean | null;
  /** Mismo criterio que comparar_anuncios: dentro, fuera o por_confirmar (falta el envío). */
  estado_presupuesto: EstadoPresupuesto | null;
  /** Subasta (eBay): el precio es la puja actual; no entra en la mediana ni en el ranking. */
  es_subasta: boolean;
  /**
   * `false` si no se puede comprar ya en la modalidad pedida: reservado, subasta o
   * «solo venta en persona» analizando con envío. Va detrás en el orden de `anuncios`.
   */
  disponible_para_modalidad: boolean;
  ahorro_vs_nuevo_eur: number | null;
  /** Comprar con envío o en persona / en tienda, con el coste de cada vía. */
  entrega: OpcionesEntrega;
}

export interface GrupoGeneracion {
  generacion: string;
  muestra: number;
  mediana_eur: number;
  min_eur: number;
}

export interface EstadisticasMercado {
  total_anuncios: number;
  muestra_valida: number;
  sin_precio: number;
  posible_ruido: number;
  ruido_filtrado: number;
  relevancia: { alta: number; dudosa: number; baja: number; aceptados_por_agente: number };
  /** Qué anuncios forman la mediana: solo `alta` si hay ≥ 4, si no `alta+dudosa`. */
  base_mediana: "alta" | "alta+dudosa";
  no_relevantes_ocultos: number;
  min_eur: number | null;
  p25_eur: number | null;
  mediana_eur: number | null;
  p75_eur: number | null;
  max_eur: number | null;
  media_eur: number | null;
  /** Anuncios válidos antes de agrupar las unidades idénticas de Cash Converters. */
  muestra_sin_agrupar: number;
  /** Unidades de Cash Converters (mismo título y precio) que cuentan como una sola oferta. */
  anuncios_agrupados: number;
  mediana_sin_agrupar_eur: number | null;
  p25_sin_agrupar_eur: number | null;
  /** Mediana por generación cuando la muestra mezcla varias (p. ej. Kindle 10ª/11ª). */
  generaciones: GrupoGeneracion[];
  /**
   * Anuncios relevantes con precio que NO entran en la mediana porque no se pueden
   * comprar a ese precio: reservados, subastas (puja actual) y, con envío, los de
   * «solo venta en persona». Cada anuncio cuenta en un único motivo (en ese orden).
   */
  excluidos_mediana: { reservados: number; subastas: number; solo_recogida: number };
  /** La búsqueda/filtro que generó la muestra limitaba el precio: la mediana no ve todo el mercado. */
  muestra_truncada: boolean;
  aviso_muestra_truncada: string | null;
  avisos: string[];
}

export interface AnalisisMercado {
  producto: string | null;
  consultas: ConsultaRelevancia[];
  modalidad: ModalidadCompra;
  presupuesto_eur: number | null;
  precio_nuevo_eur: number | null;
  estadisticas: EstadisticasMercado;
  anuncios: AnuncioAnalizado[];
  /** Hasta 10 anuncios ocultos por relevancia baja, para que el agente compruebe el filtro. */
  muestra_no_relevantes: ResumenRevision[];
  /** Comparativa por plataforma (anuncios relevantes; sin los posibles accesorios si `excluir_ruido`). */
  resumen_por_mercado: ResumenMercado[];
  /** Solo si el agente activó algún override (`incluir_subastas`, `incluir_reservados`, `incluir_solo_recogida`). */
  inclusiones_agente?: InclusionesAgente;
}

export interface ResumenMercado {
  mercado: Listing["mercado"];
  anuncios: number;
  min_eur: number | null;
  mediana_eur: number | null;
  con_envio_confirmado: number;
  fuera_de_espana: number;
}

export interface ResumenRevision {
  clave: string;
  mercado: Listing["mercado"];
  titulo: string;
  precio_eur: number | null;
  motivos: string[];
}

const PAISES_UE = [
  "alemania", "austria", "belgica", "bulgaria", "chipre", "croacia", "dinamarca",
  "eslovaquia", "eslovenia", "espana", "estonia", "finlandia", "francia", "grecia",
  "hungria", "irlanda", "italia", "letonia", "lituania", "luxemburgo", "malta",
  "paises bajos", "holanda", "polonia", "portugal", "republica checa", "chequia",
  "rumania", "suecia",
];
const PAISES_FUERA_UE = [
  "reino unido", "estados unidos", "eeuu", "japon", "china", "hong kong", "canada",
  "australia", "suiza", "noruega", "turquia", "corea", "taiwan", "singapur", "israel",
  "mexico", "brasil", "india", "tailandia", "malasia", "nueva zelanda", "ucrania",
  "serbia", "rusia", "emiratos", "sudafrica", "islandia", "andorra", "gibraltar",
  "united kingdom", "united states", "japan",
];
const ZONAS_CANARIAS = [
  "canarias", "las palmas", "gran canaria", "santa cruz de tenerife", "tenerife",
  "lanzarote", "arrecife", "fuerteventura", "la palma", "la gomera", "el hierro",
  "vecindario", "telde", "maspalomas", "la laguna", "puerto del rosario",
];
const ZONAS_FUERA_IVA = ["ceuta", "melilla"];

/**
 * Deduce el origen del envío a partir del mercado y la ubicación declarada.
 * Canarias, Ceuta y Melilla quedan fuera del territorio IVA de la UE: un envío a
 * la península puede requerir DUA/despacho aduanero aunque sea «España».
 */
export function deducirOrigen(
  anuncio: Pick<Listing, "mercado" | "ubicacion"> & { titulo?: string },
): { origen: OrigenAnuncio | null; alerta: string | null } {
  const ubic = anuncio.ubicacion ? normalizarTexto(anuncio.ubicacion) : "";
  const contiene = (lista: string[]) =>
    lista.some((z) => contieneTermino(ubic, z));
  // Código postal español entre paréntesis («Adeje (38670)», formato de Wallapop desde
  // la búsqueda): 35/38 son Canarias y 51/52 Ceuta y Melilla, aunque la ciudad no esté
  // en las listas de zonas.
  const cp = anuncio.ubicacion?.match(/\((\d{5})\)\s*$/)?.[1] ?? "";
  const cpCanarias = /^(?:35|38)/.test(cp);
  const cpFueraIva = /^(?:51|52)/.test(cp);
  // Si el anuncio de Wallapop no trae ubicación y el título nombra Canarias, solo se
  // avisa de lo que dice («envío a Canarias» no es lo mismo que «desde Canarias»).
  const tituloNorm =
    anuncio.mercado === "wallapop" && anuncio.titulo ? normalizarTexto(anuncio.titulo) : "";
  const zonaEnTitulo = tituloNorm
    ? ["canarias", "tenerife", "gran canaria", "lanzarote", "fuerteventura"].find((z) =>
        contieneTermino(tituloNorm, z),
      )
    : undefined;

  if (cpCanarias || (ubic && contiene(ZONAS_CANARIAS))) {
    return {
      origen: "es_canarias",
      alerta:
        "Envío desde Canarias: fuera del territorio IVA UE; a península puede requerir DUA/aduana y más días.",
    };
  }
  if (cpFueraIva || (ubic && contiene(ZONAS_FUERA_IVA))) {
    return {
      origen: "es_canarias",
      alerta: "Envío desde Ceuta/Melilla: fuera del territorio IVA UE; puede requerir despacho aduanero.",
    };
  }
  if (ubic && contiene(PAISES_FUERA_UE)) {
    return {
      origen: "fuera_ue",
      alerta:
        "Envío desde fuera de la UE: suma IVA de importación (21 %), posible arancel y gestión aduanera del transportista; plazo largo.",
    };
  }
  if (ubic && contiene(PAISES_UE)) {
    if (contieneTermino(ubic, "espana")) return { origen: "es", alerta: null };
    return {
      origen: "ue",
      alerta:
        "Envío internacional dentro de la UE: sin aduanas, pero el envío suele costar bastante más y tarda más.",
    };
  }
  if (zonaEnTitulo) {
    return {
      origen: null,
      alerta: `El título menciona «${zonaEnTitulo}»: confirma en la ficha si el envío sale de Canarias (fuera del territorio IVA, posible DUA).`,
    };
  }
  // Vinted no da el país del vendedor en la búsqueda: queda sin origen (no se adivina por
  // el idioma del título); el agente lo ve en el título o lo confirma en la ficha.
  if (
    anuncio.mercado === "wallapop" ||
    anuncio.mercado === "milanuncios" ||
    anuncio.mercado === "cashconverters"
  ) {
    return { origen: "es", alerta: null };
  }
  return { origen: null, alerta: null };
}

function claveSesion(anuncio: Pick<Listing, "mercado" | "id">): string {
  return `${anuncio.mercado}:${anuncio.id}`;
}

function estaAceptado(anuncio: Listing, aceptados?: ReadonlySet<string>): boolean {
  if (!aceptados || aceptados.size === 0) return false;
  return (
    aceptados.has(claveSesion(anuncio)) ||
    aceptados.has(anuncio.url) ||
    aceptados.has(anuncio.id)
  );
}

/**
 * Consultas para el filtro de relevancia. `producto` solo se usa si no hay
 * otras: así no «rescata» anuncios que los criterios del agente excluyen.
 */
function consultasEfectivas(
  opts: Pick<AnalizarMercadoOpciones, "producto" | "consultas">,
): ConsultaRelevancia[] {
  const base: ConsultaRelevancia[] =
    opts.consultas && opts.consultas.length > 0
      ? opts.consultas
      : opts.producto
        ? [opts.producto]
        : [];
  const textos = new Set<string>();
  const salida: ConsultaRelevancia[] = [];
  for (const c of base) {
    if (typeof c !== "string") {
      salida.push(c);
      continue;
    }
    const t = c.trim();
    if (t && !textos.has(t)) {
      textos.add(t);
      salida.push(t);
    }
  }
  return salida;
}

/**
 * Evalúa relevancia + ruido de un anuncio de forma coherente en todas las
 * herramientas (buscar, filtrar, analizar).
 */
export function evaluarAnuncio(
  anuncio: Listing,
  opts: Pick<AnalizarMercadoOpciones, "producto" | "consultas" | "aceptados" | "excluir">,
): {
  relevancia: NivelRelevancia;
  motivos_relevancia: string[];
  ruido: DeteccionRuido;
  aceptado: boolean;
} {
  const consultas = consultasEfectivas(opts);
  const aceptado = estaAceptado(anuncio, opts.aceptados);
  const ruido = detectarRuido(anuncio.titulo, opts.producto, opts.excluir);
  if (aceptado) {
    // El agente confirmó que ES el producto: su decisión también anula el detector
    // de accesorios («Cuerpo Sony A7 III» no es un accesorio de la cámara).
    return {
      relevancia: "alta",
      motivos_relevancia: ["confirmado por el agente"],
      ruido: { es_ruido: false, motivos: [] },
      aceptado,
    };
  }
  const rel = evaluarRelevancia(anuncio.titulo, consultas);
  return { relevancia: rel.nivel, motivos_relevancia: rel.motivos, ruido, aceptado };
}

type MotivoNoComprable = "reservado" | "subasta" | "solo_recogida";

type OverridesComprable = Pick<
  AnalizarMercadoOpciones,
  "incluir_subastas" | "incluir_reservados" | "incluir_solo_recogida"
>;

/**
 * Por qué un anuncio no se puede comprar ya a su precio en la modalidad pedida (o null).
 * Los overrides del agente anulan cada motivo por separado: un anuncio solo vuelve a
 * ser elegible si todos sus motivos están anulados.
 */
function motivoNoComprable(
  anuncio: Listing,
  modalidad: ModalidadCompra,
  overrides: OverridesComprable = {},
): MotivoNoComprable | null {
  if (anuncio.reservado === true && !overrides.incluir_reservados) return "reservado";
  if (esSubasta(anuncio) && !overrides.incluir_subastas) return "subasta";
  if (
    modalidad === "envio" &&
    anuncio.envio_disponible === false &&
    !overrides.incluir_solo_recogida
  ) {
    return "solo_recogida";
  }
  return null;
}

/**
 * Estado del presupuesto con el mismo criterio que comparar_anuncios: solo es
 * «dentro» con el coste total confirmado; si falta el envío y artículo + comisión
 * caben, queda «por_confirmar» (nunca `dentro_presupuesto: true`).
 */
function evaluarPresupuesto(
  presupuestoCents: number | null,
  disponible: boolean,
  coste: ReturnType<typeof calcularCosteEfectivo>,
  precio: number | null,
): { estado: EstadoPresupuesto | null; dentro: boolean | null } {
  if (presupuestoCents === null) return { estado: null, dentro: null };
  if (!disponible) return { estado: "fuera", dentro: false };
  if (coste.coste_estimado_eur !== null) {
    const dentro = aCentimos(coste.coste_estimado_eur) <= presupuestoCents;
    return { estado: dentro ? "dentro" : "fuera", dentro };
  }
  const minimo = coste.coste_articulo_mas_comision_eur ?? precio;
  if (minimo !== null && aCentimos(minimo) > presupuestoCents) {
    return { estado: "fuera", dentro: false };
  }
  return { estado: "por_confirmar", dentro: null };
}

/** Un `precio_min_eur` cuenta como «alto» si llega a la mitad de la mediana resultante. */
const UMBRAL_MIN_TRUNCADO = 0.5;

function formatearEurAviso(v: number): string {
  return Number.isInteger(v) ? `${v} €` : `${v.toFixed(2).replace(".", ",")} €`;
}

/**
 * Aviso si el rango de la búsqueda recorta la muestra: con `precio_max_eur` la
 * mediana no ve lo que cuesta más (infravalora); con un `precio_min_eur` cercano a la
 * mediana tampoco ve lo barato (sobrevalora). Un mínimo bajo para quitar accesorios
 * no cuenta.
 */
function describirTruncado(
  rango: RangoBusqueda | null | undefined,
  medianaEur: number | null,
): string | null {
  if (!rango) return null;
  const max = rango.precio_max_eur ?? null;
  const min = rango.precio_min_eur ?? null;
  const minAlto =
    min !== null && min > 0 && medianaEur !== null && min >= medianaEur * UMBRAL_MIN_TRUNCADO;
  if (max === null && !minAlto) return null;
  const tramo =
    max !== null && minAlto
      ? `entre ${formatearEurAviso(min as number)} y ${formatearEurAviso(max)}`
      : max !== null
        ? `hasta ${formatearEurAviso(max)}`
        : `desde ${formatearEurAviso(min as number)}`;
  const efecto =
    max !== null && minAlto
      ? "puede no reflejar el precio real de mercado"
      : max !== null
        ? "puede infravalorar el precio real de mercado (no ve los anuncios más caros)"
        : "puede sobrevalorar el precio real de mercado (no ve los anuncios más baratos)";
  return `Muestra truncada: la búsqueda se limitó a precios ${tramo}, así que la mediana${medianaEur !== null ? ` (${formatearEurAviso(medianaEur)})` : ""} ${efecto}. Para una referencia fiable, busca sin ese límite de precio y aplica el presupuesto después.`;
}

function mediana(ordenados: number[]): number {
  return calcularPercentil(ordenados, 0.5);
}

export function analizarMercado(
  listings: Listing[],
  opts: AnalizarMercadoOpciones = {},
): AnalisisMercado {
  const modalidad: ModalidadCompra = opts.modalidad ?? "envio";
  const excluirRuido = opts.excluir_ruido ?? false;
  const ocultarNoRelevantes = opts.ocultar_no_relevantes ?? true;
  const presupuestoCents =
    opts.presupuesto_eur !== undefined ? aCentimos(opts.presupuesto_eur) : null;
  const precioNuevoCents =
    opts.precio_nuevo_eur !== undefined ? aCentimos(opts.precio_nuevo_eur) : null;
  const consultas = consultasEfectivas(opts);
  const overrides: OverridesComprable = {
    incluir_subastas: opts.incluir_subastas === true,
    incluir_reservados: opts.incluir_reservados === true,
    incluir_solo_recogida: opts.incluir_solo_recogida === true,
  };
  const hayOverrides =
    overrides.incluir_subastas || overrides.incluir_reservados || overrides.incluir_solo_recogida;

  const evaluados = listings.map((anuncio) => {
    const ev = evaluarAnuncio(anuncio, opts);
    return {
      anuncio,
      ...ev,
      generacion: extraerGeneracion(anuncio.titulo),
    };
  });

  const conteoRelevancia = { alta: 0, dudosa: 0, baja: 0, aceptados_por_agente: 0 };
  for (const e of evaluados) {
    conteoRelevancia[e.relevancia] += 1;
    if (e.aceptado) conteoRelevancia.aceptados_por_agente += 1;
  }

  // Base de la mediana: precio limpio, solo relevancia alta (o alta+dudosa si hay pocos).
  // El detector de accesorios es solo una pista (+r): no saca anuncios de la mediana
  // salvo que el agente lo pida con `excluir_ruido` (en las pruebas reales marcaba como
  // accesorio «Cuerpo Sony A7 III» o «Switch OLED + estuche + juegos»).
  // Tampoco cuentan los precios que no se pueden pagar ahora: reservados, subastas
  // (puja actual, sube hasta el cierre) y, comprando con envío, los de solo en mano.
  // El agente puede pedir que entren (overrides); se cuentan aparte para transparencia.
  const excluidosMediana = { reservados: 0, subastas: 0, solo_recogida: 0 };
  const incluidosOverride = { reservados: 0, subastas: 0, solo_recogida: 0 };
  const candidatosBase = evaluados.filter((e) => {
    if (excluirRuido && e.ruido.es_ruido) return false;
    if (e.anuncio.precio_eur === null || e.relevancia === "baja") return false;
    const motivo = motivoNoComprable(e.anuncio, modalidad, overrides);
    if (motivo === "reservado") excluidosMediana.reservados += 1;
    else if (motivo === "subasta") excluidosMediana.subastas += 1;
    else if (motivo === "solo_recogida") excluidosMediana.solo_recogida += 1;
    if (motivo === null && hayOverrides) {
      const motivoSinOverride = motivoNoComprable(e.anuncio, modalidad);
      if (motivoSinOverride === "reservado") incluidosOverride.reservados += 1;
      else if (motivoSinOverride === "subasta") incluidosOverride.subastas += 1;
      else if (motivoSinOverride === "solo_recogida") incluidosOverride.solo_recogida += 1;
    }
    return motivo === null;
  });
  const soloAlta = candidatosBase.filter((e) => e.relevancia === "alta");
  const baseMediana: "alta" | "alta+dudosa" =
    soloAlta.length >= 4 ? "alta" : "alta+dudosa";
  const baseSinAgrupar = baseMediana === "alta" ? soloAlta : candidatosBase;

  // El stock de un mismo vendedor cuenta una vez en la referencia de precio. Solo se
  // agrupa donde el vendedor es seguro: Cash Converters es una cadena con tarifa fija y
  // publica cada unidad de cada tienda (155 «nintendo switch oled» a 2 precios fijaban la
  // mediana). En Wallapop o Vinted no se agrupa: el mismo título y precio suelen ser
  // personas distintas, y en eBay no viene el nombre del vendedor.
  const vistosCadena = new Set<string>();
  const base = baseSinAgrupar.filter((e) => {
    if (e.anuncio.mercado !== "cashconverters") return true;
    const clave = `${normalizarTexto(e.anuncio.titulo)}|${e.anuncio.precio_eur}`;
    if (vistosCadena.has(clave)) return false;
    vistosCadena.add(clave);
    return true;
  });
  const anunciosAgrupados = baseSinAgrupar.length - base.length;
  const preciosSinAgrupar = baseSinAgrupar
    .map((e) => e.anuncio.precio_eur as number)
    .sort((a, b) => a - b);

  const preciosValidos = base
    .map((e) => e.anuncio.precio_eur as number)
    .sort((a, b) => a - b);

  const muestraValida = preciosValidos.length;
  const medianaGlobal = muestraValida > 0 ? mediana(preciosValidos) : null;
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

  // Medianas por generación (solo si hay ≥ 2 generaciones con ≥ 2 anuncios cada una).
  const porGeneracion = new Map<string, number[]>();
  for (const e of base) {
    if (!e.generacion) continue;
    const arr = porGeneracion.get(e.generacion) ?? [];
    arr.push(e.anuncio.precio_eur as number);
    porGeneracion.set(e.generacion, arr);
  }
  const gruposValidos = Array.from(porGeneracion.entries()).filter(
    ([, precios]) => precios.length >= 2,
  );
  const generaciones: GrupoGeneracion[] =
    gruposValidos.length >= 2
      ? gruposValidos
          .map(([generacion, precios]) => {
            const ord = [...precios].sort((a, b) => a - b);
            return {
              generacion,
              muestra: ord.length,
              mediana_eur: mediana(ord),
              min_eur: redondearEuros(ord[0]),
            };
          })
          .sort((a, b) => Number(a.generacion) - Number(b.generacion))
      : [];
  const medianaPorGeneracion = new Map(
    generaciones.map((g) => [g.generacion, g.mediana_eur]),
  );
  const preciosPorGeneracion = new Map(
    generaciones.map((g) => [
      g.generacion,
      [...(porGeneracion.get(g.generacion) ?? [])].sort((a, b) => a - b),
    ]),
  );
  const repeticionesPrecio = new Map<number, number>();
  for (const p of preciosSinAgrupar) repeticionesPrecio.set(p, (repeticionesPrecio.get(p) ?? 0) + 1);

  const avisos: string[] = [];
  const medianaSinAgrupar =
    preciosSinAgrupar.length > 0 ? mediana(preciosSinAgrupar) : null;
  if (anunciosAgrupados > 0) {
    avisos.push(
      `Cash Converters es una cadena con tarifa fija: sus unidades con el mismo título y precio cuentan como una sola oferta en la mediana (${anunciosAgrupados} anuncios agrupados). Mediana ${medianaGlobal} € con ${muestraValida} ofertas; sin agrupar sería ${medianaSinAgrupar} € con ${preciosSinAgrupar.length} anuncios. Todas las unidades siguen en el índice y se pueden comprar.`,
    );
  }
  if (generaciones.length > 0) {
    avisos.push(
      `La muestra mezcla generaciones (${generaciones.map((g) => `${g.generacion}ª: ${g.muestra}`).join(", ")}); cada anuncio con generación declarada se compara con la mediana de su generación. Concreta la generación con el usuario o filtra con \`incluir\`.`,
    );
  }
  const aceptadosFiltro = conteoRelevancia.alta + conteoRelevancia.dudosa;
  if (evaluados.length >= 10 && aceptadosFiltro <= evaluados.length * 0.05) {
    const conCriteriosAgente = consultas.some((c) => typeof c !== "string");
    avisos.push(
      `${conCriteriosAgente ? "Tus criterios" : "El filtro"} solo aceptan ${aceptadosFiltro} de ${evaluados.length} anuncios: probablemente ${conCriteriosAgente ? "son demasiado estrictos" : "no reconoce cómo se escribe el producto"}. Mira la B del índice y corrige \`criterios_relevancia\` en filtrar_resultados (palabras_clave y obligatorias exigen todas; en modelos basta una).`,
    );
  }
  if (conteoRelevancia.dudosa > 0) {
    avisos.push(
      `${conteoRelevancia.dudosa} anuncio(s) de relevancia dudosa: revisa sus títulos y usa \`aceptar_ids\` o \`descartar_ids\` en filtrar_resultados.`,
    );
  }
  const totalExcluidos =
    excluidosMediana.reservados + excluidosMediana.subastas + excluidosMediana.solo_recogida;
  if (totalExcluidos > 0) {
    const partes = [
      excluidosMediana.reservados > 0 ? `${excluidosMediana.reservados} reservado(s)` : "",
      excluidosMediana.subastas > 0 ? `${excluidosMediana.subastas} subasta(s) (puja actual, no precio final)` : "",
      excluidosMediana.solo_recogida > 0
        ? `${excluidosMediana.solo_recogida} de solo venta en persona (sin envío)`
        : "",
    ].filter(Boolean);
    avisos.push(
      `Fuera de la mediana por no poder comprarse a ese precio${modalidad === "envio" ? " con envío" : ""}: ${partes.join(", ")}. Siguen en la lista, detrás de los comprables (si quieres contarlos, \`analizar_mercado\` admite \`incluir_reservados\`, \`incluir_subastas\` e \`incluir_solo_recogida\`).`,
    );
  }
  const totalIncluidos =
    incluidosOverride.reservados + incluidosOverride.subastas + incluidosOverride.solo_recogida;
  if (totalIncluidos > 0) {
    const partes = [
      incluidosOverride.reservados > 0 ? `${incluidosOverride.reservados} reservado(s)` : "",
      incluidosOverride.subastas > 0
        ? `${incluidosOverride.subastas} subasta(s) (puja actual: el precio final puede subir)`
        : "",
      incluidosOverride.solo_recogida > 0
        ? `${incluidosOverride.solo_recogida} de solo venta en persona (sin envío)`
        : "",
    ].filter(Boolean);
    avisos.push(
      `Incluidos en la mediana, el orden y el presupuesto porque lo pediste: ${partes.join(", ")}. Siguen marcados (\`reservado\`, \`es_subasta\`, \`envio_disponible: false\`).`,
    );
  }
  const truncado = describirTruncado(opts.rango_busqueda, medianaGlobal);
  if (truncado) avisos.push(truncado);
  if (muestraValida > 0 && muestraValida < 4) {
    avisos.push(
      "Muestra pequeña (< 4 anuncios relevantes): la mediana y los percentiles son poco fiables; amplía con más profundidad o consultas alternativas.",
    );
  }

  let totalSinPrecio = 0;
  let totalRuido = 0;
  let ruidoFiltrado = 0;
  let noRelevantesOcultos = 0;
  const resultados: AnuncioAnalizado[] = [];
  const muestraNoRelevantes: ResumenRevision[] = [];

  for (const e of evaluados) {
    const { anuncio, ruido } = e;
    if (anuncio.precio_eur === null) totalSinPrecio += 1;
    if (ruido.es_ruido) {
      totalRuido += 1;
      if (excluirRuido) {
        ruidoFiltrado += 1;
        continue;
      }
    }
    if (e.relevancia === "baja" && ocultarNoRelevantes) {
      noRelevantesOcultos += 1;
      if (muestraNoRelevantes.length < 10) {
        muestraNoRelevantes.push({
          clave: claveSesion(anuncio),
          mercado: anuncio.mercado,
          titulo: anuncio.titulo,
          precio_eur: anuncio.precio_eur,
          motivos: e.motivos_relevancia,
        });
      }
      continue;
    }

    const conGrupo = e.generacion !== null && medianaPorGeneracion.has(e.generacion);
    const medianaRef = conGrupo
      ? (medianaPorGeneracion.get(e.generacion as string) as number)
      : medianaGlobal;
    const subasta = esSubasta(anuncio);
    const posicion =
      e.relevancia === "baja" || (subasta && !overrides.incluir_subastas)
        ? { desviacion_pct: null, percentil_precio: null }
        : posicionPrecio(
            anuncio.precio_eur,
            medianaRef,
            conGrupo
              ? (preciosPorGeneracion.get(e.generacion as string) ?? preciosValidos)
              : preciosValidos,
          );
    const origen = deducirOrigen(anuncio);
    const coste = calcularCosteEfectivo(anuncio, modalidad);
    const referenciaCoste =
      coste.coste_estimado_eur ??
      coste.coste_articulo_mas_comision_eur ??
      anuncio.precio_eur;

    const disponible = motivoNoComprable(anuncio, modalidad, overrides) === null;
    const presupuesto = evaluarPresupuesto(presupuestoCents, disponible, coste, anuncio.precio_eur);

    const ahorroVsNuevo =
      precioNuevoCents !== null && referenciaCoste !== null
        ? desdeCentimos(precioNuevoCents - aCentimos(referenciaCoste))
        : null;

    resultados.push({
      ...anuncio,
      desviacion_pct: posicion.desviacion_pct,
      percentil_precio: posicion.percentil_precio,
      mismo_precio:
        anuncio.precio_eur !== null ? (repeticionesPrecio.get(anuncio.precio_eur) ?? 0) : 0,
      relevancia: e.relevancia,
      motivos_relevancia: e.motivos_relevancia,
      generacion: e.generacion,
      origen: origen.origen,
      alerta_origen: origen.alerta,
      posible_ruido: ruido.es_ruido,
      motivos_ruido: ruido.motivos,
      sobrecoste_plataforma_estimado_eur:
        coste.sobrecoste_plataforma_estimado_eur,
      coste_articulo_mas_comision_eur: coste.coste_articulo_mas_comision_eur,
      envio_confirmado_eur: coste.envio_confirmado_eur,
      envio_pendiente_confirmar: coste.envio_pendiente_confirmar,
      coste_estimado_eur: coste.coste_estimado_eur,
      coste_es_estimado: coste.estimado,
      dentro_presupuesto: presupuesto.dentro,
      estado_presupuesto: presupuesto.estado,
      es_subasta: subasta,
      disponible_para_modalidad: disponible,
      ahorro_vs_nuevo_eur: ahorroVsNuevo,
      entrega: opcionesEntrega({ ...anuncio, origen: origen.origen }),
    });
  }

  // Ordena: lo relevante delante de `baja`; luego lo que se puede comprar en esta
  // modalidad (reservados, subastas y solo-en-mano con envío nunca encabezan la lista),
  // relevancia, no-ruido, con precio y menor coste efectivo.
  resultados.sort((a, b) => {
    const porBaja = Number(a.relevancia === "baja") - Number(b.relevancia === "baja");
    if (porBaja !== 0) return porBaja;
    const porDisponible =
      Number(!a.disponible_para_modalidad) - Number(!b.disponible_para_modalidad);
    if (porDisponible !== 0) return porDisponible;
    const porRelevancia = rangoRelevancia(b.relevancia) - rangoRelevancia(a.relevancia);
    if (porRelevancia !== 0) return porRelevancia;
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
    consultas,
    modalidad,
    presupuesto_eur: opts.presupuesto_eur ?? null,
    precio_nuevo_eur: opts.precio_nuevo_eur ?? null,
    estadisticas: {
      total_anuncios: listings.length,
      muestra_valida: muestraValida,
      sin_precio: totalSinPrecio,
      posible_ruido: totalRuido,
      ruido_filtrado: ruidoFiltrado,
      relevancia: conteoRelevancia,
      base_mediana: baseMediana,
      no_relevantes_ocultos: noRelevantesOcultos,
      min_eur: min,
      p25_eur: p25,
      mediana_eur: medianaGlobal,
      p75_eur: p75,
      max_eur: max,
      media_eur: media,
      muestra_sin_agrupar: preciosSinAgrupar.length,
      anuncios_agrupados: anunciosAgrupados,
      mediana_sin_agrupar_eur: medianaSinAgrupar,
      p25_sin_agrupar_eur:
        preciosSinAgrupar.length > 0 ? calcularPercentil(preciosSinAgrupar, 0.25) : null,
      generaciones,
      excluidos_mediana: excluidosMediana,
      muestra_truncada: truncado !== null,
      aviso_muestra_truncada: truncado,
      avisos,
    },
    anuncios: resultados,
    muestra_no_relevantes: muestraNoRelevantes,
    resumen_por_mercado: resumirPorMercado(resultados),
    ...(hayOverrides
      ? {
          inclusiones_agente: {
            incluir_subastas: overrides.incluir_subastas === true,
            incluir_reservados: overrides.incluir_reservados === true,
            incluir_solo_recogida: overrides.incluir_solo_recogida === true,
            incluidos: incluidosOverride,
          },
        }
      : {}),
  };
}

/** Candidato compacto para resolver en 2-3 llamadas (buscar → inspeccionar → mostrar). */
export interface CandidatoDestacado {
  /** Referencia corta del índice (`b1.4`) o `mercado:id` si no está en un lote. */
  ref: string;
  mercado: Listing["mercado"];
  titulo: string;
  url: string;
  /** Precio limpio del artículo (sin comisiones ni envío). */
  precio_eur: number | null;
  /** Comisión orientativa de plataforma, aparte del precio. */
  sobrecoste_plataforma_estimado_eur: number | null;
  coste_articulo_mas_comision_eur: number | null;
  envio_confirmado_eur: number | null;
  coste_estimado_eur: number | null;
  desviacion_pct: number | null;
  percentil_precio: number | null;
  relevancia: NivelRelevancia;
  estado_presupuesto: EstadoPresupuesto | null;
  reservado: boolean | null;
  es_subasta: boolean;
  envio_disponible: boolean | null;
  posible_ruido: boolean;
  alerta_origen: string | null;
}

/**
 * Los mejores anuncios ya ordenados por el análisis (relevantes y comprables en la
 * modalidad, o elegibles por override) con su ref, listos para `inspeccionar_lote`.
 * Excluye por defecto los `posible_ruido` salvo que no quede ningún candidato limpio.
 */
export function seleccionarMejoresCandidatos(
  analisis: AnalisisMercado,
  refDe: (anuncio: Listing) => string,
  max = 8,
): CandidatoDestacado[] {
  if (max <= 0) return [];
  const elegibles = analisis.anuncios.filter(
    (a) => a.relevancia !== "baja" && a.disponible_para_modalidad && a.precio_eur !== null,
  );
  // Fuera los posibles accesorios/lotes/reparaciones (los aceptados por el agente ya
  // llegan sin ruido); solo si no queda ninguno limpio se devuelven los dudosos.
  const sinRuido = elegibles.filter((a) => !a.posible_ruido);
  return (sinRuido.length > 0 ? sinRuido : elegibles)
    .slice(0, max)
    .map((a) => ({
      ref: refDe(a),
      mercado: a.mercado,
      titulo: a.titulo,
      url: a.url,
      precio_eur: a.precio_eur,
      sobrecoste_plataforma_estimado_eur: a.sobrecoste_plataforma_estimado_eur,
      coste_articulo_mas_comision_eur: a.coste_articulo_mas_comision_eur,
      envio_confirmado_eur: a.envio_confirmado_eur,
      coste_estimado_eur: a.coste_estimado_eur,
      desviacion_pct: a.desviacion_pct,
      percentil_precio: a.percentil_precio,
      relevancia: a.relevancia,
      estado_presupuesto: a.estado_presupuesto,
      reservado: a.reservado,
      es_subasta: a.es_subasta,
      envio_disponible: a.envio_disponible,
      posible_ruido: a.posible_ruido,
      alerta_origen: a.alerta_origen,
    }));
}

function resumirPorMercado(anuncios: AnuncioAnalizado[]): ResumenMercado[] {
  const porMercado = new Map<Listing["mercado"], AnuncioAnalizado[]>();
  for (const a of anuncios.filter((x) => x.relevancia !== "baja")) {
    const lista = porMercado.get(a.mercado) ?? [];
    lista.push(a);
    porMercado.set(a.mercado, lista);
  }
  return Array.from(porMercado.entries())
    .map(([mercado, lista]) => {
      // Subastas, reservados y (con envío) solo-en-mano no se pueden comprar a ese
      // precio: no marcan el mínimo ni la mediana de la plataforma.
      const precios = lista
        .filter((a) => a.disponible_para_modalidad)
        .map((a) => a.precio_eur)
        .filter((p): p is number => p !== null)
        .sort((x, y) => x - y);
      return {
        mercado,
        anuncios: lista.length,
        min_eur: precios.length ? redondearEuros(precios[0]) : null,
        mediana_eur: precios.length ? mediana(precios) : null,
        con_envio_confirmado: lista.filter((a) => a.envio_confirmado_eur !== null).length,
        fuera_de_espana: lista.filter(
          (a) => a.origen === "ue" || a.origen === "fuera_ue" || a.origen === "es_canarias",
        ).length,
      };
    })
    .sort((x, y) => y.anuncios - x.anuncios);
}

export interface RevisionAgente {
  instrucciones: string;
  /** Índice compacto de todo el lote (todos los niveles), si se pidió. */
  indice_lote?: IndiceLote;
  dudosos: ResumenRevision[];
  muestra_no_relevantes: ResumenRevision[];
  /** Chollos aparentes con motivos concretos para inspeccionarlos antes de recomendarlos. */
  precios_a_verificar: ResumenRevision[];
}

/**
 * Capa 2 del filtro: lista compacta de lo que el LLM debe juzgar leyendo títulos
 * (dudosos) y una muestra de lo descartado para detectar falsos negativos.
 */
export function construirRevisionAgente(
  analisis: AnalisisMercado,
  maxDudosos = 30,
  indice?: IndiceLote,
): RevisionAgente {
  const dudosos = analisis.anuncios
    .filter((a) => a.relevancia === "dudosa")
    .slice(0, maxDudosos)
    .map((a) => ({
      clave: claveSesion(a),
      mercado: a.mercado,
      titulo: a.titulo,
      precio_eur: a.precio_eur,
      motivos: a.motivos_relevancia,
    }));
  const hayGeneraciones = analisis.estadisticas.generaciones.length > 0;
  const precios_a_verificar = analisis.anuncios
    .filter(
      (a) =>
        a.relevancia !== "baja" &&
        a.disponible_para_modalidad &&
        a.desviacion_pct !== null &&
        a.desviacion_pct <= DESVIACION_A_VERIFICAR_PCT,
    )
    .map((a) => {
      const motivos: string[] = [];
      const bajo = Math.abs(a.desviacion_pct as number);
      const posicion = `${bajo} % bajo la mediana (percentil ${a.percentil_precio})`;
      if ((a.desviacion_pct as number) < DESVIACION_MUY_BAJA_PCT) {
        motivos.push(`${posicion}: tan bajo que puede ser estafa, avería, pieza o error de precio`);
      } else if ((a.desviacion_pct as number) <= -35) {
        motivos.push(`${posicion}: el precio no dice nada del estado; mira descripción, fotos y vendedor`);
      }
      // Solo es llamativo si el precio repetido es el mínimo de la muestra (suelo del
      // filtro o reclamo); un precio redondo repetido (600 €) es normal.
      if (a.mismo_precio >= 5 && a.precio_eur === analisis.estadisticas.min_eur) {
        motivos.push(`${a.mismo_precio} anuncios exactamente a ${a.precio_eur} €, el mínimo de la muestra: puede ser el suelo del filtro de precio o un precio de reclamo`);
      }
      if (hayGeneraciones && !a.generacion) {
        motivos.push("no declara generación en una muestra con varias: puede ser un modelo antiguo");
      }
      if (a.alerta_origen) motivos.push(a.alerta_origen);
      if (a.posible_ruido) motivos.push(`posible accesorio/defecto: ${a.motivos_ruido.join(", ")}`);
      if (a.relevancia === "dudosa") motivos.push("relevancia dudosa");
      return {
        clave: claveSesion(a),
        mercado: a.mercado,
        titulo: a.titulo,
        precio_eur: a.precio_eur,
        motivos,
      };
    })
    .filter((c) => c.motivos.length > 0)
    .slice(0, 12);
  const conCriterios = analisis.consultas.some((c) => typeof c !== "string");
  const instrucciones = [
    indice
      ? `\`indice_lote\` lista ${indice.alcance === "lote completo" ? "TODO el lote" : `todos los ${indice.alcance}`} (${indice.total_anuncios} anuncios${indice.lineas_omitidas > 0 ? `, ${indice.lineas_omitidas} líneas omitidas por tamaño` : ""}) con su nivel: léelo entero. Si ves errores que se repiten (negaciones como «no oled», piezas, otra variante, títulos válidos en B), corrige \`criterios_relevancia\` en filtrar_resultados; para casos sueltos usa sus refs (b1.17) en aceptar_ids/descartar_ids. La mediana solo es fiable cuando la A está limpia.`
      : "",
    conCriterios
      ? "Filtro aplicado con tus `criterios_relevancia`: los anuncios `baja` (variante excluida, otro modelo, falta un término obligatorio, otra capacidad/talla/generación) no cuentan en la mediana ni se muestran."
      : "Filtro básico automático aplicado (listas fijas de marcas/variantes): los anuncios `baja` (otro modelo/variante/capacidad/talla o sin relación) no cuentan en la mediana ni se muestran. Si ves fallos, pasa `criterios_relevancia` a filtrar_resultados con tus propias reglas.",
    dudosos.length > 0
      ? "Lee los títulos de `dudosos` y decide tú: llama a filtrar_resultados con `aceptar_ids` (son el producto pedido) y/o `descartar_ids` (no lo son), y vuelve a analizar."
      : "No hay anuncios dudosos que revisar.",
    "Revisa también los `alta`: el filtro no distingue generaciones sin número, ediciones, estado o packs; descarta lo que no encaje con lo que pidió el usuario.",
    analisis.muestra_no_relevantes.length > 0
      ? "Si en `muestra_no_relevantes` ves anuncios que SÍ son el producto (títulos traducidos o abreviados), recupéralos con `aceptar_ids`."
      : "",
    precios_a_verificar.length > 0
      ? "Los anuncios de `precios_a_verificar` tienen un precio llamativo con un motivo de duda: inspecciónalos antes de recomendarlos y explica la duda al usuario."
      : "",
  ]
    .filter(Boolean)
    .join(" ");
  return {
    instrucciones,
    ...(indice ? { indice_lote: indice } : {}),
    dudosos,
    muestra_no_relevantes: analisis.muestra_no_relevantes,
    precios_a_verificar,
  };
}
