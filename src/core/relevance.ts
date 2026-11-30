/**
 * Filtro básico y determinista de relevancia (capa 1 de 2).
 *
 * Decide si el título de un anuncio corresponde al producto pedido sin red ni
 * modelos ML, y devuelve un nivel con motivos legibles para que el agente (capa 2,
 * el LLM) revise solo los casos dudosos:
 *
 * - `alta`: menciona todos los códigos de modelo y las palabras clave del producto.
 * - `dudosa`: probablemente es el producto, pero falta algo o hay un sufijo de
 *   modelo distinto (p. ej. «X100VI» al buscar «X100V», o un título traducido).
 * - `baja`: otro modelo/variante (Pro, Mini, Ti…), otra capacidad o talla, o un
 *   título que no tiene nada que ver (rellenos de Wallapop cuando hay pocos resultados).
 *
 * Los anuncios `baja` nunca entran en la mediana ni en las alternativas.
 *
 * Si el agente aporta `criterios_relevancia` (modelos, palabras clave, variantes
 * excluidas…), se aplican esos criterios en lugar de analizar la consulta con
 * las listas fijas de este módulo, que quedan como respaldo para la CLI.
 */

import type { CriteriosRelevancia } from "./schema.js";

export type NivelRelevancia = "alta" | "dudosa" | "baja";

export interface EvaluacionRelevancia {
  nivel: NivelRelevancia;
  motivos: string[];
  /** Consulta (de entre las alternativas) que mejor encaja con el título. */
  consulta: string | null;
}

const RANGO: Record<NivelRelevancia, number> = { alta: 2, dudosa: 1, baja: 0 };

export function rangoRelevancia(nivel: NivelRelevancia): number {
  return RANGO[nivel];
}

const PALABRAS_VACIAS = new Set([
  // es
  "de", "del", "la", "el", "los", "las", "un", "una", "unos", "unas", "y", "e", "o",
  "con", "sin", "para", "por", "en", "al", "a",
  // en
  "the", "and", "with", "for", "of", "an", "in", "on",
  // fr / it / pt / de
  "le", "les", "des", "du", "et", "avec", "pour", "il", "lo", "gli", "di", "da",
  "per", "com", "um", "uma", "der", "die", "das", "und", "mit", "fur",
]);

/** Descriptores de estado, embalaje o color: no deciden si el anuncio es el producto. */
const DESCRIPTORES = new Set([
  "usado", "usada", "usados", "usadas", "nuevo", "nueva", "nuevos", "nuevas",
  "seminuevo", "seminueva", "segunda", "mano", "original", "originales", "oficial",
  "caja", "precintado", "precintada", "pocos", "poco", "uso", "disparos", "perfecto",
  "perfecta", "estado", "buen", "bueno", "buena", "como", "edicion", "version",
  "modelo", "completo", "completa", "garantia", "factura", "barato", "barata",
  "oferta", "chollo", "urge", "vendo", "venta", "talla", "plata", "negro", "negra",
  "blanco", "blanca", "gris", "azul", "rojo", "roja", "verde", "rosa", "dorado",
  "dorada", "oro", "amarillo", "amarilla", "morado", "violeta", "beige", "naranja",
  "silver", "black", "white", "gold", "used", "new", "box",
]);

/**
 * Marcas habituales: si van al principio de la consulta son opcionales en el
 * título (muchos anuncios dicen «Switch OLED» sin «Nintendo»).
 */
const MARCAS = new Set([
  "apple", "samsung", "xiaomi", "google", "huawei", "oneplus", "oppo", "motorola",
  "sony", "nintendo", "microsoft", "amazon", "dyson", "lego", "canon", "nikon",
  "fujifilm", "fuji", "sigma", "tamron", "panasonic", "olympus", "leica", "dji",
  "gopro", "roland", "korg", "yamaha", "fender", "gibson", "teenage", "engineering",
  "seiko", "casio", "citizen", "omega", "garmin", "patagonia", "orbea", "specialized",
  "trek", "giant", "cannondale", "nvidia", "amd", "intel", "asus", "msi", "gigabyte",
  "zotac", "evga", "lenovo", "dell", "hp", "acer", "logitech", "razer", "bose", "jbl",
  "sennheiser", "philips", "bosch", "makita", "dewalt", "nike", "adidas", "pfu",
  "the", "north", "face", "playstation", "xbox", "valve", "steam",
]);

