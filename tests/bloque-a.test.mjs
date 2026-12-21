// Bloque A: fallos reales de las pruebas A/B con Haiku 5.5, Sonnet 5.5 y Gemini Helium.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

import {
  ajustarNotaEnvioConfirmado,
  analizarMercado,
  compararAnuncios,
  detectarRuido,
  extraerGarantiaDeTexto,
  fusionarConDatosPrevios,
  guardarLote,
  ListingSchema,
  SearchQuerySchema,
  seleccionarMejoresCandidatos,
} from "../dist/core/index.js";
import {
  completarFicha,
  extraerDetalleWallapopDeNextData,
  extraerEstadoVinted,
  guardarCacheBusqueda,
  inspeccionarAnuncio,
} from "../dist/markets/index.js";

const CLI_PATH = path.resolve(import.meta.dirname, "../dist/cli/index.js");

function runCli(args, { env = {}, input } = {}) {
  return spawnSync(process.execPath, [CLI_PATH, ...args], {
    encoding: "utf8",
    input,
    env: { ...process.env, ...env },
    timeout: 20_000,
  });
}

function anuncio(extra = {}) {
  return ListingSchema.parse({
    mercado: "milanuncios",
    id: "1",
    url: "https://www.milanuncios.com/consolas/switch-1.htm",
    titulo: "Nintendo Switch OLED blanca",
    precio_eur: 200,
    envio_disponible: true,
    fuente_datos: "directo",
    ...extra,
  });
}

function anuncioMilanuncios(id, titulo, precio, extra = {}) {
  return anuncio({
    id: String(id),
    url: `https://www.milanuncios.com/ebooks/kindle-paperwhite-${id}.htm`,
    titulo,
    precio_eur: precio,
    ubicacion: "Madrid",
    reservado: false,
    ...extra,
  });
}

function rutaCacheInspeccion(dir, url) {
  const hash = crypto.createHash("sha1").update(url).digest("hex");
  return path.join(dir, "cache", `inspeccion-${hash}.json`);
}

// ─── 1 y 4. CLI: --presupuesto no recorta, --mercados, --criterios @archivo, comparar refs ───

