// N.K. Works 痛車会場の受付係（Cloudflare Workers）
// 文書「お金がかからないランキングの付け方」と同じ形。見るだけの人は置き場（GitHub Pages）のファイルを読むので、ここには来ない。入口は nkworks-games.com/api/itasha/*
//   POST submit … 車を出す（形・出禁・1日の台数・使えない言葉を確かめて、記録ノートへ）
//   POST like   … いいね（何台分かをまとめて）
//   POST report … 通報（ちがう2つの端末・2つの接続元から来たら、自動でかくす）
//   POST remove … 本人が取り下げる（出した時にもらった鍵で）
//   GET  car    … まだ置き場に出ていない車を1台だけ読む（出した直後のリンク用）
//   GET  export・POST done … 自動処理（GitHub Actions）が受け取る・出し終わった印をつける（GitHub の身分証で確かめる）
//   GET/POST admin … 自分用の管理ページ（合言葉つき。ADMIN_KEY を入れた時だけ使える）
//   scheduled   … 1分ごとの見回り。書き出しがまだの変更があれば、GitHub の自動処理を呼ぶ
import { CARD, okCar, wordsOf } from './cardata.js';

// ===== [SEC:CONFIG] =====
const DAY_CARS = 3, IP_CARS = 12, ALL_CARS = 2000;                  // 1日に出せる台数：1つの端末・1つの接続元・全体
const LIKE_IP = 8, LIKE_DAY = 300, LIKE_ALL = 5000, LIKE_ONCE = 40; // 1日のいいね：1台の車への1つの接続元から・1つの接続元から・全体。1回にまとめられる数
// ALL_CARS と LIKE_ALL は、会場だけで1日の書きこみの枠（無料は10万行。ランキングと合わせて）を使い切らないための上限。会場は、多くても半分まで
const HIDE_AT = 2, SHOW = 240, TOP = 10, FRESH = 8;                 // かくす通報の数・一覧にのせる台数・週間の順位・1回に渡す新しい車
const TZ = 9 * 3600e3, LIKE_EVERY = 5 * 60e3;                       // 日本時間・いいねだけの時に書き出す間かく
const OPEN = 's IN (0, 4)';
const ART_DAYS = 30, ROOM = [420e6, 470e6];                          // 描いた絵の線の記録を取っておく日数（画像は置き場に残る）・記録ノートの大きさの上限（無料は500MBまで。絵のある車は少し早めに止める）
const FRESH_BYTES = 900000;                                         // 1回に渡す新しい車の、大きさの合計のめやす

