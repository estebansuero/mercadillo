import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  analizarMercado,
  calcularCosteEfectivo,
  comisionMilanunciosExpress,
  compararAnuncios,
  construirIndiceLote,
  construirRevisionAgente,
  esSubasta,
  estimarCostePlataforma,
  rangoBusquedaDeLotes,
  seleccionarMejoresCandidatos,
  textoIndicaSubasta,
} from "../dist/core/index.js";
import { detectarSubastaEbay } from "../dist/browser/system-browser.js";

let contador = 0;
function anuncio(overrides = {}) {
  contador += 1;
  const mercado = overrides.mercado ?? "wallapop";
  const urls = {
    wallapop: `https://es.wallapop.com/item/kindle-paperwhite-${contador}`,
    milanuncios: `https://www.milanuncios.com/ebooks/kindle-paperwhite-${500000 + contador}.htm`,
    ebay: `https://www.ebay.es/itm/${100000000000 + contador}`,
    cashconverters: `https://www.cashconverters.es/es/es/segunda-mano/CC${contador}.html`,
    vinted: `https://www.vinted.es/items/${contador}-kindle`,
  };
  return {
    mercado,
    id: `id-${contador}`,
    url: urls[mercado],
    titulo: "Kindle Paperwhite 16GB negro",
    precio_eur: 100,
    envio_eur: null,
    comisiones_eur: null,
    envio_disponible: true,
    estado: null,
    ubicacion: null,
    fecha_publicacion: null,
    vendedor: null,
    descripcion: null,
    imagen_url: null,
    imagenes: [],
    reservado: false,
    vendedor_valoracion: null,
    vendedor_opiniones: null,
    garantia: null,
    fuente_datos: "manual",
    ...overrides,
  };
}

