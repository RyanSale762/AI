// Usage: node scripts/shot.cjs <navIndex|settings> <output.png> [style]
const fs = require('fs');
const path = require('path');

(async () => {
  const [target = '1', outName = 'preview-roles.png', preset] = process.argv.slice(2);
  const list = await (await fetch('http://127.0.0.1:9222/json/list')).json();
  const ws = new WebSocket(list.find((x) => x.type === 'page').webSocketDebuggerUrl);
  let id = 0;
  const pending = new Map();
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const i = ++id;
    pending.set(i, { resolve, reject });
    ws.send(JSON.stringify({ id: i, method, params }));
  });
  await new Promise((r) => { ws.onopen = r; });
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const x = pending.get(m.id); pending.delete(m.id);
      m.error ? x.reject(new Error(m.error.message)) : x.resolve(m.result);
    }
  };
  await send('Runtime.enable');
  await send('Page.enable');
  if (preset) {
    const body = preset.includes(':')
      ? { surfaceColor: preset.split(':')[0], fontColor: preset.split(':')[1] }
      : { style: preset };
    await send('Runtime.evaluate', {
      expression: `fetch('/api/settings',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(${JSON.stringify(body)})}).then(()=>location.reload())`,
    });
    await new Promise((r) => setTimeout(r, 1200));
  }
  if (target === 'settings') {
    await send('Runtime.evaluate', { expression: `document.querySelector('.titlebar-right .icon-btn').click()` });
  } else {
    await send('Runtime.evaluate', { expression: `document.querySelectorAll('.nav-item')[${Number(target)}].click()` });
  }
  await new Promise((r) => setTimeout(r, 400));
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(__dirname, '..', outName), Buffer.from(shot.data, 'base64'));
  console.log('SHOT:', outName);
  ws.close();
})().catch((e) => { console.error(e); process.exit(1); });
