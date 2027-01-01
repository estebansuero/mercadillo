#!/usr/bin/env node
import fs from "node:fs";
import { parseArgs } from "node:util";
import * as z from "zod/v4";
import { ZodError } from "zod/v4";
import {
  aceptarAnuncios,
  analizarMercado,
  construirRevisionAgente,
  referenciasDeLotes,
  seleccionarMejoresCandidatos,
  consultasDeLotes,
  construirIndiceParaLotes,
  CriteriosRelevanciaSchema,
  MAX_INDICE_DEFECTO,
  NIVELES_RELEVANCIA,
  obtenerAceptados,
  ProfundidadSchema,
  type AnalisisMercado,
  type ConsultaRelevancia,
  type CriteriosRelevancia,
  type NivelRelevancia,
  compararAnuncios,
  descartarAnuncios,
  estimarCostePlataforma,
  filtrarLotes,
  guardarLote,
  ImporteEurSchema,
  limpiarSesion,
  listarLotes,
  ListingSchema,
  MERCADOS,
  MercadoSchema,
  MODALIDADES,
  ModalidadCompraSchema,
  MODOS_NAVEGADOR,
  ModoNavegadorSchema,
  obtenerLotes,
  PATRON_REFERENCIA,
  rangoBusquedaDeLotes,
  resolverReferencias,
  ORDENES,
  OrdenBusquedaSchema,
  type CompareInput,
  type CompareListingItem,
  type Listing,
  type Mercado,
  type ModalidadCompra,
  type ModoNavegador,
  type OrdenBusqueda,
  type SearchQuery,
} from "../core/index.js";
import {
  buscarEnFuentes,
  cerrarNavegadorPersistente,
  completarFicha,
  identificarAnuncio,
  inspeccionarAnuncio,
  inspeccionarLote,
  leerCacheInspeccion,
  prepararBusqueda,
  probarSaludFuentes,
} from "../markets/index.js";
import {
  FORMATOS_SALIDA,
  formatearAnalisis,
  formatearBusqueda,
  formatearComparacion,
  formatearEstimacion,
  formatearFiltrado,
  formatearInspeccion,
  formatearInspeccionLote,
  formatearPlan,
  formatearSalud,
  formatearSesion,
  type FormatoSalida,
} from "./formatters.js";

function leerVersion(): string {
  try {
    const raw = fs.readFileSync(
      new URL("../../package.json", import.meta.url),
      "utf8",
    );
    const pkg = JSON.parse(raw) as { version?: unknown };
    return typeof pkg.version === "string" ? pkg.version : "0.2.0";
  } catch {
    return "0.2.0";
  }
}