// ===== [SEC:UTIL] =====
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const no = (why, status = 400) => json({ ok: false, why }, status);
const dayOf = (ms) => { const d = new Date(ms + TZ); return d.getUTCFullYear() * 10000 + (d.getUTCMonth() + 1) * 100 + d.getUTCDate(); };
export const weekOf = (ms) => Math.floor((Math.floor((ms + TZ) / 864e5) + 3) / 7); // 月曜0時で1ふえる番号
const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const sha = async (s) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
const rnd = (n) => hex(crypto.getRandomValues(new Uint8Array(n)));
const newId = () => [...crypto.getRandomValues(new Uint8Array(9))].map((x) => 'abcdefghjkmnpqrstuvwxyz23456789'[x % 31]).join('');
const isDev = (d) => typeof d === 'string' && /^[a-f0-9]{24}$/.test(d), isId = (i) => typeof i === 'string' && /^[a-z0-9]{9}$/.test(i);
const q = (env, sql, ...a) => env.DB.prepare(sql).bind(...a);
const getMeta = async (env, k, def) => { const r = await q(env, 'SELECT v FROM meta WHERE k = ?', k).first(); return r ? r.v : def; };
const setMeta = (env, k, v) => q(env, 'INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v', k, String(v)).run();
let salt = null;
async function ipOf(req, env, now) { // 接続元を、元にもどせない形にする（毎日変わる。塩は受付係が自分で作って、記録ノートにしまう）
  if (!salt) { await q(env, 'INSERT OR IGNORE INTO meta (k, v) VALUES (?, ?)', 'salt', rnd(24)).run(); salt = await getMeta(env, 'salt', ''); }
  let ip = req.headers.get('cf-connecting-ip') || '0'; if (ip.includes(':')) { const [a, b] = ip.split('::'), h = a.split(':'); ip = (b === undefined ? h : [...h, ...Array(Math.max(0, 8 - h.length - b.split(':').length)).fill('0'), ...b.split(':')]).slice(0, 4).join(':'); }
  return (await sha(salt + dayOf(now) + ip)).slice(0, 16);
}
const used = async (env, day, ks, info = {}) => { const A = await q(env, 'SELECT k, n FROM quota WHERE day = ?1 AND k IN (SELECT value FROM json_each(?2))', day, JSON.stringify(ks)).all(), R = A.results; info.size = A.meta?.size_after || 0; return ks.map((k) => (R.find((r) => r.k === k) || { n: 0 }).n); }; // 今日の数を読むだけ（断る時は、記録ノートに何も書かない）
const spend = (env, day, k, n = 1) => q(env, 'INSERT INTO quota (day, k, n) VALUES (?, ?, ?) ON CONFLICT(day, k) DO UPDATE SET n = n + excluded.n', day, k, n);
async function touch(env, ctx, now, big) { // 中身が変わった印（rev）と、「いつまでに書き出すか」（due）を書く。big＝車がふえた・かくれた時は、すぐ。いいねだけの時は5分に1回
  await env.DB.batch([q(env, "INSERT INTO meta (k, v) VALUES ('rev', '1') ON CONFLICT(k) DO UPDATE SET v = CAST(v AS INTEGER) + 1"), q(env, "INSERT INTO meta (k, v) VALUES ('due', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v WHERE CAST(meta.v AS INTEGER) = 0 OR CAST(meta.v AS INTEGER) > CAST(excluded.v AS INTEGER)", String(big ? now : now + LIKE_EVERY))]);
  if (big) await send(env, ctx, now);
}
async function send(env, ctx, now) { // GitHub の自動処理を呼ぶ。呼び出しの鍵（GH_TOKEN）がない間は、GitHub の側の10分ごとの予備だけで動く
  if (!env.GH_TOKEN) return; const R = (await q(env, "SELECT k, v FROM meta WHERE k IN ('due', 'sent')").all()).results, m = Object.fromEntries(R.map((r) => [r.k, Number(r.v)])); if (!m.due || m.due > now || now - (m.sent || 0) < 20e3) return; // 20秒以内に呼んだばかりなら、次の見回りにまかせる
  await env.DB.batch([q(env, "INSERT INTO meta (k, v) VALUES ('sent', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v", String(now)), q(env, "UPDATE meta SET v = '0' WHERE k = 'due'")]); const back = () => setMeta(env, 'due', now + 60e3).catch(() => {}); // うまく呼べなかったら、1分後にもう一度
  ctx.waitUntil(fetch(`https://api.github.com/repos/${env.GH_REPO}/dispatches`, { method: 'POST', headers: { authorization: 'Bearer ' + env.GH_TOKEN, accept: 'application/vnd.github+json', 'user-agent': 'nkw-itasha', 'content-type': 'application/json' }, body: JSON.stringify({ event_type: 'hall-export' }) }).then((r) => { if (r.status !== 204) { console.log('dispatch', r.status); return back(); } }, back));
}

