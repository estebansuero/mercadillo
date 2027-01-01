import * as z from "zod/v4";

export const MERCADOS = [
  "wallapop",
  "vinted",
  "milanuncios",
  "ebay",
  "cashconverters",
] as const;

export type Mercado = (typeof MERCADOS)[number];
export const MercadoSchema = z.enum(MERCADOS);

export const ORDENES = ["relevancia", "recientes", "baratos"] as const;
export type OrdenBusqueda = (typeof ORDENES)[number];
export const OrdenBusquedaSchema = z.enum(ORDENES);

export const MODALIDADES = ["envio", "recogida"] as const;
export type ModalidadCompra = (typeof MODALIDADES)[number];
export const ModalidadCompraSchema = z.enum(MODALIDADES);

export const MODOS_NAVEGADOR = [
  "auto",
  "headless",
  "minimizado",
  "visible",
] as const;
export type ModoNavegador = (typeof MODOS_NAVEGADOR)[number];
export const ModoNavegadorSchema = z.enum(MODOS_NAVEGADOR);

export const FUENTES_DATOS = [
  "directo",
  "navegador",
  "searxng",
  "manual",
] as const;
export type FuenteDatos = (typeof FUENTES_DATOS)[number];
export const FuenteDatosSchema = z.enum(FUENTES_DATOS);


export const NIVELES_RELEVANCIA = ["alta", "dudosa", "baja"] as const;

/**
 * - `auto` (por defecto): pagina y hace pasadas extra mientras sigan apareciendo
 *   anuncios relevantes nuevos; se detiene sola cuando el rendimiento cae.
 * - `maxima`: recorre siempre todas las páginas y pasadas (más lento, para
 *   productos muy populares o cuando el usuario pide «todo»).
 * Acepta los valores antiguos (`rapida`/`normal` → `auto`, `profunda` → `maxima`).
 */
export const PROFUNDIDADES = ["auto", "maxima"] as const;
export type Profundidad = (typeof PROFUNDIDADES)[number];
export const ProfundidadSchema = z.preprocess(
  (v) =>
    v === "rapida" || v === "normal"
      ? "auto"
      : v === "profunda" || v === "máxima"
        ? "maxima"
        : v,
  z.enum(PROFUNDIDADES),
);

export const ESTADOS_PRESUPUESTO = [
  "dentro",
  "fuera",
  "por_confirmar",
] as const;
export type EstadoPresupuesto = (typeof ESTADOS_PRESUPUESTO)[number];

/**
 * Importe en euros con hasta dos decimales.
 * Evita usar multipleOf(0.01) para prevenir falsos negativos IEEE-754 en JSON Schema.
 */
export const ImporteEurSchema = z
  .number()
  .finite()
  .min(0)
  .max(1_000_000)
  .refine(
    (v) => Math.abs(Math.round(v * 100) - v * 100) < 1e-6,
    "El importe en euros admite como máximo dos decimales",
  );

/**
 * URL HTTPS segura (sin credenciales ni esquemas inseguros).
 */
export const HttpsUrlSchema = z
  .string()
  .trim()
  .min(1)
  .max(2048)
  .refine((v) => {
    if (!URL.canParse(v)) return false;
    const u = new URL(v);
    return u.protocol === "https:" && !u.username && !u.password;
  }, "Usa una URL HTTPS válida");

