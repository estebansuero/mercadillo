import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { ListingSchema } from "../dist/core/index.js";
import * as markets from "../dist/markets/index.js";
import {
  argumentosNavegadorSistema,
  candidatosNavegadorSistema,
  directorioBasePerfilTemporal,
  inferirNombreNavegador,
} from "../dist/browser/system-browser.js";

const {
  MAX_BYTES_POR_IMAGEN,
  MAX_BYTES_TOTAL_IMAGENES,
  construirEstimacionInspeccion,
  descargarImagenesSeguras,
  detectarBloqueoNavegador,
  detectarNavegadorSistema,
  esPaginaVerificacion,
  extraerDetalleWallapopDeNextData,
  extraerPrecioConservador,
  identificarAnuncio,
  parsearDetalleCashConverters,
  parsearDetalleMilanuncios,
  parsearHtmlCashConverters,
  parsearHtmlMilanuncios,
  prepararBusqueda,
  resolverModoNavegador,
} = markets;

const FIXTURES_DIR = path.resolve(import.meta.dirname, "fixtures");

describe("markets v2 exports (zero Brave & zero bookmarklet)", () => {
  it("no exporta Brave Search ni bookmarklet y borra src/browser/bookmarklet.ts", () => {
    assert.equal("buscarEnBrave" in markets, false);
    assert.equal("obtenerClaveBrave" in markets, false);
    assert.equal("generarBookmarklet" in markets, false);
    assert.equal(
      fs.existsSync(path.resolve(import.meta.dirname, "../src/browser/bookmarklet.ts")),
      false,
    );
  });
});

describe("markets/registry", () => {
  it("identifica anuncios validos de los 5 mercados y rechaza URLs inseguras o paginas de busqueda", () => {
    assert.deepEqual(
      identificarAnuncio("https://es.wallapop.com/item/kindle-paperwhite-1042189999?utm_source=x"),
      {
        mercado: "wallapop",
        id: "1042189999",
        url: "https://es.wallapop.com/item/kindle-paperwhite-1042189999",
      },
    );
    assert.deepEqual(
      identificarAnuncio("https://www.vinted.es/items/5123456789-kindle-paperwhite"),
      {
        mercado: "vinted",
        id: "5123456789",
        url: "https://www.vinted.es/items/5123456789-kindle-paperwhite",
      },
    );
    assert.deepEqual(
      identificarAnuncio("https://www.milanuncios.com/ebooks/kindle-paperwhite-512345678.htm"),
      {
        mercado: "milanuncios",
        id: "512345678",
        url: "https://www.milanuncios.com/ebooks/kindle-paperwhite-512345678.htm",
      },
    );
    assert.deepEqual(
      identificarAnuncio("https://www.ebay.es/itm/Kindle-Paperwhite/123456789012?hash=item123"),
      {
        mercado: "ebay",
        id: "123456789012",
        url: "https://www.ebay.es/itm/123456789012",
      },
    );
    assert.deepEqual(
      identificarAnuncio("https://www.cashconverters.es/es/es/segunda-mano/CC001_E100200_0.html"),
      {
        mercado: "cashconverters",
        id: "CC001_E100200_0",
        url: "https://www.cashconverters.es/es/es/segunda-mano/CC001_E100200_0.html",
      },
    );
    assert.deepEqual(
      identificarAnuncio("https://www.cashconverters.es/es/es/comprar/ebooks/?firstProduct=CC001_E100200_0"),
      {
        mercado: "cashconverters",
        id: "CC001_E100200_0",
        url: "https://www.cashconverters.es/es/es/segunda-mano/CC001_E100200_0.html",
      },
    );
    assert.equal(identificarAnuncio("https://www.milanuncios.com/anuncios/iphone-123456.htm"), null);
    assert.equal(identificarAnuncio("https://www.milanuncios.com/anuncios-en-madrid/iphone-123456.htm"), null);
    assert.equal(identificarAnuncio("http://es.wallapop.com/item/kindle-1042189999"), null);
    assert.equal(identificarAnuncio("https://es.wallapop.com:8443/item/kindle-1042189999"), null);
    assert.equal(identificarAnuncio("https://user:pass@es.wallapop.com/item/kindle-1042189999"), null);
    assert.equal(identificarAnuncio("https://es.wallapop.com/search?keywords=kindle"), null);
  });

  it("construye URLs filtradas y consultas site: optimizadas", () => {
    const plan = prepararBusqueda({
      producto: "Kindle Paperwhite",
      precio_min_eur: 40,
      precio_max_eur: 120,
      localidad: "Madrid",
      orden: "baratos",
      excluir: ["funda", "caja vacia"],
    });

    assert.equal(plan.fuentes.length, 5);
    const byMarket = new Map(plan.fuentes.map((f) => [f.mercado, f]));

    assert.ok(byMarket.get("wallapop").url_busqueda.includes("min_sale_price=40"));
    assert.ok(byMarket.get("wallapop").consulta_web.includes("site:es.wallapop.com/item/"));
    assert.ok(byMarket.get("vinted").url_busqueda.includes("price_from=40"));
    assert.ok(byMarket.get("milanuncios").url_busqueda.includes("/anuncios-en-madrid/kindle-paperwhite.htm"));
    assert.ok(byMarket.get("ebay").url_busqueda.includes("LH_ItemCondition=3000"));
    assert.ok(byMarket.get("ebay").consulta_web.includes('"usado"'));
    assert.ok(byMarket.get("cashconverters").url_busqueda.includes("pmin=40"));
  });
});

