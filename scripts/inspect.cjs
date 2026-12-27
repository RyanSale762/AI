const fs = require('fs');
const path = require('path');

(async () => {
  const list = await (await fetch('http://127.0.0.1:9222/json/list')).json();
  const page = list.find((x) => x.type === 'page');
  if (!page) throw new Error('No CDP page found');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  const errors = [];
  let id = 0;
  const pending = new Map();
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const myId = ++id;
    pending.set(myId, { resolve, reject });
    ws.send(JSON.stringify({ id: myId, method, params }));
  });
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id); pending.delete(msg.id);
      msg.error ? p.reject(new Error(msg.error.message)) : p.resolve(msg.result);
    } else if (msg.method === 'Runtime.exceptionThrown') {
      errors.push(msg.params.exceptionDetails.text + ' ' + (msg.params.exceptionDetails.exception?.description || ''));
    } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
      errors.push(msg.params.args.map((a) => a.value || a.description).join(' '));
    }
  };
  await send('Runtime.enable');
  await send('Page.enable');
  if (process.env.RELOAD) {
    await send('Page.reload', { ignoreCache: true });
    await new Promise((r) => setTimeout(r, 1200));
  }
  const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  const out = path.join(__dirname, '..', 'preview.png');
  fs.writeFileSync(out, Buffer.from(shot.data, 'base64'));
  const dom = await send('Runtime.evaluate', { expression: 'document.body.innerText.slice(0,1200)', returnByValue: true });
  console.log('SCREENSHOT:', out);
  console.log('TEXT:', dom.result.value.replace(/\n+/g, ' | '));
  console.log('ERRORS:', errors.length ? errors : 'none');
  ws.close();
})().catch((e) => { console.error(e); process.exit(1); });
