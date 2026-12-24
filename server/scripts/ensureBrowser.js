import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { spawnSync } from 'child_process';
import { chromium } from 'playwright';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const serverRoot = path.resolve(__dirname, '..');

function checkExists() {
  try {
    const execPath = chromium.executablePath();
    return { exists: Boolean(execPath && fs.existsSync(execPath)), execPath };
  } catch {
    return { exists: false, execPath: null };
  }
}

const initial = checkExists();
if (initial.exists) {
  console.log(`✅ Playwright Chromium ready: ${initial.execPath}`);
  process.exit(0);
}

console.log(`ℹ️ Playwright Chromium not found at ${initial.execPath || 'expected path'}. Installing now...`);
const cliPath = path.join(serverRoot, 'node_modules', 'playwright', 'cli.js');
if (!fs.existsSync(cliPath)) {
  console.warn('⚠️ Playwright CLI not found yet. Run "npm run ensure:browser" after installation completes.');
  process.exit(0);
}

const result = spawnSync(process.execPath, [cliPath, 'install', 'chromium'], {
  cwd: serverRoot,
  stdio: 'inherit',
});

if (result.status !== 0) {
  console.warn(
    '⚠️ Automatic Chromium download did not finish (possibly offline). ' +
      'Run "npm run ensure:browser" once connected to the internet before clicking Fetch Profiles.'
  );
  process.exit(0);
}

const after = checkExists();
if (after.exists) {
  console.log(`✅ Playwright Chromium installed: ${after.execPath}`);
} else {
  console.warn(`⚠️ Chromium still missing at ${after.execPath}. Run "npm run ensure:browser" manually.`);
}