describe("markets/parsers (search & detail offline fixtures)", () => {
  it("parsea busqueda y detalle enriquecidos de Cash Converters", () => {
    const html = fs.readFileSync(path.join(FIXTURES_DIR, "cashconverters.html"), "utf8");
    const items = parsearHtmlCashConverters(html, 10);
    assert.equal(items.length, 2);
    for (const item of items) {
      assert.doesNotThrow(() => ListingSchema.parse(item));
    }
    assert.equal(items[0].id, "CC001_E100200_0");
    assert.equal(items[0].precio_eur, 114.25);
    assert.equal(items[0].envio_eur, 0); // >= 50 EUR -> gratis confirmado
    assert.equal(items[0].ubicacion, "Alcobendas");
    assert.equal(items[0].imagen_url, "https://images.cashconverters.es/productslive/cc001.jpg");
    assert.equal(items[0].reservado, false);
    assert.equal(items[0].garantia, "3 años de garantía");
    assert.match(items[0].descripcion, /Antes: 126,95 €/);

    // < 50 EUR -> envio_eur null (pendiente confirmar) y reservado true
    assert.equal(items[1].precio_eur, 39.95);
    assert.equal(items[1].envio_eur, null);
    assert.equal(items[1].reservado, true);

    const htmlFallback = fs.readFileSync(
      path.join(FIXTURES_DIR, "cashconverters-fallback.html"),
      "utf8",
    );
    const fallbackItems = parsearHtmlCashConverters(htmlFallback, 10);
    assert.equal(fallbackItems.length, 2);
    assert.equal(fallbackItems[0].precio_eur, 149.9);

    // Detalle Cash Converters
    const detailHtml = fs.readFileSync(
      path.join(FIXTURES_DIR, "cashconverters-detail.html"),
      "utf8",
    );
    const detail = parsearDetalleCashConverters(
      detailHtml,
      "https://www.cashconverters.es/es/es/segunda-mano/CC001_E100200_0.html",
    );
    assert.ok(detail);
    assert.doesNotThrow(() => ListingSchema.parse(detail));
    assert.equal(detail.ubicacion, "Alcobendas");
    assert.equal(detail.envio_eur, 0);
    assert.equal(detail.reservado, false);
    assert.equal(detail.garantia, "3 años de garantía");
    // Deduplica cc001_1 (?d=small y ?d=medium) y normaliza a ?d=large
    assert.deepEqual(detail.imagenes, [
      "https://images.cashconverters.es/productslive/cc001_1.jpg?d=large",
      "https://images.cashconverters.es/productslive/cc001_2.jpg?d=large",
    ]);
    assert.match(detail.descripcion, /marcas de uso normales/);
  });

  it("parsea busqueda y detalle enriquecidos de Milanuncios con imagenes CDN validas y reputacion", () => {
    const html = fs.readFileSync(path.join(FIXTURES_DIR, "milanuncios.html"), "utf8");
    const items = parsearHtmlMilanuncios(html, 10);
    assert.equal(items.length, 2);
    for (const item of items) {
      assert.doesNotThrow(() => ListingSchema.parse(item));
    }
    assert.equal(items[0].id, "512345678");
    assert.equal(items[0].vendedor, "Mundo_ebook (Particular)");
    assert.equal(items[0].reservado, false);
    assert.equal(
      items[0].imagen_url,
      "https://images.milanuncios.com/api/v1/ma-ad-media-pro/images/abc-123?rule=detail_640x480",
    );
    assert.equal(items[1].reservado, true);
    // Sin «solo en mano», la comisión queda null para que se estime Milanuncios Express.
    for (const item of items) {
      assert.equal(item.comisiones_eur, item.envio_disponible === false ? 0 : null);
    }

    const htmlFallback = fs.readFileSync(
      path.join(FIXTURES_DIR, "milanuncios-fallback.html"),
      "utf8",
    );
    const fallbackItems = parsearHtmlMilanuncios(htmlFallback, 10);
    assert.equal(fallbackItems.length, 1);
    assert.equal(fallbackItems[0].comisiones_eur, null);

    // Detalle Milanuncios
    const detailHtml = fs.readFileSync(
      path.join(FIXTURES_DIR, "milanuncios-detail.html"),
      "utf8",
    );
    const detail = parsearDetalleMilanuncios(
      detailHtml,
      "https://www.milanuncios.com/ebooks/kindle-paperwhite-11-gen-16gb-512345678.htm",
    );
    assert.ok(detail);
    assert.doesNotThrow(() => ListingSchema.parse(detail));
    assert.equal(detail.vendedor, "Mundo_ebook (Particular)");
    assert.equal(detail.vendedor_valoracion, 4.85);
    assert.equal(detail.vendedor_opiniones, 155);
    assert.equal(detail.estado, "En buen estado");
    assert.equal(detail.comisiones_eur, detail.envio_disponible === false ? 0 : null);
    assert.equal(detail.imagenes.length, 2);
    assert.ok(detail.imagenes[0].includes("?rule=detail_640x480"));

    assert.ok(detail.descripcion && detail.descripcion.length > 40, "el agente recibe la descripción entera");

    assert.equal(
      esPaginaVerificacion("<html><head><title>Pardon Our Interruption</title></head></html>"),
      true,
    );
    assert.equal(esPaginaVerificacion(html), false);

    // Separa fecha de publicación y modificación cuando vienen ambas.
    const props = {
      adListPagination: {
        adList: {
          ads: [
            {
              url: "/ebooks/kindle-paperwhite-512345699.htm",
              title: "Kindle Paperwhite 11",
              price: { cashPrice: { value: 90 } },
              publishDate: "2026-11-01T10:00:00Z",
              updateDate: "2026-11-25T12:00:00Z",
            },
          ],
        },
      },
    };
    const htmlAmbas = `<script>window.__INITIAL_PROPS__ = JSON.parse(${JSON.stringify(JSON.stringify(props))});</script>`;
    const conAmbas = parsearHtmlMilanuncios(htmlAmbas, 10);
    assert.equal(conAmbas[0].fecha_publicacion, "2026-11-01T10:00:00Z");
    assert.equal(conAmbas[0].fecha_modificacion, "2026-11-25T12:00:00Z");
    // Cuando solo viene updateDate, se mantiene como fecha_publicacion.
    assert.equal(items[0].fecha_publicacion, "2026-11-25T09:30:00Z");
    assert.equal(items[0].fecha_modificacion, "2026-11-25T09:30:00Z");
    // En detalle sin updateDate no añade fecha_modificacion.
    assert.equal("fecha_modificacion" in detail, false);
    // En detalle con ambas, la renovación no pisa la publicación.
    const detalleAmbas = parsearDetalleMilanuncios(
      detailHtml.replace(
        '\\"publicationDate\\":\\"2026-11-20T09:00:00Z\\"',
        '$&,\\"updateDate\\":\\"2026-12-20T09:00:00Z\\"',
      ),
      "https://www.milanuncios.com/ebooks/kindle-paperwhite-11-gen-16gb-512345678.htm",
    );
    assert.equal(detalleAmbas.fecha_publicacion, "2026-11-20T09:00:00Z");
    assert.equal(detalleAmbas.fecha_modificacion, "2026-12-20T09:00:00Z");
  });
});

