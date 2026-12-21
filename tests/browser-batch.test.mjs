import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, afterEach, beforeEach, describe, it } from "node:test";
import { guardarLote, ListingSchema, SearchQuerySchema } from "../dist/core/index.js";
import {
  _configurarLanzadorNavegador,
  buscarEnNavegadorMercado,
  cerrarNavegadorPersistente,
  clicsCargarMasWallapop,
  conNavegadorSistema,
  esperarMasTarjetasWallapop,
  estadoNavegadorPersistente,
  leerIdleNavegadorMs,
  modoNavegadorCompatible,
  pedirMasAnunciosWallapop,
  perfilNavegadorOcupado,
  rechazarCookiesWallapop,
  resolverModoNavegador,
  resolverPerfilNavegador,
} from "../dist/browser/system-browser.js";
import {
  descargarImagenesSeguras,
  inspeccionarLote,
  MAX_BYTES_TOTAL_IMAGENES,
  PRESUPUESTO_INSPECCION,
} from "../dist/markets/index.js";

const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

/** Lanzador simulado: registra cada arranque y cierre sin abrir ningún Chrome. */
function crearLanzadorFalso(opciones = {}) {
  const registro = { lanzamientos: [], cierres: [], retenciones: [] };
  const lanzador = async ({ userDataDir, modo }) => {
    if (opciones.fallarSi?.({ userDataDir, modo })) {
      throw new Error("perfil bloqueado (simulado)");
    }
    const n = registro.lanzamientos.length + 1;
    registro.lanzamientos.push({ userDataDir, modo });
    const browser = { connected: true, id: n };
    return {
      browser,
      modo: opciones.modoReal?.(modo) ?? modo,
      cerrar: async () => {
        browser.connected = false;
        registro.cierres.push(n);
      },
      retener: (si) => registro.retenciones.push({ n, si }),
      matar: () => {},
    };
  };
  return { lanzador, registro };
}

