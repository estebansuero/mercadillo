import { identificarAnuncio } from "./mercados.js";
import { esquemaBusquedaWeb, prepararBusqueda } from "./mercadillo.js";

async function consultarFuente(fuente, limite, apiKey) {
  const url = new URL("https://api.search.brave.com/res/v1/web/search");
  url.search = new URLSearchParams({
    q: fuente.consulta_web,
    country: "ES",
    search_lang: "es",
    count: "20",
    result_filter: "web",
    text_decorations: "false",
  }).toString();

  try {
    const respuesta = await fetch(url, {
      headers: { Accept: "application/json", "X-Subscription-Token": apiKey },
      signal: AbortSignal.timeout(10_000),
      redirect: "error",
    });
    if (!respuesta.ok) {
      return { ...fuente, estado: "error", error: `Brave Search respondió con HTTP ${respuesta.status}.` };
    }

    const datos = await respuesta.json();
    if (datos?.type !== "search" || (datos.web && !Array.isArray(datos.web.results))) {
      return { ...fuente, estado: "error", error: "Brave Search devolvió una respuesta inesperada." };
    }

    const candidatos = new Map();
    for (const resultado of datos.web?.results ?? []) {
      const anuncio = identificarAnuncio(resultado?.url);
      if (!anuncio || anuncio.mercado !== fuente.mercado || candidatos.has(anuncio.id)) continue;
      const titulo = typeof resultado.title === "string" ? resultado.title.trim().slice(0, 300) : "";
      candidatos.set(anuncio.id, { url: anuncio.url, titulo: titulo || null });
      if (candidatos.size === limite) break;
    }

    return { ...fuente, estado: "ok", candidatos: [...candidatos.values()] };
  } catch (error) {
    const mensaje = error.name === "TimeoutError"
      ? "Brave Search tardó más de 10 segundos en responder."
      : "No se pudo leer la respuesta de Brave Search.";
    return { ...fuente, estado: "error", error: mensaje };
  }
}

export function claveBrave() {
  return process.env.BRAVE_SEARCH_API_KEY?.trim();
}

export async function buscarAnuncios(entrada) {
  const apiKey = claveBrave();
  if (!apiKey) {
    throw new Error("Configura BRAVE_SEARCH_API_KEY o usa preparar con el buscador de tu agente.");
  }
  const { limite_por_mercado, ...opciones } = esquemaBusquedaWeb.parse(entrada);
  const plan = prepararBusqueda(opciones);
  const fuentes = await Promise.all(plan.fuentes.map((fuente) => consultarFuente(fuente, limite_por_mercado, apiKey)));

  return {
    ...plan,
    proveedor: "brave_search",
    aviso: "Los candidatos proceden de un índice web. Comprueba disponibilidad, estado y costes en el anuncio. El presupuesto solo se aplica en los enlaces de búsqueda que admiten filtro de precio.",
    fuentes,
  };
}
