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
  // Issue の番号のリンクと、下書きの画面
  const issueCheck = await evaluate(`(async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const links = [...document.querySelectorAll('.issues a')].map((a) => a.textContent + ' ' + a.href);
    const row = [...document.querySelectorAll('.row')].find((r) => r.querySelector('.body')?.textContent.startsWith('朝ごはん'));
    [...row.querySelectorAll('button')].find((b) => b.textContent === 'Issueにする').click();
    const chooseShown = !document.getElementById('issue-choose').hidden;
    document.querySelector('#issue-choose [data-kind="ベター"]').click();
    const draft = { bar: document.getElementById('issue-title-bar').textContent, title: document.getElementById('issue-title').value, summary: document.getElementById('issue-summary').value, task: !document.getElementById('issue-task-fields').hidden };
    document.getElementById('issue-send').click();
    await sleep(500);
    const err = document.getElementById('issue-error').textContent;
    document.getElementById('issue').close();
    [...row.querySelectorAll('button')].find((b) => b.textContent === 'インシデントにする').click();
    const inc = { bar: document.getElementById('issue-title-bar').textContent, time: document.getElementById('issue-original-time').value, incident: !document.getElementById('issue-incident-fields').hidden, severities: [...document.querySelectorAll('#issue-severity option')].map((o) => o.textContent) };
    document.getElementById('issue').close();
    return { links, chooseShown, draft, errorWhenPostFails: err, inc };
  })()`);
  console.log(JSON.stringify(issueCheck, null, 2));
  // 一番下までスクロールして続きを読む
  await evaluate('window.scrollTo(0, document.body.scrollHeight)');
  await sleep(1500);
  console.log('スクロール後のスレッド数', await evaluate('document.querySelectorAll("#timeline .thread").length'));
  if (shot) {
    await evaluate('window.scrollTo(0, 0)');
    await sleep(300);
    const s = await send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(shot, Buffer.from(s.result.data, 'base64'));
    console.log('スクリーンショット', shot);
    // 書く画面も撮る
    await evaluate("document.getElementById('new-post').click()");
    await sleep(300);
    const r = await evaluate("(() => { const b = document.getElementById('compose').getBoundingClientRect(); return { x: b.x, y: b.y, width: b.width, height: b.height }; })()");
    const c = await send('Page.captureScreenshot', { format: 'png', clip: { ...r, scale: 1 } });
    const composeShot = shot.replace(/\.png$/, '-compose.png');
    writeFileSync(composeShot, Buffer.from(c.result.data, 'base64'));
    console.log('スクリーンショット', composeShot);
  }
  ws.close();
} finally {
  proc.kill();
}