describe("navegador persistente compartido (pool)", () => {
  let tmp;
  let falso;
  const envOriginal = {
    idle: process.env.MERCADILLO_BROWSER_IDLE_MS,
    perfil: process.env.MERCADILLO_BROWSER_PROFILE,
  };

  beforeEach(async () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mercadillo-pool-"));
    process.env.MERCADILLO_SESSION_FILE = path.join(tmp, "sesion.json");
    delete process.env.MERCADILLO_BROWSER_IDLE_MS;
    delete process.env.MERCADILLO_BROWSER_PROFILE;
    falso = crearLanzadorFalso();
    await _configurarLanzadorNavegador(falso.lanzador);
  });

  afterEach(async () => {
    await _configurarLanzadorNavegador(null);
    delete process.env.MERCADILLO_SESSION_FILE;
    if (envOriginal.idle === undefined) delete process.env.MERCADILLO_BROWSER_IDLE_MS;
    else process.env.MERCADILLO_BROWSER_IDLE_MS = envOriginal.idle;
    if (envOriginal.perfil === undefined) delete process.env.MERCADILLO_BROWSER_PROFILE;
    else process.env.MERCADILLO_BROWSER_PROFILE = envOriginal.perfil;
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it("reutiliza la misma instancia con el perfil aislado junto a la sesión", async () => {
    const a = await conNavegadorSistema(async (b) => b, "minimizado");
    const b = await conNavegadorSistema(async (b) => b, "minimizado");
    assert.equal(a, b, "la segunda llamada usa el mismo Chrome");
    const estado = estadoNavegadorPersistente();
    assert.equal(estado.activo, true);
    assert.equal(estado.modo, "minimizado");
    assert.equal(estado.perfil_persistente, true);
    assert.equal(estado.arranques, 1);
    assert.equal(estado.reutilizaciones, 1);
    assert.equal(falso.registro.lanzamientos[0].userDataDir, path.join(tmp, "browser-profile"));
    // Ocioso: suelta el proceso para que Node pueda terminar sin colgarse.
    assert.deepEqual(falso.registro.retenciones.at(-1), { n: 1, si: false });
  });

  it("llamadas simultáneas comparten un único arranque y cuentan las pestañas en uso", async () => {
    let enUsoMax = 0;
    const tarea = () =>
      conNavegadorSistema(async () => {
        enUsoMax = Math.max(enUsoMax, estadoNavegadorPersistente().en_uso);
        await dormir(30);
      }, "minimizado");
    await Promise.all([tarea(), tarea(), tarea()]);
    const estado = estadoNavegadorPersistente();
    assert.equal(falso.registro.lanzamientos.length, 1, "un solo Chrome para las tres");
    assert.equal(estado.arranques, 1);
    assert.equal(estado.reutilizaciones, 2);
    assert.equal(enUsoMax, 3);
    assert.equal(estado.en_uso, 0);
  });

  it("reutiliza un Chrome minimizado vivo cuando se pide headless (Vinted tras Wallapop)", async () => {
    await conNavegadorSistema(async () => {}, "minimizado");
    const modo = await conNavegadorSistema(async (_b, m) => m, "headless");
    assert.equal(modo, "minimizado");
    assert.equal(falso.registro.lanzamientos.length, 1);
  });

  it("relanza un Chrome headless ocioso si ahora hace falta interfaz", async () => {
    await conNavegadorSistema(async () => {}, "headless");
    const modo = await conNavegadorSistema(async (_b, m) => m, "minimizado");
    assert.equal(modo, "minimizado");
    assert.deepEqual(
      falso.registro.lanzamientos.map((l) => l.modo),
      ["headless", "minimizado"],
    );
    assert.deepEqual(falso.registro.cierres, [1], "cierra el headless antes de relanzar");
    assert.equal(estadoNavegadorPersistente().modo, "minimizado");
  });

  it("si el headless está ocupado, el modo con interfaz usa un Chrome de un solo uso efímero", async () => {
    let soltar;
    const ocupado = conNavegadorSistema(() => new Promise((r) => (soltar = r)), "headless");
    await dormir(5);
    const modo = await conNavegadorSistema(async (_b, m) => m, "minimizado");
    assert.equal(modo, "minimizado");
    assert.equal(falso.registro.lanzamientos.length, 2);
    assert.notEqual(
      falso.registro.lanzamientos[1].userDataDir,
      path.join(tmp, "browser-profile"),
      "el de un solo uso nunca toca el perfil persistente",
    );
    assert.deepEqual(falso.registro.cierres, [2], "el de un solo uso se cierra al terminar");
    soltar();
    await ocupado;
    assert.equal(estadoNavegadorPersistente().modo, "headless", "el compartido sigue vivo");
  });

  it("con MERCADILLO_BROWSER_IDLE_MS=0 cierra al terminar cada llamada", async () => {
    process.env.MERCADILLO_BROWSER_IDLE_MS = "0";
    await conNavegadorSistema(async () => {}, "headless");
    assert.equal(estadoNavegadorPersistente().activo, false);
    assert.deepEqual(falso.registro.cierres, [1]);
  });

  it("cierra solo tras el tiempo de inactividad y de forma explícita", async () => {
    process.env.MERCADILLO_BROWSER_IDLE_MS = "40";
    await conNavegadorSistema(async () => {}, "headless");
    assert.equal(estadoNavegadorPersistente().activo, true);
    await dormir(120);
    assert.equal(estadoNavegadorPersistente().activo, false, "cerrado por inactividad");

    process.env.MERCADILLO_BROWSER_IDLE_MS = "60000";
    await conNavegadorSistema(async () => {}, "headless");
    assert.equal(estadoNavegadorPersistente().activo, true);
    await cerrarNavegadorPersistente();
    assert.equal(estadoNavegadorPersistente().activo, false);
    assert.deepEqual(falso.registro.cierres, [1, 2]);
  });

  it("relanza si la conexión con Chrome murió", async () => {
    const b1 = await conNavegadorSistema(async (b) => b, "headless");
    b1.connected = false;
    const b2 = await conNavegadorSistema(async (b) => b, "headless");
    assert.notEqual(b1, b2);
    assert.equal(falso.registro.lanzamientos.length, 2);
  });

  it("cae a un perfil efímero si el persistente no arranca", async () => {
    const dirPersistente = path.join(tmp, "browser-profile");
    falso = crearLanzadorFalso({ fallarSi: ({ userDataDir }) => userDataDir === dirPersistente });
    await _configurarLanzadorNavegador(falso.lanzador);
    const modo = await conNavegadorSistema(async (_b, m) => m, "minimizado");
    assert.equal(modo, "minimizado");
    const estado = estadoNavegadorPersistente();
    assert.equal(estado.perfil_persistente, false);
    assert.notEqual(falso.registro.lanzamientos[0].userDataDir, dirPersistente);
    const efimero = falso.registro.lanzamientos[0].userDataDir;
    await cerrarNavegadorPersistente();
    assert.equal(fs.existsSync(efimero), false, "el perfil efímero se borra al cerrar");
  });

  it("no toca el perfil persistente si otro proceso vivo lo tiene abierto", async () => {
    const dir = path.join(tmp, "browser-profile");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "mercadillo.lock"), String(process.ppid));
    assert.equal(perfilNavegadorOcupado(dir), true);
    await conNavegadorSistema(async () => {}, "headless");
    assert.notEqual(falso.registro.lanzamientos[0].userDataDir, dir);
    assert.equal(estadoNavegadorPersistente().perfil_persistente, false);
    // Un cerrojo de un proceso que ya no existe no cuenta.
    fs.writeFileSync(path.join(dir, "mercadillo.lock"), "999999999");
    assert.equal(perfilNavegadorOcupado(dir), false);
  });

  it("MERCADILLO_BROWSER_PROFILE=efimero usa siempre un perfil temporal", async () => {
    process.env.MERCADILLO_BROWSER_PROFILE = "efimero";
    await conNavegadorSistema(async () => {}, "headless");
    assert.equal(estadoNavegadorPersistente().perfil_persistente, false);
  });

  it("configuración: modos compatibles, inactividad y ruta del perfil", () => {
    assert.equal(modoNavegadorCompatible("minimizado", "headless"), true);
    assert.equal(modoNavegadorCompatible("visible", "minimizado"), true);
    assert.equal(modoNavegadorCompatible("headless", "minimizado"), false);
    assert.equal(modoNavegadorCompatible("headless", "visible"), false);
    assert.equal(modoNavegadorCompatible("minimizado", "visible"), false);
    assert.equal(leerIdleNavegadorMs({}), 120_000);
    assert.equal(leerIdleNavegadorMs({ MERCADILLO_BROWSER_IDLE_MS: "0" }), 0);
    assert.equal(leerIdleNavegadorMs({ MERCADILLO_BROWSER_IDLE_MS: "abc" }), 120_000);
    assert.deepEqual(resolverPerfilNavegador({ MERCADILLO_BROWSER_PROFILE: "false" }), { tipo: "efimero" });
    assert.deepEqual(resolverPerfilNavegador({}), {
      tipo: "persistente",
      dir: path.join(tmp, "browser-profile"),
    });
  });
});

