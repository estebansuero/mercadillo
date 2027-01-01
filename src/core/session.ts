import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  CriteriosRelevanciaSchema,
  FilterInputSchema,
  ListingSchema,
  type CriteriosRelevancia,
  type FilterInput,
  type Listing,
  type ListingInput,
  type Mercado,
  type SearchQuery,
} from "./schema.js";
import { deducirOrigen, evaluarAnuncio, normalizarTexto } from "./scoring.js";
import {
  rangoRelevancia,
  type ConsultaRelevancia,
  type NivelRelevancia,
} from "./relevance.js";

export const SESSION_TTL_MS = 24 * 60 * 60 * 1000; // 24 horas
export const MAX_LOTES_SESION = 20;

export interface LoteSesion {
  id: string;
  producto: string;
  mercados: Mercado[];
  consulta?: Partial<SearchQuery>;
  creado_en: string;
  expira_en: string;
  anuncios: Listing[];
}

export interface ResumenLote {
  id: string;
  producto: string;
  mercados: Mercado[];
  total_anuncios: number;
  creado_en: string;
  expira_en: string;
}

interface ArchivoSesion {
  version: 1;
  siguiente_id: number;
  descartados: string[];
  /** Anuncios que el agente (capa LLM) confirmó como relevantes. */
  aceptados?: string[];
  lotes: LoteSesion[];
}

interface CacheMemoria {
  ruta: string;
  mtimeMs: number;
  siguienteId: number;
  descartados: Set<string>;
  aceptados: Set<string>;
  lotes: Map<string, LoteSesion>;
}

let cacheMemoria: CacheMemoria | null = null;

export function obtenerRutaSesion(): string {
  const override = process.env.MERCADILLO_SESSION_FILE?.trim();
  if (override) return override;
  return path.join(os.homedir(), ".mercadillo", "sesion.json");
}

