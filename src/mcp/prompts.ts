import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { MODALIDADES } from "../core/index.js";

const CazarCholloArgsSchema = z.object({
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
    "cazar_chollo",
    {
      title: "Cazar chollo de segunda mano",
      description:
        "Guía paso a paso para encontrar el mejor precio real de un producto en España con estrategia honesta de envío en 2 pasos e inspección de finalistas.",
      argsSchema: CazarCholloArgsSchema,
    },
    ({ producto, presupuesto_eur, localidad, modalidad }) => {
      const detalles: string[] = [`- Producto: ${producto}`];
      if (presupuesto_eur) detalles.push(`- Presupuesto máximo: ${presupuesto_eur} €`);
      if (localidad) detalles.push(`- Localidad: ${localidad}`);
      if (modalidad) detalles.push(`- Modalidad preferida: ${modalidad}`);

      const texto = [
        "Quiero encontrar la mejor compra de segunda mano en España con estos criterios:",
        ...detalles,
        "",
        "Sigue este flujo agent-first con las herramientas de Mercadillo:",
        "1. Ejecuta `buscar_anuncios` (consulta HTTP directo en Milanuncios/Cash Converters y el navegador local en el resto, sin API keys). Fija `precio_min_eur` o `excluir` para eliminar fundas, cables, cajas vacías o piezas rotas desde el principio.",
        "2. Si algún mercado aparece como `bloqueado` o sin resultados, usa las consultas `consulta_web` del `plan` en tu buscador web y registra los anuncios válidos con `registrar_anuncios`.",
        "3. Refina al instante sobre los `busqueda_id` existentes con `filtrar_resultados` (0 ms, sesión persistente 24 h) usando `excluir_ruido: true`.",
        "4. Ejecuta `analizar_mercado` combinando todos los `busqueda_ids` relevantes para obtener mediana, P25, mínimo, máximo y etiquetas (`chollo`, `buen_precio`, `en_mercado`, `caro`, `sospechoso`) sobre el precio limpio del artículo (sin inventar gastos de envío).",
        "5. **Paso 2 de envío e inspección**: llama a `inspeccionar_anuncio` sobre los **3 a 5 mejores finalistas** (usa `incluir_imagenes: true` si necesitas comprobar estado estético o accesorios) para confirmar descripción completa, defectos, estado `reservado`, valoración del vendedor, garantía y **coste real de envío**.",
        "6. Pasa esos finalistas ya verificados a `comparar_anuncios` (dejando `envio_eur: null` en cualquier anuncio donde el envío siga sin confirmarse; nunca inventes medias de envío).",
        "7. Presenta un veredicto claro: mejores opciones ordenadas por coste real, avisos sobre anuncios `sospechoso` o reservados, y enlaces directos. Nunca afirmes disponibilidad sin comprobar la ficha.",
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
        "2. Busca comparables del mismo modelo exacto con `buscar_anuncios` (complementando mercados bloqueados vía `consulta_web` + `registrar_anuncios` si hace falta más muestra).",
        "3. Registra también el anuncio evaluado con `registrar_anuncios` si no estaba en el lote, y ejecuta `analizar_mercado` con `excluir_ruido: true` (y `precio_nuevo_eur` si aplica) para obtener mediana, P25, mínimo, máximo, desviación y etiqueta.",
        "4. Ejecuta `comparar_anuncios` con el envío real confirmado (o `null` si sigue pendiente) y la comisión orientativa de plataforma (`envio` vs `recogida`), sin inventar gastos de envío.",
        "5. Resume tu veredicto (`chollo`, `buen_precio`, `en_mercado`, `caro` o `sospechoso`), detalla riesgos detectados en texto/fotos (desgaste, piezas faltantes, falta de garantía frente a reacondicionado) y sugiere una contraoferta razonable si procede.",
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
        "2. **Búsqueda escalonada**: ejecuta `buscar_anuncios` con `consultas_escalonadas[0]` (`exacta`). Si devuelve pocos anuncios válidos, lanza también `amplia` (y `descriptiva` si sigue escaso) conservando cada `busqueda_id`.",
        "3. **Filtrado y mercado**: combina los `busqueda_ids` con `filtrar_resultados` (`excluir_ruido: true`) y calcula referencias de precio con `analizar_mercado`.",
        "4. **Verificación visual de finalistas**: selecciona los 3 a 5 candidatos más prometedores y llama a `inspeccionar_anuncio` con `incluir_imagenes: true` para:",
        "   - Comparar visualmente las fotos del anuncio con la imagen del usuario (confirmar modelo exacto, versión, color y acabados).",
        "   - Detectar defectos, desgaste, piezas faltantes o si está `reservado`.",
        "   - Confirmar el coste real de envío.",
        "5. **Comparación y entrega**: ejecuta `comparar_anuncios` con los candidatos visualmente confirmados (sin inventar envíos) y presenta el ranking final indicando nivel de coincidencia visual, estado detectado en las fotos, precio total y enlaces directos.",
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
