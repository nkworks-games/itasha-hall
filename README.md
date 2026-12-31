# itasha-hall

「痛車メーカー」（N.K. Works）の、みんなの痛車が並ぶ会場の置き場です。
ランキング（[rank](https://github.com/nkworks-games/rank)）と同じ、お金がかからない形で作っています。

## しくみ

1. 遊ぶ人が「会場に出す」を押すと、受付係（Cloudflare Workers・`worker/`）が、車のデータを確かめて記録ノート（D1）に書く
2. 受付係が、このリポジトリの自動処理（GitHub Actions・`.github/workflows/export.yml`）を呼ぶ。10分ごとの予備もある
3. 自動処理が、新しい車を受け取り、リンク用の写真を撮り、公開用のファイルを作って GitHub Pages に出す
4. 会場を見る人は、GitHub Pages のファイルを読むだけ。受付係は通らない

## 会場に出るデータ

- 出るのは「どこに・どの絵や文字を・どの大きさで貼ったか」という貼り方のデータだけ。遊ぶ人が自分で入れた画像は、受け取らない
- 車のデータは `data` ブランチに置く。いつも1回分だけにして、前の分は残さない（取り下げた車が履歴に残らないようにするため）
- 取り下げた車・通報でかくれた車は、次の書き出しで消える

## 書いていないこと

- 使えない言葉の一覧（記録ノートの表 `meta` の `ng` にある）
- 秘密の鍵（Cloudflare の秘密の入れ物にある）

## 手元での試し方

```
node worker/test/run.mjs      # 受付係
node worker/test/oidc.mjs     # 自動処理の本人確認
node worker/test/server.mjs   # 本番と同じ形のサーバーを手元で動かす
```

## 困った時

- `data` ブランチが消えた・こわれた：記録ノートで `UPDATE cars SET x = 0 WHERE s IN (0, 4)` を実行し、自動処理を手で動かすと、全部出し直す
- 自動処理が止まっている：Actions の画面で `hall-export` を手で動かす（Run workflow）
