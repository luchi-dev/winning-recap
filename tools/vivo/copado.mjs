// Avisa dos cosas (NO publica):
//   POPULAR  un video ya visto por videos.sh que junta mucha más interacción que los otros de su cuenta (fxtwitter, sin gastar crédito de X)
//   RECORD   un puntaje que supera la mejor marca del Clausura o de los playoffs (general o del puesto)
//   DESDE=<ISO UTC> node copado.mjs <fin ISO UTC> <game_id> [<game_id>...]
// Las marcas son SOLO del Clausura 2026 (recalculado entero el 15-nov con el puntaje actual). El Apertura usa otro puntaje: no comparar.
// Las marcas no incluyen los partidos que se están mirando. En vivo son provisorias (final:false).
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const D = process.env.VIVO_DIR || path.dirname(fileURLToPath(import.meta.url));
const KEY = fs.readFileSync(new URL('../vigilante.js', import.meta.url), 'utf8').match(/SUPABASE_KEY = '([^']+)'/)[1];
const U = 'https://ketwxvbrhqbemlflmadu.supabase.co/rest/v1/';
const FIN = Date.parse(process.argv[2]), JUEGOS = process.argv.slice(3).map(Number);
const INICIO = process.env.DESDE ? Date.parse(process.env.DESDE) : 0;
if (!FIN || !JUEGOS.length) { console.error('uso: node copado.mjs <fin ISO> <game_id>...'); process.exit(2); }
const EST = path.join(D, 'estado-copado.json');
const est = fs.existsSync(EST) ? JSON.parse(fs.readFileSync(EST, 'utf8')) : { popular: {}, record: {}, racha: {} };
const dormir = ms => new Promise(r => setTimeout(r, ms));
const aviso = (tipo, o) => console.log(`${new Date(Date.now() - 3 * 36e5).toISOString().slice(11, 19)} ${tipo} ${JSON.stringify(o)}`);
const red = n => Math.round(n * 100) / 100;

async function api(ruta) {
  const r = await fetch(U + ruta, { headers: { apikey: KEY, Authorization: 'Bearer ' + KEY }, signal: AbortSignal.timeout(12000) });
  if (!r.ok) throw new Error(ruta.split('?')[0] + ' HTTP ' + r.status);
  return r.json();
}

/* ---- Récords ---- */
const PV = 'v_fantasy_player_match_points?competition_id=eq.724&season_id=eq.2026';
const SEL = '&select=player_id,player_name,team_id,position_code,matchday,game_id,total_points';
async function cargarMarcas() {
  const marcas = {};
  const fuera = `&game_id=not.in.(${JUEGOS.join(',')})`;
  for (const [ambito, filtro] of [['Clausura', ''], ['playoffs del Clausura', '&matchday=gte.17']]) {
    for (const pos of ['TODOS', 'ARQ', 'DEF', 'VOL', 'DEL']) {
      const [m] = await api(`${PV}${fuera}${filtro}${pos === 'TODOS' ? '' : '&position_code=eq.' + pos}${SEL}&order=total_points.desc&limit=1`);
      if (m) marcas[`${ambito}|${pos}`] = { ambito, pos, puntos: m.total_points, jugador: m.player_name, fecha: m.matchday, game: m.game_id };
    }
  }
  return marcas;
}

async function records(marcas) {
  for (const g of JUEGOS) {
    const [fx] = await api(`v_fixtures?game_id=eq.${g}&select=opta_period`);
    if (!fx || !fx.opta_period || /^PreMatch$/i.test(fx.opta_period)) continue;
    const final = fx.opta_period === 'FullTime';
    const ps = await api(`v_fantasy_player_match_points?game_id=eq.${g}${SEL}&order=total_points.desc`);
    for (const [k, m] of Object.entries(marcas)) {
      const p = ps.find(x => m.pos === 'TODOS' || x.position_code === m.pos);
      const rk = `${g}|${k}`;
      if (!p || p.total_points <= m.puntos) { delete est.racha[rk]; continue; }
      const r = est.racha[rk] = est.racha[rk] && est.racha[rk].id === p.player_id ? est.racha[rk] : { id: p.player_id, n: 0 };
      r.n++;
      const clave = `${rk}|${p.player_id}|${final ? 'final' : 'vivo'}`;
      if (r.n >= 3 && !est.record[clave]) {
        aviso('RECORD', { game: g, final, jugador: p.player_name, id: p.player_id, puesto: p.position_code, puntos: red(p.total_points), supera: { ...m, puntos: red(m.puntos) } });
        est.record[clave] = true;
      }
    }
  }
}

