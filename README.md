<h1 align="center">
  <img src="docs/assets/banner.svg" alt="Mercadillo" width="560">
</h1>

<p align="center">
  <strong>Busca, filtra, inspecciona y compara segunda mano en España directamente desde tu agente de IA o la terminal.</strong><br>
  Wallapop · Vinted · eBay España · Cash Converters · Milanuncios<br>
  <em>100 % gratuito · Sin claves de API · Sin descargar Chromium extra</em>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/mercadillo"><img src="https://img.shields.io/npm/v/mercadillo?style=flat&logo=npm&label=npm" alt="npm version" height="20"></a>&nbsp;<a href="https://github.com/estebansuero/mercadillo/stargazers"><img src="https://img.shields.io/github/stars/estebansuero/mercadillo?style=flat&logo=github&label=Estrellas" alt="GitHub stars" height="20"></a>&nbsp;<a href="LICENSE"><img src="https://img.shields.io/badge/licencia-MIT-blue.svg" alt="Licencia MIT" height="20"></a>&nbsp;<img src="https://img.shields.io/badge/node-%3E%3D22-brightgreen.svg" alt="Node.js 22+" height="20">
</p>

<p align="center">
  <img src="docs/assets/demo.gif" alt="Demo de Mercadillo buscando y comparando artículos de segunda mano en España" width="760">
</p>

---

## Uso / Usage

Una vez conectado como MCP (o vía CLI), simplemente háblale normal:

- *"Búscame una Nintendo Switch OLED por menos de 220 € y dime cuál merece más la pena con envío incluido."*
- *"Compara precios de Kindle Paperwhite 11ª gen sin fundas ni accesorios y dime si este anuncio de Wallapop es buen precio: `<url>`."*
- *(Subes una foto de una chaqueta o cámara)* *"Identifica qué modelo es y búscamelo de segunda mano en buen estado."*

Mercadillo busca en las **5 plataformas en paralelo**, limpia accesorios/ruido, calcula la mediana real de mercado (sin subastas, reservados ni anuncios solo-recogida cuando pides envío), detecta si el envío viene de fuera de la UE o Canarias/Ceuta/Melilla por código postal, y puede **inspeccionar varios finalistas de golpe con sus fotos reales** para detectar desperfectos o falta de accesorios.

### Novedades en `v0.4.1`

