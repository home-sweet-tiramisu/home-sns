// test/ui.html を手元の Chrome で開き、画面に出たものを数える。依存なし（Chrome DevTools Protocol を直接使う）。
// 使い方：python3 -m http.server 8765 --bind 127.0.0.1 を立ててから
//   node test/ui-check.mjs [スクリーンショットの保存先]
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PORT = 9333;
const URL_ = 'http://127.0.0.1:8765/test/ui.html';
const shot = process.argv[2];

const proc = spawn(CHROME, ['--headless=new', '--disable-gpu', `--remote-debugging-port=${PORT}`, `--user-data-dir=${mkdtempSync(join(tmpdir(), 'home-sns-'))}`, '--window-size=390,1600', 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

try {
  let targets;
  for (let i = 0; i < 50; i++) {
    try {
      targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
      if (targets.some((t) => t.type === 'page')) break;
    } catch {
      /* まだ起動中 */
    }
    await sleep(200);
  }
  const page = targets.find((t) => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r));
  let id = 0;
  const pending = new Map();
  ws.addEventListener('message', (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) pending.get(m.id)(m);
  });
  const send = (method, params = {}) =>
    new Promise((r) => {
      pending.set(++id, r);
      ws.send(JSON.stringify({ id, method, params }));
    });
  const evaluate = async (expr) => (await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })).result.result.value;

  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 1600, deviceScaleFactor: 1, mobile: true });
  await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
  await send('Page.navigate', { url: URL_ });
  for (let i = 0; i < 50; i++) {
    await sleep(200);
    if ((await evaluate('document.title')).startsWith('resize') && (await evaluate('document.querySelectorAll(".row").length')) > 0) break;
  }
  await sleep(1000);
  const result = await evaluate(`(() => {
    const rows = [...document.querySelectorAll('#timeline .thread')].slice(0, 3).map((t) =>
      [...t.querySelectorAll('.row')].map((r) => (r.classList.contains('depth-1') ? '  ' : '') + (r.querySelector('.author')?.textContent || '') + ' ' + (r.querySelector('.body')?.textContent || r.textContent).split('\\n')[0] + (r.querySelector('.reply-to') ? ' [' + r.querySelector('.reply-to').textContent + ']' : '') + (r.querySelectorAll('img[src^="blob:"]').length ? ' 写真' + r.querySelectorAll('img[src^="blob:"]').length : '') + (r.querySelector('.danger') ? ' (消す)' : '')));
    return {
      title: document.title,
      screen: [...document.querySelectorAll('.screen')].find((s) => !s.hidden)?.id,
      threads: document.querySelectorAll('#timeline .thread').length,
      deleted: document.querySelectorAll('.row.deleted').length,
      maxDepth: Math.max(...[...document.querySelectorAll('.row')].map((r) => Number(r.className.match(/depth-(\\d)/)[1]))),
      firstThreads: rows,
      debug: document.getElementById('debug')?.textContent,
      writes: window.__requests.filter((r) => !r.startsWith('GET')),
    };
  })()`);
  console.log(JSON.stringify(result, null, 2));
  // 押せる範囲が 44px に満たないもの
  const small = async () => evaluate(`[...document.querySelectorAll('button, a, label.button, input, select, textarea')]
    .filter((e) => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden' && !e.closest('[hidden]'))
    .filter((e) => !e.closest('dialog') || e.closest('dialog[open]'))
    .map((e) => { const r = e.getBoundingClientRect(); return [e.id || e.className || e.tagName, (e.getAttribute('aria-label') || e.textContent).trim().slice(0, 10), Math.round(r.width), Math.round(r.height)]; })
    .filter(([, , w, h]) => w < 44 || h < 44)`);
  const problems = [];
  const checkSmall = async (where) => {
    const s = await small();
    if (s.length) problems.push(`${where}：44px未満 ${JSON.stringify(s)}`);
  };
  await checkSmall('タイムライン');

  // その他のメニューから下書きの画面へ
  const issueCheck = await evaluate(`(async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const links = [...document.querySelectorAll('.issues a')].map((a) => a.textContent + ' ' + a.href);
    const row = [...document.querySelectorAll('.row')].find((r) => r.querySelector('.body')?.textContent.startsWith('朝ごはん'));
    const visibleButtons = [...row.querySelectorAll('.actions button')].map((b) => b.getAttribute('aria-label') || b.textContent);
    row.querySelector('.more').click();
    const menuMine = [...document.querySelectorAll('#menu button')].filter((b) => !b.closest('[hidden]')).map((b) => b.textContent + (b.classList.contains('danger') ? '(赤)' : ''));
    document.getElementById('menu-issue').click();
    const chooseShown = !document.getElementById('issue-choose').hidden;
    const chooseBar = document.getElementById('issue-title-bar').textContent;
    document.querySelector('#issue-choose [data-kind="ベター"]').click();
    const draft = { bar: document.getElementById('issue-title-bar').textContent, send: document.getElementById('issue-send').textContent, title: document.getElementById('issue-title').value, summary: document.getElementById('issue-summary').value };
    document.getElementById('issue-send').click();
    await sleep(500);
    const err = document.getElementById('issue-error').textContent;
    document.getElementById('issue').close();
    const other = [...document.querySelectorAll('.row')].find((r) => r.querySelector('img.avatar')?.alt === 'kanojo-test' && r.querySelector('.body'));
    other.querySelector('.more').click();
    const menuOther = [...document.querySelectorAll('#menu button')].filter((b) => !b.closest('[hidden]')).map((b) => b.textContent);
    document.getElementById('menu-incident').click();
    const inc = { bar: document.getElementById('issue-title-bar').textContent, time: document.getElementById('issue-original-time').value, severities: [...document.querySelectorAll('#issue-severity option')].map((o) => o.textContent) };
    document.getElementById('issue').close();
    return { links, visibleButtons, menuMine, menuOther, chooseShown, chooseBar, draft, errorWhenPostFails: err, inc };
  })()`);
  console.log(JSON.stringify(issueCheck, null, 2));

  // 書く画面：書きかけで閉じると確かめる
  const composeCheck = await evaluate(`(async () => {
    const asked = [];
    const orig = window.confirm;
    window.confirm = (m) => { asked.push(m); return false; };
    document.getElementById('new-post').click();
    const bar = [...document.querySelectorAll('#compose .sheet-bar > *')].map((e) => e.getAttribute('aria-label') || e.textContent);
    document.getElementById('compose-cancel').click();
    const closedEmpty = !document.getElementById('compose').open;
    document.getElementById('new-post').click();
    document.getElementById('compose-body').value = '書きかけ';
    document.getElementById('compose-cancel').click();
    const keptOpen = document.getElementById('compose').open;
    window.confirm = () => true;
    document.getElementById('compose-cancel').click();
    const closedAfterOk = !document.getElementById('compose').open;
    const replyBtn = document.querySelector('.actions .reply');
    replyBtn.click();
    const reply = { send: document.getElementById('compose-send').getAttribute('aria-label') };
    document.getElementById('compose-body').value = 'x';
    window.confirm = (m) => { asked.push(m); return true; };
    document.getElementById('compose-cancel').click();
    window.confirm = orig;
    return { bar, closedEmpty, keptOpen, closedAfterOk, reply, asked };
  })()`);
  console.log(JSON.stringify(composeCheck, null, 2));

  // 丸いものは真円か。後ろを押すと×と同じ動きか
  const roundCheck = await evaluate(`(async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const asked = [];
    window.confirm = (m) => { asked.push(m); return false; };
    document.getElementById('new-post').click();
    await sleep(100);
    const sizes = ['#compose-send', '#compose-cancel', '#compose-add', '#new-post', '.avatar', '.avatar-wrap'].map((q) => { const r = document.querySelector(q).getBoundingClientRect(); return [q, Math.round(r.width * 10) / 10, Math.round(r.height * 10) / 10]; });
    const bg = getComputedStyle(document.getElementById('compose-body')).backgroundColor;
    const back = (x, y) => document.getElementById('compose').dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: x, clientY: y }));
    back(200, 20);
    const closedEmpty = !document.getElementById('compose').open;
    document.getElementById('new-post').click();
    document.getElementById('compose-body').value = '書きかけ';
    back(200, 20);
    const keptOpen = document.getElementById('compose').open;
    window.confirm = () => true;
    back(200, 20);
    const closedAfterOk = !document.getElementById('compose').open;
    return { sizes, bg, closedEmpty, keptOpen, closedAfterOk, asked };
  })()`);
  console.log(JSON.stringify(roundCheck));
  if (roundCheck.sizes.some(([, w, h]) => w !== h)) problems.push('真円でないもの');
  if (!roundCheck.closedEmpty || !roundCheck.keptOpen || !roundCheck.closedAfterOk || roundCheck.asked.join() !== '書きかけの記事を破棄しますか？') problems.push('後ろを押したときの動き');

  // アイコンの切り抜き：写真を選ぶと丸い枠の画面が出る。指の動きをまねて確かめる
  const cropShots = [];
  const cropCheck = await evaluate(`(async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const c = document.createElement('canvas'); c.width = 1200; c.height = 800;
    const g = c.getContext('2d');
    const grad = g.createLinearGradient(0, 0, 1200, 800); grad.addColorStop(0, '#e96'); grad.addColorStop(1, '#69e');
    g.fillStyle = grad; g.fillRect(0, 0, 1200, 800);
    g.fillStyle = '#fff'; g.beginPath(); g.arc(600, 400, 150, 0, Math.PI * 2); g.fill();
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg'));
    const dt = new DataTransfer(); dt.items.add(new File([blob], 'me.jpg', { type: 'image/jpeg' }));
    document.getElementById('settings').click();
    const input = document.getElementById('icon-file');
    input.files = dt.files; input.dispatchEvent(new Event('change'));
    await sleep(400);
    const open = document.getElementById('cropper').open;
    const img = document.querySelector('#crop-frame img');
    const tr0 = img.style.transform;
    return { open, tr0, frame: document.getElementById('crop-frame').getBoundingClientRect().width };
  })()`);
  if (shot) cropShots.push(['crop-1', await send('Page.captureScreenshot', { format: 'png' })]);
  const pointer = (type, id, x, y) => evaluate(`document.getElementById('crop-stage').dispatchEvent(new PointerEvent('${type}', { bubbles: true, pointerId: ${id}, clientX: ${x}, clientY: ${y}, pointerType: 'touch', isPrimary: ${id === 1} }))`);
  const fr = await evaluate("(() => { const r = document.getElementById('crop-frame').getBoundingClientRect(); return { cx: r.left + r.width / 2, cy: r.top + r.height / 2 }; })()");
  // 2本指で広げる
  await pointer('pointerdown', 1, fr.cx - 40, fr.cy);
  await pointer('pointerdown', 2, fr.cx + 40, fr.cy);
  for (let d = 40; d <= 120; d += 20) { await pointer('pointermove', 1, fr.cx - d, fr.cy); await pointer('pointermove', 2, fr.cx + d, fr.cy); }
  await pointer('pointerup', 2, fr.cx + 120, fr.cy);
  await pointer('pointerup', 1, fr.cx - 120, fr.cy);
  const afterPinch = await evaluate("document.querySelector('#crop-frame img').style.transform + ' / ' + document.getElementById('crop-zoom').value");
  // 指1本で右下へ大きく動かす（はみ出さないよう止まるはず）
  await pointer('pointerdown', 1, fr.cx, fr.cy);
  for (let d = 0; d <= 2000; d += 200) await pointer('pointermove', 1, fr.cx + d, fr.cy + d);
  await pointer('pointerup', 1, fr.cx + 2000, fr.cy + 2000);
  const afterPan = await evaluate("document.querySelector('#crop-frame img').style.transform");
  if (shot) cropShots.push(['crop-2', await send('Page.captureScreenshot', { format: 'png' })]);
  // スライダーで縮める
  await evaluate("(() => { const z = document.getElementById('crop-zoom'); z.value = '0'; z.dispatchEvent(new Event('input')); })()");
  const afterSlider = await evaluate("document.querySelector('#crop-frame img').style.transform");
  const covered = await evaluate(`(() => { const f = document.getElementById('crop-frame').getBoundingClientRect(); const i = document.querySelector('#crop-frame img').getBoundingClientRect(); return i.left <= f.left + 0.5 && i.top <= f.top + 0.5 && i.right >= f.right - 0.5 && i.bottom >= f.bottom - 0.5; })()`);
  // 完了：まねの GitHub は書き込みに 500 を返すので、置けずにエラーが出る（本物には送らない）
  await evaluate("document.getElementById('crop-done').click()");
  await sleep(800);
  const afterDone = await evaluate("({ open: document.getElementById('cropper').open, toast: document.getElementById('toast').textContent, writes: window.__requests.filter((r) => !r.startsWith('GET')).slice(-2) })");
  console.log(JSON.stringify({ cropCheck, afterPinch, afterPan, afterSlider, covered, afterDone }, null, 2));
  if (!cropCheck.open || !covered || afterPinch === cropCheck.tr0 || afterDone.open) problems.push('アイコンの切り抜き');
  await evaluate("document.getElementById('toast').hidden = true");

  // 写真の拡大：×はなく、画面全体が「閉じる」のボタン。押すと閉じる
  const viewerCheck = await evaluate(`(async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    document.querySelector('.photo').click();
    await sleep(200);
    const open = document.getElementById('viewer').open;
    const focused = document.activeElement?.getAttribute('aria-label');
    const hasX = !!document.querySelector('#viewer [data-icon="close"]');
    document.activeElement.click();
    const closed = !document.getElementById('viewer').open;
    return { open, focused, hasX, closed };
  })()`);
  console.log('写真の拡大', JSON.stringify(viewerCheck));
  if (!viewerCheck.open || viewerCheck.focused !== '閉じる' || viewerCheck.hasX || !viewerCheck.closed) problems.push('写真の拡大の閉じ方');

  // 上のタブ：issue・インシデントの一覧、Issue の中身、記事に戻ったときのスクロール位置
  const tabCheck = await evaluate(`(async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    window.scrollTo(0, 600); await sleep(100);
    const before = Math.round(scrollY);
    document.getElementById('tab-issue').click(); await sleep(600);
    const issues = [...document.querySelectorAll('#view-issue .issue-row .issue-title')].map((e) => e.textContent);
    const meta = document.querySelector('#view-issue .issue-row .issue-meta')?.textContent;
    const postsHidden = document.getElementById('view-posts').hidden;
    const rowWithPost = [...document.querySelectorAll('#view-issue .issue-row')].find((r) => r.textContent.includes('朝ごはんの材料'));
    rowWithPost.click(); await sleep(200);
    const detail = { open: document.getElementById('issue-detail').open, number: document.getElementById('issue-detail-number').textContent, headings: [...document.querySelectorAll('#issue-detail-sections h3')].map((h) => h.textContent), text: document.getElementById('issue-detail-sections').textContent, github: document.getElementById('issue-detail-github').href, post: !document.getElementById('issue-detail-post').hidden };
    document.getElementById('issue-detail-close').click();
    document.getElementById('tab-incident').click(); await sleep(600);
    const incidents = [...document.querySelectorAll('#view-incident .issue-row .issue-title')].map((e) => e.textContent);
    document.getElementById('tab-posts').click(); await sleep(200);
    const after = Math.round(scrollY);
    return { before, after, issues, meta, postsHidden, detail, incidents };
  })()`);
  console.log('タブ', JSON.stringify(tabCheck));
  if (tabCheck.before !== tabCheck.after) problems.push('記事に戻ったときのスクロール位置');
  if (tabCheck.issues.some((t) => t.includes('閉じた')) || tabCheck.issues.length < 3) problems.push('issue の一覧');
  if (tabCheck.incidents.join() !== '卵を落とした') problems.push('インシデントの一覧');
  if (tabCheck.detail.text.includes('null')) problems.push('Issue の中身に null');
  if (!tabCheck.detail.open || !tabCheck.detail.github.includes('/issues/') || !tabCheck.detail.post) problems.push('Issue の中身');
  // issue のタブで読めないとき
  const issueFail = await evaluate(`(async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    document.getElementById('tab-issue').click(); await sleep(200);
    window.__fail = true;
    document.querySelector('#view-issue .retry').click(); await sleep(400);
    const shown = !document.querySelector('#view-issue .list-error').hidden;
    const msg = document.querySelector('#view-issue .list-error .error').textContent;
    window.__fail = false;
    document.querySelector('#view-issue .retry').click(); await sleep(400);
    const back = document.querySelectorAll('#view-issue .issue-row').length;
    document.getElementById('tab-posts').click(); await sleep(100);
    return { shown, msg, back };
  })()`);
  console.log('issue のタブで読めないとき', JSON.stringify(issueFail));
  if (!issueFail.shown || !issueFail.back) problems.push('issue のタブの読めないときの表示');

  // リアクション：行のボタンか長押しで選ぶ並びが出る。付いたものは絵文字と人数と付けた人
  const reactCheck = await evaluate(`(async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    window.scrollTo(0, 0); await sleep(100);
    const row = [...document.querySelectorAll('#timeline .row')].find((r) => r.querySelector('.body')?.textContent.startsWith('朝ごはん'));
    const chips = [...row.querySelectorAll('.reaction')].map((c) => c.querySelector('.reaction-emoji').textContent + c.querySelector('.reaction-count').textContent + ':' + c.getAttribute('aria-pressed') + ':' + [...c.querySelectorAll('img')].map((i) => i.alt).join('+'));
    row.querySelector('.react-open').click(); await sleep(200);
    const open = document.getElementById('react-picker').open;
    const choices = [...document.querySelectorAll('#react-quick button')].map((b) => b.getAttribute('aria-label') || b.textContent);
    const pressed = [...document.querySelectorAll('#react-quick .react-choice[aria-pressed="true"]')].map((b) => b.textContent);
    document.querySelector('#react-quick .react-more').click(); await sleep(100);
    const input = document.getElementById('react-input');
    const inputShown = !input.hidden;
    input.value = 'あ'; input.dispatchEvent(new Event('input'));
    const rejected = input.value === '' && document.getElementById('react-picker').open;
    document.getElementById('react-picker').close();
    // 長押し
    const t = (y) => new Touch({ identifier: 9, target: row.querySelector('.body'), clientX: 100, clientY: y });
    row.querySelector('.body').dispatchEvent(new TouchEvent('touchstart', { bubbles: true, touches: [t(300)], changedTouches: [t(300)] }));
    await sleep(650);
    const longPress = document.getElementById('react-picker').open;
    row.querySelector('.body').dispatchEvent(new TouchEvent('touchend', { bubbles: true, touches: [], changedTouches: [t(300)] }));
    // 選ぶ：まねの GitHub は書き込みに 500 を返すので、付けられずにエラーが出る（本物には送らない）
    document.querySelector('#react-quick .react-choice').click(); await sleep(600);
    const toast = document.getElementById('toast').textContent;
    document.getElementById('toast').hidden = true;
    return { chips, open, choices, pressed, inputShown, rejected, longPress, toast };
  })()`);
  console.log('リアクション', JSON.stringify(reactCheck));
  if (!reactCheck.open || reactCheck.choices.join() !== '👍,❤️,😮,🎊,ほかの絵文字' || !reactCheck.rejected || !reactCheck.longPress) problems.push('リアクションの選び方');
  if (!reactCheck.chips.length || !reactCheck.chips[0].startsWith('❤️2:true')) problems.push('リアクションの印');
  await checkSmall('リアクションの並び');

  // 一番下までスクロールして続きを読む
  await evaluate('window.scrollTo(0, document.body.scrollHeight)');
  await sleep(1500);
  console.log('スクロール後のスレッド数', await evaluate('document.querySelectorAll("#timeline .thread").length'));

  // 読めないとき：一覧の場所に理由と「やり直す」
  // 引っ張って読み直す（指の動きを TouchEvent でまねる）
  const pullDown = async () => {
    await evaluate('window.scrollTo(0, 0)');
    await sleep(200);
    await evaluate(`(async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const t = (y) => new Touch({ identifier: 1, target: document.body, clientX: 200, clientY: y });
      const fire = (type, y) => document.body.dispatchEvent(new TouchEvent(type, { bubbles: true, touches: y == null ? [] : [t(y)], changedTouches: [t(y ?? 450)] }));
      fire('touchstart', 150);
      for (let y = 170; y <= 450; y += 40) { fire('touchmove', y); await sleep(20); }
      fire('touchend');
    })()`);
  };
  await evaluate('window.__fail = true');
  await pullDown();
  await sleep(600);
  const failCheck = await evaluate(`(async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const shown = { listError: !document.getElementById('list-error').hidden, message: document.getElementById('list-error-message').textContent, empty: !document.getElementById('empty').hidden, retry: document.getElementById('list-error-retry').textContent };
    window.__fail = false;
    document.getElementById('list-error-retry').click();
    await sleep(800);
    shown.afterRetry = { listError: !document.getElementById('list-error').hidden, threads: document.querySelectorAll('#timeline .thread').length };
    return shown;
  })()`);
  console.log(JSON.stringify(failCheck, null, 2));
  if (!failCheck.listError || failCheck.empty || failCheck.afterRetry.listError) problems.push('読めないときの表示');

  const replyCounts = await evaluate(`[...document.querySelectorAll('#timeline .thread')].map((t) => t.querySelectorAll('.reply').length + ':' + ([...t.querySelectorAll('.row')].pop().querySelector('.reply') ? 'last' : 'other'))`);
  console.log('スレッドごとの返信のボタン', [...new Set(replyCounts)]);
  if (replyCounts.some((c) => c !== '1:last')) problems.push('返信のボタンはスレッドの一番新しい1件にだけ');
  if (issueCheck.visibleButtons.join() !== '') problems.push('返信のない行に操作の並びがある');
  const layout = await evaluate(`[...document.querySelectorAll('#timeline .row:not(.deleted)')].map((r) => ({ more: !!r.querySelector('.row-head > .more'), replyTo: !!r.querySelector('.reply-to'), gap: Math.round(r.getBoundingClientRect().bottom - [...r.children].at(-1).getBoundingClientRect().bottom) }))`);
  const maxGap = Math.max(...layout.map((l) => l.gap));
  console.log('行の下の空白の最大', maxGap, 'px');
  if (layout.some((l) => !l.more)) problems.push('「…」が時刻の並びにない');
  if (layout.some((l) => l.replyTo)) problems.push('「〇〇への返信」が残っている');
  if (maxGap > 12) problems.push(`行の下に ${maxGap}px の空白`);
  if (!composeCheck.keptOpen || !composeCheck.closedEmpty || composeCheck.asked.length !== 2) problems.push('書きかけの確認');

  if (shot) {
    await evaluate('window.scrollTo(0, 0)');
    await sleep(300);
    const s = await send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(shot, Buffer.from(s.result.data, 'base64'));
    console.log('スクリーンショット', shot);
    for (const [name, r] of cropShots) {
      const f = shot.replace(/\.png$/, `-${name}.png`);
      writeFileSync(f, Buffer.from(r.result.data, 'base64'));
      console.log('スクリーンショット', f);
    }
  }
  // 開いた画面ごとの押せる範囲
  for (const [name, open] of [
    ['書く画面', "document.getElementById('new-post').click()"],
    ['その他', "document.querySelector('.row .more').click()"],
    ['下書き', "document.querySelector('.row .more').click(); document.getElementById('menu-incident').click()"],
    ['写真の拡大', "document.querySelector('.photo').click()"],
  ]) {
    await evaluate(open);
    await sleep(300);
    await checkSmall(name);
    await evaluate("for (const d of document.querySelectorAll('dialog[open]')) d.close()");
  }
  console.log(problems.length ? `問題：\n${problems.join('\n')}` : '問題なし');
  if (problems.length) process.exitCode = 1;
  ws.close();
} finally {
  proc.kill();
}
