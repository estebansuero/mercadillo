import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
  FUENTES_DATOS,
  InspectInputSchema,
  ListingSchema,
  MAX_LOTES_SESION,
  MERCADOS,
  MercadoSchema,
  MODOS_NAVEGADOR,
  ModoNavegadorSchema,
  SearchQuerySchema,
  SESSION_TTL_MS,
  analizarMercado,
  calcularCosteEfectivo,
  compararAnuncios,
  descartarAnuncios,
  esPosibleRuido,
  estimarCostePlataforma,
  filtrarLotes,
  guardarLote,
  limpiarSesion,
  listarLotes,
  obtenerLotes,
  obtenerRutaSesion,
} from "../dist/core/index.js";

function makeListing(overrides = {}) {
  return {
    mercado: "wallapop",
    id: `id-${Math.random().toString(36).slice(2, 8)}`,
    url: "https://es.wallapop.com/item/kindle-paperwhite-123456",
    titulo: "Kindle Paperwhite 11a generacion 16GB",
    precio_eur: 100,
    envio_eur: null,
    comisiones_eur: null,
    envio_disponible: true,
    estado: "Como nuevo",
    ubicacion: "Madrid",
    fecha_publicacion: "2026-11-20T10:00:00Z",
    vendedor: "Ana",
    descripcion: "Funciona perfecto, poco uso.",
    imagen_url: "https://cdn.wallapop.com/images/sample.jpg",
    imagenes: ["https://cdn.wallapop.com/images/sample.jpg"],
    reservado: false,
    vendedor_valoracion: 4.9,
    vendedor_opiniones: 42,
    garantia: null,
    fuente_datos: "manual",
    ...overrides,
  };
}

describe("core/schema v2", () => {
  it("expone 5 mercados (rechazando cex), FUENTES_DATOS sin brave/bookmarklet y valida ListingSchema e InspectInputSchema", () => {
    assert.deepEqual([...MERCADOS], [
      "wallapop",
      "vinted",
      "milanuncios",
      "ebay",
      "cashconverters",
    ]);
    assert.equal(MercadoSchema.safeParse("cex").success, false);
    assert.deepEqual([...FUENTES_DATOS], ["directo", "navegador", "searxng", "manual"]);
    assert.equal(FUENTES_DATOS.includes("brave"), false);
    assert.equal(FUENTES_DATOS.includes("bookmarklet"), false);

    const parsed = ListingSchema.parse({
      mercado: "cashconverters",
      id: "CC001",
      url: "https://www.cashconverters.es/es/es/segunda-mano/CC001.html",
      titulo: "Kindle Paperwhite",
      precio_eur: 99.95,
      imagen_url: "https://images.cashconverters.es/productslive/a.jpg",
      imagenes: ["https://images.cashconverters.es/productslive/a.jpg"],
      reservado: false,
      vendedor_valoracion: 4.8,
      vendedor_opiniones: 155,
      garantia: "3 años de garantía",
      fuente_datos: "directo",
    });
    assert.equal(parsed.garantia, "3 años de garantía");
    assert.equal(parsed.vendedor_valoracion, 4.8);
    assert.equal(parsed.imagenes.length, 1);

    // Rechaza HTTP en imagen_url
    assert.throws(() =>
      ListingSchema.parse({
        mercado: "wallapop",
        id: "1",
        url: "https://es.wallapop.com/item/x-1",
        titulo: "Test",
        imagen_url: "http://insecure.example/img.jpg",
      }),
    );

    const insp = InspectInputSchema.parse({
      url: "https://www.milanuncios.com/ebooks/kindle-512345678.htm",
    });
    assert.equal(insp.incluir_imagenes, false);
    assert.equal(insp.max_imagenes, 3);
    assert.equal(insp.usar_navegador, true);
    assert.equal(insp.modo_navegador, "auto");

    // ModoNavegadorSchema & SearchQuerySchema default
    assert.deepEqual([...MODOS_NAVEGADOR], ["auto", "headless", "minimizado", "visible"]);
    assert.equal(ModoNavegadorSchema.safeParse("minimizado").success, true);
    assert.equal(ModoNavegadorSchema.safeParse("invalido").success, false);
    const sq = SearchQuerySchema.parse({ producto: "Kindle Paperwhite" });
    assert.equal(sq.modo_navegador, "auto");
  });
});

