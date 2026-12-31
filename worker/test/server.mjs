// 手元の通し試験用：本番と同じ形（ゲームのページ・受付係・置き場）を1つのサーバーで出す
// node worker/test/server.mjs（PORT＝番号、HALL_OUT＝書き出し先、GAME_HTML＝ゲームのページのファイル）
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import { makeEnv } from './env.mjs'; import W from '../src/index.js';
const PORT = process.env.PORT || 8791, SITE = process.env.HALL_OUT || '/tmp/hall/site', GAME = process.env.GAME_HTML || '../itasha-maker/index.html', { env, db } = makeEnv(), TY = { html: 'text/html; charset=utf-8', json: 'application/json', jpg: 'image/jpeg', webp: 'image/webp' };
let skew = 0; const now0 = Date.now.bind(Date); Date.now = () => now0() + skew; const log = [];
http.createServer(async (q, s) => {
  const u = new URL(q.url, 'http://127.0.0.1:' + PORT), send = (st, ty, b, h = {}) => { s.writeHead(st, { 'content-type': ty, date: new Date(Date.now()).toUTCString(), ...h }); s.end(b); };
  try {
    if (u.pathname === '/__test') { const chunks = []; for await (const c of q) chunks.push(c); const b = JSON.parse(Buffer.concat(chunks).toString() || '{}'); if (b.skew !== undefined) skew = b.skew; if (b.sql) return send(200, TY.json, JSON.stringify(/^\s*select/i.test(b.sql) ? db.prepare(b.sql).all(...(b.a || [])) : db.prepare(b.sql).run(...(b.a || [])).changes)); if (b.env) Object.assign(env, b.env); if (b.log) return send(200, TY.json, JSON.stringify(log.splice(0))); return send(200, TY.json, '{}'); }
    if (u.pathname.startsWith('/api/itasha/')) {
      const chunks = []; for await (const c of q) chunks.push(c); const h = { ...q.headers }; h['cf-connecting-ip'] = h['x-test-ip'] || '127.0.0.1'; log.push(q.method + ' ' + u.pathname.slice(12) + u.search);
      if (!/\/(export|done|admin)$/.test(u.pathname) && !/cf_clearance=ok/.test(h.cookie || '')) { log.push('→ 人の確認へ'); return send(403, TY.html, '<html>Just a moment...</html>'); } // 本番のCloudflareの「人の確認」と同じ返し方
      const r = await W.fetch(new Request('https://nkworks-games.com' + q.url, { method: q.method, headers: h, body: ['GET', 'HEAD'].includes(q.method) ? undefined : Buffer.concat(chunks) }), env, { waitUntil() {} }), b = Buffer.from(await r.arrayBuffer()); return send(r.status, r.headers.get('content-type'), b);
    }
    if (u.pathname === '/itasha-maker/') return send(200, TY.html, fs.readFileSync(GAME));
    if (u.pathname.startsWith('/itasha-hall/')) { log.push('置き場 ' + u.pathname.slice(13)); const f = path.join(SITE, path.normalize(u.pathname.slice(13)) || 'index.html'); if (fs.existsSync(f) && fs.statSync(f).isFile()) return send(200, TY[f.split('.').pop()] || 'application/octet-stream', fs.readFileSync(f)); const n = path.join(SITE, '404.html'); return send(404, TY.html, fs.existsSync(n) ? fs.readFileSync(n) : 'not found'); }
    send(404, TY.html, 'not found');
  } catch (e) { console.error(e); send(500, TY.html, String(e.stack)); }
}).listen(PORT, '127.0.0.1', () => console.log('ready ' + PORT));