function obtenerTtlMs(): number {
  const envTtl = process.env.MERCADILLO_SESSION_TTL_MS;
  if (envTtl) {
    const parsed = Number(envTtl);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return SESSION_TTL_MS;
}

function crearCacheVacia(ruta: string): CacheMemoria {
  return {
    ruta,
    mtimeMs: 0,
    siguienteId: 1,
    descartados: new Set<string>(),
    aceptados: new Set<string>(),
    lotes: new Map<string, LoteSesion>(),
  };
}

function purgarExpirados(cache: CacheMemoria, ahoraMs: number): boolean {
  let cambio = false;
  for (const [id, lote] of cache.lotes.entries()) {
    const expiraMs = Date.parse(lote.expira_en);
    if (!Number.isFinite(expiraMs) || expiraMs <= ahoraMs) {
      cache.lotes.delete(id);
      cambio = true;
    }
  }
  while (cache.lotes.size > MAX_LOTES_SESION) {
    const masAntiguo = cache.lotes.keys().next().value;
    if (masAntiguo === undefined) break;
    cache.lotes.delete(masAntiguo);
    cambio = true;
  }
  return cambio;
}

function cargarEstado(ahoraMs: number = Date.now()): CacheMemoria {
  const ruta = obtenerRutaSesion();

  let mtimeMs = 0;
  let existeArchivo = false;
  try {
    const stat = fs.statSync(ruta);
    mtimeMs = stat.mtimeMs;
    existeArchivo = true;
  } catch {
    existeArchivo = false;
  }

  if (
    cacheMemoria &&
    cacheMemoria.ruta === ruta &&
    ((!existeArchivo && cacheMemoria.mtimeMs === 0) ||
      (existeArchivo && cacheMemoria.mtimeMs === mtimeMs))
  ) {
    if (purgarExpirados(cacheMemoria, ahoraMs) && existeArchivo) {
      guardarEstadoEnDisco(cacheMemoria);
    }
    return cacheMemoria;
  }

  const cache = crearCacheVacia(ruta);
  if (existeArchivo) {
    try {
      const contenido = fs.readFileSync(ruta, "utf8");
      const parsed = JSON.parse(contenido) as Partial<ArchivoSesion>;
      if (typeof parsed.siguiente_id === "number" && parsed.siguiente_id >= 1) {
        cache.siguienteId = Math.floor(parsed.siguiente_id);
      }
      if (Array.isArray(parsed.descartados)) {
        for (const item of parsed.descartados) {
          if (typeof item === "string" && item.trim()) {
            cache.descartados.add(item.trim());
          }
        }
      }
      if (Array.isArray(parsed.aceptados)) {
        for (const item of parsed.aceptados) {
          if (typeof item === "string" && item.trim()) {
            cache.aceptados.add(item.trim());
          }
        }
      }
      if (Array.isArray(parsed.lotes)) {
        for (const lote of parsed.lotes) {
          if (!lote || typeof lote.id !== "string") continue;
          const anunciosValidos: Listing[] = [];
          if (Array.isArray(lote.anuncios)) {
            for (const raw of lote.anuncios) {
              const res = ListingSchema.safeParse(raw);
              if (res.success) anunciosValidos.push(res.data);
            }
          }
          cache.lotes.set(lote.id, {
            id: lote.id,
            producto: typeof lote.producto === "string" ? lote.producto : "",
            mercados: Array.isArray(lote.mercados) ? lote.mercados : [],
            consulta: lote.consulta,
            creado_en:
              typeof lote.creado_en === "string"
                ? lote.creado_en
                : new Date(0).toISOString(),
            expira_en:
              typeof lote.expira_en === "string"
                ? lote.expira_en
                : new Date(0).toISOString(),
            anuncios: anunciosValidos,
          });
        }
      }
      cache.mtimeMs = mtimeMs;
    } catch {
      // Archivo corrupto o inaccesible: empezamos limpio sin romper la ejecución.
    }
  }

  const purgado = purgarExpirados(cache, ahoraMs);
  cacheMemoria = cache;
  if (purgado && existeArchivo) {
    guardarEstadoEnDisco(cache);
  }
  return cache;
}

function guardarEstadoEnDisco(cache: CacheMemoria): void {
  const payload: ArchivoSesion = {
    version: 1,
    siguiente_id: cache.siguienteId,
    descartados: Array.from(cache.descartados),
    aceptados: Array.from(cache.aceptados),
    lotes: Array.from(cache.lotes.values()),
  };
  // Sin sangría: con búsquedas profundas (cientos de anuncios por lote) ocupa ~3x menos.
  const json = JSON.stringify(payload);
  const dir = path.dirname(cache.ruta);
  fs.mkdirSync(dir, { recursive: true });

  const tmpPath = `${cache.ruta}.${process.pid}.${Date.now()}.tmp`;
  try {
    fs.writeFileSync(tmpPath, json, "utf8");
    fs.renameSync(tmpPath, cache.ruta);
  } catch {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // ignore cleanup error
    }
    fs.writeFileSync(cache.ruta, json, "utf8");
  }

  try {
    cache.mtimeMs = fs.statSync(cache.ruta).mtimeMs;
  } catch {
    cache.mtimeMs = Date.now();
  }
}

function claveAnuncio(anuncio: Pick<Listing, "mercado" | "id">): string {
  return `${anuncio.mercado}:${anuncio.id}`;
}

function estaDescartado(anuncio: Listing, descartados: Set<string>): boolean {
  if (descartados.size === 0) return false;
  return (
    descartados.has(anuncio.url) ||
    descartados.has(anuncio.id) ||
    descartados.has(claveAnuncio(anuncio))
  );
}

