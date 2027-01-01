// Bloque B: lectura pasiva del JSON que el navegador ya recibe en Wallapop y Vinted.
// Las fixtures salen de respuestas reales observadas en vivo (dic. 2026), sanitizadas:
// sin ids de usuario, coordenadas redondeadas y descripciones recortadas. Variantes
// sintéticas (marcadas en cada test): el reservado de Wallapop (en vivo no apareció
// ninguno) y el badge «Reservado» de Vinted.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";

import { analizarMercado, construirIndiceLote, SearchQuerySchema } from "../dist/core/index.js";
import {
  buscarEnNavegadorMercado,
  clasificarRespuestaBusqueda,
  extraerItemsVintedDeHtml,
  fusionarAnunciosJsonDom,
  iniciarCapturaJsonPasiva,
  mapearEstadoWallapop,
  parsearRespuestaJsonVinted,
  parsearRespuestaJsonWallapop,
} from "../dist/browser/system-browser.js";

const FIXTURES = path.resolve(import.meta.dirname, "fixtures");
const leerJson = (f) => JSON.parse(fs.readFileSync(path.join(FIXTURES, f), "utf8"));
const WALLAPOP = leerJson("wallapop-search-section.json");
const VINTED_HTML = fs.readFileSync(path.join(FIXTURES, "vinted-catalog-ssr.html"), "utf8");

function porSlug(lista, slug) {
  return lista.find((a) => a.url.endsWith(`/item/${slug}`));
}

// ─── Wallapop ────────────────────────────────────────────────────────────────

