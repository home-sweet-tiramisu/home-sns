# home-sns

2人が日々のことを投稿し合うスマホ向けのアプリ。ホーム画面に追加して使うWebアプリ、つまりPWAである。記事・返信・写真は、非公開のリポジトリ`home-sweet-tiramisu/home-sweet-home`の`記事/`にファイルとして置く。

アプリのURLは https://home-sweet-tiramisu.github.io/home-sns/

コードは公開リポジトリ https://github.com/home-sweet-tiramisu/home-sns にあり、GitHub Pagesで`main`の根から配っている

できること：

- 本文と写真4枚までを記事として送る
- 記事に返信する。返信にも返信できる。返信にも写真を4枚まで付けられる
- タイムラインを見る。記事は、投稿か最後の返信の新しい順に並ぶ。返信は記事の下に1段だけ字下げして並ぶ
- 自分の記事と返信を消す。写真も一緒に消える。直すことはできない
- 記事か返信から、home-sweet-homeのIssueを立てる。自分のものからも相手のものからも立てられる
  - 各行の「…」（その他）のメニューから選ぶ。自分の記事と返信を消すのも、このメニューから行う
  - 「issue化」：マスト・ベター・ナイスのひな形から選び、下書きを直して「作成」を押す。選んだものと同じ名前のラベルが付く
  - 「インシデント化」：下書きを直して「作成」を押す。ラベル`インシデント`が付く。下書きには元の記事か返信の日時が入る。`/keiken-from-issue`は、この日時から経験・事件の日付を決める
  - 立てたIssueの番号は、元の記事か返信のファイルに書き足す。タイムラインには番号が出て、押すとGitHubのIssueが開く

## 1. トークンを作る

アプリはGitHubのログインの画面を使わない。各自が自分のアカウントでトークンを作り、アプリに1回貼る。

1. GitHubにログインし、次のページを開く  
   https://github.com/settings/personal-access-tokens/new
2. Token nameに`home-sns`など分かる名前を入れる
3. Resource ownerで組織`home-sweet-tiramisu`を選ぶ。自分のアカウントを選ぶと、home-sweet-homeに届かない
4. Expirationで期限を選ぶ。切れたら作り直して貼り直す
5. Repository accessで「Only select repositories」を選び、`home-sweet-home`だけを選ぶ
6. Permissionsの「Repository permissions」で次の3つを設定する
   - Contents：Read and write。記事・写真の読み書きに使う
   - Issues：Read and write。「issue化」「インシデント化」で使う
   - Metadata：Read-only。ほかを選ぶと自動で付く
7. 「Generate token」を押し、出てきた`github_pat_`で始まる文字列を写す。このページを閉じると二度と見られない

組織は、初めの設定のままだと、fine-grained tokenを使う前に組織の持ち主の承認を求める。承認されるまで、トークンは非公開のhome-sweet-homeを読めない。トークンを作ったら、組織の持ち主が次の場所で承認する。

- GitHubの右上の自分の画像 → Organizations → home-sweet-tiramisu → Settings → 左の「Personal access tokens」→ Pending requests → トークンの名前 → Approve

持ち主が自分で作ったトークンに承認が要るかは、GitHubの説明に書かれていない。貼ってもタイムラインが出ないときは、この画面を見る。

承認を不要にするときは、同じ「Personal access tokens」の Settings → Fine-grained tokens のタブで、承認を求めない側を選ぶ。

## 2. ホーム画面に追加する

1. iPhoneのSafariで https://home-sweet-tiramisu.github.io/home-sns/ を開く
2. 下の共有ボタンを押し、「ホーム画面に追加」を選ぶ
3. ホーム画面のhome-snsのアイコンから開く。全画面で開く
4. 1で写したトークンを貼り、「保存」を押す

トークンは、ホーム画面から開いたアプリの中に保存する。SafariとホームのアプリはiPhoneの中で保存場所が分かれているので、Safariで貼ったトークンはホームのアプリには引き継がれない。トークンはホームのアプリで貼る。

アプリはトークンで自分のアカウント名を調べ、`config.js`に書いた2人のどちらかなら使える。それ以外のアカウントなら「このアカウントでは使えません」と出る。

トークンの期限が切れると、アプリはトークンを貼る画面に戻り、作り直すよう伝える。トークンを替えたいときは、右上の「トークンを変更」を押す。

## 3. 設定を直す

直すのは`config.js`だけでよい。トークンはこのファイルに書かない。

| 項目 | 意味 |
|---|---|
| `repo.owner`・`repo.name`・`repo.branch` | 記事を置くリポジトリと枝 |
| `repo.dir` | 記事を置くフォルダ。いまは`記事` |
| `users` | 使える人のアカウント名`login`と色`color`。`login`が空の人は誰とも一致しない |
| `photo.maxLongSide` | 写真を縮めたときの長い辺のピクセル数。いまは1600 |
| `photo.jpegQuality` | JPEGの画質。0〜1。いまは0.85 |
| `photo.maxCount` | 1回に付けられる写真の枚数。いまは4 |
| `pageSize` | タイムラインで一度に読む記事の数。いまは30 |
| `utcOffsetMinutes` | ファイル名と日時に使う時差。日本時間なら540 |
| `deletedText` | 消された記事・返信の場所に出す文 |

彼女のアカウント名が決まったら、`users`の2つ目の`login: ''`に書く。

```js
{ login: 'ここにアカウント名', color: '#d8ecfb' }, // 水色
```

## 4. ファイルの置き方