function deduplicarAnuncios(anuncios: Listing[]): Listing[] {
  const vistos = new Map<string, Listing>();
  for (const anuncio of anuncios) {
    const clave = claveAnuncio(anuncio);
    const existente = vistos.get(clave);
    if (!existente) {
      vistos.set(clave, anuncio);
    } else {
      const imagenesCombinadas = Array.from(
        new Set([...(existente.imagenes ?? []), ...(anuncio.imagenes ?? [])]),
      ).slice(0, 20);
      // Conserva campos no nulos si el nuevo anuncio aporta más información.
      const fechaMod = anuncio.fecha_modificacion ?? existente.fecha_modificacion;
      const vistas = anuncio.vistas ?? existente.vistas;
      const favoritos = anuncio.favoritos ?? existente.favoritos;
      const promocionado = anuncio.promocionado ?? existente.promocionado;
      vistos.set(clave, {
        ...existente,
        precio_eur: anuncio.precio_eur ?? existente.precio_eur,
        envio_eur: anuncio.envio_eur ?? existente.envio_eur,
        comisiones_eur: anuncio.comisiones_eur ?? existente.comisiones_eur,
        envio_disponible:
          anuncio.envio_disponible ?? existente.envio_disponible,
        estado: anuncio.estado ?? existente.estado,
        ubicacion: anuncio.ubicacion ?? existente.ubicacion,
        fecha_publicacion:
          anuncio.fecha_publicacion ?? existente.fecha_publicacion,
        ...(fechaMod !== undefined ? { fecha_modificacion: fechaMod } : {}),
        vendedor: anuncio.vendedor ?? existente.vendedor,
        descripcion: anuncio.descripcion ?? existente.descripcion,
        imagen_url: anuncio.imagen_url ?? existente.imagen_url,
        imagenes: imagenesCombinadas,
        reservado: anuncio.reservado ?? existente.reservado,
        es_subasta: anuncio.es_subasta ?? existente.es_subasta,
        ...(vistas !== undefined ? { vistas } : {}),
        ...(favoritos !== undefined ? { favoritos } : {}),
        ...(promocionado !== undefined ? { promocionado } : {}),
        vendedor_valoracion:
          anuncio.vendedor_valoracion ?? existente.vendedor_valoracion,
        vendedor_opiniones:
          anuncio.vendedor_opiniones ?? existente.vendedor_opiniones,
        garantia: anuncio.garantia ?? existente.garantia,
      });
    }
  }
  return Array.from(vistos.values());
}

export interface GuardarLoteMeta {
  producto: string;
  mercados?: Mercado[];
  consulta?: Partial<SearchQuery>;
  ttl_ms?: number;
}

export function guardarLote(
  anuncios: ListingInput[],
  meta: GuardarLoteMeta,
): LoteSesion {
  const ahoraMs = Date.now();
  const cache = cargarEstado(ahoraMs);
  const validados = deduplicarAnuncios(
    anuncios.map((item) => ListingSchema.parse(item)),
  );
  const id = `b${cache.siguienteId}`;
  cache.siguienteId += 1;

  const mercadosDetectados = Array.from(
    new Set(
      meta.mercados?.length
        ? meta.mercados
        : validados.map((a) => a.mercado),
    ),
  );

  const ttlMs = meta.ttl_ms ?? obtenerTtlMs();
  const lote: LoteSesion = {
    id,
    producto: meta.producto,
    mercados: mercadosDetectados,
    consulta: meta.consulta,
    creado_en: new Date(ahoraMs).toISOString(),
    expira_en: new Date(ahoraMs + ttlMs).toISOString(),
    anuncios: validados,
  };

  cache.lotes.set(id, lote);
  purgarExpirados(cache, ahoraMs);
  guardarEstadoEnDisco(cache);
  return lote;
}

export interface ObtenerLotesResultado {
  lotes: LoteSesion[];
  anuncios: Listing[];
  no_encontrados: string[];
  descartados_ocultos: number;
}

