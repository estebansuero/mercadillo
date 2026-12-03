import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const entryTs = path.join(rootDir, "src", "ui", "tarjetas.ts");
const entryCss = path.join(rootDir, "src", "ui", "tarjetas.css");
const outDir = path.join(rootDir, "dist", "ui");
const outHtml = path.join(outDir, "tarjetas.html");

const [jsResult, cssResult] = await Promise.all([
  esbuild.build({
    entryPoints: [entryTs],
    bundle: true,
    minify: true,
    format: "iife",
    target: ["es2022"],
    platform: "browser",
    write: false,
  }),
  esbuild.build({
    entryPoints: [entryCss],
    bundle: true,
    minify: true,
    write: false,
  }),
]);

const js = jsResult.outputFiles[0].text.replace(/<\/script>/gi, "<\\/script>");
const css = cssResult.outputFiles[0].text.replace(/<\/style>/gi, "<\\/style>");

const html = `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Mercadillo</title>
<style>${css}</style>
</head>
<body>
<main id="app" class="mc-root" aria-live="polite"></main>
<script>${js}</script>
</body>
</html>
`;

fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(outHtml, html, "utf8");
const kb = (Buffer.byteLength(html, "utf8") / 1024).toFixed(1);
console.log(`Built ${path.relative(rootDir, outHtml)} (${kb} KB)`);
