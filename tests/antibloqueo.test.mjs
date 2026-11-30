import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
  guardarLote,
  SearchQuerySchema,
} from "../dist/core/index.js";
import {
  buscarEnFuentes,
  construirTareas,
  debeSeguirPaginando,
  guardarCacheBusqueda,
  inspeccionarAnuncio,
  leerCacheBusqueda,
  MERCADOS_REGISTRY,
  PAGINAS_AUTO_MILANUNCIOS,
  PAGINAS_MAX_MILANUNCIOS,
} from "../dist/markets/index.js";
import { tieneSiguientePaginaMilanuncios } from "../dist/markets/parsers.js";
import {
  CLAVE_ENFRIAMIENTO_EBAY_FICHA,
  claveEnfriamientoInspeccion,
  enfriamientoRestante,
  POLITICA_RITMO,
  registrarBloqueo,
} from "../dist/markets/ritmo.js";
import {
  buscarEnNavegadorMercado,
  navegarConEsperaDeReto,
  tieneCaptchaInteractivo,
} from "../dist/browser/system-browser.js";

const PAGINA_GEETEST =
  '<html><head><title>Pardon Our Interruption</title><style>.geetest_btn{}</style></head><body><div id="captcha-box"></div></body></html>';
const PAGINA_SPLASH_EBAY =
  '<html><head><title>Disculpa la interrupción...</title></head><body><p>Comprobación del navegador antes de acceder a eBay.</p></body></html>';
const PAGINA_RESULTADOS_EBAY =
  '<html><head><title>Nintendo switch oled en venta | eBay</title></head><body><a href="/itm/123456789012">x</a></body></html>';

/** Página falsa de Puppeteer: el título/HTML cambian según el tiempo transcurrido. */
function paginaFalsa(fases, status = 200) {
  const t0 = Date.now();
  const fase = () => {
    const t = Date.now() - t0;
    return [...fases].reverse().find((f) => t >= f.desde) ?? fases[0];
  };
  return {
    goto: async () => ({ status: () => status }),
    title: async () => fase().titulo,
    content: async () => fase().html,
    waitForNetworkIdle: async () => {},
  };
}

describe("reto JS sin CAPTCHA (eBay) frente a CAPTCHA real (Milanuncios)", () => {
  it("distingue CAPTCHA interactivo de comprobación automática", () => {
    assert.equal(tieneCaptchaInteractivo(PAGINA_GEETEST), true);
    assert.equal(tieneCaptchaInteractivo('<div class="g-recaptcha"></div>'), true);
    assert.equal(tieneCaptchaInteractivo('<div class="cf-turnstile"></div>'), true);
    assert.equal(tieneCaptchaInteractivo(PAGINA_SPLASH_EBAY), false);
    assert.equal(tieneCaptchaInteractivo(PAGINA_RESULTADOS_EBAY), false);
  });

  it("espera a que el navegador complete solo la comprobación de eBay", async () => {
    const page = paginaFalsa([
      { desde: 0, titulo: "Disculpa la interrupción...", html: PAGINA_SPLASH_EBAY },
      { desde: 600, titulo: "Nintendo switch oled en venta | eBay", html: PAGINA_RESULTADOS_EBAY },
    ]);
    const r = await navegarConEsperaDeReto(page, "https://www.ebay.es/sch/i.html?_nkw=x", 1000, 3000);
    assert.equal(r.bloqueo.bloqueado, false);
    assert.equal(r.reto_automatico, true);
    assert.ok(r.html.includes("/itm/123456789012"));
  });

  it("no espera ante un CAPTCHA: lo reporta como bloqueo al momento", async () => {
    const page = paginaFalsa([{ desde: 0, titulo: "Pardon Our Interruption", html: PAGINA_GEETEST }]);
    const inicio = Date.now();
    const r = await navegarConEsperaDeReto(page, "https://www.milanuncios.com/anuncios/x.htm", 1000, 5000);
    assert.equal(r.bloqueo.bloqueado, true);
    assert.equal(r.reto_automatico, false);
    assert.ok(Date.now() - inicio < 400, "un CAPTCHA no se espera ni se toca");
  });

  it("no espera ante HTTP 403 y se rinde si el reto no se resuelve", async () => {
    const r403 = await navegarConEsperaDeReto(
      paginaFalsa([{ desde: 0, titulo: "Access Denied", html: "" }], 403),
      "https://www.ebay.es/",
      1000,
      5000,
    );
    assert.equal(r403.bloqueo.bloqueado, true);
    assert.equal(r403.ms_reto, 0);
    const atascado = await navegarConEsperaDeReto(
      paginaFalsa([{ desde: 0, titulo: "Disculpa la interrupción...", html: PAGINA_SPLASH_EBAY }]),
      "https://www.ebay.es/",
      1000,
      1200,
    );
    assert.equal(atascado.bloqueo.bloqueado, true);
    assert.equal(atascado.reto_automatico, false);
  });
});

