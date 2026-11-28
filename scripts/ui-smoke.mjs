import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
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
  console.log('SKIP: no Chrome/Edge binary found. Set NETMON_BROWSER_PATH to enable the UI smoke test.');
  process.exit(0);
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

const tempDir = mkdtempSync(join(tmpdir(), 'netmon-ui-'));
let devProcess;
let browser;

try {
  // A leftover dev server would answer on these ports with its own state file.
  killProjectProcesses();
  await new Promise((resolvePromise) => setTimeout(resolvePromise, 300));
  for (const port of [8787, 5173]) {
    if (await portBusy(port)) {
      throw new Error(`Port ${port} is already in use. Stop the existing server and retry 'npm run test:ui'.`);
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
  assert.doesNotMatch(outputRef.value, /EADDRINUSE/, 'dev servers must start on their configured ports');
  const initialDevices = await (await fetch(`${apiUrl}/api/devices`)).json();
  assert.equal(initialDevices.length, 8, 'smoke test must start from the isolated seeded state');

  browser = await chromium.launch({ executablePath: browserPath, headless: true, args: ['--no-sandbox'] });
  const page = await browser.newPage();
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));

  await page.goto(webUrl, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.device-table tbody tr');
  assert.equal(await page.locator('h1').innerText(), 'Network overview');
  assert.equal(await page.locator('.device-table tbody tr').count(), 8);

  // Regression guard: /api.ts must be served by Vite as JavaScript, not proxied to the API as HTML.
  const moduleResponse = await page.request.get(`${webUrl}/api.ts`);
  assert.match(moduleResponse.headers()['content-type'] ?? '', /javascript/);

  await page.getByRole('button', { name: '+ Add device' }).click();
  await page.getByLabel('Name', { exact: true }).fill('ui-smoke-device');
  await page.getByLabel('Host / IP').fill('203.0.113.1');
  await page.getByRole('button', { name: 'Add device', exact: true }).last().click();
  await page.waitForTimeout(1000);
  assert.equal(await page.locator('.device-table tbody tr').count(), 9);

  const newRow = page.locator('.device-table tbody tr').filter({ hasText: 'ui-smoke-device' });
  await newRow.getByTitle('Run check now').click();
  await page.waitForTimeout(600);
  assert.equal((await newRow.locator('td').nth(5).innerText()).trim(), '100%');
  await newRow.getByTitle('Disable device').click();
  await page.waitForTimeout(600);
  assert.match(await newRow.locator('.status-pill').innerText(), /Disabled/);

  await page.locator('.search-input').fill('fw-perimeter');
  await page.waitForTimeout(200);
  assert.equal(await page.locator('.device-table tbody tr').count(), 1);

  // Force two failures on the seeded down device so an incident exists without waiting 10s.
  const devices = await (await page.request.get(`${apiUrl}/api/devices`)).json();
  const downDevice = devices.find((device) => device.name === 'fw-perimeter');
  assert.ok(downDevice, 'seeded down device is present');
  await page.request.post(`${apiUrl}/api/devices/${downDevice.id}/check`);
  await page.request.post(`${apiUrl}/api/devices/${downDevice.id}/check`);

  await page.getByRole('button', { name: /Incidents/ }).click();
  await page.waitForSelector('.incident');
  const ackButton = page.locator('.incident .text-button:not([disabled])').first();
  if (await ackButton.count()) {
    await ackButton.click();
    await page.waitForTimeout(600);
    assert.match(await page.locator('.incident .text-button[disabled]').first().innerText(), /Acknowledged/);
  }

  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: /Devices/ }).click();
  await page.locator('.search-input').fill('ui-smoke-device');
  await page.waitForTimeout(200);
  const target = page.locator('.device-table tbody tr').filter({ hasText: 'ui-smoke-device' });
  await target.getByTitle('Delete device').click();
  await page.waitForTimeout(700);
  assert.equal(await page.locator('.device-table tbody tr').count(), 0);

  assert.deepEqual(pageErrors, [], 'browser should not report uncaught page errors');
  console.log('UI smoke test passed');
} finally {
  await browser?.close();
  if (devProcess?.pid) {
    if (process.platform === 'win32') {
      spawnSync('taskkill', ['/T', '/F', '/PID', String(devProcess.pid)], { stdio: 'ignore' });
    } else {
      devProcess.kill('SIGTERM');
    }
  }
  // npm/cmd can orphan tsx and vite children; find them by project path.
  killProjectProcesses();
  await new Promise((resolvePromise) => setTimeout(resolvePromise, 700));
  rmSync(tempDir, { recursive: true, force: true });
}