describe("CLI buscar: --presupuesto no recorta la búsqueda (solo --max)", () => {
  let tmpDir;
  let sessionFile;
  let previo;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mercadillo-bloque-a-"));
    sessionFile = path.join(tmpDir, "sesion.json");
    previo = process.env.MERCADILLO_SESSION_FILE;
    process.env.MERCADILLO_SESSION_FILE = sessionFile;
    // Caché de búsqueda sembrada: `buscar` responde sin red (como tras una búsqueda reciente).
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
          anuncioMilanuncios(600006, titulo, 140),
          anuncioMilanuncios(600007, titulo, 160),
          anuncioMilanuncios(600008, titulo, 180),
        ],
      },
    );
  });

  afterEach(() => {
    if (previo === undefined) delete process.env.MERCADILLO_SESSION_FILE;
    else process.env.MERCADILLO_SESSION_FILE = previo;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("--presupuesto marca estado_presupuesto sin truncar; --max sí recorta; --mercados es alias", () => {
    const env = { MERCADILLO_SESSION_FILE: sessionFile };
    const conPresupuesto = runCli(
      ["buscar", "Kindle Paperwhite", "--mercados", "milanuncios", "--sin-navegador", "--presupuesto", "100"],
      { env },
    );
    assert.equal(conPresupuesto.status, 0, conPresupuesto.stderr);
    const d = JSON.parse(conPresupuesto.stdout);
    assert.deepEqual(d.fuentes.map((f) => f.mercado), ["milanuncios"], "--mercados filtra como --mercado");
    assert.equal(d.anuncios_en_lote, 8, "la muestra entera, también lo que pasa del presupuesto");
    assert.equal(d.presupuesto_eur, 100);
    assert.equal(d.estadisticas.max_eur, 180);
    assert.equal(d.estadisticas.mediana_eur, 115, "mediana limpia de los 8, no truncada a 100 €");
    assert.equal(d.estadisticas.muestra_truncada, false);
    const caro = d.anuncios.find((a) => a.id === "600008");
    assert.equal(caro.estado_presupuesto, "fuera");
    assert.equal(d.anuncios.find((a) => a.id === "600001").estado_presupuesto, "por_confirmar");

    const conMax = runCli(
      ["buscar", "Kindle Paperwhite", "--mercado", "milanuncios", "--sin-navegador", "--max", "100"],
      { env },
    );
    assert.equal(conMax.status, 0, conMax.stderr);
    const m = JSON.parse(conMax.stdout);
    assert.equal(m.anuncios_en_lote, 3, "--max sí recorta la búsqueda");
    assert.ok(m.anuncios.every((a) => a.precio_eur <= 100));
  });

  it("comparar acepta refs de sesión y las enriquece con la ficha ya inspeccionada", () => {
    const env = { MERCADILLO_SESSION_FILE: sessionFile };
    const busq = runCli(["buscar", "Kindle Paperwhite", "--mercado", "milanuncios", "--sin-navegador"], {
      env,
    });
    assert.equal(busq.status, 0, busq.stderr);
    const refs = new Map(JSON.parse(busq.stdout).mejores_candidatos.map((c) => [c.precio_eur, c.ref]));
    const ref80 = refs.get(80);
    const ref90 = refs.get(90);
    assert.match(ref80, /^b1\.\d+$/);

    // Ficha del de 80 € inspeccionada: envío real confirmado (4,50 €) y estado.
    const url80 = "https://www.milanuncios.com/ebooks/kindle-paperwhite-600001.htm";
    fs.mkdirSync(path.join(tmpDir, "cache"), { recursive: true });
    fs.writeFileSync(
      rutaCacheInspeccion(tmpDir, url80),
      JSON.stringify({
        anuncio: anuncioMilanuncios(600001, "Kindle Paperwhite 11 gen 16GB", 80, {
          envio_eur: 4.5,
          estado: "Como nuevo",
          ubicacion: null,
          descripcion: "Perfecto, con 2 años de garantía",
        }),
        envio_detalle: null,
        guardado_ms: Date.now(),
      }),
    );

    const comp = runCli(["comparar", ref80, ref90, "--presupuesto", "100"], { env });
    assert.equal(comp.status, 0, comp.stderr);
    const c = JSON.parse(comp.stdout);
    assert.equal(c.anuncios.length, 2);
    const a80 = c.anuncios.find((a) => a.precio_eur === 80);
    const a90 = c.anuncios.find((a) => a.precio_eur === 90);
    assert.equal(a80.envio_eur, 4.5, "envío de la ficha inspeccionada");
    assert.equal(a80.envio_confirmado_eur, 4.5);
    assert.doesNotMatch(a80.nota_estimacion, /debe confirmarse/);
    assert.match(a80.nota_estimacion, /Envío confirmado: 4,50 €/);
    assert.equal(a90.envio_eur, null, "sin ficha: el envío sigue pendiente");
    assert.match(a90.nota_estimacion, /debe confirmarse en el anuncio/);

    const mal = runCli(["comparar", "b9.99"], { env });
    assert.notEqual(mal.status, 0);
    assert.match(mal.stderr, /b9\.99 no están en la sesión/);
  });
});