export const ListingSchema = z.object({
  mercado: MercadoSchema,
  id: z.string().trim().min(1).max(200),
  url: z.string().trim().min(1).max(2048),
  titulo: z.string().trim().min(1).max(300),
  precio_eur: ImporteEurSchema.nullable().default(null),
  envio_eur: ImporteEurSchema.nullable().default(null),
  comisiones_eur: ImporteEurSchema.nullable().default(null),
  envio_disponible: z.boolean().nullable().default(null),
  estado: z.string().trim().min(1).max(120).nullable().default(null),
  ubicacion: z.string().trim().min(1).max(120).nullable().default(null),
  fecha_publicacion: z.string().trim().min(1).max(80).nullable().default(null),
  fecha_modificacion: z.string().trim().min(1).max(80).nullish(),
  vendedor: z.string().trim().min(1).max(120).nullable().default(null),
  descripcion: z.string().trim().min(1).max(4000).nullable().default(null),
  imagen_url: HttpsUrlSchema.nullable().default(null),
  imagenes: z.array(HttpsUrlSchema).max(20).default([]),
  reservado: z.boolean().nullable().default(null),
  /** Subasta (eBay): el precio es la puja actual, no un precio de compra directa. */
  es_subasta: z.boolean().nullish(),
  vistas: z.int().min(0).nullish(),
  favoritos: z.int().min(0).nullish(),
  promocionado: z.boolean().nullish(),
  vendedor_valoracion: z
    .number()
    .finite()
    .min(0)
    .max(5)
    .nullable()
    .default(null),
  vendedor_opiniones: z.int().min(0).nullable().default(null),
  garantia: z.string().trim().min(1).max(120).nullable().default(null),
  fuente_datos: FuenteDatosSchema.default("manual"),
});

export type Listing = z.infer<typeof ListingSchema>;
export type ListingInput = z.input<typeof ListingSchema>;

const TerminoCriterioSchema = z.string().trim().min(1).max(120);

/**
 * Reglas de relevancia que redacta el agente (LLM) a partir de lo que pidió el
 * usuario. Sustituyen al análisis automático de la consulta (listas fijas de
 * marcas, variantes y sinónimos): el código solo las aplica a todos los títulos.
 */
export const CriteriosRelevanciaSchema = z
  .object({
    modelos: z
      .array(TerminoCriterioSchema)
      .max(20)
      .optional()
      .describe(
        "Formas de escribir el código del modelo pedido; basta con que aparezca UNA: ['a7 iii', 'a7iii', 'ilce-7m3', 'alpha 7 iii'] (también vale «|» dentro de un texto). Admite espacios/guiones opcionales y detecta códigos hermanos (X100VI, TR-8, V15 frente a V11) como otro modelo. Si hacen falta dos códigos a la vez, ponlos en `obligatorias`",
      ),
    palabras_clave: z
      .array(TerminoCriterioSchema)
      .max(10)
      .optional()
      .describe(
        "Palabras que identifican el producto (paperwhite, retro-x, switch). Traducciones o sinónimos con «|»: 'polar|polaire|fleece|pile'. Si falta alguna, el anuncio queda `dudosa` para que lo revises (si no aparece ninguna ni el modelo, `baja`)",
      ),
    obligatorias: z
      .array(TerminoCriterioSchema)
      .max(6)
      .optional()
      .describe(
        "Términos sin los que NO es el producto pedido (oled al buscar Switch OLED, pro al buscar AirPods Pro). Si falta alguno → `baja`. Alternativas con «|»",
      ),
    variantes_excluidas: z
      .array(TerminoCriterioSchema)
      .max(20)
      .optional()
      .describe(
        "Términos que indican otro modelo, variante o producto (lite, mini, pro max, x100vi, niño|kids). Si aparece alguno → `baja`",
      ),
    marcas: z
      .array(TerminoCriterioSchema)
      .max(6)
      .optional()
      .describe(
        "Marcas del producto. Son opcionales en el título (muchos dicen «Switch OLED» sin «Nintendo») salvo que no haya modelos, palabras clave ni obligatorias. Si la marca es imprescindible (ropa, imitaciones), ponla también en `obligatorias`",
      ),
    capacidad: z
      .string()
      .trim()
      .regex(/^\d+\s?(?:gb|tb)$/i, "Usa el formato 128GB o 1TB")
      .optional()
      .describe("Capacidad pedida (128GB, 1TB): si el título declara otra → `baja`"),
    talla: z
      .string()
      .trim()
      .min(1)
      .max(6)
      .optional()
      .describe("Talla pedida (M, 42): si el título declara otra → `baja`"),
    generacion: z
      .int()
      .min(1)
      .max(30)
      .optional()
      .describe("Generación pedida (11 para Kindle 11ª): si el título declara otra → `baja`"),
  })
  .refine(
    (c) =>
      [c.modelos, c.palabras_clave, c.obligatorias, c.marcas].some(
        (l) => (l?.length ?? 0) > 0,
      ),
    { message: "Indica al menos modelos, palabras_clave, obligatorias o marcas" },
  )
  .describe(
    "Reglas de relevancia que redactas TÚ tras entender el producto (recomendado siempre). Sustituyen al análisis automático de `producto`/`consultas_alternativas` (listas fijas de marcas, variantes y sinónimos): Mercadillo solo las aplica a todos los títulos. Los títulos `dudosa` siguen llegando a `revision_agente`",
  );