describe("core/fees (honest 2-step shipping & smooth Wallapop curve)", () => {
  it("devuelve 0 envio y 0 comisiones con estimado=false en modalidad recogida para todos los mercados", () => {
    for (const mercado of MERCADOS) {
      const est = estimarCostePlataforma(mercado, 75.555, "recogida");
      assert.equal(est.mercado, mercado);
      assert.equal(est.modalidad, "recogida");
      assert.equal(est.precio_eur, 75.56);
      assert.equal(est.envio_eur, 0);
      assert.equal(est.envio_confirmado_eur, 0);
      assert.equal(est.envio_pendiente_confirmar, false);
      assert.equal(est.comisiones_estimadas_eur, 0);
      assert.equal(est.total_estimado_eur, 75.56);
      assert.equal(est.estimado, false);
    }
  });

  it("usa curva continua suave en Wallapop sin bajada entre 99/100/101/150 EUR y nunca inventa envios", () => {
    const w10 = estimarCostePlataforma("wallapop", 10, "envio");
    const w99 = estimarCostePlataforma("wallapop", 99, "envio");
    const w100 = estimarCostePlataforma("wallapop", 100, "envio");
    const w101 = estimarCostePlataforma("wallapop", 101, "envio");
    const w150 = estimarCostePlataforma("wallapop", 150, "envio");

    assert.equal(w10.comisiones_estimadas_eur, 1.99);
    assert.equal(w99.comisiones_estimadas_eur, 7.92);
    assert.equal(w100.comisiones_estimadas_eur, 8);
    assert.equal(w101.comisiones_estimadas_eur, 8.07);
    assert.equal(w150.comisiones_estimadas_eur, 11.5);

    // Monotonicamente creciente
    assert.ok(w99.comisiones_estimadas_eur < w100.comisiones_estimadas_eur);
    assert.ok(w100.comisiones_estimadas_eur < w101.comisiones_estimadas_eur);
    assert.ok(w101.comisiones_estimadas_eur < w150.comisiones_estimadas_eur);

    // Envio siempre null (honesto) en Wallapop/Vinted/eBay/Milanuncios
    for (const m of ["wallapop", "vinted", "ebay", "milanuncios"]) {
      const est = estimarCostePlataforma(m, 100, "envio");
      assert.equal(est.envio_eur, null, `${m} no debe inventar envio`);
      assert.equal(est.envio_pendiente_confirmar, true);
      assert.equal(est.total_estimado_eur, null);
    }

    // Vinted: 0.70 + 5% = 5.70, envio null
    const vinted = estimarCostePlataforma("vinted", 100, "envio");
    assert.equal(vinted.comisiones_estimadas_eur, 5.7);
    assert.equal(vinted.coste_articulo_mas_comision_eur, 105.7);
    assert.equal(vinted.envio_eur, null);

    // Cash Converters: envio gratis confirmado >= 50 EUR, null si < 50 EUR
    const ccBajo = estimarCostePlataforma("cashconverters", 49.99, "envio");
    assert.equal(ccBajo.envio_eur, null);
    assert.equal(ccBajo.envio_pendiente_confirmar, true);
    assert.equal(ccBajo.comisiones_estimadas_eur, 0);

    const ccGratis = estimarCostePlataforma("cashconverters", 50, "envio");
    assert.equal(ccGratis.envio_eur, 0);
    assert.equal(ccGratis.envio_confirmado_eur, 0);
    assert.equal(ccGratis.envio_pendiente_confirmar, false);
    assert.equal(ccGratis.total_estimado_eur, 50);
    assert.equal(ccGratis.estimado, false);
  });

  it("respeta costes confirmados en calcularCosteEfectivo", () => {
    const confirmado = calcularCosteEfectivo(
      { mercado: "vinted", precio_eur: 50, envio_eur: 2.89, comisiones_eur: 3.2 },
      "envio",
    );
    assert.equal(confirmado.coste_estimado_eur, 56.09);
    assert.equal(confirmado.envio_pendiente_confirmar, false);
    assert.equal(confirmado.estimado, false);

    const sinEnvio = calcularCosteEfectivo(
      { mercado: "wallapop", precio_eur: 100, envio_eur: null, comisiones_eur: null },
      "envio",
    );
    assert.equal(sinEnvio.envio_eur, null);
    assert.equal(sinEnvio.envio_pendiente_confirmar, true);
    assert.equal(sinEnvio.sobrecoste_plataforma_estimado_eur, 8);
    assert.equal(sinEnvio.coste_articulo_mas_comision_eur, 108);
    assert.equal(sinEnvio.coste_estimado_eur, null);
    assert.equal(sinEnvio.estimado, true);
  });
});