describe("Milanuncios Express: comisión oficial al comprador", () => {
  it("7 % + 0,10 € con mínimo 1,70 € y máximo 30 € (en céntimos)", () => {
    assert.equal(comisionMilanunciosExpress(10), 1.7);
    assert.equal(comisionMilanunciosExpress(180), 12.7);
    assert.equal(comisionMilanunciosExpress(500), 30);
    assert.equal(comisionMilanunciosExpress(0), 0);
    // Justo en los bordes: 22,86 € → 1,70 €; 427,15 € → 30,00 €.
    assert.equal(comisionMilanunciosExpress(22.86), 1.7);
    assert.equal(comisionMilanunciosExpress(90), 6.4);
    assert.equal(comisionMilanunciosExpress(1000), 30);
  });

  it("estimarCostePlataforma en envío aplica Express y en recogida 0 €", () => {
    const e180 = estimarCostePlataforma("milanuncios", 180, "envio");
    assert.equal(e180.comisiones_estimadas_eur, 12.7);
    assert.equal(e180.sobrecoste_plataforma_estimado_eur, 12.7);
    assert.equal(e180.coste_articulo_mas_comision_eur, 192.7);
    assert.equal(e180.envio_eur, null);
    assert.equal(e180.envio_pendiente_confirmar, true);
    assert.equal(e180.estimado, true);
    assert.match(e180.nota, /Milanuncios Express/);

    assert.equal(estimarCostePlataforma("milanuncios", 10, "envio").comisiones_estimadas_eur, 1.7);
    assert.equal(estimarCostePlataforma("milanuncios", 500, "envio").comisiones_estimadas_eur, 30);
    assert.equal(estimarCostePlataforma("milanuncios", 0, "envio").comisiones_estimadas_eur, 0);
    assert.equal(estimarCostePlataforma("milanuncios", null, "envio").comisiones_estimadas_eur, null);

    const rec = estimarCostePlataforma("milanuncios", 180, "recogida");
    assert.equal(rec.comisiones_estimadas_eur, 0);
    assert.equal(rec.envio_eur, 0);
    assert.equal(rec.estimado, false);
    assert.equal(rec.total_estimado_eur, 180);
  });

  it("calcularCosteEfectivo: sin envío disponible no hay comisión; con comisión confirmada se respeta", () => {
    const enMano = calcularCosteEfectivo(
      { mercado: "milanuncios", precio_eur: 180, envio_disponible: false },
      "envio",
    );
    assert.equal(enMano.comisiones_eur, 0);
    assert.equal(enMano.envio_eur, 0);
    assert.equal(enMano.coste_estimado_eur, 180);

    const conEnvio = calcularCosteEfectivo({ mercado: "milanuncios", precio_eur: 180 }, "envio");
    assert.equal(conEnvio.comisiones_eur, 12.7);
    assert.equal(conEnvio.coste_articulo_mas_comision_eur, 192.7);
    assert.equal(conEnvio.coste_estimado_eur, null);

    const confirmada = calcularCosteEfectivo(
      { mercado: "milanuncios", precio_eur: 180, comisiones_eur: 0, envio_eur: 4 },
      "envio",
    );
    assert.equal(confirmada.comisiones_eur, 0);
    assert.equal(confirmada.coste_estimado_eur, 184);
  });

  it("compararAnuncios ya no da 0 € de comisión a Milanuncios con envío", () => {
    const url = "https://www.milanuncios.com/ebooks/kindle-paperwhite-512345678.htm";
    const envio = compararAnuncios({ anuncios: [{ url, precio_eur: 180 }], presupuesto_eur: 190 });
    const a = envio.anuncios[0];
    assert.equal(a.mercado, "milanuncios");
    assert.equal(a.comisiones_eur, null);
    assert.equal(a.comisiones_estimadas_eur, 12.7);
    assert.equal(a.coste_con_comision_estimada_eur, 192.7);
    assert.equal(a.estado_presupuesto_estimado, "fuera");

    const confirmado = compararAnuncios({
      anuncios: [{ url, precio_eur: 180, comisiones_eur: 0, envio_eur: 5 }],
    });
    assert.equal(confirmado.anuncios[0].comisiones_eur, 0);
    assert.equal(confirmado.anuncios[0].coste_total_eur, 185);

    const recogida = compararAnuncios({
      anuncios: [{ url, precio_eur: 180 }],
      modalidad: "recogida",
      presupuesto_eur: 180,
    });
    assert.equal(recogida.anuncios[0].comisiones_eur, 0);
    assert.equal(recogida.anuncios[0].coste_total_eur, 180);
    assert.equal(recogida.anuncios[0].estado_presupuesto, "dentro");

    const soloMano = compararAnuncios({
      anuncios: [{ url, precio_eur: 180, envio_disponible: false }],
    });
    assert.equal(soloMano.anuncios[0].comisiones_eur, 0);
    assert.equal(soloMano.anuncios[0].coste_total_eur, 180);

    // Cash Converters y eBay siguen sin comisión al comprador.
    const ebay = compararAnuncios({
      anuncios: [{ url: "https://www.ebay.es/itm/123456789012", precio_eur: 50 }],
    });
    assert.equal(ebay.anuncios[0].comisiones_eur, 0);
  });

  it("compararAnuncios nunca da una subasta por «dentro» del presupuesto", () => {
    const r = compararAnuncios({
      anuncios: [
        { url: "https://www.ebay.es/itm/123456789012", precio_eur: 25, envio_eur: 5, es_subasta: true },
      ],
      presupuesto_eur: 100,
    });
    assert.equal(r.anuncios[0].es_subasta, true);
    assert.equal(r.anuncios[0].estado_presupuesto, "por_confirmar");
    assert.equal(r.anuncios[0].estado_presupuesto_estimado, "por_confirmar");
  });
});

describe("Subastas de eBay", () => {
  it("detectarSubastaEbay lee pujas sin compra directa", () => {
    assert.equal(detectarSubastaEbay("25,00 EUR · 3 pujas · Quedan 1d 2h"), true);
    assert.equal(detectarSubastaEbay("Puja actual: 20,00 EUR · Pujar"), true);
    assert.equal(detectarSubastaEbay("0 bids · Current bid EUR 15.00"), true);
    assert.equal(detectarSubastaEbay("Subasta · 12,00 EUR"), true);
    assert.equal(detectarSubastaEbay("95,00 EUR · ¡Cómpralo ya! · Envío gratis"), false);
    assert.equal(detectarSubastaEbay("40,00 EUR · 2 pujas · o ¡Cómpralo ya! 90,00 EUR"), false);
    assert.equal(detectarSubastaEbay("80,00 EUR · o Mejor oferta"), false);
    assert.equal(detectarSubastaEbay("80,00 EUR · Envío gratis"), false);
    assert.equal(detectarSubastaEbay(""), null);
    assert.equal(detectarSubastaEbay(null), null);
  });

  it("esSubasta usa el dato explícito o el texto de eBay", () => {
    assert.equal(textoIndicaSubasta("3 pujas"), true);
    assert.equal(textoIndicaSubasta("3 pujas · Cómpralo ya"), false);
    assert.equal(esSubasta(anuncio({ mercado: "ebay", es_subasta: true })), true);
    assert.equal(esSubasta(anuncio({ mercado: "ebay", descripcion: "Usado · Subasta" })), true);
    assert.equal(esSubasta(anuncio({ mercado: "ebay", descripcion: "Envío gratis · 5 pujas" })), true);
    assert.equal(esSubasta(anuncio({ mercado: "ebay", descripcion: "Cómpralo ya" })), false);
    assert.equal(
      esSubasta(anuncio({ mercado: "ebay", es_subasta: false, descripcion: "Subasta" })),
      false,
      "el dato explícito manda",
    );
    // Fuera de eBay el texto no basta (p. ej. «subasta» en la descripción de Wallapop).
    assert.equal(esSubasta(anuncio({ mercado: "wallapop", descripcion: "Lo saqué de una subasta" })), false);
  });
});

