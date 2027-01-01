# Plataformas soportadas y limitaciones reales

Mercadillo soporta **5 plataformas de segunda mano en España**: `cashconverters`, `milanuncios`, `vinted`, `wallapop` y `ebay`.

Por principio de diseño, Mercadillo es **100 % gratuito, sin claves de API y sin evasión anti-bot**: utiliza únicamente HTTP estándar (`fetch`) y el navegador local ya instalado en el equipo (`puppeteer-core` sin descargar Chromium ni saltar retos/CAPTCHAs).

---

## Matriz real verificada en vivo (5 de 5 plataformas)

Resultados verificados en pruebas reales multi-categoría (*Kindle Paperwhite*, *Nintendo Switch OLED*, *iPhone 13 128 GB*, *chaqueta North Face*) en Windows con Google Chrome local en modo por defecto `modo_navegador: "auto"` y sin claves de API (**93/93 anuncios reales, 0 errores, 100 % imágenes, ~5,9–6,3 s por búsqueda completa de los 5 mercados en paralelo**):

| ID (`mercado`) | Plataforma | Modo en `buscar` (`auto`) | Fiabilidad real en búsqueda | Fiabilidad real en `inspeccionar` + fotos | Filtros en URL (`min`/`max`/`orden`/`localidad`) | Limitaciones y salvedades reales |
| --- | --- | --- | --- | --- | --- | --- |
| `wallapop` | Wallapop | **Navegador local** (`minimizado` vía CDP, ~4,3–4,5 s) | **Alta** (5/5 en las 4 categorías; títulos limpios, precios exactos, 100 % imágenes CDN). Desde la búsqueda, gracias a la lectura pasiva del JSON que recibe el navegador: **`ubicacion`** (ciudad y CP), **`fecha_publicacion`**, **`reservado`**, `envio_disponible`, descripción completa y garantía si la menciona (medido: 100 % de 214 anuncios). El `estado` de conservación no viene en la búsqueda de Wallapop: solo al inspeccionar | **Alta** (~4,7–4,8 s; descripción completa `__NEXT_DATA__`, `estado`, `ubicacion`, `vendedor` + `vendedor_valoracion`, alertas de bloqueo de cuenta/desgaste y WebPs de ~24–39 KB como `ImageContent`) | `min_sale_price`, `max_sale_price`, `order_by` / localidad no | Requiere modo `minimizado` (escritorio con GUI); en modo `headless` (servidores sin GUI) devuelve HTTP 403 (`estado: "bloqueado"`) y entrega `plan` / `SEARXNG_URL`. |
| `ebay` | eBay España | **Navegador local** (`minimizado` vía CDP, ~2,5–3,5 s) | **Alta** (5/5 en las 4 categorías; títulos limpios, precios exactos, `estado`, `s-l500.webp` y **100 % `envio_eur` confirmado** en las tarjetas: `0 €` gratis, `10 €`, `15,99 €`) | **Baja** en fichas `/itm/`: la comprobación JS se espera hasta 12 s, pero eBay suele responder HTTP 403 a las fichas (1 de 6-8 fichas abiertas en pruebas). Comparte el espaciado entre peticiones con la búsqueda, pero usa un enfriamiento separado para fichas `/itm/` (así un 403 al inspeccionar no bloquea las búsquedas): durante el enfriamiento ni se lanza el navegador, y si el anuncio vino de una búsqueda reciente `inspeccionar_anuncio` devuelve esos datos como ficha parcial (`detalle_parcial: true`). | `_udlo`, `_udhi`, `_sop`, `LH_ItemCondition=3000` / localidad no | La página *«Disculpa la interrupción…»* (`/splashui/challenge`) es una comprobación JS que el propio navegador completa sin CAPTCHA en ~1,4 s: Mercadillo la espera en vez de darla por bloqueo (antes 1/15 búsquedas útiles, ahora 15/15). En `headless` puro devuelve HTTP 403. Las tarjetas de búsqueda ya traen precio + envío + estado + imagen y se cachean 10 min para refinados locales. |
| `vinted` | Vinted | **Navegador local** (`headless` silencioso si va solo, o `minimizado` compartido, ~1,3–1,6 s) | **Alta** (5/5 en las 4 categorías; incluye `comisiones_eur` confirmada, `estado`, tipo de vendedor, `reservado` e `imagen_url`, leídos del JSON SSR que recibe el navegador; medido: 100 % de 225 anuncios) | **Alta** (~1,5–1,7 s; descripción completa, señales, vendedor, WebPs de ~100–160 KB válidas para `ImageContent`) | `price_from`, `price_to`, `order`, `currency=EUR` / localidad no | 1) Opera en toda Europa: puede devolver vendedores de Francia, Italia o Países Bajos (revisar idioma y tipo de enchufe/región). 2) La búsqueda no expone `ubicacion` (ni en tarjetas ni en su JSON): sale al inspeccionar. 3) El envío varía según país y transportista (paso 2). |
| `milanuncios` | Milanuncios | **HTTP directo** (~0,47–0,54 s) | **Alta** (5/5 en las 4 categorías; ubicación, descripción, estado, `reservado`, vendedor e imagen CDN) | **Alta** con uso moderado (`vendedor_valoracion`, `vendedor_opiniones`, descripción completa, WebPs de 5–15 KB) | `desde`, `hasta`, `orden`, **`/anuncios-en-<localidad>/`** | Una ráfaga de ~10 peticiones en ~5 s dispara un **CAPTCHA GeeTest** (*«Pardon Our Interruption»*, HTTP 200) que en pruebas duró **más de 2 h** por IP. Mercadillo espacia 2,5 s sus peticiones, cachea 10 min, marca `estado: "bloqueado"`, no reintenta durante 60 min y nunca toca el CAPTCHA. |
| `cashconverters` | Cash Converters | **HTTP directo** (~0,31–0,67 s) | **Muy alta** en electrónica, consolas, telefonía y hogar (no vende ropa/moda) | **Muy alta** (~0,3 s texto / ~1,2 s con JPEGs de 6–20 KB); descripción larga, desgaste, tienda, `3 años de garantía` y `envio_eur: 0` si `>= 50 €` | `pmin`, `pmax`*, `srule` / localidad no | `pmin`/`pmax` filtran sobre el precio previo a rebajas promocionales; no cubre moda/ropa. |

