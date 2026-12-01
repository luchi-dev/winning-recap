// Guardia de los partidos en vivo, en los servers de GitHub (workflow "Partidos en vivo"). NO publica nada.
//   node tools/vivo/vigilar.mjs <desde ISO UTC> <hasta ISO UTC> <game_id> [<game_id>...]
// Junta en un solo registro (VIVO_DIR/eventos.txt) los avisos de partidos.mjs y copado.mjs y los videos nuevos de
// TNT, y lo sube a $BUCKET/vivo/eventos.txt cada vez que cambia. La compu solo lo lee (flyers/en-vivo/escuchar.mjs).
// Leer TNT gasta crédito de X: una lectura por minuto, solo entre "desde" y "hasta".
import fs from 'fs';
import path from 'path';
import { spawn, execFile } from 'child_process';
import { promisify } from 'util';
import { fileURLToPath } from 'url';

const correr = promisify(execFile);
const AQUI = path.dirname(fileURLToPath(import.meta.url));
const [desde, hasta, ...juegos] = process.argv.slice(2);
const INI = Date.parse(desde), FIN = Date.parse(hasta);
const CUENTAS = process.env.CUENTAS || 'TNTSportsAR';
if (!(FIN > INI) || !juegos.length || juegos.some(j => !/^\d+$/.test(j))) { console.error('uso: node vigilar.mjs <desde ISO> <hasta ISO> <game_id>...'); process.exit(2); }
if (FIN - Date.now() > 5.8 * 36e5) { console.error('GitHub corta a las 6 h: arrancar la guardia más cerca del partido'); process.exit(2); }

const DIR = process.env.VIVO_DIR || AQUI;
fs.mkdirSync(DIR, { recursive: true });
const REG = path.join(DIR, 'eventos.txt');
const CORRIDA = process.env.GITHUB_RUN_ID || 'local';
fs.writeFileSync(REG, `CORRIDA ${CORRIDA}\n`);
const dormir = ms => new Promise(r => setTimeout(r, ms));
let cambio = true, cerrar = false;
function anotar(l) {
  if (!l.trim()) return;
  fs.appendFileSync(REG, l + '\n');
  if (l.startsWith('VIDEO ')) fs.appendFileSync(path.join(DIR, 'eventos.log'), l + '\n');   // copado.mjs lo lee de ahí
  console.log(l);
  cambio = true;
}

// Cada programa avisa por su salida; si se cae antes de terminar, se avisa y se vuelve a prender.
function prender(archivo) {
  const h = spawn(process.execPath, [path.join(AQUI, archivo), hasta, ...juegos], { env: { ...process.env, DESDE: desde, VIVO_DIR: DIR }, stdio: ['ignore', 'pipe', 'inherit'] });
  let resto = '';
  h.stdout.on('data', d => { const p = (resto + d).split('\n'); resto = p.pop(); p.forEach(anotar); });
  h.on('close', c => {
    if (cerrar || Date.now() >= FIN) return;
    anotar(`CAIDO ${archivo} (código ${c}), lo prendo de nuevo`);
    setTimeout(() => prender(archivo), 15000);
  });
}

async function subir() {
  if (!process.env.BUCKET || !cambio) return;
  cambio = false;
  try { await correr('aws', ['s3', 'cp', REG, `${process.env.BUCKET}/vivo/eventos.txt`, '--content-type', 'text/plain; charset=utf-8', '--cache-control', 'no-store', '--only-show-errors']); }
  catch (e) { cambio = true; console.log('FALLO al subir: ' + e.message.slice(0, 200)); }
}

async function leerVideos() {
  const vistos = new Set();
  let ultimo = INI, fallas = 0;
  while (Date.now() < INI) await dormir(Math.min(20000, INI - Date.now()));
  while (Date.now() < FIN) {
    const t = Date.now();
    try {
      const { stdout } = await correr(process.execPath, [path.join(AQUI, '..', 'video-ajeno.js'), 'leer', '--cuentas', CUENTAS, '--desde', new Date(ultimo).toISOString()], { timeout: 45000 });
      for (const l of stdout.split('\n')) {
        if (!l.startsWith('TUIT {')) continue;
        const v = JSON.parse(l.slice(5));
        if (!vistos.has(v.id)) { vistos.add(v.id); anotar('VIDEO ' + JSON.stringify(v)); }
      }
      ultimo = Math.max(INI, t - 60000);
      if (fallas >= 3) anotar('VOLVIO la lectura de videos');
      fallas = 0;
    } catch (e) {
      if (++fallas === 3) anotar('CORTE videos: ' + String(e.stderr || e.message).trim().slice(0, 200));
    }
    await dormir(Math.max(0, 60000 - (Date.now() - t)));
  }
}

anotar(`GUARDIA desde ${desde} hasta ${hasta}, partidos ${juegos.join(' ')}, cuentas ${CUENTAS}`);
prender('partidos.mjs');
prender('copado.mjs');
const subidas = (async () => {
  let latido = 0;
  while (!cerrar) {
    if (Date.now() - latido > 120000) { fs.appendFileSync(REG, `LATIDO ${new Date().toISOString()}\n`); cambio = true; latido = Date.now(); }
    await subir();
    await dormir(5000);
  }
})();
await leerVideos();
cerrar = true;
await subidas;
anotar('FIN GUARDIA');
await subir();
process.exit(0);
