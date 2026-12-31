// 手元の試験用：記録ノート（D1）を node:sqlite で代わりに作る
import { DatabaseSync } from 'node:sqlite'; import fs from 'node:fs';
export function makeEnv(extra = {}) {
  const db = new DatabaseSync(':memory:'); db.exec(fs.readFileSync(new URL('../schema.sql', import.meta.url), 'utf8')); let calls = 0;
  const prepare = (sql) => { const st = db.prepare(sql); let a = []; const o = { bind(...x) { a = x; return o; }, async first() { calls++; return st.get(...a) || null; }, async run() { calls++; const r = st.run(...a); return { meta: { changes: Number(r.changes) } }; }, async all() { calls++; return { results: st.all(...a), meta: { size_after: env.SIZE || 0 } }; } }; return o; };
  const env = { SIZE: 0, DB: { prepare, async batch(L) { const R = []; for (const x of L) R.push(await x.run()); return R; } }, GH_REPO: 'nkworks-games/itasha-hall', TEST_KEY: 'test', ADMIN_KEY: 'adm', ...extra };
  db.prepare('INSERT INTO meta (k, v) VALUES (?, ?)').run('ng', JSON.stringify(['だめごと', '=ばつ', '^もも', 'んご$', '+まだめごとし', '駄目言葉', 'badword'])); return { env, db, calls: () => { const c = calls; calls = 0; return c; } };
}
export const car = (n = 'ためし号', o = {}) => ({ v: 1, n, k: { c: '#ffffff', f: 'pearl', w: 'A', r: '#cccccc', b: '#c8141e', l: 1, g: 1, t: 0.55, p: ['痛', '39-39'] }, x: [['最推し', 0, '#ff2e7e', '#17181d', 2, 1, 0]], o: [['s', 'p_sakura', 8600, 6600, -5000, 9995, 300, 0, 0, 0, -10000, 23000, 11900, 100, '#ff5fa2', 2], ['s', 0, 8600, 5700, 1000, 9995, 300, 0, 0, 0, -10000, 9500, 3800, 100, 0, 6], ['i', 0, '#1e63d6', 0, 10000, 0, 0, [8600, 5200, -2500, 100, 0, 50, -340, 0]]], ...o });
