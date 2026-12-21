import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { MODALIDADES } from "../core/index.js";

const BuscarYCompararArgsSchema = z.object({
  producto: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .describe("Producto, marca o modelo concreto que quieres encontrar"),
  presupuesto_eur: z
    .string()
    .trim()
    .optional()
    .describe("Presupuesto total máximo en euros (ej. '120')"),
  localidad: z
    .string()
    .trim()
    .optional()
    .describe("Ciudad o provincia si prefieres recogida en mano"),
  modalidad: z
    .enum(MODALIDADES)
    .optional()
    .describe("Modalidad de compra preferida: envio o recogida"),
});

const EvaluarAnuncioArgsSchema = z.object({
  url: z
    .string()
    .trim()
    .min(1)
    .max(2048)
    .describe("URL del anuncio concreto a evaluar"),
  producto: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .describe("Modelo o producto exacto al que corresponde el anuncio"),
  precio_eur: z
    .string()
    .trim()
    .optional()
    .describe("Precio del anuncio en euros (opcional si se extrae al inspeccionar)"),
  precio_nuevo_eur: z
    .string()
    .trim()
    .optional()
    .describe("Precio nuevo o reacondicionado de referencia en euros"),
});

const BuscarPorImagenArgsSchema = z.object({
  contexto: z
    .string()
    .trim()
    .max(300)
    .optional()
    .describe("Pistas opcionales del usuario (talla, generación, color, detalles)"),
  presupuesto_eur: z
    .string()
    .trim()
    .optional()
    .describe("Presupuesto total máximo en euros (opcional)"),
  localidad: z
    .string()
    .trim()
    .optional()
    .describe("Ciudad o provincia si prefieres recogida en mano"),
  modalidad: z
    .enum(MODALIDADES)
    .optional()
    .describe("Modalidad de compra preferida: envio o recogida"),
});