const AYUDA = `Mercadillo v${leerVersion()} · Segunda mano en España (CLI + MCP agent-first, 100 % gratuito, sin API keys)

Uso
  mercadillo preparar "producto" [filtros] [--format json|markdown]
  mercadillo buscar "producto" [filtros] [--presupuesto N] [--profundidad auto|maxima] [--alt "consulta"]... [--criterios JSON|@archivo.json] [--limite N] [--max-resultados N] [--modalidad envio|recogida] [--sin-ruido] [--sin-navegador] [--modo-navegador auto|headless|minimizado|visible] [--format json|markdown]
  mercadillo inspeccionar <url|ref> [url|ref...] [--imagenes] [--max-imagenes N] [--sin-navegador] [--modo-navegador auto|headless|minimizado|visible] [--format json|markdown]
  mercadillo inspeccionar-lote <url|ref> [url|ref...] [--imagenes] [--max-imagenes N] [--timeout MS] [--sin-navegador] [--modo-navegador auto|headless|minimizado|visible] [--format json|markdown]
  mercadillo filtrar [busqueda_id...] [--incluir a,b] [--excluir a,b] [--min N] [--max N] [--mercado m] [--solo-precio] [--sin-ruido] [--relevancia alta|dudosa|baja] [--criterios JSON|@archivo.json] [--aceptar id,...] [--descartar id,...] [--solo-ue] [--orden baratos|recientes|relevancia] [--max-resultados N] [--modalidad envio|recogida] [--format json|markdown]
  mercadillo analizar <archivo.json | - | busqueda_id...> [--presupuesto N] [--nuevo N] [--modalidad envio|recogida] [--sin-ruido] [--excluir a,b] [--aceptar id,...] [--producto X] [--criterios JSON|@archivo.json] [--incluir-subastas] [--incluir-reservados] [--incluir-solo-recogida] [--max-resultados N] [--format json|markdown]
  mercadillo comparar <archivo.json | - | busqueda_id... | ref...> [--presupuesto N] [--nuevo N] [--modalidad envio|recogida] [--sin-estimacion] [--format json|markdown]
  mercadillo estimar <mercado> <precio> [--modalidad envio|recogida] [--format json|markdown]
  mercadillo descartar <url_o_id...> [--format json|markdown]
  mercadillo sesion [list|clear] [--format json|markdown]
  mercadillo doctor [--format json|markdown]
  mercadillo mcp

Filtros de búsqueda (preparar, buscar)
  --min N              Precio mínimo en euros (ayuda a evitar accesorios)
  --max N              Precio máximo en euros: RECORTA la búsqueda (no verás nada más caro)
  --presupuesto N      (buscar) Tu presupuesto: NO recorta la búsqueda ni la mediana; marca
                       estado_presupuesto (dentro / fuera / por_confirmar) en cada anuncio
  --orden O            ${ORDENES.join(" | ")}
  --localidad X        Ciudad o provincia
  --excluir a,b        Palabras a excluir (separadas por comas o repitiendo la opción)
  --mercado m          ${MERCADOS.join(", ")} (repetible o separado por comas; alias: --mercados)
  --profundidad P      auto (por defecto: pagina mientras aparezcan anuncios relevantes y para sola) | maxima (agota todas las páginas y pasadas)
  --alt "consulta"     Consulta alternativa (traducción/sinónimo) para Vinted; repetible (máx. 4)
  --indice N           Líneas del índice compacto de TODO el lote en revision_agente (por defecto 1000 en JSON, 0 en markdown)
  --criterios JSON     OPCIONAL. Reglas de relevancia explícitas (sustituyen al análisis automático), p. ej.
                       '{"modelos":["x100v"],"variantes_excluidas":["x100vi","x100f"]}'
                       o "@criterios.json" (lee el archivo UTF-8; en PowerShell ponlo entre comillas
                       o pasa solo la ruta criterios.json): sin pelearse con comillas escapadas.
                       Sin --criterios se aplica el filtro automático (buscar, filtrar, analizar).
  --sin-navegador      No usa el navegador local del sistema (solo HTTP directo + SearXNG si existe)
  --modo-navegador M   ${MODOS_NAVEGADOR.join(" | ")} (por defecto: auto; env: MERCADILLO_NAVEGADOR_MODO)
  --format F           ${FORMATOS_SALIDA.join(" | ")} (por defecto: json)

Filtro de relevancia en 2 capas
  1. Filtro básico: cada anuncio sale como alta / dudosa / baja (otro modelo, variante Pro/Mini/Ti,
     capacidad o talla distinta). Los «baja» no entran en la mediana.
     Con --criterios se aplican tus reglas (modelos, palabras_clave, obligatorias, variantes_excluidas,
     marcas, capacidad, talla, generacion) en vez de analizar la consulta automáticamente.
  2. Revisión del agente: lee el índice del lote (refs b1.17) y los dudosos, y usa "filtrar --criterios",
     "--aceptar" / "--descartar" (acepta refs). "inspeccionar b1.17" abre la ficha de una ref;
     "inspeccionar-lote b1.1 b1.4 b2.3" abre hasta 10 finalistas (mercados en paralelo, en serie por mercado).
     "comparar b1.40 b1.302" compara refs concretas con los datos de su ficha si ya se inspeccionó.

Overrides de analizar (por defecto desactivados; la mediana limpia no cambia sin ellos)
  --incluir-subastas       Las subastas de eBay cuentan en mediana, orden y presupuesto (siguen con es_subasta: true)
  --incluir-reservados     Los reservados cuentan en mediana, orden y presupuesto (siguen con reservado: true)
  --incluir-solo-recogida  Con envío, los de solo venta en persona cuentan (siguen con envio_disponible: false)

Arquitectura (5 de 5 mercados en vivo sin API keys)
  - HTTP directo gratuito: Milanuncios y Cash Converters.
  - Navegador local (Chrome/Edge vía puppeteer-core, sin descargar Chromium): Wallapop y eBay (auto-minimizado en escritorio), Vinted (headless silencioso).
  - Respaldo opcional gratuito: SEARXNG_URL. Sin API keys.
  - Sesión persistente 24 h en ~/.mercadillo/sesion.json (override: MERCADILLO_SESSION_FILE).
  - Perfil de navegador aislado propio en ~/.mercadillo/browser-profile (sin tus cuentas; MERCADILLO_BROWSER_PROFILE=efimero
    para uno temporal). En "mcp" el navegador se reutiliza entre llamadas y se cierra tras 2 min sin uso
    (MERCADILLO_BROWSER_IDLE_MS; 0 = cerrar al terminar cada llamada).
  - Envío honesto en 2 pasos: nunca inventa medias de envío; confirma el envío real con "inspeccionar".

Repositorio y soporte
  https://github.com/estebansuero/mercadillo`;

function parsearNumero(
  valor: string | undefined,
  nombre: string,
  entero = false,
): number | undefined {
  if (valor === undefined) return undefined;
  const limpio = valor.trim();
  const patron = entero ? /^\d+$/ : /^\d+(?:[.,]\d{1,2})?$/;
  if (!patron.test(limpio)) {
    throw new Error(
      `El valor de --${nombre} debe ser un número ${entero ? "entero " : ""}válido.`,
    );
  }
  return Number(limpio.replace(",", "."));
}

function parsearLista(valores: string[] | undefined): string[] | undefined {
  if (!valores || valores.length === 0) return undefined;
  const items = valores
    .flatMap((v) => v.split(","))
    .map((s) => s.trim())
    .filter(Boolean);
  return items.length > 0 ? Array.from(new Set(items)) : undefined;
}

/** Líneas del índice compacto: por defecto completo en JSON (agentes) y desactivado en markdown. */
function parsearMaxIndice(valor: string | undefined, formato: FormatoSalida): number {
  const n = parsearNumero(valor, "indice", true);
  if (n !== undefined) return Math.min(n, 2000);
  return formato === "json" ? MAX_INDICE_DEFECTO : 0;
}

/**
 * `--criterios` admite JSON en línea o `@ruta/archivo.json` (UTF-8): en Windows
 * PowerShell evita pelearse con las comillas escapadas del JSON.
 */