// ─── Wallapop: banner de cookies y «Cargar más» ─────────────────────────────

/** DOM mínimo de la búsqueda de Wallapop para ejecutar las funciones de `page.evaluate`. */
function crearDomWallapop({ banner = "cmp", tandas = [40, 39, 28], conBoton = true } = {}) {
  const estado = { tanda: 0, clicsRechazo: 0, clicsCargarMas: 0, scrolls: 0 };
  const total = () => tandas.slice(0, estado.tanda + 1).reduce((a, b) => a + b, 0);
  const botonRechazo = { click: () => (estado.clicsRechazo += 1), textContent: "Rechazar todo" };
  const shadowCmp = {
    querySelector: (sel) => (banner === "cmp" && sel === "a.cmpboxbtnno" ? botonRechazo : null),
    querySelectorAll: () => [],
  };
  const botonInterno = {
    textContent: "Cargar más",
    click: () => {
      estado.clicsCargarMas += 1;
      estado.tanda = Math.min(tandas.length - 1, estado.tanda + 1);
    },
  };
  const hostCargarMas = {
    getAttribute: (n) => (n === "text" ? "Cargar más" : null),
    shadowRoot: { querySelector: (sel) => (sel === "button" ? botonInterno : null) },
    textContent: "",
    scrollIntoView: () => {},
    click: () => botonInterno.click(),
  };
  const document = {
    body: { scrollHeight: 5000 },
    querySelector: (sel) =>
      sel === "#cmpwrapper" && banner === "cmp" ? { shadowRoot: shadowCmp } : null,
    querySelectorAll: (sel) => {
      if (sel === "walla-button") return conBoton && estado.clicsCargarMas === 0 ? [hostCargarMas] : [];
      if (sel.startsWith("button")) {
        return banner === "texto" ? [{ textContent: " Rechazar todo ", click: botonRechazo.click }] : [];
      }
      if (sel.includes("/item/")) {
        return Array.from({ length: total() }, (_, i) => ({
          href: `https://es.wallapop.com/item/kindle-paperwhite-${1000 + i}`,
        }));
      }
      return [];
    },
  };
  const window = {
    scrollTo: () => {
      estado.scrolls += 1;
      estado.tanda = Math.min(tandas.length - 1, estado.tanda + 1);
    },
  };
  const tarjetas = (titulo) =>
    Array.from({ length: total() }, (_, i) => ({
      href: `https://es.wallapop.com/item/kindle-paperwhite-${1000 + i}`,
      title: i < 40 ? "Kindle Paperwhite 11ª generación" : titulo,
      alt: "",
      text: "Kindle Paperwhite\n80 €",
      img: "",
      priceText: "80 €",
      envioFlag: true,
    }));
  return { document, window, estado, tarjetas };
}

