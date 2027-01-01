import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

const CLI_PATH = path.resolve(import.meta.dirname, "../dist/cli/index.js");

function runCli(args, { env = {}, input } = {}) {
  return spawnSync(process.execPath, [CLI_PATH, ...args], {
    encoding: "utf8",
    input,
    env: { ...process.env, ...env },
    timeout: 15_000,
  });
}

describe("CLI v2 agent-first commands & pipes", () => {
  let tmpDir;
  let sessionFile;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mercadillo-cli-test-"));
    sessionFile = path.join(tmpDir, "sesion.json");
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("usa JSON por defecto, soporta --format markdown y rechaza abrir, bookmarklet y --format table", () => {
    const env = { MERCADILLO_SESSION_FILE: sessionFile };

    const help = runCli(["--help"], { env });
    assert.equal(help.status, 0);
    assert.match(help.stdout, /mercadillo preparar/);
    assert.match(help.stdout, /mercadillo inspeccionar/);
    assert.match(help.stdout, /mercadillo mcp/);
    assert.doesNotMatch(help.stdout, /bookmarklet|BRAVE_SEARCH_API_KEY/i);

    // JSON por defecto (sin pasar --format)
    const prep = runCli(
      [
        "preparar",
        "Kindle Paperwhite",
        "--min",
        "40",
        "--max",
        "120",
        "--orden",
        "baratos",
        "--localidad",
        "Madrid",
        "--excluir",
        "funda,roto",
      ],
      { env },
    );
    assert.equal(prep.status, 0, prep.stderr);
    const plan = JSON.parse(prep.stdout);
    assert.equal(plan.producto, "Kindle Paperwhite");
    assert.equal(plan.fuentes.length, 5);

    // --format markdown
    const prepMd = runCli(["preparar", "Kindle Paperwhite", "--format", "markdown"], { env });
    assert.equal(prepMd.status, 0, prepMd.stderr);
    assert.match(prepMd.stdout, /^### Plan de búsqueda/m);

    // estimar en JSON por defecto (curva suave Wallapop 101 EUR = 8.07, envio null)
    const estimar = runCli(["estimar", "wallapop", "101", "--modalidad", "envio"], { env });
    assert.equal(estimar.status, 0, estimar.stderr);
    const estData = JSON.parse(estimar.stdout);
    assert.equal(estData.comisiones_estimadas_eur, 8.07);
    assert.equal(estData.envio_eur, null);
    assert.equal(estData.envio_pendiente_confirmar, true);

    // Comandos eliminados y formato table rechazados limpiamente
    const abrir = runCli(["abrir", "Kindle Paperwhite"], { env });
    assert.notEqual(abrir.status, 0);

    const bm = runCli(["bookmarklet"], { env });
    assert.notEqual(bm.status, 0);

    const badFmt = runCli(["preparar", "Kindle", "--format", "table"], { env });
    assert.notEqual(badFmt.status, 0);

    // inspeccionar URL no soportada responde con error estructurado
    const badInsp = runCli(["inspeccionar", "https://example.com/no-valido"], { env });
    assert.notEqual(badInsp.status, 0);
  });

  it("analiza y compara JSON por stdin (-), soporta --sin-navegador en buscar y gestiona sesion/descartar", () => {
    const env = { MERCADILLO_SESSION_FILE: sessionFile };
    const inputJson = JSON.stringify({
      producto: "Kindle Paperwhite",
      anuncios: [
        {
          url: "https://es.wallapop.com/item/kindle-paperwhite-11gen-1000001",
          titulo: "Kindle Paperwhite 11gen 16GB funda incluida",
          precio_eur: 85,
        },
        {
          url: "https://www.vinted.es/items/2000002-kindle-paperwhite",
          titulo: "Kindle Paperwhite 11gen",
          precio_eur: 100,
        },
        {
          url: "https://www.ebay.es/itm/300000300000",
          titulo: "Funda Kindle Paperwhite",
          precio_eur: 9,
        },
      ],
    });

    const anal = runCli(
      ["analizar", "-", "--presupuesto", "110", "--nuevo", "169", "--sin-ruido"],
      { env, input: inputJson },
    );
    assert.equal(anal.status, 0, anal.stderr);
    const analData = JSON.parse(anal.stdout);
    assert.equal(analData.estadisticas.muestra_valida, 2);
    assert.equal(analData.estadisticas.ruido_filtrado, 1);
    assert.equal(analData.anuncios.length, 2);

    const comp = runCli(
      ["comparar", "-", "--presupuesto", "110", "--nuevo", "169"],
      { env, input: inputJson },
    );
    assert.equal(comp.status, 0, comp.stderr);
    const compData = JSON.parse(comp.stdout);
    assert.equal(compData.anuncios.length, 3);
    assert.equal(compData.anuncios[0].envio_pendiente_confirmar, true);

    // buscar --sin-navegador + --modo-navegador en un mercado no directo (0 peticiones de red)
    const noNav = runCli(
      ["buscar", "Kindle Paperwhite", "--mercado", "wallapop", "--sin-navegador", "--modo-navegador", "headless"],
      { env },
    );
    assert.equal(noNav.status, 0, noNav.stderr);
    const noNavData = JSON.parse(noNav.stdout);
    assert.equal(noNavData.navegador_usado, null);
    assert.equal(noNavData.modo_navegador_usado, null);
    assert.equal(noNavData.fuentes[0].estado, "requiere_busqueda_web");

    // --modo-navegador invalido rechazado limpiamente
    const badModo = runCli(
      ["buscar", "Kindle Paperwhite", "--modo-navegador", "turbo"],
      { env },
    );
    assert.notEqual(badModo.status, 0);

    const desc = runCli(["descartar", "1000001"], { env });
    assert.equal(desc.status, 0, desc.stderr);
    assert.equal(JSON.parse(desc.stdout).anadidos, 1);

    const sesList = runCli(["sesion", "list"], { env });
    assert.equal(sesList.status, 0, sesList.stderr);
    assert.deepEqual(JSON.parse(sesList.stdout).descartados, ["1000001"]);

    const sesClear = runCli(["sesion", "clear"], { env });
    assert.equal(sesClear.status, 0, sesClear.stderr);
    assert.equal(fs.existsSync(sessionFile), false);
  });

  it("analizar conserva vistas, favoritos, edición y promocionado, y los marca en la tabla", () => {
    const env = { MERCADILLO_SESSION_FILE: sessionFile };
    const input = JSON.stringify({
      producto: "Kindle Paperwhite",
      anuncios: [
        {
          url: "https://www.vinted.es/items/2000009-kindle-paperwhite",
          titulo: "Kindle Paperwhite 11gen",
          precio_eur: 100,
          vistas: 80,
          favoritos: 20,
          promocionado: true,
          fecha_modificacion: "2026-12-20T10:00:00.000Z",
        },
      ],
    });
    const json = runCli(["analizar", "-"], { env, input });
    assert.equal(json.status, 0, json.stderr);
    const [a] = JSON.parse(json.stdout).anuncios;
    assert.equal(a.vistas, 80);
    assert.equal(a.favoritos, 20);
    assert.equal(a.promocionado, true);
    assert.equal(a.fecha_modificacion, "2026-12-20T10:00:00.000Z");

    const md = runCli(["analizar", "-", "--format", "markdown"], { env, input });
    assert.equal(md.status, 0, md.stderr);
    assert.match(md.stdout, /promo, 20 fav\./);
  });

  it("analizar acepta --incluir-subastas, --incluir-reservados y --incluir-solo-recogida (defaults intactos)", () => {
    const env = { MERCADILLO_SESSION_FILE: sessionFile };
    const titulo = "Kindle Paperwhite 11gen 16GB";
    const inputJson = JSON.stringify({
      producto: "Kindle Paperwhite",
      anuncios: [
        { url: "https://es.wallapop.com/item/kindle-a-7000001", titulo, precio_eur: 90 },
        { url: "https://es.wallapop.com/item/kindle-b-7000002", titulo, precio_eur: 100 },
        { url: "https://es.wallapop.com/item/kindle-c-7000003", titulo, precio_eur: 110 },
        { url: "https://es.wallapop.com/item/kindle-d-7000004", titulo, precio_eur: 120 },
        { url: "https://es.wallapop.com/item/kindle-e-7000005", titulo, precio_eur: 130 },
        { url: "https://es.wallapop.com/item/kindle-res-7000006", titulo, precio_eur: 40, reservado: true },
        { url: "https://www.ebay.es/itm/700000700007", titulo, precio_eur: 20, envio_eur: 0, es_subasta: true },
        { url: "https://es.wallapop.com/item/kindle-mano-7000008", titulo, precio_eur: 30, envio_disponible: false },
      ],
    });

    const base = runCli(["analizar", "-", "--presupuesto", "150"], { env, input: inputJson });
    assert.equal(base.status, 0, base.stderr);
    const b = JSON.parse(base.stdout);
    assert.equal(b.estadisticas.muestra_valida, 5);
    assert.equal(b.estadisticas.mediana_eur, 110);
    assert.deepEqual(b.estadisticas.excluidos_mediana, { reservados: 1, subastas: 1, solo_recogida: 1 });
    assert.equal(b.inclusiones_agente, undefined);
    assert.equal(b.anuncios.length, 8, "todo sigue visible");

    const todo = runCli(
      [
        "analizar",
        "-",
        "--presupuesto",
        "150",
        "--incluir-subastas",
        "--incluir-reservados",
        "--incluir-solo-recogida",
      ],
      { env, input: inputJson },
    );
    assert.equal(todo.status, 0, todo.stderr);
    const t = JSON.parse(todo.stdout);
    assert.equal(t.estadisticas.muestra_valida, 8);
    assert.equal(t.estadisticas.mediana_eur, 95);
    assert.deepEqual(t.estadisticas.excluidos_mediana, { reservados: 0, subastas: 0, solo_recogida: 0 });
    assert.deepEqual(t.inclusiones_agente.incluidos, { reservados: 1, subastas: 1, solo_recogida: 1 });
    const sub = t.anuncios.find((a) => a.mercado === "ebay");
    assert.equal(sub.es_subasta, true);
    assert.equal(sub.estado_presupuesto, "dentro");
    assert.equal(t.anuncios.find((a) => a.reservado === true).disponible_para_modalidad, true);
    assert.equal(t.anuncios.find((a) => a.envio_disponible === false).disponible_para_modalidad, true);

    const solo = runCli(["analizar", "-", "--incluir-subastas", "--format", "markdown"], {
      env,
      input: inputJson,
    });
    assert.equal(solo.status, 0, solo.stderr);
    assert.match(solo.stdout, /Incluidos por petición: subastas/);
  });

  it("inspecciona varios finalistas con inspeccionar-lote e inspeccionar <ref1> <ref2> (dedup, caché y sin navegador)", () => {
    const env = { MERCADILLO_SESSION_FILE: sessionFile };
    const urlMa = "https://www.milanuncios.com/consolas/switch-oled-500001.htm";
    const urlVi = "https://www.vinted.es/items/900002-kindle-paperwhite";
    // Ficha de Milanuncios inspeccionada hace poco (caché local de inspecciones).
    const hash = crypto.createHash("sha1").update(urlMa).digest("hex");
    fs.mkdirSync(path.join(tmpDir, "cache"), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDir, "cache", `inspeccion-${hash}.json`),
      JSON.stringify({
        anuncio: {
          mercado: "milanuncios",
          id: "500001",
          url: urlMa,
          titulo: "Switch OLED",
          precio_eur: 200,
          envio_eur: null,
          comisiones_eur: null,
          envio_disponible: null,
          estado: null,
          ubicacion: "Madrid",
          fecha_publicacion: null,
          vendedor: null,
          descripcion: "Perfecta, con caja",
          imagen_url: null,
          imagenes: [],
          reservado: false,
          vendedor_valoracion: null,
          vendedor_opiniones: null,
          garantia: null,
          fuente_datos: "directo",
        },
        envio_detalle: null,
        guardado_ms: Date.now(),
      }),
    );

    const lote = runCli(
      ["inspeccionar-lote", urlMa, urlVi, urlMa, "b99.1", "--sin-navegador"],
      { env },
    );
    assert.equal(lote.status, 0, lote.stderr);
    const data = JSON.parse(lote.stdout);
    assert.equal(data.total_objetivos, 3);
    assert.deepEqual(data.duplicados_omitidos, [urlMa]);
    assert.deepEqual(
      data.resultados.map((r) => r.objetivo),
      [urlMa, urlVi, "b99.1"],
      "conserva el orden pedido",
    );
    assert.equal(data.resultados[0].ok, true);
    assert.equal(data.resultados[0].anuncio.descripcion, "Perfecta, con caja");
    assert.equal(data.resultados[1].estado, "requiere_navegador");
    assert.equal(data.resultados[2].ok, false);
    assert.match(data.resultados[2].error, /no está en la sesión/);
    assert.equal(data.navegador.arranques, 0, "sin navegador no arranca Chrome");

    // «inspeccionar» con varios argumentos usa el mismo lote (markdown).
    const multi = runCli(
      ["inspeccionar", urlMa, urlVi, "--sin-navegador", "--format", "markdown"],
      { env },
    );
    assert.equal(multi.status, 0, multi.stderr);
    assert.match(multi.stdout, /^## Inspección de 2 finalistas \(1 ok\)/m);
    assert.match(multi.stdout, /Switch OLED/);

    // Sin objetivos: error de uso.
    const vacio = runCli(["inspeccionar-lote"], { env });
    assert.notEqual(vacio.status, 0);
    assert.match(vacio.stderr, /inspeccionar-lote <url\|ref>/);
  });
});

describe("MCP v2 stdio JSON-RPC handshake (10 tools & 3 prompts)", () => {
  let tmpDir;
  let sessionFile;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mercadillo-mcp-test-"));
    sessionFile = path.join(tmpDir, "sesion.json");
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("ejecuta initialize, tools/list (10), prompts/list (3), prompts/get y tools/call con stdout 100% JSON-RPC limpio y stderr vacio", async () => {
    const child = spawn(process.execPath, [CLI_PATH, "mcp"], {
      env: { ...process.env, MERCADILLO_SESSION_FILE: sessionFile },
      stdio: ["pipe", "pipe", "pipe"],
    });

    let stderrBuf = "";
    child.stderr.on("data", (chunk) => {
      stderrBuf += chunk.toString("utf8");
    });

    let stdoutBuf = "";
    const pending = new Map();
    const allRawLines = [];

    child.stdout.on("data", (chunk) => {
      stdoutBuf += chunk.toString("utf8");
      let nl;
      while ((nl = stdoutBuf.indexOf("\n")) !== -1) {
        const line = stdoutBuf.slice(0, nl).trim();
        stdoutBuf = stdoutBuf.slice(nl + 1);
        if (!line) continue;
        allRawLines.push(line);
        const msg = JSON.parse(line);
        if (msg.id !== undefined && pending.has(msg.id)) {
          const resolve = pending.get(msg.id);
          pending.delete(msg.id);
          resolve(msg);
        }
      }
    });

    let nextId = 1;
    function rpc(method, params) {
      const id = nextId++;
      const frame = JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n";
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`Timeout esperando respuesta MCP para ${method} (id=${id})`));
        }, 15_000);
        pending.set(id, (msg) => {
          clearTimeout(timer);
          resolve(msg);
        });
        child.stdin.write(frame);
      });
    }

    function notify(method, params) {
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method, params }) + "\n");
    }

    try {
      // 1. initialize
      const init = await rpc("initialize", {
        protocolVersion: "2025-03-26",
        capabilities: {},
        clientInfo: { name: "verifier-v2-test", version: "2.0.0" },
      });
      assert.equal(init.error, undefined);
      assert.equal(init.result.serverInfo.name, "mercadillo");
      notify("notifications/initialized", {});

      // 2. tools/list -> 9 tools (verifica param modo_navegador y UI exclusiva en mostrar_anuncios)
      const toolsList = await rpc("tools/list", {});
      assert.equal(toolsList.error, undefined);
      const toolNames = toolsList.result.tools.map((t) => t.name).sort();
      assert.deepEqual(toolNames, [
        "analizar_mercado",
        "buscar_anuncios",
        "comparar_anuncios",
        "estado_fuentes",
        "filtrar_resultados",
        "inspeccionar_anuncio",
        "inspeccionar_lote",
        "mostrar_anuncios",
        "preparar_busqueda",
        "registrar_anuncios",
      ]);
      const buscarTool = toolsList.result.tools.find((t) => t.name === "buscar_anuncios");
      const inspTool = toolsList.result.tools.find((t) => t.name === "inspeccionar_anuncio");
      assert.ok(buscarTool.inputSchema.properties.modo_navegador);
      assert.ok(buscarTool.inputSchema.properties.criterios_relevancia);
      assert.ok(
        !(buscarTool.inputSchema.required ?? []).includes("criterios_relevancia"),
        "criterios_relevancia es opcional: sin ellos se usa el filtro automático",
      );
      assert.ok(buscarTool.inputSchema.properties.presupuesto_eur);
      assert.ok(buscarTool.inputSchema.properties.max_candidatos);
      const analizarTool = toolsList.result.tools.find((t) => t.name === "analizar_mercado");
      for (const prop of ["incluir_subastas", "incluir_reservados", "incluir_solo_recogida"]) {
        assert.equal(analizarTool.inputSchema.properties[prop].type, "boolean", prop);
        assert.equal(analizarTool.inputSchema.properties[prop].default, false, prop);
      }
      assert.ok(inspTool.inputSchema.properties.modo_navegador);
      const loteTool = toolsList.result.tools.find((t) => t.name === "inspeccionar_lote");
      assert.ok(loteTool.inputSchema.required.includes("objetivos"));
      assert.equal(loteTool.inputSchema.properties.objetivos.maxItems, 10);
      assert.equal(loteTool.inputSchema.properties.max_imagenes_por_anuncio.maximum, 3);
      assert.ok(loteTool.inputSchema.properties.modo_navegador);
      assert.ok(loteTool.inputSchema.properties.timeout_ms);

      // 2b. MCP Apps UI: SOLO mostrar_anuncios expone la UI (tools internas sin _meta.ui)
      const mostrarTool = toolsList.result.tools.find((t) => t.name === "mostrar_anuncios");
      assert.equal(mostrarTool._meta?.ui?.resourceUri, "ui://mercadillo/tarjetas.html");
      assert.equal(mostrarTool._meta?.["ui/resourceUri"], "ui://mercadillo/tarjetas.html");
      for (const nombreInterno of [
        "buscar_anuncios",
        "filtrar_resultados",
        "analizar_mercado",
        "comparar_anuncios",
        "inspeccionar_anuncio",
        "inspeccionar_lote",
        "preparar_busqueda",
        "registrar_anuncios",
        "estado_fuentes",
      ]) {
        const tool = toolsList.result.tools.find((t) => t.name === nombreInterno);
        assert.equal(
          tool._meta?.ui,
          undefined,
          `${nombreInterno} no debe disparar la UI automáticamente`,
        );
      }

      const resourcesList = await rpc("resources/list", {});
      assert.equal(resourcesList.error, undefined);
      const tarjetasRes = resourcesList.result.resources.find(
        (r) => r.uri === "ui://mercadillo/tarjetas.html",
      );
      assert.ok(tarjetasRes, "debe registrar el recurso ui://mercadillo/tarjetas.html");
      assert.equal(tarjetasRes.mimeType, "text/html;profile=mcp-app");

      const tarjetasRead = await rpc("resources/read", {
        uri: "ui://mercadillo/tarjetas.html",
      });
      assert.equal(tarjetasRead.error, undefined);
      const htmlContent = tarjetasRead.result.contents[0];
      assert.equal(htmlContent.mimeType, "text/html;profile=mcp-app");
      assert.match(htmlContent.text, /<!doctype html>/i);
      assert.ok(htmlContent.text.length < 1_000_000);
      assert.ok(
        Array.isArray(htmlContent._meta?.ui?.csp?.resourceDomains) &&
          htmlContent._meta.ui.csp.resourceDomains.includes("https://*.wallapop.com"),
      );

      // 3. prompts/list -> 3 prompts + prompts/get for buscar_por_imagen
      const promptsList = await rpc("prompts/list", {});
      assert.equal(promptsList.error, undefined);
      const promptNames = promptsList.result.prompts.map((p) => p.name).sort();
      assert.deepEqual(promptNames, [
        "buscar_por_imagen",
        "buscar_y_comparar",
        "evaluar_anuncio",
      ]);

      const promptImg = await rpc("prompts/get", {
        name: "buscar_por_imagen",
        arguments: { contexto: "zapatillas running azules", presupuesto_eur: "80" },
      });
      assert.equal(promptImg.error, undefined);
      assert.ok(promptImg.result.messages[0].content.text.includes("inspeccionar_anuncio"));
      assert.ok(promptImg.result.messages[0].content.text.includes("incluir_imagenes"));

      // 4. preparar_busqueda
      const prep = await rpc("tools/call", {
        name: "preparar_busqueda",
        arguments: {
          producto: "Kindle Paperwhite",
          precio_min_eur: 40,
          precio_max_eur: 120,
          excluir: ["funda"],
        },
      });
      assert.equal(prep.error, undefined);
      assert.equal(prep.result.isError, undefined);
      assert.equal(prep.result.structuredContent.fuentes.length, 5);

      // 5. registrar_anuncios (con campos enriquecidos)
      const reg = await rpc("tools/call", {
        name: "registrar_anuncios",
        arguments: {
          producto: "Kindle Paperwhite",
          anuncios: [
            {
              url: "https://es.wallapop.com/item/kindle-paperwhite-11-900001",
              titulo: "Kindle Paperwhite 11gen 16GB verde",
              precio_eur: 85,
              imagen_url: "https://cdn.wallapop.com/images/test.jpg",
              reservado: false,
            },
            {
              url: "https://www.vinted.es/items/900002-kindle-paperwhite",
              titulo: "Kindle Paperwhite 11gen negro",
              precio_eur: 105,
              vistas: 80,
              favoritos: 20,
              promocionado: true,
              fecha_modificacion: "2026-12-20T10:00:00.000Z",
            },
            {
              url: "https://www.ebay.es/itm/900003000003",
              titulo: "Funda Kindle Paperwhite",
              precio_eur: 10,
            },
          ],
        },
      });
      assert.equal(reg.error, undefined);
      assert.equal(reg.result.isError, undefined);
      const batchId = reg.result.structuredContent.busqueda_id;
      assert.equal(batchId, "b1");

      // 6. filtrar_resultados
      const filt = await rpc("tools/call", {
        name: "filtrar_resultados",
        arguments: {
          busqueda_ids: [batchId],
          incluir: ["verde"],
          excluir_ruido: true,
        },
      });
      assert.equal(filt.error, undefined);
      assert.equal(filt.result.structuredContent.total_despues, 1);

      // 7. analizar_mercado
      const anal = await rpc("tools/call", {
        name: "analizar_mercado",
        arguments: {
          busqueda_ids: [batchId],
          presupuesto_eur: 110,
          precio_nuevo_eur: 169,
          excluir_ruido: true,
        },
      });
      assert.equal(anal.error, undefined);
      assert.equal(anal.result.structuredContent.estadisticas.mediana_eur, 95);
      const conInteres = anal.result.structuredContent.anuncios.find((a) => a.mercado === "vinted");
      assert.equal(conInteres.vistas, 80);
      assert.equal(conInteres.favoritos, 20);
      assert.equal(conInteres.promocionado, true);
      assert.equal(conInteres.fecha_modificacion, "2026-12-20T10:00:00.000Z");

      // 8. comparar_anuncios
      const comp = await rpc("tools/call", {
        name: "comparar_anuncios",
        arguments: {
          busqueda_ids: [batchId],
          presupuesto_eur: 110,
          precio_nuevo_eur: 169,
        },
      });
      assert.equal(comp.error, undefined);
      assert.equal(comp.result.structuredContent.anuncios.length, 3);

      // 8b. mostrar_anuncios: resuelve refs en orden exacto, dedup y maneja refs inválidas
      const mostrados = await rpc("tools/call", {
        name: "mostrar_anuncios",
        arguments: {
          titulo: "Kindle Paperwhite · Finalistas",
          refs: [
            `${batchId}.1`,
            `${batchId}.0`,
            `${batchId}.0`,
            "b99.999",
          ],
        },
      });
      assert.equal(mostrados.error, undefined);
      assert.equal(mostrados.result.isError, undefined);
      assert.equal(mostrados.result.structuredContent.producto, "Kindle Paperwhite · Finalistas");
      assert.equal(mostrados.result.structuredContent.total, 2);
      assert.equal(mostrados.result.structuredContent.anuncios[0].mercado, "vinted");
      assert.equal(mostrados.result.structuredContent.anuncios[1].mercado, "wallapop");
      assert.equal(
        mostrados.result.structuredContent.anuncios[1].imagen_url,
        "https://cdn.wallapop.com/images/test.jpg",
      );
      assert.deepEqual(mostrados.result.structuredContent.no_encontrados, ["b99.999"]);

      const mostrarVacio = await rpc("tools/call", {
        name: "mostrar_anuncios",
        arguments: { refs: ["b99.999"] },
      });
      assert.equal(mostrarVacio.error, undefined);
      assert.equal(mostrarVacio.result.isError, true);

      // 8c. mostrar_anuncios lleva el coste efectivo (comisión Express) y marca subastas
      const mostrarCostes = await rpc("tools/call", {
        name: "mostrar_anuncios",
        arguments: {
          anuncios: [
            {
              url: "https://www.milanuncios.com/ebooks/kindle-paperwhite-500777.htm",
              titulo: "Kindle Paperwhite",
              precio_eur: 180,
              envio_disponible: true,
            },
            {
              url: "https://www.ebay.es/itm/123456789012",
              titulo: "Kindle Paperwhite",
              precio_eur: 25,
              es_subasta: true,
            },
          ],
        },
      });
      assert.equal(mostrarCostes.error, undefined);
      const [tMa, tEb] = mostrarCostes.result.structuredContent.anuncios;
      assert.equal(tMa.coste_articulo_mas_comision_eur, 192.7);
      assert.equal(tMa.coste_estimado_eur, null);
      assert.equal(tMa.es_subasta, false);
      assert.equal(tEb.es_subasta, true);
      assert.equal(tEb.coste_articulo_mas_comision_eur, 25);

      // 9. inspeccionar_anuncio (offline checks: usar_navegador=false -> requiere_navegador graceful; URL invalida -> isError)
      const inspOffline = await rpc("tools/call", {
        name: "inspeccionar_anuncio",
        arguments: {
          url: "https://www.vinted.es/items/900002-kindle-paperwhite",
          usar_navegador: false,
        },
      });
      assert.equal(inspOffline.error, undefined);
      assert.equal(inspOffline.result.structuredContent.ok, false);
      assert.equal(inspOffline.result.structuredContent.estado, "requiere_navegador");

      const inspBadUrl = await rpc("tools/call", {
        name: "inspeccionar_anuncio",
        arguments: {
          url: "https://example.com/not-a-listing",
        },
      });
      assert.equal(inspBadUrl.error, undefined);
      assert.equal(inspBadUrl.result.isError, true);
      assert.equal(inspBadUrl.result.structuredContent.estado, "url_no_soportada");

      // 9b. inspeccionar_lote (offline: sin navegador, repetidos y URL no soportada)
      const lote = await rpc("tools/call", {
        name: "inspeccionar_lote",
        arguments: {
          objetivos: [
            "https://www.vinted.es/items/900002-kindle-paperwhite",
            "https://example.com/not-a-listing",
            "https://www.vinted.es/items/900002-kindle-paperwhite",
          ],
          usar_navegador: false,
        },
      });
      assert.equal(lote.error, undefined);
      const loteData = lote.result.structuredContent;
      assert.equal(loteData.total_objetivos, 2);
      assert.equal(loteData.duplicados_omitidos.length, 1);
      assert.equal(loteData.resultados[0].estado, "requiere_navegador");
      assert.equal(loteData.resultados[1].estado, "url_no_soportada");
      assert.equal(loteData.resultados[0].objetivo, "https://www.vinted.es/items/900002-kindle-paperwhite");
      assert.equal(lote.result.isError, undefined, "un requiere_navegador no es un error del lote");
      assert.match(lote.result.content[0].text, /Inspección de 2 finalistas/);

      const loteVacio = await rpc("tools/call", {
        name: "inspeccionar_lote",
        arguments: { objetivos: [] },
      });
      assert.ok(loteVacio.error || loteVacio.result.isError, "rechaza un lote vacío");

      // 10. estado_fuentes (comprobar_vivo=false; verifica navegador_sistema y ausencia de brave)
      const estado = await rpc("tools/call", {
        name: "estado_fuentes",
        arguments: { comprobar_vivo: false },
      });
      assert.equal(estado.error, undefined);
      assert.equal(estado.result.structuredContent.salud.mercados.length, 5);
      assert.equal("brave" in estado.result.structuredContent.salud.proveedores_opcionales, false);
      assert.equal(typeof estado.result.structuredContent.salud.navegador_sistema.disponible, "boolean");
      assert.equal("modo_navegador_usado" in estado.result.structuredContent.salud, true);

      // Verificar stdout 100% JSON-RPC 2.0 limpio y stderr vacio
      assert.ok(allRawLines.length >= 10);
      for (const line of allRawLines) {
        const parsed = JSON.parse(line);
        assert.equal(parsed.jsonrpc, "2.0");
      }
      assert.equal(stderrBuf.trim(), "", `stderr no debe tener avisos/ruido: ${stderrBuf}`);
    } finally {
      child.stdin.end();
      child.kill();
    }
  });
});

