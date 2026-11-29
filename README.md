<h1 align="center">
  <img src="docs/assets/banner.svg" alt="Mercadillo" width="560">
</h1>

Motor **agent-first** (CLI JSON + servidor MCP + Agent Skill) para buscar, inspeccionar, filtrar y comparar artículos de segunda mano en España. **100 % gratuito y sin claves de API.**

Cubre cinco plataformas españolas: **Cash Converters**, **Milanuncios**, **Vinted**, **Wallapop** y **eBay España**.

- **CLI agent-first (`mercadillo`)**: salida **JSON por defecto** (`--format json | markdown`), diseñada para consumo directo por agentes o scripts, con sesión persistente de 24 h en `~/.mercadillo/sesion.json` para refinar en 0 ms.
- **Servidor MCP por `stdio`**: **8 herramientas tipadas** (incluida `inspeccionar_anuncio` con fotos reales como `ImageContent` MCP) y **3 prompts nativos** (`buscar_y_comparar`, `evaluar_anuncio` y `buscar_por_imagen`).
- **Agent Skill** ([`skills/mercadillo/SKILL.md`](skills/mercadillo/SKILL.md)): funciona tanto en chats web sin instalar nada como potenciada con el MCP o la CLI local.

---

## Cómo busca y compara

1. **Búsqueda adaptativa** (`profundidad: "auto"`, por defecto): varias páginas por mercado, pasada por precio ascendente y franjas de precio en Wallapop, **mientras sigan apareciendo anuncios relevantes**; se corta sola cuando una página ya no aporta. De ~40 a 150-750 anuncios en productos populares, sin perder tiempo en los de nicho. Opcionalmente, **consultas en otros idiomas** que redacta el agente para Vinted (`--alt` / `consultas_alternativas`).
2. **Filtro de relevancia en 2 capas**: un filtro básico determinista marca cada anuncio como `alta`/`dudosa`/`baja` (otro modelo, variante Pro/Mini/Ti, capacidad, talla, infantil o relleno sin relación) y el **LLM** revisa los dudosos (`aceptar_ids` / `descartar_ids`).
3. **Comparativa**: `resumen_por_mercado` (cuántos, desde cuánto y mediana en cada plataforma) y `alternativas` destacadas por criterio: la más barata, la más barata en España, con garantía de tienda, la de vendedor mejor valorado y la de mejor estado. Cada anuncio trae **origen** del envío (fuera UE → IVA de importación; Canarias → DUA; otro país UE → envío más caro) y una etiqueta de precio frente a la mediana de anuncios comparables (por generación cuando la declaran).
4. **Verificación**: `precios_a_verificar` señala precios llamativos con un motivo de duda que conviene inspeccionar antes de recomendar.
5. **Sin robar el foco**: Chrome se abre sin ventanas (pestañas creadas por CDP en segundo plano), así que puedes seguir escribiendo mientras busca.

## Arquitectura de fuentes (5 de 5 mercados en vivo, 100 % gratuita, sin API keys)

Mercadillo funciona en los **5 mercados españoles desde el primer minuto sin claves de API** y sin evadir protecciones anti-bot ni CAPTCHAs:

1. **HTTP directo a HTML público** (sin navegador ni claves): obtiene resultados y fichas detalladas en **Cash Converters** y **Milanuncios**.
2. **Navegador local del sistema vía `puppeteer-core`** (~2 MB, **0 MB de descarga de Chromium**): reutiliza automáticamente Google Chrome, Microsoft Edge, Chromium o Brave ya instalado en tu equipo (o `MERCADILLO_BROWSER_PATH`) en una única instancia compartida.
   - Controlable con `--modo-navegador` / `modo_navegador` / `MERCADILLO_NAVEGADOR_MODO` (`auto` por defecto, `headless`, `minimizado`, `visible`).
   - En modo `auto` (escritorio): usa **Chrome/Edge auto-minimizado vía CDP** para **Wallapop** y **eBay España** (puede haber un breve destello en la barra de tareas) y **`headless` silencioso** si solo consultas **Vinted**.
   - En servidores Linux sin entorno gráfico (`DISPLAY`/`WAYLAND_DISPLAY`), `auto` degrada automáticamente a `headless` (y si una plataforma responde bloqueo, lo reporta honestamente como `estado: "bloqueado"`).
3. **Respaldo garantizado (`plan` + `registrar_anuncios` + `SEARXNG_URL` opcional)**: cada búsqueda devuelve siempre un `plan` con URLs filtradas y consultas `site:` dirigidas a fichas individuales para complementar resultados con el buscador web del agente o con una instancia gratuita de SearXNG.

*(En pruebas reales con Chrome local en escritorio, una búsqueda completa de los **5 mercados en paralelo** tarda ~5,9–6,3 s.)*

---

## Inicio rápido

Requisitos: **Node.js 22 o superior** (y Chrome/Edge/Chromium/Brave instalado si quieres habilitar el navegador local).

```sh
npm ci
npm run build
```

Formas de ejecutar la CLI:

