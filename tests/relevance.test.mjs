import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
  analizarMercado,
  compararAnuncios,
  construirIndiceLote,
  construirIndiceParaLotes,
  construirRevisionAgente,
  deducirOrigen,
  detectarRuido,
  evaluarRelevancia,
  extraerGeneracion,
  filtrarLotes,
  guardarLote,
  limpiarSesion,
  ListingSchema,
  resolverReferencia,
  consultasDeLotes,
  obtenerLotes,
} from "../dist/core/index.js";
import {
  construirTareas,
  MERCADOS_REGISTRY,
  paginaRinde,
} from "../dist/markets/index.js";
import { SearchQuerySchema } from "../dist/core/index.js";

const nivel = (titulo, consulta) => evaluarRelevancia(titulo, [consulta]).nivel;

function anuncio(id, titulo, precio, extra = {}) {
  return ListingSchema.parse({
    mercado: "wallapop",
    id,
    url: `https://es.wallapop.com/item/x-${id}`,
    titulo,
    precio_eur: precio,
    ...extra,
  });
}

describe("relevancia (capa 1: filtro básico)", () => {
  it("descarta rellenos sin relación y acepta títulos traducidos", () => {
    const q = "HHKB Professional Hybrid Type-S";
    assert.equal(nivel("Máquina de musculación BH Fitness ProAction", q), "baja");
    assert.equal(nivel("Pala de Pádel Bullpadel Hack Hybrid", q), "baja");
    assert.equal(nivel("PFU HHKB Professional HYBRID Type-S PD-KB800BS", q), "alta");
    assert.equal(nivel("Teclado PFU HHKB Profesional HÍBRIDO Tipo-S Negro", q), "alta");
  });

  it("distingue modelos hermanos y variantes pegadas al modelo", () => {
    assert.equal(nivel("Roland TR-8 Rhythm Performer", "Roland TR-8S"), "baja");
    assert.equal(nivel("Roland TR 8S", "Roland TR-8S"), "alta");
    assert.equal(nivel("Boîte à rythme Roland TR8S", "Roland TR-8S"), "alta");
    assert.equal(nivel("Apple iPhone 13 Mini 128 GB", "iPhone 13 128GB"), "baja");
    assert.equal(nivel("iPhone 13 Pro Max 128Gb Sierra Blue", "iPhone 13 128GB"), "baja");
    assert.equal(nivel("iPhone 13 256GB azul", "iPhone 13 128GB"), "baja");
    assert.equal(nivel("iPhone 13 Rosa", "iPhone 13 128GB"), "alta");
    assert.equal(nivel("MacBook Air M2 16GB", "MacBook Air M1"), "baja");
    assert.equal(nivel("Aspirador Dyson V15 Detect", "Dyson V11"), "baja");
    assert.equal(nivel("Dyson V11 Absolute Pro", "Dyson V11"), "alta");
    assert.equal(nivel("RTX 3080Ti 12GB", "RTX 3080"), "baja");
    assert.equal(nivel("NVIDIA GeForce RTX 3070 Ti Founders Edition", "RTX 3080 Founders Edition"), "baja");
  });

  it("marca como dudosa lo que debe revisar el agente", () => {
    assert.equal(nivel("Fujifilm X100VI Negra", "Fujifilm X100V"), "dudosa");
    assert.equal(nivel("Teenage Engineering OP-1 Sampler", "Teenage Engineering OP-1 field"), "dudosa");
    assert.equal(nivel("MSI GeForce RTX 3080 10GB", "RTX 3080 Founders Edition 10GB"), "dudosa");
    assert.equal(nivel("Bicicleta Orbea Orca M30 Talla M (53)", "Orbea Orca talla 53"), "dudosa");
  });

  it("acepta sufijos regionales, compuestos y tallas", () => {
    assert.equal(nivel("Seiko SKX007K2 Diver", "Seiko SKX007"), "alta");
    assert.equal(nivel("Seiko SKX007J Japan", "Seiko SKX007"), "alta");
    assert.equal(nivel("Gameboy Color Pikachu", "Game Boy Color Pikachu"), "alta");
    assert.equal(nivel("Chaqueta Patagonia Retro X Negra Talla L", "Patagonia Retro-X talla M"), "baja");
    assert.equal(nivel("Bicicleta Retro Giant Track 90s", "Patagonia Retro-X talla M"), "baja");
    assert.equal(nivel("Patagonia Retro-X fleece talla M", "Patagonia Retro-X talla M"), "alta");
  });

  it("usa la mejor de varias consultas (traducciones)", () => {
    const r = evaluarRelevancia("Veste polaire Patagonia", [
      "chaqueta polar patagonia",
      "veste polaire patagonia",
    ]);
    assert.equal(r.nivel, "alta");
    assert.equal(r.consulta, "veste polaire patagonia");
  });

  it("extrae la generación declarada", () => {
    assert.equal(extraerGeneracion("Kindle Paperwhite 6ª Generación"), "6");
    assert.equal(extraerGeneracion("Kindle PaperWhite 10th Generation"), "10");
    assert.equal(extraerGeneracion("Amazon Kindle Paperwhite (11 Gen) 8GB"), "11");
    assert.equal(extraerGeneracion("Kindle paperwhite 7 generazione"), "7");
    assert.equal(extraerGeneracion("Kindle Paperwhite 16GB"), null);
  });
});