/**
 * Escenario completo en modo envío con presupuesto de 150 €.
 * Comprables (base de la mediana): 90, 95, 100, 110, 120, 130, 140, 160, 180 → mediana 120.
 * No comprables: subasta 25 € (dato), subasta 30 € (texto), reservado 50 €, solo en mano 60 €.
 */
function escenario() {
  const L = {
    w100: anuncio({ precio_eur: 100 }),
    w110: anuncio({ precio_eur: 110 }),
    w120: anuncio({ precio_eur: 120 }),
    w130: anuncio({ precio_eur: 130 }),
    cc140: anuncio({ mercado: "cashconverters", precio_eur: 140 }),
    cc160: anuncio({ mercado: "cashconverters", precio_eur: 160 }),
    ma180: anuncio({ mercado: "milanuncios", precio_eur: 180 }),
    ma90: anuncio({ mercado: "milanuncios", precio_eur: 90 }),
    eb95: anuncio({ mercado: "ebay", precio_eur: 95, envio_eur: 0, comisiones_eur: 0, descripcion: "Envío gratis · Cómpralo ya" }),
    eb25: anuncio({ mercado: "ebay", precio_eur: 25, envio_eur: 5, comisiones_eur: 0, es_subasta: true }),
    eb30: anuncio({ mercado: "ebay", precio_eur: 30, envio_eur: 4, comisiones_eur: 0, descripcion: "Usado · Subasta" }),
    res50: anuncio({ precio_eur: 50, reservado: true }),
    mano60: anuncio({ precio_eur: 60, envio_disponible: false }),
  };
  return L;
}

