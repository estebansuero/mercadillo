import type { Mercado, ModalidadCompra } from "./schema.js";

export interface EstimacionCostePlataforma {
  mercado: Mercado;
  modalidad: ModalidadCompra;
  precio_eur: number | null;
  envio_eur: number | null;
  envio_confirmado_eur: number | null;
  envio_pendiente_confirmar: boolean;
  comisiones_estimadas_eur: number | null;
  sobrecoste_plataforma_estimado_eur: number | null;
  coste_articulo_mas_comision_eur: number | null;
  total_estimado_eur: number | null;
  estimado: boolean;
  nota: string;
}

export interface CosteEfectivoInput {
  mercado?: Mercado;
  precio_eur: number | null;
  envio_eur?: number | null;
  comisiones_eur?: number | null;
  /** `false` = el vendedor solo vende en persona (p. ej. Wallapop «Sólo venta en persona»). */
  envio_disponible?: boolean | null;
}

export interface CosteEfectivoResultado {
  envio_eur: number | null;
  envio_confirmado_eur: number | null;
  envio_pendiente_confirmar: boolean;
  comisiones_eur: number | null;
  sobrecoste_plataforma_estimado_eur: number | null;
  coste_articulo_mas_comision_eur: number | null;
  coste_estimado_eur: number | null;
  estimado: boolean;
  nota: string | null;
}

export function aCentimos(euros: number): number {
  return Math.round(euros * 100);
}

export function desdeCentimos(centimos: number): number {
  return Math.round(centimos) / 100;
}

export function redondearEuros(euros: number): number {
  return Math.round(euros * 100) / 100;
}

const CASHCONVERTERS_ENVIO_GRATIS_MIN_EUR = 50;

/**
 * Estima de forma honesta el sobrecoste de plataforma en España sin inventar gastos de envío.
 *
 * Modelo de envío en 2 pasos:
 * - `envio_eur` es `0` únicamente cuando está confirmado por modalidad (`recogida`) o política
 *   explícita (`cashconverters` >= 50 €).
 * - En el resto de casos `envio_eur` es `null` (`envio_pendiente_confirmar: true`) y debe
 *   confirmarse en la ficha del anuncio (p. ej. con `inspeccionar_anuncio`).
 */