/** Página falsa: ejecuta las funciones de `evaluate` contra el DOM simulado. */
function paginaWallapop(dom, tituloNuevos = "Kindle Paperwhite 10ª generación") {
  return {
    evaluate: async (fn, ...args) => {
      if (args[0] === "wallapop") return dom.tarjetas(tituloNuevos);
      const prevDoc = globalThis.document;
      const prevWin = globalThis.window;
      globalThis.document = dom.document;
      globalThis.window = dom.window;
      try {
        return fn(...args);
      } finally {
        globalThis.document = prevDoc;
        globalThis.window = prevWin;
      }
    },
  };
}

describe("Wallapop: banner de cookies y paginación real", () => {
  it("rechaza el banner de ConsentManager (shadow DOM) o por texto, y no hace nada sin banner", async () => {
    const cmp = crearDomWallapop({ banner: "cmp" });
    assert.equal(await rechazarCookiesWallapop(paginaWallapop(cmp)), true);
    assert.equal(cmp.estado.clicsRechazo, 1);

    const texto = crearDomWallapop({ banner: "texto" });
    assert.equal(await rechazarCookiesWallapop(paginaWallapop(texto)), true);
    assert.equal(texto.estado.clicsRechazo, 1);

    const sin = crearDomWallapop({ banner: "ninguno" });
    assert.equal(await rechazarCookiesWallapop(paginaWallapop(sin)), false);
  });

  it("pulsa «Cargar más» la primera vez y luego sigue el scroll infinito", async () => {
    const dom = crearDomWallapop();
    const page = paginaWallapop(dom);
    assert.equal(await pedirMasAnunciosWallapop(page), "boton");
    assert.equal(dom.estado.clicsCargarMas, 1);
    assert.equal(await pedirMasAnunciosWallapop(page), "scroll");
    assert.equal(dom.estado.scrolls, 1);
  });

  it("espera a que lleguen tarjetas nuevas y se rinde si no llegan", async () => {
    let n = 40;
    const page = { evaluate: async () => n };
    setTimeout(() => (n = 79), 50);
    assert.equal(await esperarMasTarjetasWallapop(page, 40, 1_000, 20), 79);
    const quieta = { evaluate: async () => 40 };
    assert.equal(await esperarMasTarjetasWallapop(quieta, 40, 80, 20), 40);
  });

  it("solo pagina la pasada principal de Wallapop: 3 clics en auto y 4 en maxima", () => {
    assert.equal(clicsCargarMasWallapop("wallapop", { etiqueta: "principal" }, { adaptativo: true }), 3);
    assert.equal(clicsCargarMasWallapop("wallapop", { etiqueta: "principal" }, { adaptativo: false }), 4);
    assert.equal(clicsCargarMasWallapop("wallapop", { etiqueta: "principal" }), 3);
    assert.equal(clicsCargarMasWallapop("wallapop", { etiqueta: "orden:baratos" }, { adaptativo: true }), 0);
    assert.equal(clicsCargarMasWallapop("vinted", { etiqueta: "principal" }, { adaptativo: true }), 0);
  });

  it("buscarEnNavegadorMercado trae más anuncios en una sola carga y para cuando dejan de ser relevantes", async () => {
    const control = {
      adaptativo: true,
      esRelevante: (t) => /kindle/i.test(t),
      minimoRelevantes: 5,
      proporcionMinima: 0.3,
    };
    const navegadorCon = (dom, tituloNuevos) => {
      const page = paginaWallapop(dom, tituloNuevos);
      return {
        newPage: async () =>
          Object.assign(page, {
            setViewport: async () => {},
            setExtraHTTPHeaders: async () => {},
            setRequestInterception: async () => {},
            on: () => {},
            goto: async () => ({ status: () => 200 }),
            title: async () => "Wallapop",
            content: async () => "<html><body>resultados</body></html>",
            waitForSelector: async () => {},
            url: () => "https://es.wallapop.com/search?keywords=kindle",
            close: async () => {},
          }),
      };
    };
    const query = SearchQuerySchema.parse({ producto: "kindle paperwhite", mercados: ["wallapop"] });
    const tareas = [{ query, paginas: 1, limite: 200, etiqueta: "principal" }];

    const dom = crearDomWallapop({ tandas: [40, 39, 28, 26, 20] });
    const res = await buscarEnNavegadorMercado("wallapop", query, navegadorCon(dom), "minimizado", tareas, control);
    assert.equal(res.estado, "ok");
    assert.equal(dom.estado.clicsRechazo, 1, "rechaza el banner de cookies");
    assert.equal(dom.estado.clicsCargarMas, 1, "primero el botón «Cargar más»");
    assert.equal(dom.estado.scrolls, 2, "después scroll infinito");
    assert.equal(res.anuncios.length, 40 + 39 + 28 + 26, "3 tandas extra en auto");
    assert.equal(res.peticiones, 4, "1 carga + 3 «Cargar más»");

    // Si la tanda nueva ya no es relevante, en auto no se piden más.
    const ruido = crearDomWallapop({ tandas: [40, 39, 28] });
    const res2 = await buscarEnNavegadorMercado(
      "wallapop",
      query,
      navegadorCon(ruido, "Funda para libro electrónico"),
      "minimizado",
      tareas,
      control,
    );
    assert.equal(res2.anuncios.length, 79);
    assert.equal(res2.peticiones, 2, "para tras una tanda sin anuncios relevantes");
  });
});

