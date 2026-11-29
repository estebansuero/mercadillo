// Renderiza los iconos SVG a PNG (p. ej. para subirlos como avatar) con Chrome local; acepta tiempos de animación: node render.cjs <dir> <out> [t1,t2,...]
const path = require('path'), fs = require('fs');
const puppeteer = require(path.resolve(__dirname, '../../node_modules/puppeteer-core'));
const [dir, out, times = '0'] = process.argv.slice(2);
(async () => {
  const exe = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(fs.existsSync);
  const b = await puppeteer.launch({ executablePath: exe, headless: true });
  const p = await b.newPage();
  for (const f of fs.readdirSync(dir).filter(f => f.startsWith('icono-') && f.endsWith('.svg'))) {
    const svg = fs.readFileSync(path.join(dir, f), 'utf8');
    const [, w, h] = svg.match(/width="(\d+)" height="(\d+)"/);
    await p.setViewport({ width: +w, height: +h });
    await p.setContent(`<body style="margin:0;background:transparent">${svg}</body>`);
    for (const t of times.split(',')) {
      await p.evaluate((t) => { const s = document.querySelector('svg'); s.pauseAnimations(); s.setCurrentTime(+t); }, t);
      await new Promise(r => setTimeout(r, 50));
      const suffix = times.includes(',') ? `@${t}` : '';
      await p.screenshot({ path: path.join(out, f.replace(".svg", `${suffix}.png`)), omitBackground: true });
    }
  }
  await b.close(); console.log('rendered');
})();
