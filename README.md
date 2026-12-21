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

Mercadillo busca en las **5 plataformas en paralelo**, limpia accesorios/ruido, calcula la mediana real de mercado, detecta si el envío viene de fuera de la UE o Canarias, y puede **inspeccionar las fichas finalistas con sus fotos reales** para detectar desperfectos o falta de accesorios.

---

## Instalación / Installation

**Requisitos:** [Node.js 22 o superior](https://nodejs.org/) y tener instalado **Chrome, Edge, Chromium o Brave** (Mercadillo reutiliza solo el ejecutable en un perfil temporal limpio que se borra al cerrar —sin cookies, extensiones ni cuentas abiertas— para no descargar un Chromium de 300 MB).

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
| **Wallapop** | Navegador local (en segundo plano) | Mayor catálogo en España, precios negociables, fichas con fotos y valoración del vendedor. |
| **Vinted** | Navegador local (`headless` silencioso) | Muy rápido y estable; soporta traducciones automáticas para buscar en toda Europa e incluye protección al comprador. |
| **eBay España** | Navegador local (en segundo plano) | Hasta 240 resultados en 1 sola petición, con precio, estado y envío ya confirmados en la tarjeta. |
| **Cash Converters** | HTTP directo (~0,5 s) | Electrónica, telefonía, consolas y hogar con **3 años de garantía** y envío gratis a partir de 50 €. |
| **Milanuncios** | HTTP directo (~0,5 s) | Búsqueda por localidad, descripción y vendedor; ritmo conservador y caché local para evitar límites por IP. |

> **Solo lectura, sin claves ni trucos anti-bot:** Mercadillo únicamente consulta páginas públicas con HTTP estándar (`fetch`) y el ejecutable del navegador en un perfil temporal aislado (en segundo plano, sin robar el foco ni acceder a tus sesiones). Ninguna herramienta inicia sesión, envía mensajes a vendedores ni realiza compras. Nunca resuelve ni esquiva CAPTCHAs; si una plataforma limita temporalmente tu IP, lo indica con honestidad, respeta un enfriamiento automático y ofrece respaldo con la caché local o consultas `site:`.

---

## Cómo funciona por dentro

1. **Búsqueda adaptativa:** recorre varias páginas y órdenes mientras sigan saliendo anuncios relevantes y se detiene sola cuando ya no aporta valor. Una búsqueda completa de los 5 mercados suele tardar **~6 segundos**.
2. **Filtro en 2 capas:** primero descarta automáticamente accesorios, averiados y otros modelos/generaciones (`alta` / `dudosa` / `baja`), y deja los casos dudosos para que tu agente los confirme o descarte.
3. **Comparativa y envío honesto en 2 pasos:** nunca se inventa los gastos de envío. Calcula las comisiones reales de cada plataforma en céntimos exactos y te avisa cuando el envío falta por confirmar en la ficha o si el vendedor está fuera de la UE / en Canarias.
4. **Inspección con fotos reales y caché local:** `inspeccionar_anuncio` descarga las fotos del anuncio como `ImageContent` MCP para que el agente las vea. Además, las búsquedas se cachean 10 min en local (y la sesión 24 h en `~/.mercadillo/sesion.json`) para refinar filtros o recuperar fichas parciales en **0 ms y sin peticiones extra**.

---

## Herramientas y prompts MCP

El servidor MCP expone **10 herramientas** y **3 prompts listos para usar**:

- **Herramientas:** `estado_fuentes`, `preparar_busqueda`, `buscar_anuncios`, `inspeccionar_anuncio`, `inspeccionar_lote`, `registrar_anuncios`, `filtrar_resultados`, `analizar_mercado`, `comparar_anuncios`, `mostrar_anuncios`.
- **Tarjetas visuales (MCP Apps):** `mostrar_anuncios` enseña los anuncios recomendados como tarjetas con foto, precio, mercado y enlace, con filtro por mercado y orden por precio, en los clientes compatibles con MCP Apps (Claude, Claude Code…). En el resto devuelve la misma lista en texto con enlaces.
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

# 2. Buscar en los 5 mercados (guarda el lote b1 durante 24 h)
mercadillo buscar "Kindle Paperwhite" --min 45 --max 130 --excluir funda,cargador --sin-ruido

# 3. Buscar con traducciones para Vinted (vendedores de toda Europa)
mercadillo buscar "chaqueta polar Patagonia" --min 30 --max 200 --alt "veste polaire Patagonia" --alt "giacca pile Patagonia"

# 4. Refinar el lote b1 al instante (0 ms, sin red)
mercadillo filtrar b1 --incluir "11" --max 115 --sin-ruido --solo-ue --orden baratos

# 5. Analizar mediana, P25 y posición de precio frente a precio nuevo
mercadillo analizar b1 --presupuesto 120 --nuevo 169 --modalidad envio --sin-ruido

# 6. Inspeccionar un finalista (validando fotos)
mercadillo inspeccionar "https://es.wallapop.com/item/kindle-paperwhite-123456789" --imagenes --max-imagenes 3

# 7. Comparar ofertas con comisiones y portes confirmados
mercadillo comparar ofertas.json --modalidad envio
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