export function estimarCostePlataforma(
  mercado: Mercado,
  precio_eur: number | null,
  modalidad: ModalidadCompra = "envio",
): EstimacionCostePlataforma {
  const precioRedondeado =
    precio_eur === null ? null : redondearEuros(precio_eur);

  if (modalidad === "recogida") {
    const nota =
      mercado === "vinted"
        ? "Recogida en mano: 0 € de envío y 0 € de comisión (nota: Vinted opera habitualmente solo con envío)."
        : "Recogida en mano/tienda: 0 € de envío y 0 € de comisión de plataforma.";
    return {
      mercado,
      modalidad,
      precio_eur: precioRedondeado,
      envio_eur: 0,
      envio_confirmado_eur: 0,
      envio_pendiente_confirmar: false,
      comisiones_estimadas_eur: 0,
      sobrecoste_plataforma_estimado_eur: 0,
      coste_articulo_mas_comision_eur: precioRedondeado,
      total_estimado_eur: precioRedondeado,
      estimado: false,
      nota,
    };
  }

  switch (mercado) {
    case "wallapop": {
      let comision: number | null = null;
      if (precioRedondeado !== null) {
        if (precioRedondeado === 0) {
          comision = 0;
        } else {
          // Curva continua suave (sin saltos al cruzar 100 €):
          // max(1,99 €, min(precio, 100) * 8 % + max(0, precio - 100) * 7 %)
          const cents = aCentimos(precioRedondeado);
          const tramo1 = Math.min(cents, 10_000);
          const tramo2 = Math.max(0, cents - 10_000);
          const calculada = Math.round(tramo1 * 0.08 + tramo2 * 0.07);
          comision = desdeCentimos(Math.max(199, calculada));
        }
      }
      const articuloMasComision =
        precioRedondeado !== null && comision !== null
          ? desdeCentimos(aCentimos(precioRedondeado) + aCentimos(comision))
          : null;
      return {
        mercado,
        modalidad,
        precio_eur: precioRedondeado,
        envio_eur: null,
        envio_confirmado_eur: null,
        envio_pendiente_confirmar: true,
        comisiones_estimadas_eur: comision,
        sobrecoste_plataforma_estimado_eur: comision,
        coste_articulo_mas_comision_eur: articuloMasComision,
        total_estimado_eur: null,
        estimado: true,
        nota: "Seguro Wallapop Envíos orientativo (mín. 1,99 €; 8 % primeros 100 € + 7 % resto). El envío depende del peso/transportista y debe confirmarse en el anuncio.",
      };
    }

    case "vinted": {
      const comision =
        precioRedondeado === null
          ? null
          : desdeCentimos(70 + Math.round(aCentimos(precioRedondeado) * 0.05));
      const articuloMasComision =
        precioRedondeado !== null && comision !== null
          ? desdeCentimos(aCentimos(precioRedondeado) + aCentimos(comision))
          : null;
      return {
        mercado,
        modalidad,
        precio_eur: precioRedondeado,
        envio_eur: null,
        envio_confirmado_eur: null,
        envio_pendiente_confirmar: true,
        comisiones_estimadas_eur: comision,
        sobrecoste_plataforma_estimado_eur: comision,
        coste_articulo_mas_comision_eur: articuloMasComision,
        total_estimado_eur: null,
        estimado: true,
        nota: "Protección al comprador de Vinted orientativa (0,70 € + 5 %). El envío varía según tamaño, país y punto de recogida; confirma el importe en el anuncio.",
      };
    }

    case "cashconverters": {
      const envioGratis =
        precioRedondeado !== null &&
        precioRedondeado >= CASHCONVERTERS_ENVIO_GRATIS_MIN_EUR;
      const envio = envioGratis ? 0 : null;
      const total = envioGratis ? precioRedondeado : null;
      return {
        mercado,
        modalidad,
        precio_eur: precioRedondeado,
        envio_eur: envio,
        envio_confirmado_eur: envio,
        envio_pendiente_confirmar: !envioGratis,
        comisiones_estimadas_eur: 0,
        sobrecoste_plataforma_estimado_eur: 0,
        coste_articulo_mas_comision_eur: precioRedondeado,
        total_estimado_eur: total,
        estimado: !envioGratis,
        nota: envioGratis
          ? "Sin comisión al comprador y envío gratis confirmado en Cash Converters para pedidos >= 50 €."
          : "Sin comisión al comprador; para pedidos < 50 € el envío depende de la tienda/producto y debe confirmarse en la ficha.",
      };
    }

    case "ebay":
      return {
        mercado,
        modalidad,
        precio_eur: precioRedondeado,
        envio_eur: null,
        envio_confirmado_eur: null,
        envio_pendiente_confirmar: true,
        comisiones_estimadas_eur: 0,
        sobrecoste_plataforma_estimado_eur: 0,
        coste_articulo_mas_comision_eur: precioRedondeado,
        total_estimado_eur: null,
        estimado: true,
        nota: "eBay no cobra comisión al comprador; el envío depende de cada vendedor y debe confirmarse en el anuncio.",
      };

    case "milanuncios": {
      const comision =
        precioRedondeado === null ? null : comisionMilanunciosExpress(precioRedondeado);
      const articuloMasComision =
        precioRedondeado !== null && comision !== null
          ? desdeCentimos(aCentimos(precioRedondeado) + aCentimos(comision))
          : null;
      return {
        mercado,
        modalidad,
        precio_eur: precioRedondeado,
        envio_eur: null,
        envio_confirmado_eur: null,
        envio_pendiente_confirmar: true,
        comisiones_estimadas_eur: comision,
        sobrecoste_plataforma_estimado_eur: comision,
        coste_articulo_mas_comision_eur: articuloMasComision,
        total_estimado_eur: null,
        estimado: true,
        nota: "Comisión de compra protegida de Milanuncios Express (7 % + 0,10 €, mín. 1,70 €, máx. 30 €). El envío depende del vendedor/transportista y debe confirmarse en el anuncio; en trato en persona no hay comisión.",
      };
    }
  }
}

/**
 * Comisión al comprador de Milanuncios Express (compra con envío y pago protegido):
 * 7 % + 0,10 €, con mínimo 1,70 € y máximo 30 €, calculada en céntimos enteros.
 * Fuente: ayuda.milanuncios.com. Un artículo a 0 € no paga comisión.
 */
