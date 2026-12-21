/**
 * Garantía mencionada en el texto libre de un anuncio («1 año de garantía», «garantía
 * hasta marzo 2026»). Solo cuenta lo explícito y afirmativo: «sin garantía», «no tiene
 * garantía» o «garantía caducada» no son garantía.
 */

const NUMEROS: Record<string, number> = {
  un: 1, una: 1, uno: 1, one: 1, a: 1, deux: 2, due: 2, dos: 2, two: 2, tres: 3, tre: 3,
  trois: 3, three: 3, cuatro: 4, four: 4, cinco: 5, five: 5, seis: 6, six: 6, doce: 12,
  twelve: 12, dieciocho: 18, veinticuatro: 24,
};

const NUM = `(\\d{1,2}|${Object.keys(NUMEROS).join("|")})`;
const UNIDAD = "(anos?|anys?|years?|ans?|anni|anno|meses|mes|months?|mois|mesi|mese)";
const PALABRA_GARANTIA = "(?:garantia|warranty|garantie|garanzia)";

/** Minúsculas y sin acentos conservando la longitud (posición a posición con el original). */
function plegar(texto: string): string {
  let out = "";
  for (const c of texto) {
    const base = c.normalize("NFD").replace(/\p{Mark}+/gu, "").toLowerCase();
    out += base.length === c.length ? base : c;
  }
  return out;
}

const NEGACION_PREVIA =
  /(?:\bsin|\bno|\bni|\bnunca|\bya no|\bcarece de|\bfuera de|\bwithout|\bsans|\bsenza|\bno longer|\bexpired|\bexpirada|\bcaducada|\bvencida)\s+(?:\S+\s+){0,3}$/;
const NEGACION_POSTERIOR =
  /^\s*(?:\S+\s+){0,2}(?:caducad[ao]|expirad[ao]|vencid[ao]|terminad[ao]|agotad[ao]|expired|scaduta|expiree)\b/;

function unidadCanonica(unidad: string, n: number): string {
  const esMes = /^(?:mes|meses|months?|mois|mesi|mese)$/.test(unidad);
  if (esMes) return n === 1 ? "mes" : "meses";
  return n === 1 ? "año" : "años";
}

function negada(plegado: string, inicio: number, fin: number): boolean {
  // Solo dentro de la misma frase/cláusula.
  const antes = plegado.slice(Math.max(0, inicio - 40), inicio).split(/[.,;!?\n]/).pop() ?? "";
  const despues = plegado.slice(fin, fin + 30).split(/[.;!?\n]/)[0] ?? "";
  return NEGACION_PREVIA.test(antes) || NEGACION_POSTERIOR.test(despues);
}

export function extraerGarantiaDeTexto(texto: string | null | undefined): string | null {
  if (!texto) return null;
  const original = texto.normalize("NFC");
  const plegado = plegar(original);

  const patronesDuracion = [
    new RegExp(`\\b${NUM}\\s+${UNIDAD}\\s+(?:de\\s+|of\\s+|di\\s+)?${PALABRA_GARANTIA}\\b`, "g"),
    new RegExp(`\\b${PALABRA_GARANTIA}\\s*(?:de|of|di|:|-)?\\s*${NUM}\\s+${UNIDAD}\\b`, "g"),
    new RegExp(`\\b${NUM}[- ]${UNIDAD}\\s+${PALABRA_GARANTIA}\\b`, "g"),
  ];
  const candidatos: Array<{ inicio: number; texto: string }> = [];

  for (const patron of patronesDuracion) {
    for (const m of plegado.matchAll(patron)) {
      const inicio = m.index ?? 0;
      if (negada(plegado, inicio, inicio + m[0].length)) continue;
      const numRaw = m[1];
      const n = /^\d+$/.test(numRaw) ? Number(numRaw) : (NUMEROS[numRaw] ?? NaN);
      if (!Number.isInteger(n) || n <= 0 || n > 60) continue;
      candidatos.push({ inicio, texto: `${n} ${unidadCanonica(m[2], n)} de garantía` });
    }
  }

  const patronHasta = new RegExp(
    `\\b${PALABRA_GARANTIA}\\s+(?:oficial\\s+|del fabricante\\s+|de apple\\s+|valida\\s+|vigente\\s+)?(?:hasta|until|jusqu'?au?|fino al?)\\s+([^.,;!?\\n()]{3,40})`,
    "g",
  );
  for (const m of plegado.matchAll(patronHasta)) {
    const inicio = m.index ?? 0;
    if (negada(plegado, inicio, inicio + m[0].length)) continue;
    const finFecha = inicio + m[0].length;
    const fecha = original.slice(finFecha - m[1].length, finFecha).trim();
    if (!fecha) continue;
    candidatos.push({ inicio, texto: `Garantía hasta ${fecha}` });
  }

  if (candidatos.length === 0) return null;
  candidatos.sort((a, b) => a.inicio - b.inicio);
  return candidatos[0].texto.slice(0, 120);
}
