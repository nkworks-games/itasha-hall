// ===== [SEC:CARDATA] ===== 会場に出す車のデータの形と、決まりどおりかの確認（ゲームと受付係で同じ物を使う）
// 車1台 = { v:1, n:名前, k:車体, x:[文字の絵], o:[貼る・描くの記録] }。長さは0.1mm、向きは1万分の1の整数。画像は1枚も入らない
const CARD = { ART: ['neko', 'usagi', 'inu', 'kitsune', 'kuma', 'panda'], PAT: ['sakura', 'bolt', 'flame', 'splash', 'speed', 'dots', 'stars', 'hearts', 'band', 'check', 'tribal', 'wave', 'crown', 'circle'], FIN: ['solid', 'metallic', 'pearl', 'matte', 'candy', 'chrome', 'aurora'], FONT: 8, OPS: 400, TEXTS: 80, PTS: 24000, BYTES: 120000 };
function okCar(c) {                                                 // だめな所があれば、その場所の名前を返す（よければ空の文字）
  const I = (v, a, b) => Number.isInteger(v) && v >= a && v <= b, C = (s) => typeof s === 'string' && /^#[0-9a-f]{6}$/i.test(s), S = (s, a, b) => typeof s === 'string' && [...s].length >= a && [...s].length <= b && !/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/.test(s);
  if (!c || c.v !== 1 || !S(c.n, 1, 14) || !c.n.trim()) return 'name'; const k = c.k; if (!k || !C(k.c) || !C(k.r) || !C(k.b) || !CARD.FIN.includes(k.f) || !['A', 'B', 'C'].includes(k.w) || !I(k.l, 0, 2) || !I(k.g, 0, 1) || !(k.t >= 0.05 && k.t <= 0.95) || !Array.isArray(k.p) || !S(k.p[0], 0, 4) || !S(k.p[1], 0, 6)) return 'body';
  if (!Array.isArray(c.x) || c.x.length > CARD.TEXTS || !Array.isArray(c.o) || !c.o.length || c.o.length > CARD.OPS) return 'count'; for (const t of c.x) if (!Array.isArray(t) || t.length !== 7 || !S(t[0], 1, 20) || !I(t[1], 0, CARD.FONT - 1) || !C(t[2]) || !C(t[3]) || !I(t[4], 0, 3) || !I(t[5], 0, 1) || !I(t[6], 0, 1)) return 'text';
  const P = (a, i) => I(a[i], -13500, 13500) && I(a[i + 1], -300, 15500) && I(a[i + 2], -26000, 26000), U = (a, i) => { let s = 0; for (let j = 0; j < 3; j++) { if (!I(a[i + j], -10100, 10100)) return false; s += a[i + j] ** 2; } return s > 9e7 && s < 1.1e8; }; let pts = 0;
  for (const a of c.o) {
    if (!Array.isArray(a)) return 'op'; if (a[0] === 's') { const q = a[1], img = typeof q === 'string' ? (q.startsWith('art_') ? CARD.ART.includes(q.slice(4)) : q.startsWith('p_') && CARD.PAT.includes(q.slice(2))) : I(q, 0, c.x.length - 1); if (a.length !== 16 || !img || !P(a, 2) || !U(a, 5) || !U(a, 8) || !I(a[11], 1, 46000) || !I(a[12], 1, 46000) || !I(a[13], 5, 100) || !(a[14] === 0 || C(a[14])) || !I(a[15], 0, 7)) return 'sticker'; } else if (a[0] === 'i') {
      const L = a[7]; if (a.length !== 8 || !I(a[1], 0, 2) || !C(a[2]) || !I(a[3], 0, 1) || !U(a, 4) || !Array.isArray(L) || !L.length || L.length % 4) return 'ink'; pts += L.length / 4; if (pts > CARD.PTS) return 'big'; const q = [0, 0, 0, 0]; for (let i = 0; i < L.length; i += 4) { for (let j = 0; j < 4; j++) { if (!Number.isInteger(L[i + j])) return 'ink'; q[j] += L[i + j]; } if (!P(q, 0) || !I(q[3], 4, 6000)) return 'ink'; } } else return 'op';
  } return '';
}
const wordsOf = (c) => [c.n, ...c.k.p, ...c.x.map((t) => t[0])];     // 言葉の確認をする所（名前・ナンバー・貼った文字）

export { CARD, okCar, wordsOf };
