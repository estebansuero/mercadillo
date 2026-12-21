import { aCentimos, calcularCosteEfectivo, desdeCentimos } from "./fees.js";
import {
  CompareInputSchema,
  type CompareInput,
  type EstadoPresupuesto,
  type Mercado,
  type ModalidadCompra,
} from "./schema.js";

export interface AnuncioComparado {
  mercado: Mercado | null;
  id: string | null;
  url: string;
  titulo: string | null;
  precio_eur: number | null;
  envio_eur: number | null;
  comisiones_eur: number | null;
  coste_minimo_eur: number | null;
  coste_total_eur: number | null;
  sobrecoste_plataforma_estimado_eur: number | null;
  coste_con_comision_estimada_eur: number | null;
  coste_estimado_eur: number | null;
  coste_es_estimado: boolean;
  envio_confirmado_eur: number | null;
  envio_pendiente_confirmar: boolean;
  comisiones_estimadas_eur: number | null;
  estado_presupuesto: EstadoPresupuesto | null;
  estado_presupuesto_estimado: EstadoPresupuesto | null;
  /** Subasta de eBay: el precio es la puja actual y puede subir. */
  es_subasta: boolean;
  ahorro_eur: number | null;
  ahorro_estimado_eur: number | null;
  nota_estimacion: string | null;
}

export interface ResultadoComparacion {
  presupuesto_eur: number | null;
  precio_nuevo_eur: number | null;
  modalidad: ModalidadCompra;
  anuncios: AnuncioComparado[];
}

// Milanuncios no está: con envío cobra la comisión de Milanuncios Express (7 % + 0,10 €,
// mín. 1,70 €, máx. 30 €), que se estima salvo que el agente pase `comisiones_eur`.
const MERCADOS_SIN_COMISION_COMPRADOR: ReadonlySet<Mercado> = new Set([
  "cashconverters",
  "ebay",
]);

function mercadoDesdeUrl(url: string): Mercado | undefined {
  if (!URL.canParse(url)) return undefined;
  const host = new URL(url).hostname.toLowerCase();
  if (host.endsWith("wallapop.com")) return "wallapop";
  if (host.endsWith("vinted.es")) return "vinted";
  if (host.endsWith("milanuncios.com")) return "milanuncios";
  if (host.endsWith("ebay.es")) return "ebay";
  if (host.endsWith("cashconverters.es")) return "cashconverters";
  return undefined;
}

function formatearEurNota(valor: number): string {
  return `${valor.toFixed(2).replace(".", ",").replace(/,00$/, "")} €`;
}

/**
 * Con el envío ya confirmado (ficha inspeccionada o importe dado por el agente), la
 * nota de la plataforma no debe seguir diciendo que el envío «debe confirmarse en el
 * anuncio»: se quita esa coletilla y se indica el importe confirmado.
 */
export function ajustarNotaEnvioConfirmado(nota: string | null, envioEur: number): string {
  const base = (nota ?? "")
    .replace(
      /;?\s*(?:para [^.;]*?\s)?el envío (?:depende|varía)[^.;]*?(?:;\s*)?(?:debe confirmarse|confirma el importe) en (?:el anuncio|la ficha)/gi,
      "",
    )
    .replace(/\.;\s*(\p{Ll})/gu, (_, letra: string) => `. ${letra.toUpperCase()}`)
    .replace(/\.{2,}/g, ".")
    .replace(/\s+\./g, ".")
    .trim();
  if (/env[ií]o gratis confirmado|env[ií]o confirmado/i.test(base)) return base;
  const confirmado =
    envioEur === 0 ? "Envío gratis confirmado." : `Envío confirmado: ${formatearEurNota(envioEur)}.`;
  return base ? `${base} ${confirmado}` : confirmado;
}