/** Variantes que distinguen modelos dentro de una misma familia. */
const VARIANTES = new Set([
  "pro", "max", "mini", "plus", "lite", "ultra", "ti", "xl", "ii", "iii", "iv",
  "mk2", "mkii", "mk3", "mkiii",
]);

/** Traducciones frecuentes en títulos auto-traducidos (eBay) o de Vinted europeo. */
const SINONIMOS: Record<string, string> = {
  professional: "profesional",
  hybrid: "hibrido",
  hybride: "hibrido",
  ibrido: "hibrido",
  type: "tipo",
  edition: "edicion",
  edizione: "edicion",
  limited: "limitada",
  limitee: "limitada",
  special: "especial",
  speciale: "especial",
  generation: "generacion",
  generazione: "generacion",
  generacao: "generacion",
  gen: "generacion",
  founder: "founders",
  medium: "m",
  mediana: "m",
  mediano: "m",
  large: "l",
  grande: "l",
  small: "s",
  pequena: "s",
  pequeno: "s",
};

const UNIDADES_SUFIJO = "(?:mm|cm|gb|tb|mp|hz|w)";

function normalizarParaRelevancia(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/\p{Mark}+/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .map((t) => SINONIMOS[t] ?? t)
    .join(" ");
}

function escapar(texto: string): string {
  return texto.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** «tr-8s» → «tr\s?8\s?s» (admite «TR8S», «TR 8S», «TR-8S»). */
function patronModelo(modelo: string): string {
  const trozos = modelo
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map((t) => SINONIMOS[t] ?? t)
    .flatMap((t) => t.match(/[a-z]+|\d+/g) ?? []);
  return trozos.map(escapar).join("\\s?");
}

/** Piezas de la consulta (modelo, palabras, marcas) tal y como aparecen en un título normalizado. */
function piezasConsulta(consulta: ConsultaAnalizada): Set<string> {
  const piezas = new Set<string>([...consulta.palabras, ...consulta.marcasIniciales]);
  for (const modelo of consulta.modelos) {
    const partes = modelo
      .split(/[^a-z0-9]+/)
      .filter(Boolean)
      .map((t) => SINONIMOS[t] ?? t);
    partes.forEach((p) => piezas.add(p));
    piezas.add(partes.join(""));
    for (const p of partes) {
      for (const t of p.match(/[a-z]+|\d+/g) ?? []) piezas.add(t);
    }
  }
  return piezas;
}

interface ConsultaAnalizada {
  original: string;
  modelos: string[];
  palabras: string[];
  marcasIniciales: string[];
  variantes: string[];
  capacidades: string[];
  talla: string | null;
}

function normalizarTalla(valor: string): string {
  const v = SINONIMOS[valor] ?? valor;
  return v;
}

function analizarConsulta(consulta: string): ConsultaAnalizada {
  const crudo = consulta
    .normalize("NFD")
    .replace(/\p{Mark}+/gu, "")
    .toLowerCase();

  let talla: string | null = null;
  const matchTalla = crudo.match(/\b(?:talla|size|taille|taglia|tg)\s*([a-z0-9]{1,4})\b/);
  if (matchTalla?.[1]) talla = normalizarTalla(matchTalla[1]);
  const sinTalla = matchTalla ? crudo.replace(matchTalla[0], " ") : crudo;

  // Tokens conservando guiones internos («tr-8s», «retro-x», «18-35»).
  const tokens = sinTalla
    .split(/\s+/)
    .map((t) => t.replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, ""))
    .filter(Boolean);

  const modelos: string[] = [];
  const palabras: string[] = [];
  const marcasIniciales: string[] = [];
  const variantes: string[] = [];
  const capacidades: string[] = [];
  let enCabecera = true;

  for (const tokenCrudo of tokens) {
    const token = SINONIMOS[tokenCrudo] ?? tokenCrudo;
    const compacto = token.replace(/[^a-z0-9]/g, "");
    if (!compacto) continue;

    if (/^\d+(?:gb|tb)$/.test(compacto)) {
      capacidades.push(compacto);
      enCabecera = false;
      continue;
    }
    // Apertura (f1.8, f/2.8): atributo, no decide relevancia.
    if (/^f\d/.test(compacto) && /^f[\d.,/]+$/.test(token.replace(/\//g, ""))) {
      enCabecera = false;
      continue;
    }
    if (VARIANTES.has(compacto)) {
      variantes.push(compacto);
      enCabecera = false;
      continue;
    }
    if (/\d/.test(compacto) || /^[a-z0-9]+-[a-z0-9]+/.test(token)) {
      modelos.push(token);
      enCabecera = false;
      continue;
    }
    if (PALABRAS_VACIAS.has(compacto) || DESCRIPTORES.has(compacto)) {
      continue;
    }
    if (enCabecera && MARCAS.has(compacto)) {
      marcasIniciales.push(compacto);
      continue;
    }
    enCabecera = false;
    if (compacto.length >= 2) palabras.push(compacto);
  }

  return {
    original: consulta,
    modelos,
    palabras,
    marcasIniciales,
    variantes,
    capacidades,
    talla,
  };
}

function tokensTitulo(tituloNorm: string): Set<string> {
  return new Set(tituloNorm.split(" ").filter(Boolean));
}

type ResultadoModelo = "exacto" | "sufijo" | "falta" | "conflicto";

function evaluarModelo(tituloNorm: string, modelo: string): ResultadoModelo {
  const patron = patronModelo(modelo);
  if (!patron) return "exacto";
  const exacto = new RegExp(
    `(?:^|\\s)${patron}${UNIDADES_SUFIJO}?(?=$|\\s)`,
  );
  if (exacto.test(tituloNorm)) return "exacto";

  const prefijo = new RegExp(`(?:^|\\s)${patron}([a-z0-9]+)(?=$|\\s)`);
  const conSufijo = tituloNorm.match(prefijo);
  if (conSufijo) {
    const sufijo = conSufijo[1] ?? "";
    // Código terminado en número + sufijo regional corto (SKX007J, SKX007K2): mismo modelo.
    if (VARIANTES.has(sufijo)) return "conflicto"; // «3080Ti» al buscar «3080»
    if (/\d$/.test(modelo) && /^[a-z]\d?$/.test(sufijo)) {
      return "exacto";
    }
    return "sufijo";
  }

  // ¿Hay un código «hermano» con otros dígitos/sufijo? (v15 vs v11, tr-8 vs tr-8s, m2 vs m1)
  const compacto = modelo.replace(/[^a-z0-9]/g, "");
  const letras = compacto.match(/^[a-z]+/)?.[0] ?? "";
  const digitos = compacto.match(/\d+/)?.[0] ?? "";
  if (letras && digitos) {
    const hermano = new RegExp(
      `(?:^|\\s)${escapar(letras)}\\s?(\\d+)\\s?([a-z]*)(?=$|\\s)`,
      "g",
    );
    const sufijoModelo = compacto.slice(letras.length + digitos.length);
    let parecido = false;
    for (const m of tituloNorm.matchAll(hermano)) {
      const sufijo = m[2] ?? "";
      if (m[1] === digitos && sufijo === sufijoModelo) continue;
      // Mismo número y el sufijo acaba en el pedido («alpha7 mkiii» al buscar
      // «alpha 7 iii»): puede ser una forma de escribirlo → que lo revise el agente.
      if (m[1] === digitos && sufijoModelo && sufijo.endsWith(sufijoModelo)) {
        parecido = true;
        continue;
      }
      return "conflicto";
    }
    if (parecido) return "sufijo";
  } else if (!letras && /^\d{2,}$/.test(compacto)) {
    // Número de modelo puro (iPhone 13, LEGO 75192): otro número de igual longitud.
    const numeros = new RegExp(
      `(?:^|\\s)(\\d{${compacto.length}})(?!\\s?(?:gb|tb|mm|cm|mp|hz|w|ml|kg|g)\\b)(?=$|\\s)`,
      "g",
    );
    for (const m of tituloNorm.matchAll(numeros)) {
      if (m[1] !== compacto) return "conflicto";
    }
  }
  return "falta";
}

function evaluarContraConsulta(
  tituloNorm: string,
  consulta: ConsultaAnalizada,
): EvaluacionRelevancia {
  const motivos: string[] = [];
  const tokens = tokensTitulo(tituloNorm);
  let nivel: NivelRelevancia = "alta";
  const bajar = (a: NivelRelevancia) => {
    if (RANGO[a] < RANGO[nivel]) nivel = a;
  };

  // 1. Variantes de modelo (Pro/Max/Mini/Ti/Lite…) pegadas a una pieza de la consulta
  //    («iPhone 13 Pro», «MacBook Pro», «3080 Ti»), no sueltas («V11 Absolute Pro»).
  const lista = tituloNorm.split(" ").filter(Boolean);
  const piezas = piezasConsulta(consulta);
  const vistas = new Set<string>();
  for (let i = 1; i < lista.length; i++) {
    const v = lista[i];
    if (!VARIANTES.has(v) || consulta.variantes.includes(v) || vistas.has(v)) continue;
    let j = i - 1;
    while (j > 0 && VARIANTES.has(lista[j])) j--;
    if (piezas.has(lista[j])) {
      vistas.add(v);
      motivos.push(`variante distinta: «${v}»`);
      bajar("baja");
    }
  }
  for (const v of consulta.variantes) {
    if (!tokens.has(v)) {
      motivos.push(`no menciona la variante «${v}»`);
      bajar("baja");
    }
  }

  // 1b. Tallas/modelos infantiles cuando la consulta no los pide (ropa, bicis, relojes).
  const INFANTIL =
    /(?:^|\s)(?:nino|nina|ninos|ninas|infantil|kids?|enfant|enfants|bambino|bambina|bambini|baby|bebe|junior|youth|girls?|boys?|\d{1,2}\s\d{1,2}\s(?:anos|ans|anni|years|yrs)|(?:talla|size|taille|taglia|tg)\s\d{1,2}\s(?:anos|ans|anni|years|yrs))(?=$|\s)/;
  if (INFANTIL.test(tituloNorm) && !INFANTIL.test(normalizarParaRelevancia(consulta.original))) {
    motivos.push("talla o modelo infantil");
    bajar("baja");
  }

  // 2. Capacidad (128 GB vs 256 GB; RTX 10 GB vs 12 GB)
  if (consulta.capacidades.length > 0) {
    const enTitulo = Array.from(
      tituloNorm.matchAll(/(?:^|\s)(\d+)\s?(gb|tb)(?=$|\s)/g),
    ).map((m) => `${m[1]}${m[2]}`);
    if (
      enTitulo.length > 0 &&
      !consulta.capacidades.some((c) => enTitulo.includes(c))
    ) {
      motivos.push(`capacidad distinta: ${enTitulo.join(", ")}`);
      bajar("baja");
    }
  }

  // 3. Talla
  if (consulta.talla) {
    const tallas = Array.from(
      tituloNorm.matchAll(
        /(?:^|\s)(?:talla|size|taille|taglia|tg)\s([a-z0-9]{1,4})(?=$|\s)/g,
      ),
    ).map((m) => normalizarTalla(m[1]));
    if (tallas.length > 0 && !tallas.includes(consulta.talla)) {
      const esNumero = (t: string) => /^\d+$/.test(t);
      const mismoFormato = tallas.some((t) => esNumero(t) === esNumero(consulta.talla as string));
      motivos.push(`talla distinta: ${tallas.join(", ")}`);
      // «Talla M (53)» frente a «talla 53»: formatos distintos → que lo revise el agente.
      bajar(mismoFormato ? "baja" : "dudosa");
    }
  }

  // 4. Palabras clave (sin marcas iniciales opcionales). Acepta compuestos
  //    («gameboy» ⇄ «game boy», «playstation» ⇄ «play station»).
  const bigramas = new Set<string>();
  for (let i = 0; i + 1 < lista.length; i++) bigramas.add(lista[i] + lista[i + 1]);
  const presentesSet = new Set(
    consulta.palabras.filter((p) => tokens.has(p) || bigramas.has(p)),
  );
  for (let i = 0; i + 1 < consulta.palabras.length; i++) {
    const a = consulta.palabras[i];
    const b = consulta.palabras[i + 1];
    if (tokens.has(a + b)) {
      presentesSet.add(a);
      presentesSet.add(b);
    }
  }
  const presentes = consulta.palabras.filter((p) => presentesSet.has(p));
  const cobertura =
    consulta.palabras.length === 0
      ? 1
      : presentes.length / consulta.palabras.length;
  const faltan = consulta.palabras.filter((p) => !presentesSet.has(p));

  // 5. Códigos de modelo
  let modelosOk = true;
  for (const modelo of consulta.modelos) {
    const r = evaluarModelo(tituloNorm, modelo);
    if (r === "exacto") continue;
    modelosOk = false;
    if (r === "sufijo") {
      motivos.push(`el código «${modelo}» aparece con otro sufijo`);
      bajar("dudosa");
    } else if (r === "conflicto") {
      motivos.push(`otro modelo (no «${modelo}»)`);
      bajar("baja");
    } else {
      motivos.push(`no menciona «${modelo}»`);
      bajar(cobertura >= 0.5 && consulta.palabras.length > 0 ? "dudosa" : "baja");
    }
  }

  if (faltan.length > 0) {
    motivos.push(`faltan palabras: ${faltan.join(", ")}`);
    if (consulta.modelos.length > 0 && modelosOk) {
      bajar("dudosa");
    } else if (consulta.modelos.length === 0) {
      bajar(cobertura >= 0.6 ? "dudosa" : "baja");
    } else if (cobertura < 0.5) {
      bajar("baja");
    }
  }

  // 6. Generación explícita distinta en ambos («11ª generación» frente a «7 generación»).
  const genConsulta = extraerGeneracion(consulta.original);
  const genTitulo = genConsulta ? extraerGeneracion(tituloNorm) : null;
  if (genConsulta && genTitulo && genConsulta !== genTitulo) {
    motivos.push(`otra generación (${genTitulo}ª, no ${genConsulta}ª)`);
    bajar("baja");
  }

  // Consultas formadas solo por marca(s): exige al menos una marca.
  if (
    consulta.modelos.length === 0 &&
    consulta.palabras.length === 0 &&
    consulta.marcasIniciales.length > 0 &&
    !consulta.marcasIniciales.some((m) => tokens.has(m))
  ) {
    motivos.push(`no menciona ${consulta.marcasIniciales.join(" ")}`);
    bajar("baja");
  }

  return { nivel, motivos, consulta: consulta.original };
}

/** Divide «polar|polaire|fleece» en alternativas normalizadas (sin tildes, minúsculas). */
function alternativas(termino: string): string[] {
  return termino
    .split("|")
    .map((t) =>
      t
        .normalize("NFD")
        .replace(/\p{Mark}+/gu, "")
        .toLowerCase()
        .trim(),
    )
    .filter((t) => /[a-z0-9]/.test(t));
}

/** ¿Aparece el término como palabra(s) completa(s)? Admite «game boy» ⇄ «gameboy», «tr-8s» ⇄ «tr8s». */
function contieneTermino(tituloNorm: string, termino: string): boolean {
  const patron = patronModelo(termino);
  if (!patron) return false;
  // Palabra completa, admitiendo el plural («placa» ⇄ «placas», «mujer» ⇄ «mujeres»).
  return new RegExp(`(?:^|\\s)${patron}(?:e?s)?(?=$|\\s)`).test(tituloNorm);
}

function contieneAlguna(tituloNorm: string, grupo: string): string | null {
  return alternativas(grupo).find((t) => contieneTermino(tituloNorm, t)) ?? null;
}

const ORDEN_MODELO: Record<ResultadoModelo, number> = {
  exacto: 3,
  sufijo: 2,
  conflicto: 1,
  falta: 0,
};

/** Resumen legible de los criterios (aparece como `consulta` en la evaluación). */
export function describirCriterios(c: CriteriosRelevancia): string {
  const partes = [
    ...(c.marcas ?? []),
    ...(c.modelos ?? []),
    ...(c.palabras_clave ?? []),
    ...(c.obligatorias ?? []),
    c.capacidad ?? "",
    c.talla ? `talla ${c.talla}` : "",
    c.generacion ? `${c.generacion}ª gen` : "",
  ].filter(Boolean);
  return `criterios del agente: ${partes.join(" ")}`;
}

/**
 * Aplica literalmente los criterios que redactó el agente. No usa las listas
 * fijas de marcas, variantes ni sinónimos: lo que no está en los criterios no
 * se juzga (salvo los códigos hermanos de un modelo pedido).
 */
function evaluarContraCriterios(
  tituloNorm: string,
  c: CriteriosRelevancia,
): EvaluacionRelevancia {
  const motivos: string[] = [];
  let nivel: NivelRelevancia = "alta";
  const bajar = (a: NivelRelevancia) => {
    if (RANGO[a] < RANGO[nivel]) nivel = a;
  };

  for (const grupo of c.variantes_excluidas ?? []) {
    const hallada = contieneAlguna(tituloNorm, grupo);
    if (hallada) {
      motivos.push(`variante excluida: «${hallada}»`);
      bajar("baja");
    }
  }

  for (const grupo of c.obligatorias ?? []) {
    if (!contieneAlguna(tituloNorm, grupo)) {
      motivos.push(`no menciona «${grupo}» (obligatorio)`);
      bajar("baja");
    }
  }

  const palabras = c.palabras_clave ?? [];
  const faltan = palabras.filter((g) => !contieneAlguna(tituloNorm, g));
  const cobertura =
    palabras.length === 0 ? 1 : (palabras.length - faltan.length) / palabras.length;

  // `modelos` son formas alternativas de escribir EL modelo pedido: basta con una
  // (los agentes escriben ["a7 iii", "a7iii", "ilce-7m3"] de forma natural). Si
  // hacen falta dos códigos a la vez, van en `obligatorias`.
  let modelosOk = true;
  const altsModelo = (c.modelos ?? []).flatMap(alternativas);
  const grupoModelos = (c.modelos ?? []).join(" | ");
  for (const grupo of altsModelo.length > 0 ? [grupoModelos] : []) {
    const r = altsModelo
      .map((m) => evaluarModelo(tituloNorm, m))
      .reduce((a, b) => (ORDEN_MODELO[b] > ORDEN_MODELO[a] ? b : a));
    if (r === "exacto") continue;
    modelosOk = false;
    if (r === "sufijo") {
      motivos.push(`el código «${grupo}» aparece con otro sufijo`);
      bajar("dudosa");
    } else if (r === "conflicto") {
      motivos.push(`otro modelo (no «${grupo}»)`);
      bajar("baja");
    } else {
      motivos.push(`no menciona «${grupo}»`);
      bajar(cobertura >= 0.5 && palabras.length > 0 ? "dudosa" : "baja");
    }
  }

  const hayModelos = (c.modelos?.length ?? 0) > 0;
  if (faltan.length > 0) {
    // Falta alguna pero hay pruebas de que es el producto → que lo revise el agente.
    motivos.push(`faltan palabras: ${faltan.join(", ")}`);
    bajar(cobertura > 0 || (hayModelos && modelosOk) ? "dudosa" : "baja");
  }

  if (c.capacidad) {
    const pedida = c.capacidad.toLowerCase().replace(/\s+/g, "");
    const enTitulo = Array.from(
      tituloNorm.matchAll(/(?:^|\s)(\d+)\s?(gb|tb)(?=$|\s)/g),
    ).map((m) => `${m[1]}${m[2]}`);
    if (enTitulo.length > 0 && !enTitulo.includes(pedida)) {
      motivos.push(`capacidad distinta: ${enTitulo.join(", ")}`);
      bajar("baja");
    }
  }

  if (c.talla) {
    const pedida = normalizarTalla(normalizarParaRelevancia(c.talla));
    const tallas = Array.from(
      tituloNorm.matchAll(
        /(?:^|\s)(?:talla|size|taille|taglia|tg)\s([a-z0-9]{1,4})(?=$|\s)/g,
      ),
    ).map((m) => normalizarTalla(m[1]));
    if (tallas.length > 0 && !tallas.includes(pedida)) {
      const esNumero = (t: string) => /^\d+$/.test(t);
      const mismoFormato = tallas.some((t) => esNumero(t) === esNumero(pedida));
      motivos.push(`talla distinta: ${tallas.join(", ")}`);
      bajar(mismoFormato ? "baja" : "dudosa");
    }
  }

  if (c.generacion) {
    const genTitulo = extraerGeneracion(tituloNorm);
    if (genTitulo && genTitulo !== String(c.generacion)) {
      motivos.push(`otra generación (${genTitulo}ª, no ${c.generacion}ª)`);
      bajar("baja");
    }
  }

  const marcas = c.marcas ?? [];
  if (
    marcas.length > 0 &&
    !hayModelos &&
    palabras.length === 0 &&
    (c.obligatorias?.length ?? 0) === 0 &&
    !marcas.some((m) => contieneAlguna(tituloNorm, m))
  ) {
    motivos.push(`no menciona ${marcas.join(" ")}`);
    bajar("baja");
  }

  return { nivel, motivos, consulta: describirCriterios(c) };
}

const cacheConsultas = new Map<string, ConsultaAnalizada>();

function consultaAnalizada(consulta: string): ConsultaAnalizada {
  let c = cacheConsultas.get(consulta);
  if (!c) {
    c = analizarConsulta(consulta);
    if (cacheConsultas.size > 200) cacheConsultas.clear();
    cacheConsultas.set(consulta, c);
  }
  return c;
}

/**
 * Una consulta de texto (se analiza automáticamente) o los criterios
 * estructurados que redactó el agente (se aplican tal cual).
 */
export type ConsultaRelevancia = string | CriteriosRelevancia;

/**
 * Evalúa un título frente a una o varias consultas equivalentes (p. ej. la
 * original más traducciones, o los criterios del agente de cada lote) y
 * devuelve la mejor coincidencia.
 */
export function evaluarRelevancia(
  titulo: string,
  consultas: readonly ConsultaRelevancia[],
): EvaluacionRelevancia {
  const validas = consultas
    .map((c) => (typeof c === "string" ? c.trim() : c))
    .filter(Boolean);
  if (validas.length === 0) {
    return { nivel: "alta", motivos: [], consulta: null };
  }
  const tituloNorm = normalizarParaRelevancia(titulo);
  let mejor: EvaluacionRelevancia | null = null;
  for (const c of validas) {
    const r =
      typeof c === "string"
        ? evaluarContraConsulta(tituloNorm, consultaAnalizada(c))
        : evaluarContraCriterios(tituloNorm, c);
    if (
      !mejor ||
      RANGO[r.nivel] > RANGO[mejor.nivel] ||
      (RANGO[r.nivel] === RANGO[mejor.nivel] &&
        r.motivos.length < mejor.motivos.length)
    ) {
      mejor = r;
    }
    if (mejor.nivel === "alta" && mejor.motivos.length === 0) break;
  }
  return mejor as EvaluacionRelevancia;
}

/** Expuesto para tests y depuración. */
export function describirConsulta(consulta: string): Omit<ConsultaAnalizada, "original"> {
  const { original: _omit, ...resto } = analizarConsulta(consulta);
  return resto;
}

/**
 * Extrae la generación declarada en un título («6ª generación», «10th gen»,
 * «Gen 11», «11 Gen», «7 generazione», «12 ème génération») para no mezclar
 * generaciones en la mediana (p. ej. Kindle Paperwhite 6ª frente a 11ª).
 */
export function extraerGeneracion(titulo: string): string | null {
  const t = titulo
    .normalize("NFD")
    .replace(/\p{Mark}+/gu, "")
    .toLowerCase();
  const patrones = [
    /(\d{1,2})\s*(?:a|ª|º|o|th|st|nd|rd|e|eme|°|\.a|\.ª)?\s*(?:gen\b|gen\.|generacion|generation|generazione|generacao)/,
    /(?:\bgen|generacion|generation|generazione)\.?\s*(\d{1,2})\b/,
  ];
  for (const re of patrones) {
    const m = t.match(re);
    if (m?.[1]) {
      const n = Number(m[1]);
      if (n >= 1 && n <= 30) return String(n);
    }
  }
  return null;
}