export function obtenerLotes(
  busquedaIds?: string[],
  opciones: { incluir_descartados?: boolean; ahora_ms?: number } = {},
): ObtenerLotesResultado {
  const cache = cargarEstado(opciones.ahora_ms ?? Date.now());
  const incluirDescartados = opciones.incluir_descartados ?? false;

  const idsSolicitados =
    busquedaIds && busquedaIds.length > 0
      ? busquedaIds
      : (() => {
          const todos = Array.from(cache.lotes.keys());
          return todos.length > 0 ? [todos[todos.length - 1]] : [];
        })();

  const lotes: LoteSesion[] = [];
  const noEncontrados: string[] = [];
  const combinados: Listing[] = [];

  for (const id of idsSolicitados) {
    const lote = cache.lotes.get(id);
    if (!lote) {
      noEncontrados.push(id);
      continue;
    }
    lotes.push(lote);
    combinados.push(...lote.anuncios);
  }

  const dedup = deduplicarAnuncios(combinados);
  let descartadosOcultos = 0;
  const anuncios = incluirDescartados
    ? dedup
    : dedup.filter((a) => {
        if (estaDescartado(a, cache.descartados)) {
          descartadosOcultos += 1;
          return false;
        }
        return true;
      });

  return {
    lotes,
    anuncios,
    no_encontrados: noEncontrados,
    descartados_ocultos: descartadosOcultos,
  };
}

export interface ListarLotesResultado {
  lotes: ResumenLote[];
  descartados: string[];
  ruta_sesion: string;
}

export function listarLotes(ahoraMs?: number): ListarLotesResultado {
  const cache = cargarEstado(ahoraMs ?? Date.now());
  const lotes: ResumenLote[] = Array.from(cache.lotes.values()).map((lote) => ({
    id: lote.id,
    producto: lote.producto,
    mercados: lote.mercados,
    total_anuncios: lote.anuncios.length,
    creado_en: lote.creado_en,
    expira_en: lote.expira_en,
  }));
  return {
    lotes,
    descartados: Array.from(cache.descartados),
    ruta_sesion: cache.ruta,
  };
}

/**
 * Busca un anuncio ya guardado en los lotes activos de la sesión (más reciente primero).
 * Permite a `inspeccionar_anuncio` ofrecer los datos ya obtenidos en la búsqueda
 * si la ficha individual está bloqueada o en enfriamiento.
 */
export function buscarAnuncioEnSesion(
  mercado: Mercado,
  id: string,
  ahoraMs?: number,
): Listing | null {
  const cache = cargarEstado(ahoraMs ?? Date.now());
  const lotes = Array.from(cache.lotes.values()).reverse();
  for (const lote of lotes) {
    const encontrado = lote.anuncios.find(
      (a) => a.mercado === mercado && a.id === id,
    );
    if (encontrado) return encontrado;
  }
  return null;
}

/** Referencia corta del índice compacto: `b1.17` = anuncio 17 del lote b1. */
export const PATRON_REFERENCIA = /^(b\d+)\.(\d+)$/;

/** Devuelve el anuncio de una referencia corta (`b1.17`) si el lote sigue en sesión. */
export function resolverReferencia(ref: string, ahoraMs?: number): Listing | null {
  const m = ref.trim().match(PATRON_REFERENCIA);
  if (!m) return null;
  const lote = cargarEstado(ahoraMs ?? Date.now()).lotes.get(m[1]);
  return lote?.anuncios[Number(m[2])] ?? null;
}

/** Resuelve varias referencias cortas (`b1.40`); las que no están en sesión van aparte. */
export function resolverReferencias(
  refs: string[],
  ahoraMs?: number,
): { anuncios: Array<{ ref: string; anuncio: Listing }>; no_encontradas: string[] } {
  const anuncios: Array<{ ref: string; anuncio: Listing }> = [];
  const no_encontradas: string[] = [];
  for (const ref of refs) {
    const anuncio = resolverReferencia(ref, ahoraMs);
    if (anuncio) anuncios.push({ ref: ref.trim(), anuncio });
    else no_encontradas.push(ref);
  }
  return { anuncios, no_encontradas };
}

/** Campos que una ficha puede traer vacíos aunque la búsqueda ya los conociera. */
const CAMPOS_COMPLETABLES = [
  "estado",
  "ubicacion",
  "fecha_publicacion",
  "fecha_modificacion",
  "vendedor",
  "descripcion",
  "imagen_url",
  "reservado",
  "es_subasta",
  "vistas",
  "favoritos",
  "promocionado",
  "envio_disponible",
  "vendedor_valoracion",
  "vendedor_opiniones",
  "garantia",
] as const satisfies readonly (keyof Listing)[];

