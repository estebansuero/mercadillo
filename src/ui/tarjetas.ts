import {
  App,
  applyDocumentTheme,
  applyHostFonts,
  applyHostStyleVariables,
  type McpUiHostContext,
} from "@modelcontextprotocol/ext-apps/app-with-deps";

type MercadoId =
  | "wallapop"
  | "vinted"
  | "milanuncios"
  | "ebay"
  | "cashconverters";

interface AnuncioTarjeta {
  mercado?: MercadoId | string | null;
  id?: string | null;
  url: string;
  titulo?: string | null;
  precio_eur?: number | null;
  coste_estimado_eur?: number | null;
  /** Artículo + comisión de plataforma (sin el envío, si falta confirmarlo). */
  coste_articulo_mas_comision_eur?: number | null;
  envio_eur?: number | null;
  envio_confirmado_eur?: number | null;
  envio_disponible?: boolean | null;
  ubicacion?: string | null;
  estado?: string | null;
  imagen_url?: string | null;
  imagenes?: string[] | null;
  reservado?: boolean | null;
  /** Subasta de eBay: el precio es la puja actual. */
  es_subasta?: boolean | null;
  desviacion_pct?: number | null;
}

interface PayloadTarjetas {
  producto?: string | null;
  anuncios?: AnuncioTarjeta[];
  anuncios_en_lote?: number;
  total_despues?: number;
  estadisticas?: {
    mediana_eur?: number | null;
    total_validos?: number;
  } | null;
}

type OrdenVista = "original" | "baratos" | "caros";

const LIMITE_INICIAL = 12;

const MERCADOS_META: Record<
  MercadoId,
  { nombre: string; corto: string; soloLogo?: boolean }
> = {
  wallapop: { nombre: "Wallapop", corto: "Wallapop" },
  vinted: { nombre: "Vinted", corto: "Vinted" },
  ebay: { nombre: "eBay", corto: "eBay", soloLogo: true },
  milanuncios: { nombre: "Milanuncios", corto: "Milanuncios" },
  cashconverters: { nombre: "Cash Converters", corto: "Cash Conv." },
};

const SVG_NS = "http://www.w3.org/2000/svg";

function crearSvgElemento<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string>,
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, v);
  }
  return el;
}

