// UI 回归脚本：无密码直开；模型配置 = 供应商连接 + 勾选启用模型；设置 / 配色 / 语言 / 调度
const fs = require('fs');
const path = require('path');

const KEY = process.env.TQ_TEST_KEY || 'sk-e2e-test-1234';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const cdpPort = process.env.TQ_CDP_PORT || '9222';
  const list = await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json();
  const page = list.find((x) => x.type === 'page');
  if (!page) throw new Error('no page target on 9222');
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
      errors.push(msg.params.args.map((a) => a.value || a.description).join(' '));
    }
  };
  const evalJs = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  const shot = async (name) => {
    try {
      const s = await Promise.race([
        send('Page.captureScreenshot', { format: 'png', fromSurface: true }),
        new Promise((_, rej) => setTimeout(() => rej(new Error('screenshot timeout')), 4000)),
      ]);
      if (s?.data) fs.writeFileSync(path.join(__dirname, '..', name), Buffer.from(s.data, 'base64'));
    } catch (e) { console.warn('[screenshot skipped]', name, e.message); }
  };
  const setVal = async (selector, value, index = 0) => {
    const ok = await evalJs(`(() => {
      const el = document.querySelectorAll(${JSON.stringify(selector)})[${index}];
      if (!el) return false;
      const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(value)});
      el.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`);
    if (!ok) throw new Error('input not found: ' + selector + '[' + index + ']');
  };
  const assert = (cond, msg) => { if (!cond) throw new Error('ASSERT: ' + msg); };
  const clickText = async (selector, text) => {
    const ok = await evalJs(`(() => {
      const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((x) => x.innerText.includes(${JSON.stringify(text)}));
      if (!el) return false; el.click(); return true;
    })()`);
    if (!ok) throw new Error('element not found: ' + selector + ' / ' + text);
  };
  const nav = async (i, ms = 500) => { await evalJs(`document.querySelectorAll('.nav-item')[${i}].click()`); await wait(ms); };

  await send('Runtime.enable');
  await send('Page.enable');
  await send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await send('Page.setWebLifecycleState', { state: 'active' }).catch(() => {});
  await send('Page.reload', { ignoreCache: true });
  await wait(1600);
  errors = [];

  // 1. 启动直接进入软件，无任何密码门禁
  assert(await evalJs(`!!document.body && !!document.querySelector('.composer textarea') && !document.querySelector('.model-lock-card')`), 'app opens directly without password');
  console.log('✓ app opens directly, no password gate anywhere');

  // 2. 进入「模型配置」：无密码，初始只有演示模型卡片
  await nav(2, 600);
  const title0 = await evalJs(`document.querySelector('.page-title')?.innerText || ''`);
  assert(title0 === '模型配置', 'models page title: ' + title0);
  assert(await evalJs(`document.querySelectorAll('input[type=password]').length === 0`), 'no password inputs on models page');
  assert(await evalJs(`!!document.querySelector('.demo-card') && document.querySelectorAll('.model-card:not(.demo-card)').length === 0`), 'demo card only initially');
  console.log('✓ models page opens directly with demo card & no password fields');

  // 3. 添加模型供应商：选择 DeepSeek 模板 → 默认勾选推荐模型 → 勾选 deepseek-reasoner → 追加自定义模型 ID
  await evalJs(`document.querySelector('.page-head .btn.primary').click()`);
  await wait(450);
  const templateCount = await evalJs(`document.querySelectorAll('.provider-card').length`);
  assert(templateCount >= 18, 'provider template cards rendered: ' + templateCount);
  await evalJs(`(() => { const b=[...document.querySelectorAll('.provider-card')].find(x=>x.innerText.includes('DeepSeek')); if (!b) throw new Error('no deepseek'); b.click(); })()`);
  await wait(450);
  let picks = await evalJs(`[...document.querySelectorAll('.modal-picks .model-pick-item')].map(e => ({ text: e.innerText, on: e.classList.contains('on') }))`);
  assert(picks.length === 2, 'deepseek template lists 2 models: ' + JSON.stringify(picks));
  assert(picks.filter((p) => p.on).length === 1 && picks.find((p) => p.on).text.includes('deepseek-chat'), 'default model pre-checked');
  await clickText('.modal-picks .model-pick-item', 'deepseek-reasoner');
  await wait(200);
  assert(await evalJs(`document.querySelectorAll('.modal-picks .model-pick-item.on').length === 2`), 'second model checked');
  // 追加自定义模型 ID 并勾选
  await setVal('.modal .template-config input[placeholder*="ep-xxx"]', 'deepseek-v3-custom');
  await clickText('.modal .template-config .btn', '添加');
  await wait(250);
  picks = await evalJs(`[...document.querySelectorAll('.modal-picks .model-pick-item')].map(e => ({ text: e.innerText, on: e.classList.contains('on') }))`);
  assert(picks.length === 3 && picks.filter((p) => p.on).length === 3, 'custom model id added & checked: ' + JSON.stringify(picks));
  assert(picks.some((p) => p.on && p.text.includes('deepseek-v3-custom') && p.text.includes('自定义')), 'custom tag shown');
  // 取消自定义后保留两个模板模型
  await clickText('.modal-picks .model-pick-item', 'deepseek-v3-custom');
  await wait(200);
  await setVal('.modal .template-config input[type=password]', KEY);
  await shot('preview-model-provider.png');
  console.log('✓ add provider modal: template + model checklist + custom model id');

  // 4. 保存供应商 → 卡片展示加密密钥与已启用模型数
  await evalJs(`document.querySelector('.modal-foot .btn.primary').click()`);
  await wait(1500);
  let pageText = await evalJs(`document.querySelector('.page-content')?.innerText || ''`);
  assert(pageText.includes('密钥已加密') && pageText.includes('1234'), 'encrypted key badge & last4 on card');
  assert(pageText.includes('已启用 2 个模型'), 'enabled count badge: ' + pageText.slice(0, 200));
  assert(!pageText.includes(KEY), 'plaintext key never shown');
  assert(await evalJs(`document.querySelectorAll('.model-card:not(.demo-card)').length === 1`), 'one provider card rendered');
  await shot('preview-models.png');
  console.log('✓ provider saved: encrypted key badge + 2 models enabled');

  // 5. 卡片上直接停用 / 启用模型，并追加自定义模型 ID
  await evalJs(`(() => { const card=document.querySelector('.model-card:not(.demo-card)'); const el=[...card.querySelectorAll('.model-pick')].find(x=>x.innerText.includes('deepseek-reasoner')); el.querySelector('.model-pick-main').click(); })()`);
  await wait(1200);
  let cardText = await evalJs(`document.querySelector('.model-card:not(.demo-card)')?.innerText || ''`);
  assert(cardText.includes('已启用 1 个模型'), 'disable model on card updates count: ' + cardText.slice(0, 120));
  await evalJs(`(() => { const card=document.querySelector('.model-card:not(.demo-card)'); const el=[...card.querySelectorAll('.model-pick')].find(x=>x.innerText.includes('deepseek-reasoner')); el.querySelector('.model-pick-main').click(); })()`);
  await wait(1200);
  cardText = await evalJs(`document.querySelector('.model-card:not(.demo-card)')?.innerText || ''`);
  assert(cardText.includes('已启用 2 个模型'), 're-enable model on card works');
  // 卡片追加自定义模型
  await setVal('.model-card:not(.demo-card) .model-add-row input', 'deepseek-v3-card');
  await evalJs(`document.querySelector('.model-card:not(.demo-card) .model-add-row .btn').click()`);
  await wait(1200);
  cardText = await evalJs(`document.querySelector('.model-card:not(.demo-card)')?.innerText || ''`);
  assert(cardText.includes('deepseek-v3-card') && cardText.includes('已启用 3 个模型'), 'add custom model on card works');
  // 停用刚加的自定义模型
  await evalJs(`(() => { const card=document.querySelector('.model-card:not(.demo-card)'); const el=[...card.querySelectorAll('.model-pick')].find(x=>x.innerText.includes('deepseek-v3-card')); el.querySelector('.model-pick-main').click(); })()`);
  await wait(1200);
  cardText = await evalJs(`document.querySelector('.model-card:not(.demo-card)')?.innerText || ''`);
  assert(cardText.includes('已启用 2 个模型'), 'custom model disabled again');
  console.log('✓ card checkboxes: disable / enable / add custom model');

  // 6. 编辑供应商：留空密钥保持不变
  await evalJs(`document.querySelector('.model-card:not(.demo-card) .icon-btn[title="编辑"]').click()`);
  await wait(500);
  const keepPh = await evalJs(`document.querySelector('.modal .template-config input[type=password]')?.placeholder || ''`);
  assert(keepPh.includes('已加密保存') && keepPh.includes('1234'), 'edit modal shows kept-key placeholder: ' + keepPh);
  assert(await evalJs(`document.querySelectorAll('.modal-picks .model-pick-item.on').length === 2`), 'edit modal pre-checks enabled models');
  await evalJs(`document.querySelector('.modal-foot .btn.primary').click()`);
  await wait(1400);
  pageText = await evalJs(`document.querySelector('.page-content')?.innerText || ''`);
  assert(!(await evalJs(`!!document.querySelector('.modal')`)), 'modal closed after save');
  assert(pageText.includes('密钥已加密') && pageText.includes('1234'), 'key kept after edit with blank key');
  console.log('✓ edit provider keeps encrypted key & enabled models');

  // 7. 岗位分配：可绑定已启用模型
  await nav(1, 600);
  assert((await evalJs(`document.querySelector('.page-title')?.innerText`)) === '岗位分配', 'roles page');
  await evalJs(`document.querySelector('.grid .card .icon-btn[title="编辑"]').click()`);
  await wait(450);
  const roleOpts = await evalJs(`[...document.querySelectorAll('.modal select option')].map(o => o.innerText)`);
  assert(roleOpts.some((x) => x.includes('deepseek-chat')) && roleOpts.some((x) => x.includes('deepseek-reasoner')), 'enabled models selectable in roles: ' + JSON.stringify(roleOpts));
  await evalJs(`document.querySelector('.modal-foot .btn').click()`);
  await wait(350);
  console.log('✓ role assignment lists enabled models:', roleOpts.filter((x) => x.includes('DeepSeek')).join(' | '));

  // 8. 设置弹窗：无密码区块；窗口颜色 + 字体颜色搭配
  await evalJs(`document.querySelector('[data-action="settings"]').click()`);
  await wait(450);
  const modalText = await evalJs(`document.querySelector('.modal-body')?.innerText || ''`);
  assert(!modalText.includes('密码'), 'settings modal contains no password section');
  assert(await evalJs(`document.querySelectorAll('.modal-body input[type=password]').length === 0`), 'settings modal has no password inputs');
  assert(modalText.includes('外观与显示') && modalText.includes('窗口界面颜色') && modalText.includes('字体颜色'), 'settings appearance sections present');
  await shot('preview-settings.png');
  await evalJs(`document.querySelectorAll('.color-picker')[0].querySelectorAll('.color-choice')[4].click()`);
  await evalJs(`document.querySelectorAll('.color-picker')[1].querySelectorAll('.color-choice')[2].click()`);
  await wait(250);
  await evalJs(`document.querySelector('.modal-foot .btn.primary').click()`);
  await wait(1000);
  const pairing = await evalJs(`document.documentElement.dataset.surface + '+' + document.documentElement.dataset.font`);
  assert(pairing === 'blue+white', 'color pairing applied: ' + pairing);
  await shot('preview-pair.png');
  console.log('✓ settings modal (no password) & color pairing:', pairing);

  // 9. 中英切换
  await evalJs(`document.querySelector('.titlebar-right .btn').click()`);
  await wait(750);
  const enTitle = await evalJs(`document.querySelector('.page-title')?.innerText`);
  assert(/Role Assignment/.test(enTitle), 'EN toggle shows English: ' + enTitle);
  const enNav = await evalJs(`document.querySelectorAll('.nav-item')[2].innerText`);
  assert(/Model Config/.test(enNav), 'nav EN: ' + enNav);
  await evalJs(`document.querySelector('.titlebar-right .btn').click()`);
  await wait(750);
  console.log('✓ EN toggle:', enTitle, '/', enNav);

  // 10. 刷新后数据与配置仍在，仍无密码门禁
  await evalJs(`location.reload()`);
  await wait(1600);
  assert(await evalJs(`!!document.querySelector('.composer textarea') && !document.querySelector('.model-lock-card')`), 'reload opens workflows directly');
  await nav(2, 700);
  pageText = await evalJs(`document.querySelector('.page-content')?.innerText || ''`);
  assert(pageText.includes('deepseek-chat') && pageText.includes('密钥已加密') && pageText.includes('已启用 2 个模型'), 'connection persisted after reload');
  console.log('✓ reload: provider, key & enabled models persisted, no lock');

  // 11. 任务下发
  await nav(0, 450);
  await evalJs(`(() => {
    const ta = document.querySelector('.composer textarea');
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
    setter.call(ta, '帮我设计一个客户管理系统，需要架构方案和测试用例');
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await wait(200);
  await evalJs(`document.querySelector('.composer-foot .btn.primary').click()`);
  await wait(2500);
  const msgCount = await evalJs(`document.querySelectorAll('.messages .msg').length`);
  assert(msgCount >= 3, 'dispatch produced messages: ' + msgCount);
  console.log('✓ UI dispatch: messages =', msgCount);
  await shot('preview-chat.png');

  // 12. 恢复默认设置并重载
  await evalJs(`fetch('/api/settings',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({surfaceColor:'white',fontColor:'black',fontSize:14,style:'layered',locale:'zh'})}).then(()=>location.reload())`);
  await wait(1600);
  assert(await evalJs(`!!document.querySelector('.composer textarea') && !document.querySelector('.model-lock-card')`), 'restored defaults reload direct');
  const leftPw = await evalJs(`document.querySelectorAll('input[type=password]').length`);
  assert(leftPw === 0, 'no password inputs remain on workflows page');
  console.log('✓ defaults restored & direct reload');

  console.log('ERRORS:', errors.length ? errors : 'none');
  ws.close();
  if (errors.length) process.exit(1);
})().catch((e) => { console.error(e); process.exit(1); });
