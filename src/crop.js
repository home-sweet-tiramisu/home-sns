// アイコンの切り抜きの計算。ブラウザにもNodeにも依存しない。
// 丸い枠は一辺 frame の正方形に収まる。写真は scale 倍で、左上を枠の左上から (x, y) ずらして置く。
// 写真がいつも枠を覆うよう（隙間ができないよう）、大きさと位置を止める。

export const MAX_ZOOM = 5; // いちばん小さく覆う大きさの何倍まで広げられるか

export function minScale(w, h, frame) {
  return frame / Math.min(w, h);
}

export function clamp(st) {
  const lo = minScale(st.w, st.h, st.frame);
  const scale = Math.min(Math.max(st.scale, lo), lo * MAX_ZOOM);
  const W = st.w * scale;
  const H = st.h * scale;
  const x = Math.min(0, Math.max(st.frame - W, st.x));
  const y = Math.min(0, Math.max(st.frame - H, st.y));
  return { ...st, scale, x, y };
}

// 初めは、写真の真ん中を、枠をちょうど覆う大きさで出す
export function initial(w, h, frame) {
  const scale = minScale(w, h, frame);
  return clamp({ w, h, frame, scale, x: (frame - w * scale) / 2, y: (frame - h * scale) / 2 });
}

export function pan(st, dx, dy) {
  return clamp({ ...st, x: st.x + dx, y: st.y + dy });
}

// 枠の中の点 (cx, cy) を動かさずに factor 倍する
export function zoomAt(st, factor, cx, cy) {
  const next = clamp({ ...st, scale: st.scale * factor });
  const k = next.scale / st.scale;
  return clamp({ ...next, x: cx - (cx - st.x) * k, y: cy - (cy - st.y) * k });
}

// 拡大の度合い（0〜1）。スライダーに使う
export function zoomLevel(st) {
  const lo = minScale(st.w, st.h, st.frame);
  return Math.log(st.scale / lo) / Math.log(MAX_ZOOM);
}

export function setZoomLevel(st, level) {
  const lo = minScale(st.w, st.h, st.frame);
  const target = lo * MAX_ZOOM ** Math.min(1, Math.max(0, level));
  return zoomAt(st, target / st.scale, st.frame / 2, st.frame / 2);
}

// 枠の中に見えている範囲を、元の写真のピクセルで返す
export function sourceRect(st) {
  const size = st.frame / st.scale;
  return { sx: -st.x / st.scale, sy: -st.y / st.scale, size };
}