export function comisionMilanunciosExpress(precio_eur: number): number {
  if (precio_eur <= 0) return 0;
  const cents = aCentimos(precio_eur);
  return desdeCentimos(Math.min(3000, Math.max(170, Math.round(cents * 0.07) + 10)));
}

/**
 * Combina los importes confirmados del anuncio con la estimación de comisión de plataforma
 * (sin inventar nunca gastos de envío).
 */
export function calcularCosteEfectivo(
  anuncio: CosteEfectivoInput,
  modalidadPedida: ModalidadCompra = "envio",
): CosteEfectivoResultado {
  // Si el anuncio solo admite venta en persona, se paga en mano: sin envío ni la
  // comisión de compra protegida de la plataforma, aunque se analice en modo envío.
  const modalidad: ModalidadCompra =
    anuncio.envio_disponible === false ? "recogida" : modalidadPedida;
  const precio = anuncio.precio_eur ?? null;
  const envioConfirmado = anuncio.envio_eur ?? null;
  const comisionesConfirmadas = anuncio.comisiones_eur ?? null;

  const estimacion = anuncio.mercado
    ? estimarCostePlataforma(anuncio.mercado, precio, modalidad)
    : null;

  const envioEfectivo =
    envioConfirmado !== null
      ? redondearEuros(envioConfirmado)
      : estimacion
        ? estimacion.envio_eur
        : modalidad === "recogida"
          ? 0
          : null;

  const comisionesEfectivas =
    comisionesConfirmadas !== null
      ? redondearEuros(comisionesConfirmadas)
      : estimacion
        ? estimacion.comisiones_estimadas_eur
        : modalidad === "recogida"
          ? 0
          : null;

  const usoEstimacionComision =
    comisionesConfirmadas === null &&
    comisionesEfectivas !== null &&
    comisionesEfectivas > 0;

  const envioPendiente = envioEfectivo === null;

  const articuloMasComision =
    precio !== null && comisionesEfectivas !== null
      ? desdeCentimos(aCentimos(precio) + aCentimos(comisionesEfectivas))
      : precio;

  const costeEstimado =
    precio !== null && envioEfectivo !== null && comisionesEfectivas !== null
      ? desdeCentimos(
          aCentimos(precio) +
            aCentimos(envioEfectivo) +
            aCentimos(comisionesEfectivas),
        )
      : null;

  return {
    envio_eur: envioEfectivo,
    envio_confirmado_eur: envioEfectivo,
    envio_pendiente_confirmar: envioPendiente,
    comisiones_eur: comisionesEfectivas,
    sobrecoste_plataforma_estimado_eur: comisionesEfectivas,
    coste_articulo_mas_comision_eur: articuloMasComision,
    coste_estimado_eur: costeEstimado,
    estimado: usoEstimacionComision || envioPendiente,
    nota: estimacion?.nota ?? null,
  };
}

// ─── Opciones de entrega: con envío y en persona / en tienda ─────────────────

export interface OpcionEntrega {
  /** true sí, false no, null no se sabe sin inspeccionar la ficha. */
  posible: boolean | null;
  /** Coste total para el comprador por esta vía (null si falta un dato, p. ej. el envío). */
  coste_eur: number | null;
  /** Dónde y en qué condiciones (texto para el agente y el usuario). */
  detalle: string;
}

export interface OpcionesEntrega {
  envio: OpcionEntrega;
  en_persona: OpcionEntrega;
}

export interface OpcionesEntregaInput extends CosteEfectivoInput {
  mercado: Mercado;
  ubicacion?: string | null;
  /** Origen del envío deducido de la ubicación (fuera de la UE suma IVA de importación). */
  origen?: "es" | "es_canarias" | "ue" | "fuera_ue" | null;
}

/** IVA de importación en España para envíos desde fuera de la UE. */
export const IVA_IMPORTACION = 0.21;

/**
 * Las dos formas de comprar un anuncio y lo que cuesta cada una. Son datos por
 * plataforma, sin decidir nada: el agente compara la ubicación con la del usuario
 * y sugiere la recogida si le compensa, dando los dos precios.
 */
