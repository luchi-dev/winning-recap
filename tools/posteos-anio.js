/**
 * posteos-anio.js — baja las imágenes de todos los posteos de Instagram del año
 * (portada de cada posteo; en videos, la miniatura) + índice con fecha, vistas y caption.
 * Solo lee. Salida: posteos-anio/<fecha>_<id>.jpg + posteos-anio/indice.json
 */
const fs = require('fs'); const path = require('path');
const GRAPH = 'https://graph.instagram.com/v21.0';
async function graph(ruta, params = {}) {
  const url = ruta.startsWith('http') ? new URL(ruta) : new URL(GRAPH + ruta);
  Object.entries({ ...params, access_token: process.env.IG_ACCESS_TOKEN }).forEach(([k, v]) => url.searchParams.set(k, v));
  const r = await fetch(url); const d = await r.json().catch(() => ({}));
  if (!r.ok || d.error) throw new Error(JSON.stringify(d.error || d).slice(0, 300));
  return d;
}
(async () => {
  const { IG_USER_ID } = process.env; const anio = Number(process.argv[2]) || 2026;
  const out = path.join(process.cwd(), 'posteos-anio'); fs.mkdirSync(out, { recursive: true });
  const indice = [];
  let pagina = await graph(`/${IG_USER_ID}/media`, { fields: 'id,permalink,timestamp,media_product_type,media_type,media_url,thumbnail_url,caption,like_count,comments_count,children{media_url,thumbnail_url,media_type}', limit: '100' });
  while (pagina) {
    for (const m of pagina.data || []) {
      if (!m.timestamp.startsWith(String(anio))) continue;
      let img = m.media_type === 'VIDEO' ? m.thumbnail_url : m.media_url;
      if (m.media_type === 'CAROUSEL_ALBUM' && m.children && m.children.data[0]) { const c = m.children.data[0]; img = c.media_type === 'VIDEO' ? c.thumbnail_url : c.media_url; }
      let views = null;
      try { const d = await graph(`/${m.id}/insights`, { metric: 'views' }); views = d.data[0].values[0].value; } catch {}
      const archivo = `${m.timestamp.slice(0, 10)}_${m.id}.jpg`;
      if (img) { try { const r = await fetch(img); fs.writeFileSync(path.join(out, archivo), Buffer.from(await r.arrayBuffer())); } catch (e) { console.log('sin imagen', m.id, e.message); } }
      indice.push({ fecha: m.timestamp, archivo, tipo: m.media_product_type, media: m.media_type, views, likes: m.like_count, comentarios: m.comments_count, link: m.permalink, caption: (m.caption || '').slice(0, 200) });
    }
    const ultimo = (pagina.data || []).at(-1);
    if (!pagina.paging || !pagina.paging.next || (ultimo && ultimo.timestamp < String(anio))) break;
    pagina = await graph(pagina.paging.next);
  }
  fs.writeFileSync(path.join(out, 'indice.json'), JSON.stringify(indice, null, 1));
  console.log('posteos', indice.length);
})().catch((e) => { console.error(e); process.exit(1); });