describe("Milanuncios: paginación y ritmo propio", () => {
  it("construye ?pagina=N y detecta rel=next", () => {
    const url = MERCADOS_REGISTRY.milanuncios.construirUrlBusqueda(
      { producto: "Kindle Paperwhite", orden: "baratos" },
      { pagina: 2 },
    );
    assert.equal(url, "https://www.milanuncios.com/anuncios/kindle-paperwhite.htm?orden=baratos&pagina=2");
    assert.ok(!MERCADOS_REGISTRY.milanuncios.construirUrlBusqueda({ producto: "x" }, { pagina: 1 }).includes("pagina"));
    assert.equal(
      tieneSiguientePaginaMilanuncios('<link data-rh="" rel="next" href="https://www.milanuncios.com/anuncios/x.htm?pagina=2"/>'),
      true,
    );
    assert.equal(tieneSiguientePaginaMilanuncios('<link rel="canonical" href="x"/>'), false);
  });

  it("paginación conservadora en auto (pág. 2 solo si escasea) y sin pasadas extra", () => {
    const auto = construirTareas(SearchQuerySchema.parse({ producto: "kindle" }), "milanuncios", 150);
    assert.equal(auto.length, 1);
    assert.equal(auto[0].paginas, PAGINAS_AUTO_MILANUNCIOS);
    assert.equal(PAGINAS_AUTO_MILANUNCIOS, 2);
    assert.equal(auto[0].paginarSoloSiEscaso, true);

    const maxima = construirTareas(
      SearchQuerySchema.parse({ producto: "kindle", profundidad: "maxima" }),
      "milanuncios",
      150,
    );
    assert.equal(maxima.length, 1);
    assert.equal(maxima[0].paginas, PAGINAS_MAX_MILANUNCIOS);
    assert.equal(PAGINAS_MAX_MILANUNCIOS, 3);
    assert.ok(!maxima[0].paginarSoloSiEscaso);

    const especifica = construirTareas(
      SearchQuerySchema.parse({ producto: "switch oled blanca" }),
      "milanuncios",
      150,
    );
    assert.deepEqual(
      especifica.map((t) => t.etiqueta),
      ["principal"],
      "Milanuncios no añade pasada ampliada para no acercar el CAPTCHA",
    );

    const control = {
      adaptativo: true,
      esRelevante: (t) => /kindle/i.test(t),
      minimoRelevantes: 5,
      proporcionMinima: 0.3,
    };
    const pocos = Array.from({ length: 9 }, () => ({ titulo: "Kindle Paperwhite" }));
    const suficientes = Array.from({ length: 10 }, () => ({ titulo: "Kindle Paperwhite" }));
    assert.equal(debeSeguirPaginando(auto[0], control, false, pocos), true);
    assert.equal(debeSeguirPaginando(auto[0], control, true, suficientes), false);
  });

  it("tiene intervalo, caché y enfriamiento propios", () => {
    const p = POLITICA_RITMO["www.milanuncios.com"];
    assert.ok(p, "antes Milanuncios no tenía política: ráfagas sin pausa → CAPTCHA");
    assert.ok(p.intervalo_ms >= 2000);
    assert.ok(p.cache_ttl_ms >= 5 * 60_000);
    assert.ok(p.enfriamiento_ms >= 20 * 60_000);
  });
});