describe("analizarMercado con relevancia, generación y origen", () => {
  it("excluye no relevantes de la mediana y no les da posición de precio", () => {
    const lista = [
      anuncio("1", "Roland TR-8S", 500),
      anuncio("2", "Roland TR-8S caja de ritmos", 520),
      anuncio("3", "Roland TR-8S + decksaver", 550),
      anuncio("4", "Roland TR-8S como nueva", 560),
      anuncio("5", "Roland TR-8 Rhythm Performer", 300),
      anuncio("6", "Korg Electribe 2", 280),
    ];
    const a = analizarMercado(lista, { producto: "Roland TR-8S" });
    assert.equal(a.estadisticas.relevancia.baja, 2);
    assert.equal(a.estadisticas.base_mediana, "alta");
    assert.equal(a.estadisticas.mediana_eur, 535);
    assert.equal(a.anuncios.length, 4, "los no relevantes se ocultan por defecto");
    assert.ok(a.anuncios.every((x) => x.relevancia !== "baja"));
    assert.equal(a.muestra_no_relevantes.length, 2);

    const todos = analizarMercado(lista, { producto: "Roland TR-8S", ocultar_no_relevantes: false });
    const tr8 = todos.anuncios.find((x) => x.id === "5");
    assert.equal(tr8.desviacion_pct, null);
    assert.equal(tr8.percentil_precio, null);
  });

  it("compara cada generación con su propia mediana", () => {
    const lista = [
      anuncio("a", "Kindle Paperwhite 6ª generación", 45),
      anuncio("b", "Kindle Paperwhite 6ª generación", 55),
      anuncio("c", "Kindle Paperwhite 11ª generación", 100),
      anuncio("d", "Kindle Paperwhite 11ª generación", 110),
      anuncio("e", "Kindle Paperwhite 11ª generación", 120),
    ];
    const a = analizarMercado(lista, { producto: "Kindle Paperwhite" });
    assert.equal(a.estadisticas.generaciones.length, 2);
    const vieja = a.anuncios.find((x) => x.id === "a");
    assert.equal(vieja.desviacion_pct, -10, "un Kindle 6ª a 45 € se compara con los 6ª (50 €), no con los 11ª");
    assert.equal(vieja.percentil_precio, 0);
    assert.ok(a.estadisticas.avisos.some((t) => t.includes("generaciones")));
  });

  it("aceptados por el agente pasan a relevancia alta", () => {
    const lista = [anuncio("h", "LEGO Halcón Milenario UCS", 500)];
    const sin = analizarMercado(lista, { producto: "Lego 75192 Millennium Falcon" });
    assert.equal(sin.estadisticas.relevancia.baja + sin.estadisticas.relevancia.dudosa, 1);
    const con = analizarMercado(lista, {
      producto: "Lego 75192 Millennium Falcon",
      aceptados: new Set(["wallapop:h"]),
    });
    assert.equal(con.anuncios[0].relevancia, "alta");
    assert.equal(con.estadisticas.relevancia.aceptados_por_agente, 1);
    const rev = construirRevisionAgente(sin);
    assert.ok(rev.instrucciones.includes("aceptar_ids"));
  });

  it("resume por mercado y deja en el índice garantía y origen para que el agente elija", () => {
    const lista = [
      ListingSchema.parse({ mercado: "ebay", id: "1", url: "https://www.ebay.es/itm/100000001", titulo: "Roland TR-8S", precio_eur: 450, ubicacion: "Japón" }),
      anuncio("2", "Roland TR-8S", 500),
      ListingSchema.parse({ mercado: "cashconverters", id: "CC1", url: "https://www.cashconverters.es/es/es/segunda-mano/CC1.html", titulo: "caja ritmos roland tr-8s", precio_eur: 560, garantia: "3 años de garantía", ubicacion: "Madrid" }),
      anuncio("4", "Roland TR-8S como nueva", 590, { estado: "Como nuevo", vendedor_valoracion: 4.9, vendedor_opiniones: 40 }),
      anuncio("5", "Roland TR-8 Rhythm Performer", 300),
    ];
    const a = analizarMercado(lista, { producto: "Roland TR-8S" });
    assert.equal(a.alternativas, undefined, "sin finalistas precalculados: elige el agente");
    const indice = construirIndiceLote(lista, (x) => `${x.mercado}:${x.id}`, { consultas: ["Roland TR-8S"] });
    assert.ok(indice.lineas.some((l) => l.startsWith("ebay:1 | 450 | A+fueraUE |")));
    assert.ok(indice.lineas.some((l) => l.startsWith("cashconverters:CC1 | 560 | A+g |")));
    assert.ok(indice.lineas.some((l) => l.startsWith("wallapop:5 | 300 | B |")));
    const wallapop = a.resumen_por_mercado.find((m) => m.mercado === "wallapop");
    assert.equal(wallapop.anuncios, 2);
    assert.equal(wallapop.min_eur, 500);
  });

  it("deduce origen: fuera UE, UE, Canarias y España", () => {
    assert.equal(deducirOrigen({ mercado: "ebay", ubicacion: "Japón" }).origen, "fuera_ue");
    assert.equal(deducirOrigen({ mercado: "ebay", ubicacion: "Reino Unido" }).origen, "fuera_ue");
    assert.equal(deducirOrigen({ mercado: "ebay", ubicacion: "Alemania" }).origen, "ue");
    assert.equal(
      deducirOrigen({ mercado: "milanuncios", ubicacion: "Las Palmas de Gran Canaria" }).origen,
      "es_canarias",
    );
    assert.equal(deducirOrigen({ mercado: "milanuncios", ubicacion: "Sevilla" }).origen, "es");
    assert.equal(deducirOrigen({ mercado: "vinted", ubicacion: null }).origen, null);
  });
});