---

### Profundidad por plataforma (máximo que recorre `auto`, que se detiene antes si una página ya no aporta anuncios relevantes)

| Plataforma | Cómo se profundiza | Ritmo / límites observados |
| --- | --- | --- |
| Wallapop | Sin paginación por URL: la pasada principal **rechaza** el banner de cookies (ConsentManager, «Rechazar todo»; el rechazo queda guardado en el perfil aislado) y pulsa «Cargar más» + scroll infinito en la misma pestaña mientras lleguen anuncios relevantes (hasta 3 tandas en `auto`, 4 en `maxima`; medido: 40 → 132 en `auto` y 157 en `maxima` con una sola carga). Si aún faltan relevantes, pasadas por orden (precio ascendente, recientes) y 3 franjas de precio si hay mín/máx. | Geolocaliza por IP. Sin bloqueos observados con 6 pasadas por búsqueda. |
| Vinted | `page=N` (hasta 4 páginas) + pasada por precio ascendente + consultas alternativas (traducciones). ~100-230 anuncios. | Sin bloqueos observados. |
| eBay España | Una sola página con `_ipg=240`; si no fijas `limite_por_mercado` se aprovechan las 240 tarjetas (+54 % relevantes en 15 consultas: 2.563 frente a 1.660). | **Limita por IP según el volumen**: tras ~10-20 búsquedas seguidas responde HTTP 403 incluso a una página. Mercadillo espacia ≥ 6 s y aplica enfriamiento de 15 min tras un 403. |
| Cash Converters | `start`/`sz=60` (hasta 4 páginas) + pasada por precio ascendente + **pasada ampliada** (sin color, capacidad, generación ni estado) solo si hay < 10 relevantes. Hasta ~170 anuncios. | Espaciado ≥ 0,8 s y caché de 10 min. |
| Milanuncios | `/anuncios/<slug>.htm` con `desde`, `hasta`, `orden` y **`pagina=N`** (41 anuncios por página; en `auto` pide 1 página y solo pasa a la 2.ª si hay < 10 relevantes; en `maxima` hasta 3 páginas; sin pasada ampliada ni por orden). | **CAPTCHA** con ráfagas (persistió > 2 h 40 min en pruebas); nunca se intenta resolver. Ritmo propio de 2,5 s, caché de búsquedas de 10 min con refinado local y enfriamiento de 60 min. Si el bloqueo llega a mitad, devuelve lo ya leído con aviso de bloqueo parcial. |