/** Arranca `mercadillo mcp` y devuelve un cliente JSON-RPC mínimo. */
async function abrirClienteMcp(env) {
  const child = spawn(process.execPath, [CLI_PATH, "mcp"], {
    env: { ...process.env, ...env },
    stdio: ["pipe", "pipe", "pipe"],
  });
  let stderrBuf = "";
  child.stderr.on("data", (c) => {
    stderrBuf += c.toString("utf8");
  });
  let stdoutBuf = "";
  const pending = new Map();
  child.stdout.on("data", (chunk) => {
    stdoutBuf += chunk.toString("utf8");
    let nl;
    while ((nl = stdoutBuf.indexOf("\n")) !== -1) {
      const line = stdoutBuf.slice(0, nl).trim();
      stdoutBuf = stdoutBuf.slice(nl + 1);
      if (!line) continue;
      const msg = JSON.parse(line);
      if (msg.id !== undefined && pending.has(msg.id)) {
        const resolve = pending.get(msg.id);
        pending.delete(msg.id);
        resolve(msg);
      }
    }
  });
  let nextId = 1;
  const rpc = (method, params) => {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`Timeout esperando respuesta MCP para ${method} (id=${id})`));
      }, 15_000);
      pending.set(id, (msg) => {
        clearTimeout(timer);
        resolve(msg);
      });
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    });
  };
  const init = await rpc("initialize", {
    protocolVersion: "2025-03-26",
    capabilities: {},
    clientInfo: { name: "verifier-flujo-rapido", version: "1.0.0" },
  });
  assert.equal(init.error, undefined);
  child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized", params: {} }) + "\n");
  const llamar = (name, args) => rpc("tools/call", { name, arguments: args });
  return {
    llamar,
    stderr: () => stderrBuf,
    cerrar: () => {
      child.stdin.end();
      child.kill();
    },
  };
}

