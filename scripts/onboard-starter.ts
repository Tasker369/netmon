import { onboard } from '../src/server/starter.js';

const port = process.env.PORT ?? '8787';
const baseUrl = process.env.NETMON_API_URL ?? `http://localhost:${port}`;

async function main(): Promise<void> {
  try {
    const health = await fetch(`${baseUrl}/api/health`, { signal: AbortSignal.timeout(2_000) });
    if (!health.ok) throw new Error(`HTTP ${health.status}`);
  } catch (error) {
    console.error(`NetMon API is not reachable at ${baseUrl}. Start it with 'npm run dev' first.`);
    if (error instanceof Error) console.error(`  (${error.message})`);
    process.exitCode = 1;
    return;
  }

  try {
    const result = await onboard(baseUrl, { removeDemo: process.env.NETMON_KEEP_DEMO !== 'true' });
    console.log(
      `Starter onboarding complete: ${result.created.length} created, ` +
      `${result.skipped.length} skipped, ${result.removed.length} demo devices removed.`,
    );
    if (result.created.length) console.log(`  Created: ${result.created.join(', ')}`);
    if (result.skipped.length) console.log(`  Skipped: ${result.skipped.join(', ')}`);
    if (result.removed.length) console.log(`  Removed demo: ${result.removed.join(', ')}`);
    console.log('Refresh the dashboard to see the result.');
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'Onboarding failed');
    process.exitCode = 1;
  }
}

await main();