export function opcionesEntrega(anuncio: OpcionesEntregaInput): OpcionesEntrega {
  const precio = anuncio.precio_eur;
  const donde = anuncio.ubicacion?.trim() || null;
  const conEnvio = calcularCosteEfectivo({ ...anuncio, envio_disponible: true }, "envio");
  let costeEnvio = conEnvio.coste_estimado_eur;
  let detalleEnvio =
    costeEnvio !== null
      ? `precio + envío + comisión${conEnvio.estimado ? " (orientativo)" : ""}`
      : `precio + comisión ${conEnvio.coste_articulo_mas_comision_eur ?? "?"} € + envío pendiente de confirmar en la ficha`;
  if (anuncio.origen === "fuera_ue") {
    // El IVA de importación se paga al recibirlo, sobre precio + envío; el transportista
    // puede cobrar además la gestión aduanera.
    if (costeEnvio !== null) {
      const iva = desdeCentimos(Math.round(aCentimos(costeEnvio) * IVA_IMPORTACION));
      costeEnvio = desdeCentimos(aCentimos(costeEnvio) + aCentimos(iva));
      detalleEnvio += ` + IVA de importación 21 % (~${iva} €), más la posible gestión aduanera del transportista`;
    } else {
      detalleEnvio += "; además, IVA de importación del 21 % y posible gestión aduanera";
    }
  } else if (anuncio.origen === "es_canarias") {
    detalleEnvio += "; desde Canarias, Ceuta o Melilla puede haber DUA y gestión aduanera";
  }
  const envio = (posible: boolean | null): OpcionEntrega =>
    posible === false
      ? { posible: false, coste_eur: null, detalle: "el vendedor no hace envíos" }
      : { posible, coste_eur: costeEnvio, detalle: detalleEnvio };

  // Vendedor en otro país: no hay recogida que sugerir a alguien en España.
  if (anuncio.origen === "ue" || anuncio.origen === "fuera_ue") {
    return {
      envio: envio(anuncio.envio_disponible ?? true),
      en_persona: {
        posible: false,
        coste_eur: null,
        detalle: `vendedor en ${donde ?? "otro país"}: sin recogida en persona desde España`,
      },
    };
  }

  switch (anuncio.mercado) {
    case "wallapop":
      return {
        envio: envio(anuncio.envio_disponible ?? null),
        en_persona: {
          posible: true,
          coste_eur: precio,
          detalle:
            (anuncio.envio_disponible === false ? "solo venta en persona" : "quedando con el vendedor") +
            (donde ? ` en ${donde}` : " (ubicación en la ficha)") +
            ": pago en mano, sin comisión ni la protección de Wallapop",
        },
      };
    case "milanuncios":
      return {
        envio: envio(anuncio.envio_disponible ?? null),
        en_persona: {
          posible: true,
          coste_eur: precio,
          detalle: `trato en persona${donde ? ` en ${donde}` : ""}: pago en mano, sin intermediario`,
        },
      };
    case "cashconverters":
      return {
        envio: envio(true),
        en_persona: {
          posible: true,
          coste_eur: precio,
          detalle: `recogida gratis${donde ? ` hoy en la tienda de ${donde}` : ""} o en cualquier tienda en 24/48 h, con la misma garantía`,
        },
      };
    case "vinted":
      // Vinted solo vende con envío. Si el vendedor está cerca, quedar ahorra el envío
      // y la tasa (y un paquete menos), pero es un acuerdo fuera de la plataforma.
      return {
        envio: envio(true),
        en_persona: {
          posible: null,
          coste_eur: precio,
          detalle:
            (donde
              ? `vendedor en ${donde}: si te queda cerca, puedes proponerle quedar por mensaje`
              : "Vinted no da la ubicación en la búsqueda (inspecciona la ficha para verla); si el vendedor está cerca, puedes proponerle quedar por mensaje") +
            ": te ahorras el envío y la tasa de Vinted y un paquete menos, pero pagarías fuera de Vinted y sin su protección",
        },
      };
    case "ebay":
      return {
        envio: envio(anuncio.envio_disponible ?? true),
        en_persona: {
          posible: null,
          coste_eur: null,
          detalle: "solo si la ficha ofrece «recogida en persona» (poco habitual)",
        },
      };
  }
}