function anuncioMilanuncios(id, titulo, precio, extra = {}) {
  return {
    mercado: "milanuncios",
    id: String(id),
    url: `https://www.milanuncios.com/ebooks/kindle-paperwhite-${id}.htm`,
    titulo,
    precio_eur: precio,
    envio_eur: null,
    comisiones_eur: null,
    envio_disponible: true,
    estado: null,
    ubicacion: "Madrid",
    fecha_publicacion: null,
    vendedor: null,
    descripcion: null,
    imagen_url: null,
    imagenes: [],
    reservado: false,
    vendedor_valoracion: null,
    vendedor_opiniones: null,
    garantia: null,
    fuente_datos: "directo",
    ...extra,
  };
}

describe("MCP: flujo flexible de 2-3 llamadas (sin criterios_relevancia, con presupuesto y overrides)", () => {
  let tmpDir;
  let sessionFile;
  let previo;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mercadillo-flujo-test-"));
    sessionFile = path.join(tmpDir, "sesion.json");
    previo = process.env.MERCADILLO_SESSION_FILE;
    // La caché de búsquedas vive junto al archivo de sesión: la sembramos para que
    // buscar_anuncios responda sin red (0 peticiones), como tras una búsqueda reciente.
    process.env.MERCADILLO_SESSION_FILE = sessionFile;
    const { SearchQuerySchema } = await import("../dist/core/index.js");
    const { guardarCacheBusqueda } = await import("../dist/markets/index.js");
    const titulo = "Kindle Paperwhite 11 gen 16GB";
    guardarCacheBusqueda(
      "milanuncios",
      SearchQuerySchema.parse({ producto: "Kindle Paperwhite", mercados: ["milanuncios"] }),
      {
        fuente_datos: "directo",
        soportaLocalidad: true,
        limite: 150,
        pasadas_ejecutadas: ["principal"],
        anuncios: [
          anuncioMilanuncios(600001, titulo, 80),
          anuncioMilanuncios(600002, titulo, 90),
          anuncioMilanuncios(600003, titulo, 100),
          anuncioMilanuncios(600004, titulo, 110),
          anuncioMilanuncios(600005, titulo, 120),
          anuncioMilanuncios(600006, titulo, 50, { reservado: true }),
          anuncioMilanuncios(600007, titulo, 60, { envio_disponible: false }),
          anuncioMilanuncios(600008, "Kindle Oasis 10 gen", 95),
        ],
      },
    );
    // Ficha del mejor candidato inspeccionada hace poco (caché de inspecciones).
    const url = "https://www.milanuncios.com/ebooks/kindle-paperwhite-600001.htm";
    const hash = crypto.createHash("sha1").update(url).digest("hex");
    fs.writeFileSync(
      path.join(tmpDir, "cache", `inspeccion-${hash}.json`),
      JSON.stringify({
        anuncio: anuncioMilanuncios(600001, titulo, 80, { descripcion: "Como nuevo, con cargador y caja" }),
        envio_detalle: null,
        guardado_ms: Date.now(),
      }),
    );
  });

  afterEach(() => {
    if (previo === undefined) delete process.env.MERCADILLO_SESSION_FILE;
    else process.env.MERCADILLO_SESSION_FILE = previo;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("buscar_anuncios sin criterios_relevancia → inspeccionar_lote, y analizar_mercado con defaults vs overrides", async () => {
    const mcp = await abrirClienteMcp({ MERCADILLO_SESSION_FILE: sessionFile });
    try {
      // Llamada 1: sin criterios_relevancia (filtro automático) y con presupuesto directo.
      const busq = await mcp.llamar("buscar_anuncios", {
        producto: "Kindle Paperwhite",
        mercados: ["milanuncios"],
        usar_navegador: false,
        presupuesto_eur: 100,
      });
      assert.equal(busq.error, undefined, JSON.stringify(busq.error));
      assert.equal(busq.result.isError, undefined, busq.result.content?.[0]?.text);
      const d = busq.result.structuredContent;
      assert.equal(d.busqueda_id, "b1");
      assert.equal(d.fuentes[0].desde_cache, true, "sin red: sale de la caché sembrada");
      assert.equal(d.anuncios_en_lote, 8);
      assert.equal(d.presupuesto_eur, 100);

      // Resumen estadístico limpio de serie.
      const e = d.estadisticas;
      assert.equal(e.muestra_valida, 5, "solo los Paperwhite comprables (el Oasis es otro modelo)");
      assert.equal(e.mediana_eur, 100);
      assert.equal(e.p25_eur, 90);
      assert.equal(e.min_eur, 80);
      assert.equal(e.max_eur, 120);
      assert.deepEqual(e.excluidos_mediana, { reservados: 1, subastas: 0, solo_recogida: 1 });
      assert.equal(e.muestra_truncada, false, "presupuesto_eur no trunca la muestra");
      assert.equal(e.aviso_muestra_truncada, null);
      assert.ok(Array.isArray(d.resumen_por_mercado));
      assert.equal(d.resumen_por_mercado[0].mercado, "milanuncios");
      assert.equal(d.resumen_por_mercado[0].min_eur, 80);
      assert.match(d.revision_agente.instrucciones, /Filtro básico automático/);

      // Presupuesto evaluado desde la primera llamada (Milanuncios Express: 80 € + 5,70 €).
      const porId = (id) => d.anuncios.find((a) => a.id === String(id));
      assert.equal(porId(600001).estado_presupuesto, "por_confirmar");
      assert.equal(porId(600001).sobrecoste_plataforma_estimado_eur, 5.7);
      assert.equal(porId(600005).estado_presupuesto, "fuera");
      assert.equal(porId(600006).estado_presupuesto, "fuera", "reservado: no comprable por defecto");

      // Mejores candidatos ya ordenados con sus refs.
      assert.ok(d.mejores_candidatos.length >= 3);
      assert.equal(d.mejores_candidatos[0].ref, "b1.0");
      assert.equal(d.mejores_candidatos[0].precio_eur, 80);
      assert.ok(d.mejores_candidatos.every((c) => /^b1\.\d+$/.test(c.ref)));
      assert.ok(d.mejores_candidatos.every((c) => c.reservado !== true && c.envio_disponible !== false));
      assert.match(busq.result.content[0].text, /Mejores candidatos/);
      assert.match(busq.result.content[0].text, /inspeccionar_lote/);

      // Llamada 2: inspeccionar_lote con las refs de mejores_candidatos.
      const refs = d.mejores_candidatos.slice(0, 1).map((c) => c.ref);
      const insp = await mcp.llamar("inspeccionar_lote", { objetivos: refs, usar_navegador: false });
      assert.equal(insp.error, undefined);
      assert.equal(insp.result.isError, undefined);
      const r0 = insp.result.structuredContent.resultados[0];
      assert.equal(r0.objetivo, "b1.0");
      assert.equal(r0.ok, true);
      assert.equal(r0.anuncio.descripcion, "Como nuevo, con cargador y caja");

      // analizar_mercado (opcional): defaults intactos vs overrides.
      const def = await mcp.llamar("analizar_mercado", { busqueda_ids: ["b1"], presupuesto_eur: 100 });
      assert.equal(def.error, undefined);
      const dd = def.result.structuredContent;
      assert.equal(dd.estadisticas.mediana_eur, 100);
      assert.deepEqual(dd.estadisticas.excluidos_mediana, { reservados: 1, subastas: 0, solo_recogida: 1 });
      assert.equal(dd.inclusiones_agente, undefined);

      const ov = await mcp.llamar("analizar_mercado", {
        busqueda_ids: ["b1"],
        presupuesto_eur: 100,
        incluir_reservados: true,
        incluir_solo_recogida: true,
        incluir_subastas: true,
      });
      assert.equal(ov.error, undefined);
      const od = ov.result.structuredContent;
      assert.equal(od.estadisticas.muestra_valida, 7);
      assert.equal(od.estadisticas.mediana_eur, 90);
      assert.deepEqual(od.estadisticas.excluidos_mediana, { reservados: 0, subastas: 0, solo_recogida: 0 });
      assert.deepEqual(od.inclusiones_agente.incluidos, { reservados: 1, subastas: 0, solo_recogida: 1 });
      const mano = od.anuncios.find((a) => a.id === "600007");
      assert.equal(mano.envio_disponible, false, "sigue marcado");
      assert.equal(mano.estado_presupuesto, "dentro", "60 € en mano, sin comisión");
      const res = od.anuncios.find((a) => a.id === "600006");
      assert.equal(res.reservado, true, "sigue marcado");
      assert.equal(res.disponible_para_modalidad, true);

      assert.equal(mcp.stderr().trim(), "", `stderr limpio: ${mcp.stderr()}`);
    } finally {
      mcp.cerrar();
    }
  });
});