describe("core/scoring v2", () => {
  it("detecta ruido y exime bundles (incl. 'funda incluida', 'cargador incluido') y familias singular/plural", () => {
    assert.equal(esPosibleRuido("Funda original Kindle Paperwhite", "Kindle Paperwhite"), true);
    assert.equal(esPosibleRuido("Cristal templado iPhone 15", "iPhone 15"), true);
    assert.equal(esPosibleRuido("Caja vacía iPhone 15 Pro", "iPhone 15 Pro"), true);
    assert.equal(esPosibleRuido("Switch OLED roto para piezas", "Switch OLED"), true);
    assert.equal(esPosibleRuido("Kindle Paperwhite 11gen", "Kindle Paperwhite"), false);

    // Bundles con prefijo o sufijo -> NO ruido
    assert.equal(
      esPosibleRuido("Kindle Paperwhite 16GB con funda y cargador", "Kindle Paperwhite"),
      false,
    );
    assert.equal(
      esPosibleRuido("Nintendo Switch OLED + funda de transporte", "Nintendo Switch OLED"),
      false,
    );
    assert.equal(
      esPosibleRuido("Kindle Paperwhite 11gen funda incluida", "Kindle Paperwhite"),
      false,
    );
    assert.equal(
      esPosibleRuido("iPhone 13 128GB cargador incluido y cristal templado puesto", "iPhone 13"),
      false,
    );

    // Busqueda explicita de accesorio o defecto (singular/plural/genero) -> NO ruido
    assert.equal(esPosibleRuido("Funda original Kindle Paperwhite", "funda kindle"), false);
    assert.equal(esPosibleRuido("Fundas Kindle Paperwhite pack 2", "funda kindle"), false);
    assert.equal(esPosibleRuido("Cargadores USB-C 65W Lenovo", "cargador usb-c"), false);
    assert.equal(esPosibleRuido("Consola rota para reparar", "consola roto"), false);
    assert.equal(esPosibleRuido("iPhone 13 Mini 128GB", "iPhone 13", ["mini"]), true);
  });

  it("da la posición de precio sin veredicto, calcula stats sobre precio_eur limpio y preserva campos enriquecidos", () => {
    // Muestra pequeña: posición de precio, nunca una etiqueta de chollo
    const small = analizarMercado(
      [
        makeListing({ id: "s1", precio_eur: 30 }),
        makeListing({ id: "s2", precio_eur: 100 }),
        makeListing({ id: "s3", precio_eur: 110 }),
      ],
      { producto: "Kindle Paperwhite" },
    );
    const s1 = small.anuncios.find((a) => a.id === "s1");
    assert.equal(s1.desviacion_pct, -70);
    assert.equal(s1.etiqueta, undefined, "ya no hay etiqueta de precio");

    // Muestra >= 4: un precio < 45 % de la mediana se marca para verificar
    const listings = [
      makeListing({ id: "1", titulo: "Kindle Paperwhite 11gen", precio_eur: 30, garantia: "3 años" }),
      makeListing({ id: "2", titulo: "Kindle Paperwhite 11gen", precio_eur: 75 }),
      makeListing({ id: "3", titulo: "Kindle Paperwhite 11gen", precio_eur: 92 }),
      makeListing({ id: "4", titulo: "Kindle Paperwhite 11gen", precio_eur: 100 }),
      makeListing({ id: "5", titulo: "Kindle Paperwhite 11gen", precio_eur: 110 }),
      makeListing({ id: "6", titulo: "Kindle Paperwhite 11gen", precio_eur: 130 }),
      makeListing({ id: "7", titulo: "Kindle Paperwhite 11gen", precio_eur: 140 }),
      makeListing({ id: "8", titulo: "Funda Kindle Paperwhite", precio_eur: 8 }),
      makeListing({ id: "9", titulo: "Kindle Paperwhite sin precio", precio_eur: null }),
    ];

    const res = analizarMercado(listings, {
      producto: "Kindle Paperwhite",
      presupuesto_eur: 100,
      precio_nuevo_eur: 169,
      modalidad: "envio",
      excluir_ruido: true,
    });

    // Sin excluir_ruido, la funda marcada como posible accesorio cuenta: lo decide el agente.
    const conPista = analizarMercado(listings, { producto: "Kindle Paperwhite" });
    assert.equal(conPista.estadisticas.muestra_valida, 8);
    assert.equal(conPista.anuncios.find((a) => a.id === "8").posible_ruido, true);

    assert.equal(res.estadisticas.muestra_valida, 7);
    assert.equal(res.estadisticas.mediana_eur, 100);
    assert.equal(res.estadisticas.p25_eur, 83.5);

    const byId = new Map(res.anuncios.map((a) => [a.id, a]));
    assert.equal(byId.get("1").desviacion_pct, -70);
    assert.equal(byId.get("1").percentil_precio, 0);
    assert.equal(res.alternativas, undefined, "sin finalistas precalculados");
    assert.equal(byId.get("1").garantia, "3 años");
    assert.equal(byId.get("1").imagen_url, "https://cdn.wallapop.com/images/sample.jpg");
    assert.equal(byId.get("1").vendedor_valoracion, 4.9);
    assert.equal(byId.get("2").desviacion_pct, -25);
    assert.equal(byId.get("2").percentil_precio, 14);
    assert.equal(byId.get("3").desviacion_pct, -8);
    assert.equal(byId.get("4").desviacion_pct, 0);
    assert.equal(byId.get("4").percentil_precio, 43);
    assert.equal(byId.get("4").sobrecoste_plataforma_estimado_eur, 8);
    assert.equal(byId.get("4").coste_articulo_mas_comision_eur, 108);
    assert.equal(byId.get("4").envio_pendiente_confirmar, true);
    assert.equal(byId.get("6").desviacion_pct, 30);
    assert.equal(byId.get("9").desviacion_pct, null);
    assert.equal(byId.get("9").percentil_precio, null);
  });
});