/** Iconos oficiales vectoriales de cada plataforma (sin dependencias externas). */
function crearIconoMercado(mercado: string | null | undefined): HTMLElement | null {
  const wrap = document.createElement("span");
  wrap.className =
    mercado === "ebay" ? "mc-icon mc-icon--ebay" : "mc-icon";
  wrap.setAttribute("aria-hidden", "true");

  if (mercado === "wallapop") {
    const svg = crearSvgElemento("svg", {
      viewBox: "2 2 36 36",
      fill: "none",
    });
    svg.appendChild(
      crearSvgElemento("path", {
        fill: "#13c1ac",
        "fill-rule": "evenodd",
        "clip-rule": "evenodd",
        d: "M23.504 3.273c-3.81 0-6.557 2.015-8.123 4.168a.273.273 0 0 1-.368.069 7.47 7.47 0 0 0-4.054-1.19c-4.027 0-7.518 3.365-7.518 7.515 0 3.167 1.767 5.273 2.768 6.078.108.087.137.24.063.358-.659 1.075-1.317 2.982-1.317 4.399 0 4.364 3.509 7.902 7.875 7.902 1.346 0 2.36-.25 2.779-.374a.275.275 0 0 1 .316.123c.75 1.275 3.043 3.683 6.874 3.683 3.923 0 7.773-3.072 8.121-7.268a.275.275 0 0 1 .222-.245c3.528-.663 6.04-3.949 6.04-7.55 0-3.586-2.16-5.651-3.44-6.498a.27.27 0 0 1-.12-.25c.395-4.78-3.278-10.92-10.118-10.92M8.39 24.191c0-.874.193-1.764.653-2.578.027-.049.132-.203.305-.162.687.192 1.368.29 2.19.29.834 0 1.455-.663 1.455-1.477 0-.752-.571-1.462-1.55-1.462-1.867 0-4.323-1.624-4.323-4.62 0-2.575 2.06-4.57 4.492-4.57.944 0 1.748.182 2.757.808q.107.069.22.149c.306.216.665.47 1.249.47.6 0 .989-.36 1.165-.712.46-.92 2.307-3.462 6.351-3.462 3.561 0 6.803 3.346 6.803 6.96 0 2.06-.694 3.217-1.475 4.377-.27.401-.312.7-.312.993a1.55 1.55 0 0 0 1.563 1.563c1.216 0 2.027-1.46 2.566-2.431l.03-.055a.185.185 0 0 1 .312-.018c.336.468.858 1.56.858 2.996 0 2.034-1.634 4.38-4.573 4.641-.939.084-1.457.586-1.496 1.534-.108 2.654-2.236 4.66-4.887 4.66-3.287 0-5.092-3.234-4.749-5.891.14-1.081-.718-1.657-1.475-1.657-.685 0-1.176.33-1.456.874-.453.879-.477 2.658-.39 3.36.032.253-.091.392-1.076.392-2.619-.003-5.207-1.959-5.207-4.972",
      }),
    );
    wrap.appendChild(svg);
    return wrap;
  }

  if (mercado === "vinted") {
    const svg = crearSvgElemento("svg", {
      viewBox: "0 0 32 32",
      fill: "none",
    });
    svg.appendChild(
      crearSvgElemento("rect", {
        width: "32",
        height: "32",
        rx: "8",
        fill: "#007782",
      }),
    );
    const g = crearSvgElemento("g", {
      transform: "translate(8.4, -1.2) scale(0.74)",
    });
    g.appendChild(
      crearSvgElemento("path", {
        fill: "#ffffff",
        d: "M16.642 11c-.285 0-.631.24-1.563 1.052-.331.12-.692.03-1.113.677-2.375 3.413-4.224 16.176-5.803 19.86-.316-1.594-.977-11.968-1.233-14.809-.03-.526.03-1.188.03-1.578 0-2.616-.57-3.94-3.187-3.94-1.323 0-2.63.482-3.322 1.354-.33.45-.451.782-.451 1.593 0 5.428 1.293 14.327 2.736 20.13.451 1.82 2.075 2.165 3.608 2.165.722 0 1.443-.09 2.466-.601 3.547-1.73 4.495-6.45 5.412-11.035.165-.827.992-4.826 1.383-6.93.526-2.872 1.127-6.119 1.488-7.307.12-.36-.105-.631-.45-.631Z",
      }),
    );
    svg.appendChild(g);
    wrap.appendChild(svg);
    return wrap;
  }

  if (mercado === "ebay") {
    const svg = crearSvgElemento("svg", {
      viewBox: "0 0 1000 401",
      fill: "none",
    });
    svg.appendChild(
      crearSvgElemento("path", {
        fill: "#f12c2d",
        d: "m 199.63633,185.86602 c -1.94427,-46.87735 -35.77951,-64.41973 -71.94139,-64.41973 -38.99421,0 -70.12667,19.7327 -75.58026,64.41973 z M 51.034408,219.1909 c 2.704332,45.48365 34.069782,72.38437 77.197532,72.38437 29.88033,0 56.45979,-12.17498 65.35948,-38.66041 h 51.68424 c -10.05205,53.73979 -67.15384,71.98058 -116.303,71.98058 C 39.606424,324.89544 0,275.67889 0,209.30653 0,136.24203 40.965642,88.12194 129.78809,88.12194 c 70.69867,0 122.49992,36.99926 122.49992,117.75572 v 13.31324 z",
      }),
    );
    svg.appendChild(
      crearSvgElemento("path", {
        fill: "#0968f6",
        d: "m 380.83181,290.6235 c 46.57228,0 78.44078,-33.52181 78.44078,-84.10854 0,-50.58203 -31.8685,-84.10854 -78.44078,-84.10854 -46.31058,0 -78.44392,33.52651 -78.44392,84.10854 0,50.58673 32.13334,84.10854 78.44392,84.10854 z M 252.2854,0 h 50.10249 l -0.005,125.87707 c 24.55682,-29.25975 58.38892,-37.75513 91.68976,-37.75513 55.83503,0 117.85132,37.6773 117.85132,119.02875 0,68.12232 -49.32155,117.74475 -118.78114,117.74475 -36.35726,0 -70.58062,-13.04265 -91.68663,-38.88294 0,10.32107 -0.57618,20.72364 -1.70503,30.56413 h -49.17162 c 0.85513,-15.90944 1.70555,-35.7184 1.70555,-51.74693 z",
      }),
    );
    svg.appendChild(
      crearSvgElemento("path", {
        fill: "#ffbc13",
        d: "m 633.07803,212.53323 c -45.43873,1.48929 -73.6715,9.689 -73.6715,39.61897 0,19.37591 15.44713,40.38162 54.66334,40.38162 52.57698,0 80.64259,-28.65902 80.64259,-75.66331 l 0.003,-5.16994 c -18.43302,0 -41.16414,0.16089 -61.63704,0.83266 z m 111.75103,62.10248 c 0,14.58313 0.42155,28.9782 1.69406,41.94092 h -46.61408 c -1.24325,-10.67368 -1.6972,-21.27945 -1.6972,-31.56656 -25.20195,30.97941 -55.17735,39.88537 -96.76149,39.88537 -61.67674,0 -94.70072,-32.59982 -94.70072,-70.30689 0,-54.61215 44.91583,-73.86739 122.89013,-75.65391 21.32332,-0.48686 45.27419,-0.55894 65.07531,-0.55894 l -0.003,-5.33606 c 0,-36.56098 -23.44364,-51.59335 -64.06765,-51.59335 -30.15876,0 -52.38579,12.48057 -54.6764,34.0468 h -52.65168 c 5.57217,-53.77165 62.06643,-67.37115 111.74005,-67.37115 59.50837,0 109.77228,21.17288 109.77228,84.11481 z",
      }),
    );
    svg.appendChild(
      crearSvgElemento("path", {
        fill: "#93c822",
        d: "M 1000,96.45747 845.05541,400.75099 H 788.94926 L 833.49578,316.25589 716.89033,96.45747 h 58.6266 l 85.80469,171.73057 85.56283,-171.73057 z",
      }),
    );
    wrap.appendChild(svg);
    return wrap;
  }

  if (mercado === "milanuncios") {
    const svg = crearSvgElemento("svg", {
      viewBox: "0 0 180 180",
      fill: "none",
    });
    svg.appendChild(
      crearSvgElemento("rect", {
        width: "180",
        height: "180",
        rx: "44",
        fill: "#18ba5d",
      }),
    );
    const g = crearSvgElemento("g", {
      transform: "translate(6, -18)",
    });
    g.appendChild(
      crearSvgElemento("path", {
        fill: "#ffffff",
        d: "M125 57.2c18.3 0 27.2 12.1 27.2 37.1v63c0 1.4-.3 2-.7 2.3a1.9 1.9 0 0 1-1.5.8h-25.9a2 2 0 0 1-1.6-.8 3.9 3.9 0 0 1-.7-2.3v-56.9a32.3 32.3 0 0 0-1.1-9.3c-1.3-4.3-3.9-4.9-5.3-4.9a15.9 15.9 0 0 0-5.1.8 29 29 0 0 0-5 2.4l-1.7 1-1.1.5a21.1 21.1 0 0 0-2.2 1.4l-.9.7v64.3a3 3 0 0 1-.7 2.3 1.9 1.9 0 0 1-1.5.8h-26a1.9 1.9 0 0 1-1.5-.8 3.3 3.3 0 0 1-.7-2.3v-56.9a28.7 28.7 0 0 0-1.2-9.3c-1.2-4.3-3.8-4.9-5.3-4.9a21.2 21.2 0 0 0-10.4 3h-.2l-1.8 1.2-.6.3a16.8 16.8 0 0 0-2.3 1.8l-.8.7v64c0 1.4-.3 2-.7 2.3a1.8 1.8 0 0 1-1.4.8H18.4a1.9 1.9 0 0 1-1.6-.8 3.3 3.3 0 0 1-.7-2.3V62.5a2.9 2.9 0 0 1 .7-2.2 1.9 1.9 0 0 1 1.6-.8h18.2l1.1.4c.7.4.8.7.8.8l3.8 7 1.3 2.5 2.2-1.9a46.9 46.9 0 0 1 12.9-8.2 36.1 36.1 0 0 1 14.7-2.9 20.8 20.8 0 0 1 11.5 3.1 22.9 22.9 0 0 1 7.7 8.4l1.3 2.4 2.1-1.6 4.2-2.9 2.1-1.4 2.9-1.9a48.8 48.8 0 0 1 9.8-4.6 32.7 32.7 0 0 1 10-1.5z",
      }),
    );
    svg.appendChild(g);
    wrap.appendChild(svg);
    return wrap;
  }

  if (mercado === "cashconverters") {
    const svg = crearSvgElemento("svg", {
      viewBox: "0 0 32 32",
      fill: "none",
    });
    svg.appendChild(
      crearSvgElemento("rect", {
        width: "32",
        height: "32",
        rx: "8",
        fill: "#d50057",
      }),
    );
    const g = crearSvgElemento("g", {
      transform: "translate(-225.2, -13.4) scale(0.57)",
    });
    g.appendChild(
      crearSvgElemento("path", {
        fill: "#ffffff",
        d: "M419.379,63.9a2.5,2.5,0,0,1-2.559-2.56,2.552,2.552,0,0,1,2.44-2.566A17.751,17.751,0,0,0,437.08,40.965a2.564,2.564,0,0,1,2.568-2.449,2.48,2.48,0,0,1,2.557,2.449A22.894,22.894,0,0,1,419.379,63.9m-.118-19.88a3,3,0,0,1-3.067-3.082,2.961,2.961,0,0,1,3.067-2.908,3,3,0,1,1,0,5.99m-10.182,0A3,3,0,0,1,406,40.938a2.962,2.962,0,0,1,3.075-2.908,3,3,0,1,1,0,5.99",
      }),
    );
    svg.appendChild(g);
    wrap.appendChild(svg);
    return wrap;
  }

  return null;
}

