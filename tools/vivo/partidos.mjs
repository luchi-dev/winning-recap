// Mira los partidos en la base (clave pública, solo lectura) cada 20 s y avisa UNA vez cada cosa. NO publica.
//   node partidos.mjs <fin ISO UTC> <game_id> [<game_id>...]
// Los goles se borran y se recargan en la base: se identifican por goal_uid+jugador y recién valen si están en 2 lecturas
// seguidas. Si desaparecen 3 lecturas seguidas → GOL_RETIRADO (posible VAR).
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const D = process.env.VIVO_DIR || path.dirname(fileURLToPath(import.meta.url));
const KEY = fs.readFileSync(new URL('../vigilante.js', import.meta.url), 'utf8').match(/SUPABASE_KEY = '([^']+)'/)[1];
const U = 'https://ketwxvbrhqbemlflmadu.supabase.co/rest/v1/';
const FIN = Date.parse(process.argv[2]), JUEGOS = process.argv.slice(3).map(Number);
const INICIO = process.env.DESDE ? Date.parse(process.env.DESDE) : 0;   // DESDE=<ISO UTC>: espera sin consultar hasta esa hora
if (!FIN || !JUEGOS.length) { console.error('uso: node partidos.mjs <fin ISO> <game_id>...'); process.exit(2); }

const EST = path.join(D, 'estado.json');
const est = fs.existsSync(EST) ? JSON.parse(fs.readFileSync(EST, 'utf8')) : {};
const dormir = ms => new Promise(r => setTimeout(r, ms));
const aviso = (tipo, o) => console.log(`${new Date(Date.now() - 3 * 36e5).toISOString().slice(11, 19)} ${tipo} ${JSON.stringify(o)}`);

async function api(ruta, lpf) {
  const headers = { apikey: KEY, Authorization: 'Bearer ' + KEY };
  if (lpf) headers['Accept-Profile'] = 'winning_lpf';
  const r = await fetch(U + ruta, { headers, signal: AbortSignal.timeout(12000) });
  if (!r.ok) throw new Error(ruta.split('?')[0] + ' HTTP ' + r.status);
  return r.json();
}

const nombres = {};
async function nombre(id) {
  if (!id) return null;
  if (!nombres[id]) {
    const [u] = await api(`player_universe?player_id=eq.${id}&select=known_name,first_name,last_name`, true);
    nombres[id] = u ? (u.known_name || `${u.first_name} ${u.last_name}`) : String(id);
  }
  return nombres[id];
}
async function puntos(g, id) {
  try { const [p] = await api(`v_fantasy_player_match_points?game_id=eq.${g}&player_id=eq.${id}&select=total_points`); return p ? p.total_points : null; }
  catch { return null; }
}

