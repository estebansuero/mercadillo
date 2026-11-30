import {
  aCentimos,
  calcularCosteEfectivo,
  desdeCentimos,
  redondearEuros,
} from "./fees.js";
import type { IndiceLote } from "./indice.js";
import type { Listing, ModalidadCompra } from "./schema.js";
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
  ["mando", "mandos", "joystick"],
  ["cabezal", "cabezales", "cepillo", "cepillos", "brosse", "spazzola"],
  ["soporte", "soportes"],
  ["cuadro", "frameset", "frame set", "telaio"],
  ["correa", "correas", "bracciale", "strap", "bracelet"],
  ["pegatina", "pegatinas", "skin", "skins", "vinilo"],
  ["cuerpo motor", "solo cuerpo", "solo motor", "bloc moteur", "block moteur", "corpo motore", "corpo", "corps", "cuerpo"],
  ["motor", "moteur", "motore"],
  ["bateria", "baterias", "batterie", "battery", "batteria"],
  ["base de carga", "dock", "docking", "station de charge"],
  ["empunadura", "mango"],
  ["accesorios", "accesorio", "accessoires", "accessori", "accessories", "recambio original"],
];

/**
 * Términos ambiguos que también describen el producto completo («bici con cuadro
 * de carbono», «reloj con correa»): solo cuentan como ruido al inicio del título
 * o precedidos de «solo/only/seulement».
 */
const RUIDO_SOLO_AL_INICIO = new Set([
  "cuerpo", "motor", "moteur", "motore", "bateria", "baterias", "batterie", "battery",
  "batteria", "base de carga", "dock", "docking", "station de charge", "empunadura",
  "mango", "accesorios", "accesorio", "accessoires", "accessori", "accessories",
  "mando", "mandos", "joystick", "cabezal", "cabezales",
  "cepillo", "cepillos", "brosse", "spazzola", "soporte", "soportes", "cuadro",
  "frameset", "frame set", "telaio", "correa", "correas", "bracciale", "strap",
  "bracelet", "corpo", "corps", "skin", "skins", "vinilo",
]);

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
    `(?:^|\\s)(?:con|incluye|incluyendo|mas|y|\\+|with|avec|com|mit|inkl|incl|incluso|e)(?:\\s+[a-z0-9]+){0,3}\\s+(?:y\\s+|and\\s+|et\\s+)?${esc}(?:$|\\s)`,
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
      if (RUIDO_SOLO_AL_INICIO.has(palabra)) {
        const esc = escaparRegex(palabra);
        const alInicio = new RegExp(
          `^(?:(?:nuevo|nueva|original|oficial|new|neuf|nuovo)\\s+)?${esc}(?:$|\\s)|(?:^|\\s)(?:solo|only|seulement|just)\\s+(?:el\\s+|la\\s+|the\\s+|le\\s+)?${esc}(?:$|\\s)`,
        );
        if (alInicio.test(tituloNorm)) motivos.push(palabra);
        continue;
      }
      if (!esAccesorioComoExtra(tituloNorm, palabra)) {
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
  dentro_presupuesto: boolean | null;
  ahorro_vs_nuevo_eur: number | null;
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
  /** Mediana por generación cuando la muestra mezcla varias (p. ej. Kindle 10ª/11ª). */
  generaciones: GrupoGeneracion[];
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
  /** Comparativa por plataforma (solo anuncios relevantes, sin ruido). */
  resumen_por_mercado: ResumenMercado[];
  /** Alternativas que conviene enseñar al usuario según distintos criterios. */
  alternativas: AlternativaDestacada[];
}

export interface ResumenMercado {
  mercado: Listing["mercado"];
  anuncios: number;
  min_eur: number | null;
  mediana_eur: number | null;
  con_envio_confirmado: number;
  fuera_de_espana: number;
}

export interface AlternativaDestacada {
  criterio:
    | "mas_barato"
    | "mas_barato_en_espana"
    | "con_garantia"
    | "vendedor_mejor_valorado"
    | "mejor_estado";
  descripcion: string;
  clave: string;
  mercado: Listing["mercado"];
  titulo: string;
  precio_eur: number | null;
  coste_referencia_eur: number | null;
  url: string;
  notas: string[];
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
  // Wallapop no da ubicación en las tarjetas: muchos vendedores canarios lo ponen en el título.
  const tituloNorm =
    anuncio.mercado === "wallapop" && anuncio.titulo ? normalizarTexto(anuncio.titulo) : "";
  const tituloCanarias =
    Boolean(tituloNorm) &&
    ["canarias", "tenerife", "gran canaria", "lanzarote", "fuerteventura"].some((z) =>
      contieneTermino(tituloNorm, z),
    );