describe("parsearRespuestaJsonWallapop (api/v3/search/section)", () => {
  const lista = parsearRespuestaJsonWallapop(WALLAPOP);

  it("extrae id, URL canónica, título, precio e imágenes del JSON real", () => {
    assert.equal(lista.length, 4);
    const a = porSlug(lista, "nintendo-switch-oled-blanca-1335972685");
    assert.ok(a);
    assert.equal(a.mercado, "wallapop");
    assert.equal(a.id, "1335972685", "mismo id que el parser DOM (identificarAnuncio)");
    assert.equal(a.url, "https://es.wallapop.com/item/nintendo-switch-oled-blanca-1335972685");
    assert.equal(a.titulo, "!IMPOLUTA! Nintendo Switch OLED Blanca");
    assert.equal(a.precio_eur, 194.99);
    assert.equal(a.imagenes.length, 2);
    assert.match(a.imagen_url, /^https:\/\/cdn\.wallapop\.com\/.+pictureSize=W640$/);
    assert.equal(a.fuente_datos, "navegador");
  });

  it("ubicación «Ciudad (CP)», fecha ISO, envío y reservado desde la búsqueda", () => {
    const a = porSlug(lista, "nintendo-switch-oled-blanca-1335972685");
    assert.equal(a.ubicacion, "San Esteban (20400)");
    assert.equal(a.fecha_publicacion, new Date(1797620202272).toISOString());
    assert.equal(a.envio_disponible, true);
    assert.equal(a.reservado, false);

    const mano = porSlug(lista, "nintendo-switch-oled-juegos-funda-transporte-1336290258");
    assert.equal(mano.envio_disponible, false, "user_allows_shipping=false → solo en mano");
    assert.equal(mano.ubicacion, "Barakaldo (48900)");

    // Variante sintética: reserved.flag=true.
    const res = porSlug(lista, "nintendo-switch-oled-1336760077");
    assert.equal(res.reservado, true);
  });

  it("descripción completa y garantía extraída de ella", () => {
    const a = porSlug(lista, "nintendo-switch-oled-blanca-1335972685");
    assert.match(a.descripcion, /Accesorios Gratis/);
    assert.equal(a.garantia, null);
    const g = porSlug(lista, "consola-nintendo-switch-oled-1322630741");
    assert.equal(g.garantia, "1 año de garantía");
  });

  it("estado: Wallapop no lo publica en la búsqueda → null (nunca se inventa)", () => {
    assert.ok(lista.every((a) => a.estado === null));
  });

  it("mapea el estado de Wallapop a su español natural si llega", () => {
    assert.equal(mapearEstadoWallapop("as_good_as_new"), "Como nuevo");
    assert.equal(mapearEstadoWallapop("good"), "En buen estado");
    assert.equal(mapearEstadoWallapop("fair"), "En condiciones aceptables");
    assert.equal(mapearEstadoWallapop("has_given_it_all"), "Lo ha dado todo");
    assert.equal(mapearEstadoWallapop("un_opened"), "Sin abrir");
    assert.equal(mapearEstadoWallapop({ id: "new", title: "Nuevo" }), "Nuevo");
    assert.equal(mapearEstadoWallapop("En buen estado"), "En buen estado");
    assert.equal(mapearEstadoWallapop("raro"), null);
    assert.equal(mapearEstadoWallapop(undefined), null);

    const item = structuredClone(WALLAPOP.data.section.items[0]);
    const conEstado = parsearRespuestaJsonWallapop([{ ...item, condition: "as_good_as_new" }]);
    assert.equal(conEstado[0].estado, "Como nuevo");
    const reacond = parsearRespuestaJsonWallapop([{ ...item, is_refurbished: { flag: true } }]);
    assert.equal(reacond[0].estado, "Reacondicionado");
    const garWallapop = parsearRespuestaJsonWallapop([
      { ...item, description: "Funciona perfecta", has_warranty: { flag: true } },
    ]);
    assert.equal(garWallapop[0].garantia, "Con garantía (según Wallapop)");
  });

  it("tolera campos ausentes y entradas basura sin lanzar", () => {
    const minimo = parsearRespuestaJsonWallapop({
      data: { section: { items: [{ web_slug: "switch-oled-123", title: "Switch OLED" }, null, 7, {}] } },
    });
    assert.equal(minimo.length, 1);
    const m = minimo[0];
    assert.equal(m.id, "123");
    assert.equal(m.precio_eur, null);
    assert.equal(m.ubicacion, null);
    assert.equal(m.fecha_publicacion, null);
    assert.equal(m.envio_disponible, null);
    assert.equal(m.reservado, null);
    assert.equal(m.descripcion, null);
    assert.deepEqual(m.imagenes, []);
    assert.deepEqual(parsearRespuestaJsonWallapop(null), []);
    assert.deepEqual(parsearRespuestaJsonWallapop({ data: {} }), []);
    assert.deepEqual(parsearRespuestaJsonWallapop("no json"), []);
    // Precio en otra moneda: no se convierte a ciegas.
    const usd = parsearRespuestaJsonWallapop([
      { web_slug: "x-9", title: "X", price: { amount: 10, currency: "USD" } },
    ]);
    assert.equal(usd[0].precio_eur, null);
  });
});

// ─── Vinted ──────────────────────────────────────────────────────────────────