```sh
# 1. Directamente tras compilar
node dist/cli/index.js --help

# 2. Vía npx desde la carpeta del repositorio
npx . --help

# 3. Enlazando el binario global `mercadillo`
npm link
mercadillo --help
```

*(En los ejemplos siguientes se usa `mercadillo`; sustitúyelo por `node dist/cli/index.js` si no ejecutaste `npm link`.)*

---

## Ejemplos de uso en la CLI

La CLI devuelve **JSON por defecto** para que cualquier agente la parsee sin fricción. Pasa `--format markdown` cuando quieras una vista resumida en texto.

### 1. Diagnóstico del entorno (`doctor`)

```sh
mercadillo doctor
mercadillo doctor --format markdown
```

Comprueba en vivo las fuentes directas (Cash Converters y Milanuncios), detecta el navegador local instalado (Chrome/Edge/Chromium/Brave), verifica si `SEARXNG_URL` está configurado y lista los lotes activos en `~/.mercadillo/sesion.json`.

### 2. Flujo multi-turno + envío honesto en 2 pasos: `buscar` → `filtrar` → `inspeccionar` → `analizar`

```sh
# Paso 1: busca en los 5 mercados en vivo evitando accesorios baratos (crea lote b1, TTL 24 h)
mercadillo buscar "Kindle Paperwhite" --min 45 --max 130 --excluir funda,cargador --sin-ruido

# Producto genérico: añade traducciones para Vinted (vendedores de toda Europa)
mercadillo buscar "chaqueta polar Patagonia" --min 30 --max 200 --alt "veste polaire Patagonia" --alt "giacca pile Patagonia"

# Capa 2 del filtro: confirma o descarta los dudosos que lista revision_agente
mercadillo filtrar b1 --aceptar "vinted:123456" --descartar "wallapop:987654" --solo-ue

# Opcional: forzar modo de navegador (auto | headless | minimizado | visible) o desactivarlo
mercadillo buscar "Kindle Paperwhite" --min 45 --max 130 --modo-navegador headless
mercadillo buscar "Kindle Paperwhite" --min 45 --max 130 --sin-navegador

# Paso 2: refina el lote b1 al instante (0 ms, sin peticiones de red)
mercadillo filtrar b1 --incluir "11" --max 115 --sin-ruido --orden baratos

# Paso 3: analiza mediana, P25, etiquetas (chollo, buen_precio, en_mercado, caro, sospechoso)
# sobre el precio limpio del artículo (sin inventar gastos de envío)
mercadillo analizar b1 --presupuesto 120 --nuevo 169 --modalidad envio --sin-ruido

# Paso 4: inspecciona los 3-5 finalistas para confirmar descripción completa, desgaste,
# bloqueos de cuenta, reputación, garantía, reservado y envío real (--imagenes valida fotos)
mercadillo inspeccionar "https://es.wallapop.com/item/kindle-paperwhite-123456789" --imagenes --max-imagenes 3
```

*(En CLI, `inspeccionar --imagenes` nunca vuelca base64 crudo a stdout: devuelve metadatos limpios `{ url, mimeType, bytes }` y `imagenes_omitidas`. En MCP, `inspeccionar_anuncio(incluir_imagenes: true)` adjunta bloques `ImageContent` reales para agentes multimodales.)*

Combinar varios lotes o gestionar descartes y sesión (TTL de 24 h, hasta 20 lotes):

```sh
mercadillo buscar "Kindle Oasis" --min 70 --max 150
mercadillo filtrar b1 b2 --max 130 --sin-ruido --orden baratos
mercadillo descartar "https://www.milanuncios.com/..."
mercadillo sesion list
mercadillo sesion clear
```

### 3. Preparar URLs filtradas y consultas `site:` sin red (`preparar`)

```sh
mercadillo preparar "Sony WH-1000XM4" --min 80 --max 180 --localidad Madrid --orden baratos
```

### 4. Comparar costes reales y estimar comisiones (`comparar` y `estimar`)

Mercadillo usa un **modelo honesto de envío en 2 pasos**: **nunca inventa medias de envío**. `envio_eur` solo es `0` en `recogida` o en Cash Converters para pedidos `>= 50 €`; en el resto queda `null` (`envio_pendiente_confirmar: true`) hasta que se confirme en la ficha.

```json
{
  "presupuesto_eur": 120,
  "precio_nuevo_eur": 169,
  "anuncios": [
    {
      "url": "https://es.wallapop.com/item/kindle-paperwhite-11-123456789",
      "titulo": "Kindle Paperwhite 11ª gen 16 GB",
      "precio_eur": 90,
      "envio_eur": 3.99,
      "comisiones_eur": null
    },
    {
      "url": "https://www.vinted.es/items/987654321-kindle-paperwhite",
      "titulo": "Kindle Paperwhite 16 GB",
      "precio_eur": 88,
      "envio_eur": null,
      "comisiones_eur": 5.1
    }
  ]
}
```

