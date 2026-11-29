# Informe: menos bloqueos y más anuncios relevantes

Rama `anti-bloqueo-mas-resultados`. Todas las cifras en vivo salen de ejecutar el orquestador real (`buscarEnFuentes`) contra las webs públicas, comparando el código anterior (`main`) con el nuevo, y contando relevancia con el propio filtro del proyecto (`evaluarRelevancia` + `detectarRuido`). Medido el 29-11-2026 desde una única IP doméstica.

Regla que no se ha tocado: **100 % gratuito, sin claves de API y sin evasión anti-bot.** Nada de esto resuelve, toca ni esquiva un CAPTCHA, ni falsea el navegador.

## Resumen

| Cambio | Resultado medido / verificado | Veredicto |
| --- | --- | --- |
| eBay: esperar la comprobación JS *«Disculpa la interrupción…»* en vez de darla por bloqueo | Búsquedas útiles **1/15 → 15/15** | **Aplicado** |
| eBay: aprovechar las 240 tarjetas de la única página | Relevantes **1.660 → 2.563 (+54 %)** en 15 consultas, sin peticiones extra | **Aplicado** |
| eBay: ritmo y enfriamiento también en `inspeccionar` | Tras el primer 403 deja de pedir: 6 peticiones evitadas de 8 | **Aplicado** |
| Caché local de búsquedas en los 5 mercados con refinado local (precio, orden, excluir) | **0 peticiones** al refinar en < 10 min; no abre Chrome si todos aciertan caché | **Aplicado** |
| `inspeccionar_anuncio`: respaldo parcial con datos de la búsqueda si el host bloquea | Evita devolver vacío cuando `/itm/` (eBay) o Milanuncios están en enfriamiento | **Aplicado** |
| Milanuncios: paginación conservadora `?pagina=N` (en `auto` pág. 2 solo si < 10 relevantes; `maxima` hasta 3) y sin pasada ampliada | Antes máx. 41 anuncios; en `auto` mantiene 1 petición cuando ya sobran resultados | **Aplicado** |
| Milanuncios: ritmo propio (2,5 s, caché 10 min, enfriamiento 60 min) | Antes CAPTCHA GeeTest a la petición 10 (~5 s), activo > 2 h 40 min tras la ráfaga | **Aplicado** |
| Pasada ampliada (sin color/capacidad/generación/estado) solo si hay < 10 relevantes | «switch oled blanca» **1 → 160** relevantes; +0 cuando ya sobran | **Aplicado** (condicional) |
| Regla de relevancia: otra generación explícita = «baja» | Quita falsos positivos que la ampliación traería («Paperwhite 7ª» al buscar 11ª) | **Aplicado** |
| Perfil de navegador persistente | 15/15 con y sin él; 2.545 frente a 2.563 relevantes | **Descartado** |
| Navegador para Milanuncios cuando HTTP se bloquea | 1 éxito, 1 GeeTest; en headless HTTP 403 | **Descartado** |
| Cambiar User-Agent / huella del navegador | No probado | **Descartado**: es evasión anti-bot |

## 1. eBay

### 1.1 La «interrupción» no era un bloqueo

La página `/splashui/challenge` («Disculpa la interrupción…») es una comprobación JavaScript que el navegador real completa solo en ~1,4 s, sin CAPTCHA. El código anterior la veía, la clasificaba como bloqueo y abandonaba.

Ahora `navegarConEsperaDeReto` espera hasta 12 s a que el título cambie. **Solo espera** si es HTTP 200 y no hay CAPTCHA interactivo (`geetest`, `hcaptcha`, `recaptcha`, `cf-turnstile`…). Ante un CAPTCHA o un 403 devuelve el bloqueo al momento (tests: < 400 ms).

| Prueba (ráfaga de 15 consultas) | Búsquedas OK | Anuncios | Relevantes | Tiempo medio |
| --- | --- | --- | --- | --- |
| Código anterior | **1/15** (la n.º 2 ya «bloqueada» por la comprobación) | 98 | — | — |
| Solo espera del reto, sin ritmo (IP ya castigada) | 4/15, luego HTTP 403 | 548 | — | 7–10 s |
| **Código nuevo** | **15/15** | 3.458 | **2.563** | 6,1 s |