describe("CLI: --criterios @archivo.json", () => {
  let tmpDir;
  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mercadillo-criterios-"));
  });
  afterEach(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  it("lee los criterios de un archivo UTF-8 (con o sin @, con BOM) y avisa si no existe", () => {
    const env = { MERCADILLO_SESSION_FILE: path.join(tmpDir, "sesion.json") };
    const entrada = JSON.stringify({
      producto: "Kindle Paperwhite",
      anuncios: [
        { url: "https://es.wallapop.com/item/kindle-a-7100001", titulo: "Kindle Paperwhite 16GB", precio_eur: 90 },
        { url: "https://es.wallapop.com/item/kindle-b-7100002", titulo: "Kindle Paperwhite 8GB", precio_eur: 70 },
      ],
    });
    const archivo = path.join(tmpDir, "criterios.json");
    fs.writeFileSync(archivo, `\uFEFF${JSON.stringify({ obligatorias: ["16gb"] })}`, "utf8");

    const relevanciaDe = (salida, id) =>
      JSON.parse(salida).anuncios.find((a) => a.id === id).relevancia;

    const sin = runCli(["analizar", "-"], { env, input: entrada });
    assert.equal(sin.status, 0, sin.stderr);
    assert.notEqual(relevanciaDe(sin.stdout, "7100002"), "baja");

    for (const valor of [`@${archivo}`, archivo]) {
      const con = runCli(["analizar", "-", "--criterios", valor], { env, input: entrada });
      assert.equal(con.status, 0, con.stderr);
      const d = JSON.parse(con.stdout);
      assert.deepEqual(d.consultas, [{ obligatorias: ["16gb"] }], `criterios desde ${valor}`);
      assert.deepEqual(d.anuncios.map((a) => a.id), ["7100001"], "el de 8GB queda como baja (oculto)");
      assert.equal(d.estadisticas.no_relevantes_ocultos, 1);
    }

    const noExiste = runCli(["analizar", "-", "--criterios", `@${path.join(tmpDir, "nada.json")}`], {
      env,
      input: entrada,
    });
    assert.notEqual(noExiste.status, 0);
    assert.match(noExiste.stderr, /no se pudo leer el archivo/);

    const help = runCli(["--help"], { env });
    assert.match(help.stdout, /--presupuesto N .*NO recorta/);
    assert.match(help.stdout, /alias: --mercados/);
    assert.match(help.stdout, /@archivo\.json/);
  });
});

// ─── 2. Ruido multilingüe y mejores_candidatos ───────────────────────────────

describe("ruido multilingüe (prueba de Haiku B con Nintendo Switch OLED)", () => {
  const producto = "Nintendo Switch OLED";

  it("marca accesorios, lotes de juegos y servicios de reparación en EN/FR/IT/NL/ES", () => {
    for (const titulo of [
      "Controller grip Nintendo Switch",
      "Manette Hori Nintendo Switch",
      "Manettes switch sans fil",
      "Lotto giochi Nintendo Switch",
      "Qware 16 pakket",
      "Lot de jeux Switch",
      "Lote de juegos Nintendo Switch",
      "Joy-Con Nintendo Switch neón",
      "Joycon pareja azul rojo",
      "Pro Controller Nintendo Switch",
      "Pareja de joy-con originales",
      "Reparación Nintendo Switch OLED",
      "Riparazione Nintendo Switch OLED",
      "Repair service Nintendo Switch OLED",
      "Réparation console Switch OLED",
    ]) {
      assert.equal(detectarRuido(titulo, producto).es_ruido, true, titulo);
    }
  });

  it("no rompe bundles válidos ni el producto completo", () => {
    for (const titulo of [
      "Nintendo Switch OLED + funda + juegos",
      "Nintendo Switch OLED con Joy-Con blancos",
      "Nintendo Switch OLED Joy-Con blanco",
      "Nintendo Switch OLED blanca con 2 mandos",
      "Nintendo Switch OLED + lote de juegos",
      "Nintendo Switch OLED pakket met 3 spellen",
      "Switch OLED console avec 2 manettes",
      "Switch OLED come nuova + custodia",
    ]) {
      assert.equal(detectarRuido(titulo, producto).es_ruido, false, titulo);
    }
    assert.equal(detectarRuido("Sony A7 III solo cuerpo", "Sony A7 III").es_ruido, false);
    assert.equal(detectarRuido("Controller DJ Pioneer DDJ-400", "Pioneer DDJ-400").es_ruido, false);
    // Si se busca el accesorio o el lote, no es ruido.
    assert.equal(detectarRuido("Pro Controller Nintendo Switch", "pro controller switch").es_ruido, false);
    assert.equal(detectarRuido("Controller grip Nintendo Switch", "controller grip switch").es_ruido, false);
    assert.equal(detectarRuido("Lotto giochi Nintendo Switch", "juegos switch").es_ruido, false);
    assert.equal(detectarRuido("Reparación Nintendo Switch", "reparacion switch").es_ruido, false);
  });

  it("mejores_candidatos descarta posible_ruido salvo que no quede nada limpio", () => {
    const lista = [
      anuncio({ id: "1", titulo: "Controller grip Nintendo Switch", precio_eur: 8 }),
      anuncio({ id: "2", titulo: "Manette Hori Nintendo Switch OLED", precio_eur: 15 }),
      anuncio({ id: "3", titulo: "Nintendo Switch OLED blanca", precio_eur: 210 }),
      anuncio({ id: "4", titulo: "Nintendo Switch OLED + funda", precio_eur: 230 }),
      anuncio({ id: "5", titulo: "Nintendo Switch OLED neón", precio_eur: 240 }),
    ];
    const r = analizarMercado(lista, { producto });
    const mejores = seleccionarMejoresCandidatos(r, (a) => a.id, 8);
    assert.deepEqual(mejores.map((c) => c.ref), ["3", "4", "5"]);
    assert.ok(mejores.every((c) => c.posible_ruido === false));

    // Aceptado por el agente: deja de ser ruido y vuelve a entrar.
    const aceptado = analizarMercado(lista, {
      producto,
      aceptados: new Set(["milanuncios:2"]),
    });
    assert.ok(seleccionarMejoresCandidatos(aceptado, (a) => a.id, 8).some((c) => c.ref === "2"));

    // Sin ningún candidato limpio, devuelve los dudosos antes que nada.
    const soloRuido = analizarMercado(lista.slice(0, 2), { producto });
    const reserva = seleccionarMejoresCandidatos(soloRuido, (a) => a.id, 8);
    assert.ok(reserva.length > 0);
    assert.ok(reserva.every((c) => c.posible_ruido === true));
  });
});