- **Fechas de publicación reales en Milanuncios:** ya no se confunde la última renovación con la publicación (pasaba en 92 de 123 anuncios medidos), así que se ve cuánto lleva de verdad a la venta. La renovación queda aparte, en `fecha_modificacion`.
- **Más contexto sin peticiones extra:** vistas y favoritos en las fichas de Wallapop, favoritos en Vinted desde la búsqueda, y anuncios promocionados y fecha de edición donde la plataforma los da. Gracias a [@Alvaro137](https://github.com/Alvaro137) ([#4](https://github.com/estebansuero/mercadillo/pull/4)).
- **Wallapop:** el «Editado hace…» de la ficha ya no aparece como fecha de publicación.
- **Estabilidad:** la espera de datos del navegador siempre termina en su plazo.

### Novedades en `v0.4.0`

- **Wallapop al doble de profundidad y con datos completos desde la búsqueda:** paginación real («Cargar más») + lectura pasiva del JSON que ya descarga el navegador para obtener **más del doble de anuncios** (`+113 %` medido en 8 categorías reales) con **ubicación `Ciudad (CP)`, fecha de publicación, descripción, garantías de tienda (`+g`) y origen Canarias/Ceuta/Melilla por CP** sin abrir ni una ficha.
- **Inspección de finalistas 3× más rápida (`inspeccionar_lote`) y Chrome reutilizable:** mantiene un único navegador local en segundo plano por sesión y revisa finalistas de distintos mercados en paralelo (`14,8 s → 4,6 s` de media en 4 fichas reales, y `-20 %` en el flujo completo).
- **Precios de mercado y presupuestos más precisos:** excluye automáticamente subastas de eBay, reservados y solo-recogida de la mediana de envío, aplica la tarifa oficial de **Milanuncios Express** (`7 % + 0,10 €`, mín. `1,70 €`, máx. `30 €`), avisa cuando `--max` trunca la muestra y ordena las tarjetas visuales por **coste efectivo**.
- **Agentes más fluidos y con más libertad:** `criterios_relevancia` opcional, `--presupuesto` / `presupuesto_eur` sin recortar la búsqueda, overrides libres (`incluir_subastas`, `incluir_reservados`, `incluir_solo_recogida`), `--criterios @archivo.json` y `comparar` directo con refs (`b1.4 b1.9`) — reduciendo un **65 % las llamadas** en pruebas reales con agentes.

---

## Instalación / Installation

**Requisitos:** [Node.js 22 o superior](https://nodejs.org/) y tener instalado **Chrome, Edge, Chromium o Brave** (Mercadillo reutiliza solo el ejecutable en un perfil aislado propio —sin tus cookies, extensiones ni cuentas abiertas; opcionalmente efímero con `MERCADILLO_BROWSER_PROFILE=efimero`— para no descargar un Chromium de 300 MB).

### Opción 1 — Que lo instale tu propio agente *(la más fácil)*

Si usas **Claude Code, Cursor, Windsurf, Codex o Antigravity**, copia y pega este mensaje en tu chat:

> Instala Mercadillo desde `https://github.com/estebansuero/mercadillo` (MCP `npx -y mercadillo@latest mcp` + skill `/mercadillo`) y comprueba que funciona con `npx -y mercadillo@latest doctor`.

### Opción 2 — Conectar el MCP directamente *(siempre actualizado)*

No hace falta compilar ni instalar nada globalmente: `npx` descarga y mantiene el servidor MCP al día automáticamente.

- **Claude Code** *(plugin completo con Skill + MCP)*:
  ```sh
  /plugin marketplace add estebansuero/mercadillo
  /plugin install mercadillo@mercadillo
  ```
  *(Si prefieres solo el servidor MCP: `claude mcp add mercadillo -- npx -y mercadillo@latest mcp`)*

- **Claude Desktop, Cursor, Windsurf, Antigravity o VS Code** *(en tu archivo de configuración MCP)*:
  ```json
  {
    "mcpServers": {
      "mercadillo": {
        "command": "npx",
        "args": ["-y", "mercadillo@latest", "mcp"]
      }
    }
  }
  ```

Comprueba que tu entorno está listo:

```sh
npx -y mercadillo@latest doctor --format markdown
```

*(Si prefieres tener el comando `mercadillo` instalado globalmente para usar la CLI a diario, ejecuta `npm install -g mercadillo` — y para actualizarlo más adelante, `npm install -g mercadillo@latest`.)*

<details>
<summary><strong>¿Prefieres clonar el repositorio sin instalación global?</strong></summary>

```sh
git clone https://github.com/estebansuero/mercadillo.git
cd mercadillo
npm ci
npm run build
```

Y apunta el MCP a la ruta absoluta de `dist/cli/index.js`:

```json
{
  "mcpServers": {
    "mercadillo": {
      "command": "node",
      "args": ["/ruta/absoluta/a/mercadillo/dist/cli/index.js", "mcp"]
    }
  }
}
```

</details>

### Opción 3 — Sin instalar nada *(solo Skill en ChatGPT, Claude o Gemini web)*

Copia el contenido de [`skills/mercadillo/SKILL.md`](skills/mercadillo/SKILL.md) (o pásale el enlace *Raw*) en tu chat web con búsqueda activada: el agente aplicará las consultas `site:` y las reglas de comparación de Mercadillo sin instalar nada en local.

<details>
<summary>Empaquetar la Skill en ZIP para Claude (Customize → Skills)</summary>

**macOS / Linux:**

```sh
mkdir -p dist && (cd skills && zip -r ../dist/mercadillo-skill.zip mercadillo)
```

**Windows (PowerShell):**

```powershell
New-Item -ItemType Directory -Path dist -Force | Out-Null
Compress-Archive -LiteralPath skills/mercadillo -DestinationPath dist/mercadillo-skill.zip -Force
```

</details>

---

## Plataformas soportadas

| Plataforma | Cómo consulta | Qué destaca |
| --- | --- | --- |
| **Wallapop** | Navegador local (en segundo plano + JSON pasivo) | Mayor catálogo en España, paginación «Cargar más», ciudad/CP, fecha, garantías de tienda y reservado ya desde la búsqueda. |
| **Vinted** | Navegador local (`headless` silencioso + JSON SSR) | Muy rápido y estable; soporta traducciones automáticas para buscar en toda Europa e incluye protección al comprador confirmada y estado conservado. |
| **eBay España** | Navegador local (en segundo plano) | Hasta 240 resultados en 1 sola petición, detección de subastas, precio, estado y envío ya confirmados en la tarjeta. |
| **Cash Converters** | HTTP directo (~0,5 s) | Electrónica, telefonía, consolas y hogar con **3 años de garantía** y envío gratis a partir de 50 €. |
| **Milanuncios** | HTTP directo (~0,5 s) | Búsqueda por localidad, descripción y vendedor; incluye tarifa oficial de **Milanuncios Express** (`7 % + 0,10 €`, mín. `1,70 €`, máx. `30 €`) y ritmo conservador. |

> **Solo lectura, sin claves ni trucos anti-bot:** Mercadillo únicamente consulta páginas públicas con HTTP estándar (`fetch`) y el ejecutable del navegador en un perfil aislado propio (en segundo plano, sin robar el foco ni acceder a tus sesiones personales). Ninguna herramienta inicia sesión, envía mensajes a vendedores ni realiza compras. Nunca resuelve ni esquiva CAPTCHAs; si una plataforma limita temporalmente tu IP, lo indica con honestidad, respeta un enfriamiento automático y ofrece respaldo con la caché local o consultas `site:`.

---

## Cómo funciona por dentro

1. **Búsqueda adaptativa y JSON pasivo:** recorre varias páginas (incluyendo «Cargar más» en Wallapop) y órdenes mientras sigan saliendo anuncios relevantes, leyendo pasivamente los datos JSON que ya descarga el navegador (con respaldo automático sobre el DOM).
2. **Filtro en 2 capas con libertad para el agente:** descarta accesorios/ruido multilingüe, subastas, reservados y otros modelos/generaciones (`alta` / `dudosa` / `baja`) con `criterios_relevancia` opcionales y overrides explícitos (`incluir_subastas`, `incluir_reservados`, `incluir_solo_recogida`).
3. **Comparativa y envío honesto en 2 pasos:** nunca se inventa los gastos de envío ni marca «dentro de presupuesto» si falta confirmar el porte (`por_confirmar`). Calcula las comisiones reales de cada plataforma en céntimos exactos (incluido Milanuncios Express) y avisa de muestras truncadas o envíos fuera de la UE / Canarias, Ceuta y Melilla (también por código postal).
4. **Navegador persistente, inspección en lote y caché local:** reutiliza una sola instancia de Chrome por sesión e inspecciona varios finalistas en paralelo entre mercados con `inspeccionar_lote` (descargando fotos reales como `ImageContent` MCP). Además, las búsquedas se cachean 10 min en local (y la sesión 24 h en `~/.mercadillo/sesion.json`) para refinar filtros o recuperar fichas parciales en **0 ms y sin peticiones extra**.

---

## Herramientas y prompts MCP

El servidor MCP expone **10 herramientas** y **3 prompts listos para usar**:

- **Herramientas:** `estado_fuentes`, `preparar_busqueda`, `buscar_anuncios`, `inspeccionar_anuncio`, `inspeccionar_lote`, `registrar_anuncios`, `filtrar_resultados`, `analizar_mercado`, `comparar_anuncios`, `mostrar_anuncios`.
- **Tarjetas visuales (MCP Apps):** `mostrar_anuncios` enseña los anuncios recomendados como tarjetas con foto, precio, mercado, etiqueta de subasta y enlace, con filtro por mercado y orden por **coste efectivo**, en los clientes compatibles con MCP Apps (Claude, Claude Code…). En el resto devuelve la misma lista en texto con enlaces.
- **Prompts nativos:**
  - `buscar_y_comparar`: búsqueda completa, limpieza, comparativa de alternativas e inspección de finalistas.
  - `evaluar_anuncio`: inspecciona una URL concreta (con fotos) y la compara frente al precio real de mercado.
  - `buscar_por_imagen`: identifica un producto desde una foto, busca anuncios comparables y revisa visualmente los finalistas.

---

<details>
<summary><strong>Uso avanzado: comandos CLI y variables de entorno</strong></summary>

La CLI devuelve **JSON por defecto** (pensada para agentes y scripts). Añade `--format markdown` para lectura humana.

```sh
# 1. Comprobar fuentes y navegador local
mercadillo doctor --format markdown

# 2. Buscar en los 5 mercados evaluando presupuesto sin recortar la mediana (guarda lote b1 durante 24 h)
mercadillo buscar "Kindle Paperwhite" --min 45 --presupuesto 120 --excluir funda,cargador --sin-ruido

# 3. Buscar con traducciones para Vinted o criterios desde archivo JSON
mercadillo buscar "chaqueta polar Patagonia" --min 30 --max 200 --alt "veste polaire Patagonia" --alt "giacca pile Patagonia"
mercadillo buscar "Sony WH-1000XM4" --presupuesto 140 --criterios "@criterios.json"

# 4. Refinar el lote b1 al instante (0 ms, sin red)
mercadillo filtrar b1 --incluir "11" --max 115 --sin-ruido --solo-ue --orden baratos

# 5. Analizar mediana, P25 y posición de precio frente a precio nuevo (con overrides opcionales)
mercadillo analizar b1 --presupuesto 120 --nuevo 169 --modalidad envio --sin-ruido

# 6. Inspeccionar varios finalistas en paralelo (o una ficha suelta con fotos)
mercadillo inspeccionar-lote b1.1 b1.4 b1.9
mercadillo inspeccionar "https://es.wallapop.com/item/kindle-paperwhite-123456789" --imagenes --max-imagenes 3

# 7. Comparar ofertas directamente por refs de sesión (o archivo JSON) con costes confirmados
mercadillo comparar b1.1 b1.4 b1.9 --presupuesto 120 --modalidad envio
mercadillo estimar wallapop 101 --modalidad envio

# 8. Preparar URLs y consultas site: sin hacer peticiones
mercadillo preparar "Sony WH-1000XM4" --min 80 --max 180 --localidad Madrid --orden baratos

# 9. Gestión de sesión
mercadillo sesion list
mercadillo sesion clear
```

### Variables de entorno opcionales

| Variable | Uso |
| --- | --- |
| `MERCADILLO_BROWSER_PATH` | Ruta manual a Chrome, Edge, Chromium o Brave si no se autodetecta. |
| `MERCADILLO_NAVEGADOR_MODO` | Modo por defecto cuando es `auto`: `headless`, `minimizado` o `visible`. |
| `MERCADILLO_BROWSER_IDLE_MS` | Tiempo en ms que el navegador local sigue abierto entre llamadas (por defecto `120000`, 2 min; `0` desactiva la reutilización). |
| `MERCADILLO_BROWSER_PROFILE` | Ruta del perfil aislado de Mercadillo (por defecto `~/.mercadillo/browser-profile`; usa `efimero` para crear y borrar uno temporal en cada llamada). |
| `SEARXNG_URL` | URL de una instancia propia gratuita de SearXNG como respaldo opcional. |
| `MERCADILLO_CACHE_BUSQUEDA_TTL_MS` | Duración en ms de la caché local de búsquedas (por defecto `600000`, 10 min; `0` desactiva). |
| `MERCADILLO_SESSION_FILE` | Ruta personalizada del archivo de sesión (por defecto `~/.mercadillo/sesion.json`). |
| `MERCADILLO_SESSION_TTL_MS` | Duración en ms de los lotes de sesión (por defecto `86400000`, 24 h). |

</details>

---

## Documentación adicional

- [**Guía para agentes de IA (`docs/AGENT_GUIDE.md`)**](docs/AGENT_GUIDE.md): flujo paso a paso y referencia detallada de las 10 herramientas MCP y equivalentes CLI.
- [**Plataformas y limitaciones reales (`docs/PLATFORMS.md`)**](docs/PLATFORMS.md): filtros URL, fórmulas de comisiones, modos de navegador y limitaciones observadas en vivo.
- [**Informe anti-bloqueo (`docs/INFORME_ANTIBLOQUEO.md`)**](docs/INFORME_ANTIBLOQUEO.md): mediciones en vivo sobre ritmo, caché, paginación y relevancia.
- [**Skill de Mercadillo (`skills/mercadillo/SKILL.md`)**](skills/mercadillo/SKILL.md): instrucciones portables para agentes con o sin MCP.

---

## ¿Te ha ahorrado tiempo o dinero?

Si Mercadillo te ha ayudado a encontrar un buen chollo (o a esquivar un sobreprecio), dejar una **[⭐ estrella en GitHub](https://github.com/estebansuero/mercadillo)** ayuda muchísimo a que más gente descubra el proyecto y a seguir manteniéndolo al día cuando las plataformas cambian su web.

¿Has encontrado algún fallo o te gustaría añadir otra plataforma? [Abre un issue](https://github.com/estebansuero/mercadillo/issues) y lo revisamos.

---

## Uso responsable y licencia

Mercadillo está pensado para **uso personal** consultando páginas públicas al ritmo normal de un comprador. Las plataformas pueden modificar su HTML o aplicar límites temporales por IP en cualquier momento.

Licencia [MIT](LICENSE) — Copyright (c) 2026 `estebansuero`.