## Detalles de URLs, parsers y consultas web por plataforma

### 1. Cash Converters (`cashconverters`)

- **Acceso directo**: `fetch` GET estándar (timeout 8 s, comprobación de mismo dominio). Extrae datos de `data-product-datalayer`, `.store-tile-info-wrapper` (tienda/ciudad) y fallback `.product-tile`. En detalle (`inspeccionar`) extrae `#collapse-description`, estado, `reservado`, `garantia: "3 años de garantía"`, `envio_eur: 0` cuando `precio_eur >= 50` y fotos `?d=large` deduplicadas.
- **URL de búsqueda**: `https://www.cashconverters.es/es/es/search/?q=<producto>` (`pmin`, `pmax`, `srule`: `recientes` → `Novedad Tienda Desde`, `baratos` → `price-low-to-high`; paginación `start` + `sz` hasta 60).
- **Consulta web (`consulta_web`)**: `<producto> [localidad] [-excluir...] site:www.cashconverters.es/es/es/segunda-mano/`
- **Anuncio canónico**: `https://www.cashconverters.es/es/es/segunda-mano/<ID>.html` (también normaliza `/es/es/comprar/...?firstProduct=<ID>`).

### 2. Milanuncios (`milanuncios`)

- **Acceso directo**: `fetch` GET estándar (timeout 8 s, comprobación de dominio). Extrae de `window.__INITIAL_PROPS__` (título, precio, ubicación ciudad/provincia, estado, `envio_disponible`, `reservado`, vendedor, valoración/opiniones, descripción e imágenes CDN normalizadas con `?rule=detail_640x480` para que respondan HTTP 200), con fallback `<article>`.
- **URL de búsqueda**:
  - Sin localidad: `https://www.milanuncios.com/anuncios/<slug-producto>.htm`
  - Con localidad: `https://www.milanuncios.com/anuncios-en-<slug-localidad>/<slug-producto>.htm`
  - Parámetros: `desde`, `hasta`, `orden` (`recientes` → `date`, `baratos` → `baratos`), `pagina` (2, 3…; la página siguiente se anuncia con `<link rel="next">`).
- **Consulta web (`consulta_web`)**: `<producto> [localidad] [-excluir...] site:www.milanuncios.com`
- **Anuncio canónico**: `https://www.milanuncios.com/<categoria>/<slug>-<6+ dígitos>.htm` (rechaza explícitamente páginas de resultados `/anuncios/...` y `/anuncios-en-.../`).

### 3. Vinted (`vinted`)

- **Navegador local**: consulta la búsqueda y fichas individuales mediante Chrome/Edge local (`puppeteer-core`). Extrae precio, protección al comprador confirmada (`comisiones_eur`), estado, vendedor, descripción JSON-LD, `reservado` y fotos WebP.
- **Lectura pasiva del JSON (búsqueda)**: la página del catálogo llega renderizada en el servidor (sin XHR de catálogo); Mercadillo lee el JSON embebido en el propio HTML que descargó Chrome (`items.items[].productItem` del RSC de Next.js): precio, `serviceFee` (comisión real), estado (`itemBox`), tipo de vendedor (`Particular` / `Profesional`), `reservado` por insignia, `favoritos` (`favouriteCount`), `promocionado` (`isPromoted`) y miniaturas. Si llegara una respuesta `/api/v2/catalog/items`, también se lee. Sin JSON, se usa el parser DOM de siempre.
- **URL de búsqueda**: `https://www.vinted.es/catalog?search_text=<producto>&currency=EUR` (`price_from`, `price_to`, `order`: `relevance`, `newest_first`, `price_low_to_high`; paginación `page`).
- **Origen**: las tarjetas no muestran el país; Mercadillo lo deduce por el idioma del título (francés, italiano, alemán, neerlandés, portugués, inglés → `origen: "ue"` con aviso de envío internacional).
- **Consulta web (`consulta_web`)**: `<producto> [localidad] [-excluir...] site:www.vinted.es/items/`
- **Anuncio canónico**: `https://www.vinted.es/items/<id-numérico>[-slug]`.