async function mirar(g) {
  const e = est[g] = est[g] || { periodo: null, goles: {}, rojas: {} };
  const [[fx], goles, rojas] = await Promise.all([
    api(`v_fixtures?game_id=eq.${g}&select=opta_period,home_id,away_id,home_team_display,away_team_display,home_score,away_score,shootout_home,shootout_away`),
    api(`goal_events?game_id=eq.${g}&select=goal_uid,minute,period,goal_type,team_id,scorer_player_id,assist_player_id&order=minute`, true),
    api(`card_events?game_id=eq.${g}&card=eq.Red&select=card_type,reason,minute,team_id,player_id`, true),
  ]);
  if (!fx) throw new Error('no está el partido ' + g);
  const eq = id => id === fx.home_id ? fx.home_team_display : fx.away_team_display;
  const base = { game: g, partido: `${fx.home_team_display} ${fx.home_score ?? 0}-${fx.away_score ?? 0} ${fx.away_team_display}` };

  const ahora = new Set();
  for (const x of goles) {
    const k = x.goal_uid + ':' + x.scorer_player_id;
    ahora.add(k);
    const v = e.goles[k] = e.goles[k] || { n: 0, falta: 0, avisado: false };
    if (v.retirado) { v.retirado = false; v.avisado = false; v.n = 0; }
    v.falta = 0; v.n++;
    if (v.n >= 2 && !v.avisado) {
      v.autor = await nombre(x.scorer_player_id);
      aviso('GOL', { ...base, equipo: eq(x.team_id), autor: v.autor, asistencia: await nombre(x.assist_player_id), minuto: x.minute + 1, periodo: x.period, tipo: x.goal_type, puntos: await puntos(g, x.scorer_player_id) });
      v.avisado = true;
    }
  }
  for (const [k, v] of Object.entries(e.goles)) {
    if (ahora.has(k) || v.retirado) continue;
    v.n = 0;
    if (++v.falta < 3) continue;
    if (v.avisado) { aviso('GOL_RETIRADO', { ...base, autor: v.autor }); v.retirado = true; } else delete e.goles[k];
  }
  // Una roja por jugador (al recargarse la base puede cambiar el card_uid).
  for (const x of rojas) {
    if (e.rojas[x.player_id]) continue;
    aviso('ROJA', { ...base, equipo: eq(x.team_id), jugador: await nombre(x.player_id), minuto: x.minute + 1, tipo: x.card_type, motivo: x.reason, puntos: await puntos(g, x.player_id) });
    e.rojas[x.player_id] = true;
  }
  if (fx.opta_period !== e.periodo) {
    if (e.periodo !== null) aviso(fx.opta_period === 'FullTime' ? 'PITAZO' : 'PERIODO', { ...base, de: e.periodo, a: fx.opta_period, penales: fx.shootout_home != null ? `${fx.shootout_home}-${fx.shootout_away}` : null });
    e.periodo = fx.opta_period;
  }
  // La figura = el puntaje más alto del partido. Desde el segundo tiempo avisa cuando cambia (si se sostiene 3 lecturas);
  // con el partido terminado avisa FIGURA_FINAL, y de nuevo si un ajuste de puntajes la cambia.
  const final = e.periodo === 'FullTime';
  if (!final && !/^(SecondHalf|Extra|ShootOut)/i.test(e.periodo || '')) return;
  const top = await api(`v_fantasy_player_match_points?game_id=eq.${g}&select=player_id,player_name,team_id,total_points&order=total_points.desc&limit=3`);
  if (!top.length) return;
  const f = e.figura = e.figura || { id: null, n: 0, avisada: null };
  f.n = f.id === top[0].player_id ? f.n + 1 : 1;
  f.id = top[0].player_id;
  const clave = (final ? 'final:' : 'vivo:') + f.id;
  if (f.n >= 3 && f.avisada !== clave) {
    const lista = [];
    for (const t of top) lista.push({ id: t.player_id, jugador: await nombre(t.player_id), equipo: eq(t.team_id), puntos: t.total_points });
    aviso(final ? 'FIGURA_FINAL' : 'FIGURA', { ...base, figura: lista[0], siguen: lista.slice(1) });
    f.avisada = clave;
  }
}

aviso('ARRANCA', { juegos: JUEGOS, desde: process.env.DESDE || 'ahora', hasta: process.argv[2] });
while (Date.now() < INICIO) await dormir(Math.min(20000, INICIO - Date.now()));
const fallas = {};
while (Date.now() < FIN) {
  for (const g of JUEGOS) {
    try {
      await mirar(g);
      if (fallas[g] >= 5) aviso('VOLVIO', { game: g });
      fallas[g] = 0;
    } catch (err) {
      fallas[g] = (fallas[g] || 0) + 1;
      if (fallas[g] === 5) aviso('FALLO_BASE', { game: g, error: err.message });
    }
  }
  fs.writeFileSync(EST, JSON.stringify(est));
  fs.writeFileSync(path.join(D, 'latido-partidos.txt'), new Date().toISOString());
  await dormir(20000);
}
aviso('FIN', {});
