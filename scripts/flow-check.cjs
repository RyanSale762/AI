// 岗位流程图 & 自动 @ 交接 UI 回归
const fs = require('fs');
const path = require('path');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const cdpPort = process.env.TQ_CDP_PORT || '9223';
  const apiPort = process.env.TQ_API_PORT || '17990';
  const list = await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json();
  const page = list.find((x) => x.type === 'page');
  if (!page) throw new Error('no page target on ' + cdpPort);
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0;
  const pending = new Map();
  let errors = [];
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const myId = ++id; pending.set(myId, { resolve, reject });
    ws.send(JSON.stringify({ id: myId, method, params }));
  });
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id); pending.delete(msg.id);
      msg.error ? p.reject(new Error(msg.error.message)) : p.resolve(msg.result);
    } else if (msg.method === 'Runtime.exceptionThrown') {
      errors.push(msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text);
    } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
      errors.push(msg.params.args.map((a) => a.value || a.description || '').join(' '));
    }
  };
  const evalJs = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  const shot = async (name) => {
    for (const fromSurface of [true, false]) {
      try {
        const s = await Promise.race([
          send('Page.captureScreenshot', { format: 'png', fromSurface }),
          new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 4000)),
        ]);
        if (s?.data) { fs.writeFileSync(path.join(__dirname, '..', name), Buffer.from(s.data, 'base64')); return; }
      } catch (e) { /* try next */ }
    }
    console.warn('[screenshot skipped]', name);
  };
  const assert = (cond, msg) => { if (!cond) throw new Error('ASSERT: ' + msg); };
  const api = async (p, opt = {}) => {
    const r = await fetch(`http://127.0.0.1:${apiPort}${p}`, { headers: { 'Content-Type': 'application/json' }, ...opt });
    const j = await r.json().catch(() => null);
    if (!r.ok) throw new Error(`API ${p} ${r.status}: ${JSON.stringify(j)}`);
    return j;
  };
  const mouse = (type, x, y, extra = {}) => send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, ...extra });

  await send('Runtime.enable');
  await send('Page.enable');
  await send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await send('Page.setWebLifecycleState', { state: 'active' }).catch(() => {});

  // 重置流程状态：全部岗位参与、清空布局
  {
    const allRoles = (await api('/api/roles')).filter((r) => r.enabled).sort((a, b) => a.sort_order - b.sort_order);
    const wf0 = (await api('/api/workflows'))[0];
    await api(`/api/workflows/${wf0.id}`, { method: 'PUT', body: JSON.stringify({ role_ids: allRoles.map((r) => r.id), flow_layout: {} }) });
  }
  await send('Page.reload', { ignoreCache: true });
  await wait(1800);
  errors = [];

  const flowState = () => evalJs(`(() => {
    const nodes = [...document.querySelectorAll('.flow-node')];
    const canvas = document.querySelector('.flow-canvas')?.getBoundingClientRect();
    return {
      count: nodes.length,
      on: nodes.filter(n => n.classList.contains('on')).length,
      nodes: nodes.map(n => ({
        name: n.querySelector('.flow-node-name')?.innerText,
        step: n.querySelector('.flow-step')?.innerText.trim(),
        on: n.classList.contains('on'),
        x: Math.round(n.getBoundingClientRect().left),
        y: Math.round(n.getBoundingClientRect().top),
        cx: Math.round(n.getBoundingClientRect().left + n.getBoundingClientRect().width / 2),
        cy: Math.round(n.getBoundingClientRect().top + n.getBoundingClientRect().height / 2),
      })),
      canvas: canvas ? { x: Math.round(canvas.left), y: Math.round(canvas.top), w: Math.round(canvas.width), h: Math.round(canvas.height) } : null,
      links: document.querySelectorAll('.flow-link').length,
    };
  })()`);

  // 1. 流程图渲染
  let st = await flowState();
  assert(st.count === 8 && st.on === 8, `8 roles all active by default (got count=${st.count}, on=${st.on})`);
  assert(st.nodes.map((n) => n.step).join(',') === '1,2,3,4,5,6,7,8', 'steps numbered 1..8 top-down: ' + st.nodes.map((n) => n.step).join(','));
  assert(st.links === 7, '7 connector arrows: ' + st.links);
  console.log('✓ flowchart renders 8 role nodes, numbering and 7 arrows');
  await shot('preview-flow.png');

  // 2. 拖动「系统架构师」到最上方
  const arch = st.nodes.find((n) => n.name.includes('架构师'));
  const topNode = st.nodes[0];
  assert(arch && topNode, 'architect and first node exist');
  const targetY = st.canvas.y + 2 + 26;
  await mouse('mousePressed', arch.cx, arch.cy);
  const steps = 10;
  for (let i = 1; i <= steps; i += 1) {
    const y = arch.cy + ((targetY - arch.cy) * i) / steps;
    const x = arch.cx + ((topNode.cx - arch.cx) * i) / steps;
    await mouse('mouseMoved', x, y);
    await wait(25);
  }
  await mouse('mouseReleased', topNode.cx, targetY);
  await wait(1000);
  st = await flowState();
  const archAfter = st.nodes.find((n) => n.name.includes('架构师'));
  assert(archAfter.step === '1', 'dragged architect becomes step 1, got ' + archAfter.step);
  assert(archAfter.y < st.nodes.find((n) => n.name.includes('调度')).y, 'architect positioned above coordinator');
  const wfs = await api('/api/workflows');
  const layout = JSON.parse(wfs[0].flow_layout || '{}');
  const archId = Object.keys(layout).find((k) => wfs[0].role_ids.includes(k));
  assert(Object.values(layout).some((p) => Number(p.y) < 40), 'flow_layout saved with dragged y: ' + JSON.stringify(layout).slice(0, 160));
  assert(Object.keys(layout).length === 8, 'flow_layout saved positions for all 8 roles');
  console.log('✓ drag moves node, updates step order & persists flow_layout');

  // 3. 点击节点（不拖动）切换参与状态
  const tester = st.nodes.find((n) => n.name.includes('测试'));
  await mouse('mousePressed', tester.cx, tester.cy);
  await wait(60);
  await mouse('mouseReleased', tester.cx, tester.cy);
  await wait(800);
  st = await flowState();
  assert(st.on === 7, 'click toggles node off (on=' + st.on + ')');
  let wfNow = (await api('/api/workflows'))[0];
  assert(JSON.parse(wfNow.role_ids).length === 7, 'role_ids persisted after click toggle');
  assert(st.nodes.map((n) => n.step).filter((s) => /^\d+$/.test(s)).sort((a, b) => Number(a) - Number(b)).join(',') === '1,2,3,4,5,6,7', 'steps renumbered after deselect: ' + st.nodes.map((n) => n.step).join(','));
  const activeSteps = st.nodes.filter((n) => n.on).map((n) => Number(n.step)).sort((a, b) => a - b);
  assert(activeSteps.join(',') === '1,2,3,4,5,6,7', 'active steps 1..7: ' + activeSteps.join(','));
  console.log('✓ click node toggles participation and renumbers steps');

  // 4. 刷新后布局与选中状态保持
  await send('Page.reload', { ignoreCache: true });
  await wait(1600);
  st = await flowState();
  assert(st.on === 7 && st.nodes.find((n) => n.name.includes('架构师')).step === '1', 'layout & selection persist after reload');
  console.log('✓ layout & selection persist after reload');

  // 5. 通过 API 设置两岗位链路：架构师(上) → 产品经理(下)，验证自动 @ 交接消息
  const roles = await api('/api/roles');
  const boot = await api('/api/bootstrap');
  const wfId = boot.workflows[0].id;
  const pm = roles.find((r) => r.code === 'pm');
  const archR = roles.find((r) => r.code === 'architect');
  await api(`/api/workflows/${wfId}`, {
    method: 'PUT',
    body: JSON.stringify({ role_ids: [pm.id, archR.id], flow_layout: { [pm.id]: { x: 30, y: 240 }, [archR.id]: { x: 30, y: 20 } } }),
  });
  await send('Page.reload', { ignoreCache: true });
  await wait(1600);
  st = await flowState();
  const onNodes = st.nodes.filter((n) => n.on).sort((a, b) => Number(a.step) - Number(b.step));
  assert(onNodes.length === 2 && onNodes[0].name.includes('架构师') && onNodes[0].step === '1' && onNodes[1].name.includes('产品经理') && onNodes[1].step === '2', '2-role chain order: ' + onNodes.map((n) => n.name + '#' + n.step).join(' → '));
  assert(st.links === 1, 'one connector between 2 active roles');
  await evalJs(`(() => { const el = document.querySelector('.composer textarea'); const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set; set.call(el, '请协作完成一份登录模块交接说明'); el.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  const doneBefore = await evalJs(`document.querySelectorAll('.messages .handoff-line.done').length`);
  await wait(120);
  await evalJs(`document.querySelector('.composer .btn.primary').click()`);
  for (let i = 0; i < 60; i += 1) {
    const doneNow = await evalJs(`document.querySelectorAll('.messages .handoff-line.done').length`);
    if (doneNow > doneBefore) break;
    await wait(250);
  }
  await wait(400);
  const chat = await evalJs(`(() => {
    const msgs = [...document.querySelectorAll('.messages .msg:not(.user):not(.system)')].slice(-2).map(m => ({
      name: m.querySelector('.msg-name')?.innerText,
      badges: [...m.querySelectorAll('.msg-head .badge')].map(b => b.innerText.trim()),
      text: m.querySelector('.msg-bubble')?.innerText.slice(0, 80),
      handoff: m.querySelector('.handoff-line:not(.done)')?.innerText || '',
      done: m.querySelector('.handoff-line.done')?.innerText || '',
      full: m.querySelector('.msg-bubble')?.innerText || '',
    }));
    return { msgs, user: [...document.querySelectorAll('.messages .msg.user .msg-bubble')].map(n => n.innerText) };
  })()`);
  assert(chat.msgs.length === 2, 'two role outputs rendered: ' + chat.msgs.length);
  const [m1, m2] = chat.msgs;
  assert(m1.badges.includes('第 1 棒') && m2.badges.includes('第 2 棒'), 'step badges: ' + JSON.stringify([m1.badges, m2.badges]));
  assert(m2.badges.some((b) => b.includes('接自 @系统架构师')), 'second role shows handoff source: ' + JSON.stringify(m2.badges));
  assert(m1.handoff.includes('已自动 @产品经理 交接工作'), 'handoff chip on first output: ' + m1.handoff);
  assert(m2.done.includes('全部岗位已完成协作') && !m2.handoff, 'chain done marker on last output: ' + m2.done);
  assert(m1.full.includes('@产品经理'), 'first output content auto-mentions next role');
  console.log('✓ chain dispatch: 架构师 → 产品经理 with auto @handoff badges & markers');
  await shot('preview-flow-chat.png');

  // 6. 模型配置：火山引擎方舟模板存在
  await evalJs(`document.querySelectorAll('.nav-item')[2].click()`);
  await wait(700);
  await evalJs(`document.querySelector('.page-head .btn.primary').click()`);
  await wait(500);
  const tplInfo = await evalJs(`(() => {
    const cards = [...document.querySelectorAll('.provider-card')];
    const ark = cards.find(c => c.innerText.includes('火山引擎'));
    return { total: cards.length, hasArk: !!ark, text: ark?.innerText || '' };
  })()`);
  assert(tplInfo.hasArk && tplInfo.text.includes('火山引擎方舟'), 'Volcengine Ark template listed: ' + JSON.stringify(tplInfo));
  await evalJs(`([...document.querySelectorAll('.provider-card')].find(c => c.innerText.includes('火山引擎'))).click()`);
  await wait(400);
  const arkForm = await evalJs(`(() => {
    const modal = document.querySelector('.modal');
    const text = modal.innerText;
    return { hasKeyField: text.includes('API Key'), base: text.includes('ark.cn-beijing.volces.com/api/v3'), hasModels: text.includes('doubao-seed') };
  })()`);
  assert(arkForm.hasKeyField && arkForm.base && arkForm.hasModels, 'Ark config prefilled: ' + JSON.stringify(arkForm));
  console.log('✓ 火山引擎方舟 · 豆包 template present & prefilled in Model Config');
  await shot('preview-flow-ark.png');

  assert(errors.length === 0, 'console errors: ' + errors.join(' | '));
  console.log('\nFLOW UI CHECK PASSED (no console errors)');
  ws.close();
  process.exit(0);
})().catch((e) => { console.error('FLOW UI CHECK FAILED:', e.message); process.exit(1); });