describe("analizarMercado: mediana limpia y presupuesto consistente", () => {
  it("excluye reservados, subastas y solo-recogida de la mediana y lo desglosa", () => {
    const L = escenario();
    const r = analizarMercado(Object.values(L), {
      producto: "Kindle Paperwhite",
      presupuesto_eur: 150,
      modalidad: "envio",
    });
    const e = r.estadisticas;
    assert.equal(e.muestra_valida, 9);
    assert.equal(e.mediana_eur, 120, "sin la exclusión sería 100 €");
    assert.equal(e.min_eur, 90);
    assert.deepEqual(e.excluidos_mediana, { reservados: 1, subastas: 2, solo_recogida: 1 });
    assert.ok(e.avisos.some((a) => /Fuera de la mediana/.test(a)));
    assert.equal(e.muestra_truncada, false);
    assert.equal(e.aviso_muestra_truncada, null);
  });

  it("presupuesto: dentro solo con total confirmado, por_confirmar si falta el envío, fuera si no es comprable", () => {
    const L = escenario();
    const r = analizarMercado(Object.values(L), {
      producto: "Kindle Paperwhite",
      presupuesto_eur: 150,
      modalidad: "envio",
    });
    const por = (l) => r.anuncios.find((a) => a.id === l.id);

    // Wallapop 100 € + 8 € de protección, envío sin confirmar → por_confirmar (nunca true).
    assert.equal(por(L.w100).estado_presupuesto, "por_confirmar");
    assert.equal(por(L.w100).dentro_presupuesto, null);
    assert.equal(por(L.w100).disponible_para_modalidad, true);
    // Milanuncios 90 € + 6,40 € de Express → por_confirmar.
    assert.equal(por(L.ma90).coste_articulo_mas_comision_eur, 96.4);
    assert.equal(por(L.ma90).estado_presupuesto, "por_confirmar");
    assert.equal(por(L.ma90).dentro_presupuesto, null);
    // Milanuncios 180 € + 12,70 € ya se pasa sin contar el envío → fuera.
    assert.equal(por(L.ma180).coste_articulo_mas_comision_eur, 192.7);
    assert.equal(por(L.ma180).estado_presupuesto, "fuera");
    assert.equal(por(L.ma180).dentro_presupuesto, false);
    // Cash Converters ≥ 50 € tiene envío gratis confirmado → dentro / fuera firmes.
    assert.equal(por(L.cc140).estado_presupuesto, "dentro");
    assert.equal(por(L.cc140).dentro_presupuesto, true);
    assert.equal(por(L.cc160).estado_presupuesto, "fuera");
    assert.equal(por(L.cc160).dentro_presupuesto, false);
    // eBay con envío y comisión confirmados → dentro.
    assert.equal(por(L.eb95).estado_presupuesto, "dentro");
    assert.equal(por(L.eb95).dentro_presupuesto, true);

    // No comprables: nunca dentro, aunque su precio quepa.
    for (const l of [L.eb25, L.eb30, L.res50, L.mano60]) {
      assert.equal(por(l).disponible_para_modalidad, false, l.id);
      assert.equal(por(l).estado_presupuesto, "fuera", l.id);
      assert.equal(por(l).dentro_presupuesto, false, l.id);
    }
    assert.equal(por(L.eb25).es_subasta, true);
    assert.equal(por(L.eb30).es_subasta, true);
    assert.equal(por(L.eb95).es_subasta, false);
  });

  it("las subastas no reciben posición de precio (no son «chollos»)", () => {
    const L = escenario();
    const r = analizarMercado(Object.values(L), { producto: "Kindle Paperwhite" });
    const sub = r.anuncios.find((a) => a.id === L.eb25.id);
    assert.equal(sub.desviacion_pct, null);
    assert.equal(sub.percentil_precio, null);
    const normal = r.anuncios.find((a) => a.id === L.w100.id);
    assert.equal(normal.desviacion_pct, -16.7);
  });

  it("ordena lo comprable primero: subastas, reservados y solo-en-mano nunca son el Top 1", () => {
    const L = escenario();
    const r = analizarMercado(Object.values(L), {
      producto: "Kindle Paperwhite",
      presupuesto_eur: 150,
      modalidad: "envio",
    });
    assert.equal(r.anuncios[0].id, L.eb95.id, "el más barato comprable (95 € total confirmado)");
    const n = r.anuncios.length;
    const ultimos = new Set(r.anuncios.slice(n - 4).map((a) => a.id));
    assert.deepEqual(ultimos, new Set([L.eb25.id, L.eb30.id, L.res50.id, L.mano60.id]));
    for (const a of r.anuncios.slice(0, n - 4)) assert.equal(a.disponible_para_modalidad, true);
  });

  it("sin presupuesto: estado_presupuesto y dentro_presupuesto son null", () => {
    const L = escenario();
    const r = analizarMercado(Object.values(L), { producto: "Kindle Paperwhite" });
    for (const a of r.anuncios) {
      assert.equal(a.estado_presupuesto, null);
      assert.equal(a.dentro_presupuesto, null);
    }
  });

  it("en recogida los de solo venta en persona sí cuentan y se pueden comprar", () => {
    const L = escenario();
    const r = analizarMercado(Object.values(L), {
      producto: "Kindle Paperwhite",
      presupuesto_eur: 150,
      modalidad: "recogida",
    });
    assert.equal(r.estadisticas.excluidos_mediana.solo_recogida, 0);
    const mano = r.anuncios.find((a) => a.id === L.mano60.id);
    assert.equal(mano.disponible_para_modalidad, true);
    assert.equal(mano.estado_presupuesto, "dentro");
    assert.equal(mano.dentro_presupuesto, true);
    // Milanuncios en recogida: sin comisión.
    const ma = r.anuncios.find((a) => a.id === L.ma180.id);
    assert.equal(ma.coste_estimado_eur, 180);
  });

  it("avisa de muestra truncada con precio_max_eur y con un precio_min_eur alto", () => {
    const L = escenario();
    const conMax = analizarMercado(Object.values(L), {
      producto: "Kindle Paperwhite",
      rango_busqueda: { precio_max_eur: 200 },
    });
    assert.equal(conMax.estadisticas.muestra_truncada, true);
    assert.match(conMax.estadisticas.aviso_muestra_truncada, /hasta 200 €/);
    assert.match(conMax.estadisticas.aviso_muestra_truncada, /infravalorar/);
    assert.ok(conMax.estadisticas.avisos.includes(conMax.estadisticas.aviso_muestra_truncada));

    // Un mínimo bajo (para quitar accesorios) no trunca la muestra.
    const minBajo = analizarMercado(Object.values(L), {
      producto: "Kindle Paperwhite",
      rango_busqueda: { precio_min_eur: 20, precio_max_eur: null },
    });
    assert.equal(minBajo.estadisticas.muestra_truncada, false);
    assert.equal(minBajo.estadisticas.aviso_muestra_truncada, null);

    // Un mínimo cercano a la mediana (≥ 50 % de 120 €) sí.
    const minAlto = analizarMercado(Object.values(L), {
      producto: "Kindle Paperwhite",
      rango_busqueda: { precio_min_eur: 80 },
    });
    assert.equal(minAlto.estadisticas.muestra_truncada, true);
    assert.match(minAlto.estadisticas.aviso_muestra_truncada, /desde 80 €/);
    assert.match(minAlto.estadisticas.aviso_muestra_truncada, /sobrevalorar/);
  });

  it("rangoBusquedaDeLotes solo trunca si todos los lotes tenían tope y suma el filtro", () => {
    assert.equal(rangoBusquedaDeLotes([{ consulta: { producto: "x" } }]), null);
    assert.deepEqual(
      rangoBusquedaDeLotes([
        { consulta: { precio_max_eur: 200 } },
        { consulta: { precio_max_eur: 300, precio_min_eur: 50 } },
      ]),
      { precio_min_eur: null, precio_max_eur: 300 },
    );
    assert.equal(
      rangoBusquedaDeLotes([{ consulta: { precio_max_eur: 200 } }, { consulta: {} }]),
      null,
    );
    assert.deepEqual(
      rangoBusquedaDeLotes([{ consulta: {} }], { precio_max_eur: 150 }),
      { precio_min_eur: null, precio_max_eur: 150 },
    );
    assert.deepEqual(
      rangoBusquedaDeLotes([{ consulta: { precio_max_eur: 200 } }], { precio_max_eur: 250 }),
      { precio_min_eur: null, precio_max_eur: 200 },
    );
  });
});