### 4. Wallapop (`wallapop`)

- **Navegador local (`minimizado` vía CDP en modo `auto`)**: extrae anuncios en vivo con título, precio exacto e imagen CDN (`W640`). Banner de cookies: ConsentManager dentro del shadow DOM de `#cmpwrapper`; Mercadillo pulsa `a.cmpboxbtnno` («Rechazar todo», con alternativas por texto y OneTrust/Didomi). Paginación: `<walla-button text="Cargar más">` y después scroll infinito; como una ventana minimizada deja la página oculta y no dispara el scroll infinito, la pestaña de búsqueda de Wallapop se abre en una ventana normal colocada fuera del escritorio (sin foco). En detalle (`inspeccionar`) parsea `__NEXT_DATA__` con descripción completa, `estado`, `ubicacion`, `reservado`, `vendedor`, `vendedor_valoracion`, `vendedor_opiniones`, `vistas`, `favoritos`, `fecha_modificacion` y fotos WebP descargables.
- **Lectura pasiva del JSON (búsqueda)**: mientras carga la búsqueda y al pulsar «Cargar más», Mercadillo escucha (`page.on("response")`) las respuestas `api.wallapop.com/api/v3/search/section` que el propio Chrome descarga para pintar la página; no hace ninguna petición extra, no firma cabeceras ni toca el WAF. De ahí salen, sin abrir fichas: `ubicacion` («Ciudad (CP)», mismo formato que la ficha), `fecha_publicacion` y `fecha_modificacion` (ISO), `reservado`, `promocionado` (`bump.type`), `envio_disponible` (`+mano` en el índice), descripción completa, garantía si la menciona y hasta 8 fotos. Wallapop no publica el estado de conservación en la búsqueda (solo es un filtro), así que `estado` sigue llegando al inspeccionar. El JSON es la fuente principal; el DOM rellena huecos, aporta los anuncios que solo aparecieron en pantalla y es el respaldo automático si el JSON no llega o cambia de forma.
- **URL de búsqueda**: `https://es.wallapop.com/search?keywords=<producto>` (`min_sale_price`, `max_sale_price`, `order_by`: `most_relevance`, `newest`, `price_low_to_high`).
- **Consulta web (`consulta_web`)**: `<producto> [localidad] [-excluir...] site:es.wallapop.com/item/`
- **Anuncio canónico**: `https://es.wallapop.com/item/<slug>-<id-numérico>` (acepta `es.wallapop.com`, `wallapop.com`, `www.wallapop.com` y normaliza a `es.wallapop.com`).

### 5. eBay España (`ebay`)

- **Navegador local (`minimizado` vía CDP en modo `auto`)**: extrae anuncios usados reales filtrando tarjetas promocionales *«Shop on eBay»* y sufijos de accesibilidad; captura precio exacto, `estado`, imagen `s-l500.webp` y **`envio_eur` confirmado** directamente desde la tarjeta de búsqueda (`0 €` si es envío gratis o importe exacto en euros). En `inspeccionar`, una ficha fría `/itm/` puede recibir una comprobación temporal del navegador que se reporta honestamente como `estado: "bloqueado"`.
- **URL de búsqueda**: `https://www.ebay.es/sch/i.html?_nkw=<producto>&LH_ItemCondition=3000` (`_udlo`, `_udhi`, `_sop`: `relevancia` → `12`, `recientes` → `10`, `baratos` → `15`; `_ipg` 60/120/240 y `_pgn`).
- **Origen**: la tarjeta indica el país del vendedor; Mercadillo marca `fuera_ue` (Reino Unido, EE. UU., Japón, China…) con aviso de IVA de importación y aduana, y `ue` con aviso de envío internacional.
- **Consulta web (`consulta_web`)**: `<producto> "usado" [localidad] [-excluir...] site:www.ebay.es/itm/`
- **Anuncio canónico**: `https://www.ebay.es/itm/<9+ dígitos>` (normaliza `/itm/<slug>/<id>` a `/itm/<id>`).

### Reglas comunes de `identificarAnuncio`