describe("ruido multilingüe (pista para el agente)", () => {
  it("detecta piezas y averías en otros idiomas", () => {
    assert.equal(detectarRuido("Aspirateur Dyson V11 en dysfonctionnement", "Dyson V11").es_ruido, true);
    assert.equal(detectarRuido("Cepillo alfombras Dyson V11", "Dyson V11").es_ruido, true);
    assert.equal(detectarRuido("Bloc moteur Dyson V11 original", "Dyson V11").es_ruido, true);
    assert.equal(detectarRuido("Bracciale seiko skx007", "Seiko SKX007").es_ruido, true);
    assert.equal(detectarRuido("Coque iPhone 13", "iPhone 13").es_ruido, true);
    assert.equal(detectarRuido("Bicicleta Orbea Orca cuadro carbono", "Orbea Orca").es_ruido, false);
    assert.equal(detectarRuido("Cuadro Orbea Orca frame set", "Orbea Orca").es_ruido, true);
    assert.equal(detectarRuido("Switch OLED come nuova + custodia", "Switch OLED").es_ruido, false);
    assert.equal(detectarRuido("Reloj pulsera hombre seiko 5", "Seiko 5").es_ruido, false);
  });
});

describe("profundidad, Milanuncios y comparar", () => {
  it("Milanuncios aplica precio y orden en la URL", () => {
    const url = MERCADOS_REGISTRY.milanuncios.construirUrlBusqueda({
      producto: "Kindle Paperwhite",
      precio_min_eur: 45,
      precio_max_eur: 120,
      orden: "baratos",
    });
    assert.equal(
      url,
      "https://www.milanuncios.com/anuncios/kindle-paperwhite.htm?desde=45&hasta=120&orden=baratos",
    );
  });

  it("pagina Vinted, eBay y Cash Converters por URL", () => {
    const q = { producto: "switch oled" };
    assert.ok(MERCADOS_REGISTRY.vinted.construirUrlBusqueda(q, { pagina: 3 }).includes("page=3"));
    const ebay = MERCADOS_REGISTRY.ebay.construirUrlBusqueda(q, { pagina: 2, tamano: 150 });
    assert.ok(ebay.includes("_pgn=2") && ebay.includes("_ipg=240"));
    const cc = MERCADOS_REGISTRY.cashconverters.construirUrlBusqueda(q, { pagina: 2, tamano: 60 });
    assert.ok(cc.includes("start=60") && cc.includes("sz=60"));
  });

  it("profundidad: auto por defecto y valores antiguos mapeados", () => {
    assert.equal(SearchQuerySchema.parse({ producto: "x" }).profundidad, "auto");
    assert.equal(SearchQuerySchema.parse({ producto: "x", profundidad: "rapida" }).profundidad, "auto");
    assert.equal(SearchQuerySchema.parse({ producto: "x", profundidad: "normal" }).profundidad, "auto");
    assert.equal(SearchQuerySchema.parse({ producto: "x", profundidad: "profunda" }).profundidad, "maxima");
  });

  it("modo auto: solo sigue si la página aporta anuncios relevantes", () => {
    const control = {
      adaptativo: true,
      esRelevante: (t) => /tr-8s/i.test(t),
      minimoRelevantes: 5,
      proporcionMinima: 0.3,
    };
    const buenos = Array.from({ length: 8 }, (_, i) => ({ titulo: `Roland TR-8S ${i}` }));
    const malos = Array.from({ length: 30 }, (_, i) => ({ titulo: `Pala de pádel ${i}` }));
    assert.equal(paginaRinde(control, buenos), true);
    assert.equal(paginaRinde(control, [...buenos.slice(0, 3), ...malos]), false);
    assert.equal(paginaRinde(control, [...buenos, ...malos.slice(0, 10)]), true);
    assert.equal(paginaRinde(undefined, malos), true, "sin control: sigue mientras haya nuevos");
  });

  it("planifica pasadas: las extra son condicionales", () => {
    const base = { producto: "Roland TR-8S", precio_min_eur: 300, precio_max_eur: 800 };
    const auto = construirTareas(SearchQuerySchema.parse(base), "wallapop", 150);
    assert.equal(auto[0].etiqueta, "principal");
    assert.ok(!auto[0].condicional);
    assert.ok(auto.slice(1).every((t) => t.condicional), "orden y franjas dependen del rendimiento");
    const profunda = construirTareas(
      SearchQuerySchema.parse({
        ...base,
        profundidad: "profunda",
        consultas_alternativas: ["Roland TR8S boîte à rythmes"],
      }),
      "wallapop",
      150,
    );
    const etiquetas = profunda.map((t) => t.etiqueta);
    assert.ok(etiquetas.includes("orden:baratos"));
    assert.ok(etiquetas.includes("orden:recientes"));
    assert.equal(etiquetas.filter((e) => e.startsWith("franja:")).length, 3);
    assert.ok(!etiquetas.some((e) => e.startsWith("consulta:")), "alternativas solo en vinted/ebay");
    const vinted = construirTareas(
      SearchQuerySchema.parse({ ...base, profundidad: "profunda", consultas_alternativas: ["TR8S"] }),
      "vinted",
      150,
    );
    assert.ok(vinted.some((t) => t.etiqueta === "consulta:TR8S"));
    const ebayDefecto = construirTareas(
      SearchQuerySchema.parse({ ...base, profundidad: "profunda", consultas_alternativas: ["TR8S"] }),
      "ebay",
      150,
    );
    assert.equal(ebayDefecto.length, 1, "eBay: 1 sola petición por búsqueda por defecto");
    const ebayPedido = construirTareas(
      SearchQuerySchema.parse({
        ...base,
        profundidad: "profunda",
        consultas_alternativas: ["TR8S"],
        mercados_alternativas: ["vinted", "ebay"],
      }),
      "ebay",
      150,
    );
    assert.ok(ebayPedido.some((t) => t.etiqueta === "consulta:TR8S"));
    assert.equal(vinted[0].paginas, 4);
    const milanuncios = construirTareas(SearchQuerySchema.parse({ ...base, profundidad: "profunda" }), "milanuncios", 150);
    assert.equal(milanuncios.length, 1);
  });

  it("comparar confirma 0 € de comisión en CC/eBay/Milanuncios y envío gratis CC >= 50 €", () => {
    const r = compararAnuncios({
      presupuesto_eur: 100,
      anuncios: [
        { url: "https://www.cashconverters.es/es/es/segunda-mano/CC005_E998391_0.html", precio_eur: 76.45 },
      ],
    });
    assert.equal(r.anuncios[0].coste_total_eur, 76.45);
    assert.equal(r.anuncios[0].estado_presupuesto, "dentro");
  });
});