// ─── inspeccionarLote ────────────────────────────────────────────────────────

function anuncioFalso(url, mercado, extra = {}) {
  return ListingSchema.parse({
    mercado,
    id: url.match(/(\d+)/g).at(-1),
    url,
    titulo: `Anuncio ${mercado}`,
    precio_eur: 100,
    ...extra,
  });
}

function resultadoOk(url, mercado, extra) {
  return {
    ok: true,
    estado: "ok",
    mercado,
    url,
    modo_navegador_usado: null,
    anuncio: anuncioFalso(url, mercado, extra),
    estimacion_coste: null,
    imagenes_adjuntas: [],
    imagenes_omitidas: [],
    error: null,
    latencia_ms: 1,
  };
}

const URLS = {
  wa1: "https://es.wallapop.com/item/kindle-paperwhite-1000000001",
  wa2: "https://es.wallapop.com/item/kindle-paperwhite-1000000002",
  vi1: "https://www.vinted.es/items/2000000001-kindle",
  eb1: "https://www.ebay.es/itm/300000000001",
  ma1: "https://www.milanuncios.com/consolas/switch-oled-500001.htm",
  ma2: "https://www.milanuncios.com/consolas/switch-oled-500002.htm",
};

function mercadoDe(url) {
  if (url.includes("wallapop")) return "wallapop";
  if (url.includes("vinted")) return "vinted";
  if (url.includes("ebay")) return "ebay";
  return "milanuncios";
}