/* ---- Videos con mucha interacción ---- */
function videosVistos() {
  let t = '';
  try { t = fs.readFileSync(path.join(D, 'eventos.log'), 'utf8'); } catch { return []; }
  const r = [];
  for (const l of t.split('\n')) {
    if (!l.startsWith('VIDEO {')) continue;
    try { r.push(JSON.parse(l.slice(6))); } catch { /* línea a medio escribir */ }
  }
  return r;
}
const mediana = a => { const b = [...a].sort((x, y) => x - y); return b.length ? b[Math.floor(b.length / 2)] : 0; };

async function populares() {
  const ahora = Date.now();
  const lista = videosVistos().filter(v => { const m = (ahora - Date.parse(v.hora)) / 6e4; return m >= 5 && m <= 120; });
  const med = [];
  for (const v of lista) {
    try {
      const r = await fetch(`https://api.fxtwitter.com/${v.usuario}/status/${v.id}`, { signal: AbortSignal.timeout(10000) });
      if (!r.ok) continue;
      const t = (await r.json()).tweet;
      if (!t) continue;
      const inter = (t.likes || 0) + (t.retweets ?? t.reposts ?? 0) + (t.replies || 0) + (t.quotes || 0);
      med.push({ ...v, inter, likes: t.likes, respuestas: t.replies, vistas: t.views, min: Math.round((ahora - Date.parse(v.hora)) / 6e4) });
    } catch { /* se reintenta en la próxima vuelta */ }
    await dormir(400);
  }
  if (lista.length >= 3 && !med.length) throw new Error('fxtwitter no respondió ningún video');
  for (const x of med) {
    if (est.popular[x.id]) continue;
    const otros = med.filter(y => y.usuario === x.usuario && y.id !== x.id).map(y => y.inter / y.min);
    const ritmo = x.inter / x.min, base = mediana(otros);
    const destaca = otros.length >= 4 && x.inter >= 150 && ritmo >= 3 * base;
    if (!destaca && x.inter < 1500) continue;
    aviso('POPULAR', { usuario: x.usuario, id: x.id, minutos: x.min, interacciones: x.inter, likes: x.likes, respuestas: x.respuestas, vistas: x.vistas, vecesLoNormal: otros.length >= 4 && base > 0 ? red(ritmo / base) : null, texto: x.texto.slice(0, 220) });
    est.popular[x.id] = true;
  }
}

aviso('ARRANCA_COPADO', { juegos: JUEGOS, desde: process.env.DESDE || 'ahora', hasta: process.argv[2] });
while (Date.now() < INICIO) await dormir(Math.min(20000, INICIO - Date.now()));
let marcas = null, vuelta = 0;
const fallas = { records: 0, populares: 0 };
const intentar = async (nombre, f) => {
  try { await f(); if (fallas[nombre] >= 5) aviso('VOLVIO_COPADO', { que: nombre }); fallas[nombre] = 0; }
  catch (e) { if (++fallas[nombre] === 5) aviso('FALLO_COPADO', { que: nombre, error: e.message }); }
};
while (Date.now() < FIN) {
  await intentar('records', async () => {
    if (!marcas) { marcas = await cargarMarcas(); fs.writeFileSync(path.join(D, 'marcas.json'), JSON.stringify(marcas, null, 1)); }
    await records(marcas);
  });
  if (vuelta++ % 3 === 0) await intentar('populares', populares);
  fs.writeFileSync(EST, JSON.stringify(est));
  fs.writeFileSync(path.join(D, 'latido-copado.txt'), new Date().toISOString());
  await dormir(40000);
}
aviso('FIN_COPADO', {});