記事・返信・写真は、home-sweet-homeの`記事/YYYY-MM/`に置く。`YYYY-MM`は、その記事・返信を書いた月である。返信は、元の記事と違う月のフォルダに入ることがある。

ファイル名の頭のIDは`YYYY-MM-DD_HHMMSS_アカウント名`で、日本時間で書いた時刻である。同じ秒に2人が書いても重ならないよう、アカウント名を入れている。

| 種類 | ファイル名 | 例 |
|---|---|---|
| 記事 | `<ID>.md` | `記事/2026-12/2026-12-24_153000_corgi-dog-dog.md` |
| 返信 | `<ID>_返信_<元の記事のID>.md` | `記事/2026-12/2026-12-24_160000_corgi-dog-dog_返信_2026-12-24_153000_corgi-dog-dog.md` |
| 写真 | `<ID>_<1〜4>.jpg` | `記事/2026-12/2026-12-24_153000_corgi-dog-dog_1.jpg` |

返信のファイル名には、元の記事のIDを入れる。返信への返信でも、入れるのは一番上の記事のIDである。アプリはファイルの一覧だけで、どの返信がどの記事に付いているかと、記事の並びを決められる。GitHubのアカウント名には英数字とハイフンしか使えないので、区切りの`_`とは混ざらない。

ファイルの中身の形は次のとおり。`写真`は写真があるときだけ、`返信先`は返信のときだけ書く。`返信先`は、すぐ上の記事か返信のIDである。返信への返信なら、返信のIDが入る。

```markdown
---
投稿者: corgi-dog-dog
日時: 2026-12-24T16:00:00+09:00
写真:
  - 2026-12-24_160000_corgi-dog-dog_1.jpg
返信先: 2026-12-24_153000_corgi-dog-dog
---
本文
```

Issueを立てると、頭に`Issue: 12`の行を書き足す。同じ記事から2回立てると`Issue: 12, 15`のように並べる。相手の記事や返信のファイルにも書き足す。直せない決まりの例外はこの行だけで、書き足しは1つのコミットにする。

Issueの本文は、home-sweet-homeの`.github/ISSUE_TEMPLATE/`のひな形と同じ見出しにする。

- マスト・ベター・ナイス：概要・やらないと起きること・期限
- インシデント：概要・元の記事の日時・重要度・コメント。元の記事の日時は`2026-12-24 15:30`の形の日本時間。重要度は高・中・低・0から選び、選ばなければひな形の「高・中・低・0のいずれか」の文が残る

1回の投稿は、本文と写真をまとめて1つのコミットにする。消すときも、本文と写真をまとめて1つのコミットで消す。消したものはgitの履歴には残る。

返信が付いた記事を消すと、返信のファイルは残る。タイムラインでは、記事のあった場所に「元の記事は消されました」と出る。返信が付いた返信を消したときも、その返信の時刻の場所に同じ文が出る。

写真は送る前にiPhoneの中で長い辺1600ピクセルのJPEGに縮める。縮めるときに描き直すので、撮影日時や位置の情報は写真に残らない。

## 5. 手元で動かす・確かめる

ビルドの道具もnpmの依存もない。素のHTML・CSS・JavaScriptである。

```sh
cd ~/home-sns
python3 -m http.server 8765 --bind 127.0.0.1
# http://127.0.0.1:8765/ を開く
```

テストはGitHubのまねを使い、api.github.comには出ていかない。

```sh
npm test            # node --test test/*.test.mjs と同じ
```

画面の見た目は、GitHubのまねの答えを使うページで確かめられる。写真を2枚渡す。

```sh
node test/make-ui-fixture.mjs 写真1.jpg 写真2.jpg   # test/ui-fixture.json を作る
# サーバーを立てて http://127.0.0.1:8765/test/ui.html を開く
node test/ui-check.mjs /tmp/home-sns.png             # Chromeで開いて数え、画面を撮る
```

アイコンを作り直すときは`node tools/make-icons.mjs`を実行する。

## 6. 配る

組織`home-sweet-tiramisu`の公開リポジトリ`home-sns`から、GitHub Pagesで`main`の枝のいちばん上のフォルダを配っている。`main`にpushすると配り直される。`test/`と`tools/`も一緒に配られるが、トークンも記事も入っていない。

コードを直して配り直すと、次にアプリを開いたときに新しい画面になる。`sw.js`の`FILES`にファイルを足したり消したりしたときは、`sw.js`の`VERSION`を上げる。

## ファイル

| ファイル | 役割 |
|---|---|
| `index.html` | 画面の骨組み |
| `styles.css` | 見た目 |
| `config.js` | 設定 |
| `manifest.webmanifest` | ホーム画面に追加したときの名前・アイコン・全画面の指定 |
| `sw.js` | service worker。画面とコードを端末にとっておく。api.github.comへの呼び出しには関わらない |
| `src/app.js` | 画面の動き |
| `src/github.js` | GitHubのREST APIを呼ぶ。401・上限・競合をエラーの種類に分ける |
| `src/auth.js` | 使える人かを判定する |
| `src/repo.js` | 一覧を読む・送る・消す。1回の操作を1つのコミットにする |
| `src/issues.js` | Issueの下書き・本文・番号の書き足し |
| `src/timeline.js` | タイムラインの並びと字下げを決める |
| `src/names.js` | ファイル名・時刻・ファイルの中身の読み書き |
| `src/blobstore.js` | 中身と写真をshaで取り、端末のCache Storageにとっておく |
| `src/image.js` | 写真を縮める |
| `test/` | テスト、GitHubのまね、画面を確かめるページ |
| `tools/make-icons.mjs` | アイコンのPNGを作る |
