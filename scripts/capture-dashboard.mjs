import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outputDir = join(root, 'docs');
const outputFile = join(outputDir, 'dashboard.png');
const apiUrl = 'http://localhost:8787';
const webUrl = 'http://localhost:5173';

function findBrowser() {
  if (process.env.NETMON_BROWSER_PATH) return process.env.NETMON_BROWSER_PATH;
  const candidates = [
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ];
  return candidates.find((candidate) => existsSync(candidate));
}

const browserPath = findBrowser();
if (!browserPath) {
  console.error('No Chrome/Edge binary found. Set NETMON_BROWSER_PATH to capture the dashboard screenshot.');
  process.exit(1);
}

function killProjectProcesses() {
  if (process.platform !== 'win32') return;
  const pattern = root.replace(/\\/g, '\\\\');
  const script = "$p = '" + pattern + "'; Get-CimInstance Win32_Process | "
    + "Where-Object { $_.ProcessId -ne " + process.pid + " -and $_.CommandLine -match $p "
    + "-and $_.Name -in @('node.exe','cmd.exe','esbuild.exe') } | "
    + "ForEach-Object { taskkill /T /F /PID $_.ProcessId 2>$null }";
  spawnSync('powershell.exe', ['-NoProfile', '-Command', script], { stdio: 'ignore' });
}

async function portBusy(port) {
  return new Promise((resolveBusy) => {
    const socket = connect({ host: '127.0.0.1', port });
    socket.once('connect', () => { socket.destroy(); resolveBusy(true); });
    socket.once('error', () => { socket.destroy(); resolveBusy(false); });
    socket.setTimeout(500, () => { socket.destroy(); resolveBusy(false); });
  });
}

async function waitFor(url, outputRef, timeoutMs = 40_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      // server not up yet
    }
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 300));
  }
  throw new Error(`Timed out waiting for ${url}. Dev server output:\n${outputRef.value}`);
}

const tempDir = mkdtempSync(join(tmpdir(), 'netmon-shot-'));
let devProcess;
let browser;

try {
  // Use isolated state so the screenshot has predictable demo content.
  killProjectProcesses();
  await new Promise((resolvePromise) => setTimeout(resolvePromise, 300));
  for (const port of [8787, 5173]) {
    if (await portBusy(port)) {
      throw new Error(`Port ${port} is already in use. Stop the existing server and retry.`);
    }
  }

  const command = process.platform === 'win32' ? 'cmd.exe' : 'npm';
  const args = process.platform === 'win32' ? ['/d', '/s', '/c', 'npm run dev'] : ['run', 'dev'];
  devProcess = spawn(command, args, {
    cwd: root,
    shell: false,
    env: {
      ...process.env,
      NETMON_DATA_FILE: join(tempDir, 'state.json'),
      NETMON_TIMESERIES_FILE: join(tempDir, 'checks.jsonl'),
      NETMON_DEVICES_FILE: '',
      NETMON_API_TOKEN: '',
      NETMON_API_TOKENS: '',
      NETMON_WEBHOOK_URL: '',
      PORT: '8787',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const outputRef = { value: '' };
  devProcess.stdout.on('data', (chunk) => { outputRef.value += chunk.toString(); });
  devProcess.stderr.on('data', (chunk) => { outputRef.value += chunk.toString(); });

  await waitFor(`${apiUrl}/api/health`, outputRef);
  await waitFor(`${webUrl}/`, outputRef);

  browser = await chromium.launch({ executablePath: browserPath, headless: true, args: ['--no-sandbox'] });
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1 });
  await page.goto(webUrl, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.device-table tbody tr');

  const devices = await (await page.request.get(`${apiUrl}/api/devices`)).json();
  const byName = (name) => devices.find((device) => device.name === name);
  for (const name of ['core-sw-01', 'edge-rtr-01', 'api-gateway', 'db-primary', 'branch-sw-04']) {
    const device = byName(name);
    if (device) await page.request.post(`${apiUrl}/api/devices/${device.id}/check`);
  }
  const downDevice = byName('fw-perimeter');
  if (downDevice) {
    await page.request.post(`${apiUrl}/api/devices/${downDevice.id}/check`);
    await page.request.post(`${apiUrl}/api/devices/${downDevice.id}/check`);
  }

  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.device-table tbody tr');
  if (downDevice) await page.getByText('Unreachable', { exact: false }).first().waitFor({ timeout: 5_000 });

  mkdirSync(outputDir, { recursive: true });
  await page.screenshot({ path: outputFile, fullPage: true });
  console.log(`Saved ${outputFile}`);
} finally {
  if (browser) await browser.close();
  if (devProcess && devProcess.pid) {
    if (process.platform === 'win32') {
      spawnSync('taskkill', ['/T', '/F', '/PID', String(devProcess.pid)], { stdio: 'ignore' });
    } else {
      devProcess.kill('SIGTERM');
    }
  }
  await new Promise((resolvePromise) => setTimeout(resolvePromise, 300));
  killProjectProcesses();
  rmSync(tempDir, { recursive: true, force: true });
}