/**
 * Completa un anuncio (p. ej. la ficha recién inspeccionada) con los datos que ya se
 * conocían (búsqueda en sesión o caché) sin machacar nunca un dato con `null`: lo que
 * trae `actual` manda y `previo` solo rellena huecos (estado, ubicación, fotos…).
 */
export function fusionarConDatosPrevios(actual: Listing, previo: Listing | null | undefined): Listing {
  if (!previo) return actual;
  const combinado: Listing = { ...actual };
  const destino = combinado as Record<string, unknown>;
  for (const campo of CAMPOS_COMPLETABLES) {
    const valor = destino[campo];
    const respaldo = previo[campo];
    if ((valor === null || valor === undefined) && respaldo !== null && respaldo !== undefined) {
      destino[campo] = respaldo;
    }
  }
  if (combinado.imagenes.length === 0 && previo.imagenes.length > 0) {
    combinado.imagenes = previo.imagenes;
    combinado.imagen_url ??= previo.imagenes[0] ?? null;
  }
  return combinado;
}

/** Referencias cortas `bN.i` → `mercado:id`; el resto se deja igual. */
function resolverClaves(claves: string[]): string[] {
  return claves.map((raw) => {
    const anuncio = resolverReferencia(raw);
    return anuncio ? `${anuncio.mercado}:${anuncio.id}` : raw;
  });
}

/** Mapa `mercado:id` → referencia corta (`b1.17`); el primer lote gana si se repite. */
/**
 * Rango de precio con el que se buscaron los lotes, para avisar de una mediana
 * truncada. Solo hay tope si TODOS los lotes lo tenían (uno sin límite ya ve los
 * precios altos); se queda el más amplio. Un filtro posterior (`filtro`) recorta aún más.
 */
export function rangoBusquedaDeLotes(
  lotes: Pick<LoteSesion, "consulta">[],
  filtro?: { precio_min_eur?: number | null; precio_max_eur?: number | null },
): { precio_min_eur: number | null; precio_max_eur: number | null } | null {
  const maxs = lotes.map((l) => l.consulta?.precio_max_eur ?? null);
  const mins = lotes.map((l) => l.consulta?.precio_min_eur ?? null);
  let max =
    maxs.length > 0 && maxs.every((m) => m !== null) ? Math.max(...(maxs as number[])) : null;
  let min =
    mins.length > 0 && mins.every((m) => m !== null) ? Math.min(...(mins as number[])) : null;
  const fMax = filtro?.precio_max_eur ?? null;
  const fMin = filtro?.precio_min_eur ?? null;
  if (fMax !== null) max = max === null ? fMax : Math.min(max, fMax);
  if (fMin !== null) min = min === null ? fMin : Math.max(min, fMin);
  return max === null && min === null ? null : { precio_min_eur: min, precio_max_eur: max };
}

export function referenciasDeLotes(lotes: LoteSesion[]): Map<string, string> {
  const refs = new Map<string, string>();
  for (const lote of lotes) {
    lote.anuncios.forEach((a, i) => {
      const clave = `${a.mercado}:${a.id}`;
      if (!refs.has(clave)) refs.set(clave, `${lote.id}.${i}`);
    });
  }
  return refs;
}

export function descartarAnuncios(
  claves: string[],
): { descartados: string[]; anadidos: number } {
  const cache = cargarEstado(Date.now());
  let anadidos = 0;
  for (const raw of resolverClaves(claves)) {
    const clave = raw.trim();
    if (!clave) continue;
    cache.aceptados.delete(clave);
    if (!cache.descartados.has(clave)) {
      cache.descartados.add(clave);
      anadidos += 1;
    }
  }
  if (anadidos > 0) {
    guardarEstadoEnDisco(cache);
  }
  return {
    descartados: Array.from(cache.descartados),
    anadidos,
  };
}

/**
 * Capa 2 (LLM): el agente confirma como relevantes anuncios que el filtro básico
 * marcó `dudosa`/`baja` (p. ej. títulos traducidos «Halcón Milenario 75192»).
 * Acepta URL, `id` o `mercado:id`; persiste 24 h en la sesión.
 */
