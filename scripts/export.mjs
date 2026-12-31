// 痛車会場の書き出し：受付係から新しい車を受け取り → リンク用の写真を撮り → data ブランチにしまい → 公開用のファイルを作る
// 車のデータは data ブランチに「履歴なしの1回分」だけで置く（取り下げた車が、履歴に残らないようにするため）
import fs from 'node:fs'; import path from 'node:path'; import { execFileSync } from 'node:child_process';
const E = process.env, SITE = E.HALL_SITE || 'https://nkworks-games.com', OUT = E.HALL_OUT || 'site', DATA = E.HALL_DATA || 'data', GAME = SITE + '/itasha-maker/', PUB = 'https://nkworks-games.com';
const AHEAD = 20;                                                   // 分ごとの写しを、何分先まで作るか
const SHOTS = 12, SHOT_MS = 60e3;                                   // 1回に撮る写真の数と、かけてよい時間
const KEEP_PIC = 2500, KEEP_CAR = 8000;                             // 置き場に残す写真と車の数（GitHub Pages は1GBまで。古い車は、受付係の記録ノートには残る）
const GAP = Number(E.HALL_GAP || 2200);                             // 受付係を呼ぶ間かく（連打よけは10秒に5回まで）
const nap = (ms) => new Promise((r) => setTimeout(r, ms)), out = (k, v) => { if (E.GITHUB_OUTPUT) fs.appendFileSync(E.GITHUB_OUTPUT, `${k}=${v}\n`); console.log(`${k}=${v}`); };
async function keyOf() { if (!E.ACTIONS_ID_TOKEN_REQUEST_URL) return E.HALL_KEY; return (await fetch(E.ACTIONS_ID_TOKEN_REQUEST_URL + '&audience=nkw-itasha', { headers: { authorization: 'bearer ' + E.ACTIONS_ID_TOKEN_REQUEST_TOKEN } }).then((r) => r.json())).value; } // GitHub が出す身分証（5分で切れるので、毎回もらう）
let lastCall = 0; async function api(p, body) { for (let k = 0; ; k++) { await nap(Math.max(0, lastCall + GAP - Date.now())); lastCall = Date.now(); let st = 0; try { const r = await fetch(SITE + '/api/itasha/' + p, { method: body ? 'POST' : 'GET', headers: { authorization: 'Bearer ' + (await keyOf()), 'content-type': 'application/json', 'user-agent': 'nkw-itasha-actions' }, body: body ? JSON.stringify(body) : undefined }); st = r.status; if (r.ok) return await r.json(); } catch (e) { st = String(e.message); } if (k >= 3 || st === 401 || st === 400) throw new Error(`受付係の返事がおかしい：${p} ${st}`); console.log(`もう一度：${p} ${st}`); await nap(GAP * 5); } }
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';'), J = (f) => JSON.parse(fs.readFileSync(f, 'utf8')), file = (id, x) => path.join(DATA, 'cars', id + x), has = (id, x) => fs.existsSync(file(id, x)), git = (...a) => execFileSync('git', a, { cwd: DATA, encoding: 'utf8' });
fs.mkdirSync(path.join(DATA, 'cars'), { recursive: true }); const SF = path.join(DATA, 'state.json'), S = fs.existsSync(SF) ? J(SF) : { order: [], no: {} }; // order＝車の番号（古い順）、no＝写真に失敗した回数

