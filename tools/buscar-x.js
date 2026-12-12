// Busca en X qué se dijo de unos jugadores y muestra los tuits con más interacciones
// (para escribir los posteos con lo que anda diciendo la gente). Lee tuits con la API
// de X: consume crédito (hasta --max por búsqueda).
//
//   node tools/buscar-x.js --desde 2026-10-16 [--max 100] "Galván=(\"Tomás Galván\" OR Galván) River" "Ávila=..."
//
// Cada búsqueda es "Nombre=consulta de X" (se le agrega -is:retweet). Imprime el top 10
// de cada una ordenado por likes + 2×RT + 2×citas + respuestas.
const { TwitterApi } = require('twitter-api-v2');

const args = process.argv.slice(2);
const opt = (k, def) => { const i = args.indexOf('--' + k); if (i < 0) return def; const v = args[i + 1]; args.splice(i, 2); return v; };
const desde = opt('desde', null);
// --hasta: fecha/hora final (para mirar una ventana vieja con --archivo).
const hasta = opt('hasta', null);
const max = Math.min(Number(opt('max', 100)), 500);
// --citas id1,id2: en vez de buscar, lista quién citó esos tuits (quote tweets).
const citas = (opt('citas', '') || '').split(',').filter(Boolean);
// --archivo: busca en todo el historial de X (no solo 7 días) y lista todos los tuits por fecha.
const archivo = args.includes('--archivo'); if (archivo) args.splice(args.indexOf('--archivo'), 1);
const busquedas = args.map(a => { const i = a.indexOf('='); return { nombre: a.slice(0, i), q: a.slice(i + 1) }; });

(async () => {
  const { X_API_KEY, X_API_SECRET, X_ACCESS_TOKEN, X_ACCESS_SECRET } = process.env;
  if (!X_API_KEY || !X_ACCESS_TOKEN) throw new Error('faltan las claves de X en el ambiente');
  const client = new TwitterApi({ appKey: X_API_KEY, appSecret: X_API_SECRET, accessToken: X_ACCESS_TOKEN, accessSecret: X_ACCESS_SECRET });
  let leidos = 0;
  for (const id of citas) {
    const pag = await client.v2.quotes(id, { max_results: 100, 'tweet.fields': ['created_at', 'public_metrics'], expansions: ['author_id'], 'user.fields': ['username', 'public_metrics'] });
    console.log(`\n===== citas de ${id}`);
    for await (const t of pag) {
      const u = pag.includes.author(t) || {};
      const m = t.public_metrics || {};
      leidos += 1;
      console.log(`\n♥${m.like_count} 🔁${m.retweet_count} 💬${m.reply_count} | @${u.username} (${(u.public_metrics || {}).followers_count} seg.) ${t.created_at}\n${t.text.replace(/\s+/g, ' ')}\nhttps://x.com/${u.username}/status/${t.id}`);
    }
  }
  for (const b of busquedas) {
    const params = {
      max_results: Math.max(10, Math.min(max, 100)), ...(archivo ? {} : { sort_order: 'relevancy' }),
      'tweet.fields': ['created_at', 'public_metrics', 'author_id', 'attachments'], expansions: ['author_id', 'attachments.media_keys'],
      'user.fields': ['username', 'public_metrics'], 'media.fields': ['type'],
    };
    if (desde) params.start_time = new Date(desde).toISOString();
    if (hasta) params.end_time = new Date(hasta).toISOString();
    // Un 503 de X no corta todo: si todavía no leyó nada reintenta (hasta 3 veces);
    // si ya había leído, muestra lo que tiene y sigue con la próxima búsqueda.
    const lista = [];
    for (let intento = 1; intento <= 3; intento++) {
      try {
        const pag = archivo ? await client.v2.searchAll(b.q + ' -is:retweet', params) : await client.v2.search(b.q + ' -is:retweet', params);
        await leer(pag, lista);
        break;
      } catch (e) {
        console.error(`[buscar-x] ${b.nombre}: error ${e.code || ''} ${e.data ? JSON.stringify(e.data) : e.message} (intento ${intento}, ${lista.length} leídos)`);
        if (lista.length || intento === 3) break;
        await new Promise(r => setTimeout(r, 10000 * intento));
      }
    }
    leidos += lista.length;
    if (archivo) lista.sort((a, b) => a.fecha.localeCompare(b.fecha)); else lista.sort((a, b) => b.puntaje - a.puntaje);
    console.log(`\n===== ${b.nombre} (${lista.length} tuits) — ${b.q}`);
    for (const t of archivo ? lista : lista.slice(0, 10)) {
      console.log(`\n♥${t.likes} 🔁${t.rt} 💬${t.resp} ❝${t.citas} 👁${t.vistas} [${t.media}] | @${t.cuenta} (${t.seguidores} seg.) ${t.fecha}\n${t.texto}\n${t.url}`);
    }
  }
  console.log(`\n[buscar-x] ${leidos} tuits leídos en total`);
})().catch(e => { console.error('[buscar-x] error:', e.data ? JSON.stringify(e.data) : e.message); process.exit(1); });

async function leer(pag, lista) {
    for await (const t of pag) {
      const u = pag.includes.author(t) || {};
      const m = t.public_metrics || {};
      lista.push({ cuenta: u.username, seguidores: (u.public_metrics || {}).followers_count, fecha: t.created_at, texto: t.text.replace(/\s+/g, ' '),
        likes: m.like_count, rt: m.retweet_count, citas: m.quote_count, resp: m.reply_count, vistas: m.impression_count,
        media: [...new Set((pag.includes.medias(t) || []).map(x => x.type))].join('+') || 'texto',
        puntaje: m.like_count + 2 * m.retweet_count + 2 * m.quote_count + m.reply_count, url: `https://x.com/${u.username}/status/${t.id}` });
      if (lista.length >= max) break;
    }
}