function parsearCriterios(valor: string | undefined): CriteriosRelevancia | undefined {
  if (valor === undefined) return undefined;
  let texto = valor.trim();
  // `@ruta.json` o, sin arroba, una ruta `.json` que existe (en PowerShell `@` sin
  // comillas es splatting: mejor "@criterios.json" o directamente criterios.json).
  const esRutaSinArroba =
    !/^[{[]/.test(texto) && /\.json$/i.test(texto) && fs.existsSync(texto);
  if (texto.startsWith("@") || esRutaSinArroba) {
    const ruta = (esRutaSinArroba ? texto : texto.slice(1)).trim().replace(/^["']|["']$/g, "");
    if (!ruta) throw new Error("--criterios @archivo.json: falta la ruta del archivo.");
    try {
      texto = fs.readFileSync(ruta, "utf8").replace(/^\uFEFF/, "").trim();
    } catch {
      throw new Error(`--criterios: no se pudo leer el archivo "${ruta}".`);
    }
  }
  let json: unknown;
  try {
    json = JSON.parse(texto);
  } catch {
    throw new Error(
      `--criterios debe ser JSON válido o @archivo.json, p. ej. '{"modelos":["x100v"],"variantes_excluidas":["x100vi"]}'.`,
    );
  }
  return CriteriosRelevanciaSchema.parse(json);
}

/** `--mercado` y su alias `--mercados` (repetibles o separados por comas). */
function parsearMercados(
  valores: string[] | undefined,
  alias?: string[] | undefined,
): Mercado[] | undefined {
  const lista = parsearLista([...(valores ?? []), ...(alias ?? [])]);
  if (!lista) return undefined;
  return lista.map((m) => MercadoSchema.parse(m.toLowerCase()));
}

function parsearFormato(valor: string | undefined): FormatoSalida {
  if (!valor) return "json";
  const norm = valor.trim().toLowerCase();
  if ((FORMATOS_SALIDA as readonly string[]).includes(norm)) {
    return norm as FormatoSalida;
  }
  throw new Error(
    `Formato no válido: "${valor}". Usa uno de: ${FORMATOS_SALIDA.join(", ")}.`,
  );
}

function parsearModalidad(valor: string | undefined): ModalidadCompra {
  if (!valor) return "envio";
  return ModalidadCompraSchema.parse(valor.trim().toLowerCase());
}

function parsearOrden(valor: string | undefined): OrdenBusqueda | undefined {
  if (!valor) return undefined;
  return OrdenBusquedaSchema.parse(valor.trim().toLowerCase());
}

function parsearModoNavegador(
  valor: string | undefined,
): ModoNavegador | undefined {
  if (!valor) return undefined;
  return ModoNavegadorSchema.parse(valor.trim().toLowerCase());
}

function leerJsonEntrada(origen: string): unknown {
  const fuente = origen === "-" ? 0 : origen;
  const contenido = fs.readFileSync(fuente, "utf8").replace(/^\uFEFF/, "").trim();
  if (!contenido) {
    throw new Error("La entrada JSON está vacía.");
  }
  try {
    return JSON.parse(contenido);
  } catch {
    throw new Error(`No se pudo interpretar el JSON desde "${origen}".`);
  }
}

function normalizarAnuncioCrudo(raw: unknown, indice: number): Listing {
  if (!raw || typeof raw !== "object") {
    throw new Error(`El elemento #${indice + 1} no es un objeto de anuncio válido.`);
  }
  const obj = raw as Record<string, unknown>;
  const urlStr = typeof obj.url === "string" ? obj.url.trim() : "";
  const iden = urlStr ? identificarAnuncio(urlStr) : null;

  const mercado = obj.mercado ?? iden?.mercado;
  if (!mercado) {
    throw new Error(
      `No se pudo determinar el mercado del anuncio #${indice + 1} (${urlStr || "sin URL"}). Indica "mercado" o usa una URL HTTPS válida de una plataforma soportada.`,
    );
  }

  const id =
    (typeof obj.id === "string" && obj.id.trim()) ||
    iden?.id ||
    `manual-${indice + 1}`;
  const titulo =
    (typeof obj.titulo === "string" && obj.titulo.trim()) ||
    iden?.url ||
    urlStr;

  return ListingSchema.parse({
    mercado,
    id,
    url: iden?.url ?? urlStr,
    titulo,
    precio_eur: obj.precio_eur ?? null,
    envio_eur: obj.envio_eur ?? null,
    comisiones_eur: obj.comisiones_eur ?? null,
    envio_disponible: obj.envio_disponible ?? null,
    estado: obj.estado ?? null,
    ubicacion: obj.ubicacion ?? null,
    fecha_publicacion: obj.fecha_publicacion ?? null,
    ...(obj.fecha_modificacion !== undefined ? { fecha_modificacion: obj.fecha_modificacion } : {}),
    vendedor: obj.vendedor ?? null,
    descripcion: obj.descripcion ?? null,
    imagen_url: obj.imagen_url ?? null,
    imagenes: Array.isArray(obj.imagenes) ? obj.imagenes : [],
    reservado: obj.reservado ?? null,
    es_subasta: obj.es_subasta ?? null,
    ...(obj.vistas !== undefined ? { vistas: obj.vistas } : {}),
    ...(obj.favoritos !== undefined ? { favoritos: obj.favoritos } : {}),
    ...(obj.promocionado !== undefined ? { promocionado: obj.promocionado } : {}),
    vendedor_valoracion: obj.vendedor_valoracion ?? null,
    vendedor_opiniones: obj.vendedor_opiniones ?? null,
    garantia: obj.garantia ?? null,
    fuente_datos: obj.fuente_datos ?? "manual",
  });
}

function extraerAnunciosDesdeJson(data: unknown): {
  anuncios: Listing[];
  producto?: string;
  presupuesto_eur?: number;
  precio_nuevo_eur?: number;
  modalidad?: ModalidadCompra;
} {
  if (Array.isArray(data)) {
    return {
      anuncios: data.map((item, idx) => normalizarAnuncioCrudo(item, idx)),
    };
  }
  if (data && typeof data === "object") {
    const obj = data as Record<string, unknown>;
    if (!Array.isArray(obj.anuncios)) {
      throw new Error('El JSON debe ser un array o un objeto con la propiedad "anuncios".');
    }
    return {
      anuncios: obj.anuncios.map((item, idx) => normalizarAnuncioCrudo(item, idx)),
      producto: typeof obj.producto === "string" ? obj.producto : undefined,
      presupuesto_eur:
        typeof obj.presupuesto_eur === "number" ? obj.presupuesto_eur : undefined,
      precio_nuevo_eur:
        typeof obj.precio_nuevo_eur === "number" ? obj.precio_nuevo_eur : undefined,
      modalidad:
        typeof obj.modalidad === "string"
          ? ModalidadCompraSchema.parse(obj.modalidad)
          : undefined,
    };
  }
  throw new Error("Formato JSON no reconocido.");
}

function esOrigenArchivoOStdin(arg: string): boolean {
  return arg === "-" || /\.json$/i.test(arg) || fs.existsSync(arg);
}

function parsearConsultaComun(
  args: string[],
  extras: {
    limite?: boolean;
    modalidad?: boolean;
    sinRuido?: boolean;
    sinNavegador?: boolean;
    modoNavegador?: boolean;
    profundidad?: boolean;
  } = {},
) {
  const { values, positionals } = parseArgs({
    args,
    options: {
      min: { type: "string" },
      max: { type: "string" },
      presupuesto: { type: "string" },
      orden: { type: "string" },
      localidad: { type: "string" },
      excluir: { type: "string", multiple: true },
      mercado: { type: "string", multiple: true },
      mercados: { type: "string", multiple: true },
      format: { type: "string" },
      ...(extras.limite ? { limite: { type: "string" } } : {}),
      ...(extras.modalidad ? { modalidad: { type: "string" } } : {}),
      ...(extras.sinRuido ? { "sin-ruido": { type: "boolean" } } : {}),
      ...(extras.sinNavegador ? { "sin-navegador": { type: "boolean" } } : {}),
      ...(extras.modoNavegador ? { "modo-navegador": { type: "string" } } : {}),
      ...(extras.profundidad
        ? {
            profundidad: { type: "string" },
            alt: { type: "string", multiple: true },
            criterios: { type: "string" },
            "max-resultados": { type: "string" },
            indice: { type: "string" },
          }
        : {}),
    },
    allowPositionals: true,
  });

  if (positionals.length !== 1) {
    throw new Error(
      'Indica un producto entre comillas, por ejemplo: "Kindle Paperwhite".',
    );
  }

  const precioMin = parsearNumero(values.min as string | undefined, "min");
  // --max recorta la búsqueda; --presupuesto NO: solo marca estado_presupuesto en el
  // análisis (igual que presupuesto_eur en MCP), sin truncar la muestra ni la mediana.
  const precioMax = parsearNumero(values.max as string | undefined, "max");
  const presupuesto = parsearNumero(values.presupuesto as string | undefined, "presupuesto");
  const modoNavegador = extras.modoNavegador
    ? parsearModoNavegador(values["modo-navegador"] as string | undefined)
    : undefined;

  const query: SearchQuery = {
    producto: positionals[0],
    mercados: parsearMercados(
      values.mercado as string[] | undefined,
      values.mercados as string[] | undefined,
    ),
    precio_min_eur: precioMin,
    precio_max_eur: precioMax,
    localidad: values.localidad as string | undefined,
    orden: parsearOrden(values.orden as string | undefined),
    excluir: parsearLista(values.excluir as string[] | undefined),
    limite_por_mercado: parsearNumero(
      values.limite as string | undefined,
      "limite",
      true,
    ),
    ...(extras.sinNavegador
      ? { usar_navegador: !Boolean(values["sin-navegador"]) }
      : {}),
    ...(modoNavegador !== undefined ? { modo_navegador: modoNavegador } : {}),
    ...(extras.profundidad && values.profundidad
      ? { profundidad: ProfundidadSchema.parse(String(values.profundidad).trim().toLowerCase()) }
      : {}),
    ...(extras.profundidad && Array.isArray(values.alt) && values.alt.length > 0
      ? {
          consultas_alternativas: (values.alt as string[])
            .map((a) => a.trim())
            .filter(Boolean)
            .slice(0, 4),
        }
      : {}),
    ...(extras.profundidad && values.criterios !== undefined
      ? { criterios_relevancia: parsearCriterios(values.criterios as string) }
      : {}),
  };

  return {
    query,
    presupuesto,
    formato: parsearFormato(values.format as string | undefined),
    modalidad: parsearModalidad(values.modalidad as string | undefined),
    sinRuido: Boolean(values["sin-ruido"]),
    maxResultados:
      parsearNumero(values["max-resultados"] as string | undefined, "max-resultados", true) ?? 40,
    maxIndice: parsearMaxIndice(
      values.indice as string | undefined,
      parsearFormato(values.format as string | undefined),
    ),
  };
}

/**
 * Anuncios a comparar desde la sesión: refs cortas (`b1.40`, enriquecidas con su
 * ficha si ya se inspeccionó: envío, estado, garantía…) y/o lotes completos (`b1`).
 */
function resolverAnunciosComparar(posicionales: string[]): Listing[] {
  const refs = posicionales.filter((p) => PATRON_REFERENCIA.test(p.trim()));
  const ids = posicionales.filter((p) => !PATRON_REFERENCIA.test(p.trim()));
  const anuncios: Listing[] = [];

  if (refs.length > 0) {
    const res = resolverReferencias(refs);
    if (res.no_encontradas.length > 0) {
      throw new Error(
        `Las referencias ${res.no_encontradas.join(", ")} no están en la sesión (el lote caducó o no existe). Usa "mercadillo sesion" para ver los lotes activos.`,
      );
    }
    for (const { anuncio } of res.anuncios) {
      const ficha = leerCacheInspeccion(anuncio.url)?.anuncio;
      anuncios.push(ficha ? completarFicha(ficha, anuncio) : anuncio);
    }
  }

  if (ids.length > 0) {
    const resLotes = obtenerLotes(ids);
    if (resLotes.lotes.length === 0) {
      throw new Error(`No se encontraron los lotes: ${resLotes.no_encontrados.join(", ")}.`);
    }
    anuncios.push(...resLotes.anuncios);
  }

  const vistos = new Set<string>();
  return anuncios.filter((a) => {
    const clave = `${a.mercado}:${a.id}`;
    if (vistos.has(clave)) return false;
    vistos.add(clave);
    return true;
  });
}

/** Devuelve los N mejores anuncios; el lote completo queda en sesión. */
function recortar(analisis: AnalisisMercado, max: number): AnalisisMercado {
  return analisis.anuncios.length <= max
    ? analisis
    : { ...analisis, anuncios: analisis.anuncios.slice(0, max) };
}

async function ejecutar(argv: string[]): Promise<void> {
  const [comando, ...args] = argv;

  if (
    !comando ||
    ["-h", "--help", "help", "ayuda"].includes(comando) ||
    args.includes("--help") ||
    args.includes("-h")
  ) {
    console.log(AYUDA);
    return;
  }

  if (comando === "--version" || comando === "-v") {
    console.log(leerVersion());
    return;
  }

  switch (comando) {
    case "mcp": {
      if (args.length > 0) {
        throw new Error("El comando mcp no admite argumentos.");
      }
      const { iniciarMcp } = await import("../mcp/server.js");
      await iniciarMcp();
      return;
    }

    case "preparar": {
      const { query, formato } = parsearConsultaComun(args);
      const plan = prepararBusqueda(query);
      console.log(formatearPlan(plan, formato));
      return;
    }

    case "buscar": {
      const { query, presupuesto, formato, modalidad, sinRuido, maxResultados, maxIndice } =
        parsearConsultaComun(args, {
          limite: true,
          modalidad: true,
          sinRuido: true,
          sinNavegador: true,
          modoNavegador: true,
          profundidad: true,
        });
      const resultado = await buscarEnFuentes(query);
      const lote = guardarLote(resultado.anuncios, {
        producto: query.producto,
        mercados: query.mercados,
        consulta: query,
      });
      const analisisCompleto = analizarMercado(resultado.anuncios, {
        producto: query.producto,
        consultas: resultado.consultas,
        aceptados: obtenerAceptados(),
        presupuesto_eur: presupuesto ?? query.precio_max_eur,
        excluir: query.excluir,
        excluir_ruido: sinRuido,
        modalidad,
        rango_busqueda: {
          precio_min_eur: query.precio_min_eur ?? null,
          precio_max_eur: query.precio_max_eur ?? null,
        },
      });
      const indice = construirIndiceParaLotes(
        lote.anuncios,
        [lote],
        {
          producto: query.producto,
          consultas: resultado.consultas,
          aceptados: obtenerAceptados(),
          excluir: query.excluir,
        },
        maxIndice,
      );
      const revision = construirRevisionAgente(analisisCompleto, 30, indice);
      const refsLote = referenciasDeLotes([lote]);
      const mejoresCandidatos = seleccionarMejoresCandidatos(analisisCompleto, (a) =>
        refsLote.get(`${a.mercado}:${a.id}`) ?? `${a.mercado}:${a.id}`,
      );
      const analisis = recortar(analisisCompleto, maxResultados);
      console.log(
        formatearBusqueda(
          {
            busqueda_id: lote.id,
            producto: resultado.producto,
            proveedores_activos: resultado.proveedores_activos,
            navegador_usado: resultado.navegador_usado,
            modo_navegador_usado: resultado.modo_navegador_usado,
            fuentes: resultado.fuentes,
            mercados_sin_acceso_directo: resultado.mercados_sin_acceso_directo,
            analisis,
            revision,
            mejores_candidatos: mejoresCandidatos,
            profundidad: resultado.profundidad,
            duracion_ms: resultado.duracion_ms,
            total_lote: resultado.anuncios.length,
            plan: resultado.plan,
            aviso: resultado.aviso,
          },
          formato,
        ),
      );

      if (
        resultado.fuentes.length > 0 &&
        resultado.fuentes.every((f) => f.estado === "error")
      ) {
        process.exitCode = 1;
      }
      return;
    }

    case "inspeccionar":
    case "inspeccionar-lote": {
      const { values, positionals } = parseArgs({
        args,
        options: {
          imagenes: { type: "boolean" },
          "max-imagenes": { type: "string" },
          timeout: { type: "string" },
          "sin-navegador": { type: "boolean" },
          "modo-navegador": { type: "string" },
          format: { type: "string" },
        },
        allowPositionals: true,
      });

      if (positionals.length === 0) {
        throw new Error(
          comando === "inspeccionar"
            ? "Uso: mercadillo inspeccionar <url|ref> [url|ref...] [--imagenes] [--max-imagenes N] [--sin-navegador] [--modo-navegador auto|headless|minimizado|visible] [--format json|markdown]"
            : "Uso: mercadillo inspeccionar-lote <url|ref> [url|ref...] [--imagenes] [--max-imagenes N] [--timeout MS] [--sin-navegador] [--modo-navegador auto|headless|minimizado|visible] [--format json|markdown]",
        );
      }

      const formato = parsearFormato(values.format);
      const maxImagenes = parsearNumero(
        values["max-imagenes"],
        "max-imagenes",
        true,
      );
      const modoNavegador = parsearModoNavegador(values["modo-navegador"]);

      if (comando === "inspeccionar-lote" || positionals.length > 1) {
        const timeoutMs = parsearNumero(values.timeout, "timeout", true);
        const lote = await inspeccionarLote({
          objetivos: positionals,
          incluir_imagenes: Boolean(values.imagenes),
          ...(maxImagenes !== undefined
            ? { max_imagenes_por_anuncio: Math.max(1, Math.min(3, maxImagenes)) }
            : {}),
          usar_navegador: !Boolean(values["sin-navegador"]),
          ...(modoNavegador !== undefined ? { modo_navegador: modoNavegador } : {}),
          ...(timeoutMs !== undefined ? { timeout_ms: timeoutMs } : {}),
        });
        console.log(formatearInspeccionLote(lote, formato));
        if (
          lote.resultados.every(
            (r) => !r.ok && (r.estado === "error" || r.estado === "url_no_soportada"),
          )
        ) {
          process.exitCode = 1;
        }
        return;
      }

      const resultado = await inspeccionarAnuncio({
        url: positionals[0],
        incluir_imagenes: Boolean(values.imagenes),
        ...(maxImagenes !== undefined ? { max_imagenes: maxImagenes } : {}),
        usar_navegador: !Boolean(values["sin-navegador"]),
        ...(modoNavegador !== undefined
          ? { modo_navegador: modoNavegador }
          : {}),
      });

      console.log(formatearInspeccion(resultado, formato));
      if (
        !resultado.ok &&
        (resultado.estado === "error" || resultado.estado === "url_no_soportada")
      ) {
        process.exitCode = 1;
      }
      return;
    }

    case "filtrar": {
      const { values, positionals } = parseArgs({
        args,
        options: {
          incluir: { type: "string", multiple: true },
          excluir: { type: "string", multiple: true },
          min: { type: "string" },
          max: { type: "string" },
          mercado: { type: "string", multiple: true },
          mercados: { type: "string", multiple: true },
          "solo-precio": { type: "boolean" },
          "sin-ruido": { type: "boolean" },
          relevancia: { type: "string" },
          criterios: { type: "string" },
          aceptar: { type: "string", multiple: true },
          descartar: { type: "string", multiple: true },
          "solo-ue": { type: "boolean" },
          "max-resultados": { type: "string" },
          indice: { type: "string" },
          orden: { type: "string" },
          modalidad: { type: "string" },
          format: { type: "string" },
        },
        allowPositionals: true,
      });

      const formato = parsearFormato(values.format);
      const modalidad = parsearModalidad(values.modalidad);
      const incluir = parsearLista(values.incluir);
      const excluir = parsearLista(values.excluir);
      const relevanciaMinima = values.relevancia
        ? (z.enum(NIVELES_RELEVANCIA).parse(values.relevancia.trim().toLowerCase()) as NivelRelevancia)
        : "dudosa";
      const maxResultados =
        parsearNumero(values["max-resultados"], "max-resultados", true) ?? 40;

      const resultado = filtrarLotes({
        busqueda_ids: positionals,
        incluir,
        excluir,
        mercados: parsearMercados(values.mercado, values.mercados),
        precio_min_eur: parsearNumero(values.min, "min"),
        precio_max_eur: parsearNumero(values.max, "max"),
        solo_con_precio: Boolean(values["solo-precio"]),
        excluir_ruido: Boolean(values["sin-ruido"]),
        orden: parsearOrden(values.orden),
        relevancia_minima: relevanciaMinima,
        aceptar_ids: parsearLista(values.aceptar),
        descartar_ids: parsearLista(values.descartar),
        excluir_fuera_ue: Boolean(values["solo-ue"]),
        criterios_relevancia: parsearCriterios(values.criterios),
      });

      if (resultado.busqueda_ids.length === 0) {
        if (resultado.lotes_no_encontrados.length > 0) {
          throw new Error(
            `No se encontraron los lotes: ${resultado.lotes_no_encontrados.join(", ")}. Usa "mercadillo sesion" para ver los activos.`,
          );
        }
        throw new Error(
          'No hay lotes activos en la sesión. Ejecuta primero "mercadillo buscar ...".',
        );
      }

      const analisisBase = analizarMercado(resultado.anuncios, {
        producto: resultado.producto ?? undefined,
        consultas: resultado.consultas,
        aceptados: obtenerAceptados(),
        excluir,
        excluir_ruido: Boolean(values["sin-ruido"]),
        modalidad,
        ocultar_no_relevantes: relevanciaMinima !== "baja",
        rango_busqueda: rangoBusquedaDeLotes(obtenerLotes(resultado.busqueda_ids).lotes, {
          precio_min_eur: parsearNumero(values.min, "min"),
          precio_max_eur: parsearNumero(values.max, "max"),
        }),
      });
      const porClave = new Map(
        analisisBase.anuncios.map((a) => [`${a.mercado}:${a.id}`, a]),
      );
      // Con --orden se respeta el orden pedido; sin él, el del análisis (relevancia y coste).
      const anunciosOrdenados = values.orden
        ? resultado.anuncios
            .map((a) => porClave.get(`${a.mercado}:${a.id}`))
            .filter((a): a is NonNullable<typeof a> => a !== undefined)
        : analisisBase.anuncios;
      const analisisOrdenado = { ...analisisBase, anuncios: anunciosOrdenados };
      const indice = construirIndiceParaLotes(
        resultado.candidatos_indice,
        obtenerLotes(resultado.busqueda_ids).lotes,
        {
          producto: resultado.producto ?? undefined,
          consultas: resultado.consultas,
          aceptados: obtenerAceptados(),
          excluir,
        },
        parsearMaxIndice(values.indice, formato),
        "anuncios que pasan tus filtros de precio, mercado, palabras o ruido (todos los niveles de relevancia)",
      );
      const revision = construirRevisionAgente(analisisOrdenado, 30, indice);
      console.log(
        formatearFiltrado(resultado, recortar(analisisOrdenado, maxResultados), formato, revision),
      );
      return;
    }

    case "analizar": {
      const { values, positionals } = parseArgs({
        args,
        options: {
          presupuesto: { type: "string" },
          nuevo: { type: "string" },
          modalidad: { type: "string" },
          "sin-ruido": { type: "boolean" },
          excluir: { type: "string", multiple: true },
          aceptar: { type: "string", multiple: true },
          "max-resultados": { type: "string" },
          indice: { type: "string" },
          producto: { type: "string" },
          criterios: { type: "string" },
          "incluir-subastas": { type: "boolean" },
          "incluir-reservados": { type: "boolean" },
          "incluir-solo-recogida": { type: "boolean" },
          format: { type: "string" },
        },
        allowPositionals: true,
      });

      const formato = parsearFormato(values.format);
      const criterios = parsearCriterios(values.criterios);
      const aceptarIds = parsearLista(values.aceptar);
      if (aceptarIds) aceptarAnuncios(aceptarIds);
      let consultasLotes: ConsultaRelevancia[] = [];
      let lotesUsados: ReturnType<typeof obtenerLotes>["lotes"] = [];
      const modalidadFlag = values.modalidad
        ? parsearModalidad(values.modalidad)
        : undefined;
      const presupuestoFlag = parsearNumero(values.presupuesto, "presupuesto");
      const nuevoFlag = parsearNumero(values.nuevo, "nuevo");

      let anuncios: Listing[] = [];
      let productoContexto = values.producto;
      let presupuesto = presupuestoFlag;
      let precioNuevo = nuevoFlag;
      let modalidad: ModalidadCompra = modalidadFlag ?? "envio";
      let busquedaIdsUsados: string[] | undefined;
      let lotesNoEncontrados: string[] | undefined;

      if (positionals.length === 1 && esOrigenArchivoOStdin(positionals[0])) {
        const parsed = extraerAnunciosDesdeJson(leerJsonEntrada(positionals[0]));
        anuncios = parsed.anuncios;
        productoContexto ??= parsed.producto;
        presupuesto ??= parsed.presupuesto_eur;
        precioNuevo ??= parsed.precio_nuevo_eur;
        if (!modalidadFlag && parsed.modalidad) modalidad = parsed.modalidad;
      } else {
        const resLotes = obtenerLotes(positionals);
        if (resLotes.lotes.length === 0) {
          if (resLotes.no_encontrados.length > 0) {
            throw new Error(
              `No se encontraron los lotes: ${resLotes.no_encontrados.join(", ")}.`,
            );
          }
          throw new Error(
            'Indica un archivo JSON, "-" por stdin o un busqueda_id activo de la sesión.',
          );
        }
        anuncios = resLotes.anuncios;
        busquedaIdsUsados = resLotes.lotes.map((l) => l.id);
        lotesUsados = resLotes.lotes;
        lotesNoEncontrados = resLotes.no_encontrados;
        consultasLotes = values.producto ? [] : consultasDeLotes(resLotes.lotes);
        productoContexto ??= resLotes.lotes[0]?.producto || undefined;
      }

      const analisisCompleto = analizarMercado(anuncios, {
        producto: productoContexto,
        consultas: criterios ? [criterios] : consultasLotes,
        aceptados: obtenerAceptados(),
        presupuesto_eur: presupuesto,
        precio_nuevo_eur: precioNuevo,
        modalidad,
        excluir_ruido: Boolean(values["sin-ruido"]),
        excluir: parsearLista(values.excluir),
        rango_busqueda: lotesUsados.length > 0 ? rangoBusquedaDeLotes(lotesUsados) : null,
        incluir_subastas: Boolean(values["incluir-subastas"]),
        incluir_reservados: Boolean(values["incluir-reservados"]),
        incluir_solo_recogida: Boolean(values["incluir-solo-recogida"]),
      });
      const indice = construirIndiceParaLotes(
        anuncios,
        lotesUsados,
        {
          producto: productoContexto,
          consultas: analisisCompleto.consultas,
          aceptados: obtenerAceptados(),
          excluir: parsearLista(values.excluir),
        },
        parsearMaxIndice(values.indice, formato),
      );
      const revision = construirRevisionAgente(analisisCompleto, 30, indice);
      const analisis = recortar(
        analisisCompleto,
        parsearNumero(values["max-resultados"], "max-resultados", true) ?? 40,
      );

      console.log(
        formatearAnalisis(analisis, formato, {
          busqueda_ids: busquedaIdsUsados,
          lotes_no_encontrados: lotesNoEncontrados,
          revision,
        }),
      );
      return;
    }

    case "comparar": {
      const { values, positionals } = parseArgs({
        args,
        options: {
          presupuesto: { type: "string" },
          nuevo: { type: "string" },
          modalidad: { type: "string" },
          "sin-estimacion": { type: "boolean" },
          format: { type: "string" },
        },
        allowPositionals: true,
      });

      if (positionals.length === 0) {
        throw new Error(
          'Indica un archivo JSON, "-" para stdin, uno o más busqueda_id o refs de la sesión (b1.40 b1.302).',
        );
      }

      const formato = parsearFormato(values.format);
      let entradaBase: Partial<CompareInput> & { anuncios?: CompareListingItem[] };

      if (positionals.length === 1 && esOrigenArchivoOStdin(positionals[0])) {
        const raw = leerJsonEntrada(positionals[0]);
        if (Array.isArray(raw)) {
          entradaBase = { anuncios: raw as CompareListingItem[] };
        } else if (raw && typeof raw === "object") {
          entradaBase = raw as Partial<CompareInput>;
        } else {
          throw new Error("El JSON debe ser un array o un objeto con { anuncios: [...] }.");
        }
      } else {
        entradaBase = { anuncios: resolverAnunciosComparar(positionals) };
      }

      if (!Array.isArray(entradaBase.anuncios) || entradaBase.anuncios.length === 0) {
        throw new Error("No hay anuncios para comparar en la entrada proporcionada.");
      }

      const anunciosEnriquecidos: CompareListingItem[] = entradaBase.anuncios.map(
        (item) => {
          const iden = item.url ? identificarAnuncio(item.url) : null;
          return {
            ...item,
            mercado: item.mercado ?? iden?.mercado,
            id: item.id ?? iden?.id,
            url: iden?.url ?? item.url,
          };
        },
      );

      const resultado = compararAnuncios({
        anuncios: anunciosEnriquecidos,
        presupuesto_eur:
          parsearNumero(values.presupuesto, "presupuesto") ??
          entradaBase.presupuesto_eur,
        precio_nuevo_eur:
          parsearNumero(values.nuevo, "nuevo") ?? entradaBase.precio_nuevo_eur,
        modalidad: values.modalidad
          ? parsearModalidad(values.modalidad)
          : (entradaBase.modalidad ?? "envio"),
        incluir_estimacion: values["sin-estimacion"]
          ? false
          : (entradaBase.incluir_estimacion ?? true),
      });

      console.log(formatearComparacion(resultado, formato));
      return;
    }

    case "estimar": {
      const { values, positionals } = parseArgs({
        args,
        options: {
          modalidad: { type: "string" },
          format: { type: "string" },
        },
        allowPositionals: true,
      });
      if (positionals.length !== 2) {
        throw new Error(
          `Uso: mercadillo estimar <mercado> <precio> [--modalidad ${MODALIDADES.join("|")}] [--format json|markdown]`,
        );
      }
      const mercado = MercadoSchema.parse(positionals[0].toLowerCase());
      const precioNum = parsearNumero(positionals[1], "precio");
      if (precioNum === undefined) {
        throw new Error("Indica un precio válido en euros.");
      }
      const precio = ImporteEurSchema.parse(precioNum);
      const modalidad = parsearModalidad(values.modalidad);
      const formato = parsearFormato(values.format);

      const est = estimarCostePlataforma(mercado, precio, modalidad);
      console.log(formatearEstimacion(est, formato));
      return;
    }

    case "descartar": {
      const { values, positionals } = parseArgs({
        args,
        options: {
          format: { type: "string" },
        },
        allowPositionals: true,
      });
      if (positionals.length === 0) {
        throw new Error("Indica al menos una URL o ID de anuncio a descartar.");
      }
      const formato = parsearFormato(values.format);
      const res = descartarAnuncios(positionals);
      if (formato === "json") {
        console.log(JSON.stringify(res, null, 2));
      } else {
        console.log(
          `Descartados añadidos: **${res.anadidos}** (total en sesión: ${res.descartados.length}).`,
        );
      }
      return;
    }

    case "sesion": {
      const { values, positionals } = parseArgs({
        args,
        options: {
          format: { type: "string" },
        },
        allowPositionals: true,
      });
      const subcomando = (positionals[0] ?? "list").toLowerCase();
      const formato = parsearFormato(values.format);

      if (subcomando === "list" || subcomando === "listar") {
        console.log(formatearSesion(listarLotes(), formato));
        return;
      }
      if (subcomando === "clear" || subcomando === "limpiar") {
        const res = limpiarSesion();
        if (formato === "json") {
          console.log(JSON.stringify(res, null, 2));
        } else {
          console.log(
            `Sesión limpiada: **${res.eliminados}** lote(s) eliminado(s) (\`${res.ruta_sesion}\`).`,
          );
        }
        return;
      }
      throw new Error(
        `Subcomando desconocido para sesion: "${subcomando}". Usa "list" o "clear".`,
      );
    }

    case "doctor": {
      const { values } = parseArgs({
        args,
        options: {
          format: { type: "string" },
        },
        allowPositionals: true,
      });
      const formato = parsearFormato(values.format);
      const [salud, sesion] = await Promise.all([
        probarSaludFuentes(),
        Promise.resolve(listarLotes()),
      ]);
      console.log(formatearSalud(salud, sesion, formato));
      return;
    }

    default:
      throw new Error(`Comando desconocido: "${comando}". Consulta --help.`);
  }
}

const comandoCli = process.argv[2];
try {
  await ejecutar(process.argv.slice(2));
} catch (error) {
  if (error instanceof ZodError) {
    const detalle = error.issues
      .map((issue) => {
        const ruta = issue.path.length > 0 ? `${issue.path.join(".")}: ` : "";
        return `${ruta}${issue.message}`;
      })
      .join("\n");
    console.error(`Error de validación:\n${detalle}`);
  } else if (error instanceof Error) {
    console.error(error.message);
  } else {
    console.error(String(error));
  }
  process.exitCode = 1;
} finally {
  // Comandos de un solo disparo: cierra ya el navegador compartido (el servidor MCP
  // lo mantiene vivo entre llamadas hasta MERCADILLO_BROWSER_IDLE_MS sin uso).
  if (comandoCli !== "mcp") await cerrarNavegadorPersistente().catch(() => {});
}