function infoMercado(mercado: string | null | undefined): {
  corto: string;
  soloLogo: boolean;
} {
  if (mercado && mercado in MERCADOS_META) {
    const m = MERCADOS_META[mercado as MercadoId];
    return { corto: m.corto, soloLogo: Boolean(m.soloLogo) };
  }
  return { corto: mercado || "Anuncio", soloLogo: false };
}

const OPCIONES_ORDEN: ReadonlyArray<{ value: OrdenVista; label: string }> = [
  { value: "original", label: "Orden original" },
  { value: "baratos", label: "Más baratos" },
  { value: "caros", label: "Más caros" },
];

let cerrarMenuOrdenActivo: (() => void) | null = null;

document.addEventListener("pointerdown", (ev) => {
  if (!cerrarMenuOrdenActivo) return;
  const target = ev.target as Node | null;
  const abierto = document.querySelector(".mc-dropdown[data-open='true']");
  if (abierto && target && abierto.contains(target)) return;
  cerrarMenuOrdenActivo();
});

document.addEventListener("keydown", (ev) => {
  if (ev.key === "Escape" && cerrarMenuOrdenActivo) {
    cerrarMenuOrdenActivo();
  }
});

interface ControlOrden {
  el: HTMLElement;
  actualizar: () => void;
}