export function aceptarAnuncios(
  claves: string[],
): { aceptados: string[]; anadidos: number } {
  const cache = cargarEstado(Date.now());
  let anadidos = 0;
  for (const raw of resolverClaves(claves)) {
    const clave = raw.trim();
    if (!clave) continue;
    cache.descartados.delete(clave);
    if (!cache.aceptados.has(clave)) {
      cache.aceptados.add(clave);
      anadidos += 1;
    }
  }
  if (anadidos > 0) guardarEstadoEnDisco(cache);
  return { aceptados: Array.from(cache.aceptados), anadidos };
}

export function obtenerAceptados(): ReadonlySet<string> {
  return cargarEstado(Date.now()).aceptados;
}

/**
 * Consultas equivalentes de uno o varios lotes (producto + consultas alternativas
 * en otros idiomas) para el filtro de relevancia.
 */
export function consultasDeLotes(lotes: LoteSesion[]): ConsultaRelevancia[] {
  const textos = new Set<string>();
  const criterios: CriteriosRelevancia[] = [];
  for (const lote of lotes) {
    const consulta = lote.consulta as
      | { consultas_alternativas?: unknown; criterios_relevancia?: unknown }
      | undefined;
    // Si el agente fijó criterios para el lote, sustituyen a su texto.
    const crit = CriteriosRelevanciaSchema.safeParse(consulta?.criterios_relevancia);
    if (consulta?.criterios_relevancia !== undefined && crit.success) {
      criterios.push(crit.data);
      continue;
    }
    if (lote.producto) textos.add(lote.producto);
    const alt = consulta?.consultas_alternativas;
    if (Array.isArray(alt)) {
      for (const c of alt) if (typeof c === "string" && c.trim()) textos.add(c.trim());
    }
  }
  return [...textos, ...criterios];
}

export function limpiarSesion(): { eliminados: number; ruta_sesion: string } {
  const ruta = obtenerRutaSesion();
  const cache = cargarEstado(Date.now());
  const eliminados = cache.lotes.size;
  cacheMemoria = crearCacheVacia(ruta);
  try {
    if (fs.existsSync(ruta)) {
      fs.unlinkSync(ruta);
    }
  } catch {
    // Si no se puede borrar el archivo, sobrescribimos vacío.
    guardarEstadoEnDisco(cacheMemoria);
  }
  return { eliminados, ruta_sesion: ruta };
}

export interface ResultadoFiltrado {
  busqueda_ids: string[];
  lotes_no_encontrados: string[];
  producto: string | null;
  consultas: ConsultaRelevancia[];
  total_antes: number;
  total_despues: number;
  descartados_ocultos: number;
  ocultos_por_relevancia: number;
  relevancia_minima: NivelRelevancia;
  anuncios: Listing[];
  /** Anuncios que pasan todos los filtros salvo la relevancia (para el índice compacto). */
  candidatos_indice: Listing[];
}