describe("indice_lote marca subastas y reservados", () => {
  it("añade +subasta y +res a las líneas", () => {
    const L = escenario();
    const indice = construirIndiceLote(Object.values(L), (a) => a.id, { producto: "Kindle Paperwhite" });
    const linea = (l) => indice.lineas.find((x) => x.startsWith(`${l.id} |`));
    assert.match(linea(L.eb25), /\+subasta/);
    assert.match(linea(L.eb30), /\+subasta/);
    assert.match(linea(L.res50), /\+res/);
    assert.match(linea(L.mano60), /\+mano/);
    assert.doesNotMatch(linea(L.eb95), /\+subasta/);
    assert.doesNotMatch(linea(L.w100), /\+res/);
    assert.match(indice.leyenda, /\+subasta/);
    assert.match(indice.leyenda, /\+res/);
  });
});

describe("resumen y revisión ignoran lo no comprable", () => {
  it("resumen_por_mercado y precios_a_verificar solo miran anuncios comprables", async () => {
    const { construirRevisionAgente } = await import("../dist/core/index.js");
    const L = escenario();
    const r = analizarMercado(Object.values(L), {
      producto: "Kindle Paperwhite",
      modalidad: "envio",
    });
    const wa = r.resumen_por_mercado.find((m) => m.mercado === "wallapop");
    assert.equal(wa.min_eur, 100, "ni el reservado de 50 € ni el de solo en mano de 60 €");
    const eb = r.resumen_por_mercado.find((m) => m.mercado === "ebay");
    assert.equal(eb.min_eur, 95, "la subasta de 25 € no marca el mínimo");
    const rev = construirRevisionAgente(r);
    const claves = new Set(rev.precios_a_verificar.map((p) => p.clave));
    for (const l of [L.res50, L.mano60, L.eb25, L.eb30]) {
      assert.equal(claves.has(`${l.mercado}:${l.id}`), false, l.id);
    }
  });
});

