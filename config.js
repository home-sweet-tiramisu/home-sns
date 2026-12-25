// home-sns の設定。直すのはこのファイルだけでよい。
// トークンはここに書かない。トークンはアプリの画面で貼り、端末の中にだけ保存する。

export const CONFIG = {
  // 記事を置くリポジトリ
  repo: {
    owner: 'home-sweet-tiramisu',
    name: 'home-sweet-home',
    branch: 'main',
    // 記事・返信・写真を置くフォルダ。この下に YYYY-MM/ を作る
    dir: '記事',
  },

  // 使える人。login が空の人は誰とも一致しない
  // color は昼の地の色、darkColor は夜の色づかいのときの地の色
  users: [
    { login: 'corgi-dog-dog', color: '#dcf3dc', darkColor: '#1e3a24' }, // 薄い緑
    { login: '8c6fwpvwgt-droid', color: '#d8ecfb', darkColor: '#163650' }, // 彼女（ユーザーID 373402776）。水色
  ],

  // 写真を送る前に縮める大きさと画質
  photo: {
    maxLongSide: 1600, // 長い辺のピクセル数
    jpegQuality: 0.85, // 0〜1
    maxCount: 4, // 1回に付けられる枚数
  },

  // アイコンの大きさ（正方形のピクセル数）と画質
  icon: {
    size: 256,
    jpegQuality: 0.85,
  },

  // タイムラインで一度に読む記事の数
  pageSize: 30,

  // ファイル名と日時に使う時差。日本時間なら 540（分）
  utcOffsetMinutes: 540,

  // 消された記事・返信の場所に出す文
  deletedText: '元の記事は消されました',
};