```sh
# Compara con cálculo exacto en céntimos y comisión orientativa de plataforma cuando falte
mercadillo comparar ofertas.json --modalidad envio

# Solo importes confirmados, sin estimación de comisión de plataforma
mercadillo comparar ofertas.json --sin-estimacion

# Estimación rápida de sobrecoste de plataforma (sin inventar envío)
mercadillo estimar wallapop 101 --modalidad envio
mercadillo estimar cashconverters 55 --modalidad envio
mercadillo estimar vinted 90 --modalidad recogida
```

---

## Conectar como servidor MCP local (sin claves de API)

Compila (`npm ci && npm run build`) y añade esta entrada a tu cliente MCP (Claude Desktop, Cursor, Windsurf, Antigravity, VS Code, etc.) con la ruta absoluta a `dist/cli/index.js`:

```json
{
  "mcpServers": {
    "mercadillo": {
      "command": "node",
      "args": ["C:/ruta/absoluta/mercadillo/dist/cli/index.js", "mcp"]
    }
  }
}
```

Funciona al instante sin variables de entorno. Si quieres indicar un ejecutable de navegador concreto o activar una instancia local gratuita de SearXNG, añade `"env"` en el bloque del servidor (`MERCADILLO_BROWSER_PATH` / `SEARXNG_URL`).

### Herramientas y prompts expuestos por el MCP

- **8 herramientas**: `estado_fuentes`, `preparar_busqueda`, `buscar_anuncios`, `inspeccionar_anuncio`, `registrar_anuncios`, `filtrar_resultados`, `analizar_mercado`, `comparar_anuncios`.
- **3 prompts nativos**:
  - `buscar_y_comparar` (`producto`, `presupuesto_eur?`, `localidad?`, `modalidad?`): búsqueda adaptativa, limpieza de la muestra en 2 capas, comparativa de alternativas (precio total, estado, garantía, vendedor, origen) e inspección de las 3–5 que se propongan.
  - `evaluar_anuncio` (`url`, `producto`, `precio_eur?`, `precio_nuevo_eur?`): inspecciona la ficha (con fotos opcionales), busca comparables y calcula desviación y coste real.
  - `buscar_por_imagen` (`contexto?`, `presupuesto_eur?`, `localidad?`, `modalidad?`): protocolo multimodal sin dependencias ML locales para identificar un producto desde una foto, buscar en consultas escalonadas y verificar visualmente los finalistas con `inspeccionar_anuncio(incluir_imagenes: true)`.

---

## Usar como Agent Skill (con MCP/CLI o autónoma)

[`skills/mercadillo/SKILL.md`](skills/mercadillo/SKILL.md) funciona en dos modos:

- **Con MCP o CLI instalados**: orquesta las 8 herramientas (o la CLI JSON), la estrategia honesta de envío en 2 pasos, la inspección visual con fotos y el flujo `buscar_por_imagen`.
- **Sin instalación (en chats web con búsqueda)**: copia el archivo (o su enlace `Raw`) en ChatGPT, Claude, Gemini o Grok para que el agente use su buscador web con las consultas `site:` y reglas de comparación de Mercadillo.

Para empaquetar la skill en ZIP (p. ej. para **Claude → Customize → Skills**):

```powershell
New-Item -ItemType Directory -Path dist -Force | Out-Null
Compress-Archive -LiteralPath skills/mercadillo -DestinationPath dist/mercadillo-skill.zip -Force
```

---

## Documentación adicional

- [**Guía para agentes de IA (`docs/AGENT_GUIDE.md`)**](docs/AGENT_GUIDE.md): flujo canónico paso a paso, envío en 2 pasos, búsqueda visual por foto, referencia exacta de las 8 herramientas MCP y equivalentes CLI.
- [**Plataformas y limitaciones reales (`docs/PLATFORMS.md`)**](docs/PLATFORMS.md): matriz verificada en vivo de las 5 plataformas, filtros URL, fórmulas de comisiones, bloqueos reales observados y advertencias por mercado.
- [**Skill de Mercadillo (`skills/mercadillo/SKILL.md`)**](skills/mercadillo/SKILL.md): instrucciones listas para agentes con o sin MCP.

---

## Variables de entorno soportadas

| Variable | Uso |
| --- | --- |
| `MERCADILLO_BROWSER_PATH` | Ruta manual al ejecutable de Chrome, Edge, Chromium o Brave si no se autodetecta. |
| `MERCADILLO_NAVEGADOR_MODO` | Modo por defecto del navegador cuando `--modo-navegador` / `modo_navegador` es `auto` (`headless`, `minimizado` o `visible`). |
| `SEARXNG_URL` | URL `http://` o `https://` de una instancia gratuita de SearXNG para respaldar mercados bloqueados o sin navegador. |
| `MERCADILLO_SESSION_FILE` | Ruta personalizada del archivo JSON de sesión (por defecto `~/.mercadillo/sesion.json`). |
| `MERCADILLO_SESSION_TTL_MS` | Duración en milisegundos de los lotes de sesión (por defecto `86400000`, 24 horas). |

Licencia MIT.