### 1.2 Más anuncios con la misma petición

eBay entrega 240 tarjetas en una sola página (`_ipg=240`), pero el límite general (150) tiraba 90. Con el límite por defecto subido a 240 solo para eBay (si el usuario fija `limite_por_mercado`, se respeta):

| Consulta | Relevantes (primeras 150) | Relevantes (240) |
| --- | ---: | ---: |
| kindle paperwhite | 94 | 94 |
| nintendo switch oled | 146 | 235 |
| iphone 13 | 58 | 97 |
| playstation 5 | 106 | 158 |
| airpods pro | 73 | 117 |
| macbook air | 149 | 233 |
| ipad 9 | 114 | 176 |
| gopro hero 9 | 55 | 86 |
| lego technic | 137 | 219 |
| canon eos | 114 | 188 |
| xbox series x | 144 | 222 |
| dyson v11 | 80 | 138 |
| garmin forerunner | 144 | 215 |
| thermomix tm5 | 126 | 194 |
| steam deck | 120 | 191 |
| **Total** | **1.660** | **2.563 (+54 %)** |

Coste: 0 peticiones extra (sigue siendo 1 por búsqueda). El filtro de relevancia ya ordena, así que las tarjetas de cola no ensucian el top.

### 1.3 Fichas `/itm/` y respaldo parcial en `inspeccionar_anuncio`

| Variante | Fichas abiertas | Motivo del fallo |
| --- | --- | --- |
| Código anterior | 0/6 | Comprobación JS tratada como bloqueo |
| Nuevo, perfil efímero | 1/6 | HTTP 403 real |
| Nuevo, perfil persistente | 1/6 | HTTP 403 real |
| Nuevo + ritmo y enfriamiento | 1/8 | 1 × 403 y **6 peticiones no enviadas** por el enfriamiento |

eBay limita las fichas `/itm/` por volumen y no hay forma legítima de evitarlo. Ahora:
- El enfriamiento compartido evita seguir insistiendo (y ni siquiera abre el navegador).
- Si la ficha falla por bloqueo/enfriamiento y el anuncio ya se obtuvo en una búsqueda reciente (sesión o caché de búsquedas), `inspeccionar_anuncio` devuelve esos datos como ficha parcial (`detalle_parcial: true`, `desde_cache_busqueda: true`), manteniendo precio, envío confirmado, estado, señales y descarga segura de la foto CDN (`s-l500.webp`).

### 1.4 Perfil persistente: descartado

Hipótesis: unas cookies que se conservan reducirían los retos. Prueba A/B con las mismas 15 consultas: **15/15 en los dos**, 2.545 relevantes (persistente) frente a 2.563 (efímero), 6,0 s frente a 6,1 s. No aporta nada y deja estado en disco, así que el código se retiró.

## 2. Milanuncios

### 2.1 Comportamiento observado

- Ráfaga de estrés con el código anterior: 9 búsquedas OK y **CAPTCHA GeeTest en la petición 10, a los ~5 s**.
- Cada búsqueda devolvía como máximo **41 anuncios** (una página), aunque la web anunciaba más mediante `<link rel="next">` (p. ej. «kindle paperwhite» tenía 60 en 2 páginas).
- El bloqueo por IP de Imperva es largo: tras la ráfaga inicial de las 09:19, los sondeos confirmaron que el CAPTCHA siguió activo **más de 2 h 40 min** (hasta detener el sondeo para no prolongar la penalización).
- El navegador local no es salida: 1 búsqueda OK y la siguiente GeeTest; en headless HTTP 403.

### 2.2 Cambios aplicados

