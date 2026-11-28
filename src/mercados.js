function enlace(base, parametros) {
  const url = new URL(base);
  url.search = new URLSearchParams(parametros).toString();
  return url;
}

export const mercados = {
  wallapop: {
    dominio: "es.wallapop.com",
    dominios: ["es.wallapop.com", "wallapop.com", "www.wallapop.com"],
    rutaAnuncio: /^\/item\/[^/]+-(\d+)\/?$/,
    parametroPrecio: "max_sale_price",
    enlace: (producto) => enlace(
      "https://es.wallapop.com/search",
      { keywords: producto },
    ),
  },
  milanuncios: {
    dominio: "www.milanuncios.com",
    dominios: ["www.milanuncios.com", "milanuncios.com"],
    rutaAnuncio: /^\/[^/]+\/[^/]+-(\d{6,})\.htm\/?$/,
    enlace: (producto) => {
      const slug = producto.normalize("NFD")
        .replace(/\p{Mark}+/gu, "")
        .toLowerCase()
        .match(/[\p{Letter}\p{Number}]+/gu)?.join("-");
      return new URL(slug
        ? `https://www.milanuncios.com/anuncios/${encodeURIComponent(slug)}.htm`
        : "https://www.milanuncios.com/");
    },
  },
  vinted: {
    dominio: "www.vinted.es",
    dominios: ["www.vinted.es", "vinted.es"],
    rutaAnuncio: /^\/items\/(\d+)(?:-[^/]+)?\/?$/,
    parametroPrecio: "price_to",
    enlace: (producto) => enlace(
      "https://www.vinted.es/catalog",
      { search_text: producto, currency: "EUR" },
    ),
  },
  ebay: {
    dominio: "www.ebay.es",
    dominios: ["www.ebay.es", "ebay.es"],
    rutaAnuncio: /^\/itm\/(?:[^/]+\/)?(\d{9,})\/?$/,
    parametroPrecio: "_udhi",
    enlace: (producto) => enlace(
      "https://www.ebay.es/sch/i.html",
      { _nkw: producto, LH_ItemCondition: "3000" },
    ),
  },
};

export function identificarAnuncio(valor) {
  if (typeof valor !== "string" || !URL.canParse(valor)) return null;
  const url = new URL(valor);
  if (url.protocol !== "https:" || url.username || url.password || url.port) return null;

  for (const [mercado, fuente] of Object.entries(mercados)) {
    if (!fuente.dominios.includes(url.hostname)) continue;
    const coincidencia = url.pathname.match(fuente.rutaAnuncio);
    if (!coincidencia) return null;

    const id = coincidencia[1];
    const ruta = mercado === "ebay" ? `/itm/${id}` : url.pathname.replace(/\/$/, "");
    return { mercado, id, url: `https://${fuente.dominio}${ruta}` };
  }
  return null;
}