export function registrarPrompts(server: McpServer): void {
  server.registerPrompt(
    "buscar_y_comparar",
    {
      title: "Buscar y comparar alternativas de segunda mano",
      description:
        "Guía para encontrar un producto en los mercados de segunda mano de España, limpiar los resultados y comparar las alternativas reales (precio total, estado, garantía, vendedor, origen y envío), sin inventar costes.",
      argsSchema: BuscarYCompararArgsSchema,
    },
    ({ producto, presupuesto_eur, localidad, modalidad }) => {
      const detalles: string[] = [`- Producto: ${producto}`];
      if (presupuesto_eur) detalles.push(`- Presupuesto máximo: ${presupuesto_eur} €`);
      if (localidad) detalles.push(`- Localidad: ${localidad}`);
      if (modalidad) detalles.push(`- Modalidad preferida: ${modalidad}`);

      const texto = [
        "Quiero encontrar y comparar opciones de segunda mano en España con estos criterios:",
        ...detalles,
        "",
        "Las herramientas de Mercadillo son un kit flexible: decide tú qué pasos necesitas.",
        "- **Vía rápida (2-3 llamadas)** si los resultados son claros: `buscar_anuncios` (con `presupuesto_eur` si lo hay) → `inspeccionar_lote` con las refs de `mejores_candidatos` → `mostrar_anuncios`. `buscar_anuncios` ya trae mediana limpia, P25, rango, `excluidos_mediana`, `muestra_truncada`, `resumen_por_mercado` y `estado_presupuesto`.",
        "- **Refinado** si hay ruido, variantes mezcladas o dudas de presupuesto: `filtrar_resultados`, `analizar_mercado` y `comparar_anuncios`.",
        "- **Overrides**: `analizar_mercado` con `incluir_subastas`, `incluir_reservados` o `incluir_solo_recogida` si tienes motivo para que cuenten (siguen marcados).",
        "",
        "Pasos disponibles:",
        "0. **Concreta el producto**: modelo exacto, generación/año, capacidad, talla y variante (Pro/Mini/Lite…). Si falta algo que cambia mucho el precio, pregúntalo o presenta los grupos por separado.",
        "1. Ejecuta `buscar_anuncios` (deja `profundidad: \"auto\"`: sigue paginando mientras aparezcan anuncios relevantes y para sola). Fija `precio_min_eur` y `excluir` para quitar accesorios y pasa el presupuesto en `presupuesto_eur` (no recorta la muestra, a diferencia de `precio_max_eur`). `criterios_relevancia` es opcional: sin ellos se filtra automáticamente a partir de `producto`; pásalos si hay generaciones o variantes muy parecidas (`modelos`, `palabras_clave` con alternativas `a|b`, `obligatorias`, `variantes_excluidas`, `capacidad`, `talla`, `generacion`). Si el nombre es genérico o traducible (ropa, «chaqueta polar», «bicicleta de carretera»), añade `consultas_alternativas` redactadas por ti en FR/IT/EN/PT para Vinted; con códigos de modelo universales (TR-8S, 75192) no hace falta.",
        "2. **Revisa la muestra con `revision_agente`** si no está clara: lee `indice_lote` entero (todo el lote, una línea por anuncio con su nivel A/D/B). Busca anuncios que no son el producto en la A (negaciones como «no oled», piezas, otra variante, packs) y válidos en la B (títulos pegados o traducidos). Si el error se repite, corrige `criterios_relevancia` en `filtrar_resultados`; si es suelto, pasa sus refs (`b1.17`) en `aceptar_ids` / `descartar_ids`. Resuelve también los `dudosos`.",
        "3. Si algún mercado sale `bloqueado` (Milanuncios con CAPTCHA, eBay con límite por IP), no lo reintentes: usa la `consulta_web` del `plan` en tu buscador web y registra lo que encuentres con `registrar_anuncios`.",
        "4. (Opcional) `analizar_mercado` para recalcular la referencia de precio con otros criterios, varios lotes, `precio_nuevo_eur` u overrides (mediana solo con anuncios relevantes, por generación si la hay), el `resumen_por_mercado` y las `alternativas` destacadas (más barata, más barata en España, con garantía, vendedor mejor valorado, mejor estado).",
        "5. **Inspecciona** con `inspeccionar_lote` (varios finalistas de una vez: mercados en paralelo, en serie dentro de cada uno) o `inspeccionar_anuncio` las alternativas que puedan acabar en tu propuesta (tú decides cuántas según lo igualadas que estén; hay un presupuesto de fichas por mercado y hora que verás en cada respuesta) y las de `precios_a_verificar` (usa `incluir_imagenes: true` para estado y accesorios): descripción, defectos, `reservado`, vendedor, garantía y **envío real**.",
        "6. Ten en cuenta el **origen**: `fuera_ue` suma IVA de importación del 21 % + gestión aduanera; `es_canarias` puede requerir DUA; `ue` (p. ej. Vinted con título en francés) no paga aduana pero el envío internacional suele costar bastante más. Usa `excluir_fuera_ue: true` si el usuario no quiere importar. Con `recogida`, prioriza la cercanía (solo Milanuncios filtra por localidad).",
        "7. (Opcional) Pasa las alternativas verificadas a `comparar_anuncios` si el presupuesto está justo o quieres el coste total al céntimo (envío `null` si sigue sin confirmar; nunca inventes medias de envío).",
        "7b. Recogida (opcional, no es un criterio): recomienda como siempre y, solo si sabes dónde vive el usuario y algún finalista está claramente cerca, añade una línea breve con los dos precios (con envío y en persona/tienda). No reordenes por cercanía ni lo repitas en cada anuncio.",
        "8. Llama una sola vez a `mostrar_anuncios` con las `refs` de los finalistas verificados (en el orden de tu recomendación) para que el usuario vea las tarjetas visuales con foto, y acompáñalo con tu **comparativa**: 3-5 opciones con sus diferencias (coste total, estado, garantía, vendedor, origen, plazo) y para qué perfil conviene cada una; el veredicto de precio (chollo, precio normal, caro, sospechoso) es tuyo: razónalo con la desviación y el percentil del anuncio y con lo que viste en la ficha y las fotos, no solo con el precio. Di cuántos anuncios se revisaron y qué mercados no respondieron. Nunca afirmes disponibilidad sin comprobar la ficha.",
      ].join("\n");

      return {
        messages: [
          {
            role: "user" as const,
            content: {
              type: "text" as const,
              text: texto,
            },
          },
        ],
      };
    },
  );

  server.registerPrompt(
    "evaluar_anuncio",
    {
      title: "Evaluar anuncio de segunda mano",
      description:
        "Inspecciona una ficha concreta (texto, envío real, vendedor y fotos opcionales) y evalúa si es buen precio frente a la mediana del mercado español y el precio nuevo.",
      argsSchema: EvaluarAnuncioArgsSchema,
    },
    ({ url, producto, precio_eur, precio_nuevo_eur }) => {
      const detalles: string[] = [
        `- URL del anuncio: ${url}`,
        `- Producto: ${producto}`,
      ];
      if (precio_eur) detalles.push(`- Precio indicado: ${precio_eur} €`);
      if (precio_nuevo_eur) {
        detalles.push(`- Precio nuevo/reacondicionado de referencia: ${precio_nuevo_eur} €`);
      }

      const texto = [
        "Evalúa si este anuncio de segunda mano merece la pena en España:",
        ...detalles,
        "",
        "Sigue estos pasos con las herramientas de Mercadillo:",
        "1. Llama primero a `inspeccionar_anuncio` con esa `url` (usa `incluir_imagenes: true` si quieres verificar visualmente estado, defectos o accesorios incluidos) para extraer precio real, descripción completa, si está `reservado`, valoración del vendedor, garantía y coste de envío confirmado.",
        "2. Busca comparables del mismo modelo exacto (misma generación, capacidad y variante) con `buscar_anuncios` y `profundidad: \"auto\"`. Revisa `revision_agente` y depura la muestra con `filtrar_resultados` (`aceptar_ids` / `descartar_ids`) antes de fiarte de la mediana; complementa mercados bloqueados vía `consulta_web` + `registrar_anuncios` si hace falta más muestra.",
        "3. Registra también el anuncio evaluado con `registrar_anuncios` si no estaba en el lote, y ejecuta `analizar_mercado` (con `precio_nuevo_eur` si aplica) para obtener mediana, P25, mínimo, máximo, desviación y etiqueta.",
        "4. Ejecuta `comparar_anuncios` con el envío real confirmado (o `null` si sigue pendiente) y la comisión orientativa de plataforma (`envio` vs `recogida`), sin inventar gastos de envío.",
        "5. Resume tu veredicto (chollo, buen precio, precio de mercado, caro o sospechoso), razonado con `desviacion_pct`, `percentil_precio` y el estado real de la ficha, indicando con qué muestra se compara (n, generación), el origen del envío (aduanas si es fuera de la UE o Canarias), riesgos detectados en texto/fotos (desgaste, piezas faltantes, falta de garantía frente a reacondicionado) y sugiere una contraoferta razonable si procede.",
      ].join("\n");

      return {
        messages: [
          {
            role: "user" as const,
            content: {
              type: "text" as const,
              text: texto,
            },
          },
        ],
      };
    },
  );

  server.registerPrompt(
    "buscar_por_imagen",
    {
      title: "Buscar segunda mano a partir de una foto",
      description:
        "Guía al agente multimodal para identificar el producto de una foto en consultas escalonadas, buscarlo en mercados españoles y verificar visualmente los mejores candidatos con fotos reales.",
      argsSchema: BuscarPorImagenArgsSchema,
    },
    ({ contexto, presupuesto_eur, localidad, modalidad }) => {
      const detalles: string[] = [];
      if (contexto) detalles.push(`- Pistas del usuario: ${contexto}`);
      if (presupuesto_eur) detalles.push(`- Presupuesto máximo: ${presupuesto_eur} €`);
      if (localidad) detalles.push(`- Localidad: ${localidad}`);
      if (modalidad) detalles.push(`- Modalidad preferida: ${modalidad}`);

      const bloqueContexto =
        detalles.length > 0 ? ["Contexto adicional:", ...detalles, ""] : [];

      const texto = [
        "El usuario quiere encontrar en mercados de segunda mano de España el artículo mostrado en su imagen.",
        ...bloqueContexto,
        "Sigue este protocolo visual sin dependencias ML locales:",
        "1. **Análisis visual estructurado**: observa la imagen adjunta y extrae primero este esquema interno:",
        "   `{ marca, modelo_exacto, color, material, confianza, consultas_escalonadas: [exacta, amplia, descriptiva], excluir }`",
        "   - `exacta`: marca + modelo exacto + variante/talla/generación si es visible.",
        "   - `amplia`: marca + familia/línea del producto.",
        "   - `descriptiva`: tipo de producto + rasgos clave (color, material, forma) para cuando no haya logo claro.",
        "   - `excluir`: accesorios típicos que ensucian la búsqueda (funda, caja, recambio, roto, etc.).",
        "2. **Búsqueda escalonada**: ejecuta `buscar_anuncios` con `consultas_escalonadas[0]` (`exacta`), `profundidad: \"auto\"` y, si ayudan, `criterios_relevancia` derivados de lo que ves en la foto (modelo, variantes que NO son, color/talla si importan; son opcionales). Si devuelve pocos anuncios relevantes, lanza también `amplia` (y `descriptiva` si sigue escaso) conservando cada `busqueda_id`; para `descriptiva` añade `consultas_alternativas` traducidas (FR/IT/EN) para Vinted.",
        "3. **Filtrado y mercado (según haga falta)**: si hay varios lotes o ruido, combina los `busqueda_ids` con `filtrar_resultados`, resuelve los dudosos de `revision_agente` con `aceptar_ids` / `descartar_ids` y calcula referencias de precio con `analizar_mercado`.",
        "4. **Verificación visual de finalistas**: selecciona los candidatos que puedan coincidir con la foto (tú decides cuántos, dentro del presupuesto de inspecciones) y llama a `inspeccionar_anuncio` con `incluir_imagenes: true` para:",
        "   - Comparar visualmente las fotos del anuncio con la imagen del usuario (confirmar modelo exacto, versión, color y acabados).",
        "   - Detectar defectos, desgaste, piezas faltantes o si está `reservado`.",
        "   - Confirmar el coste real de envío.",
        "5. **Comparación y entrega**: si hace falta, ejecuta `comparar_anuncios` con los candidatos visualmente confirmados (sin inventar envíos); llama una sola vez a `mostrar_anuncios` con sus `refs` para enseñar las tarjetas visuales y presenta el ranking final indicando nivel de coincidencia visual, estado detectado en las fotos, precio total y enlaces directos.",
      ].join("\n");

      return {
        messages: [
          {
            role: "user" as const,
            content: {
              type: "text" as const,
              text: texto,
            },
          },
        ],
      };
    },
  );
}