function crearDesplegableOrden(): ControlOrden {
  const wrap = document.createElement("div");
  wrap.className = "mc-dropdown";
  wrap.dataset.open = "false";

  const trigger = document.createElement("button");
  trigger.type = "button";
  trigger.className = "mc-dropdown-btn";
  trigger.setAttribute("aria-haspopup", "listbox");
  trigger.setAttribute("aria-expanded", "false");

  const iconoOrden = crearSvgElemento("svg", {
    class: "mc-dropdown-icon",
    viewBox: "0 0 16 16",
    fill: "none",
    stroke: "currentColor",
    "stroke-width": "1.6",
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    "aria-hidden": "true",
  });
  iconoOrden.appendChild(
    crearSvgElemento("path", { d: "M5 3v10M2.5 10.5 5 13l2.5-2.5M11 13V3M8.5 5.5 11 3l2.5 2.5" }),
  );

  const labelSpan = document.createElement("span");
  labelSpan.className = "mc-dropdown-label";

  const chevron = crearSvgElemento("svg", {
    class: "mc-dropdown-chevron",
    viewBox: "0 0 16 16",
    fill: "none",
    stroke: "currentColor",
    "stroke-width": "1.8",
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    "aria-hidden": "true",
  });
  chevron.appendChild(crearSvgElemento("path", { d: "m4 6 4 4 4-4" }));

  trigger.append(iconoOrden, labelSpan, chevron);

  const menu = document.createElement("div");
  menu.className = "mc-dropdown-menu";
  menu.setAttribute("role", "listbox");
  menu.setAttribute("aria-label", "Ordenar anuncios");
  menu.hidden = true;

  const cerrar = () => {
    wrap.dataset.open = "false";
    trigger.setAttribute("aria-expanded", "false");
    menu.hidden = true;
    if (cerrarMenuOrdenActivo === cerrar) cerrarMenuOrdenActivo = null;
  };

  const abrir = () => {
    if (cerrarMenuOrdenActivo && cerrarMenuOrdenActivo !== cerrar) {
      cerrarMenuOrdenActivo();
    }
    wrap.dataset.open = "true";
    trigger.setAttribute("aria-expanded", "true");
    menu.hidden = false;
    cerrarMenuOrdenActivo = cerrar;
    const seleccionado = menu.querySelector<HTMLElement>("[aria-selected='true']");
    seleccionado?.focus({ preventScroll: true });
  };

  trigger.addEventListener("click", () => {
    if (wrap.dataset.open === "true") cerrar();
    else abrir();
  });

  const items: Array<{ value: OrdenVista; el: HTMLButtonElement }> = [];
  for (const op of OPCIONES_ORDEN) {
    const item = document.createElement("button");
    item.type = "button";
    item.className = "mc-dropdown-item";
    item.setAttribute("role", "option");

    const txt = document.createElement("span");
    txt.textContent = op.label;

    const check = crearSvgElemento("svg", {
      class: "mc-dropdown-check",
      viewBox: "0 0 16 16",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "2",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
    });
    check.appendChild(crearSvgElemento("path", { d: "m3.5 8.5 3 3 6-6.5" }));

    item.append(txt, check);
    item.addEventListener("click", () => {
      const cambio = state.orden !== op.value;
      cerrar();
      trigger.focus({ preventScroll: true });
      if (cambio) {
        state.orden = op.value;
        actualizarVista(true);
      }
    });
    items.push({ value: op.value, el: item });
    menu.appendChild(item);
  }

  const actualizar = () => {
    const actual =
      OPCIONES_ORDEN.find((o) => o.value === state.orden) ?? OPCIONES_ORDEN[0];
    labelSpan.textContent = actual.label;
    trigger.setAttribute("aria-label", `Ordenar anuncios: ${actual.label}`);
    trigger.dataset.activo = String(state.orden !== "original");
    for (const it of items) {
      it.el.setAttribute("aria-selected", String(it.value === state.orden));
    }
  };
  actualizar();

  wrap.append(trigger, menu);
  return { el: wrap, actualizar };
}

interface ControlMercados {
  el: HTMLElement;
  actualizar: () => void;
}

/** Control segmentado con indicador que se desliza al cambiar de mercado. */
function crearSegmentadoMercados(
  mercados: Map<string, number>,
  total: number,
): ControlMercados {
  const track = document.createElement("div");
  track.className = "mc-seg";
  track.setAttribute("role", "group");
  track.setAttribute("aria-label", "Filtrar por mercado");

  const thumb = document.createElement("span");
  thumb.className = "mc-seg-thumb";
  thumb.setAttribute("aria-hidden", "true");
  track.appendChild(thumb);

  const botones = new Map<string | null, HTMLButtonElement>();

  const crearBoton = (mercado: string | null, cuenta: number) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "mc-seg-btn";

    if (mercado === null) {
      const txt = document.createElement("span");
      txt.textContent = "Todos";
      btn.appendChild(txt);
      btn.setAttribute("aria-label", `Todos (${cuenta})`);
    } else {
      const info = infoMercado(mercado);
      const icono = crearIconoMercado(mercado);
      if (icono) btn.appendChild(icono);
      if (!info.soloLogo || !icono) {
        const txt = document.createElement("span");
        txt.textContent = info.corto;
        btn.appendChild(txt);
      }
      btn.setAttribute("aria-label", `${info.corto} (${cuenta})`);
    }

    const num = document.createElement("span");
    num.className = "mc-seg-count";
    num.textContent = String(cuenta);
    btn.appendChild(num);

    btn.addEventListener("click", () => {
      const nuevo =
        mercado === null ? null : state.mercadoActivo === mercado ? null : mercado;
      if (nuevo === state.mercadoActivo) return;
      state.mercadoActivo = nuevo;
      state.mostrarTodos = false;
      actualizarVista(true);
    });

    botones.set(mercado, btn);
    track.appendChild(btn);
  };

  crearBoton(null, total);
  for (const [m, n] of mercados) crearBoton(m, n);

  const colocarIndicador = () => {
    const activo = botones.get(state.mercadoActivo) ?? botones.get(null);
    if (!activo || activo.offsetWidth === 0) return;
    thumb.style.width = `${activo.offsetWidth}px`;
    thumb.style.transform = `translateX(${activo.offsetLeft}px)`;
    if (!thumb.classList.contains("is-ready")) {
      // Primera colocación sin animación; las siguientes se deslizan.
      requestAnimationFrame(() => thumb.classList.add("is-ready"));
    }
    // Si el control desborda (pantallas estrechas), trae el activo a la vista.
    const izq = activo.offsetLeft - 12;
    const der = activo.offsetLeft + activo.offsetWidth + 12;
    if (izq < track.scrollLeft || der > track.scrollLeft + track.clientWidth) {
      track.scrollTo({
        left: Math.max(0, izq),
        behavior: prefiereMenosMovimiento() ? "auto" : "smooth",
      });
    }
  };

  if (typeof ResizeObserver === "function") {
    new ResizeObserver(() => colocarIndicador()).observe(track);
  }

  const actualizar = () => {
    for (const [m, btn] of botones) {
      btn.setAttribute("aria-pressed", String(m === state.mercadoActivo));
    }
    colocarIndicador();
  };

  return { el: track, actualizar };
}