- **Paginación conservadora `?pagina=N`:** en `profundidad: "auto"` pide **1 sola página (41 anuncios)** y únicamente avanza a la 2.ª (`PAGINAS_AUTO_MILANUNCIOS = 2`) si hay **menos de 10 relevantes** y existe `<link rel="next">`. En `profundidad: "maxima"` llega hasta 3 páginas (`PAGINAS_MAX_MILANUNCIOS = 3`).
- **Sin pasada ampliada ni pasadas por orden** en Milanuncios: cada petición extra acerca el CAPTCHA de Imperva.
- **Ritmo propio:** 2,5 s entre peticiones, caché HTML y de búsqueda de 10 min, y 60 min de enfriamiento tras bloqueo (antes no tenía ninguna política).
- Si el CAPTCHA llega a mitad de la paginación, devuelve lo ya leído con el aviso «Bloqueo parcial tras N anuncios».
- Nota honesta: la prueba en vivo de ráfaga con el código nuevo en Milanuncios no se ejecutó ese mismo día porque la IP quedó bloqueada > 2 h 40 min tras la ráfaga baseline; toda la lógica (paginación conservadora, `rel=next`, ritmo, caché con refinado local, enfriamiento y respaldo parcial) queda cubierta por tests unitarios.

## 3. Caché de búsquedas y más anuncios relevantes

### 3.1 Caché local en los 5 mercados con refinado sin red

Las búsquedas exitosas de los **5 mercados** (incluidos Wallapop, Vinted y eBay) se guardan 10 min en caché local (`cache/busquedas/`). Cuando el usuario o el agente refina la misma consulta cambiando `precio_min_eur`, `precio_max_eur` (dentro del rango ya cubierto), `orden` (`baratos`/`recientes`) o `excluir`, Mercadillo filtra y reordena en local con **0 peticiones** (`desde_cache: true`) y sin lanzar el navegador si todos los mercados aciertan caché.

### 3.2 Pasada ampliada condicional

Cuando la consulta lleva detalles (color, capacidad, generación, estado), se prepara una consulta relajada («nintendo switch oled blanca» → «nintendo switch oled»). Medido en Cash Converters:

| Consulta estricta → relajada | Relevantes estricta | Relevantes nuevos que aporta |
| --- | ---: | ---: |
| nintendo switch oled blanca → nintendo switch oled | 1 | **+159** |
| kindle paperwhite 11 generacion → kindle paperwhite | 1 | **+4** |
| airpods pro 2 generacion → airpods pro | 69 | +57 (pero de otras generaciones) |
| iphone 13 128gb → iphone 13 | 113 | +0 |
| macbook air m1 8gb → macbook air m1 | 11 | +0 |
| samsung galaxy s21 128gb → samsung galaxy s21 | 12 | +0 |

Solo se ejecuta si hay **menos de 10 relevantes** (`soloSiEscaso`), así no gasta peticiones ni mete ruido cuando ya sobran resultados. En Milanuncios no se añade pasada extra.

### 3.3 Regla de generación

Si la consulta especifica generación («11ª generación») y el título declara otra explícita («7 generación»), el anuncio pasa a relevancia «baja» (tests: «Kindle Paperwhite 7 generación» → baja, «11ª generación 16GB» → alta).

## 4. Qué no se aplica y por qué

- **Falsear el User-Agent o la huella del navegador**: es evasión anti-bot, va contra el principio del proyecto. No se probó.
- **Navegador como plan B en Milanuncios**: la prueba dio un éxito y luego GeeTest. Solo cambia en qué momento sale el CAPTCHA y abre una ventana más.
- **Perfil persistente**: medido sin efecto (apartado 1.4).
- **Más páginas en Milanuncios (> 3)**: no compensa el riesgo de bloqueo largo.

## 5. Verificación

- `npm test`: **59/59** en verde. `tests/antibloqueo.test.mjs` cubre reto JS frente a CAPTCHA, rechazo inmediato ante CAPTCHA o 403, URL de paginación y `rel=next`, paginación conservadora en Milanuncios (`auto` vs `maxima`), políticas de ritmo, enfriamiento en `inspeccionar` sin abrir el navegador, consulta relajada, `soloSiEscaso`, regla de generación, límite de 240 en eBay, caché de búsquedas con refinado local y respaldo parcial en `inspeccionar_anuncio`.
- `docs/PLATFORMS.md` actualizado con estos datos.
- Limitación honesta: las mediciones en vivo se hicieron desde una sola IP y en un solo día; los umbrales de eBay y Milanuncios pueden cambiar sin aviso.
