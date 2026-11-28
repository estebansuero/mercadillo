# Mercadillo

Encuentra artículos de segunda mano en España y compara cuánto te costaría comprarlos. Puedes usar Mercadillo como instrucciones para tu agente, como CLI o como servidor MCP local. Incluye Wallapop, Milanuncios, Vinted y eBay España.

## Usar con el buscador de tu agente

Copia el texto a partir del encabezado «Mercadillo» y pégalo en un chat con búsqueda web. Usa el buscador incluido en tu cuenta, sujeto a los límites del producto. Esta opción funciona sin cuentas de marketplaces, claves de API ni servidor propio. [Instrucciones para el agente](skills/mercadillo/SKILL.md)

Cuando publiques el repositorio, puedes compartir un enlace público al archivo, idealmente a su vista `Raw` en GitHub, junto con este mensaje. Si el chat tiene problemas para abrir el enlace, pega el texto.

> Lee el SKILL.md de Mercadillo en `URL_DEL_ARCHIVO` y úsalo en este chat. Busca un Kindle Paperwhite de 16 GB por hasta 120 € con gastos incluidos. Si ves varias opciones, dame los enlaces y cuánto pagaría por cada una.

- **ChatGPT**. Pega el texto en el chat o guárdalo en **Instrucciones** de un proyecto. El plan Free también incluye búsqueda web con límites de uso. [Búsqueda web](https://help.openai.com/en/articles/9237897-chatgpt-search) · [Proyectos](https://help.openai.com/en/articles/10169521-projects-in-chatgpt)
- **Claude**. Pega el texto en el chat o sube el ZIP con la carpeta `mercadillo` a **Customize → Skills** si tienes activada la ejecución de código. [Búsqueda web de Claude](https://support.claude.com/en/articles/10684626-enable-and-use-web-search) · [Skills de Claude](https://support.claude.com/en/articles/12512180-use-skills-in-claude)
- **Grok**. Pega el texto en el chat. Si tienes disponible la función de skills, puedes pedir que lo guarde como una skill. [Skills de Grok](https://x.ai/news/grok-skills)
- **Codex**. Para uso recurrente, pide a `$skill-installer` que instale la carpeta `skills/mercadillo` del repositorio cuando esté publicado. [Instalación de skills en Codex](https://learn.chatgpt.com/docs/build-skills#install-curated-skills-for-local-use)

Para preparar el ZIP de Claude desde el repositorio en PowerShell, ejecuta estos dos comandos.

```powershell
New-Item -ItemType Directory -Path dist -Force | Out-Null
Compress-Archive -LiteralPath skills/mercadillo -DestinationPath dist/mercadillo-skill.zip -Force
```

## Usar la CLI

Con Node.js 22 o superior, ejecuta esto desde la carpeta del proyecto.

```sh
npm ci
node src/cli.js preparar "Kindle Paperwhite 11.ª generación" --presupuesto 120 --localidad Madrid
```

`preparar` devuelve enlaces a los buscadores de las plataformas y consultas `site:` para el buscador web de tu agente. Funciona sin clave. Puedes repetir `--mercado` para elegir las fuentes. La localidad se añade a la consulta web. El filtro de precio de cada enlace, cuando está disponible, se refiere al artículo.

## Buscar anuncios desde la CLI con Brave

Para obtener candidatos directamente, configura tu clave de Brave Search. Este ejemplo usa PowerShell.

```powershell
$env:BRAVE_SEARCH_API_KEY = "tu-clave"
node src/cli.js buscar "Kindle Paperwhite 16 GB" --mercado wallapop --mercado vinted --limite 5
```

Cada búsqueda envía una consulta por plataforma a Brave y devuelve enlaces y títulos de los anuncios que coinciden en su índice. La cobertura depende del buscador y algunos candidatos pueden estar vendidos o haber cambiado de precio. Abre la ficha original para comprobar la variante, el estado y los gastos. El programa trabaja con los resultados en memoria. [Documentación de Brave Search](https://api-dashboard.search.brave.com/documentation/services/web-search) · [Condiciones de Brave Search](https://api-dashboard.search.brave.com/terms-of-service)

## Comparar el coste total

`comparar` recibe un JSON con los importes que haya comprobado el agente o la persona. Este ejemplo usa datos ficticios. Usa `0` si el coste es cero y `null` si está por confirmar.

```json
{
  "presupuesto_eur": 120,
  "precio_nuevo_eur": 145,
  "anuncios": [
    {
      "url": "https://es.wallapop.com/item/ejemplo-123456789",
      "titulo": "Kindle Paperwhite",
      "precio_eur": 90,
      "envio_eur": 5,
      "comisiones_eur": 3
    }
  ]
}
```

```sh
node src/cli.js comparar ofertas.json
```

El ejemplo da un coste total de 98 € y un ahorro de 47 € frente a la referencia nueva proporcionada. Si faltan importes, la respuesta muestra el mínimo conocido. Las ofertas con total calculable aparecen primero, ordenadas por coste. También puedes pasar el JSON por la entrada estándar con `comparar -`.

## Conectar a un agente por MCP local

Añade esta entrada a la configuración MCP de tu cliente con la ruta absoluta al proyecto.

```json
{
  "mcpServers": {
    "mercadillo": {
      "command": "node",
      "args": ["C:/ruta/mercadillo/src/cli.js", "mcp"]
    }
  }
}
```

1. Llama a `preparar_busqueda` con el modelo, el presupuesto y, si buscas recogida, la localidad. Usa las consultas resultantes con el buscador del agente.
2. Si el cliente pasa `BRAVE_SEARCH_API_KEY` al proceso, también tendrás `buscar_anuncios` para obtener candidatos a partir del índice de Brave.
3. Comprueba las fichas y pasa los importes a `comparar_anuncios`. Puedes añadir el coste de un artículo nuevo equivalente para calcular el ahorro.

Este MCP se ejecuta por `stdio` en clientes locales compatibles. Para ChatGPT web, la opción de arriba usa su buscador directamente. La conexión de un MCP personalizado en ChatGPT web es remota y depende del plan. [Conexiones MCP en ChatGPT](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt)

## Acceso a los catálogos

Esta versión usa enlaces públicos y búsquedas por índice. Wallapop y Vinted restringen el uso de bots y la extracción automatizada salvo autorización. La API de compra de eBay admite búsquedas, con aprobación para producción. [Condiciones de Wallapop](https://about.wallapop.com/condiciones-de-uso/) · [Condiciones de Vinted](https://www.vinted.es/terms-and-conditions) · [Requisitos de eBay](https://developer.ebay.com/api-docs/buy/buy-requirements.html)

El código se ofrece bajo licencia MIT.
