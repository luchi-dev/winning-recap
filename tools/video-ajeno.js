// Tuits con el video de OTRA cuenta puesto adentro (no es cita ni resubida): el texto es
// nuestro y el video sigue siendo del tuit original, con su crédito ("De SportsCenter").
// Se logra pegando al final del tuit el link del original + "/video/1".
//
//   node tools/video-ajeno.js leer --cuentas SC_ESPN,TNTSportsAR --desde 2026-10-11T19:30:00Z [--hasta ...]
//       → lista los tuits CON VIDEO de esas cuentas desde esa hora (una línea JSON por tuit)
//   X_TEXTO="⚽ GOL de ..." node tools/video-ajeno.js publicar https://x.com/SC_ESPN/status/123 [--probar]
//       → publica el texto + el video de ese tuit
//   node tools/video-ajeno.js borrar <id del tuit nuestro>
//
// Claves de X en el ambiente, como publicar-x.js (X_API_KEY, X_API_SECRET, X_ACCESS_TOKEN,
// X_ACCESS_SECRET). Leer consume crédito de la API: pedir siempre con --desde.
const { TwitterApi } = require('twitter-api-v2');

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : d; };
// ids ya conocidos: ahorran una lectura por cuenta
const IDS = { sc_espn: '524531680', tntsportsar: '854784383982723072' };

function cliente() {
  const { X_API_KEY, X_API_SECRET, X_ACCESS_TOKEN, X_ACCESS_SECRET } = process.env;
  if (!X_API_KEY || !X_API_SECRET || !X_ACCESS_TOKEN || !X_ACCESS_SECRET) throw new Error('faltan las claves de X en el ambiente (X_API_KEY, X_API_SECRET, X_ACCESS_TOKEN, X_ACCESS_SECRET)');
  return new TwitterApi({ appKey: X_API_KEY, appSecret: X_API_SECRET, accessToken: X_ACCESS_TOKEN, accessSecret: X_ACCESS_SECRET });
}

async function leer() {
  const cuentas = opt('cuentas', 'SC_ESPN').split(',').map(s => s.trim().replace(/^@/, '')).filter(Boolean);
  const desde = new Date(opt('desde', new Date(Date.now() - 15 * 60e3).toISOString()));
  if (isNaN(desde)) throw new Error('--desde tiene que ser una fecha ISO, ej. 2026-10-11T19:30:00Z');
  // --hasta (opcional): para leer un tramo viejo sin pasar por todo lo posterior.
  const hasta = opt('hasta', null) ? new Date(opt('hasta')) : null;
  const client = cliente();
  for (const usuario of cuentas) {
    let id = IDS[usuario.toLowerCase()];
    if (!id) { const u = await client.v2.userByUsername(usuario); id = u.data && u.data.id; console.log(`# ${usuario} = ${id}`); }
    if (!id) { console.log(`# ${usuario}: la cuenta no existe`); continue; }
    const tl = await client.v2.userTimeline(id, {
      start_time: desde.toISOString(), ...(hasta ? { end_time: hasta.toISOString() } : {}), max_results: 100, exclude: ['retweets', 'replies'],
      'tweet.fields': ['created_at', 'attachments'], expansions: ['attachments.media_keys'], 'media.fields': ['type', 'duration_ms'],
    });
    let n = 0;
    for await (const t of tl) {
      n++;
      const video = (tl.includes.medias(t) || []).find(m => m.type === 'video');
      if (!video) continue;
      console.log('TUIT ' + JSON.stringify({ usuario, id: t.id, hora: t.created_at, seg: Math.round((video.duration_ms || 0) / 1000), texto: t.text }));
      if (n >= 100) break;
    }
    console.log(`# ${usuario}: ${n} tuits desde ${desde.toISOString()}`);
  }
}

async function publicar() {
  const link = args.find(a => /^https?:\/\//.test(a)) || '';
  const m = link.match(/^https?:\/\/(?:x|twitter)\.com\/(\w+)\/status\/(\d+)/);
  if (!m) throw new Error('falta el link del tuit original (https://x.com/<cuenta>/status/<id>)');
  const texto = (process.env.X_TEXTO || '').trim();
  if (!texto) throw new Error('falta el texto (X_TEXTO)');
  // X cuenta cualquier link como 23 caracteres
  if (texto.length + 1 + 23 > 280) throw new Error(`el texto tiene ${texto.length} caracteres y con el link se pasa de 280`);
  const tuit = `${texto} https://x.com/${m[1]}/status/${m[2]}/video/1`;
  console.log(tuit);
  if (args.includes('--probar')) return console.log('(prueba: no se publicó)');
  const client = cliente();
  const r = await client.v2.tweet({ text: tuit });
  const id = r.data && r.data.id;
  console.log('PUBLICADO https://x.com/i/status/' + id);
  if (id) await comprobar(client, id, m[2]);
}

// Lo que se ve de un tuit, por fxtwitter: 'video', 'sin-video', 'no-existe' o 'no-se' (no respondió: no prueba nada).
async function estado(id) {
  try {
    const r = await fetch('https://api.fxtwitter.com/status/' + id, { signal: AbortSignal.timeout(8000) });
    const j = await r.json();
    if (j.code === 404) return 'no-existe';
    if (j.code !== 200 || !j.tweet) return 'no-se';
    return ((j.tweet.media && j.tweet.media.all) || []).some(x => x.type === 'video') ? 'video' : 'sin-video';
  } catch { return 'no-se'; }
}

// El tuit recién publicado tiene que mostrar el video. Si TNT borró el suyo, el nuestro queda con el link pelado y
// se borra. Solo se borra ESE tuit y con las dos pruebas a la vez, 3 veces seguidas: el nuestro sin video y el
// original borrado. Ante cualquier duda queda publicado y se avisa.
async function comprobar(client, id, original) {
  let roto = 0;
  for (let i = 0; i < 8; i++) {
    await new Promise(ok => setTimeout(ok, 8000));
    const nuestro = await estado(id);
    if (nuestro === 'video') return console.log('VIDEO_OK ' + id);
    roto = nuestro === 'sin-video' && await estado(original) === 'no-existe' ? roto + 1 : 0;
    if (roto === 3) {
      await client.v2.deleteTweet(id);
      return console.log('BORRADO_SIN_VIDEO ' + id + ' (el original ' + original + ' ya no existe)');
    }
  }
  console.log('REVISAR ' + id + ': no se pudo confirmar que se vea el video; no se borró');
}

async function borrar() {
  const id = args.find(a => /^\d+$/.test(a));
  if (!id) throw new Error('falta el id del tuit a borrar');
  await cliente().v2.deleteTweet(id);
  console.log('BORRADO ' + id);
}

const accion = { leer, publicar, borrar }[args[0]];
if (!accion) { console.error('uso: node tools/video-ajeno.js leer|publicar|borrar …'); process.exit(1); }
accion().catch(e => { console.error('ERROR ' + (e.data ? JSON.stringify(e.data) : e.message)); process.exit(1); });