describe("browser/system-browser & inspect image payload guard", () => {
  it("detecta navegador del sistema y respeta override MERCADILLO_BROWSER_PATH", () => {
    const info = detectarNavegadorSistema();
    assert.equal(typeof info.disponible, "boolean");

    const prev = process.env.MERCADILLO_BROWSER_PATH;
    process.env.MERCADILLO_BROWSER_PATH = "C:\\ruta\\que\\no\\existe\\chrome.exe";
    try {
      const missing = detectarNavegadorSistema();
      assert.equal(missing.disponible, false);
      assert.equal(missing.ejecutable, null);
    } finally {
      if (prev === undefined) delete process.env.MERCADILLO_BROWSER_PATH;
      else process.env.MERCADILLO_BROWSER_PATH = prev;
    }
  });

  it("resuelve modo_navegador (auto, Vinted-only -> headless, Wallapop/eBay -> minimizado, Linux sin GUI -> headless, MERCADILLO_NAVEGADOR_MODO)", () => {
    // Vinted solo en escritorio -> headless silencioso
    assert.equal(
      resolverModoNavegador("auto", ["vinted"], { platform: "win32", env: {} }),
      "headless",
    );
    // Wallapop / eBay en escritorio -> minimizado
    assert.equal(
      resolverModoNavegador("auto", ["wallapop", "vinted"], { platform: "win32", env: {} }),
      "minimizado",
    );
    assert.equal(
      resolverModoNavegador("auto", ["ebay"], { platform: "darwin", env: {} }),
      "minimizado",
    );
    // Linux sin DISPLAY ni WAYLAND_DISPLAY -> fallback headless siempre
    assert.equal(
      resolverModoNavegador("auto", ["wallapop", "ebay"], { platform: "linux", env: {} }),
      "headless",
    );
    assert.equal(
      resolverModoNavegador("minimizado", ["wallapop"], { platform: "linux", env: {} }),
      "headless",
    );
    // Linux con DISPLAY o WAYLAND_DISPLAY -> minimizado permitido
    assert.equal(
      resolverModoNavegador("auto", ["wallapop"], { platform: "linux", env: { DISPLAY: ":0" } }),
      "minimizado",
    );
    assert.equal(
      resolverModoNavegador("auto", ["wallapop"], {
        platform: "linux",
        env: { WAYLAND_DISPLAY: "wayland-0" },
      }),
      "minimizado",
    );
    // Override MERCADILLO_NAVEGADOR_MODO en auto
    assert.equal(
      resolverModoNavegador("auto", ["wallapop"], {
        platform: "win32",
        env: { MERCADILLO_NAVEGADOR_MODO: "headless" },
      }),
      "headless",
    );
    // Modo explicito prevalece sobre env
    assert.equal(
      resolverModoNavegador("visible", ["vinted"], {
        platform: "win32",
        env: { MERCADILLO_NAVEGADOR_MODO: "headless" },
      }),
      "visible",
    );
  });

  it("cubre rutas, flags y perfil temporal en Windows (sin cambios), macOS y Linux (incl. Snap/Flatpak/root)", () => {
    // Windows: flags base exactos, sin flags de macOS ni Linux, y perfil en tmpdir
    assert.deepEqual(argumentosNavegadorSistema({ platform: "win32", isRoot: true }), [
      "--lang=es-ES",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-extensions",
    ]);
    assert.equal(
      directorioBasePerfilTemporal("C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", {
        platform: "win32",
        homedir: "C:\\Users\\demo",
        tmpdir: "C:\\Temp",
      }),
      "C:\\Temp",
    );

    // macOS: ~/Applications + --use-mock-keychain + tmpdir
    const macRutas = candidatosNavegadorSistema({
      platform: "darwin",
      homedir: "/Users/ana",
    });
    assert.ok(macRutas.includes("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"));
    assert.ok(
      macRutas.includes("/Users/ana/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"),
    );
    assert.ok(argumentosNavegadorSistema({ platform: "darwin" }).includes("--use-mock-keychain"));
    assert.equal(
      argumentosNavegadorSistema({ platform: "darwin" }).includes("--password-store=basic"),
      false,
    );
    assert.equal(
      directorioBasePerfilTemporal("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", {
        platform: "darwin",
        homedir: "/Users/ana",
        tmpdir: "/tmp",
      }),
      "/tmp",
    );

    // Linux: rutas /usr/bin, Snap, Flatpak (sistema y usuario), nombres de navegador y perfil compatible
    const linuxRutas = candidatosNavegadorSistema({
      platform: "linux",
      homedir: "/home/luis",
    });
    assert.ok(linuxRutas.includes("/usr/bin/google-chrome"));
    assert.ok(linuxRutas.includes("/usr/bin/microsoft-edge-stable"));
    assert.ok(linuxRutas.includes("/snap/bin/chromium"));
    assert.ok(linuxRutas.includes("/snap/bin/brave"));
    assert.ok(linuxRutas.includes("/var/lib/flatpak/exports/bin/com.google.Chrome"));
    assert.ok(
      linuxRutas.includes("/home/luis/.local/share/flatpak/exports/bin/org.chromium.Chromium"),
    );

    assert.equal(inferirNombreNavegador("/usr/bin/microsoft-edge-stable"), "Microsoft Edge");
    assert.equal(
      inferirNombreNavegador("/var/lib/flatpak/exports/bin/com.microsoft.Edge"),
      "Microsoft Edge",
    );
    assert.equal(
      inferirNombreNavegador("/var/lib/flatpak/exports/bin/com.google.Chrome"),
      "Google Chrome",
    );
    assert.equal(inferirNombreNavegador("/snap/bin/chromium"), "Chromium");
    assert.equal(inferirNombreNavegador("/snap/bin/brave"), "Brave");

    const linuxUserArgs = argumentosNavegadorSistema({ platform: "linux", isRoot: false });
    assert.ok(linuxUserArgs.includes("--password-store=basic"));
    assert.equal(linuxUserArgs.includes("--no-sandbox"), false);

    const linuxRootArgs = argumentosNavegadorSistema({ platform: "linux", isRoot: true });
    assert.ok(linuxRootArgs.includes("--password-store=basic"));
    assert.ok(linuxRootArgs.includes("--no-sandbox"));
    assert.ok(linuxRootArgs.includes("--disable-setuid-sandbox"));

    assert.equal(
      directorioBasePerfilTemporal("/usr/bin/google-chrome", {
        platform: "linux",
        homedir: "/home/luis",
        tmpdir: "/tmp",
      }),
      "/tmp",
    );
    assert.equal(
      directorioBasePerfilTemporal("/snap/bin/chromium", {
        platform: "linux",
        homedir: "/home/luis",
        tmpdir: "/tmp",
      }),
      "/home/luis/snap/chromium/common",
    );
    assert.equal(
      directorioBasePerfilTemporal("/var/lib/flatpak/exports/bin/com.google.Chrome", {
        platform: "linux",
        homedir: "/home/luis",
        tmpdir: "/tmp",
      }),
      "/home/luis/.var/app/com.google.Chrome/cache",
    );
  });

  it("detecta bloqueos HTTP, Cloudflare/Turnstile y verificaciones de seguridad honestamente", () => {
    assert.equal(detectarBloqueoNavegador(403, "Access Denied", "").bloqueado, true);
    assert.equal(detectarBloqueoNavegador(429, "Too Many Requests", "").bloqueado, true);
    assert.equal(
      detectarBloqueoNavegador(200, "Just a moment...", "<div class='cf-turnstile'></div>").bloqueado,
      true,
    );
    assert.equal(
      detectarBloqueoNavegador(200, "Pardon Our Interruption", "").bloqueado,
      true,
    );
    assert.equal(
      detectarBloqueoNavegador(200, "Kindle Paperwhite - Vinted", "<div>Resultados</div>").bloqueado,
      false,
    );
  });

  it("aplica limites estrictos de tamano y MIME en descargarImagenesSeguras (<= 180KB/img y <= 600KB total)", async () => {
    assert.equal(MAX_BYTES_POR_IMAGEN, 180 * 1024);
    assert.equal(MAX_BYTES_TOTAL_IMAGENES, 600 * 1024);

    const mockFetch = async (url) => {
      if (url.includes("ok1")) {
        return new Response(new Uint8Array(170 * 1024), {
          status: 200,
          headers: { "content-type": "image/jpeg" },
        });
      }
      if (url.includes("too-big")) {
        return new Response(new Uint8Array(200 * 1024), {
          status: 200,
          headers: { "content-type": "image/jpeg" },
        });
      }
      if (url.includes("bad-mime")) {
        return new Response("<html>not an image</html>", {
          status: 200,
          headers: { "content-type": "text/html" },
        });
      }
      if (url.includes("ok2") || url.includes("ok3") || url.includes("ok4")) {
        return new Response(new Uint8Array(170 * 1024), {
          status: 200,
          headers: { "content-type": "image/webp" },
        });
      }
      return new Response(null, { status: 404 });
    };

    const res = await descargarImagenesSeguras(
      [
        "http://insecure.example/x.jpg", // rejected HTTP
        "https://cdn.example/too-big.jpg", // 200KB > 180KB -> omitted
        "https://cdn.example/bad-mime.jpg", // text/html -> omitted
        "https://cdn.example/ok1.jpg", // 170KB (total 170KB)
        "https://cdn.example/ok2.webp", // 170KB (total 340KB)
        "https://cdn.example/ok3.webp", // 170KB (total 510KB)
        "https://cdn.example/ok4.webp", // +170KB = 680KB > 600KB -> omitted!
      ],
      4,
      mockFetch,
    );

    assert.equal(res.imagenes_adjuntas.length, 3);
    assert.ok(res.total_bytes_binarios <= MAX_BYTES_TOTAL_IMAGENES);
    assert.equal(res.imagenes_omitidas.length, 4);
    assert.ok(res.imagenes_omitidas.some((o) => o.motivo.includes("HTTPS")));
    assert.ok(res.imagenes_omitidas.some((o) => o.motivo.includes("límite por imagen")));
    assert.ok(res.imagenes_omitidas.some((o) => o.motivo.includes("MIME")));
    assert.ok(res.imagenes_omitidas.some((o) => o.motivo.includes("límite total")));
  });

  it("extrae vendedor PRO/tienda, particular sin verificar y envio real desde __NEXT_DATA__ de Wallapop", () => {
    const idenPro = {
      mercado: "wallapop",
      id: "1323278445",
      url: "https://es.wallapop.com/item/12-botes-pelotas-padel-1323278445",
    };
    const nextPro = JSON.stringify({
      props: {
        pageProps: {
          item: {
            title: { original: "12 Botes de Pelotas de Pádel Adidas Speed RX" },
            description: { original: "Lote de 12 botes cerrados." },
            price: { cash: { amount: 45 } },
            condition: { text: "Sin abrir" },
            location: { city: "El Prat de Llobregat" },
            flags: { reserved: false, sold: false },
            shipping: { isItemShippable: true, isShippingAllowedByUser: true },
            images: [{ urls: { medium: "https://cdn.wallapop.com/images/test1.webp" } }],
          },
          itemSeller: {
            microName: "MultisportTech   S.",
            badgeType: "shop",
            sellerType: "Shop",
            extraInfoPro: { address: "Av. Clave 103" },
            verified: true,
            stats: {
              ratings: { reviews: 98 },
              counters: { reviews: 2739 },
              ratingAverage: 4.9,
            },
          },
          itemDeliveryInfo: {
            shippingAllowed: true,
            deliveryOptions: [
              { carrier: "correos", cost: { amount: 3.99, currency: "EUR" }, method: "CARRIER_OFFICE", discountCost: null },
              { carrier: "correos", cost: { amount: 4.99, currency: "EUR" }, method: "BUYER_ADDRESS", discountCost: null },
            ],
          },
        },
      },
    });

    const resPro = extraerDetalleWallapopDeNextData(nextPro, idenPro, {
      h1: "12 Botes de Pelotas de Pádel Adidas Speed RX",
      bodyText: "MultisportTech S.\nTienda verificada\n4.9\n(2739)\nEnvío a domicilio o a punto de recogida\ndesde 3,99 €",
      imgs: [],
      jsonLds: [],
    });
    assert.ok(resPro);
    assert.doesNotThrow(() => ListingSchema.parse(resPro.anuncio));
    assert.equal(resPro.anuncio.vendedor, "MultisportTech S. (PRO)");
    assert.equal(resPro.anuncio.vendedor_valoracion, 4.9);
    assert.equal(resPro.anuncio.vendedor_opiniones, 2739);
    assert.equal(resPro.anuncio.envio_disponible, true);
    assert.equal(resPro.anuncio.envio_eur, 3.99);
    assert.equal(resPro.anuncio.estado, "Sin abrir");
    assert.match(resPro.envioDetalle ?? "", /3,99 € \(punto de recogida\) · 4,99 € \(a domicilio\)/);

    const estPro = construirEstimacionInspeccion(resPro.anuncio, resPro.envioDetalle);
    assert.ok(estPro);
    assert.equal(estPro.envio_eur, 3.99);
    assert.equal(estPro.envio_confirmado_eur, 3.99);
    assert.equal(estPro.envio_pendiente_confirmar, false);
    assert.equal(estPro.comisiones_estimadas_eur, 3.6);
    assert.equal(estPro.total_estimado_eur, 52.59);
    assert.match(estPro.nota, /3,99 € \(punto de recogida\) · 4,99 € \(a domicilio\)/);

    // Particular sin verificar + envio gratis por descuento
    const nextPriv = JSON.stringify({
      props: {
        pageProps: {
          item: {
            title: { original: "Bote de 30 Overgrips Wilson Pro" },
            price: { cash: { amount: 20 } },
            shipping: { isItemShippable: true, isShippingAllowedByUser: true },
          },
          itemSeller: {
            microName: "Daniel S.",
            sellerType: null,
            verified: false,
            stats: { counters: { reviews: 228 }, ratingAverage: 4.9 },
          },
          itemDeliveryInfo: {
            shippingAllowed: true,
            deliveryOptions: [
              {
                carrier: "correos",
                cost: { amount: 2.59, currency: "EUR" },
                discountCost: { amount: 0, currency: "EUR" },
                method: "CARRIER_OFFICE",
              },
            ],
          },
        },
      },
    });
    const resPriv = extraerDetalleWallapopDeNextData(nextPriv, idenPro, {
      h1: "Bote de 30 Overgrips Wilson Pro",
      bodyText: "Daniel S.\n4.9\n(228)",
      imgs: [],
      jsonLds: [],
    });
    assert.ok(resPriv);
    assert.equal(resPriv.anuncio.vendedor, "Daniel S.");
    assert.equal(resPriv.anuncio.vendedor_valoracion, 4.9);
    assert.equal(resPriv.anuncio.vendedor_opiniones, 228);
    assert.equal(resPriv.anuncio.envio_eur, 0);
    assert.equal(resPriv.envioDetalle, "Envío gratis confirmado en ficha.");

    // Solo recogida en mano (shippingAllowed: false)
    const nextMano = JSON.stringify({
      props: {
        pageProps: {
          item: {
            title: { original: "Mesa escritorio madera" },
            price: { cash: { amount: 80 } },
            shipping: { isItemShippable: false, isShippingAllowedByUser: false },
          },
          itemDeliveryInfo: { shippingAllowed: false, deliveryOptions: [] },
        },
      },
    });
    const resMano = extraerDetalleWallapopDeNextData(nextMano, idenPro, {
      h1: "Mesa escritorio madera",
      bodyText: "Solo recogida",
      imgs: [],
      jsonLds: [],
    });
    assert.ok(resMano);
    assert.equal(resMano.anuncio.envio_disponible, false);
    assert.equal(resMano.anuncio.envio_eur, null);
    const estMano = construirEstimacionInspeccion(resMano.anuncio, resMano.envioDetalle);
    assert.ok(estMano);
    assert.equal(estMano.modalidad, "recogida");
    assert.equal(estMano.envio_eur, 0);
    assert.equal(estMano.envio_pendiente_confirmar, false);
    assert.equal(estMano.comisiones_estimadas_eur, 0);
    assert.equal(estMano.total_estimado_eur, 80);

    // Respaldo DOM sin __NEXT_DATA__ (Tienda verificada + envio desde)
    const resDom = extraerDetalleWallapopDeNextData(null, idenPro, {
      h1: "Pack 60 Overgrips",
      bodyText:
        "37 €\n3 plazos de 12,33 € sin intereses (0% TAE) con Klarna\nPadelShopPro\nTienda verificada\n4.8\n(310)\nEnvío a domicilio o a punto de recogida\ndesde 2,59 €",
      imgs: [],
      jsonLds: [],
    });
    assert.ok(resDom);
    assert.equal(resDom.anuncio.vendedor, "PadelShopPro (PRO)");
    assert.equal(resDom.anuncio.vendedor_valoracion, 4.8);
    assert.equal(resDom.anuncio.vendedor_opiniones, 310);
    assert.equal(resDom.anuncio.envio_eur, 2.59);
    assert.equal("vistas" in resDom.anuncio, false);
    assert.equal("favoritos" in resDom.anuncio, false);

    // Vistas, favoritos y fechas desde __NEXT_DATA__ (incluyendo 0; descarta inválidos).
    const nextMetricas = JSON.stringify({
      props: {
        pageProps: {
          item: {
            title: { original: "Teclado Ducky One 3" },
            price: { cash: { amount: 40 } },
            views: 475,
            favorites: 0,
            creationDate: 1790000000000,
            modifiedDate: 1790100000000,
          },
        },
      },
    });
    const resMetricas = extraerDetalleWallapopDeNextData(nextMetricas, idenPro, {
      h1: "Teclado Ducky One 3",
      bodyText: "",
      imgs: [],
      jsonLds: [],
    });
    assert.ok(resMetricas);
    assert.equal(resMetricas.anuncio.vistas, 475);
    assert.equal(resMetricas.anuncio.favoritos, 0);
    assert.equal(resMetricas.anuncio.fecha_publicacion, new Date(1790000000000).toISOString());
    assert.equal(resMetricas.anuncio.fecha_modificacion, new Date(1790100000000).toISOString());

    // Ficha real: sin creationDate y con «Editado hace…» en pantalla. No es la publicación.
    const fichaConFecha = (modifiedDate) =>
      extraerDetalleWallapopDeNextData(
        JSON.stringify({
          props: {
            pageProps: {
              item: {
                title: { original: "Teclado" },
                price: { cash: { amount: 25 } },
                modifiedDate,
              },
            },
          },
        }),
        idenPro,
        { h1: "Teclado", bodyText: "Editado hace 1 día\n825\n", imgs: [], jsonLds: [] },
      ).anuncio;
    const soloEditado = fichaConFecha(1790100000000);
    assert.equal(soloEditado.fecha_publicacion, null);
    assert.equal(soloEditado.fecha_modificacion, new Date(1790100000000).toISOString());
    // Una fecha fuera de rango se descarta en vez de lanzar RangeError.
    assert.equal("fecha_modificacion" in fichaConFecha(-1e16), false);

    const nextInvalidas = JSON.stringify({
      props: {
        pageProps: {
          item: {
            title: { original: "Teclado" },
            price: { cash: { amount: 25 } },
            views: -3,
            favorites: 1.5,
          },
        },
      },
    });
    const resInvalidas = extraerDetalleWallapopDeNextData(nextInvalidas, idenPro, {
      h1: "Teclado",
      bodyText: "",
      imgs: [],
      jsonLds: [],
    });
    assert.ok(resInvalidas);
    assert.equal("vistas" in resInvalidas.anuncio, false);
    assert.equal("favoritos" in resInvalidas.anuncio, false);
  });
});

describe("markets/providers", () => {
  it("extrae precio solo cuando es inequivoco y descarta envios, cuotas o rangos", () => {
    assert.equal(extraerPrecioConservador("Kindle Paperwhite - 95 €", null), 95);
    assert.equal(extraerPrecioConservador("Kindle Paperwhite € 149.90", null), 149.9);
    assert.equal(extraerPrecioConservador("Kindle Paperwhite", "Se vende por 119,50 EUR en Madrid"), 119.5);
    assert.equal(extraerPrecioConservador("Kindle Paperwhite", "Envío 4,99 €"), null);
    assert.equal(extraerPrecioConservador("Kindle Paperwhite", "Cuota 12 €/mes"), null);
    assert.equal(extraerPrecioConservador("Kindle Paperwhite", "Antes 140 €, ahora 95 € o 100 €"), null);
  });
});
