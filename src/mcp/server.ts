import fs from "node:fs";
import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { registrarPrompts } from "./prompts.js";
import { registrarHerramientas } from "./tools.js";
import { registrarRecursosUi } from "./ui.js";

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

export function crearServidorMcp(): McpServer {
  const server = new McpServer({
    name: "mercadillo",
    version: leerVersion(),
  });
  registrarRecursosUi(server);
  registrarHerramientas(server);
  registrarPrompts(server);
  return server;
}

export function iniciarMcp() {
  return serveStdio(crearServidorMcp);
}
