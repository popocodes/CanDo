// Draws the printable Popo AR card and compiles it into the tracking target the app looks for.
// Needs the app server running and puppeteer-core with Firefox:
//   PUPPETEER=/path/to/puppeteer-core.js BASE=http://localhost:3000 node scripts/makeArCard.mjs
// Writes public/assets/ar/popo-card.png and popo.mind. Reprint the card if the drawing changes.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
const { default: puppeteer } = await import(process.env.PUPPETEER || 'puppeteer-core');
const out = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'assets', 'ar');
const br = await puppeteer.launch({ browser: 'firefox', executablePath: process.env.FIREFOX || '/snap/firefox/current/usr/lib/firefox/firefox', headless: true, protocolTimeout: 600000 });
const page = await br.newPage();
await page.goto((process.env.BASE || 'http://localhost:3000') + '/');
const res = await page.evaluate(async () => {
  const load = src => new Promise((r, j) => { const i = new Image(); i.onload = () => r(i); i.onerror = () => j(new Error(src)); i.src = src; });
  const S = 800, c = document.createElement('canvas'); c.width = c.height = S;
  const g = c.getContext('2d');
  let seed = 20261204; const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  g.fillStyle = '#FFF8EC'; g.fillRect(0, 0, S, S);
  // Tracking needs lots of sharp, uneven detail, so the background is scattered with different shapes.
  const colours = ['#70459E', '#1F1A3D', '#F4718D', '#8DBD61', '#FFB644', '#3B82C4'];
  for (let n = 0; n < 260; n++) {
    const x = rnd() * S, y = rnd() * S, r = 8 + rnd() * rnd() * 46, k = Math.floor(rnd() * 4);
    g.save(); g.translate(x, y); g.rotate(rnd() * 6.3); g.fillStyle = g.strokeStyle = colours[Math.floor(rnd() * colours.length)]; g.lineWidth = 3 + rnd() * 6; g.beginPath();
    if (k === 0) { for (let i = 0; i < 10; i++) { const a = i * Math.PI / 5, d = i % 2 ? r * .45 : r; g.lineTo(Math.cos(a) * d, Math.sin(a) * d); } g.closePath(); g.fill(); }
    else if (k === 1) { g.moveTo(0, -r); g.lineTo(r * .9, r * .7); g.lineTo(-r * .6, r * .4); g.closePath(); rnd() < .5 ? g.fill() : g.stroke(); }
    else if (k === 2) { g.arc(0, 0, r * .7, 0, 1 + rnd() * 5); g.stroke(); }
    else { g.fillRect(-r / 2, -r / 4, r, r / 2); g.fillStyle = '#FFF8EC'; g.fillRect(-r / 6, -r / 8, r / 4, r / 4); }
    g.restore();
  }
  const popo = await load('assets/ui/popo/welcome-wave.png');
  const h = 470, w = popo.width * h / popo.height;
  g.fillStyle = 'rgba(255,255,255,.93)'; g.beginPath(); g.ellipse(S / 2, 405, 235, 255, 0, 0, 6.3); g.fill();
  g.lineWidth = 10; g.strokeStyle = '#1F1A3D'; g.stroke();
  g.drawImage(popo, (S - w) / 2, 165, w, h);
  g.fillStyle = '#1F1A3D'; g.fillRect(120, 650, 560, 108);
  g.fillStyle = '#fff'; g.textAlign = 'center'; g.font = '900 62px sans-serif'; g.fillText('POPO CARD', S / 2, 722);
  g.fillStyle = '#FFB644'; g.fillRect(190, 36, 420, 92);
  g.fillStyle = '#1F1A3D'; g.font = '900 58px sans-serif'; g.fillText('CanDo! AR', S / 2, 102);
  g.lineWidth = 22; g.strokeStyle = '#1F1A3D'; g.strokeRect(11, 11, S - 22, S - 22);
  const png = c.toDataURL('image/png');
  await import('/js/vendor/mindar/mindar-image.prod.js');
  const compiler = new window.MINDAR.IMAGE.Compiler();
  const data = await compiler.compileImageTargets([await load(png)], () => {});
  const bytes = new Uint8Array(await compiler.exportData());
  let bin = ''; for (let i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return { png, mind: btoa(bin), points: data[0].matchingData.reduce((a, s) => a + s.maximaPoints.length + s.minimaPoints.length, 0) };
});
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, 'popo-card.png'), Buffer.from(res.png.split(',')[1], 'base64'));
fs.writeFileSync(path.join(out, 'popo.mind'), Buffer.from(res.mind, 'base64'));
console.log('card written, feature points:', res.points);
await br.close();