describe("sesión: aceptar_ids y relevancia_minima", () => {
  let tmp;
  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mercadillo-rel-"));
    process.env.MERCADILLO_SESSION_FILE = path.join(tmp, "sesion.json");
    limpiarSesion();
  });
  afterEach(() => {
    delete process.env.MERCADILLO_SESSION_FILE;
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it("filtra por relevancia y recuerda lo que acepta el agente", () => {
    const lote = guardarLote(
      [
        anuncio("1", "Roland TR-8S", 500),
        anuncio("2", "Roland TR-8 Rhythm Performer", 300),
        anuncio("3", "Rolland drum machine 8S", 450),
      ],
      { producto: "Roland TR-8S" },
    );
    const def = filtrarLotes({ busqueda_ids: [lote.id] });
    assert.equal(def.total_despues, 1);
    assert.equal(def.ocultos_por_relevancia, 2);

    const conAceptado = filtrarLotes({ busqueda_ids: [lote.id], aceptar_ids: ["wallapop:3"] });
    assert.equal(conAceptado.total_despues, 2);

    const todo = filtrarLotes({ busqueda_ids: [lote.id], relevancia_minima: "baja" });
    assert.equal(todo.total_despues, 3);
  });
});

describe("criterios_relevancia (reglas del agente)", () => {
  const conCriterios = (titulo, criterios) => evaluarRelevancia(titulo, [criterios]);

  it("aplica modelos y detecta códigos hermanos sin listas fijas", () => {
    const c = { marcas: ["fujifilm"], modelos: ["x100v"] };
    assert.equal(conCriterios("Fujifilm X100V plata", c).nivel, "alta");
    assert.equal(conCriterios("Fuji X 100 V con caja", c).nivel, "alta");
    assert.equal(conCriterios("Fujifilm X100F", c).nivel, "baja");
    assert.equal(conCriterios("Fujifilm X100VI", c).nivel, "dudosa");
    const excl = { ...c, variantes_excluidas: ["x100vi"] };
    assert.equal(conCriterios("Fujifilm X100VI", excl).nivel, "baja");
    assert.match(conCriterios("Fujifilm X100VI", excl).motivos.join(" "), /variante excluida/);
  });

  it("Sony A7 III: alternativas del agente recuperan «A7III» y excluyen la A7R III", () => {
    const c = {
      marcas: ["sony"],
      modelos: ["a7 iii|a7iii|a7m3|alpha 7 iii|ilce-7m3"],
      variantes_excluidas: ["a7r|a7s|a7c|a7 iv|a7iv|a7 ii|a7ii"],
    };
    // Casos reales: el filtro automático marcaba «A7III» como baja y la A7R III como alta.
    assert.equal(evaluarRelevancia("Cámara Sony A7III", ["Sony A7 III"]).nivel, "baja");
    assert.equal(conCriterios("Cámara Sony A7III", c).nivel, "alta");
    assert.equal(conCriterios("Cámara Sony Alpha 7 III (A7III)", c).nivel, "alta");
    assert.equal(conCriterios("Sony A7R III 42,4 MP + grip", c).nivel, "baja");
    assert.equal(conCriterios("Sony A7 II + Tamron 28-75mm", c).nivel, "baja");
    assert.equal(conCriterios("Sony A9 (alpha 9) con 12.000 scatti", c).nivel, "baja");
    // Mismo número con sufijo que acaba en el pedido: lo decide el agente.
    assert.equal(conCriterios("Sony Alpha7 mkIII solo corpo", c).nivel, "dudosa");
  });

  it("variantes excluidas y obligatorias deciden lo que una lista fija no sabe", () => {
    const switchOled = {
      palabras_clave: ["switch"],
      obligatorias: ["oled"],
      variantes_excluidas: ["lite"],
    };
    assert.equal(conCriterios("Nintendo Switch OLED blanca", switchOled).nivel, "alta");
    assert.equal(conCriterios("Nintendo Switch modelo V2", switchOled).nivel, "baja");
    assert.equal(conCriterios("Switch Lite OLED turquesa", switchOled).nivel, "baja");
    // «Signature» no está en ninguna lista fija: solo lo excluye el agente.
    const kindle = {
      palabras_clave: ["kindle", "paperwhite"],
      generacion: 11,
      variantes_excluidas: ["signature"],
    };
    assert.equal(conCriterios("Kindle Paperwhite 11ª generación 16GB", kindle).nivel, "alta");
    assert.equal(conCriterios("Kindle Paperwhite Signature Edition", kindle).nivel, "baja");
    assert.equal(conCriterios("Kindle Paperwhite 10 gen", kindle).nivel, "baja");
    assert.equal(evaluarRelevancia("Kindle Paperwhite Signature Edition", ["kindle paperwhite"]).nivel, "alta");
  });

  it("palabras clave con alternativas «|» cubren traducciones", () => {
    const c = { marcas: ["patagonia"], palabras_clave: ["polar|polaire|fleece|pile", "retro-x|retro x"] };
    assert.equal(conCriterios("Veste polaire Patagonia Retro-X", c).nivel, "alta");
    assert.equal(conCriterios("Patagonia Retro X fleece jacket", c).nivel, "alta");
    assert.equal(conCriterios("Patagonia Retro-X chaleco", c).nivel, "dudosa");
    assert.equal(conCriterios("Chaqueta Patagonia Torrentshell", c).nivel, "baja");
  });

  it("capacidad y talla declaradas distintas bajan a baja", () => {
    const c = { palabras_clave: ["iphone"], modelos: ["13"], capacidad: "128GB", variantes_excluidas: ["pro", "mini"] };
    assert.equal(conCriterios("iPhone 13 128 GB azul", c).nivel, "alta");
    assert.equal(conCriterios("iPhone 13 256GB", c).nivel, "baja");
    assert.equal(conCriterios("iPhone 13 Pro 128GB", c).nivel, "baja");
    const t = { palabras_clave: ["chaqueta", "patagonia"], talla: "M" };
    assert.equal(conCriterios("Chaqueta Patagonia talla L", t).nivel, "baja");
    assert.equal(conCriterios("Chaqueta Patagonia talla medium", t).nivel, "alta");
  });

  it("valida el esquema: exige al menos una regla positiva", () => {
    assert.throws(() =>
      SearchQuerySchema.parse({ producto: "x", criterios_relevancia: { variantes_excluidas: ["lite"] } }),
    );
    assert.throws(() =>
      SearchQuerySchema.parse({ producto: "x", criterios_relevancia: { modelos: ["a"], capacidad: "mucha" } }),
    );
    const ok = SearchQuerySchema.parse({ producto: "x", criterios_relevancia: { modelos: ["a1"] } });
    assert.deepEqual(ok.criterios_relevancia, { modelos: ["a1"] });
  });

  it("analizarMercado usa los criterios y no deja que `producto` rescate excluidos", () => {
    const anuncios = [
      anuncio("1", "Kindle Paperwhite 11ª gen", 100),
      anuncio("2", "Kindle Paperwhite 11ª gen", 110),
      anuncio("3", "Kindle Paperwhite 11ª gen", 105),
      anuncio("4", "Kindle Paperwhite Signature Edition 11 gen", 150),
    ];
    const r = analizarMercado(anuncios, {
      producto: "Kindle Paperwhite",
      consultas: [{ palabras_clave: ["kindle", "paperwhite"], variantes_excluidas: ["signature"] }],
    });
    assert.equal(r.anuncios.length, 3);
    assert.equal(r.estadisticas.mediana_eur, 105);
    const rev = construirRevisionAgente(r);
    assert.match(rev.instrucciones, /criterios_relevancia/);
  });
});