export function compararAnuncios(entrada: CompareInput): ResultadoComparacion {
  const {
    anuncios,
    presupuesto_eur,
    precio_nuevo_eur,
    modalidad,
    incluir_estimacion,
  } = CompareInputSchema.parse(entrada);

  const presupuestoCents =
    presupuesto_eur === undefined ? null : aCentimos(presupuesto_eur);
  const precioNuevoCents =
    precio_nuevo_eur === undefined ? null : aCentimos(precio_nuevo_eur);

  const comparacion: AnuncioComparado[] = anuncios.map((anuncioEntrada) => {
    const anuncio = {
      ...anuncioEntrada,
      mercado: anuncioEntrada.mercado ?? mercadoDesdeUrl(anuncioEntrada.url),
    };
    const precio_eur = anuncio.precio_eur ?? null;
    // Importes que la política de la plataforma deja confirmados aunque el agente no los pase:
    // sin comisión al comprador en Cash Converters y eBay; envío gratis en
    // Cash Converters >= 50 €; y 0 € de envío/comisión en recogida.
    const politica =
      precio_eur !== null && anuncio.mercado
        ? calcularCosteEfectivo(
            {
              mercado: anuncio.mercado,
              precio_eur,
              envio_eur: null,
              comisiones_eur: null,
              envio_disponible: anuncio.envio_disponible ?? null,
            },
            modalidad,
          )
        : null;
    const envio_eur =
      anuncio.envio_eur ??
      (politica && !politica.envio_pendiente_confirmar ? politica.envio_confirmado_eur : null);
    const comisiones_eur =
      anuncio.comisiones_eur ??
      (anuncio.mercado &&
      (modalidad === "recogida" ||
        anuncio.envio_disponible === false ||
        MERCADOS_SIN_COMISION_COMPRADOR.has(anuncio.mercado))
        ? 0
        : null);
    // En una subasta el precio es la puja actual: el final puede subir, así que nunca
    // se da por «dentro» del presupuesto.
    const esSubasta = anuncio.es_subasta === true;

    const importes = [precio_eur, envio_eur, comisiones_eur];
    const conocidos = importes.filter((v): v is number => v !== null);
    const minimoCents = conocidos.reduce((suma, v) => suma + aCentimos(v), 0);
    const totalCents =
      conocidos.length === importes.length ? minimoCents : null;

    let estadoPresupuesto: EstadoPresupuesto | null = null;
    if (presupuestoCents !== null) {
      estadoPresupuesto = "por_confirmar";
      if (conocidos.length > 0 && minimoCents > presupuestoCents) {
        estadoPresupuesto = "fuera";
      } else if (totalCents !== null && !esSubasta) {
        estadoPresupuesto = "dentro";
      }
    }

    const estimacion = incluir_estimacion
      ? calcularCosteEfectivo(
          {
            mercado: anuncio.mercado,
            precio_eur,
            envio_eur,
            comisiones_eur,
            envio_disponible: anuncio.envio_disponible ?? null,
          },
          modalidad,
        )
      : null;

    const costeConComisionCents =
      estimacion?.coste_articulo_mas_comision_eur !== null &&
      estimacion?.coste_articulo_mas_comision_eur !== undefined
        ? aCentimos(estimacion.coste_articulo_mas_comision_eur)
        : precio_eur !== null
          ? aCentimos(precio_eur) +
            (comisiones_eur !== null ? aCentimos(comisiones_eur) : 0)
          : null;

    const estimadoCents =
      estimacion?.coste_estimado_eur !== null &&
      estimacion?.coste_estimado_eur !== undefined
        ? aCentimos(estimacion.coste_estimado_eur)
        : totalCents;

    let estadoPresupuestoEstimado: EstadoPresupuesto | null = null;
    if (presupuestoCents !== null) {
      if (estimadoCents !== null) {
        estadoPresupuestoEstimado =
          estimadoCents > presupuestoCents
            ? "fuera"
            : esSubasta
              ? "por_confirmar"
              : "dentro";
      } else if (
        (conocidos.length > 0 && minimoCents > presupuestoCents) ||
        (costeConComisionCents !== null &&
          costeConComisionCents > presupuestoCents)
      ) {
        estadoPresupuestoEstimado = "fuera";
      } else {
        estadoPresupuestoEstimado = "por_confirmar";
      }
    }

    const envioConfirmado = estimacion
      ? estimacion.envio_confirmado_eur
      : envio_eur;

    return {
      mercado: anuncio.mercado ?? null,
      id: anuncio.id ?? null,
      url: anuncio.url,
      titulo: anuncio.titulo ?? null,
      precio_eur,
      envio_eur,
      comisiones_eur,
      coste_minimo_eur: conocidos.length ? desdeCentimos(minimoCents) : null,
      coste_total_eur: totalCents === null ? null : desdeCentimos(totalCents),
      sobrecoste_plataforma_estimado_eur:
        estimacion?.sobrecoste_plataforma_estimado_eur ?? comisiones_eur,
      coste_con_comision_estimada_eur:
        costeConComisionCents === null
          ? null
          : desdeCentimos(costeConComisionCents),
      coste_estimado_eur:
        estimadoCents === null ? null : desdeCentimos(estimadoCents),
      coste_es_estimado: estimacion?.estimado ?? false,
      envio_confirmado_eur: envioConfirmado,
      envio_pendiente_confirmar: envioConfirmado === null,
      comisiones_estimadas_eur: estimacion?.comisiones_eur ?? comisiones_eur,
      estado_presupuesto: estadoPresupuesto,
      estado_presupuesto_estimado: estadoPresupuestoEstimado,
      es_subasta: esSubasta,
      ahorro_eur:
        precioNuevoCents !== null && totalCents !== null
          ? desdeCentimos(precioNuevoCents - totalCents)
          : null,
      ahorro_estimado_eur:
        precioNuevoCents !== null && estimadoCents !== null
          ? desdeCentimos(precioNuevoCents - estimadoCents)
          : null,
      nota_estimacion:
        estimacion &&
        envioConfirmado !== null &&
        modalidad === "envio" &&
        anuncio.envio_disponible !== false
          ? ajustarNotaEnvioConfirmado(estimacion.nota, envioConfirmado)
          : (estimacion?.nota ?? null),
    };
  });

  // Prioriza totales confirmados completos; luego ordena por coste mínimo y coste con comisión.
  comparacion.sort((a, b) => {
    const porDatosCompletos =
      Number(a.coste_total_eur === null) - Number(b.coste_total_eur === null);
    if (porDatosCompletos !== 0) return porDatosCompletos;
    const porMinimo =
      (a.coste_minimo_eur ?? Infinity) - (b.coste_minimo_eur ?? Infinity);
    if (porMinimo !== 0) return porMinimo;
    return (
      (a.coste_con_comision_estimada_eur ?? Infinity) -
      (b.coste_con_comision_estimada_eur ?? Infinity)
    );
  });

  return {
    presupuesto_eur: presupuesto_eur ?? null,
    precio_nuevo_eur: precio_nuevo_eur ?? null,
    modalidad,
    anuncios: comparacion,
  };
}