- Solo admite URLs **`https://`**.
- Rechaza puertos personalizados y credenciales embebidas (`usuario:clave@`).
- Rechaza páginas de listado o categoría que no apunten a un anuncio individual.

---

## Modelo honesto de envío en 2 pasos y comisiones (`estimarCostePlataforma`)

En modalidad **`recogida`**: envío `0 €`, comisiones `0 €`, `envio_pendiente_confirmar: false`, `estimado: false` en todas las plataformas *(con nota en Vinted recordando que suele operar principalmente con envío)*.

En modalidad **`envio`**: Mercadillo **nunca inventa medias de envío**. Todos los cálculos se hacen en céntimos enteros:

| Plataforma | Comisión al comprador (`sobrecoste_plataforma_estimado_eur`) | `envio_eur` / `envio_confirmado_eur` | `envio_pendiente_confirmar` | Salvedades |
| --- | --- | --- | --- | --- |
| **Wallapop** | `0 €` si precio = `0`; si no, curva continua suave sin saltos: `max(1,99 €, min(precio, 100) × 8 % + max(0, precio − 100) × 7 %)` *(99 € → 7,92 €; 100 € → 8,00 €; 101 € → 8,07 €; 150 € → 11,50 €)* | `null` | `true` | Seguro Wallapop Envíos orientativo; el porte depende del peso y transportista y debe confirmarse en el anuncio. |
| **Vinted** | `0,70 € + 5 %` del precio *(cuando el navegador extrae la comisión real, se usa la confirmada)* | `null` | `true` | Protección al comprador orientativa; el envío varía según país del vendedor, tamaño y punto de recogida. |
| **Cash Converters** | `0 €` | **`0 €` si `precio_eur >= 50 €`**; `null` si `< 50 €` | `false` si `>= 50 €`; `true` si `< 50 €` | Envío gratis confirmado por política oficial a partir de 50 €; por debajo, confirmar en la ficha. |
| **eBay España** | `0 €` | `null` | `true` | Sin comisión al comprador; el porte depende del vendedor y origen del envío. |
| **Milanuncios** | **Milanuncios Express**: `0 €` si precio = `0`; si no, `7 % + 0,10 €` con mínimo `1,70 €` y máximo `30 €` *(10 € → 1,70 €; 180 € → 12,70 €; 500 € → 30,00 €)*. En `recogida` o anuncios sin envío (`envio_disponible: false`), `0 €` | `null` | `true` | Tarifa oficial de compra protegida con envío (ayuda.milanuncios.com); el porte depende del vendedor/transportista. Si pasas `comisiones_eur` confirmado, se respeta. |

**Subastas de eBay** (`es_subasta: true`, detectadas por «N pujas»/«Puja actual» sin «Cómpralo ya»): el precio es la puja actual y puede subir, así que no cuentan en la mediana ni reciben `desviacion_pct`/`percentil_precio`, y nunca se dan por «dentro» del presupuesto.

En `analizar_mercado` (y `buscar_anuncios`/`filtrar_resultados`), la mediana excluye además los **reservados** y, en modalidad `envio`, los de **solo venta en persona** (`estadisticas.excluidos_mediana`). Cada anuncio trae `estado_presupuesto` con el mismo criterio que `comparar_anuncios`: `dentro` solo con el coste total confirmado, `por_confirmar` (y `dentro_presupuesto: null`) si falta el envío pero artículo + comisión caben, y `fuera` si se pasa o no se puede comprar en esa modalidad (`disponible_para_modalidad: false`, que además va detrás en el orden). Si la búsqueda tenía `precio_max_eur` (o un `precio_min_eur` cercano a la mediana), `estadisticas.muestra_truncada` y `aviso_muestra_truncada` avisan de que la mediana no ve todo el mercado.

Si en `comparar_anuncios` (o `mercadillo comparar`) proporcionas `envio_eur` o `comisiones_eur` confirmados (incluido `0`), Mercadillo respeta esos valores exactos. Con `--sin-estimacion` / `incluir_estimacion: false`, no aplica ninguna estimación de comisión.

---

## Modos de navegador local (`modo_navegador`), fotos seguras y SearXNG opcional