describe("analizarMercado: overrides del agente (incluir_subastas / reservados / solo_recogida)", () => {
  const opcionesBase = { producto: "Kindle Paperwhite", presupuesto_eur: 150, modalidad: "envio" };

  it("con los defaults (false) el resultado es idéntico al de no pasar overrides", () => {
    const L = escenario();
    const sinOpciones = analizarMercado(Object.values(L), opcionesBase);
    const conFalse = analizarMercado(Object.values(L), {
      ...opcionesBase,
      incluir_subastas: false,
      incluir_reservados: false,
      incluir_solo_recogida: false,
    });
    assert.deepEqual(conFalse, sinOpciones);
    assert.equal(sinOpciones.inclusiones_agente, undefined, "sin overrides no aparece el campo");
    assert.equal(sinOpciones.estadisticas.mediana_eur, 120);
    assert.deepEqual(sinOpciones.estadisticas.excluidos_mediana, { reservados: 1, subastas: 2, solo_recogida: 1 });
  });

  it("incluir_subastas: las subastas entran en mediana, posición, orden y presupuesto sin perder es_subasta", () => {
    const L = escenario();
    const r = analizarMercado(Object.values(L), { ...opcionesBase, incluir_subastas: true });
    const e = r.estadisticas;
    // Base: 9 comprables + subastas de 25 y 30 → 25,30,90,95,100,110,120,130,140,160,180.
    assert.equal(e.muestra_valida, 11);
    assert.equal(e.mediana_eur, 110);
    assert.deepEqual(e.excluidos_mediana, { reservados: 1, subastas: 0, solo_recogida: 1 });
    assert.deepEqual(r.inclusiones_agente, {
      incluir_subastas: true,
      incluir_reservados: false,
      incluir_solo_recogida: false,
      incluidos: { reservados: 0, subastas: 2, solo_recogida: 0 },
    });
    assert.ok(e.avisos.some((a) => /Incluidos en la mediana/.test(a)));
    const sub = r.anuncios.find((a) => a.id === L.eb25.id);
    assert.equal(sub.es_subasta, true, "sigue marcada");
    assert.equal(sub.disponible_para_modalidad, true);
    assert.notEqual(sub.desviacion_pct, null, "ya tiene posición de precio");
    assert.equal(sub.estado_presupuesto, "dentro", "25 € + 5 € de envío confirmado");
    assert.equal(r.anuncios[0].id, L.eb25.id, "ahora encabeza el orden por coste");
    // Los no incluidos siguen igual.
    assert.equal(r.anuncios.find((a) => a.id === L.res50.id).disponible_para_modalidad, false);
    assert.equal(r.anuncios.find((a) => a.id === L.mano60.id).estado_presupuesto, "fuera");
  });

  it("incluir_reservados: los reservados cuentan sin perder reservado: true", () => {
    const L = escenario();
    const r = analizarMercado(Object.values(L), { ...opcionesBase, incluir_reservados: true });
    assert.equal(r.estadisticas.muestra_valida, 10);
    assert.equal(r.estadisticas.mediana_eur, 115);
    assert.deepEqual(r.estadisticas.excluidos_mediana, { reservados: 0, subastas: 2, solo_recogida: 1 });
    assert.deepEqual(r.inclusiones_agente.incluidos, { reservados: 1, subastas: 0, solo_recogida: 0 });
    const res = r.anuncios.find((a) => a.id === L.res50.id);
    assert.equal(res.reservado, true);
    assert.equal(res.disponible_para_modalidad, true);
    assert.equal(res.estado_presupuesto, "por_confirmar", "Wallapop sin envío confirmado");
  });

  it("incluir_solo_recogida: con envío, los de solo en mano cuentan sin perder envio_disponible: false", () => {
    const L = escenario();
    const r = analizarMercado(Object.values(L), { ...opcionesBase, incluir_solo_recogida: true });
    assert.equal(r.estadisticas.muestra_valida, 10);
    assert.deepEqual(r.estadisticas.excluidos_mediana, { reservados: 1, subastas: 2, solo_recogida: 0 });
    const mano = r.anuncios.find((a) => a.id === L.mano60.id);
    assert.equal(mano.envio_disponible, false);
    assert.equal(mano.disponible_para_modalidad, true);
    assert.equal(mano.estado_presupuesto, "dentro", "en mano: 60 € sin comisión ni envío");
    const wa = r.resumen_por_mercado.find((m) => m.mercado === "wallapop");
    assert.equal(wa.min_eur, 60, "ahora sí marca el mínimo de la plataforma");
  });

  it("los tres overrides a la vez: todo entra en la muestra y todo sigue visible con precio limpio y comisión aparte", () => {
    const L = escenario();
    const r = analizarMercado(Object.values(L), {
      ...opcionesBase,
      incluir_subastas: true,
      incluir_reservados: true,
      incluir_solo_recogida: true,
    });
    assert.equal(r.estadisticas.muestra_valida, 13);
    assert.equal(r.estadisticas.mediana_eur, 100);
    assert.deepEqual(r.estadisticas.excluidos_mediana, { reservados: 0, subastas: 0, solo_recogida: 0 });
    assert.deepEqual(r.inclusiones_agente.incluidos, { reservados: 1, subastas: 2, solo_recogida: 1 });
    assert.equal(r.anuncios.length, 13, "el presupuesto no oculta ningún anuncio");
    for (const a of r.anuncios) assert.equal(a.disponible_para_modalidad, true, a.id);
    const ma = r.anuncios.find((a) => a.id === L.ma180.id);
    assert.equal(ma.precio_eur, 180, "precio limpio");
    assert.equal(ma.sobrecoste_plataforma_estimado_eur, 12.7, "comisión aparte");
    assert.equal(ma.estado_presupuesto, "fuera");
    const rev = construirRevisionAgente(r);
    assert.ok(Array.isArray(rev.precios_a_verificar));
  });

  it("un anuncio con dos motivos solo entra si ambos están anulados", () => {
    const resSub = anuncio({ mercado: "ebay", precio_eur: 40, envio_eur: 0, comisiones_eur: 0, es_subasta: true, reservado: true });
    const L = escenario();
    const lista = [...Object.values(L), resSub];
    const soloSub = analizarMercado(lista, { ...opcionesBase, incluir_subastas: true });
    assert.equal(soloSub.anuncios.find((a) => a.id === resSub.id).disponible_para_modalidad, false);
    const ambos = analizarMercado(lista, { ...opcionesBase, incluir_subastas: true, incluir_reservados: true });
    assert.equal(ambos.anuncios.find((a) => a.id === resSub.id).disponible_para_modalidad, true);
  });
});

