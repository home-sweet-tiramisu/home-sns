import { test } from 'node:test';
import assert from 'node:assert/strict';

import { MAX_ZOOM, clamp, initial, minScale, pan, setZoomLevel, sourceRect, zoomAt, zoomLevel } from '../src/crop.js';

const near = (a, b) => Object.entries(b).forEach(([k, v]) => assert.ok(Math.abs(a[k] - v) < 1e-6, `${k}: ${a[k]} と ${v}`));
const covers = (st) => st.x <= 1e-9 && st.y <= 1e-9 && st.x + st.w * st.scale >= st.frame - 1e-9 && st.y + st.h * st.scale >= st.frame - 1e-9;

test('初めは写真の真ん中を、枠をちょうど覆う大きさで出す', () => {
  const st = initial(4000, 3000, 300);
  assert.ok(Math.abs(st.scale - 0.1) < 1e-12);
  assert.equal(st.y, 0);
  assert.equal(st.x, -50);
  near(sourceRect(st), { sx: 500, sy: 0, size: 3000 });
});

test('指1本で動かしても、枠の外にはみ出して隙間ができない', () => {
  let st = initial(4000, 3000, 300);
  st = pan(st, 500, 0);
  assert.equal(st.x, 0);
  st = pan(st, -9999, -9999);
  assert.equal(st.x, 300 - 400);
  assert.equal(st.y, 0);
  assert.ok(covers(st));
});

test('2本指で広げると指の間の点が動かず、縮めても枠より小さくならない', () => {
  let st = initial(3000, 3000, 300);
  st = zoomAt(st, 2, 150, 150);
  assert.ok(Math.abs(st.scale - 0.2) < 1e-12);
  near(sourceRect(st), { sx: 750, sy: 750, size: 1500 });
  st = zoomAt(st, 0.1, 0, 0);
  assert.equal(st.scale, minScale(3000, 3000, 300));
  assert.ok(covers(st));
  st = zoomAt(st, 100, 10, 10);
  assert.equal(st.scale, minScale(3000, 3000, 300) * MAX_ZOOM);
  assert.ok(covers(st));
});

test('スライダーの度合いと拡大は行き来できる', () => {
  let st = initial(2000, 1000, 200);
  assert.equal(zoomLevel(st), 0);
  st = setZoomLevel(st, 1);
  assert.ok(Math.abs(zoomLevel(st) - 1) < 1e-9);
  st = setZoomLevel(st, 0.5);
  assert.ok(Math.abs(zoomLevel(st) - 0.5) < 1e-9);
  assert.ok(covers(clamp(st)));
});