- **Modos de navegador (`--modo-navegador` / MCP `modo_navegador` / `MERCADILLO_NAVEGADOR_MODO`)**:
  - `auto` *(por defecto)*: usa `MERCADILLO_NAVEGADOR_MODO` si está definido; si no, en Linux sin `DISPLAY`/`WAYLAND_DISPLAY` usa `headless`; si la consulta solo incluye Vinted usa `headless` silencioso; y cuando incluye Wallapop o eBay en escritorio usa `minimizado`.
  - `minimizado`: lanza Chrome/Edge con interfaz real pero sin ventana inicial (`--no-startup-window`, CDP por tuberías) y abre cada pestaña en una ventana minimizada en segundo plano, sin robar el foco (la búsqueda de Wallapop usa una ventana fuera del escritorio para que funcione su scroll infinito). Si falla el lanzamiento gráfico, degrada automáticamente a `headless`. Permite consultar los **5 de 5 mercados en vivo**.
  - `headless`: completamente invisible, ideal para servidores o búsquedas rápidas solo en Vinted (Wallapop y eBay suelen responder HTTP 403 → `estado: "bloqueado"`).
  - `visible`: abre una ventana normal del navegador local (útil para depuración).
- **Navegador local (`src/browser/system-browser.ts`)**: autodetecta Chrome, Edge, Chromium o Brave instalado (o `MERCADILLO_BROWSER_PATH`), usa locale `es-ES` y bloquea recursos pesados innecesarios.
- **Navegador persistente y perfil aislado**: dentro de un mismo proceso, búsquedas e inspecciones comparten **un solo Chrome** (pestañas separadas). Las llamadas simultáneas esperan a un único arranque; un Chrome con interfaz sirve también para lo que pide `headless` (Vinted tras Wallapop), y solo se relanza si el vivo es `headless` y ahora hace falta interfaz (si está ocupado, se usa uno de un solo uso con perfil temporal). Se cierra tras `MERCADILLO_BROWSER_IDLE_MS` sin uso (2 min por defecto; `0` = cerrar al terminar cada llamada); la CLI lo cierra al acabar cada comando y el servidor MCP lo reutiliza entre llamadas. Ocioso no retiene el proceso de Node, y se cierra limpio en `SIGINT`, `SIGTERM` y `beforeExit`. El perfil es propio de Mercadillo, sin cuentas ni sesiones tuyas: `browser-profile/` junto al archivo de sesión (`~/.mercadillo/`, respeta `MERCADILLO_SESSION_FILE`); `MERCADILLO_BROWSER_PROFILE=efimero` usa uno temporal que se borra al cerrar, y si otro proceso tiene abierto el perfil persistente se usa uno temporal sin fallar.
- **Inspección agrupada (`inspeccionar_lote` / `mercadillo inspeccionar-lote`)**: de 1 a 10 URLs o refs; mercados distintos en paralelo sobre el Chrome compartido y en serie dentro de cada mercado (ritmo por host y presupuesto de fichas intactos); repetidos una sola vez; con `incluir_imagenes`, hasta `max_imagenes_por_anuncio` (1..3) fotos por ficha con el tope global de 600 KB repartido entre todo el lote (las fotos que no caben se listan en `imagenes_omitidas`); `timeout_ms` (5-300 s, 120 s por defecto) limita el lote entero. Si no hay navegador instalado o se pasa `--sin-navegador` / `usar_navegador: false`, Mercadillo sigue funcionando con HTTP directo + SearXNG (si está configurado) + `plan`.
- **Descarga segura de fotos (`inspeccionar_anuncio`)**: solo URLs `https://`, MIME permitido (`image/jpeg`, `image/webp`, `image/png`), timeout 5 s por foto, máximo **180 KB por imagen** y **600 KB totales** (1 a 4 fotos) para mantenerse siempre por debajo del límite de 1 MB de MCP. Las imágenes descartadas se reportan en `imagenes_omitidas`.
- **SearXNG opcional (`SEARXNG_URL`)**: 100 % gratuito y sin API keys. Consulta `${SEARXNG_URL}/search?format=json&q=<consulta_web>&language=es-ES` en paralelo (timeout 10 s), valida cada enlace con `identificarAnuncio` y solo rellena `precio_eur` cuando detecta un único importe inequívoco en EUR/€ (ignorando portes, descuentos, cuotas o rangos).
