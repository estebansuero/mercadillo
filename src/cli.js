#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { ZodError } from "zod/v4";
import { buscarAnuncios } from "./brave.js";
import { compararAnuncios, prepararBusqueda } from "./mercadillo.js";

const ayuda = `Mercadillo · Búsqueda de segunda mano en España

Uso
  mercadillo preparar "producto" [--presupuesto 120] [--localidad Madrid] [--mercado wallapop]
  mercadillo buscar "producto" [--presupuesto 120] [--localidad Madrid] [--mercado vinted] [--limite 5]
  mercadillo comparar archivo.json
  mercadillo comparar -
  mercadillo mcp

Se puede repetir --mercado. Valores válidos: wallapop, milanuncios, vinted, ebay.
buscar usa BRAVE_SEARCH_API_KEY. comparar lee los mismos datos que la herramienta MCP.
Los comandos de consulta devuelven JSON. Desde el repositorio usa node src/cli.js en lugar de mercadillo.`;

function numero(valor, nombre, patron) {
  if (valor === undefined) return undefined;
  if (!patron.test(valor)) throw new Error(`El valor de --${nombre} debe ser un número válido.`);
  return Number(valor.replace(",", "."));
}

async function ejecutar([comando, ...args]) {
  if (!comando || ["-h", "--help", "ayuda"].includes(comando) || (args.length === 1 && args[0] === "--help")) {
    console.log(ayuda);
    return;
  }
  if (comando === "mcp") {
    if (args.length) throw new Error("El comando mcp no admite argumentos.");
    const { iniciarMcp } = await import("./mcp.js");
    await iniciarMcp();
    return;
  }
  if (comando === "comparar") {
    if (args.length !== 1) throw new Error("Indica un archivo JSON o usa - para leer de la entrada estándar.");
    const origen = args[0] === "-" ? 0 : args[0];
    const json = readFileSync(origen, "utf8").replace(/^\uFEFF/, "");
    console.log(JSON.stringify(compararAnuncios(JSON.parse(json)), null, 2));
    return;
  }
  if (comando !== "preparar" && comando !== "buscar") {
    throw new Error(`Comando desconocido ${comando}. Consulta --help.`);
  }

  const { values, positionals } = parseArgs({
    args,
    options: {
      presupuesto: { type: "string" },
      localidad: { type: "string" },
      mercado: { type: "string", multiple: true },
      ...(comando === "buscar" && { limite: { type: "string" } }),
    },
    allowPositionals: true,
  });
  if (positionals.length !== 1) throw new Error('Indica un producto entre comillas, por ejemplo "Kindle Paperwhite".');

  const entrada = {
    producto: positionals[0],
    mercados: values.mercado,
    localidad: values.localidad,
    presupuesto_eur: numero(values.presupuesto, "presupuesto", /^\d+(?:[.,]\d{1,2})?$/),
  };

  if (comando === "preparar") {
    console.log(JSON.stringify(prepararBusqueda(entrada), null, 2));
    return;
  }
  const limite = numero(values.limite, "limite", /^\d+$/);
  const resultado = await buscarAnuncios({ ...entrada, limite_por_mercado: limite });
  console.log(JSON.stringify(resultado, null, 2));
  if (resultado.fuentes.every((fuente) => fuente.estado === "error")) process.exitCode = 1;
}

try {
  await ejecutar(process.argv.slice(2));
} catch (error) {
  const mensaje = error instanceof ZodError
    ? error.issues.map(({ path, message }) => `${path.join(".")} — ${message}`).join("\n")
    : error.message;
  console.error(mensaje);
  process.exitCode = 1;
}