export function filtrarLotes(entrada: FilterInput): ResultadoFiltrado {
  const filtros = FilterInputSchema.parse(entrada);

  if (filtros.descartar_ids?.length) {
    descartarAnuncios(filtros.descartar_ids);
  }
  if (filtros.aceptar_ids?.length) {
    aceptarAnuncios(filtros.aceptar_ids);
  }

  const { lotes, anuncios, no_encontrados, descartados_ocultos } = obtenerLotes(
    filtros.busqueda_ids,
  );

  // Los criterios corregidos aquí se guardan en los lotes: el siguiente
  // analizar_mercado o filtrar_resultados los usa sin tener que repetirlos.
  if (filtros.criterios_relevancia && lotes.length > 0) {
    const cache = cargarEstado(Date.now());
    for (const lote of lotes) {
      const enCache = cache.lotes.get(lote.id);
      if (!enCache) continue;
      enCache.consulta = { ...(enCache.consulta ?? {}), criterios_relevancia: filtros.criterios_relevancia };
      lote.consulta = enCache.consulta;
    }
    guardarEstadoEnDisco(cache);
  }

  // Con varios lotes de productos distintos no se concatenan los nombres: la
  // relevancia acepta el anuncio si encaja con cualquiera de las consultas.
  const consultas: ConsultaRelevancia[] = filtros.criterios_relevancia
    ? [filtros.criterios_relevancia]
    : filtros.producto
      ? [filtros.producto]
      : consultasDeLotes(lotes);
  const productoContexto = filtros.producto ?? lotes[0]?.producto ?? undefined;
  const aceptados = obtenerAceptados();
  const minimo = rangoRelevancia(filtros.relevancia_minima);
  let ocultosPorRelevancia = 0;
  const candidatosIndice: Listing[] = [];

  const mercadosSet = filtros.mercados ? new Set(filtros.mercados) : null;
  const incluirNorm = (filtros.incluir ?? [])
    .map(normalizarTexto)
    .filter(Boolean);
  const excluirNorm = (filtros.excluir ?? [])
    .map(normalizarTexto)
    .filter(Boolean);

  let filtrados = anuncios.filter((anuncio) => {
    if (mercadosSet && !mercadosSet.has(anuncio.mercado)) return false;

    if (filtros.solo_con_precio && anuncio.precio_eur === null) return false;

    if (filtros.precio_min_eur !== undefined) {
      if (
        anuncio.precio_eur === null ||
        anuncio.precio_eur < filtros.precio_min_eur
      ) {
        return false;
      }
    }

    if (filtros.precio_max_eur !== undefined) {
      if (
        anuncio.precio_eur === null ||
        anuncio.precio_eur > filtros.precio_max_eur
      ) {
        return false;
      }
    }

    const textoBuscable = normalizarTexto(
      [anuncio.titulo, anuncio.descripcion, anuncio.ubicacion, anuncio.estado]
        .filter(Boolean)
        .join(" "),
    );

    if (incluirNorm.length > 0) {
      for (const term of incluirNorm) {
        if (!textoBuscable.includes(term)) return false;
      }
    }

    if (excluirNorm.length > 0) {
      for (const term of excluirNorm) {
        if (textoBuscable.includes(term)) return false;
      }
    }

    const ev = evaluarAnuncio(anuncio, {
      producto: productoContexto,
      consultas,
      aceptados,
      excluir: filtros.excluir,
    });

    if (filtros.excluir_ruido && ev.ruido.es_ruido) return false;

    if (filtros.excluir_fuera_ue) {
      const origen = deducirOrigen(anuncio).origen;
      if (origen === "fuera_ue" || origen === "es_canarias") return false;
    }

    candidatosIndice.push(anuncio);

    if (rangoRelevancia(ev.relevancia) < minimo) {
      ocultosPorRelevancia += 1;
      return false;
    }

    return true;
  });

  if (filtros.orden === "baratos") {
    filtrados = [...filtrados].sort((a, b) => {
      const porPrecio =
        Number(a.precio_eur === null) - Number(b.precio_eur === null);
      if (porPrecio !== 0) return porPrecio;
      return (a.precio_eur ?? Infinity) - (b.precio_eur ?? Infinity);
    });
  } else if (filtros.orden === "recientes") {
    filtrados = [...filtrados].sort((a, b) => {
      const tA = a.fecha_publicacion ? Date.parse(a.fecha_publicacion) : NaN;
      const tB = b.fecha_publicacion ? Date.parse(b.fecha_publicacion) : NaN;
      const validoA = Number.isFinite(tA);
      const validoB = Number.isFinite(tB);
      if (validoA !== validoB) return Number(validoB) - Number(validoA);
      if (validoA && validoB) return tB - tA;
      return 0;
    });
  }

  return {
    busqueda_ids: lotes.map((l) => l.id),
    lotes_no_encontrados: no_encontrados,
    producto: productoContexto ?? null,
    consultas,
    total_antes: anuncios.length,
    total_despues: filtrados.length,
    descartados_ocultos,
    ocultos_por_relevancia: ocultosPorRelevancia,
    relevancia_minima: filtros.relevancia_minima,
    anuncios: filtrados,
    candidatos_indice: candidatosIndice,
  };
}