describe("sesión: criterios_relevancia en lotes y filtrar", () => {
  let tmp;
  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mercadillo-crit-"));
    process.env.MERCADILLO_SESSION_FILE = path.join(tmp, "sesion.json");
    limpiarSesion();
  });
  afterEach(() => {
    delete process.env.MERCADILLO_SESSION_FILE;
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it("usa los criterios guardados en el lote y permite sustituirlos al filtrar", () => {
    const lote = guardarLote(
      [
        anuncio("1", "Nintendo Switch OLED", 250),
        anuncio("2", "Nintendo Switch Lite", 120),
        anuncio("3", "Nintendo Switch V2", 180),
      ],
      {
        producto: "Nintendo Switch",
        consulta: {
          producto: "Nintendo Switch",
          criterios_relevancia: { palabras_clave: ["switch"], obligatorias: ["oled"] },
        },
      },
    );
    const conLote = filtrarLotes({ busqueda_ids: [lote.id] });
    assert.deepEqual(conLote.anuncios.map((a) => a.id), ["1"]);

    const sustituidos = filtrarLotes({
      busqueda_ids: [lote.id],
      criterios_relevancia: { palabras_clave: ["switch"], variantes_excluidas: ["lite"] },
    });
    assert.deepEqual(sustituidos.anuncios.map((a) => a.id).sort(), ["1", "3"]);
  });
});