describe("enfriamiento por host", () => {
  let dir;
  let previo;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "mercadillo-ritmo-test-"));
    previo = process.env.MERCADILLO_SESSION_FILE;
    process.env.MERCADILLO_SESSION_FILE = path.join(dir, "sesion.json");
  });
  afterEach(() => {
    if (previo === undefined) delete process.env.MERCADILLO_SESSION_FILE;
    else process.env.MERCADILLO_SESSION_FILE = previo;
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("el enfriamiento de Milanuncios se registra por host", () => {
    assert.equal(enfriamientoRestante("www.milanuncios.com"), 0);
    registrarBloqueo("www.milanuncios.com", 60_000);
    assert.ok(enfriamientoRestante("www.milanuncios.com") > 50_000);
    assert.equal(enfriamientoRestante("www.ebay.es"), 0);
  });

  it("inspeccionar en eBay no lanza el navegador durante el enfriamiento", async () => {
    registrarBloqueo("www.ebay.es", 60_000);
    const { inspeccionarEnNavegador } = await import("../dist/browser/system-browser.js");
    const inicio = Date.now();
    const r = await inspeccionarEnNavegador(
      { mercado: "ebay", id: "123456789012", url: "https://www.ebay.es/itm/123456789012" },
      "headless",
    );
    assert.equal(r.estado, "bloqueado");
    assert.equal(r.modo_usado, null, "no llegó a abrir el navegador");
    assert.ok(Date.now() - inicio < 1000);
  });

  it("un bloqueo de fichas /itm/ en eBay solo frena inspecciones y deja activas las búsquedas", async () => {
    assert.equal(claveEnfriamientoInspeccion("www.ebay.es"), CLAVE_ENFRIAMIENTO_EBAY_FICHA);
    assert.equal(claveEnfriamientoInspeccion("www.milanuncios.com"), "www.milanuncios.com");

    registrarBloqueo(CLAVE_ENFRIAMIENTO_EBAY_FICHA, 60_000);
    assert.equal(enfriamientoRestante("www.ebay.es"), 0, "la búsqueda de eBay no queda en enfriamiento");
    assert.ok(enfriamientoRestante(CLAVE_ENFRIAMIENTO_EBAY_FICHA) > 50_000);

    const { inspeccionarEnNavegador } = await import("../dist/browser/system-browser.js");
    const inicio = Date.now();
    const insp = await inspeccionarEnNavegador(
      { mercado: "ebay", id: "123456789012", url: "https://www.ebay.es/itm/123456789012" },
      "headless",
    );
    assert.equal(insp.estado, "bloqueado");
    assert.equal(insp.modo_usado, null, "no abre navegador durante el enfriamiento de fichas");
    assert.match(insp.error ?? "", /las búsquedas siguen activas/i);
    assert.ok(Date.now() - inicio < 1000);

    // La búsqueda de eBay sigue ejecutándose normalmente con su propia clave.
    const browserFalso = {
      newPage: async () => ({
        setViewport: async () => {},
        setExtraHTTPHeaders: async () => {},
        setRequestInterception: async () => {},
        on: () => {},
        goto: async () => ({ status: () => 200 }),
        title: async () => "Nintendo switch oled en venta | eBay",
        content: async () => PAGINA_RESULTADOS_EBAY,
        waitForSelector: async () => {},
        url: () => "https://www.ebay.es/sch/i.html?_nkw=switch+oled&LH_ItemCondition=3000",
        evaluate: async () => [
          {
            href: "https://www.ebay.es/itm/123456789012",
            title: "Nintendo Switch OLED",
            alt: "",
            text: "Nintendo Switch OLED 210,00 EUR Envío gratis",
            img: "",
            priceText: "210,00 EUR",
            shippingText: "Envío gratis",
            condText: "Usado",
            locText: "desde España",
          },
        ],
        close: async () => {},
      }),
    };
    const busq = await buscarEnNavegadorMercado(
      "ebay",
      SearchQuerySchema.parse({ producto: "Nintendo Switch OLED", mercados: ["ebay"] }),
      browserFalso,
    );
    assert.equal(busq.estado, "ok");
    assert.equal(busq.anuncios.length, 1);
    assert.equal(busq.anuncios[0].id, "123456789012");
  });
});