// ===== [SEC:NG] ===== 使えない言葉（名前・ナンバー・貼った文字）。一覧はここ（公開の置き場）には書かず、表 meta の 'ng' に入れる
// 書き方：ばつ＝どこかに入っていたら断る／^ばつ＝始まりだけ／ばつ$＝終わりだけ／=ばつ＝ぴったり同じ時だけ／+ばつじるし＝この中に入っている分は見のがす
const NG_FORM = /^([=+^]?)([^\s$=+^]{1,24})(\$?)$/u;
export const fold = (s) => String(s).normalize('NFKC').toLowerCase().replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 96)).replace(/[ぁぃぅぇぉっゃゅょゎ]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 1)).replace(/[^\p{L}\p{N}]/gu, '').replace(/[ー〜ｰ]/g, '').replace(/(.)\1+/gu, '$1'); // くらべる形：全角半角・大小・カタカナ・小さい字をそろえ、記号とのばす棒と同じ字の続きを消す
let ngSrc = null, ngRules = null;
export function ngOf(src) { if (src === ngSrc) return ngRules; let L; try { L = JSON.parse(src); } catch { return null; } if (!Array.isArray(L)) return null; ngSrc = src; return (ngRules = L.map((w) => NG_FORM.exec(w)).filter(Boolean).map((m) => ({ t: m[1] + m[3], b: fold(m[2]) })).filter((r) => r.b)); }
export function ngHit(rules, s) {
  const f = fold(s), at = (b) => { const o = []; for (let i = f.indexOf(b); i >= 0; i = f.indexOf(b, i + 1)) o.push(i); return o; }, pass = rules.filter((r) => r.t === '+').flatMap((r) => at(r.b).map((i) => [i, i + r.b.length])), bad = (i, n) => i >= 0 && !pass.some(([x, y]) => x <= i && i + n <= y);
  return rules.some(({ t, b }) => (t === '=' ? f === b : t === '^' ? f.startsWith(b) && bad(0, b.length) : t === '$' ? f.endsWith(b) && bad(f.length - b.length, b.length) : t === '' && at(b).some((i) => bad(i, b.length))));
}
const LINKY = /https?:|www\.|\.(com|net|jp|org|io|gg|me|tv|xyz)(\W|$)/i, PHONE = /(?:\d[-‐ー－\s()（）.]*){10,}/, SNS = /@\s*[a-z0-9_.]{3,}/i; // リンク・電話番号・SNSの名前も断る（知らない人の連絡先を書かれるのを防ぐ）
async function badWords(env, c) { const src = await getMeta(env, 'ng', ''), rules = ngOf(src); if (!rules) return 'full'; const W = wordsOf(c); return W.some((w) => { const s = w.normalize('NFKC'); return LINKY.test(s) || PHONE.test(s) || SNS.test(s) || ngHit(rules, w); }) || ngHit(rules, W.filter((w) => [...w].length < 3).join('')) ? 'ng' : ''; } // 一覧が読めない時は受けつけない。1〜2文字ずつ分けて貼った言葉は、つなげて確かめる