describe("índice compacto del lote (el agente ve todo)", () => {
  let tmp;
  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mercadillo-ind-"));
    process.env.MERCADILLO_SESSION_FILE = path.join(tmp, "sesion.json");
    limpiarSesion();
  });
  afterEach(() => {
    delete process.env.MERCADILLO_SESSION_FILE;
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  const loteSwitch = () =>
    guardarLote(
      [
        anuncio("1", "Nintendo Switch OLED", 250),
        anuncio("2", "vendo switch 1 no oled", 120),
        anuncio("3", "Nintendo Switch Lite", 110),
        anuncio("4", "Nintendo Switch OLED", 250),
        anuncio("5", "Funda Nintendo Switch OLED", 15),
      ],
      { producto: "Nintendo Switch OLED" },
    );

  it("lista todos los niveles con refs cortas, agrupa idénticos y ordena A → D → B", () => {
    const lote = loteSwitch();
    const indice = construirIndiceParaLotes(
      lote.anuncios,
      [lote],
      { producto: "Nintendo Switch OLED", consultas: ["Nintendo Switch OLED"] },
      600,
    );
    assert.equal(indice.total_anuncios, 5);
    assert.deepEqual(indice.por_nivel, { alta: 4, dudosa: 0, baja: 1 });
    assert.equal(indice.lineas.length, 4, "los dos «Nintendo Switch OLED» a 250 € van en una línea");
    assert.ok(indice.lineas.includes("b1.0,b1.3 | 250 | A | wa | - | - | Nintendo Switch OLED"));
    assert.ok(indice.lineas.some((l) => l.startsWith("b1.4 | 15 | A+r |")), "marca posible accesorio");
    assert.match(indice.lineas.at(-1), /^b1\.2 \| 110 \| B \|/);
  });

  it("recorta por tamaño muestreando cada nivel sin perderlo", () => {
    const anuncios = Array.from({ length: 50 }, (_, i) =>
      anuncio(String(i), i < 45 ? `Roland TR-8S unidad ${i}` : `Roland TR-8 ${i}`, 300 + i),
    );
    const indice = construirIndiceLote(anuncios, (a) => a.id, { consultas: ["Roland TR-8S"] }, 10);
    assert.equal(indice.lineas.length + indice.lineas_omitidas, 50);
    assert.ok(indice.lineas.length <= 10);
    assert.ok(indice.lineas.some((l) => l.includes("| B |")), "la B sigue representada");
    assert.ok(indice.lineas[0].startsWith("0 |"), "incluye el más barato de la A");
  });

  it("las refs funcionan en aceptar_ids/descartar_ids e inspeccionar", async () => {
    const lote = loteSwitch();
    assert.equal(resolverReferencia(`${lote.id}.1`).titulo, "vendo switch 1 no oled");
    assert.equal(resolverReferencia("b99.0"), null);

    const r = filtrarLotes({
      busqueda_ids: [lote.id],
      aceptar_ids: [`${lote.id}.2`],
      descartar_ids: [`${lote.id}.1`],
    });
    const ids = r.anuncios.map((a) => a.id).sort();
    assert.ok(ids.includes("3"), "la Lite aceptada por ref entra");
    assert.ok(!ids.includes("2"), "el «no oled» descartado por ref sale");
    assert.ok(r.candidatos_indice.some((a) => a.id === "3"));

    const { inspeccionarAnuncio } = await import("../dist/markets/index.js");
    const ins = await inspeccionarAnuncio({ url: "b99.0" });
    assert.equal(ins.estado, "error");
    assert.match(ins.error, /no está en la sesión/);
  });

  it("revision_agente incluye el índice y pide leerlo", () => {
    const lote = loteSwitch();
    const opts = { producto: "Nintendo Switch OLED", consultas: ["Nintendo Switch OLED"] };
    const indice = construirIndiceParaLotes(lote.anuncios, [lote], opts, 600);
    const rev = construirRevisionAgente(analizarMercado(lote.anuncios, opts), 30, indice);
    assert.equal(rev.indice_lote, indice);
    assert.match(rev.instrucciones, /indice_lote/);
    assert.equal(construirIndiceParaLotes(lote.anuncios, [lote], opts, 0), undefined);
  });
});

describe("la decisión del agente manda sobre el detector de accesorios", () => {
  it("aceptar un anuncio anula su marca de posible ruido", () => {
    const anuncios = [
      anuncio("1", "Cuerpo motor Dyson V11", 200),
      anuncio("2", "Dyson V11 Absolute", 250),
      anuncio("3", "Dyson V11 Absolute", 260),
      anuncio("4", "Dyson V11 Absolute", 270),
    ];
    const opts = { producto: "Dyson V11", consultas: ["Dyson V11"] };
    const sin = analizarMercado(anuncios, opts);
    assert.equal(sin.anuncios.find((a) => a.id === "1").posible_ruido, true);
    const con = analizarMercado(anuncios, { ...opts, aceptados: new Set(["wallapop:1"]) });
    assert.equal(con.anuncios.find((a) => a.id === "1").posible_ruido, false);
    assert.equal(con.estadisticas.muestra_valida, 4);
  });
});