describe("parsearRespuestaJsonVinted (catálogo SSR)", () => {
  it("encuentra los anuncios en el RSC del HTML aunque estén partidos en varios trozos", () => {
    const items = extraerItemsVintedDeHtml(VINTED_HTML);
    assert.equal(items.length, 4);
    assert.deepEqual(extraerItemsVintedDeHtml("<html>sin datos</html>"), []);
    assert.deepEqual(extraerItemsVintedDeHtml(""), []);
  });

  const lista = parsearRespuestaJsonVinted(VINTED_HTML);

  it("precio, comisión de protección real, estado, vendedor e imágenes", () => {
    assert.equal(lista.length, 4);
    const a = lista.find((x) => x.id === "11285854268");
    assert.ok(a);
    assert.equal(a.url, "https://www.vinted.es/items/11285854268-nintendo-switch-oled");
    assert.equal(a.titulo, "Nintendo switch oled");
    assert.equal(a.precio_eur, 190);
    assert.equal(a.comisiones_eur, 10.2, "serviceFee: 200,20 € − 190 €");
    assert.equal(a.estado, "Muy bueno");
    assert.equal(a.vendedor, "Particular");
    assert.equal(a.reservado, false);
    assert.equal(a.envio_disponible, true);
    assert.equal(a.descripcion, "Marca: Nintendo · Estado: Muy bueno");
    assert.match(a.imagen_url, /^https:\/\/images1\.vinted\.net\/.+\/310x430\//);
    assert.equal(a.imagenes.length, 1, "miniatura y foto 310×430 son la misma: sin duplicar");
  });

  it("estados distintos, vendedor profesional y reservado por badge", () => {
    const satisf = lista.find((x) => /rayer/i.test(x.titulo));
    assert.equal(satisf.estado, "Satisfactorio");
    assert.equal(satisf.comisiones_eur, 5.7);
    const pro = lista.find((x) => /PowerA/.test(x.titulo));
    assert.equal(pro.vendedor, "Profesional");
    assert.equal(pro.estado, "Nuevo con etiquetas");
    // Variante sintética: badge «Reservado».
    assert.equal(lista.filter((x) => x.reservado === true).length, 1);
  });

  it("acepta también el formato de /api/v2/catalog/items y tolera huecos", () => {
    const api = parsearRespuestaJsonVinted({
      items: [
        {
          id: 1,
          title: "Switch OLED",
          url: "https://www.vinted.es/items/1-switch-oled",
          price: { amount: "150.0", currency_code: "EUR" },
          total_item_price: { amount: "158.20", currency_code: "EUR" },
          status: "Bueno",
          user: { login: "ana", business: false },
          is_reserved: true,
          photo: { url: "https://images1.vinted.net/t/a/f800/1.webp" },
        },
        { id: 2, title: "Sin URL" },
        { productItem: { title: "Sin url", url: "$undefined" } },
      ],
    });
    assert.equal(api.length, 1);
    assert.equal(api[0].comisiones_eur, 8.2);
    assert.equal(api[0].estado, "Bueno");
    assert.equal(api[0].vendedor, "ana");
    assert.equal(api[0].reservado, true);
    assert.deepEqual(parsearRespuestaJsonVinted(null), []);
    assert.deepEqual(parsearRespuestaJsonVinted({}), []);
  });
});

// ─── Clasificación, fusión y captura ─────────────────────────────────────────

describe("captura pasiva: qué respuestas se leen y cómo se combinan con el DOM", () => {
  it("solo las respuestas de búsqueda que la web ya pide", () => {
    const busqueda =
      "https://api.wallapop.com/api/v3/search/section?keywords=switch&search_id=x&order_by=most_relevance";
    assert.equal(clasificarRespuestaBusqueda("wallapop", busqueda, "fetch"), "json");
    assert.equal(clasificarRespuestaBusqueda("wallapop", "https://api.wallapop.com/api/v3/search?keywords=a", "xhr"), "json");
    for (const otra of [
      "https://api.wallapop.com/api/v3/search/components?keywords=a",
      "https://api.wallapop.com/api/v3/search/filters/regular-filters?keywords=a",
      "https://api.wallapop.com/api/v3/searchalerts/savedsearch/exists?keywords=a",
      "https://es.wallapop.com/api/auth/session",
    ]) {
      assert.equal(clasificarRespuestaBusqueda("wallapop", otra, "fetch"), null, otra);
    }
    assert.equal(
      clasificarRespuestaBusqueda("vinted", "https://www.vinted.es/catalog?search_text=a", "document"),
      "documento",
    );
    assert.equal(
      clasificarRespuestaBusqueda("vinted", "https://www.vinted.es/catalog?search_text=a", "script"),
      null,
    );
    assert.equal(
      clasificarRespuestaBusqueda("vinted", "https://www.vinted.es/api/v2/catalog/items?page=2", "xhr"),
      "json",
    );
    assert.equal(clasificarRespuestaBusqueda("ebay", busqueda, "fetch"), null);
  });

  it("fusión: el JSON manda, el DOM rellena huecos y aporta lo que solo salió en pantalla", () => {
    const json = parsearRespuestaJsonWallapop(WALLAPOP);
    const dom = [
      { ...json[0], ubicacion: null, descripcion: "texto tarjeta", precio_eur: 1, envio_disponible: null },
      { ...json[1], id: "999", url: "https://es.wallapop.com/item/solo-dom-999", titulo: "Solo DOM" },
    ];
    // Hueco en el JSON que el DOM sí trae.
    json[0] = { ...json[0], envio_disponible: null };
    const out = fusionarAnunciosJsonDom(json, dom);
    assert.equal(out.length, 5);
    assert.equal(out[0].precio_eur, 194.99, "el precio del JSON gana");
    assert.equal(out[0].ubicacion, "San Esteban (20400)");
    assert.equal(out[0].envio_disponible, null, "ni JSON ni DOM lo sabían");
    assert.ok(out.some((a) => a.id === "999"), "anuncio solo en DOM incorporado");
    assert.deepEqual(fusionarAnunciosJsonDom([], dom), dom, "sin JSON: DOM tal cual");
  });

  it("captura: acumula, deduplica, ignora errores, respeta reiniciar y limpia el listener", async () => {
    const manejadores = new Set();
    const pagina = {
      on: (ev, h) => ev === "response" && manejadores.add(h),
      off: (ev, h) => ev === "response" && manejadores.delete(h),
    };
    const respuesta = (url, cuerpo, { status = 200, falla = false, retraso = 0 } = {}) => ({
      url: () => url,
      status: () => status,
      request: () => ({ resourceType: () => "fetch" }),
      text: () =>
        new Promise((ok, ko) =>
          setTimeout(() => (falla ? ko(new Error("Target closed")) : ok(cuerpo)), retraso),
        ),
    });
    const emitir = (r) => {
      for (const h of manejadores) h(r);
    };
    const URL_BUSQ = "https://api.wallapop.com/api/v3/search/section?keywords=switch";

    assert.equal(iniciarCapturaJsonPasiva(pagina, "ebay"), null);
    const captura = iniciarCapturaJsonPasiva(pagina, "wallapop");
    assert.equal(manejadores.size, 1);

    emitir(respuesta(URL_BUSQ, JSON.stringify(WALLAPOP), { retraso: 20 }));
    emitir(respuesta(URL_BUSQ, JSON.stringify(WALLAPOP))); // duplicada (Wallapop la repite a veces)
    emitir(respuesta(URL_BUSQ, "{no es json"));
    emitir(respuesta(URL_BUSQ, "", { falla: true }));
    emitir(respuesta(URL_BUSQ, JSON.stringify(WALLAPOP), { status: 304 }));
    emitir(respuesta("https://api.wallapop.com/api/v3/navigation/categories", JSON.stringify(WALLAPOP)));
    await captura.esperar(1_000);
    assert.equal(captura.anuncios().length, 4);
    assert.equal(captura.respuestasLeidas(), 2);

    // Lo que llega de la página anterior tras reiniciar no se mezcla.
    emitir(respuesta(URL_BUSQ, JSON.stringify(WALLAPOP), { retraso: 30 }));
    captura.reiniciar();
    await captura.esperar(1_000);
    assert.equal(captura.anuncios().length, 0);

    // Espera acotada: una lectura colgada no bloquea la búsqueda.
    emitir({ ...respuesta(URL_BUSQ, ""), text: () => new Promise(() => {}) });
    const t0 = Date.now();
    await captura.esperar(80);
    assert.ok(Date.now() - t0 < 1_000);

    captura.detener();
    captura.detener();
    assert.equal(manejadores.size, 0, "listener retirado");
  });

  it("captura: la espera acotada termina aunque no quede nada más vivo en el proceso", () => {
    const modulo = new URL("../dist/browser/json-pasivo.js", import.meta.url).href;
    const codigo = `
      const { iniciarCapturaJsonPasiva } = await import(${JSON.stringify(modulo)});
      let emitir;
      const captura = iniciarCapturaJsonPasiva({ on: (_, h) => (emitir = h), off() {} }, "wallapop");
      emitir({
        url: () => "https://api.wallapop.com/api/v3/search/section?keywords=switch",
        status: () => 200,
        request: () => ({ resourceType: () => "fetch" }),
        text: () => new Promise(() => {}),
      });
      await captura.esperar(50);
      console.log("fin");
    `;
    const res = spawnSync(process.execPath, ["--input-type=module", "-e", codigo], {
      encoding: "utf8",
      timeout: 20_000,
    });
    assert.equal(res.status, 0, res.stderr);
    assert.match(res.stdout, /fin/);
  });
});

// ─── buscarEnNavegadorMercado con JSON pasivo ────────────────────────────────

/** Navegador falso: `goto` dispara las respuestas que Chrome «recibiría» al cargar. */
function navegadorFalso({ mercado, respuestasAlCargar, tarjetasDom }) {
  const manejadores = new Set();
  const retirados = { n: 0 };
  const page = {
    setViewport: async () => {},
    setExtraHTTPHeaders: async () => {},
    setRequestInterception: async () => {},
    on: (ev, h) => ev === "response" && manejadores.add(h),
    off: (ev, h) => {
      if (ev === "response" && manejadores.delete(h)) retirados.n += 1;
    },
    goto: async () => {
      for (const r of respuestasAlCargar) for (const h of manejadores) h(r);
      return { status: () => 200 };
    },
    title: async () => (mercado === "vinted" ? "Artículos | Vinted" : "Wallapop"),
    content: async () => "<html><body>resultados</body></html>",
    waitForSelector: async () => {},
    url: () =>
      mercado === "vinted"
        ? "https://www.vinted.es/catalog?search_text=nintendo+switch+oled"
        : "https://es.wallapop.com/search?keywords=nintendo+switch+oled",
    evaluate: async (_fn, arg) => (arg === mercado ? tarjetasDom : false),
    close: async () => {},
  };
  return { browser: { newPage: async () => page }, manejadores, retirados };
}

function respuestaFalsa(url, cuerpo, tipo = "fetch") {
  return {
    url: () => url,
    status: () => 200,
    request: () => ({ resourceType: () => tipo }),
    text: async () => cuerpo,
  };
}

const TARJETA_WALLAPOP_SOLO_DOM = {
  href: "https://es.wallapop.com/item/nintendo-switch-oled-solo-dom-555",
  title: "Nintendo Switch OLED solo en DOM",
  alt: "",
  text: "Nintendo Switch OLED solo en DOM\n150 €",
  img: "",
  priceText: "150 €",
  envioFlag: true,
};
const TARJETA_WALLAPOP_EN_JSON = {
  href: "https://es.wallapop.com/item/nintendo-switch-oled-blanca-1335972685",
  title: "!IMPOLUTA! Nintendo Switch OLED Blanca",
  alt: "",
  text: "!IMPOLUTA! Nintendo Switch OLED Blanca\n194,99 €",
  img: "",
  priceText: "194,99 €",
  envioFlag: true,
};

describe("buscarEnNavegadorMercado: JSON pasivo + respaldo DOM", () => {
  // Ritmo y enfriamientos en un directorio temporal: no toca ~/.mercadillo.
  let tmp;
  const sesionOriginal = process.env.MERCADILLO_SESSION_FILE;
  before(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mercadillo-json-pasivo-"));
    process.env.MERCADILLO_SESSION_FILE = path.join(tmp, "sesion.json");
  });
  after(() => {
    if (sesionOriginal === undefined) delete process.env.MERCADILLO_SESSION_FILE;
    else process.env.MERCADILLO_SESSION_FILE = sesionOriginal;
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  const query = SearchQuerySchema.parse({ producto: "Nintendo Switch OLED", mercados: ["wallapop"] });
  // Pasada sin «Cargar más» (solo la principal pagina en la misma pestaña).
  const tareas = [{ query, paginas: 1, limite: 100, etiqueta: "orden:baratos" }];

  it("Wallapop: usa el JSON recibido, añade lo que solo está en DOM y retira el listener", async () => {
    const falso = navegadorFalso({
      mercado: "wallapop",
      respuestasAlCargar: [
        respuestaFalsa(
          "https://api.wallapop.com/api/v3/search/section?keywords=nintendo+switch+oled",
          JSON.stringify(WALLAPOP),
        ),
      ],
      tarjetasDom: [TARJETA_WALLAPOP_EN_JSON, TARJETA_WALLAPOP_SOLO_DOM],
    });
    const res = await buscarEnNavegadorMercado("wallapop", query, falso.browser, "minimizado", tareas);
    assert.equal(res.estado, "ok");
    assert.equal(res.anuncios.length, 5, "4 del JSON + 1 solo en DOM");
    assert.deepEqual(res.json_pasivo, { respuestas: 1, anuncios: 4 });
    const a = res.anuncios.find((x) => x.id === "1335972685");
    assert.equal(a.ubicacion, "San Esteban (20400)");
    assert.ok(a.fecha_publicacion);
    assert.ok(res.anuncios.some((x) => x.id === "555" && x.ubicacion === null));
    assert.equal(falso.manejadores.size, 0);
    assert.equal(falso.retirados.n, 1, "page.off en finally");
  });

  it("Wallapop: sin JSON (o JSON roto) cae al DOM sin errores", async () => {
    for (const respuestas of [
      [],
      [respuestaFalsa("https://api.wallapop.com/api/v3/search/section?keywords=x", "<html>WAF</html>")],
    ]) {
      const falso = navegadorFalso({
        mercado: "wallapop",
        respuestasAlCargar: respuestas,
        tarjetasDom: [TARJETA_WALLAPOP_EN_JSON, TARJETA_WALLAPOP_SOLO_DOM],
      });
      const res = await buscarEnNavegadorMercado("wallapop", query, falso.browser, "minimizado", tareas);
      assert.equal(res.estado, "ok");
      assert.equal(res.error, null);
      assert.equal(res.anuncios.length, 2);
      assert.ok(res.anuncios.every((x) => x.fecha_publicacion === null), "datos solo del DOM");
      assert.deepEqual(res.json_pasivo, { respuestas: 0, anuncios: 0 });
    }
  });

  it("Vinted: lee el JSON SSR del documento del catálogo", async () => {
    const qv = SearchQuerySchema.parse({ producto: "Nintendo Switch OLED", mercados: ["vinted"] });
    const falso = navegadorFalso({
      mercado: "vinted",
      respuestasAlCargar: [
        respuestaFalsa("https://www.vinted.es/catalog?search_text=nintendo+switch+oled", VINTED_HTML, "document"),
      ],
      tarjetasDom: [],
    });
    const res = await buscarEnNavegadorMercado("vinted", qv, falso.browser, "headless", [
      { query: qv, paginas: 1, limite: 100, etiqueta: "principal" },
    ]);
    assert.equal(res.estado, "ok");
    assert.equal(res.anuncios.length, 4);
    assert.deepEqual(res.json_pasivo, { respuestas: 1, anuncios: 4 });
    assert.ok(res.anuncios.every((a) => a.estado && a.comisiones_eur !== null && a.vendedor));
  });
});

// ─── Integración con analizarMercado e indice_lote ──────────────────────────

describe("reservado y solo-en-mano detectados en la búsqueda", () => {
  const lista = [
    ...parsearRespuestaJsonWallapop(WALLAPOP),
    ...parsearRespuestaJsonVinted(VINTED_HTML),
  ];
  const reservadoWa = lista.find((a) => a.mercado === "wallapop" && a.reservado === true);
  const manoWa = lista.find((a) => a.envio_disponible === false);
  const reservadoVi = lista.find((a) => a.mercado === "vinted" && a.reservado === true);

  it("indice_lote marca +res y +mano y muestra estado y ubicación", () => {
    const indice = construirIndiceLote(lista, (a) => `${a.mercado}:${a.id}`, {
      producto: "Nintendo Switch OLED",
    });
    const linea = (a) => indice.lineas.find((l) => l.split(" | ")[0].split(",").includes(`${a.mercado}:${a.id}`));
    assert.match(linea(reservadoWa), /\+res/);
    assert.match(linea(reservadoVi), /\+res/);
    assert.match(linea(manoWa), /\+mano/);
    assert.match(linea(manoWa), /\| Barakaldo \(48900\) \|/);
    const vinted = lista.find((a) => a.id === "11285854268");
    assert.match(linea(vinted), /\| vi \| Muy bueno \|/);
  });

  it("analizarMercado deja fuera de la mediana los reservados y (con envío) los de solo en mano", () => {
    const r = analizarMercado(lista, { producto: "Nintendo Switch OLED", modalidad: "envio" });
    const e = r.estadisticas;
    assert.equal(e.excluidos_mediana.reservados, 2);
    assert.equal(e.excluidos_mediana.solo_recogida, 1);
    assert.ok(e.avisos.some((x) => /Fuera de la mediana/.test(x)));

    // En persona, el de solo en mano sí cuenta; los reservados nunca.
    const enMano = analizarMercado(lista, { producto: "Nintendo Switch OLED", modalidad: "recogida" });
    assert.equal(enMano.estadisticas.excluidos_mediana.solo_recogida, 0);
    assert.equal(enMano.estadisticas.excluidos_mediana.reservados, 2);
  });
});

describe("origen por código postal de Wallapop", () => {
  it("CP 35/38 → Canarias (+can) y 51/52 → Ceuta/Melilla aunque la ciudad no esté en la lista", async () => {
    const { deducirOrigen } = await import("../dist/core/index.js");
    assert.equal(deducirOrigen({ mercado: "wallapop", ubicacion: "Adeje (38670)" }).origen, "es_canarias");
    assert.equal(deducirOrigen({ mercado: "wallapop", ubicacion: "Arucas (35400)" }).origen, "es_canarias");
    assert.equal(deducirOrigen({ mercado: "wallapop", ubicacion: "Ceuta (51001)" }).origen, "es_canarias");
    assert.equal(deducirOrigen({ mercado: "wallapop", ubicacion: "Barakaldo (48900)" }).origen, "es");
    assert.equal(deducirOrigen({ mercado: "wallapop", ubicacion: "San Esteban (20400)" }).origen, "es");
  });
});

describe("exclusiones de búsqueda con descripción rica de Wallapop", () => {
  it("excluir en buscar filtra por título y no borra consolas cuya descripción incluye «funda»", async () => {
    const os = await import("node:os");
    const { SearchQuerySchema } = await import("../dist/core/index.js");
    const { buscarEnFuentes, guardarCacheBusqueda } = await import("../dist/markets/index.js");
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mercadillo-excl-"));
    const prev = process.env.MERCADILLO_SESSION_FILE;
    process.env.MERCADILLO_SESSION_FILE = path.join(tmp, "sesion.json");
    try {
      const q = SearchQuerySchema.parse({ producto: "Nintendo Switch OLED", mercados: ["wallapop"] });
      guardarCacheBusqueda("wallapop", q, {
        fuente_datos: "navegador",
        soportaLocalidad: false,
        limite: 150,
        pasadas_ejecutadas: ["principal"],
        anuncios: [
          {
            mercado: "wallapop",
            id: "111",
            url: "https://es.wallapop.com/item/nintendo-switch-oled-111",
            titulo: "Nintendo Switch OLED blanca",
            descripcion: "En perfecto estado, incluye funda de transporte y cargador original.",
            precio_eur: 185,
            fuente_datos: "navegador",
          },
          {
            mercado: "wallapop",
            id: "222",
            url: "https://es.wallapop.com/item/funda-nintendo-switch-oled-222",
            titulo: "Funda Nintendo Switch OLED rígida",
            descripcion: "Funda protectora sin estrenar",
            precio_eur: 15,
            fuente_datos: "navegador",
          },
        ],
      });
      const res = await buscarEnFuentes({
        producto: "Nintendo Switch OLED",
        mercados: ["wallapop"],
        excluir: ["funda", "cargador"],
      });
      assert.equal(res.fuentes[0].desde_cache, true);
      assert.equal(res.fuentes[0].peticiones, 0);
      assert.equal(res.anuncios.length, 1);
      assert.equal(res.anuncios[0].id, "111");
    } finally {
      if (prev === undefined) delete process.env.MERCADILLO_SESSION_FILE;
      else process.env.MERCADILLO_SESSION_FILE = prev;
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe("fecha de edición, promocionado, favoritos en búsqueda", () => {
  it("extrae los campos presentes sin añadir claves nulas ni tocar indice_lote", async () => {
    const { formatearInspeccion } = await import("../dist/cli/formatters.js");
    const wp = parsearRespuestaJsonWallapop(WALLAPOP);
    const pro = porSlug(wp, "nintendo-switch-oled-blanca-1335972685");
    assert.equal(pro.vendedor, null, "«Perfil top» no implica vendedor profesional");
    assert.equal(pro.promocionado, true);
    assert.equal(pro.fecha_modificacion, new Date(1797620753129).toISOString());
    assert.equal("vistas" in pro, false);
    assert.equal("favoritos" in pro, false);

    const part = porSlug(wp, "nintendo-switch-oled-juegos-funda-transporte-1336290258");
    assert.equal(part.vendedor, null);
    assert.equal(part.promocionado, false);

    const sinBump = parsearRespuestaJsonWallapop([
      { web_slug: "switch-oled-999", title: "Switch OLED", price: { amount: 180, currency: "EUR" } },
    ]);
    assert.equal("promocionado" in sinBump[0], false);
    assert.equal("fecha_modificacion" in sinBump[0], false);

    const vi = parsearRespuestaJsonVinted(VINTED_HTML);
    const v0 = vi.find((a) => a.id === "11285854268");
    const v6 = vi.find((a) => a.id === "11285184656");
    const vPromo = vi.find((a) => a.id === "11258659488");
    assert.equal(v0.favoritos, 0);
    assert.equal(v0.promocionado, false);
    assert.equal(v6.favoritos, 6);
    assert.equal(vPromo.favoritos, 31);
    assert.equal(vPromo.promocionado, true);

    const viApi = parsearRespuestaJsonVinted({
      items: [
        {
          id: 9,
          title: "Switch OLED",
          url: "https://www.vinted.es/items/9-switch-oled",
          price: { amount: "170.00", currency_code: "EUR" },
          favourite_count: 12,
          is_promoted: true,
        },
      ],
    });
    assert.equal(viApi[0].favoritos, 12);
    assert.equal(viApi[0].promocionado, true);

    // La fusión JSON+DOM no inyecta null en campos opcionales ausentes del DOM.
    const fusionado = fusionarAnunciosJsonDom(sinBump, [
      { ...sinBump[0], ubicacion: "Madrid" },
    ]);
    assert.equal(fusionado[0].ubicacion, "Madrid");
    assert.equal("vistas" in fusionado[0], false);
    assert.equal("favoritos" in fusionado[0], false);
    assert.equal("promocionado" in fusionado[0], false);

    // indice_lote permanece intacto sin +promo/+favN/+Xd.
    const indice = construirIndiceLote([pro, vPromo], (a) => `${a.mercado}:${a.id}`, {
      producto: "Nintendo Switch OLED",
    });
    assert.doesNotMatch(indice.lineas.join("\n"), /\+promo|\+fav\d/);

    // formatearInspeccion muestra datos crudos sin porcentajes calculados.
    const md = formatearInspeccion(
      {
        ok: true,
        estado: "ok",
        mercado: "wallapop",
        url: pro.url,
        modo_navegador_usado: null,
        anuncio: { ...pro, vistas: 475, favoritos: 12 },
        estimacion_coste: null,
        imagenes_adjuntas: [],
        imagenes_omitidas: [],
        error: null,
        latencia_ms: 10,
      },
      "markdown",
    );
    assert.match(md, /Vistas: 475 · Favoritos: 12/);
    assert.doesNotMatch(md, /%/);
    assert.match(md, /Promocionado: sí/);
    assert.match(md, /Editado:/);
  });
});