// ===== [SEC:POST] =====
const shaped = (req) => req.method === 'POST' && req.headers.get('x-nk-itasha') === '1' && (req.headers.get('content-type') || '').includes('application/json');
async function bodyOf(req, max) { if (Number(req.headers.get('content-length')) > max * 3) return null; const s = await req.text(); if (s.length > max) return null; try { const b = JSON.parse(s); return b && typeof b === 'object' ? b : null; } catch { return null; } }
const banned = (env, d) => q(env, 'SELECT 1 FROM bans WHERE d = ?', d).first();
async function submit(req, env, ctx, now) { // 確かめる順番：形 → 車のデータ → 出禁 → 使えない言葉 → 台数 → 保存
  const b = await bodyOf(req, CARD.BYTES + CARD.DBYTES + 2000); if (!b || !isDev(b.dev)) return no('shape'); if (b.c && typeof b.c === 'object') delete b.c.e; const bad = okCar(b.c); if (bad) return no(bad === 'big' ? 'big' : 'data'); const c = { v: 1, n: b.c.n.trim(), k: { c: b.c.k.c, f: b.c.k.f, w: b.c.k.w, r: b.c.k.r, b: b.c.k.b, l: b.c.k.l, g: b.c.k.g, t: b.c.k.t, p: [b.c.k.p[0], b.c.k.p[1]] }, x: b.c.x, o: b.c.o }; // 知らない項目は捨てる
  if (await banned(env, b.dev)) return no('ban', 403); const w = await badWords(env, c); if (w) return no(w, w === 'ng' ? 422 : 503);
  const day = dayOf(now), ip = await ipOf(req, env, now), K = ['d:' + b.dev, 'i:' + ip, 'all'], room = {}, [a, i, all] = await used(env, day, K, room), art = b.c.d ? JSON.stringify(b.c.d) : ''; if (a >= DAY_CARS || i >= IP_CARS) return no('many', 429); if (all >= ALL_CARS || room.size > ROOM[art ? 0 : 1]) return no('full', 503); const text = JSON.stringify(c); if (text.length > CARD.BYTES) return no('big');
  const id = newId(), key = rnd(16); await env.DB.batch([q(env, 'INSERT INTO cars (id, n, k, c, d, key, t) VALUES (?, ?, ?, ?, ?, ?, ?)', id, c.n, JSON.stringify(c.k), text, b.dev, await sha(id + key), now), ...(art ? [q(env, 'INSERT INTO arts (id, t, d) VALUES (?, ?, ?)', id, now, art)] : []), ...K.map((k) => spend(env, day, k))]); await touch(env, ctx, now, true); return json({ ok: true, id, key, t: now });
}
async function like(req, env, ctx, now) {
  const b = await bodyOf(req, 2000); if (!b || !isDev(b.dev) || !Array.isArray(b.ids) || !b.ids.length || b.ids.length > LIKE_ONCE || !b.ids.every(isId)) return no('shape'); if (await banned(env, b.dev)) return no('ban', 403); const ip = await ipOf(req, env, now), ids = JSON.stringify([...new Set(b.ids)]), day = dayOf(now), [i, all] = await used(env, day, ['l:' + ip, 'likes']); if (i >= LIKE_DAY) return no('many', 429); if (all >= LIKE_ALL) return no('full', 503);
  const add = (await q(env, `INSERT OR IGNORE INTO likes (car, dev, ip, t) SELECT c.id, ?1, ?2, ?3 FROM json_each(?4) j JOIN cars c ON c.id = j.value WHERE c.${OPEN} AND c.d <> ?1 AND (SELECT COUNT(*) FROM likes l WHERE l.car = c.id AND l.ip = ?2) < ${LIKE_IP} RETURNING car`, b.dev, ip, now, ids).all()).results.map((r) => r.car); if (!add.length) return json({ ok: true, n: 0 }); // 自分の車・もう押した車・かくれた車は数えない
  const A = JSON.stringify(add); await env.DB.batch([q(env, 'UPDATE cars SET l = l + 1 WHERE id IN (SELECT value FROM json_each(?))', A), q(env, 'INSERT INTO weeks (wk, car, n) SELECT ?1, value, 1 FROM json_each(?2) WHERE true ON CONFLICT(wk, car) DO UPDATE SET n = n + 1', weekOf(now), A), spend(env, day, 'l:' + ip, add.length), spend(env, day, 'likes', add.length)]); await touch(env, ctx, now, false); return json({ ok: true, n: add.length });
}
async function report(req, env, ctx, now) {
  const b = await bodyOf(req, 500); if (!b || !isDev(b.dev) || !isId(b.id)) return no('shape'); if (await banned(env, b.dev)) return no('ban', 403); const ip = await ipOf(req, env, now), day = dayOf(now); if ((await used(env, day, ['r:' + ip]))[0] >= 30) return no('many', 429);
  const r = await q(env, `INSERT OR IGNORE INTO reports (car, dev, ip, t) SELECT id, ?1, ?2, ?3 FROM cars WHERE id = ?4 AND ${OPEN} AND d <> ?1`, b.dev, ip, now, b.id).run(); if (!r.meta.changes) return json({ ok: true }); await spend(env, day, 'r:' + ip).run();
  const n = await q(env, 'SELECT COUNT(DISTINCT dev) a, COUNT(DISTINCT ip) b FROM reports WHERE car = ?', b.id).first(); if (Math.min(n.a, n.b) >= HIDE_AT && (await q(env, 'UPDATE cars SET s = 1 WHERE id = ? AND s = 0', b.id).run()).meta.changes) await touch(env, ctx, now, true); return json({ ok: true });
}
async function remove(req, env, ctx, now) { const b = await bodyOf(req, 500); if (!b || !isId(b.id) || typeof b.key !== 'string' || !/^[a-f0-9]{32}$/.test(b.key)) return no('shape'); const r = await q(env, "UPDATE cars SET s = 2, c = '' WHERE id = ? AND key = ? AND s <> 3", b.id, await sha(b.id + b.key)).run(); if (!r.meta.changes) return no('key', 403); await q(env, 'DELETE FROM arts WHERE id = ?', b.id).run(); await touch(env, ctx, now, true); return json({ ok: true }); }
const whole = (r) => (r.d ? `${r.c.slice(0, -1)},"d":${r.d}}` : r.c); // 貼り方のデータ＋描いた絵の線の記録
async function oneCar(url, env) { const id = url.searchParams.get('id'); if (!isId(id)) return no('shape'); const r = await q(env, `SELECT c.c, c.l, a.d FROM cars c LEFT JOIN arts a ON a.id = c.id WHERE c.id = ? AND c.${OPEN}`, id).first(); return r ? new Response(`{"ok":true,"l":${r.l},"c":${whole(r)}}`, { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } }) : no('gone', 404); }