describe("precios: datos en lugar de veredicto", () => {
  it("precios_a_verificar explica la posición y los precios repetidos", () => {
    const lista = [
      ...Array.from({ length: 6 }, (_, i) => anuncio(`r${i}`, "Nintendo Switch OLED", 120)),
      ...Array.from({ length: 10 }, (_, i) => anuncio(`n${i}`, "Nintendo Switch OLED", 190 + i * 5)),
    ];
    const a = analizarMercado(lista, { producto: "Nintendo Switch OLED" });
    const r0 = a.anuncios.find((x) => x.id === "r0");
    assert.equal(r0.mismo_precio, 6);
    assert.equal(r0.percentil_precio, 0);
    const rev = construirRevisionAgente(a);
    const v = rev.precios_a_verificar.find((x) => x.clave === "wallapop:r0");
    assert.ok(v, "un -30 % se marca para inspeccionar");
    assert.ok(v.motivos.some((m) => /6 anuncios exactamente a 120 €, el mínimo/.test(m)));
    // Un precio redondo repetido que no es el mínimo no se presenta como sospechoso.
    const lista2 = [
      anuncio("x", "Nintendo Switch OLED", 100),
      ...Array.from({ length: 6 }, (_, i) => anuncio(`s${i}`, "Nintendo Switch OLED", 130)),
      ...Array.from({ length: 10 }, (_, i) => anuncio(`m${i}`, "Nintendo Switch OLED", 190 + i * 5)),
    ];
    const rev2 = construirRevisionAgente(analizarMercado(lista2, { producto: "Nintendo Switch OLED" }));
    const s0 = rev2.precios_a_verificar.find((x) => x.clave === "wallapop:s0");
    assert.ok(!s0 || !s0.motivos.some((m) => /exactamente/.test(m)));
    assert.ok(!JSON.stringify(rev).includes("chollo"), "ningún veredicto de chollo");
  });

  it("el índice compacto muestra el estado declarado", () => {
    const lista = [
      anuncio("1", "Nintendo Switch OLED", 200, { mercado: "vinted", url: "https://www.vinted.es/items/1", estado: "Satisfactorio" }),
    ];
    const indice = construirIndiceLote(lista, (x) => x.id, { consultas: ["Nintendo Switch OLED"] });
    assert.equal(indice.lineas[0], "1 | 200 | A | vi | Satisfactorio | - | Nintendo Switch OLED");
  });
});

describe("origen: solo lo que dice la ubicación", () => {
  it("no adivina el país por el idioma del título ni da Canarias por hecho", () => {
    assert.deepEqual(deducirOrigen({ mercado: "vinted", ubicacion: null, titulo: "Veste polaire neuve taille M" }), {
      origen: null,
      alerta: null,
    });
    const w = deducirOrigen({ mercado: "wallapop", ubicacion: null, titulo: "Switch OLED envío a Tenerife" });
    assert.equal(w.origen, null);
    assert.match(w.alerta, /menciona «tenerife»/);
    assert.equal(deducirOrigen({ mercado: "ebay", ubicacion: "Francia" }).origen, "ue");
  });
});

describe("mediana: el stock de una misma cadena cuenta una vez", () => {
  it("agrupa las unidades idénticas de Cash Converters y da también la mediana sin agrupar", () => {
    const cc = (id, precio) =>
      ListingSchema.parse({
        mercado: "cashconverters",
        id,
        url: `https://www.cashconverters.es/es/es/segunda-mano/${id}.html`,
        titulo: "nintendo switch oled",
        precio_eur: precio,
      });
    const lista = [
      ...Array.from({ length: 8 }, (_, i) => cc(`CC${i}`, 196.95)),
      anuncio("1", "Nintendo Switch OLED", 180),
      anuncio("2", "Nintendo Switch OLED", 200),
      anuncio("3", "Nintendo Switch OLED", 210),
      anuncio("4", "Nintendo Switch OLED", 220),
      // Mismo título y precio en Wallapop: personas distintas, no se agrupan.
      anuncio("5", "Nintendo Switch OLED", 230),
      anuncio("6", "Nintendo Switch OLED", 230),
    ];
    const a = analizarMercado(lista, { producto: "Nintendo Switch OLED" });
    const e = a.estadisticas;
    assert.equal(e.muestra_valida, 7, "8 unidades de la cadena = 1 oferta; las 2 de Wallapop a 230 € cuentan");
    assert.equal(e.muestra_sin_agrupar, 14);
    assert.equal(e.anuncios_agrupados, 7);
    assert.equal(e.mediana_eur, 210);
    assert.equal(e.mediana_sin_agrupar_eur, 196.95, "sin agrupar, la tarifa de la cadena fija la mediana");
    assert.ok(e.avisos.some((t) => t.includes("Cash Converters es una cadena")));
    assert.equal(a.anuncios.filter((x) => x.mercado === "cashconverters").length, 8, "todas las unidades se siguen listando");
  });
});

