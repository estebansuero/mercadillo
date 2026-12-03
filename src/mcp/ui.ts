import fs from "node:fs";
import type { McpServer } from "@modelcontextprotocol/server";

export const TARJETAS_UI_URI = "ui://mercadillo/tarjetas.html";
export const MCP_APP_MIME_TYPE = "text/html;profile=mcp-app";

/**
 * Metadatos MCP Apps (SEP-1865 + clave plana heredada para máxima compatibilidad
 * entre Antigravity, Claude y otros clientes MCP Apps).
 */
export const TARJETAS_TOOL_META: Record<string, unknown> = {
  ui: {
    resourceUri: TARJETAS_UI_URI,
  },
  "ui/resourceUri": TARJETAS_UI_URI,
};

const DOMINIOS_IMAGEN_CSP = [
  "https://*.wallapop.com",
  "https://*.vinted.net",
  "https://*.vinted.es",
  "https://*.ebayimg.com",
  "https://*.milanuncios.com",
  "https://*.cashconverters.es",
] as const;

const UI_RESOURCE_META: Record<string, unknown> = {
  ui: {
    prefersBorder: false,
    csp: {
      resourceDomains: [...DOMINIOS_IMAGEN_CSP],
    },
  },
};

function leerHtmlTarjetas(): string {
  const rutaPersonalizada = process.env.MERCADILLO_UI_HTML?.trim();
  if (rutaPersonalizada) {
    return fs.readFileSync(rutaPersonalizada, "utf8");
  }
  return fs.readFileSync(new URL("../ui/tarjetas.html", import.meta.url), "utf8");
}

export function registrarRecursosUi(server: McpServer): void {
  server.registerResource(
    "tarjetas_anuncios",
    TARJETAS_UI_URI,
    {
      title: "Tarjetas de anuncios",
      description:
        "Vista limpia de tarjetas para resultados de búsqueda, filtrado, análisis y comparación de anuncios en Mercadillo.",
      mimeType: MCP_APP_MIME_TYPE,
      _meta: UI_RESOURCE_META,
    },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: MCP_APP_MIME_TYPE,
          text: leerHtmlTarjetas(),
          _meta: UI_RESOURCE_META,
        },
      ],
    }),
  );
}