describe("más anuncios relevantes: ampliación y generación", () => {
  it("relaja color, generación, capacidad y estado; no toca consultas simples", async () => {
    const { consultaRelajada } = await import("../dist/markets/index.js");
    assert.equal(consultaRelajada("Nintendo Switch OLED blanca"), "nintendo switch oled");
    assert.equal(consultaRelajada("kindle paperwhite 11ª generación"), "kindle paperwhite");
    assert.equal(consultaRelajada("iphone 13 128gb"), "iphone 13");
    assert.equal(consultaRelajada("silla gaming nueva"), "silla gaming");
    assert.equal(consultaRelajada("kindle paperwhite"), null);
    assert.equal(consultaRelajada("ps5 blanca"), null, "quedaría una sola palabra");
  });

  it("la pasada ampliada solo corre si hay menos de 10 relevantes", async () => {
    const { saltarTarea, UMBRAL_ESCASEZ } = await import("../dist/markets/index.js");
    const control = { adaptativo: true, esRelevante: (t) => /oled/i.test(t), minimoRelevantes: 5, proporcionMinima: 0.3 };
    const tarea = { query: {}, paginas: 1, limite: 75, etiqueta: "ampliada:x", soloSiEscaso: true };
    const pocos = Array.from({ length: UMBRAL_ESCASEZ - 1 }, () => ({ titulo: "switch oled" }));
    const muchos = Array.from({ length: UMBRAL_ESCASEZ }, () => ({ titulo: "switch oled" }));
    assert.equal(saltarTarea(tarea, control, false, pocos), false);
    assert.equal(saltarTarea(tarea, control, true, muchos), true);
    assert.equal(saltarTarea(tarea, undefined, true, []), true, "sin control no se amplía");
    const tareas = construirTareas(SearchQuerySchema.parse({ producto: "switch oled blanca" }), "cashconverters", 150);
    assert.deepEqual(tareas.map((t) => t.etiqueta), ["principal", "ampliada:switch oled", "orden:baratos"]);
    assert.equal(tareas[1].soloSiEscaso, true);
  });

  it("generación explícita distinta es «baja»", async () => {
    const { evaluarRelevancia } = await import("../dist/core/index.js");
    const q = ["kindle paperwhite 11 generacion"];
    assert.equal(evaluarRelevancia("Kindle Paperwhite 7 generación", q).nivel, "baja");
    assert.equal(evaluarRelevancia("Kindle Paperwhite 11ª generación 16GB", q).nivel, "alta");
    assert.equal(evaluarRelevancia("AirPods Pro (1ª generación)", ["airpods pro 2 generacion"]).nivel, "baja");
    assert.equal(evaluarRelevancia("AirPods Pro 2ª generación", ["airpods pro 2 generacion"]).nivel, "alta");
  });

  it("eBay aprovecha las 240 tarjetas de su única página si no se fija límite", () => {
    const ebay = construirTareas(SearchQuerySchema.parse({ producto: "kindle" }), "ebay", 150);
    assert.equal(ebay[0].limite, 240);
    const fijado = construirTareas(SearchQuerySchema.parse({ producto: "kindle", limite_por_mercado: 20 }), "ebay", 20);
    assert.equal(fijado[0].limite, 20);
  });
});

function anuncioEjemplo(overrides = {}) {
  return {
    mercado: "ebay",
    id: "123456789012",
    url: "https://www.ebay.es/itm/123456789012",
    titulo: "Kindle Paperwhite 11 gen 16GB",
    precio_eur: 95,
    envio_eur: 0,
    comisiones_eur: null,
    envio_disponible: true,
    estado: "Usado - Como nuevo",
    ubicacion: "Madrid",
    fecha_publicacion: "2026-11-28T10:00:00Z",
    vendedor: "vendedor_ok",
    descripcion: "Funciona perfecto, con caja original y factura.",
    imagen_url: null,
    imagenes: [],
    reservado: false,
    vendedor_valoracion: null,
    vendedor_opiniones: null,
    garantia: null,
    fuente_datos: "navegador",
    ...overrides,
  };
}