function prefiereMenosMovimiento(): boolean {
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
}

const app = new App({ name: "Mercadillo", version: "0.4.0" }, {});
const root = document.getElementById("app") as HTMLElement;

const state: {
  cargando: boolean;
  consultaCargando: string | null;
  payload: PayloadTarjetas | null;
  mercadoActivo: string | null;
  orden: OrdenVista;
  mostrarTodos: boolean;
} = {
  cargando: true,
  consultaCargando: null,
  payload: null,
  mercadoActivo: null,
  orden: "original",
  mostrarTodos: false,
};

function aplicarContextoHost(ctx: McpUiHostContext | undefined): void {
  if (!ctx) return;
  if (ctx.theme) applyDocumentTheme(ctx.theme);
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
  if (ctx.styles?.css?.fonts) applyHostFonts(ctx.styles.css.fonts);
}

function esUrlHttpsSegura(url: unknown): url is string {
  if (typeof url !== "string" || !url.trim()) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" && !parsed.username && !parsed.password;
  } catch {
    return false;
  }
}

function formatearEur(valor: number): string {
  const redondeado = Math.round(valor * 100) / 100;
  const esEntero = Math.abs(redondeado - Math.round(redondeado)) < 1e-6;
  return `${new Intl.NumberFormat("es-ES", {
    minimumFractionDigits: esEntero ? 0 : 2,
    maximumFractionDigits: esEntero ? 0 : 2,
  }).format(redondeado)} €`;
}

function obtenerFoto(anuncio: AnuncioTarjeta): string | null {
  if (esUrlHttpsSegura(anuncio.imagen_url)) return anuncio.imagen_url;
  if (Array.isArray(anuncio.imagenes)) {
    for (const img of anuncio.imagenes) {
      if (esUrlHttpsSegura(img)) return img;
    }
  }
  return null;
}

function crearPlaceholder(): HTMLElement {
  const box = document.createElement("div");
  box.className = "mc-placeholder";

  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.6");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");

  const rect = document.createElementNS("http://www.w3.org/2000/svg", "rect");
  rect.setAttribute("x", "3");
  rect.setAttribute("y", "5");
  rect.setAttribute("width", "18");
  rect.setAttribute("height", "14");
  rect.setAttribute("rx", "2.5");
  svg.appendChild(rect);

  const circle = document.createElementNS("http://www.w3.org/2000/svg", "circle");
  circle.setAttribute("cx", "8.5");
  circle.setAttribute("cy", "10");
  circle.setAttribute("r", "1.4");
  svg.appendChild(circle);

  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", "m21 15-4.5-4.5a1.5 1.5 0 0 0-2.1 0L6 19");
  svg.appendChild(path);

  const label = document.createElement("span");
  label.textContent = "Sin foto";

  box.append(svg, label);
  return box;
}

function abrirAnuncio(url: string): void {
  if (!esUrlHttpsSegura(url)) return;
  const caps = app.getHostCapabilities();
  if (caps?.openLinks) {
    void app.openLink({ url }).catch(() => {
      window.open(url, "_blank", "noopener,noreferrer");
    });
    return;
  }
  window.open(url, "_blank", "noopener,noreferrer");
}

function renderCargando(): void {
  root.replaceChildren();

  const header = document.createElement("header");
  header.className = "mc-header";

  const heading = document.createElement("div");
  heading.className = "mc-heading";

  const h1 = document.createElement("h1");
  h1.className = "mc-title";
  h1.textContent = state.consultaCargando
    ? `Buscando «${state.consultaCargando}»…`
    : "Cargando anuncios…";
  heading.appendChild(h1);
  header.appendChild(heading);

  const grid = document.createElement("div");
  grid.className = "mc-grid";
  for (let i = 0; i < 6; i++) {
    const card = document.createElement("div");
    card.className = "mc-card";
    card.setAttribute("aria-hidden", "true");

    const media = document.createElement("div");
    media.className = "mc-skeleton mc-skeleton-media";

    const body = document.createElement("div");
    body.className = "mc-body";

    const p = document.createElement("div");
    p.className = "mc-skeleton mc-skeleton-price";
    const t1 = document.createElement("div");
    t1.className = "mc-skeleton mc-skeleton-line";
    const t2 = document.createElement("div");
    t2.className = "mc-skeleton mc-skeleton-line mc-skeleton-line--short";

    body.append(p, t1, t2);
    card.append(media, body);
    grid.appendChild(card);
  }

  root.append(header, grid);
}

/** Evita que «220 €» o «64 GB» se partan entre dos líneas. */
function pegarUnidades(texto: string): string {
  return texto.replace(/(\d)\s+(€|EUR|GB|TB|MB)/g, "$1 $2");
}

