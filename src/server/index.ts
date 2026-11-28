import { createApp } from './app.js';
import { config } from './config.js';
import { Store } from './store.js';

const store = new Store(config.dataFile);
const app = createApp({
  store,
  webRoot: config.webRoot,
  tickMs: config.pollIntervalMs,
  port: config.port,
});

app.start();

function shutdown(): void {
  app.stop();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