// ===== [SEC:EXPORT] ===== 自動処理に渡す・出し終わった印をつける
async function exportAll(env, now, skip) { // skip＝もう受け取った新しい車の数（2回目からは、続きの車だけを返す）
  const wk = weekOf(now), row = (r) => [r.id, r.n, JSON.parse(r.k), r.l, r.w, Math.floor(r.t / 1000)], F = 'c.id, c.n, c.k, c.l, c.t, COALESCE(w.n, 0) w';
  const list = skip ? [] : (await q(env, `SELECT ${F} FROM cars c LEFT JOIN weeks w ON w.wk = ?1 AND w.car = c.id WHERE c.${OPEN} ORDER BY c.t DESC LIMIT ${SHOW}`, wk).all()).results.map(row), top = skip ? [] : (await q(env, `SELECT ${F} FROM weeks w JOIN cars c ON c.id = w.car WHERE w.wk = ?1 AND c.${OPEN} ORDER BY w.n DESC, c.l DESC, c.t LIMIT ${TOP}`, wk).all()).results.map(row);
  const all = (await q(env, `SELECT id, c, l, d FROM (SELECT c.id, c.c, c.l, a.d, SUM(LENGTH(c.c) + COALESCE(LENGTH(a.d), 0)) OVER (ORDER BY c.t, c.id ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) z, c.t FROM (SELECT * FROM cars WHERE x = 0 AND ${OPEN} ORDER BY t, id LIMIT ${FRESH + 1} OFFSET ?1) c LEFT JOIN arts a ON a.id = c.id) WHERE COALESCE(z, 0) < ${FRESH_BYTES} ORDER BY t, id`, skip).all()).results, fresh = all.slice(0, FRESH), left = (await q(env, `SELECT COUNT(*) n FROM cars WHERE x = 0 AND ${OPEN}`).first()).n, gone = (await q(env, `SELECT id FROM cars WHERE s <> 0 AND s <> 4 AND x = 1 LIMIT 300`).all()).results.map((r) => r.id);
  return new Response(`{"now":${now},"wk":${wk},"rev":${Number(await getMeta(env, 'rev', '0'))},"list":${JSON.stringify(list)},"top":${JSON.stringify(top)},"gone":${JSON.stringify(gone)},"more":${left > skip + fresh.length},"fresh":[${fresh.map((r) => `{"id":"${r.id}","l":${r.l},"c":${whole(r)}}`).join(',')}]}`, { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
}
async function done(req, env, now) { const b = await bodyOf(req, 20000); if (!b || !Array.isArray(b.ids) || !Array.isArray(b.gone) || ![...b.ids, ...b.gone].every(isId)) return no('shape'); await env.DB.batch([q(env, 'UPDATE cars SET x = 1 WHERE id IN (SELECT value FROM json_each(?))', JSON.stringify(b.ids)), q(env, 'UPDATE cars SET x = 2 WHERE x = 1 AND s NOT IN (0, 4) AND id IN (SELECT value FROM json_each(?))', JSON.stringify(b.gone)), q(env, 'DELETE FROM quota WHERE day < ?', dayOf(now - 2 * 864e5)), q(env, 'DELETE FROM arts WHERE id IN (SELECT id FROM arts WHERE t < ? ORDER BY t LIMIT 40)', now - ART_DAYS * 864e5)]); return json({ ok: true }); }
// 自動処理の本人確認：GitHub が出す身分証（OIDC の JWT）を確かめる。合言葉を持たなくてよい（ランキングの受付係と同じやり方）
const ISS = 'https://token.actions.githubusercontent.com', AUD = 'nkw-itasha'; let jwks = null, jwksAt = 0;
const b64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
async function githubJob(req, env, now) {
  const a = req.headers.get('authorization') || '', p = a.slice(7).split('.'); if (!a.startsWith('Bearer ') || p.length !== 3) return !!env.TEST_KEY && a === 'Bearer ' + env.TEST_KEY; // TEST_KEY は手元の試験の時だけ
  try {
    const head = JSON.parse(new TextDecoder().decode(b64u(p[0]))), t = JSON.parse(new TextDecoder().decode(b64u(p[1]))); if (head.alg !== 'RS256' || t.iss !== ISS || t.aud !== AUD || t.repository !== env.GH_REPO || !(t.exp * 1000 > now) || (t.nbf && t.nbf * 1000 > now + 60e3)) return false;
    if (!jwks || now - jwksAt > 36e5 || !jwks.find((k) => k.kid === head.kid)) { jwks = (await (await fetch(ISS + '/.well-known/jwks')).json()).keys; jwksAt = now; } const jwk = jwks.find((k) => k.kid === head.kid); if (!jwk) return false;
    const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']); return await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64u(p[2]), new TextEncoder().encode(p[0] + '.' + p[1]));
  } catch { return false; }
}

// ===== [SEC:ADMIN] ===== 自分用の管理ページ（合言葉は本人が入れる。ページには何も書いていない）
const ADMIN_HTML = `<!doctype html><html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>痛車会場の管理</title>
<style>body{font:16px system-ui,sans-serif;margin:16px;max-width:760px;color:#17181d}h1{font-size:20px}input,button,textarea{font:inherit;padding:9px 12px;border-radius:9px;border:1px solid #bbb}button{background:#fff}button.p{background:#ff2e7e;color:#fff;border:0;font-weight:700}.c{border:1px solid #ddd;border-radius:12px;padding:12px;margin:10px 0}.c b{font-size:18px}.c p{margin:6px 0;font-size:14px;color:#555}.c div{display:flex;gap:8px;flex-wrap:wrap}textarea{width:100%;box-sizing:border-box}#m{font-weight:700}</style>
<h1>痛車会場の管理</h1><p><input id="k" type="password" placeholder="管理の合言葉" autocomplete="off"></p><p><button class="p" data-v="hid">かくれた車を見る</button> <button data-v="new">新しい車を見る</button> <button data-v="ng">使えない言葉</button></p><p id="m"></p><div id="o"></div>
<script>const $=i=>document.getElementById(i),E=s=>String(s).replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';');let V='hid';
async function call(b){const r=await fetch('/api/itasha/admin',{method:'POST',headers:{'content-type':'application/json','x-nk-itasha':'1',authorization:'Bearer '+$('k').value},body:JSON.stringify(b)});if(r.status===429){$('m').textContent='続けて押したので、10秒待っています';await new Promise(s=>setTimeout(s,10500));return call(b)}return r.json()}
const S=['ふつう','通報でかくれた','本人が取り下げた','管理者が消した','見て大丈夫にした'];
async function show(){const r=await call({op:V});if(!r.ok){$('m').textContent='合言葉がちがうか、受付係がお休み中です';return}
if(V==='ng'){$('m').textContent='使えない言葉 '+r.list.length+'個（1行に1つ。そのまま＝どこかに入っていたら断る、^＝始まりだけ、最後に$＝終わりだけ、=＝ぴったり同じ時だけ、+＝見のがす）';$('o').innerHTML='<textarea id="t" rows="16"></textarea><p><button class="p" id="s">保存する</button></p>';$('t').value=r.list.join('\\n');$('s').onclick=async()=>{const q=await call({op:'ngset',list:$('t').value.split('\\n')});$('m').textContent=q.ok?'保存しました（'+q.count+'個）':'保存できませんでした'};return}
$('m').textContent=(V==='hid'?'通報でかくれた車 ':'新しい車 ')+r.cars.length+'台';$('o').innerHTML=r.cars.map(c=>'<div class="c"><b>'+E(c.n)+'</b><p>'+S[c.s]+'・いいね'+c.l+'・通報'+c.r+'・'+new Date(c.t).toLocaleString('ja-JP')+'<br>貼った文字：'+(c.w.map(E).join('、')||'なし')+'</p><div><button data-c="'+c.id+'">車を見る</button><button data-o="ok" data-i="'+c.id+'">大丈夫（会場に出す）</button><button data-o="del" data-i="'+c.id+'">消す</button><button data-o="ban" data-i="'+c.id+'">消して、この端末を止める</button></div></div>').join('');
document.querySelectorAll('[data-c]').forEach(b=>b.onclick=async()=>{const w=open('about:blank'),r=await call({op:'car',id:b.dataset.c});if(!r.ok){w.close();return}localStorage.setItem('nkw_itasha_view',JSON.stringify(r.c));w.location='/itasha-maker/?view=1'});
document.querySelectorAll('[data-o]').forEach(b=>b.onclick=async()=>{const w={ok:'会場に出します。もう通報ではかくれません。',del:'この車を消します。',ban:'この車を消して、この端末から出せなくします。'}[b.dataset.o];if(!confirm(w))return;await call({op:b.dataset.o,id:b.dataset.i});show()})}
document.querySelectorAll('[data-v]').forEach(b=>b.onclick=()=>{V=b.dataset.v;show()});</script>`;
async function admin(req, env, ctx, now) {
  if (req.method === 'GET') return new Response(ADMIN_HTML, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });
  if (!env.ADMIN_KEY || (await sha(req.headers.get('authorization') || '')) !== (await sha('Bearer ' + env.ADMIN_KEY))) return no('key', 401); const b = await bodyOf(req, 200000); if (!b) return no('shape');
  if (b.op === 'hid' || b.op === 'new') { const R = (await q(env, `SELECT c.id, c.n, c.c, c.l, c.t, c.s, (SELECT COUNT(*) FROM reports r WHERE r.car = c.id) r FROM cars c WHERE ${b.op === 'hid' ? 'c.s = 1' : 'c.s IN (0, 1, 4)'} ORDER BY c.t DESC LIMIT 60`).all()).results; return json({ ok: true, cars: R.map((r) => ({ id: r.id, n: r.n, l: r.l, t: r.t, s: r.s, r: r.r, w: r.c ? wordsOf(JSON.parse(r.c)).slice(1).filter(Boolean) : [] })) }); }
  if (b.op === 'ng') { let L = []; try { L = JSON.parse(await getMeta(env, 'ng', '[]')); } catch { L = []; } return json({ ok: true, list: L }); }
  if (b.op === 'ngset' && Array.isArray(b.list)) { const L = [...new Set(b.list.map((w) => String(w).trim()).filter((w) => NG_FORM.test(w)))]; await setMeta(env, 'ng', JSON.stringify(L)); return json({ ok: true, count: L.length }); }
  if (!isId(b.id)) return no('shape'); if (b.op === 'car') { const r = await q(env, 'SELECT c.c, c.l, a.d FROM cars c LEFT JOIN arts a ON a.id = c.id WHERE c.id = ?', b.id).first(); return r && r.c ? new Response(`{"ok":true,"l":${r.l},"c":${whole(r)}}`, { headers: { 'content-type': 'application/json' } }) : no('gone', 404); }
  if (b.op === 'ok') await q(env, 'UPDATE cars SET s = 4, x = CASE x WHEN 2 THEN 0 ELSE x END WHERE id = ? AND s IN (0, 1)', b.id).run(); else if (b.op === 'del' || b.op === 'ban') { if (b.op === 'ban') { const r = await q(env, 'SELECT d FROM cars WHERE id = ?', b.id).first(); if (r) { await q(env, 'INSERT OR IGNORE INTO bans (d, at) VALUES (?, ?)', r.d, now).run(); await q(env, 'DELETE FROM arts WHERE id IN (SELECT id FROM cars WHERE d = ?)', r.d).run(); await q(env, "UPDATE cars SET s = 3, c = '' WHERE d = ?", r.d).run(); } } await q(env, "UPDATE cars SET s = 3, c = '' WHERE id = ?", b.id).run(); await q(env, 'DELETE FROM arts WHERE id = ?', b.id).run(); } else return no('shape');
  await touch(env, ctx, now, true); return json({ ok: true });
}

// ===== [SEC:ENTRY] =====
export default {
  async fetch(req, env, ctx) {
    const now = Date.now(), u = new URL(req.url), p = u.pathname.replace(/^\/api\/itasha\//, ''); try {
      if (p === 'admin') return await admin(req, env, ctx, now); if (p === 'car') return req.method === 'GET' ? await oneCar(u, env) : no('shape', 405); if (p === 'export') return (await githubJob(req, env, now)) ? await exportAll(env, now, Math.min(2000, Math.max(0, parseInt(u.searchParams.get('skip'), 10) || 0))) : no('key', 401); if (p === 'done') return req.method === 'POST' && (await githubJob(req, env, now)) ? await done(req, env, now) : no('key', 401);
      const f = { submit, like, report, remove }[p]; if (!f) return no('path', 404); return shaped(req) ? await f(req, env, ctx, now) : no('shape');
    } catch (e) { console.log('ERR', e && e.stack); return no('error', 500); }
  },
  async scheduled(ev, env, ctx) { await send(env, ctx, Date.now()); },
};