describe("fallos de la prueba completa con agentes", () => {
  it("modelos es una lista de alternativas: basta con que aparezca una", () => {
    const c = { marcas: ["sony"], modelos: ["a7 iii", "a7iii", "a7 mark iii", "ilce-7m3", "alpha 7 iii", "a7m3"] };
    for (const t of ["Sony A7 III", "Cámara Sony A7III", "Sony Alpha 7 III body", "Sony ILCE-7M3"]) {
      assert.equal(evaluarRelevancia(t, [c]).nivel, "alta", t);
    }
    assert.equal(evaluarRelevancia("Sony A7R III", [{ ...c, variantes_excluidas: ["a7r"] }]).nivel, "baja");
    assert.equal(evaluarRelevancia("Sony A6400", [c]).nivel, "baja");
  });

  it("avisa cuando los criterios no aceptan casi nada", () => {
    const lista = Array.from({ length: 12 }, (_, i) => anuncio(String(i), `Sony A7 III unidad ${i}`, 700 + i));
    const a = analizarMercado(lista, { producto: "Sony A7 III", consultas: [{ modelos: ["x100v"] }] });
    assert.ok(a.estadisticas.avisos.some((t) => /Tus criterios solo aceptan 0 de 12/.test(t)));
  });

  it("el índice acorta las refs de grupos grandes y muestra la ubicación", () => {
    const cc = (id, ubicacion) =>
      ListingSchema.parse({
        mercado: "cashconverters", id, url: `https://www.cashconverters.es/es/es/segunda-mano/${id}.html`,
        titulo: "nintendo switch oled", precio_eur: 196.95, estado: "Usado", ubicacion,
      });
    const lista = [cc("A", "Madrid"), cc("B", "Leganés"), cc("C", "Madrid"), cc("D", "Málaga"), cc("E", "Madrid"), cc("F", "Parla")];
    const indice = construirIndiceLote(lista, (x) => x.id, { consultas: ["nintendo switch oled"] });
    assert.equal(indice.lineas[0], "A,B,C +3 | 196.95 | A+g | cc | Usado | Leganés, Madrid, Málaga, Parla | nintendo switch oled");
    const uno = construirIndiceLote([cc("Z", "Parla")], (x) => x.id, { consultas: ["nintendo switch oled"] });
    assert.equal(uno.lineas[0], "Z | 196.95 | A+g | cc | Usado | Parla | nintendo switch oled");
  });
});

describe("términos de los criterios: palabras completas con plural", () => {
  it("«placa» excluye «Placas» y «niño» excluye «Niños», sin confundir «a7 ii» con «a7 iii»", () => {
    const c = { palabras_clave: ["switch"], obligatorias: ["oled"], variantes_excluidas: ["placa", "niño"] };
    assert.equal(evaluarRelevancia("2 Placas Base Nintendo Switch OLED", [c]).nivel, "baja");
    assert.equal(evaluarRelevancia("Switch OLED edición Niños", [c]).nivel, "baja");
    assert.equal(evaluarRelevancia("Nintendo Switch OLED", [c]).nivel, "alta");
    const s = { modelos: ["a7 iii"], variantes_excluidas: ["a7 ii"] };
    assert.equal(evaluarRelevancia("Sony A7 III", [s]).nivel, "alta");
    assert.equal(evaluarRelevancia("Sony A7 II", [s]).nivel, "baja");
  });
});

describe("índice: solo venta en persona", () => {
  it("marca +mano los anuncios de Wallapop sin envío", () => {
    const enMano = anuncio("1", "Nintendo Switch OLED", 150, { envio_disponible: false });
    const conEnvio = anuncio("2", "Nintendo Switch OLED", 160, { envio_disponible: true });
    const indice = construirIndiceLote([enMano, conEnvio], (x) => x.id, { consultas: ["Nintendo Switch OLED"] });
    assert.ok(indice.lineas.some((l) => l.startsWith("1 | 150 | A+mano |")));
    assert.ok(indice.lineas.some((l) => l.startsWith("2 | 160 | A |")));
  });
});

describe("filtrar: orden y alcance del índice", () => {
  let tmp;
  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mercadillo-ord-"));
    process.env.MERCADILLO_SESSION_FILE = path.join(tmp, "sesion.json");
    limpiarSesion();
  });
  afterEach(() => {
    delete process.env.MERCADILLO_SESSION_FILE;
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it("el índice de filtrar dice que cubre los anuncios filtrados", () => {
    const lote = guardarLote([anuncio("1", "Roland TR-8S", 500), anuncio("2", "Roland TR-8S", 450)], { producto: "Roland TR-8S" });
    const ind = construirIndiceParaLotes(lote.anuncios, [lote], { consultas: ["Roland TR-8S"] }, 100, "anuncios que pasan tus filtros");
    assert.equal(ind.alcance, "anuncios que pasan tus filtros");
    assert.equal(construirIndiceParaLotes(lote.anuncios, [lote], { consultas: ["Roland TR-8S"] }, 100).alcance, "lote completo");
  });
});

describe("tercera prueba con agentes Haiku", () => {
  let tmp;
  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mercadillo-e2e3-"));
    process.env.MERCADILLO_SESSION_FILE = path.join(tmp, "sesion.json");
    limpiarSesion();
  });
  afterEach(() => {
    delete process.env.MERCADILLO_SESSION_FILE;
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it("«solo cuerpo» no es un accesorio; «cuerpo motor» sí", () => {
    assert.equal(detectarRuido("Sony A7 III solo cuerpo", "Sony A7 III").es_ruido, false);
    assert.equal(detectarRuido("Cuerpo Sony A7 III", "Sony A7 III").es_ruido, false);
    assert.equal(detectarRuido("sony alpha A7 iii solo corpo", "Sony A7 III").es_ruido, false);
    assert.equal(detectarRuido("Cuerpo motor Dyson V11", "Dyson V11").es_ruido, true);
  });

  it("los criterios corregidos en filtrar se guardan en el lote", () => {
    const lote = guardarLote([anuncio("1", "Sony Alpha 7 III", 700)], {
      producto: "Sony A7 III",
      consulta: { producto: "Sony A7 III", criterios_relevancia: { modelos: ["a7 iii"] } },
    });
    const nuevos = { modelos: ["a7 iii", "alpha 7 iii"] };
    filtrarLotes({ busqueda_ids: [lote.id], criterios_relevancia: nuevos });
    const consultas = consultasDeLotes(obtenerLotes([lote.id]).lotes);
    assert.deepEqual(consultas, [nuevos]);
  });
});