describe("seleccionarMejoresCandidatos (vía rápida de 2-3 llamadas)", () => {
  it("devuelve los relevantes y comprables ya ordenados, con ref, precio limpio y comisión aparte", () => {
    const L = escenario();
    const r = analizarMercado(Object.values(L), {
      producto: "Kindle Paperwhite",
      presupuesto_eur: 150,
      modalidad: "envio",
    });
    const refs = new Map(Object.values(L).map((a, i) => [a.id, `b1.${i}`]));
    const mejores = seleccionarMejoresCandidatos(r, (a) => refs.get(a.id), 5);
    assert.equal(mejores.length, 5);
    assert.equal(mejores[0].ref, refs.get(L.eb95.id));
    assert.deepEqual(
      mejores.map((c) => c.ref),
      r.anuncios.slice(0, 5).map((a) => refs.get(a.id)),
      "mismo orden que el análisis",
    );
    for (const c of mejores) {
      assert.equal(c.es_subasta, false);
      assert.notEqual(c.reservado, true);
      assert.notEqual(c.envio_disponible, false);
      assert.ok(c.estado_presupuesto !== null);
    }
    const w = mejores.find((c) => c.ref === refs.get(L.w100.id));
    assert.equal(w.precio_eur, 100);
    assert.equal(w.sobrecoste_plataforma_estimado_eur, 8);
    assert.equal(seleccionarMejoresCandidatos(r, (a) => a.id, 0).length, 0);
  });

  it("con overrides, los anuncios incluidos también pueden ser candidatos", () => {
    const L = escenario();
    const r = analizarMercado(Object.values(L), { producto: "Kindle Paperwhite", incluir_subastas: true });
    const mejores = seleccionarMejoresCandidatos(r, (a) => a.id, 3);
    assert.equal(mejores[0].ref, L.eb25.id);
    assert.equal(mejores[0].es_subasta, true);
  });
});
