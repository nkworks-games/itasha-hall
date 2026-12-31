-- 痛車会場の記録ノート（Cloudflare D1）
-- 車：k＝車体、c＝貼り方のデータ（画像は入らない）、d＝出した端末、key＝取り下げの鍵（元にもどせない形）、l＝いいねの合計
--     s＝0ふつう・1通報でかくれた・2本人が取り下げた・3管理者が消した・4管理者が見て大丈夫（もう通報ではかくれない）、x＝置き場に0まだ・1出した・2消した
CREATE TABLE IF NOT EXISTS cars (id TEXT PRIMARY KEY, n TEXT NOT NULL, k TEXT NOT NULL, c TEXT NOT NULL, d TEXT NOT NULL, key TEXT NOT NULL, t INTEGER NOT NULL, l INTEGER NOT NULL DEFAULT 0, s INTEGER NOT NULL DEFAULT 0, x INTEGER NOT NULL DEFAULT 0) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS cars_t ON cars (t);
CREATE INDEX IF NOT EXISTS cars_new ON cars (t) WHERE x = 0;
CREATE INDEX IF NOT EXISTS cars_s ON cars (s, t) WHERE s <> 0;
-- いいね：1台の車に、1つの端末から1回。ip＝接続元を元にもどせない形にした物（毎日変わる）
CREATE TABLE IF NOT EXISTS likes (car TEXT NOT NULL, dev TEXT NOT NULL, ip TEXT NOT NULL, t INTEGER NOT NULL, PRIMARY KEY (car, dev)) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS likes_ip ON likes (car, ip);
-- 週ごとのいいねの数（週は、日本時間の月曜0時で切りかわる）
CREATE TABLE IF NOT EXISTS weeks (wk INTEGER NOT NULL, car TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (wk, car)) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS weeks_n ON weeks (wk, n);
CREATE TABLE IF NOT EXISTS reports (car TEXT NOT NULL, dev TEXT NOT NULL, ip TEXT NOT NULL, t INTEGER NOT NULL, PRIMARY KEY (car, dev)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS bans (d TEXT PRIMARY KEY, at INTEGER NOT NULL) WITHOUT ROWID;
-- 1日の数え（k＝d:端末・i:接続元・all＝出した台数、l:接続元・likes＝いいね、r:接続元＝通報）
CREATE TABLE IF NOT EXISTS quota (day INTEGER NOT NULL, k TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (day, k)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL) WITHOUT ROWID;
-- じっくり描いた絵の線の記録（JSON の並び）。画像を作って置き場に出したら、30日で片付ける
CREATE TABLE IF NOT EXISTS arts (id TEXT PRIMARY KEY, t INTEGER NOT NULL, d TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS arts_t ON arts (t);