describe("inspeccionarLote (finalistas agrupados)", () => {
  let tmp;
  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mercadillo-lote-"));
    process.env.MERCADILLO_SESSION_FILE = path.join(tmp, "sesion.json");
  });
  afterEach(async () => {
    await _configurarLanzadorNavegador(null);
    delete process.env.MERCADILLO_SESSION_FILE;
    fs.rmSync(tmp, { recursive: true, force: true });
  });
  after(() => cerrarNavegadorPersistente());

  it("mercados distintos en paralelo y en serie dentro del mismo mercado, con un único modo de navegador", async () => {
    const llamadas = [];
    const inspeccionar = async (entrada) => {
      const registro = { url: entrada.url, modo: entrada.modo_navegador, inicio: Date.now(), fin: 0 };
      llamadas.push(registro);
      await dormir(120);
      registro.fin = Date.now();
      return resultadoOk(entrada.url, mercadoDe(entrada.url));
    };
    const lote = await inspeccionarLote(
      { objetivos: [URLS.wa1, URLS.vi1, URLS.wa2, URLS.eb1] },
      { inspeccionar },
    );
    assert.equal(lote.inspeccionados_ok, 4);
    const [w1, w2] = llamadas.filter((l) => l.url.includes("wallapop"));
    assert.ok(w2.inicio >= w1.fin, "Wallapop en serie");
    const vinted = llamadas.find((l) => l.url.includes("vinted"));
    const ebay = llamadas.find((l) => l.url.includes("ebay"));
    assert.ok(vinted.inicio < w1.fin && ebay.inicio < w1.fin, "Vinted y eBay en paralelo con Wallapop");
    assert.ok(lote.latencia_ms < 3 * 120, `paralelo: ${lote.latencia_ms} ms`);
    const modoEsperado = resolverModoNavegador("auto", ["wallapop", "vinted", "ebay"]);
    assert.equal(lote.modo_navegador_lote, modoEsperado);
    assert.ok(llamadas.every((l) => l.modo === modoEsperado), "Vinted comparte el modo del lote");
    assert.deepEqual(
      lote.grupos.map((g) => [g.mercado, g.objetivos]),
      [["wallapop", 2], ["vinted", 1], ["ebay", 1]],
    );
  });

  it("deduplica referencias y URLs repetidas conservando el orden", async () => {
    const lote1 = guardarLote(
      [anuncioFalso(URLS.wa1, "wallapop"), anuncioFalso(URLS.vi1, "vinted")],
      { producto: "kindle", mercados: ["wallapop", "vinted"] },
    );
    const ref0 = `${lote1.id}.0`;
    const ref1 = `${lote1.id}.1`;
    const vistos = [];
    const lote = await inspeccionarLote(
      { objetivos: [ref1, URLS.wa1, ref0, ref1, `${URLS.wa1}?utm_source=x`] },
      {
        inspeccionar: async (e) => {
          vistos.push(e.url);
          return resultadoOk(e.url, mercadoDe(e.url));
        },
      },
    );
    assert.equal(lote.total_objetivos, 2);
    assert.deepEqual(lote.resultados.map((r) => r.objetivo), [ref1, URLS.wa1]);
    assert.deepEqual(lote.duplicados_omitidos, [ref0, ref1, `${URLS.wa1}?utm_source=x`]);
    assert.deepEqual(vistos.sort(), [URLS.vi1, URLS.wa1].sort(), "cada ficha se abre una vez");
  });

  it("respeta el presupuesto de inspecciones sin hacer peticiones", async () => {
    const ahora = Date.now();
    fs.writeFileSync(
      path.join(tmp, "inspecciones.json"),
      JSON.stringify({
        milanuncios: Array.from({ length: PRESUPUESTO_INSPECCION.milanuncios }, () => ahora),
      }),
    );
    const inicio = Date.now();
    const lote = await inspeccionarLote({ objetivos: [URLS.ma1, URLS.ma2] });
    assert.ok(Date.now() - inicio < 1_000, "no abre ninguna ficha");
    assert.deepEqual(
      lote.resultados.map((r) => r.estado),
      ["presupuesto_agotado", "presupuesto_agotado"],
    );
    assert.equal(lote.presupuesto_inspeccion.milanuncios.restantes, 0);
    assert.equal(lote.ok, false);
  });

  it("reparte el tope global de 600 KB de fotos entre todos los anuncios del lote", async () => {
    const KB = 1024;
    const fetchFalso = async () =>
      new Response(new Uint8Array(150 * KB), {
        status: 200,
        headers: { "content-type": "image/jpeg", "content-length": String(150 * KB) },
      });
    const presupuestos = [];
    const objetivos = [URLS.wa1, URLS.vi1, URLS.eb1, URLS.ma1, URLS.wa2];
    const lote = await inspeccionarLote(
      { objetivos, incluir_imagenes: true, max_imagenes_por_anuncio: 3 },
      {
        inspeccionar: async (e) =>
          resultadoOk(e.url, mercadoDe(e.url), {
            imagenes: [1, 2, 3].map((i) => `https://img.example.com/${encodeURIComponent(e.url)}/${i}.jpg`),
          }),
        descargarImagenes: (urls, max, presupuesto) => {
          presupuestos.push({ max, presupuesto });
          return descargarImagenesSeguras(urls, max, fetchFalso, presupuesto);
        },
      },
    );
    assert.ok(presupuestos.every((p) => p.max === 3));
    assert.equal(presupuestos[0].presupuesto, Math.floor(MAX_BYTES_TOTAL_IMAGENES / 5));
    const total = lote.resultados.reduce(
      (acc, r) => acc + r.imagenes_adjuntas.reduce((a, i) => a + i.bytes, 0),
      0,
    );
    assert.equal(total, lote.imagenes.total_bytes_binarios);
    assert.ok(total <= MAX_BYTES_TOTAL_IMAGENES, `${total} B <= 600 KB`);
    assert.equal(lote.imagenes.adjuntas, 4, "4 fotos de 150 KB caben en 600 KB");
    assert.ok(lote.resultados.every((r) => r.imagenes_adjuntas.length >= 0));
    assert.ok(lote.imagenes.omitidas_por_cupo > 0);
    assert.ok(
      lote.resultados.some((r) => r.imagenes_omitidas.some((o) => /cupo/.test(o.motivo))),
      "explica las fotos omitidas por el cupo",
    );
  });

  it("varios mercados a la vez comparten un solo arranque del navegador", async () => {
    const falso = crearLanzadorFalso();
    await _configurarLanzadorNavegador(falso.lanzador);
    const inspeccionar = (e) =>
      conNavegadorSistema(async () => {
        await dormir(40);
        return resultadoOk(e.url, mercadoDe(e.url));
      }, resolverModoNavegador(e.modo_navegador, [mercadoDe(e.url)]));
    const lote = await inspeccionarLote(
      { objetivos: [URLS.wa1, URLS.vi1, URLS.eb1, URLS.wa2] },
      { inspeccionar },
    );
    assert.equal(lote.inspeccionados_ok, 4);
    assert.equal(falso.registro.lanzamientos.length, 1, "un solo Chrome para todo el lote");
    assert.equal(lote.navegador.arranques, 1);
    assert.equal(lote.navegador.reutilizaciones, 3);
  });
});