export type CriteriosRelevancia = z.infer<typeof CriteriosRelevanciaSchema>;

export const SearchQuerySchema = z
  .object({
    producto: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .describe("Nombre, marca o modelo del artículo a buscar"),
    mercados: z
      .array(MercadoSchema)
      .min(1)
      .max(MERCADOS.length)
      .optional()
      .describe("Lista de plataformas a consultar; si se omite, usa todas"),
    precio_min_eur: ImporteEurSchema.optional().describe(
      "Precio mínimo del artículo en euros (útil para evitar accesorios)",
    ),
    precio_max_eur: ImporteEurSchema.optional().describe(
      "Precio máximo del artículo en euros",
    ),
    localidad: z
      .string()
      .trim()
      .min(1)
      .max(80)
      .optional()
      .describe(
        "Ciudad o provincia. OJO: solo restringe Milanuncios a esa zona (los demás mercados la ignoran). Para sugerir recogida cerca del usuario no hace falta: compara tú la ubicación de los anuncios y su `entrega`",
      ),
    orden: OrdenBusquedaSchema.optional().describe(
      "Orden deseado: relevancia, recientes o baratos",
    ),
    excluir: z
      .array(z.string().trim().min(1).max(60))
      .max(30)
      .optional()
      .describe("Palabras a excluir de la búsqueda y resultados"),
    limite_por_mercado: z
      .int()
      .min(1)
      .max(300)
      .optional()
      .describe(
        "Máximo de resultados por plataforma (por defecto 150 en auto y 200 en maxima; auto suele parar antes)",
      ),
    profundidad: ProfundidadSchema.optional()
      .default("auto")
      .describe(
        "auto (por defecto): sigue paginando y haciendo pasadas mientras aparezcan anuncios relevantes nuevos y para cuando no (~10-30 s). maxima: agota todas las páginas y pasadas (~30-60 s)",
      ),
    consultas_alternativas: z
      .array(z.string().trim().min(1).max(200))
      .max(4)
      .optional()
      .describe(
        "Consultas equivalentes que redacta el agente (traducciones o sinónimos: 'veste polaire Patagonia Retro-X', 'Patagonia Retro-X fleece'). Se lanzan en mercados_alternativas y cuentan para el filtro de relevancia salvo que se den criterios_relevancia",
      ),
    criterios_relevancia: CriteriosRelevanciaSchema.optional(),
    mercados_alternativas: z
      .array(MercadoSchema)
      .min(1)
      .max(MERCADOS.length)
      .optional()
      .describe(
        "Mercados donde lanzar las consultas alternativas (por defecto solo vinted, que tiene vendedores de toda Europa; añade ebay si lo necesitas, pero eBay limita por IP con pocas peticiones)",
      ),
    usar_navegador: z
      .boolean()
      .default(true)
      .describe(
        "Permitir usar el navegador local del sistema (Chrome/Edge) en mercados sin HTML público directo",
      ),
    modo_navegador: ModoNavegadorSchema.default("auto").describe(
      "Modo de ejecución del navegador local: auto (headless para Vinted, minimizado para Wallapop/eBay), headless, minimizado o visible",
    ),
  })
  .refine(
    (q) =>
      q.precio_min_eur === undefined ||
      q.precio_max_eur === undefined ||
      q.precio_min_eur <= q.precio_max_eur,
    {
      message: "precio_min_eur no puede ser mayor que precio_max_eur",
      path: ["precio_min_eur"],
    },
  );

