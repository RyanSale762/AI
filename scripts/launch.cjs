const { spawn } = require('child_process');
const path = require('path');
const electronExe = require('electron');

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;

const child = spawn(electronExe, [path.join(__dirname, '..'), '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', ...process.argv.slice(2)], {
  env,
  stdio: 'inherit',
});

child.on('exit', (code) => process.exit(code ?? 0));
