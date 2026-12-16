/**
 * redes-numeros.js — seguidores y totales de las redes de Winning. Solo lee.
 *   node redes-numeros.js
 * Imprime una línea "RED " + JSON por red. TikTok no: refrescar su token puede
 * obligar a reconectar la cuenta.
 */
const youtube = require('./youtube');

async function json(url, opts) { const r = await fetch(url, opts); const d = await r.json().catch(() => ({})); if (!r.ok || d.error) throw new Error(JSON.stringify(d.error || d.errors || d).slice(0, 200)); return d; }
const salida = (red, f) => f().then(d => console.log('RED ' + JSON.stringify({ red, ...d })), e => console.log('RED ' + JSON.stringify({ red, error: e.message })));

(async () => {
  await salida('instagram', async () => {
    const d = await json(`https://graph.instagram.com/v21.0/${process.env.IG_USER_ID}?fields=username,followers_count,media_count&access_token=${process.env.IG_ACCESS_TOKEN}`);
    return { usuario: d.username, seguidores: d.followers_count, publicaciones: d.media_count };
  });
  await salida('youtube', async () => {
    const t = await youtube.tokenNuevo();
    const d = await json('https://www.googleapis.com/youtube/v3/channels?part=snippet,statistics&mine=true', { headers: { Authorization: 'Bearer ' + t } });
    const c = d.items[0];
    return { canal: c.snippet.customUrl, suscriptores: Number(c.statistics.subscriberCount), vistas: Number(c.statistics.viewCount), videos: Number(c.statistics.videoCount) };
  });
  await salida('x', async () => {
    const { X_API_KEY, X_API_SECRET } = process.env;
    const basic = Buffer.from(`${encodeURIComponent(X_API_KEY)}:${encodeURIComponent(X_API_SECRET)}`).toString('base64');
    const tok = await json('https://api.x.com/oauth2/token', { method: 'POST', headers: { Authorization: `Basic ${basic}`, 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' }, body: 'grant_type=client_credentials' });
    const d = await json('https://api.x.com/2/users/by/username/winning_arg?user.fields=public_metrics,created_at', { headers: { Authorization: 'Bearer ' + tok.access_token } });
    return { usuario: d.data.username, ...d.data.public_metrics, desde: d.data.created_at };
  });
})();
