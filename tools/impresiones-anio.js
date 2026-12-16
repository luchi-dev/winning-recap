/**
 * impresiones-anio.js — vistas de Instagram del año, mes a mes. Solo lee.
 *
 *   node impresiones-anio.js [año, 2026 por defecto]
 *
 * 1) Cuenta: /insights metric=views (total del período), en ventanas de un mes.
 * 2) Posteos: recorre TODAS las publicaciones del año y suma views y reach por mes
 *    de publicación (el reach no se puede sumar entre posteos sin duplicar gente:
 *    es solo una referencia).
 * Imprime líneas "CUENTA " / "POSTEOS " / "TOP " + JSON para leer desde el log.
 */
const GRAPH = 'https://graph.instagram.com/v21.0';

async function graph(ruta, params = {}) {
  const url = ruta.startsWith('http') ? new URL(ruta) : new URL(GRAPH + ruta);
  Object.entries({ ...params, access_token: process.env.IG_ACCESS_TOKEN }).forEach(([k, v]) => url.searchParams.set(k, v));
  const r = await fetch(url);
  const d = await r.json().catch(() => ({}));
  if (!r.ok || d.error) throw new Error(JSON.stringify(d.error || d).slice(0, 300));
  return d;
}

(async () => {
  const { IG_USER_ID, IG_ACCESS_TOKEN } = process.env;
  if (!IG_USER_ID || !IG_ACCESS_TOKEN) throw new Error('faltan IG_USER_ID / IG_ACCESS_TOKEN');
  const anio = Number(process.argv[2]) || 2026;
  const hoy = new Date();

  // 1) Cuenta, mes a mes
  for (let m = 0; m < 12; m++) {
    const desde = new Date(Date.UTC(anio, m, 1, 3));
    let hasta = new Date(Date.UTC(anio, m + 1, 1, 3));
    if (desde > hoy) break;
    if (hasta > hoy) hasta = hoy;
    const fila = { mes: `${anio}-${String(m + 1).padStart(2, '0')}` };
    for (const metric of ['views', 'reach', 'accounts_engaged', 'follows_and_unfollows']) {
      try {
        const d = await graph(`/${IG_USER_ID}/insights`, { metric, period: 'day', metric_type: 'total_value', since: Math.floor(desde / 1000), until: Math.floor(hasta / 1000) });
        const x = d.data && d.data[0];
        fila[metric] = x && x.total_value ? (x.total_value.value ?? x.total_value) : null;
      } catch (e) { fila[metric] = 'ERROR ' + e.message.slice(0, 120); }
    }
    console.log('CUENTA ' + JSON.stringify(fila));
  }

  // 2) Posteos del año
  const porMes = {}, todos = [];
  let pagina = await graph(`/${IG_USER_ID}/media`, { fields: 'id,permalink,timestamp,media_product_type,media_type,caption', limit: '100' });
  let seguir = true, vistos = 0;
  while (pagina && seguir) {
    for (const m of pagina.data || []) {
      const t = new Date(m.timestamp);
      if (t.getUTCFullYear() < anio) { seguir = false; break; }
      if (t.getUTCFullYear() > anio) continue;
      vistos++;
      let views = null, reach = null;
      try {
        const d = await graph(`/${m.id}/insights`, { metric: 'views,reach' });
        for (const x of d.data || []) { const v = x.values && x.values[0] ? x.values[0].value : (x.total_value || {}).value; if (x.name === 'views') views = v; if (x.name === 'reach') reach = v; }
      } catch (e) { /* posteos viejos o tipos sin insights */ }
      const mes = new Date(t.getTime() - 3 * 3600e3).toISOString().slice(0, 7);
      const p = porMes[mes] || (porMes[mes] = { mes, posteos: 0, reels: 0, views: 0, reach: 0, sin_datos: 0 });
      p.posteos++; if (m.media_product_type === 'REELS') p.reels++;
      if (views == null) p.sin_datos++; else p.views += views;
      if (reach != null) p.reach += reach;
      todos.push({ mes, views, reach, tipo: m.media_product_type, link: m.permalink, caption: (m.caption || '').split('\n')[0].slice(0, 70) });
    }
    if (!seguir || !(pagina.paging && pagina.paging.next)) break;
    pagina = await graph(pagina.paging.next);
  }
  for (const p of Object.values(porMes).sort((a, b) => a.mes.localeCompare(b.mes))) console.log('POSTEOS ' + JSON.stringify(p));
  todos.sort((a, b) => (b.views || 0) - (a.views || 0)).slice(0, 15).forEach(x => console.log('TOP ' + JSON.stringify(x)));
  console.log(`[impresiones-anio] ${vistos} publicaciones de ${anio}`);
})().catch(e => { console.error('[impresiones-anio] ' + (e.message || e)); process.exit(1); });