describe("core/compare v2", () => {
  it("usa centimos exactos, envio en 2 pasos (sin inventar envio) y calcula sobrecoste de plataforma", () => {
    const res = compararAnuncios({
      presupuesto_eur: 100,
      precio_nuevo_eur: 150,
      modalidad: "envio",
      incluir_estimacion: true,
      anuncios: [
        {
          mercado: "wallapop",
          id: "w1",
          url: "https://es.wallapop.com/item/aaa-111",
          titulo: "Exacto confirmado",
          precio_eur: 0.1,
          envio_eur: 0.2,
          comisiones_eur: 0,
        },
        {
          mercado: "cashconverters",
          id: "cc1",
          url: "https://www.cashconverters.es/es/es/segunda-mano/CC001.html",
          titulo: "Cash Converters >= 50 envio gratis",
          precio_eur: 89.95,
          envio_eur: null,
          comisiones_eur: null,
        },
        {
          mercado: "vinted",
          id: "v1",
          url: "https://www.vinted.es/items/222",
          titulo: "Vinted sin envio confirmado supera presupuesto con comision",
          precio_eur: 96,
          envio_eur: null,
          comisiones_eur: null,
        },
      ],
    });

    assert.deepEqual(
      res.anuncios.map((a) => a.id),
      ["w1", "cc1", "v1"],
    );

    const w1 = res.anuncios[0];
    assert.equal(w1.coste_total_eur, 0.3);
    assert.equal(w1.estado_presupuesto, "dentro");
    assert.equal(w1.ahorro_eur, 149.7);

    const cc1 = res.anuncios[1];
    assert.equal(cc1.envio_confirmado_eur, 0);
    assert.equal(cc1.envio_pendiente_confirmar, false);
    assert.equal(cc1.coste_estimado_eur, 89.95);
    assert.equal(cc1.estado_presupuesto_estimado, "dentro");

    const v1 = res.anuncios[2];
    // 96 + (0.70 + 4.80) = 101.50 > 100 -> fuera incluso antes de sumar envio
    assert.equal(v1.envio_confirmado_eur, null);
    assert.equal(v1.envio_pendiente_confirmar, true);
    assert.equal(v1.coste_con_comision_estimada_eur, 101.5);
    assert.equal(v1.coste_estimado_eur, null);
    assert.equal(v1.estado_presupuesto, "por_confirmar");
    assert.equal(v1.estado_presupuesto_estimado, "fuera");
  });
});