export type SearchQuery = z.input<typeof SearchQuerySchema>;
export type SearchQueryParsed = z.infer<typeof SearchQuerySchema>;

export const InspectInputSchema = z.object({
  url: z
    .union([
      HttpsUrlSchema,
      z.string().trim().regex(/^b\d+\.\d+$/, "Referencia del índice: b1.17"),
    ])
    .describe(
      "URL HTTPS del anuncio o su referencia del índice compacto (b1.17) si su lote sigue en sesión",
    ),
  incluir_imagenes: z
    .boolean()
    .default(false)
    .describe(
      "Si es true, descarga y adjunta fotos del anuncio (respetando límites seguros de tamaño)",
    ),
  max_imagenes: z
    .int()
    .min(1)
    .max(4)
    .default(3)
    .describe("Número máximo de imágenes a adjuntar (1 a 4)"),
  usar_navegador: z
    .boolean()
    .default(true)
    .describe(
      "Permitir usar el navegador local del sistema (Chrome/Edge) en mercados sin HTML directo",
    ),
  modo_navegador: ModoNavegadorSchema.default("auto").describe(
    "Modo de ejecución del navegador local: auto, headless, minimizado o visible",
  ),
});

export type InspectInput = z.input<typeof InspectInputSchema>;
export type InspectInputParsed = z.infer<typeof InspectInputSchema>;

/** Inspección agrupada de finalistas (varios mercados en paralelo, en serie por mercado). */
export const InspectBatchInputSchema = z.object({
  objetivos: z
    .array(
      z.union([
        HttpsUrlSchema,
        z.string().trim().regex(/^b\d+\.\d+$/, "Referencia del índice: b1.17"),
      ]),
    )
    .min(1)
    .max(10)
    .describe(
      'De 1 a 10 URLs de anuncios o referencias del índice compacto (p. ej. ["b1.1", "b1.4", "b1.9"]). Los repetidos se inspeccionan una sola vez',
    ),
  incluir_imagenes: z
    .boolean()
    .default(false)
    .describe(
      "Si es true, adjunta fotos de cada ficha repartiendo un tope seguro global (600 KB binarios) entre todo el lote",
    ),
  max_imagenes_por_anuncio: z
    .int()
    .min(1)
    .max(3)
    .default(2)
    .describe("Fotos como máximo por anuncio (1 a 3)"),
  usar_navegador: z
    .boolean()
    .default(true)
    .describe(
      "Permitir usar el navegador local del sistema (Chrome/Edge) en mercados sin HTML directo",
    ),
  modo_navegador: ModoNavegadorSchema.default("auto").describe(
    "Modo de ejecución del navegador local: auto, headless, minimizado o visible",
  ),
  timeout_ms: z
    .int()
    .min(5_000)
    .max(300_000)
    .default(120_000)
    .describe(
      "Tiempo máximo del lote en ms (5000 a 300000). Las fichas que no empiecen a tiempo se devuelven como error",
    ),
});

export type InspectBatchInput = z.input<typeof InspectBatchInputSchema>;
export type InspectBatchInputParsed = z.infer<typeof InspectBatchInputSchema>;

export const CompareListingItemSchema = z.object({
  mercado: MercadoSchema.optional(),
  id: z.string().trim().min(1).max(200).optional(),
  url: z.string().trim().min(1).max(2048),
  titulo: z.string().trim().min(1).max(300).nullish(),
  precio_eur: ImporteEurSchema.nullish(),
  envio_eur: ImporteEurSchema.nullish().describe(
    "0 si es gratuito o hay recogida. Null si falta confirmarlo en el anuncio",
  ),
  comisiones_eur: ImporteEurSchema.nullish().describe(
    "0 si está confirmado que no las hay. Null si se desconocen",
  ),
  envio_disponible: z.boolean().nullish(),
  es_subasta: z
    .boolean()
    .nullish()
    .describe("true si es una subasta (eBay): el precio es la puja actual y puede subir"),
});

export type CompareListingItem = z.infer<typeof CompareListingItemSchema>;