// ─── 3. Fichas: estado de Vinted, fotos de Wallapop, garantía ────────────────

describe("fichas: estado de Vinted conservado, fotos aisladas de Wallapop y garantía", () => {
  it("completarFicha no machaca estado/ubicación con null y rellena fotos vacías", () => {
    const previo = anuncio({
      mercado: "vinted",
      id: "900001",
      url: "https://www.vinted.es/items/900001-switch",
      estado: "Muy bueno",
      ubicacion: "Valencia",
      imagenes: ["https://images1.vinted.net/t/a/f800/1.jpeg"],
    });
    const ficha = anuncio({
      mercado: "vinted",
      id: "900001",
      url: "https://www.vinted.es/items/900001-switch",
      estado: null,
      ubicacion: null,
      precio_eur: 195,
      descripcion: "Va perfecta",
    });
    const r = completarFicha(ficha, previo);
    assert.equal(r.estado, "Muy bueno");
    assert.equal(r.ubicacion, "Valencia");
    assert.equal(r.precio_eur, 195, "la ficha manda en lo que sí trae");
    assert.deepEqual(r.imagenes, previo.imagenes);
    assert.equal(r.imagen_url, previo.imagenes[0]);

    const conEstado = fusionarConDatosPrevios({ ...ficha, estado: "Bueno" }, previo);
    assert.equal(conEstado.estado, "Bueno", "un dato de la ficha no se sustituye");
    assert.equal(fusionarConDatosPrevios(ficha, null), ficha);
  });

  it("extraerEstadoVinted lee el atributo, el texto o el JSON-LD", () => {
    assert.equal(extraerEstadoVinted({ atributos: "Estado Muy bueno" }), "Muy bueno");
    assert.equal(extraerEstadoVinted({ atributos: "Nuevo sin etiquetas" }), "Nuevo sin etiquetas");
    assert.equal(
      extraerEstadoVinted({ texto: "Marca\nNintendo\nEstado\nSatisfactorio\nColor\nBlanco" }),
      "Satisfactorio",
    );
    assert.equal(extraerEstadoVinted({ itemCondition: "https://schema.org/NewCondition" }), "Nuevo");
    assert.equal(extraerEstadoVinted({ itemCondition: "https://schema.org/UsedCondition" }), null);
    assert.equal(extraerEstadoVinted({ texto: "Sin datos" }), null);
  });

  it("inspeccionar conserva el estado de la búsqueda si la ficha (Vinted) llega sin él", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mercadillo-vinted-estado-"));
    const previo = process.env.MERCADILLO_SESSION_FILE;
    process.env.MERCADILLO_SESSION_FILE = path.join(tmpDir, "sesion.json");
    try {
      const url = "https://www.vinted.es/items/900002-nintendo-switch-oled";
      const base = {
        mercado: "vinted",
        id: "900002",
        url,
        titulo: "Nintendo Switch OLED",
        precio_eur: 190,
        envio_disponible: true,
        fuente_datos: "navegador",
      };
      guardarLote([ListingSchema.parse({ ...base, estado: "Muy bueno", ubicacion: "Sevilla" })], {
        producto: "Nintendo Switch OLED",
      });
      fs.mkdirSync(path.join(tmpDir, "cache"), { recursive: true });
      fs.writeFileSync(
        rutaCacheInspeccion(tmpDir, url),
        JSON.stringify({
          anuncio: ListingSchema.parse({
            ...base,
            estado: null,
            descripcion: "Comprada en 2025, le queda 1 año de garantía. Sin rayas.",
          }),
          envio_detalle: null,
          guardado_ms: Date.now(),
        }),
      );
      const r = await inspeccionarAnuncio({ url, usar_navegador: false });
      assert.equal(r.ok, true, r.error ?? "");
      assert.equal(r.anuncio.estado, "Muy bueno");
      assert.equal(r.anuncio.ubicacion, "Sevilla");
      assert.equal(r.anuncio.garantia, "1 año de garantía");
    } finally {
      if (previo === undefined) delete process.env.MERCADILLO_SESSION_FILE;
      else process.env.MERCADILLO_SESSION_FILE = previo;
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("Wallapop: las fotos salen solo de item.images, nunca de «similares»", () => {
    const iden = {
      mercado: "wallapop",
      id: "switch-oled-123",
      url: "https://es.wallapop.com/item/switch-oled-123",
    };
    const propia1 = "https://cdn.wallapop.com/images/10420/aa/bb/__/c10420p1/i1.jpg?pictureSize=W640";
    const propia2 = "https://cdn.wallapop.com/images/10420/aa/bb/__/c10420p1/i2.jpg?pictureSize=W640";
    const ajena = "https://cdn.wallapop.com/images/10420/zz/yy/__/c10420p9/i9.jpg?pictureSize=W320";
    const nextData = JSON.stringify({
      props: {
        pageProps: {
          item: {
            title: { original: "Nintendo Switch OLED" },
            price: { cash: { amount: 220 } },
            images: [{ urls: { medium: propia1 } }, { urls: { medium: propia2 } }],
          },
        },
      },
    });
    const dom = { h1: "Nintendo Switch OLED", bodyText: "", imgs: [propia1, ajena], jsonLds: [] };
    const res = extraerDetalleWallapopDeNextData(nextData, iden, dom);
    assert.deepEqual(res.anuncio.imagenes, [propia1, propia2]);
    assert.equal(res.anuncio.imagen_url, propia1);

    // Sin __NEXT_DATA__: JSON-LD del producto antes que el DOM.
    const ld = JSON.stringify({ "@type": "Product", name: "Nintendo Switch OLED", image: [propia2] });
    const resLd = extraerDetalleWallapopDeNextData(null, iden, { ...dom, jsonLds: [ld] });
    assert.deepEqual(resLd.anuncio.imagenes, [propia2]);

    // Último recurso: la galería del DOM (ya filtrada en el navegador).
    const resDom = extraerDetalleWallapopDeNextData(null, iden, { ...dom, imgs: [propia1] });
    assert.deepEqual(resDom.anuncio.imagenes, [propia1]);
  });

  it("extraerGarantiaDeTexto detecta garantías explícitas y respeta las negaciones", () => {
    assert.equal(extraerGarantiaDeTexto("Tiene 1 año de garantía de Nintendo"), "1 año de garantía");
    assert.equal(extraerGarantiaDeTexto("2 años de garantía, factura incluida"), "2 años de garantía");
    assert.equal(extraerGarantiaDeTexto("Con 3 AÑOS DE GARANTIA"), "3 años de garantía");
    assert.equal(extraerGarantiaDeTexto("Garantía: 6 meses"), "6 meses de garantía");
    assert.equal(extraerGarantiaDeTexto("Le queda un año de garantía"), "1 año de garantía");
    assert.equal(extraerGarantiaDeTexto("Still under 1 year warranty"), "1 año de garantía");
    assert.equal(
      extraerGarantiaDeTexto("Garantía hasta marzo de 2027. Envío rápido"),
      "Garantía hasta marzo de 2027",
    );
    assert.equal(extraerGarantiaDeTexto("Funciona bien, no tiene golpes, 2 años de garantía"), "2 años de garantía");

    for (const negada of [
      "Se vende sin garantía",
      "No tiene garantía",
      "No tiene 1 año de garantía, la perdí",
      "Sin 2 años de garantía",
      "Garantía caducada",
      "Ya no tiene garantía hasta 2024",
      "1 año de garantía caducada hace meses",
      null,
      "",
    ]) {
      assert.equal(extraerGarantiaDeTexto(negada), null, String(negada));
    }
  });
});

// ─── 3b. comparar: nota coherente con el envío confirmado ────────────────────

describe("comparar: nota_estimacion con envío confirmado", () => {
  it("quita «debe confirmarse en el anuncio» cuando el envío ya está confirmado", () => {
    const r = compararAnuncios({
      anuncios: [
        { url: "https://es.wallapop.com/item/switch-1", titulo: "Switch", precio_eur: 200, envio_eur: 3.99 },
        { url: "https://es.wallapop.com/item/switch-2", titulo: "Switch", precio_eur: 190 },
        { url: "https://www.ebay.es/itm/123456789012", titulo: "Switch", precio_eur: 210, envio_eur: 0 },
      ],
      modalidad: "envio",
    });
    const conEnvio = r.anuncios.find((a) => a.precio_eur === 200);
    assert.equal(conEnvio.envio_confirmado_eur, 3.99);
    assert.doesNotMatch(conEnvio.nota_estimacion, /debe confirmarse/);
    assert.match(conEnvio.nota_estimacion, /^Seguro Wallapop Envíos orientativo .*Envío confirmado: 3,99 €\.$/);

    const sinEnvio = r.anuncios.find((a) => a.precio_eur === 190);
    assert.equal(sinEnvio.envio_confirmado_eur, null);
    assert.match(sinEnvio.nota_estimacion, /debe confirmarse en el anuncio/);

    const ebay = r.anuncios.find((a) => a.precio_eur === 210);
    assert.equal(ebay.nota_estimacion, "eBay no cobra comisión al comprador. Envío gratis confirmado.");
  });

  it("ajustarNotaEnvioConfirmado limpia las notas de Vinted, Milanuncios y Cash Converters", () => {
    assert.equal(
      ajustarNotaEnvioConfirmado(
        "Protección al comprador de Vinted orientativa (0,70 € + 5 %). El envío varía según tamaño, país y punto de recogida; confirma el importe en el anuncio.",
        2.89,
      ),
      "Protección al comprador de Vinted orientativa (0,70 € + 5 %). Envío confirmado: 2,89 €.",
    );
    assert.equal(
      ajustarNotaEnvioConfirmado(
        "Comisión de compra protegida de Milanuncios Express (7 % + 0,10 €, mín. 1,70 €, máx. 30 €). El envío depende del vendedor/transportista y debe confirmarse en el anuncio; en trato en persona no hay comisión.",
        5,
      ),
      "Comisión de compra protegida de Milanuncios Express (7 % + 0,10 €, mín. 1,70 €, máx. 30 €). En trato en persona no hay comisión. Envío confirmado: 5 €.",
    );
    assert.equal(
      ajustarNotaEnvioConfirmado(
        "Sin comisión al comprador; para pedidos < 50 € el envío depende de la tienda/producto y debe confirmarse en la ficha.",
        4.95,
      ),
      "Sin comisión al comprador. Envío confirmado: 4,95 €.",
    );
    assert.equal(ajustarNotaEnvioConfirmado(null, 0), "Envío gratis confirmado.");
  });
});