describe("caché de búsquedas con refinado local y respaldo en inspeccionar", () => {
  let dir;
  let previo;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "mercadillo-cache-test-"));
    previo = process.env.MERCADILLO_SESSION_FILE;
    process.env.MERCADILLO_SESSION_FILE = path.join(dir, "sesion.json");
  });
  afterEach(() => {
    if (previo === undefined) delete process.env.MERCADILLO_SESSION_FILE;
    else process.env.MERCADILLO_SESSION_FILE = previo;
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("reutiliza búsqueda cacheada en refinados de precio/orden y respeta límites más amplios", () => {
    const base = SearchQuerySchema.parse({ producto: "Kindle Paperwhite", mercados: ["ebay"] });
    const anuncios = [
      anuncioEjemplo({ id: "100000000001", url: "https://www.ebay.es/itm/100000000001", titulo: "Kindle caro", precio_eur: 140 }),
      anuncioEjemplo({ id: "100000000002", url: "https://www.ebay.es/itm/100000000002", titulo: "Kindle medio", precio_eur: 95 }),
      anuncioEjemplo({ id: "100000000003", url: "https://www.ebay.es/itm/100000000003", titulo: "Kindle barato", precio_eur: 65 }),
    ];
    guardarCacheBusqueda("ebay", base, {
      fuente_datos: "navegador",
      soportaLocalidad: false,
      limite: 240,
      pasadas_ejecutadas: ["principal"],
      anuncios,
    });

    const refinada = SearchQuerySchema.parse({
      producto: "kindle paperwhite",
      mercados: ["ebay"],
      precio_min_eur: 60,
      precio_max_eur: 110,
      orden: "baratos",
    });
    const hit = leerCacheBusqueda("ebay", refinada, 240, { soportaLocalidad: false });
    assert.ok(hit, "debe reutilizar la caché en el refinado");
    assert.deepEqual(
      hit.anuncios.map((a) => a.precio_eur),
      [65, 95],
      "filtra rango y ordena por precio ascendente en local",
    );

    const maxima = SearchQuerySchema.parse({
      producto: "kindle paperwhite",
      mercados: ["ebay"],
      profundidad: "maxima",
    });
    assert.equal(
      leerCacheBusqueda("ebay", maxima, 240, { soportaLocalidad: false }),
      null,
      "una caché `auto` no sustituye una petición explícita `maxima`",
    );

    const acotada = SearchQuerySchema.parse({
      producto: "switch oled",
      mercados: ["milanuncios"],
      precio_max_eur: 200,
    });
    guardarCacheBusqueda("milanuncios", acotada, {
      fuente_datos: "directo",
      soportaLocalidad: true,
      limite: 150,
      pasadas_ejecutadas: ["principal"],
      anuncios: [
        anuncioEjemplo({
          mercado: "milanuncios",
          id: "500001",
          url: "https://www.milanuncios.com/consolas/switch-oled-500001.htm",
          titulo: "Switch OLED",
          precio_eur: 190,
          fuente_datos: "directo",
        }),
      ],
    });
    const ampliada = SearchQuerySchema.parse({
      producto: "switch oled",
      mercados: ["milanuncios"],
      precio_max_eur: 260,
    });
    assert.equal(
      leerCacheBusqueda("milanuncios", ampliada, 150, { soportaLocalidad: true }),
      null,
      "subir precio_max_eur por encima de lo cacheado obliga a consultar de nuevo",
    );
  });

  it("buscarEnFuentes sirve desde caché con 0 peticiones y aplica exclusiones en local", async () => {
    const base = SearchQuerySchema.parse({ producto: "Kindle Paperwhite", mercados: ["milanuncios"] });
    guardarCacheBusqueda("milanuncios", base, {
      fuente_datos: "directo",
      soportaLocalidad: true,
      limite: 150,
      pasadas_ejecutadas: ["principal"],
      anuncios: [
        anuncioEjemplo({
          mercado: "milanuncios",
          id: "500101",
          url: "https://www.milanuncios.com/ebooks/kindle-500101.htm",
          titulo: "Kindle Paperwhite 11 gen",
          precio_eur: 90,
          fuente_datos: "directo",
        }),
        anuncioEjemplo({
          mercado: "milanuncios",
          id: "500102",
          url: "https://www.milanuncios.com/ebooks/kindle-funda-500102.htm",
          titulo: "Funda Kindle Paperwhite",
          precio_eur: 12,
          fuente_datos: "directo",
        }),
      ],
    });
    // Incluso con Milanuncios en enfriamiento, la caché responde al instante sin red.
    registrarBloqueo("www.milanuncios.com", 60_000);
    const r = await buscarEnFuentes({
      producto: "kindle paperwhite",
      mercados: ["milanuncios"],
      precio_max_eur: 100,
      excluir: ["funda"],
      usar_navegador: false,
    });
    assert.equal(r.fuentes[0].estado, "ok");
    assert.equal(r.fuentes[0].peticiones, 0);
    assert.equal(r.fuentes[0].desde_cache, true);
    assert.equal(r.anuncios.length, 1);
    assert.equal(r.anuncios[0].id, "500101");
  });

  it("inspeccionarAnuncio devuelve datos parciales de sesión/caché si el host está en enfriamiento", async () => {
    const ebayItem = anuncioEjemplo({
      mercado: "ebay",
      id: "222333444555",
      url: "https://www.ebay.es/itm/222333444555",
      titulo: "Kindle Paperwhite 11 gen 16GB",
      precio_eur: 92,
      envio_eur: 0,
    });
    guardarLote([ebayItem], { producto: "kindle paperwhite", mercados: ["ebay"] });
    registrarBloqueo("www.ebay.es", 60_000);

    const inicio = Date.now();
    const res = await inspeccionarAnuncio({
      url: ebayItem.url,
      incluir_imagenes: false,
      modo_navegador: "headless",
    });
    assert.equal(res.ok, true);
    assert.equal(res.estado, "ok");
    assert.equal(res.detalle_parcial, true);
    assert.equal(res.desde_cache_busqueda, true);
    assert.ok(res.aviso_parcial && res.aviso_parcial.includes("www.ebay.es"));
    assert.equal(res.anuncio?.precio_eur, 92);
    assert.equal(res.anuncio?.envio_eur, 0);
    assert.equal(res.senales_descripcion, undefined, "sin resumen por regex: el agente lee la descripción");
    assert.ok(Date.now() - inicio < 1000, "no abrió navegador durante el enfriamiento");

    // Si el anuncio NO estaba en sesión ni en caché, sigue informando el bloqueo.
    const desconocido = await inspeccionarAnuncio({
      url: "https://www.ebay.es/itm/999888777666",
      incluir_imagenes: false,
      modo_navegador: "headless",
    });
    assert.equal(desconocido.ok, false);
    assert.equal(desconocido.estado, "bloqueado");
    assert.equal(desconocido.anuncio, null);
  });
});