export const CompareInputSchema = z.object({
  anuncios: z.array(CompareListingItemSchema).min(1).max(100),
  presupuesto_eur: ImporteEurSchema.optional().describe(
    "Presupuesto total máximo en euros",
  ),
  precio_nuevo_eur: ImporteEurSchema.optional().describe(
    "Precio de referencia nuevo comparable en euros",
  ),
  modalidad: ModalidadCompraSchema.optional()
    .default("envio")
    .describe(
      "Modalidad de compra: envio (aplica comisión de plataforma, sin inventar envío) o recogida (0 € envío/comisión)",
    ),
  incluir_estimacion: z
    .boolean()
    .optional()
    .default(true)
    .describe(
      "Si es true, añade comisión de plataforma orientativa cuando falte (sin inventar gastos de envío)",
    ),
});

export type CompareInput = z.input<typeof CompareInputSchema>;
export type CompareInputParsed = z.infer<typeof CompareInputSchema>;

export const FilterInputSchema = z
  .object({
    busqueda_ids: z
      .array(z.string().trim().min(1).max(40))
      .max(20)
      .default([])
      .describe(
        "IDs de lotes de sesión (ej. ['b1', 'b2']). Si se omite o está vacío, usa el lote más reciente",
      ),
    incluir: z
      .array(z.string().trim().min(1).max(60))
      .max(20)
      .optional()
      .describe("Palabras que deben aparecer en el título o descripción"),
    excluir: z
      .array(z.string().trim().min(1).max(60))
      .max(30)
      .optional()
      .describe("Palabras que descartan el anuncio"),
    mercados: z
      .array(MercadoSchema)
      .min(1)
      .max(MERCADOS.length)
      .optional()
      .describe("Filtrar a una o varias plataformas concretas"),
    precio_min_eur: ImporteEurSchema.optional(),
    precio_max_eur: ImporteEurSchema.optional(),
    solo_con_precio: z
      .boolean()
      .optional()
      .default(false)
      .describe("Excluir anuncios sin precio detectado"),
    excluir_ruido: z
      .boolean()
      .optional()
      .default(false)
      .describe("Excluir accesorios, cajas vacías o artículos rotos"),
    orden: OrdenBusquedaSchema.optional().describe(
      "Orden de salida: relevancia, recientes o baratos",
    ),
    descartar_ids: z
      .array(z.string().trim().min(1).max(2048))
      .max(100)
      .optional()
      .describe("URLs o IDs de anuncios a descartar en la sesión"),
    producto: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .optional()
      .describe("Contexto del producto para la detección de ruido"),
    criterios_relevancia: CriteriosRelevanciaSchema.optional().describe(
      "Reglas de relevancia que redactas TÚ; sustituyen a las guardadas en los lotes (y a `producto`) para reevaluar la muestra sin volver a buscar",
    ),
    aceptar_ids: z
      .array(z.string().trim().min(1).max(2048))
      .max(100)
      .optional()
      .describe(
        "URLs, IDs o mercado:id que TÚ (el agente) confirmas como el producto buscado tras leer el título: pasan a relevancia alta en la sesión",
      ),
    relevancia_minima: z
      .enum(NIVELES_RELEVANCIA)
      .optional()
      .default("dudosa")
      .describe(
        "Relevancia mínima a mostrar: alta (solo coincidencias claras), dudosa (por defecto, incluye las que debes revisar) o baja (todo, incluidos otros modelos)",
      ),
    excluir_fuera_ue: z
      .boolean()
      .optional()
      .default(false)
      .describe(
        "Oculta envíos desde fuera de la UE o desde Canarias/Ceuta/Melilla (IVA de importación/DUA)",
      ),
  })
  .refine(
    (f) =>
      f.precio_min_eur === undefined ||
      f.precio_max_eur === undefined ||
      f.precio_min_eur <= f.precio_max_eur,
    {
      message: "precio_min_eur no puede ser mayor que precio_max_eur",
      path: ["precio_min_eur"],
    },
  );

export type FilterInput = z.input<typeof FilterInputSchema>;
export type FilterInputParsed = z.infer<typeof FilterInputSchema>;