/** «nintendo switch oled» → «Nintendo switch oled»; respeta títulos con mayúsculas propias. */
function capitalizarSiTodoMinusculas(texto: string): string {
  if (texto !== texto.toLocaleLowerCase("es")) return texto;
  return texto.charAt(0).toLocaleUpperCase("es") + texto.slice(1);
}

function crearTarjeta(anuncio: AnuncioTarjeta, index: number): HTMLElement {
  const link = document.createElement("a");
  link.className = anuncio.reservado
    ? "mc-card mc-card--reserved"
    : "mc-card";

  const urlSegura = esUrlHttpsSegura(anuncio.url) ? anuncio.url : null;
  if (urlSegura) {
    link.href = urlSegura;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.addEventListener("click", (ev) => {
      ev.preventDefault();
      abrirAnuncio(urlSegura);
    });
  }

  const mercado = infoMercado(anuncio.mercado);

  // Imagen 3:2
  const media = document.createElement("div");
  media.className = "mc-media";

  const foto = obtenerFoto(anuncio);
  if (foto) {
    const img = document.createElement("img");
    img.className = "mc-img";
    img.src = foto;
    img.alt = anuncio.titulo || "Anuncio";
    img.loading = "lazy";
    img.decoding = "async";
    img.referrerPolicy = "no-referrer";
    const marcarCargada = () => media.classList.add("is-loaded");
    img.addEventListener("load", marcarCargada, { once: true });
    img.addEventListener("error", () => {
      img.replaceWith(crearPlaceholder());
      marcarCargada();
    });
    media.appendChild(img);
    if (img.complete && img.naturalWidth > 0) marcarCargada();
  } else {
    media.appendChild(crearPlaceholder());
    media.classList.add("is-loaded");
  }

  // Etiqueta discreta del mercado con icono real
  const marketBadge = document.createElement("span");
  marketBadge.className = "mc-badge-market";
  marketBadge.setAttribute("aria-label", mercado.corto);
  const icono = crearIconoMercado(anuncio.mercado);
  if (icono) {
    marketBadge.appendChild(icono);
  }
  if (!mercado.soloLogo || !icono) {
    const marketLabel = document.createElement("span");
    marketLabel.textContent = mercado.corto;
    marketBadge.appendChild(marketLabel);
  }
  media.appendChild(marketBadge);

  // Etiqueta derecha solo si el anuncio está reservado o es una subasta
  if (anuncio.reservado === true) {
    const rightBadge = document.createElement("span");
    rightBadge.className = "mc-badge-right mc-badge-reserved";
    rightBadge.textContent = "Reservado";
    media.appendChild(rightBadge);
  } else if (anuncio.es_subasta === true) {
    const rightBadge = document.createElement("span");
    rightBadge.className = "mc-badge-right mc-badge-auction";
    rightBadge.textContent = "Subasta";
    rightBadge.title = "Subasta: el precio es la puja actual y puede subir";
    media.appendChild(rightBadge);
  }

  // Cuerpo limpio: precio, título, meta
  const body = document.createElement("div");
  body.className = "mc-body";

  const priceRow = document.createElement("div");
  priceRow.className = "mc-price-row";

  const precio =
    typeof anuncio.precio_eur === "number"
      ? anuncio.precio_eur
      : typeof anuncio.coste_estimado_eur === "number"
        ? anuncio.coste_estimado_eur
        : null;

  const priceEl = document.createElement("span");
  if (precio !== null) {
    priceEl.className = "mc-price";
    priceEl.textContent = formatearEur(precio);
  } else {
    priceEl.className = "mc-price mc-price--empty";
    priceEl.textContent = "Sin precio";
  }
  priceRow.appendChild(priceEl);

  const envio =
    anuncio.envio_confirmado_eur ?? anuncio.envio_eur ?? null;
  const shipEl = document.createElement("span");
  if (envio === 0) {
    shipEl.className = "mc-shipping";
    shipEl.textContent = "Envío gratis";
  } else if (typeof envio === "number" && envio > 0) {
    shipEl.className = "mc-shipping mc-shipping--muted";
    shipEl.textContent = `+${formatearEur(envio)} envío`;
  } else if (anuncio.envio_disponible === false) {
    shipEl.className = "mc-shipping mc-shipping--muted";
    shipEl.textContent = "Solo en mano";
  }
  if (shipEl.textContent) priceRow.appendChild(shipEl);

  const tituloCompleto = anuncio.titulo?.trim() || "Ver anuncio";
  const titleEl = document.createElement("h2");
  titleEl.className = "mc-card-title";
  titleEl.textContent = pegarUnidades(capitalizarSiTodoMinusculas(tituloCompleto));
  titleEl.title = tituloCompleto;

  body.append(priceRow, titleEl);

  const ubicacion = anuncio.ubicacion?.trim();
  const estado = anuncio.estado?.trim();
  if (ubicacion || estado) {
    const metaEl = document.createElement("div");
    metaEl.className = "mc-meta";
    if (ubicacion) {
      const pin = crearSvgElemento("svg", {
        class: "mc-meta-pin",
        viewBox: "0 0 16 16",
        fill: "none",
        stroke: "currentColor",
        "stroke-width": "1.5",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
        "aria-hidden": "true",
      });
      pin.appendChild(
        crearSvgElemento("path", {
          d: "M8 14.2s4.5-4.1 4.5-7.7a4.5 4.5 0 0 0-9 0c0 3.6 4.5 7.7 4.5 7.7Z",
        }),
      );
      pin.appendChild(crearSvgElemento("circle", { cx: "8", cy: "6.5", r: "1.6" }));
      const lugar = document.createElement("span");
      lugar.className = "mc-meta-text";
      lugar.textContent = ubicacion;
      metaEl.append(pin, lugar);
    }
    if (estado) {
      const est = document.createElement("span");
      est.className = ubicacion ? "mc-meta-text mc-meta-estado" : "mc-meta-text";
      est.textContent = estado;
      metaEl.appendChild(est);
    }
    metaEl.title = [ubicacion, estado].filter(Boolean).join(" · ");
    body.appendChild(metaEl);
  }

  link.append(media, body);
  return link;
}

