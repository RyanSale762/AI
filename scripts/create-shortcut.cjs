// 使用 Electron 内置 shell.writeShortcutLink 创建桌面快捷方式（无需 PowerShell COM）
const { app, shell } = require('electron');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const posArgs = process.argv.slice(2).filter((a) => !a.startsWith('-'));
const exePath = path.resolve(posArgs[0] || path.join(root, 'release', 'win-unpacked', 'PolyCanto.exe'));
const shortcutName = posArgs[1] || 'PolyCanto';

app.disableHardwareAcceleration();
app.whenReady().then(() => {
  try {
    if (!fs.existsSync(exePath)) throw new Error('找不到可执行文件: ' + exePath);
    // 优先用户桌面；若环境无用户桌面目录则回退到公共桌面
    let desk = app.getPath('desktop');
    if (!fs.existsSync(desk)) {
      const pub = path.join(process.env.PUBLIC || 'C:\\Users\\Public', 'Desktop');
      if (fs.existsSync(pub)) desk = pub;
    }
    if (!fs.existsSync(desk)) throw new Error('找不到桌面目录: ' + desk);
    const lnkPath = path.join(desk, `${shortcutName}.lnk`);
    const ok = shell.writeShortcutLink(lnkPath, 'create', {
      target: exePath,
      cwd: path.dirname(exePath),
      args: '',
      description: 'PolyCanto 测试版b1.0 · by 梦晰',
      icon: exePath,
      iconIndex: 0,
      appUserModelId: 'com.tianqi.agentstudio',
    });
    console.log('SHORTCUT:', lnkPath, ok && fs.existsSync(lnkPath) ? '(OK)' : '(FAILED)');
    app.exit(ok ? 0 : 1);
  } catch (e) {
    console.error('创建快捷方式失败:', e.message);
    app.exit(1);
  }
});