  if (tituloCanarias || (ubic && contiene(ZONAS_CANARIAS))) {
    return {
      origen: "es_canarias",
      alerta:
        "Envío desde Canarias: fuera del territorio IVA UE; a península puede requerir DUA/aduana y más días.",
    };
  }
  if (ubic && contiene(ZONAS_FUERA_IVA)) {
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
  if (
    anuncio.mercado === "wallapop" ||
    anuncio.mercado === "milanuncios" ||
    anuncio.mercado === "cashconverters"
  ) {
    return { origen: "es", alerta: null };
  }
  // Vinted no expone el país en las tarjetas: el idioma del título es una buena pista.
  if (anuncio.mercado === "vinted" && anuncio.titulo) {
    const idioma = idiomaProbable(anuncio.titulo);
    if (idioma && idioma !== "es") {
      return {
        origen: "ue",
        alerta: `Título en ${NOMBRE_IDIOMA[idioma]}: probablemente vendedor de otro país de la UE; el envío internacional suele costar bastante más (confírmalo en la ficha).`,
      };
    }
  }
  return { origen: null, alerta: null };
}

const NOMBRE_IDIOMA: Record<string, string> = {
  fr: "francés",
  it: "italiano",
  de: "alemán",
  nl: "neerlandés",
  pt: "portugués",
  en: "inglés",
};

const MARCADORES_IDIOMA: Record<string, string[]> = {
  es: ["talla", "nuevo", "nueva", "con", "para", "estado", "chaqueta", "negro", "negra", "blanco", "usado", "hombre", "mujer"],
  fr: ["taille", "neuf", "neuve", "avec", "etat", "tres", "veste", "polaire", "noir", "noire", "homme", "femme", "pour"],
  it: ["taglia", "nuovo", "nuova", "giacca", "usato", "nero", "nera", "uomo", "donna", "colore", "della", "perfetto"],
  de: ["grosse", "neu", "mit", "und", "jacke", "schwarz", "herren", "damen", "gebraucht"],
  nl: ["maat", "nieuw", "zwart", "heren", "dames", "met", "jas"],
  pt: ["tamanho", "novo", "nova", "casaco", "preto", "homem", "mulher", "usado"],
  en: ["size", "new", "with", "jacket", "black", "mens", "womens", "used", "condition", "great"],
};

/** Idioma probable de un título por palabras marcadoras (null si no hay evidencia). */
export function idiomaProbable(titulo: string): string | null {
  const tokens = new Set(normalizarTexto(titulo).split(" "));
  let mejor: string | null = null;
  let mejorPuntos = 0;
  for (const [idioma, marcadores] of Object.entries(MARCADORES_IDIOMA)) {
    const puntos = marcadores.filter((m) => tokens.has(m)).length;
    if (puntos > mejorPuntos) {
      mejor = idioma;
      mejorPuntos = puntos;
    }
  }
  return mejorPuntos > 0 ? mejor : null;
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

  // Base de la mediana: precio limpio, sin ruido, solo relevancia alta (o alta+dudosa si hay pocos).
  const candidatosBase = evaluados.filter(
    (e) => !e.ruido.es_ruido && e.anuncio.precio_eur !== null && e.relevancia !== "baja",
  );
  const soloAlta = candidatosBase.filter((e) => e.relevancia === "alta");
  const baseMediana: "alta" | "alta+dudosa" =
    soloAlta.length >= 4 ? "alta" : "alta+dudosa";
  const base = baseMediana === "alta" ? soloAlta : candidatosBase;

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
  for (const p of preciosValidos) repeticionesPrecio.set(p, (repeticionesPrecio.get(p) ?? 0) + 1);

  const avisos: string[] = [];
  if (generaciones.length > 0) {
    avisos.push(
      `La muestra mezcla generaciones (${generaciones.map((g) => `${g.generacion}ª: ${g.muestra}`).join(", ")}); cada anuncio con generación declarada se compara con la mediana de su generación. Concreta la generación con el usuario o filtra con \`incluir\`.`,
    );
  }
  if (conteoRelevancia.dudosa > 0) {
    avisos.push(
      `${conteoRelevancia.dudosa} anuncio(s) de relevancia dudosa: revisa sus títulos y usa \`aceptar_ids\` o \`descartar_ids\` en filtrar_resultados.`,
    );
  }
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
    const posicion =
      e.relevancia === "baja"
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
      dentro_presupuesto: dentroPresupuesto,
      ahorro_vs_nuevo_eur: ahorroVsNuevo,
    });
  }

  // Ordena: relevancia, luego no-ruido, con precio y menor coste artículo+comisión.
  resultados.sort((a, b) => {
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
      generaciones,
      avisos,
    },
    anuncios: resultados,
    muestra_no_relevantes: muestraNoRelevantes,
    resumen_por_mercado: resumirPorMercado(resultados),
    alternativas: destacarAlternativas(resultados),
  };
}

function costeReferencia(a: AnuncioAnalizado): number | null {
  return a.coste_estimado_eur ?? a.coste_articulo_mas_comision_eur ?? a.precio_eur;
}

