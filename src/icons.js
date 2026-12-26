// アプリで使うアイコン。どれも 24×24 の枠に、太さ 1.75 の線で描く（SF Symbols の regular に近い見た目）。
// 色は文字の色（currentColor）を使う。画像ファイルは使わない。
// HTML では <button data-icon="名前" aria-label="…"> と書くと、起動したときに絵が入る。

const path = (d, extra = '') => `<path d="${d}" ${extra}/>`;

const SHAPES = {
  // xmark
  close: path('M6 6l12 12M18 6L6 18'),
  // ellipsis（横に3つの点）
  more: '<circle cx="5.5" cy="12" r="1.6" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none"/><circle cx="18.5" cy="12" r="1.6" fill="currentColor" stroke="none"/>',
  // plus（返信）。ユーザーの指示で、ほかより太い線で描く（WIDTH を見る）
  reply: path('M12 5v14M5 12h14'),
  // arrow.up（投稿）
  send: path('M12 19.5v-15M5.5 11L12 4.5 18.5 11'),
  // paperclip
  attach: path('M20 11.6l-8.2 8.2a5 5 0 0 1-7.1-7.1l8.6-8.6a3.4 3.4 0 0 1 4.8 4.8l-8.6 8.6a1.7 1.7 0 0 1-2.4-2.4l7.9-7.9'),
  // square.and.pencil（書く）
  compose: path('M11 4.5H6.5a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V13') + path('M17.6 3.6a1.9 1.9 0 0 1 2.7 2.7L12 14.6l-3.5.9.9-3.5z'),
  // gearshape（設定）
  gear:
    '<circle cx="12" cy="12" r="3"/>' +
    path('M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.5v.2a2 2 0 1 1-4 0v-.1a1.6 1.6 0 0 0-1-1.5 1.6 1.6 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0 .3-1.8 1.6 1.6 0 0 0-1.5-1h-.2a2 2 0 1 1 0-4h.1a1.6 1.6 0 0 0 1.5-1 1.6 1.6 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 1.8.3h.1a1.6 1.6 0 0 0 1-1.5v-.2a2 2 0 1 1 4 0v.1a1.6 1.6 0 0 0 1 1.5 1.6 1.6 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0-.3 1.8v.1a1.6 1.6 0 0 0 1.5 1h.2a2 2 0 1 1 0 4h-.1a1.6 1.6 0 0 0-1.5 1z'),
  // trash（削除）
  trash: path('M4.5 6.5h15M9.5 6.5V4.8a1.3 1.3 0 0 1 1.3-1.3h2.4a1.3 1.3 0 0 1 1.3 1.3v1.7M6.5 6.5l.8 12.2a1.9 1.9 0 0 0 1.9 1.8h5.6a1.9 1.9 0 0 0 1.9-1.8l.8-12.2M10 10.5v6M14 10.5v6'),
  // checklist に近い形（issue化）
  issue: '<circle cx="12" cy="12" r="8"/>' + path('M8.5 12.2l2.3 2.3 4.7-4.8'),
  // exclamationmark.triangle（インシデント化）
  incident: path('M10.3 4.3L3 17a2 2 0 0 0 1.7 3h14.6a2 2 0 0 0 1.7-3L13.7 4.3a2 2 0 0 0-3.4 0z') + path('M12 9.5v4.2M12 16.8v.1'),
  // person.crop.circle（アイコンを変更）
  person: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="10" r="3"/>' + path('M6.3 18.2a6.5 6.5 0 0 1 11.4 0'),
  // face.smiling（リアクション）
  smile: '<circle cx="12" cy="12" r="8.5"/><circle cx="9.2" cy="10" r="1" fill="currentColor" stroke="none"/><circle cx="14.8" cy="10" r="1" fill="currentColor" stroke="none"/>' + path('M8.5 14a4.2 4.2 0 0 0 7 0'),
  // plus（ほかの絵文字）
  plus: path('M12 5v14M5 12h14'),
  // key（トークンを変更）
  key: '<circle cx="8" cy="15" r="3.8"/>' + path('M10.8 12.3L19 4.2M16 7.2l2.3 2.3M14 9.2l1.8 1.8'),
};

// 塗りつぶしの歯車（gearshape.fill）。8枚の歯と、真ん中の穴の輪を、計算で描く
function gearFillPath() {
  const teeth = 8;
  const R = 10.5; // 歯の先
  const r = 8; // 歯の根もと
  const pts = [];
  for (let i = 0; i < teeth; i++) {
    const a = (i / teeth) * Math.PI * 2;
    const w = Math.PI / teeth; // 歯1枚ぶんの角度の半分
    for (const [rad, da] of [[r, -w * 0.95], [R, -w * 0.5], [R, w * 0.5], [r, w * 0.95]]) {
      pts.push([12 + rad * Math.cos(a + da), 12 + rad * Math.sin(a + da)]);
    }
  }
  const outer = `M${pts.map(([x, y]) => `${x.toFixed(2)} ${y.toFixed(2)}`).join('L')}Z`;
  // 白で塗り、細い枠線を付ける。枠線の色は文字の色（currentColor）で、CSS の --fab-line から取る。
  // 真ん中の穴も白で埋め、下の字が透けないようにする
  return `<path d="${outer}" fill="#fff"/><circle cx="12" cy="12" r="3.4" fill="#fff"/>`;
}
SHAPES.gearFill = gearFillPath();

// 塗りつぶしの「書く」（square.and.pencil.fill に近い形）。歯車と同じ白の塗りと細い枠線
SHAPES.composeFill =
  path('M11 4.5H6.5a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V13', 'fill="#fff"') +
  path('M17.6 3.6a1.9 1.9 0 0 1 2.7 2.7L12 14.6l-3.5.9.9-3.5z', 'fill="#fff"');

// 線の太さ。ふつうは 1.75（SF Symbols の regular に近い）。返信の＋だけ太く、浮かせた2つのボタンは細くする
export const STROKE = 1.75;
const WIDTH = { reply: 2.5, gearFill: 1.1, composeFill: 1.1 };

export function iconSvg(name) {
  const shape = SHAPES[name];
  if (!shape) throw new Error(`アイコンがありません。（${name}）`);
  return `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="${WIDTH[name] ?? STROKE}" stroke-linecap="round" stroke-linejoin="round">${shape}</svg>`;
}

export const ICON_NAMES = Object.keys(SHAPES);
export const THICK = Object.keys(WIDTH).filter((n) => WIDTH[n] > STROKE);
export const THIN = Object.keys(WIDTH).filter((n) => WIDTH[n] < STROKE);

// data-icon の付いた要素に絵を入れる。文字があれば、文字の前に絵を置く
export function fillIcons(root) {
  for (const el of root.querySelectorAll('[data-icon]')) {
    if (el.querySelector('svg.icon')) continue;
    el.insertAdjacentHTML('afterbegin', iconSvg(el.dataset.icon));
  }
}
