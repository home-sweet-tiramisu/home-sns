// 写真を送る前に縮める。fitSize はどこでも動く。resizeToJpeg はブラウザだけで動く。

// 長い辺が maxLongSide に収まる大きさを返す。もともと小さければそのまま
export function fitSize(width, height, maxLongSide) {
  const long = Math.max(width, height);
  if (long <= maxLongSide) return { width, height };
  const r = maxLongSide / long;
  return { width: Math.max(1, Math.round(width * r)), height: Math.max(1, Math.round(height * r)) };
}

// <img> で読む。いまのブラウザは <img> を canvas に描くとき写真の向き（EXIF）に合わせて起こす。
// createImageBitmap は向きの扱いがブラウザで揃っていないので使わない。
async function decode(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

// 真ん中を正方形に切り抜くときの、元の画像の中の範囲
export function squareCrop(width, height) {
  const s = Math.min(width, height);
  return { sx: Math.floor((width - s) / 2), sy: Math.floor((height - s) / 2), s };
}

// アイコン用：真ん中を正方形に切り抜き、size ピクセル四方の JPEG にする
export async function squareJpeg(file, { size, jpegQuality }) {
  const src = await decode(file);
  const { sx, sy, s } = squareCrop(src.naturalWidth || src.width, src.naturalHeight || src.height);
  const out = Math.min(size, s);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = out;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, out, out);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, sx, sy, s, s, 0, 0, out, out);
  const blob = await new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('写真を読み込めませんでした。'))), 'image/jpeg', jpegQuality),
  );
  canvas.width = canvas.height = 0;
  return new Uint8Array(await blob.arrayBuffer());
}

// File を、長い辺 maxLongSide の JPEG のバイト列（Uint8Array）にする。
// canvas で描き直すので、撮影日時・位置などの情報（EXIF）は残らない。
export async function resizeToJpeg(file, { maxLongSide, jpegQuality }) {
  const src = await decode(file);
  const w0 = src.naturalWidth || src.width;
  const h0 = src.naturalHeight || src.height;
  const { width, height } = fitSize(w0, h0, maxLongSide);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; // 透明な部分は白にする
  ctx.fillRect(0, 0, width, height);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, width, height);
  const blob = await new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('写真を読み込めませんでした。'))), 'image/jpeg', jpegQuality),
  );
  canvas.width = canvas.height = 0; // iPhone の canvas のメモリを早めに返す
  return new Uint8Array(await blob.arrayBuffer());
}