interface EntradaTarjeta {
  anuncio: AnuncioTarjeta;
  el: HTMLElement;
  indice: number;
}

interface Vista {
  payload: PayloadTarjetas | null;
  summary: HTMLElement;
  mercados: ControlMercados | null;
  orden: ControlOrden;
  grid: HTMLElement;
  footer: HTMLElement;
  tarjetas: EntradaTarjeta[];
}

let vista: Vista | null = null;

function render(): void {
  if (state.cargando) {
    vista = null;
    renderCargando();
    return;
  }
  if (!vista || vista.payload !== state.payload) {
    montarVista();
  } else {
    actualizarVista(false);
  }
}

/** Construye cabecera, controles y tarjetas UNA vez por resultado. */
function montarVista(): void {
  cerrarMenuOrdenActivo?.();
  root.replaceChildren();
  const payload = state.payload;
  const todos = Array.isArray(payload?.anuncios) ? payload.anuncios : [];

  if (todos.length === 0) {
    vista = null;
    const empty = document.createElement("div");
    empty.className = "mc-empty";
    empty.textContent = "No hay anuncios para mostrar en esta búsqueda.";
    root.appendChild(empty);
    return;
  }

  const header = document.createElement("header");
  header.className = "mc-header";

  const heading = document.createElement("div");
  heading.className = "mc-heading";

  const title = document.createElement("h1");
  title.className = "mc-title";
  const tituloCabecera = payload?.producto?.trim() || "Anuncios";
  title.textContent = pegarUnidades(tituloCabecera);
  title.title = tituloCabecera;

  const summary = document.createElement("p");
  summary.className = "mc-summary";
  summary.setAttribute("aria-live", "polite");

  heading.append(title, summary);

  const toolbar = document.createElement("div");
  toolbar.className = "mc-toolbar";

  const cuentaMercados = new Map<string, number>();
  for (const a of todos) {
    if (typeof a.mercado === "string" && a.mercado) {
      cuentaMercados.set(a.mercado, (cuentaMercados.get(a.mercado) ?? 0) + 1);
    }
  }

  const mercados =
    cuentaMercados.size > 1
      ? crearSegmentadoMercados(cuentaMercados, todos.length)
      : null;
  if (mercados) toolbar.appendChild(mercados.el);

  // El orden se queda SIEMPRE junto al título, aunque el filtro deje un solo
  // anuncio: así no salta al cambiar de mercado ni ocupa una fila suelta.
  const orden = crearDesplegableOrden();
  const filaTitulo = document.createElement("div");
  filaTitulo.className = "mc-head-row";
  filaTitulo.append(heading, orden.el);

  header.append(filaTitulo);
  if (mercados) header.append(toolbar);

  const grid = document.createElement("div");
  grid.className = "mc-grid";

  const footer = document.createElement("div");
  footer.className = "mc-footer";

  const tarjetas = todos.map((anuncio, indice) => {
    const el = crearTarjeta(anuncio, indice);
    // Entrada escalonada solo al montar; se retira para no repetirla al filtrar.
    el.classList.add("mc-card--entra");
    el.style.animationDelay = `${Math.min(indice, 11) * 35}ms`;
    el.addEventListener(
      "animationend",
      () => {
        el.classList.remove("mc-card--entra");
        el.style.animationDelay = "";
      },
      { once: true },
    );
    return { anuncio, el, indice };
  });

  root.append(header, grid, footer);
  vista = { payload, summary, mercados, orden, grid, footer, tarjetas };
  actualizarVista(false);
}

/** Lo que se paga de verdad: total con envío, si no artículo + comisión, si no el precio. */
function costeEfectivo(a: AnuncioTarjeta): number | null {
  for (const v of [a.coste_estimado_eur, a.coste_articulo_mas_comision_eur, a.precio_eur]) {
    if (typeof v === "number" && Number.isFinite(v)) return v;
  }
  return null;
}

function compararPrecio(a: AnuncioTarjeta, b: AnuncioTarjeta, asc: boolean): number {
  const pa = costeEfectivo(a);
  const pb = costeEfectivo(b);
  if (pa === null && pb === null) return 0;
  if (pa === null) return 1; // sin precio siempre al final
  if (pb === null) return -1;
  return asc ? pa - pb : pb - pa;
}