describe("presupuesto de inspecciones (el agente decide cuántos finalistas)", () => {
  let tmp;
  const URL_MILANUNCIOS = "https://www.milanuncios.com/consolas/switch-oled-500001.htm";
  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mercadillo-pres-"));
    process.env.MERCADILLO_SESSION_FILE = path.join(tmp, "sesion.json");
  });
  afterEach(() => {
    delete process.env.MERCADILLO_SESSION_FILE;
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it("con el presupuesto agotado no abre la ficha y lo explica", async () => {
    const { inspeccionarAnuncio, PRESUPUESTO_INSPECCION } = await import("../dist/markets/index.js");
    const ahora = Date.now();
    fs.writeFileSync(
      path.join(tmp, "inspecciones.json"),
      JSON.stringify({
        milanuncios: Array.from({ length: PRESUPUESTO_INSPECCION.milanuncios }, () => ahora),
        ebay: [ahora - 2 * 60 * 60_000], // fuera de la ventana: no cuenta
      }),
    );
    const inicio = Date.now();
    const r = await inspeccionarAnuncio({ url: URL_MILANUNCIOS });
    assert.equal(r.estado, "presupuesto_agotado");
    assert.match(r.error, /Presupuesto de inspecciones de Milanuncios agotado/);
    assert.equal(r.presupuesto_inspeccion.milanuncios.restantes, 0);
    assert.equal(r.presupuesto_inspeccion.ebay.usadas, 0);
    assert.ok(Date.now() - inicio < 1_000, "no hace ninguna petición");
  });

  it("reutiliza una ficha inspeccionada hace poco sin gastar presupuesto", async () => {
    const { inspeccionarAnuncio, estadoPresupuestoInspeccion } = await import("../dist/markets/index.js");
    const { guardarCacheInspeccion } = await import("../dist/markets/ritmo.js");
    const { ListingSchema } = await import("../dist/core/index.js");
    const anuncio = ListingSchema.parse({
      mercado: "milanuncios",
      id: "500001",
      url: URL_MILANUNCIOS,
      titulo: "Switch OLED",
      precio_eur: 200,
      descripcion: "Perfecta, con caja",
    });
    guardarCacheInspeccion(URL_MILANUNCIOS, anuncio, null);
    const r = await inspeccionarAnuncio({ url: URL_MILANUNCIOS });
    assert.equal(r.estado, "ok");
    assert.equal(r.desde_cache_inspeccion, true);
    assert.equal(r.anuncio.descripcion, "Perfecta, con caja");
    assert.equal(estadoPresupuestoInspeccion().milanuncios.usadas, 0);
  });
});

describe("ritmo entre procesos", () => {
  it("reserva turnos de forma atómica: dos peticiones simultáneas no salen juntas", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mercadillo-ritmo-"));
    process.env.MERCADILLO_SESSION_FILE = path.join(tmp, "sesion.json");
    try {
      const { esperarTurno } = await import("../dist/markets/ritmo.js");
      const esperas = await Promise.all([
        esperarTurno("host.prueba", 300),
        esperarTurno("host.prueba", 300),
        esperarTurno("host.prueba", 300),
      ]);
      const ordenadas = [...esperas].sort((a, b) => a - b);
      assert.ok(ordenadas[1] >= 250, `la segunda espera su turno (${ordenadas.join(", ")})`);
      assert.ok(ordenadas[2] >= ordenadas[1] + 250, "la tercera espera otro turno más");
    } finally {
      delete process.env.MERCADILLO_SESSION_FILE;
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