function comparablesValidos(anuncios: AnuncioAnalizado[]): AnuncioAnalizado[] {
  return anuncios.filter(
    (a) =>
      a.relevancia !== "baja" &&
      !a.posible_ruido &&
      a.precio_eur !== null &&
      a.reservado !== true &&
      // Un precio < 45 % de la mediana necesita explicación antes de proponerse.
      (a.desviacion_pct === null || a.desviacion_pct >= DESVIACION_MUY_BAJA_PCT),
  );
}

function resumirPorMercado(anuncios: AnuncioAnalizado[]): ResumenMercado[] {
  const porMercado = new Map<Listing["mercado"], AnuncioAnalizado[]>();
  for (const a of anuncios.filter((x) => x.relevancia !== "baja" && !x.posible_ruido)) {
    const lista = porMercado.get(a.mercado) ?? [];
    lista.push(a);
    porMercado.set(a.mercado, lista);
  }
  return Array.from(porMercado.entries())
    .map(([mercado, lista]) => {
      const precios = lista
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

const ESTADOS_TOP = /nuevo|precintad|a estrenar|como nuevo|sin estrenar|neuf|nuovo|new|mint|excelente|impecable/i;

/**
 * Alternativas para comparar según distintos criterios (no solo el precio): la más
 * barata, la más barata sin aduanas/envío internacional, con garantía de tienda,
 * con vendedor mejor valorado y en mejor estado declarado.
 */
function destacarAlternativas(anuncios: AnuncioAnalizado[]): AlternativaDestacada[] {
  const validos = comparablesValidos(anuncios).sort(
    (a, b) => (costeReferencia(a) ?? Infinity) - (costeReferencia(b) ?? Infinity),
  );
  if (validos.length === 0) return [];
  const usados = new Set<string>();
  const salida: AlternativaDestacada[] = [];
  const notasDe = (a: AnuncioAnalizado): string[] => {
    const notas: string[] = [];
    if (a.estado) notas.push(`estado: ${a.estado}`);
    if (a.garantia) notas.push(a.garantia);
    if (a.vendedor_valoracion !== null) {
      notas.push(
        `vendedor ${a.vendedor_valoracion.toFixed(1)}★${a.vendedor_opiniones !== null ? ` (${a.vendedor_opiniones})` : ""}`,
      );
    }
    if (a.envio_confirmado_eur !== null) notas.push(`envío ${a.envio_confirmado_eur} € confirmado`);
    else if (a.envio_pendiente_confirmar) notas.push("envío por confirmar");
    if (a.alerta_origen) notas.push(a.alerta_origen);
    if (a.relevancia === "dudosa") notas.push("relevancia dudosa: confirma que es el modelo pedido");
    return notas;
  };
  const anadir = (
    criterio: AlternativaDestacada["criterio"],
    descripcion: string,
    a: AnuncioAnalizado | undefined,
  ) => {
    if (!a) return;
    const clave = claveSesion(a);
    if (usados.has(clave) && criterio !== "mas_barato") {
      // Mismo anuncio que otro criterio: lo indicamos sin duplicar la tarjeta.
      const previo = salida.find((s) => s.clave === clave);
      previo?.notas.push(`también: ${descripcion.toLowerCase()}`);
      return;
    }
    usados.add(clave);
    salida.push({
      criterio,
      descripcion,
      clave,
      mercado: a.mercado,
      titulo: a.titulo,
      precio_eur: a.precio_eur,
      coste_referencia_eur: costeReferencia(a),
      url: a.url,
      notas: notasDe(a),
    });
  };

  anadir("mas_barato", "Más barato (precio + comisión orientativa)", validos[0]);
  anadir(
    "mas_barato_en_espana",
    "Más barato desde España peninsular/Baleares (sin aduanas ni envío internacional)",
    validos.find((a) => a.origen === "es"),
  );
  anadir(
    "con_garantia",
    "Con garantía de tienda",
    validos.find((a) => a.garantia !== null || a.mercado === "cashconverters"),
  );
  anadir(
    "vendedor_mejor_valorado",
    "Vendedor mejor valorado (≥ 4,8★ y ≥ 10 opiniones), el más barato entre ellos",
    validos.find(
      (a) => (a.vendedor_valoracion ?? 0) >= 4.8 && (a.vendedor_opiniones ?? 0) >= 10,
    ),
  );
  anadir(
    "mejor_estado",
    "Mejor estado declarado (nuevo / como nuevo), el más barato entre ellos",
    validos.find((a) => ESTADOS_TOP.test(`${a.estado ?? ""} ${a.titulo}`)),
  );
  return salida;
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
      ? `\`indice_lote\` lista TODO el lote (${indice.total_anuncios} anuncios${indice.lineas_omitidas > 0 ? `, ${indice.lineas_omitidas} líneas omitidas por tamaño` : ""}) con su nivel: léelo entero. Si ves errores que se repiten (negaciones como «no oled», piezas, otra variante, títulos válidos en B), corrige \`criterios_relevancia\` en filtrar_resultados; para casos sueltos usa sus refs (b1.17) en aceptar_ids/descartar_ids. La mediana solo es fiable cuando la A está limpia.`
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