/** Aplica filtro, orden y «mostrar más» reutilizando las tarjetas ya creadas. */
function actualizarVista(animar: boolean): void {
  const v = vista;
  if (!v) return;

  const total = v.tarjetas.length;
  const visibles = state.mercadoActivo
    ? v.tarjetas.filter((t) => t.anuncio.mercado === state.mercadoActivo)
    : [...v.tarjetas];

  if (state.orden === "baratos" || state.orden === "caros") {
    const asc = state.orden === "baratos";
    visibles.sort(
      (a, b) => compararPrecio(a.anuncio, b.anuncio, asc) || a.indice - b.indice,
    );
  }

  const mostrados = state.mostrarTodos
    ? visibles
    : visibles.slice(0, LIMITE_INICIAL);
  const restantes = visibles.length - mostrados.length;

  const aplicar = () => {
    v.summary.textContent =
      visibles.length === total
        ? `${total} ${total === 1 ? "anuncio" : "anuncios"}`
        : `${visibles.length} de ${total} anuncios`;
    v.orden.actualizar();
    v.mercados?.actualizar();
    v.grid.replaceChildren(...mostrados.map((t) => t.el));

    v.footer.replaceChildren();
    if (restantes > 0) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "mc-more";
      btn.textContent = `Mostrar ${restantes} más`;
      btn.addEventListener("click", () => {
        state.mostrarTodos = true;
        actualizarVista(true);
      });
      v.footer.appendChild(btn);
    }
  };

  if (animar && !prefiereMenosMovimiento()) {
    animarCambio(v.grid, v.tarjetas, aplicar);
  } else {
    for (const t of v.tarjetas) reiniciarTarjeta(t.el);
    aplicar();
  }
}

const DURACION_MOVER = 380;
const DURACION_ENTRAR = 320;
const DURACION_SALIR = 200;
const CURVA_SALIDA = "cubic-bezier(0.22, 1, 0.36, 1)";

/** Deja una tarjeta limpia: sin animaciones en curso ni estilos de salida. */
function reiniciarTarjeta(el: HTMLElement): void {
  for (const anim of el.getAnimations()) anim.cancel();
  el.classList.remove("mc-card--entra", "mc-card--sale");
  el.style.animationDelay = "";
  el.style.left = "";
  el.style.top = "";
  el.style.width = "";
  el.style.height = "";
}

/**
 * Transición FLIP al filtrar/ordenar: las tarjetas que siguen se deslizan a su
 * nueva posición, las nuevas aparecen y las que salen se desvanecen en su sitio.
 * Funciona en cualquier iframe (a diferencia de la View Transitions API).
 */
function animarCambio(
  grid: HTMLElement,
  tarjetas: EntradaTarjeta[],
  aplicar: () => void,
): void {
  const antes = new Map<HTMLElement, DOMRect>();
  for (const el of Array.from(grid.children) as HTMLElement[]) {
    if (el.classList.contains("mc-card") && !el.classList.contains("mc-card--sale")) {
      antes.set(el, el.getBoundingClientRect());
    }
  }
  for (const t of tarjetas) reiniciarTarjeta(t.el);

  aplicar();

  const presentes = new Set(Array.from(grid.children));
  const gridDespues = grid.getBoundingClientRect();
  let nuevas = 0;

  for (const el of Array.from(grid.children) as HTMLElement[]) {
    const previo = antes.get(el);
    if (previo) {
      const ahora = el.getBoundingClientRect();
      const dx = previo.left - ahora.left;
      const dy = previo.top - ahora.top;
      if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
        el.animate(
          [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }],
          { duration: DURACION_MOVER, easing: CURVA_SALIDA },
        );
      }
    } else {
      el.animate(
        [
          { opacity: 0, transform: "translateY(6px) scale(0.96)" },
          { opacity: 1, transform: "none" },
        ],
        {
          duration: DURACION_ENTRAR,
          delay: 60 + Math.min(nuevas, 8) * 28,
          easing: CURVA_SALIDA,
          fill: "backwards",
        },
      );
      nuevas++;
    }
  }

  // Las que salen se quedan un instante en su sitio, encima de la rejilla, y se desvanecen.
  for (const [el, rect] of antes) {
    if (presentes.has(el)) continue;
    el.classList.add("mc-card--sale");
    el.style.left = `${rect.left - gridDespues.left}px`;
    el.style.top = `${rect.top - gridDespues.top}px`;
    el.style.width = `${rect.width}px`;
    el.style.height = `${rect.height}px`;
    grid.appendChild(el);
    const salida = el.animate(
      [
        { opacity: 1, transform: "none" },
        { opacity: 0, transform: "scale(0.94)" },
      ],
      { duration: DURACION_SALIR, easing: "ease", fill: "forwards" },
    );
    salida.onfinish = () => {
      if (!el.classList.contains("mc-card--sale")) return;
      // Cancelar ANTES de sacarla del DOM: en un nodo desconectado getAnimations()
      // ya no la devuelve y el fill «forwards» (opacidad 0) seguiría aplicado
      // cuando la tarjeta vuelva a mostrarse.
      salida.cancel();
      reiniciarTarjeta(el);
      el.remove();
    };
  }
}

function extraerPayload(result: {
  structuredContent?: unknown;
}): PayloadTarjetas | null {
  if (!result.structuredContent || typeof result.structuredContent !== "object") {
    return null;
  }
  return result.structuredContent as unknown as PayloadTarjetas;
}

// Registrar manejadores antes de connect() para no perder notificaciones iniciales
app.ontoolinput = ({ arguments: args }) => {
  state.cargando = true;
  state.consultaCargando =
    typeof args?.producto === "string" ? args.producto : null;
  state.mercadoActivo = null;
  state.orden = "original";
  state.mostrarTodos = false;
  render();
};

app.ontoolresult = (result) => {
  state.cargando = false;
  state.payload = extraerPayload(result);
  state.mercadoActivo = null;
  state.mostrarTodos = false;
  render();
};

app.ontoolcancelled = () => {
  state.cargando = false;
  render();
};

app.onhostcontextchanged = (ctx) => {
  aplicarContextoHost(ctx);
};

renderCargando();

void app
  .connect()
  .then(() => {
    aplicarContextoHost(app.getHostContext());
  })
  .catch(() => {
    // Si se abre fuera de un host MCP, el documento sigue siendo inofensivo.
  });
