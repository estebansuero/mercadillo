import * as z from "zod/v4";
import { identificarAnuncio, mercados } from "./mercados.js";

// Todos los importes recibidos representan euros y admiten dos decimales.
const importe = z.number().min(0).max(1_000_000).multipleOf(0.01);
const importeAnuncio = importe.nullish();

export const esquemaBusqueda = z.strictObject({
  producto: z.string().trim().min(1).max(200).describe("Nombre o modelo del artículo"),
  mercados: z.array(z.enum(Object.keys(mercados))).min(1).max(4).optional(),
  presupuesto_eur: importe.optional().describe("Presupuesto total en euros"),
  localidad: z.string().trim().min(1).max(80).optional().describe("Localidad para la búsqueda web"),
});

export const esquemaBusquedaWeb = esquemaBusqueda.extend({
  limite_por_mercado: z.int().min(1).max(10).default(5),
});

export const esquemaComparacion = z.strictObject({
  anuncios: z.array(z.strictObject({
    url: z.string().trim().max(2048).refine(identificarAnuncio, "Usa la URL HTTPS de un anuncio compatible"),
    titulo: z.string().trim().min(1).max(300).nullish(),
    precio_eur: importeAnuncio,
    envio_eur: importeAnuncio.describe("0 si es gratuito o hay recogida. Null o ausente si se desconoce"),
    comisiones_eur: importeAnuncio.describe("0 si está confirmado que no las hay. Null o ausente si se desconocen"),
  })).min(1).max(50),
  presupuesto_eur: importe.optional(),
  precio_nuevo_eur: importe.optional().describe("Coste total de una referencia nueva comparable"),
});

export function prepararBusqueda(entrada) {
  const opciones = esquemaBusqueda.parse(entrada);
  const { producto, presupuesto_eur, localidad } = opciones;
  const seleccion = new Set(opciones.mercados ?? Object.keys(mercados));
  const texto = [producto, localidad].filter(Boolean).join(" ");

  return {
    producto,
    localidad: localidad ?? null,
    presupuesto_eur: presupuesto_eur ?? null,
    fuentes: Array.from(seleccion, (mercado) => {
      const fuente = mercados[mercado];
      const url = fuente.enlace(producto);
      const precioMaximo = fuente.parametroPrecio ? presupuesto_eur ?? null : null;
      if (precioMaximo !== null) url.searchParams.set(fuente.parametroPrecio, String(precioMaximo));

      return {
        mercado,
        url_busqueda: url.href,
        consulta_web: `${texto} site:${fuente.dominio}`,
        filtro_precio_articulo_eur: precioMaximo,
      };
    }),
  };
}

export function compararAnuncios(entrada) {
  const { anuncios, presupuesto_eur, precio_nuevo_eur } = esquemaComparacion.parse(entrada);
  const presupuesto = presupuesto_eur === undefined ? null : Math.round(presupuesto_eur * 100);
  const precioNuevo = precio_nuevo_eur === undefined ? null : Math.round(precio_nuevo_eur * 100);

  const comparacion = anuncios.map((anuncio) => {
    const { precio_eur = null, envio_eur = null, comisiones_eur = null } = anuncio;
    const importes = [precio_eur, envio_eur, comisiones_eur];
    const conocidos = importes.filter((valor) => valor !== null);
    const minimo = conocidos.reduce((suma, valor) => suma + Math.round(valor * 100), 0);
    const total = conocidos.length === importes.length ? minimo : null;

    let estadoPresupuesto = null;
    if (presupuesto !== null) {
      estadoPresupuesto = "por_confirmar";
      if (minimo > presupuesto) estadoPresupuesto = "fuera";
      else if (total !== null) estadoPresupuesto = "dentro";
    }

    return {
      ...identificarAnuncio(anuncio.url),
      titulo: anuncio.titulo ?? null,
      precio_eur,
      envio_eur,
      comisiones_eur,
      coste_minimo_eur: conocidos.length ? minimo / 100 : null,
      coste_total_eur: total === null ? null : total / 100,
      estado_presupuesto: estadoPresupuesto,
      ahorro_eur: precioNuevo !== null && total !== null ? (precioNuevo - total) / 100 : null,
    };
  });

  // Prioriza los totales completos. Entre los incompletos, ordena por el importe conocido.
  comparacion.sort((a, b) => {
    const porDatosCompletos = Number(a.coste_total_eur === null) - Number(b.coste_total_eur === null);
    return porDatosCompletos || (a.coste_minimo_eur ?? Infinity) - (b.coste_minimo_eur ?? Infinity);
  });

  return {
    presupuesto_eur: presupuesto_eur ?? null,
    precio_nuevo_eur: precio_nuevo_eur ?? null,
    anuncios: comparacion,
  };
}