describe("core/session v2", () => {
  let tmpDir;
  let sessionFile;
  let prevSessionEnv;

  beforeEach(() => {
    prevSessionEnv = process.env.MERCADILLO_SESSION_FILE;
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mercadillo-test-"));
    sessionFile = path.join(tmpDir, "nested", "sesion.json");
    process.env.MERCADILLO_SESSION_FILE = sessionFile;
    limpiarSesion();
  });

  afterEach(() => {
    limpiarSesion();
    if (prevSessionEnv === undefined) {
      delete process.env.MERCADILLO_SESSION_FILE;
    } else {
      process.env.MERCADILLO_SESSION_FILE = prevSessionEnv;
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("usa TTL de 24h y ruta por defecto ~/.mercadillo/sesion.json", () => {
    assert.equal(SESSION_TTL_MS, 24 * 60 * 60 * 1000);

    const saved = process.env.MERCADILLO_SESSION_FILE;
    delete process.env.MERCADILLO_SESSION_FILE;
    try {
      assert.equal(
        obtenerRutaSesion(),
        path.join(os.homedir(), ".mercadillo", "sesion.json"),
      );
    } finally {
      process.env.MERCADILLO_SESSION_FILE = saved;
    }
  });

  it("guarda lotes (creando directorio padre), fusiona campos enriquecidos, filtra, descarta y expira tras 24h", () => {
    const b1 = guardarLote(
      [
        makeListing({
          mercado: "cashconverters",
          id: "cc-1",
          url: "https://www.cashconverters.es/es/es/segunda-mano/CC001.html",
          titulo: "Kindle Paperwhite 11gen rojo 16GB",
          precio_eur: 95,
          imagen_url: null,
          imagenes: [],
          garantia: null,
        }),
        makeListing({
          mercado: "cashconverters",
          id: "cc-2",
          url: "https://www.cashconverters.es/es/es/segunda-mano/CC002.html",
          titulo: "Funda Kindle Paperwhite",
          precio_eur: 9,
        }),
      ],
      { producto: "Kindle Paperwhite" },
    );

    const b2 = guardarLote(
      [
        makeListing({
          mercado: "cashconverters",
          id: "cc-1",
          url: "https://www.cashconverters.es/es/es/segunda-mano/CC001.html",
          titulo: "Kindle Paperwhite 11gen rojo 16GB",
          precio_eur: 95,
          imagen_url: "https://images.cashconverters.es/productslive/cc1.jpg",
          imagenes: ["https://images.cashconverters.es/productslive/cc1.jpg"],
          garantia: "3 años de garantía",
        }),
        makeListing({
          mercado: "milanuncios",
          id: "ma-1",
          url: "https://www.milanuncios.com/ebooks/kindle-paperwhite-500001.htm",
          titulo: "Kindle Paperwhite 11gen negro 8GB",
          precio_eur: 120,
        }),
      ],
      { producto: "Kindle Paperwhite" },
    );

    assert.equal(b1.id, "b1");
    assert.equal(b2.id, "b2");
    assert.equal(fs.existsSync(sessionFile), true);

    const combinados = obtenerLotes(["b1", "b2"]);
    assert.equal(combinados.anuncios.length, 3);
    const mergedCc1 = combinados.anuncios.find((a) => a.id === "cc-1");
    assert.equal(mergedCc1.garantia, "3 años de garantía");
    assert.equal(mergedCc1.imagen_url, "https://images.cashconverters.es/productslive/cc1.jpg");

    const f1 = filtrarLotes({
      busqueda_ids: ["b1", "b2"],
      incluir: ["rojo"],
      precio_max_eur: 100,
      excluir_ruido: true,
    });
    assert.equal(f1.total_despues, 1);
    assert.equal(f1.anuncios[0].id, "cc-1");

    const d = descartarAnuncios(["cc-1"]);
    assert.equal(d.anadidos, 1);
    const postDescarte = obtenerLotes(["b1", "b2"]);
    assert.equal(postDescarte.descartados_ocultos, 1);

    // Sigue vivo a las 23h, expira a las 25h
    const a23h = Date.now() + 23 * 60 * 60 * 1000;
    assert.equal(listarLotes(a23h).lotes.length, 2);

    const a25h = Date.now() + 25 * 60 * 60 * 1000;
    assert.equal(listarLotes(a25h).lotes.length, 0);
  });

  it("limita la sesion a MAX_LOTES_SESION lotes mas recientes", () => {
    for (let i = 0; i < MAX_LOTES_SESION + 3; i++) {
      guardarLote([makeListing({ id: `item-${i}` })], { producto: `Prod ${i}` });
    }
    const lista = listarLotes();
    assert.equal(lista.lotes.length, MAX_LOTES_SESION);
    assert.equal(lista.lotes[0].id, "b4");
  });
});

describe("solo venta en persona", () => {
  it("un anuncio sin envío se paga en mano: sin comisión ni envío aunque se analice en modo envío", async () => {
    const { calcularCosteEfectivo } = await import("../dist/core/index.js");
    const conEnvio = calcularCosteEfectivo({ mercado: "wallapop", precio_eur: 150, envio_disponible: true }, "envio");
    assert.ok(conEnvio.comisiones_eur > 0, "con envío se suma la protección de Wallapop");
    const enMano = calcularCosteEfectivo({ mercado: "wallapop", precio_eur: 150, envio_disponible: false }, "envio");
    assert.equal(enMano.comisiones_eur, 0);
    assert.equal(enMano.envio_eur, 0);
    assert.equal(enMano.coste_estimado_eur, 150);
  });
});

describe("opciones de entrega: con envío y en persona / tienda", () => {
  it("da las dos vías con su coste según la plataforma", async () => {
    const { opcionesEntrega } = await import("../dist/core/index.js");
    const cc = opcionesEntrega({ mercado: "cashconverters", precio_eur: 176.95, ubicacion: "Parla" });
    assert.equal(cc.envio.coste_eur, 176.95, "Cash Converters envía gratis desde 50 €");
    assert.equal(cc.en_persona.posible, true);
    assert.match(cc.en_persona.detalle, /tienda de Parla/);

    const cc30 = opcionesEntrega({ mercado: "cashconverters", precio_eur: 30, ubicacion: "Parla" });
    assert.equal(cc30.envio.coste_eur, null, "por debajo de 50 € el envío está pendiente");
    assert.equal(cc30.en_persona.coste_eur, 30);

    const wa = opcionesEntrega({ mercado: "wallapop", precio_eur: 150, envio_disponible: true, ubicacion: "Pozuelo de Alarcón (28224)" });
    assert.equal(wa.en_persona.coste_eur, 150, "en mano sin comisión");
    assert.match(wa.en_persona.detalle, /28224/);
    const waMano = opcionesEntrega({ mercado: "wallapop", precio_eur: 150, envio_disponible: false });
    assert.equal(waMano.envio.posible, false);

    const vi = opcionesEntrega({ mercado: "vinted", precio_eur: 48, ubicacion: "Madrid, España" });
    assert.equal(vi.en_persona.posible, null, "en Vinted es una propuesta al vendedor");
    assert.equal(vi.en_persona.coste_eur, 48);
    assert.match(vi.en_persona.detalle, /fuera de Vinted/);

    const eb = opcionesEntrega({ mercado: "ebay", precio_eur: 700, envio_eur: 0 });
    assert.equal(eb.envio.coste_eur, 700);
    assert.equal(eb.en_persona.posible, null);
  });
});

describe("envío desde fuera de la UE", () => {
  it("suma el IVA de importación al coste con envío", async () => {
    const { opcionesEntrega } = await import("../dist/core/index.js");
    const jp = opcionesEntrega({ mercado: "ebay", precio_eur: 700, envio_eur: 20, origen: "fuera_ue" });
    assert.equal(jp.envio.coste_eur, 871.2, "720 € + 21 % de IVA");
    assert.match(jp.envio.detalle, /IVA de importación 21 % \(~151.2 €\)/);
    const es = opcionesEntrega({ mercado: "ebay", precio_eur: 700, envio_eur: 20, origen: "es" });
    assert.equal(es.envio.coste_eur, 720);
  });
});

describe("recogida con vendedores de otro país", () => {
  it("no sugiere quedar con un vendedor de Italia o Francia", async () => {
    const { opcionesEntrega } = await import("../dist/core/index.js");
    const it = opcionesEntrega({ mercado: "vinted", precio_eur: 650, ubicacion: "Molfetta, Italia", origen: "ue" });
    assert.equal(it.en_persona.posible, false);
    assert.match(it.en_persona.detalle, /sin recogida/);
  });
});

describe("campos opcionales de interés, edición y promocionado", () => {
  it("omite las claves cuando no aplican y las conserva al fusionar y deduplicar lotes", async (t) => {
    const { fusionarConDatosPrevios, guardarLote } = await import("../dist/core/index.js");
    const sinOpcionales = ListingSchema.parse({
      mercado: "cashconverters",
      id: "cc-1",
      url: "https://www.cashconverters.es/es/es/segunda-mano/CC1.html",
      titulo: "Kindle Paperwhite",
      precio_eur: 90,
    });
    assert.equal("vistas" in sinOpcionales, false);
    assert.equal("favoritos" in sinOpcionales, false);
    assert.equal("fecha_modificacion" in sinOpcionales, false);
    assert.equal("promocionado" in sinOpcionales, false);

    assert.throws(() => ListingSchema.parse({ ...sinOpcionales, vistas: -1 }));
    assert.throws(() => ListingSchema.parse({ ...sinOpcionales, favoritos: 1.5 }));

    const busquedaVinted = makeListing({
      mercado: "vinted",
      id: "vi-1",
      url: "https://www.vinted.es/items/1-kindle",
      favoritos: 14,
      promocionado: true,
      fecha_modificacion: "2026-12-20T10:00:00.000Z",
    });
    const fichaVinted = makeListing({
      mercado: "vinted",
      id: "vi-1",
      url: "https://www.vinted.es/items/1-kindle",
    });
    const fusionado = fusionarConDatosPrevios(fichaVinted, busquedaVinted);
    assert.equal(fusionado.favoritos, 14);
    assert.equal(fusionado.promocionado, true);
    assert.equal(fusionado.fecha_modificacion, "2026-12-20T10:00:00.000Z");

    // Sesión temporal: sin esto el lote de prueba acaba en ~/.mercadillo/sesion.json.
    const dirSesion = fs.mkdtempSync(path.join(os.tmpdir(), "mercadillo-opc-"));
    const sesionPrevia = process.env.MERCADILLO_SESSION_FILE;
    process.env.MERCADILLO_SESSION_FILE = path.join(dirSesion, "sesion.json");
    t.after(() => {
      if (sesionPrevia === undefined) delete process.env.MERCADILLO_SESSION_FILE;
      else process.env.MERCADILLO_SESSION_FILE = sesionPrevia;
      fs.rmSync(dirSesion, { recursive: true, force: true });
    });
    const lote = guardarLote(
      [
        busquedaVinted,
        makeListing({
          mercado: "vinted",
          id: "vi-1",
          url: "https://www.vinted.es/items/1-kindle",
          vistas: 0,
        }),
      ],
      { producto: "Kindle" },
    );
    assert.equal(lote.anuncios.length, 1);
    assert.equal(lote.anuncios[0].vistas, 0);
    assert.equal(lote.anuncios[0].favoritos, 14);
    assert.equal(lote.anuncios[0].promocionado, true);
  });
});