// ===== 1. 新しい車・消えた車を受け取る =====
const d = await api('export'), news = [], gone = new Set(d.gone); let changed = 0;
const take = (c) => { if (news.includes(c.id)) return; fs.writeFileSync(file(c.id, '.json'), JSON.stringify(c.c)); S.order = S.order.filter((i) => i !== c.id); S.order.push(c.id); news.push(c.id); changed++; };
for (let e = d, k = 0; ; k++) { e.fresh.forEach(take); if (!e.more || k > 14) break; e = await api('export?skip=' + news.length); } // たまっている時は、続きを何回かに分けて受け取る
const drop = (id, X) => { for (const x of X) if (has(id, x)) { fs.rmSync(file(id, x)); changed++; } }; for (const id of gone) { drop(id, ['.json', '.jpg']); S.order = S.order.filter((i) => i !== id); delete S.no[id]; }
// ===== 2. リンク用の写真を撮る（ゲームのページの会場で、その車を撮る） =====
const need = S.order.slice(-KEEP_PIC).reverse().filter((id) => !has(id, '.jpg') && has(id, '.json') && !(S.no[id] >= 3)).slice(0, SHOTS); let shots = 0;
if (need.length && !E.HALL_NOPIC) try {
  if (!(await fetch(GAME, { method: 'HEAD' })).ok) throw new Error('ゲームのページが、まだない');
  const { chromium } = await import('playwright-core'), b = await chromium.launch({ executablePath: E.CHROME || '/usr/bin/google-chrome', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-sandbox'] });
  try {
    const p = await b.newPage({ viewport: { width: 640, height: 400 } }), t0 = Date.now(); if (E.HALL_ROUTE) await (await import(E.HALL_ROUTE)).default(p); p.on('pageerror', (e) => console.log('ページのエラー', e.message)); await p.goto(GAME + '?shot=1', { timeout: 60000 }); await p.waitForFunction(() => window.NKHALL && window.NKHALL.ready, null, { timeout: 120000 }); console.log('ゲームのページを開いた', Date.now() - t0 + 'ms');
    for (const id of need) { if (Date.now() - t0 > SHOT_MS && shots) { console.log('残りの写真は、次の回で撮る'); break; } const t = Date.now(); let u = ''; try { u = await p.evaluate((c) => window.NKHALL.shot(c), J(file(id, '.json'))); } catch (e) { console.log(String(e.message).split('\n')[0]); } if (typeof u === 'string' && u.startsWith('data:image/jpeg')) { fs.writeFileSync(file(id, '.jpg'), Buffer.from(u.split(',')[1], 'base64')); shots++; console.log('写真', id, Math.round(fs.statSync(file(id, '.jpg')).size / 1000) + 'KB', Date.now() - t + 'ms'); } else { S.no[id] = (S.no[id] || 0) + 1; console.log('写真が撮れない', id); } changed++; }
  } finally { await b.close(); }
} catch (e) { console.log('写真の用意ができない。次の回でやり直す：' + String(e.message).split('\n')[0]); }
const live = new Set([...d.list, ...d.top].map((r) => r[0])); for (const id of S.order.slice(0, -KEEP_PIC)) if (!live.has(id)) drop(id, ['.jpg']); if (S.order.length > KEEP_CAR) { const old = new Set(S.order.slice(0, -KEEP_CAR).filter((id) => !live.has(id))); for (const id of old) { drop(id, ['.json', '.jpg']); delete S.no[id]; } S.order = S.order.filter((id) => !old.has(id)); }
// ===== 3. data ブランチへしまう（いつも1回分だけ。前の分は残さない） =====
fs.writeFileSync(SF, JSON.stringify(S)); if (changed && E.GITHUB_ACTIONS) { git('add', '-A'); git('-c', 'user.name=itasha-hall', '-c', 'user.email=actions@users.noreply.github.com', 'commit', '-q', '--amend', '--allow-empty', '-m', 'cars'); git('push', '-q', '--force', 'origin', 'HEAD:data'); }
if (news.length || gone.size) await api('done', { ids: news, gone: [...gone] }); // しまい終わってから、受付係に印をつける
// ===== 4. 公開用のファイルを作る =====
const e = await api('export'); for (const c of e.fresh) if (!has(c.id, '.json')) fs.writeFileSync(file(c.id, '.json'), JSON.stringify(c.c)); // 写真を撮っている間にふえた分も、一覧にのせる（印は、次の回でつける）
let pub = null; try { pub = await fetch(SITE + '/itasha-hall/index.json').then((r) => (r.ok ? r.json() : null)); } catch { pub = null; }
fs.rmSync(OUT, { recursive: true, force: true }); for (const s of ['cars', 'p', 'h']) fs.mkdirSync(path.join(OUT, s), { recursive: true }); const list = JSON.stringify({ t: Math.floor(e.now / 1000), wk: e.wk, cars: e.list, top: e.top }), m0 = Math.floor(e.now / 60000);
fs.writeFileSync(`${OUT}/list.json`, list); for (let m = m0 - 1; m <= m0 + AHEAD; m++) fs.writeFileSync(`${OUT}/h/${m}.json`, list); // 同じ名前のファイルは、配る側で10分間古いまま返る。分ごとに名前を変えた写しを、20分先まで作っておく
let pics = 0; const cars = fs.readdirSync(path.join(DATA, 'cars')).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)); for (const id of cars) {
  fs.copyFileSync(file(id, '.json'), `${OUT}/cars/${id}.json`); const pic = has(id, '.jpg'); if (pic) { fs.copyFileSync(file(id, '.jpg'), `${OUT}/p/${id}.jpg`); pics++; }
  const t = `痛車「${J(file(id, '.json')).n}」｜痛車会場`, x = 'みんなの痛車が並ぶ3Dの会場で、この車を見られます。あなたの痛車も出せます。', img = pic ? `${PUB}/itasha-hall/p/${id}.jpg` : `${PUB}/itasha-maker/og.jpg`, to = `${PUB}/itasha-maker/?car=${id}`;
  fs.writeFileSync(`${OUT}/p/${id}.html`, `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(t)}</title><meta name="description" content="${esc(x)}"><meta name="robots" content="noindex"><meta property="og:type" content="website"><meta property="og:site_name" content="N.K. Works"><meta property="og:title" content="${esc(t)}"><meta property="og:description" content="${esc(x)}"><meta property="og:url" content="${PUB}/itasha-hall/p/${id}.html"><meta property="og:image" content="${img}"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta name="twitter:card" content="summary_large_image"><meta http-equiv="refresh" content="0;url=${to}"><script>location.replace(${JSON.stringify(to)})</script></head><body><p><a href="${to}">${esc(t)}</a></p></body></html>`);
}
fs.writeFileSync(`${OUT}/404.html`, `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>痛車会場</title><meta name="robots" content="noindex"><script>var m=/\\/p\\/([a-z0-9]{9})\\.html$/.exec(location.pathname);if(m)location.replace(${JSON.stringify(PUB + '/itasha-maker/?car=')}+m[1]);</script></head><body><p>このページはありません。<a href="${PUB}/itasha-maker/">痛車メーカーを開く</a></p></body></html>`); // まだ置き場に出ていない車・古くなって片付けた車のリンクも、ゲームの会場へ送る
fs.writeFileSync(`${OUT}/index.html`, `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>痛車会場</title><meta name="robots" content="noindex"><meta http-equiv="refresh" content="0;url=${PUB}/itasha-maker/"></head><body><a href="${PUB}/itasha-maker/">痛車メーカー</a></body></html>`);
fs.writeFileSync(`${OUT}/index.json`, JSON.stringify({ rev: e.rev, wk: e.wk, pics, cars: cars.length, t: e.now }));
const same = pub && pub.rev === e.rev && pub.wk === e.wk && pub.pics === pics; out('skip', same && E.GITHUB_EVENT_NAME !== 'workflow_dispatch' && E.GITHUB_EVENT_NAME !== 'push' ? 'true' : 'false'); console.log(`新しい車 ${news.length}・消した車 ${gone.size}・撮った写真 ${shots}/${need.length}・一覧 ${e.list.length}台・置いてある車 ${cars.length}台・rev ${e.rev}`);
