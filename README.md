# NetMon — Local Network Monitoring Prototype

A runnable local prototype for device polling and health checks. It includes a TypeScript/Node polling API, incident rules, live SSE updates, JSON persistence, and a React operations dashboard.

> Scope: this is a prototype, not a production monitoring platform. It ships with simulated probes so the UI is useful immediately; real TCP, HTTP, and HTTPS probes are implemented and selectable.
>
> Security: this is a localhost/internal-lab prototype. Authentication is optional and **off by default** so the demo works immediately; enable bearer tokens before any non-local use. All IP addresses in the demo data and examples are RFC 5737 documentation ranges, and any token-like values are environment-variable references rather than real credentials.

## Why NetMon?

NetMon answers a simple question: **is this device or service reachable right now, and how long did it take?** It runs locally, checks targets on a schedule, keeps a short rolling history, and turns repeated failures into incidents you can acknowledge.

Built as a learning/portfolio project to practice:

- polling and bounded concurrency in Node;
- alert lifecycle rules — strikes, deduplication, acknowledgement, resolution;
- real `tcp`, `http`, and `https` probes with TLS policy and environment-backed headers;
- live Server-Sent Events feeding a React dashboard;
- versioned, atomic JSON persistence with corruption quarantine and an append-only check log;
- optional bearer-token authentication with viewer/operator/admin roles;
- SSRF-aware target resolution, security headers, and incident webhooks;
- Docker Compose packaging and testable API design with unit, integration, and browser smoke tests in CI.

## Quick start

```bash
cd netmon
npm install
npm run dev
```

- Dashboard: http://localhost:5173
- API: http://localhost:8787/api/summary

`npm run dev` starts the API (with hot reload) and the Vite dev server together. The Vite dev server proxies `/api/…` to the API. The proxy uses a regex rule (`^/api/`) so it never intercepts the frontend's own `/api.ts` module.

For a production-style local run:

```bash
npm run build
npm start
```

The API then serves the built dashboard from `dist-web` on http://localhost:8787.

With Docker Compose:

```bash
docker compose up --build
```

The container builds both the server and dashboard, serves on port `8787`, and stores state and check logs in a named volume.

## Try it in 60 seconds

1. Run `npm install && npm run dev`.
2. Open http://localhost:5173. Eight simulated devices are seeded, so no real network is needed.
3. Click **+ Add device**, name it `demo-check`, leave check type as **Simulated**, and submit.
4. Click the **Run check now** icon on the new row. Uptime becomes 100% and a latency value appears.
5. Open the **Incidents** tab, then force two checks on `fw-perimeter` (the seeded down device). A `down` incident appears; click **Acknowledge**.
6. Delete `demo-check` from the device table when you’re done.

State is written to `data/state.json` (gitignored). If you want a clean slate, stop the server and delete that file.

Other commands:

```bash
npm test           # unit, API integration, and persistence tests
npm run typecheck  # TypeScript checks for server and web
npm run build      # type-check web + bundle with Vite
npm run test:ui    # browser smoke test (skips cleanly if no Chrome/Edge is installed)
npm run screenshot # capture docs/dashboard.png from an isolated demo instance
npm run onboard:starter  # add five real starter devices, remove the demo devices
```

`npm run test:ui` starts its own dev servers against an isolated temporary state file, verifies the dashboard renders and its controls work, and asserts that `/api.ts` is served as JavaScript. The same checks run in GitHub Actions via `.github/workflows/ci.yml`.

## What's included

| Capability | Details |
| --- | --- |
| Device registry | Name, host, site, kind, check type, interval, timeout, latency threshold, enable/disable |
| Health probes | `tcp` (socket connect), `http`/`https` (GET with TLS policy, headers, status/body assertions, redirects), `simulated` (deterministic demo behaviour) |
| Polling engine | Global 5s tick with per-device intervals, bounded concurrency (8), per-device in-flight guard |
| Device status | `up`, `failing` (1 of 2 strikes), `down` (incident open), `degraded`, `unknown`, `disabled` |
| Rolling history | Configurable cap (default 120 checks per device) in `data/state.json` |
| Incident rules | 2 consecutive failures → critical `down`; 1 success → resolve; 3 slow checks → warning `degraded` |
| Incident dedupe | At most one open incident per device and type; manual acknowledgement; deleting a device purges its incidents |
| Persistence | Versioned schema (`version: 1`), atomic temp-file + fsync + rename writes, corrupt files quarantined rather than silently reset |
| Export | `GET /api/export` returns a detached snapshot of devices, incidents, history, and streaks |
| Check log | Every result is appended to `data/checks.jsonl`; `GET /api/checks` filters by device with a bounded limit |
| Authentication | Optional bearer tokens with viewer (read), operator (checks/acknowledge), and admin (all writes) roles; off in demo mode |
| Target policy | DNS resolution is validated before connecting; private/loopback/link-local targets are blocked in authenticated mode unless explicitly allowed |
| Security headers | CSP, `nosniff`, `X-Frame-Options`, `Referrer-Policy`, and `Permissions-Policy` on every response |
| Notifications | Incident open/resolve/acknowledge events POST to a configurable webhook with optional bearer auth |
| Packaging | Multi-stage `Dockerfile` and `docker-compose.yml` with a persistent data volume and healthcheck |
| Live updates | Server-Sent Events (`/api/stream`) plus a 20s client refresh fallback |
| Dashboard | KPIs, searchable/filterable device table, sparklines, latency history chart, incident feed |
| Starter onboarding | `npm run onboard:starter` adds five real devices, removes the eight demos, and is safe to re-run |
| Test coverage | 57 automated tests: alert rules, TCP/HTTP/HTTPS probes, TLS, credential-safe redirects, auth/RBAC, security headers, target policy, webhooks, validation, API integration, SSE, persistence, check log, inventory import, starter onboarding, and the Vite proxy regression guard |

## Dashboard

![NetMon dashboard](docs/dashboard.png)

The overview shows KPI cards, the live device table with per-device sparklines, a detail/history panel, and the incident feed. Regenerate the screenshot with `npm run screenshot` — it starts an isolated demo instance, forces a few checks so the data is visible, and captures the full page.

## Architecture

```
src/server/
  index.ts        bootstrap: load store, start app, handle signals
  app.ts          HTTP factory: routing, auth, SSE, security headers, static files
  auth.ts         bearer-token parsing and viewer/operator/admin role checks
  config.ts       environment configuration and defaults
  poller.ts       TCP/HTTP/HTTPS/simulated probes, scheduling, error isolation
  target-policy.ts  DNS/SSRF validation and pinned lookups
  alerts.ts       pure incident evaluation rules
  store.ts        state mutations, atomic writes, inventory import, notifications
  notifier.ts     incident webhook delivery
  timeseries.ts   append-only JSONL check log
  validation.ts   shared API/inventory input validation
  service.ts      device status derivation and summary aggregation
  types.ts        shared domain types
  seed.ts         demo devices
  starter.ts      starter device onboarding logic
src/web/
  App.tsx              dashboard composition and data loading
  components/          table, charts, pills, dialog, incident feed
  api.ts               typed API client
tests/
  alerts.test.ts          incident rules and status derivation
  api.test.ts             API integration, SSE, security headers, check log, Vite proxy
  api-auth.test.ts        token-protected API and role enforcement
  auth*.test.ts           demo mode, token parsing, RBAC rules
  http-probe.test.ts      local HTTP/HTTPS servers, TLS, headers, redirects
  notifier.test.ts        incident webhook payload and auth header
  persistence.test.ts     atomic writes, quarantine, migration, inventory
  poller.test.ts          simulated and TCP probe behaviour
  target-policy*.test.ts  SSRF ranges, allowlist/denylist
  timeseries.test.ts      JSONL append, filtering, purge
  onboarding.test.ts      starter onboarding, idempotency, edit preservation
  validation.test.ts      device input validation
devices.starter.json   checked-in starter device list
scripts/
  onboard-starter.ts    one-time starter onboarding CLI
  ui-smoke.mjs          browser smoke test with isolated state
  capture-dashboard.mjs regenerates docs/dashboard.png
data/state.json        created on first run (gitignored)
```

### API endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/health` | API liveness (always public, for container healthchecks) |
| GET | `/api/auth` | Reports whether bearer authentication is enabled (always public) |
| GET | `/api/summary` | Aggregated counts and average latency |
| GET | `/api/export` | Versioned state snapshot for backup/analysis |
| GET | `/api/checks?deviceId=&limit=` | Recent results from the append-only check log |
| GET | `/api/devices` | Devices with current status and history |
| POST | `/api/devices` | Create a device |
| PATCH | `/api/devices/:id` | Update device fields |
| DELETE | `/api/devices/:id` | Remove a device |
| POST | `/api/devices/:id/check` | Run one check immediately (disabled devices are skipped) |
| GET | `/api/incidents` | Incident history (newest first) |
| POST | `/api/incidents/:id/ack` | Acknowledge an open incident |
| GET | `/api/stream` | SSE snapshot events after each poll cycle |

Example:

```bash
curl -X POST http://localhost:8787/api/devices \
  -H 'Content-Type: application/json' \
  -d '{"name":"edge-rtr-02","host":"192.0.2.2","kind":"router","checkType":"tcp","port":22,"site":"HQ / Edge"}'
```

### Securing a shared deployment

Demo mode needs no credentials. To require them, set one of:

```bash
export NETMON_API_TOKEN='a-long-random-admin-token'          # single admin token
export NETMON_API_TOKENS='{"viewer-token":"viewer","operator-token":"operator"}'  # named roles
```

Then send `Authorization: Bearer <token>` on every API call, or `?token=<token>` for `EventSource` clients (the dashboard saves it in browser `localStorage`). Roles are:

| Role | Allowed |
| --- | --- |
| `viewer` | All GET requests |
| `operator` | GET requests, forced checks, incident acknowledgement |
| `admin` | Everything, including device create/update/delete |

When any token is configured, target policy becomes strict: `tcp`/`http`/`https` probes refuse private, loopback, link-local, and metadata-service addresses before a socket is opened. Use `NETMON_HOST_ALLOWLIST` and `NETMON_HOST_DENYLIST` for explicit host rules, or `NETMON_ALLOW_PRIVATE_TARGETS=true` only inside a controlled lab. The dashboard also receives CSP, `nosniff`, frame, referrer, and permissions headers.

To receive incident events, set `NETMON_WEBHOOK_URL` (and optionally `NETMON_WEBHOOK_TOKEN`). NetMon POSTs `{ event, at, incident, device }` for opened, resolved, and acknowledged incidents; delivery is fire-and-forget and never blocks polling.

## Using real HTTP/HTTPS targets

The **Add device** dialog now offers `http` and `https`. You can also create devices through the API:

```bash
export HEALTHCHECK_TOKEN='example-token'   # set in the NetMon process environment
curl -X POST http://localhost:8787/api/devices \
  -H 'Content-Type: application/json' \
  -d '{
    "name": "api-gateway",
    "host": "api.internal",
    "checkType": "https",
    "port": 8443,
    "path": "/healthz",
    "headers": { "Authorization": "Bearer ${HEALTHCHECK_TOKEN}" },
    "expectedStatus": 200,
    "expectedBodyContains": "\"status\":\"ok\"",
    "tlsVerify": true,
    "intervalMs": 15000,
    "timeoutMs": 3000,
    "latencyWarnMs": 250
  }'
```

Behaviour to know:

- `tlsVerify` defaults to `true`. Set it to `false` only for controlled lab endpoints with self-signed certificates; TLS failures are reported as failed checks with the underlying error.
- `${VAR}` references in header values are resolved from the NetMon process environment at probe time. A missing variable fails the check with `Missing environment variable …` instead of sending an empty credential. Tokens are **not** written to `state.json`, but anyone who can read the process environment can still read them.
- Without `expectedStatus`, any 2xx/3xx response is healthy. Redirects are followed up to 5 hops; credentials (`Authorization`, `Cookie`, `Proxy-Authorization`) are stripped when a redirect changes origin. `expectedBodyContains` is a substring assertion against the first 1 MB of the response body.
- Use realistic `intervalMs`, `timeoutMs`, and `latencyWarnMs`; the demo defaults (5–15s / 2–3s / 300ms) are aggressive for real networks.

### Inventory file (create-missing-only)

Set `NETMON_DEVICES_FILE` to a JSON file to onboard devices at startup. The file may be an array or an object with a `devices` array:

```json
[
  { "name": "api-gateway", "host": "api.internal", "checkType": "https", "port": 8443, "path": "/healthz", "expectedStatus": 200 },
  { "name": "core-sw-01", "host": "192.0.2.10", "checkType": "tcp", "port": 22, "latencyWarnMs": 150 }
]
```

Startup semantics:

- Devices whose **name** is not already in state are created; invalid entries are skipped with a warning.
- Existing devices are **never overwritten**. UI/API edits to thresholds, headers, and `enabled` survive restarts. To change a declared device, use the UI/API — the file is onboarding-only, not a declarative source of truth.
- Set `NETMON_SEED_DEMO=false` to start with no simulated devices. Combine both for a real-only deployment:

```bash
NETMON_SEED_DEMO=false NETMON_DEVICES_FILE=./devices.json npm run dev
```

For an existing state file, remove the eight demo devices from the dashboard, or delete `data/state.json` while the server is stopped.

## Starter onboarding (one command)

A checked-in `devices.starter.json` defines five useful devices: your local router plus four public baseline endpoints (`cloudflare-trace`, `google-204`, `vscode`, `github-status`). Start NetMon, then run the onboarding command in a second terminal:

```bash
npm run dev              # terminal 1
npm run onboard:starter  # terminal 2
```

The command:

- checks that the API is reachable (set `NETMON_API_URL` if it isn't on `http://localhost:8787`);
- deletes the eight seeded demo devices **by name** — simulated devices you deliberately created are left alone;
- creates the five starter devices;
- **skips any device whose name already exists**, so thresholds, headers, and enable/disable edits made in the UI survive a re-run.

It is idempotent and safe to run repeatedly. Use these optional variables:

```powershell
$env:NETMON_ROUTER_HOST = '198.51.100.1'  # if your router isn't at 192.0.2.1
$env:NETMON_KEEP_DEMO = 'true'             # keep the eight demo devices
npm run onboard:starter
```

Edit `devices.starter.json` to add your own targets; the same skip-existing rule applies.

## Configuration

All settings live in `src/server/config.ts`. Environment variables:

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `8787` | API port; the Vite proxy follows this value |
| `NETMON_DATA_FILE` | `data/state.json` | State file path (useful for isolated tests) |
| `NETMON_POLL_INTERVAL_MS` | `5000` | Global poll tick |
| `NETMON_FAILURE_THRESHOLD` | `2` | Failed checks before a `down` incident opens |
| `NETMON_LATENCY_STRIKES` | `3` | Slow checks before a `degraded` incident opens |
| `NETMON_MAX_HISTORY` | `120` | Checks retained per device |
| `NETMON_MAX_INCIDENTS` | `200` | Incidents retained (oldest dropped first) |
| `NETMON_MAX_CONCURRENCY` | `8` | Parallel probes per tick |
| `NETMON_DEVICES_FILE` | *(none)* | JSON device inventory imported at startup (create-missing-only) |
| `NETMON_SEED_DEMO` | `true` | Set to `false` to skip the eight simulated demo devices |
| `NETMON_ROUTER_HOST` | `192.0.2.1` | Host substituted for `home-router` by `onboard:starter` |
| `NETMON_KEEP_DEMO` | `false` | Set to `true` so `onboard:starter` leaves the demo devices in place |
| `NETMON_API_URL` | `http://localhost:PORT` | API base URL used by `onboard:starter` |
| `NETMON_TIMESERIES_FILE` | `data/checks.jsonl` | Append-only check log (rotated at 10 MB) |
| `NETMON_API_TOKEN` | *(none)* | Single admin bearer token; enables authentication |
| `NETMON_API_TOKENS` | *(none)* | JSON object of token→role or `[{token,role}]` entries |
| `NETMON_ALLOW_PRIVATE_TARGETS` | `false` when auth is enabled | Explicitly permit private/lab probe targets |
| `NETMON_HOST_ALLOWLIST` | *(none)* | Comma-separated host/domain suffixes permitted for probes |
| `NETMON_HOST_DENYLIST` | *(none)* | Comma-separated host/domain suffixes refused for probes |
| `NETMON_WEBHOOK_URL` | *(none)* | Incident notification webhook URL |
| `NETMON_WEBHOOK_TOKEN` | *(none)* | Bearer token sent to the webhook |

### Backup and retention

State is written atomically: a temp file is flushed with `fsync` and renamed over `state.json`, so a crash cannot leave a truncated file. If an existing file is invalid JSON, it is renamed to `state.corrupt-<timestamp>.json` and the system starts from demo data (or an empty registry when `NETMON_SEED_DEMO=false`) — nothing is silently overwritten. Legacy state without `version` is migrated to `version: 1` on load.

History and incidents are capped by the values above, but every result is also appended to `data/checks.jsonl` (rotated at 10 MB) and exposed through `GET /api/checks`. To retain evidence beyond the cap, copy that log or call `GET /api/export` periodically and store the snapshot externally. Deleting a device removes its history, incidents, streaks, and check-log entries.

## Production gaps (intentional for this pass)

- Tokens are static shared secrets, not SSO/OIDC, and there is no tenant isolation or per-user audit trail.
- JSON state plus a JSONL check log is single-node; swap in Postgres/TimescaleDB for higher volume.
- Check results are health data, not full telemetry (no SNMP counters or flow data yet).
- The webhook is a single generic channel; email/Slack routing, deduplication windows, maintenance windows, and escalation policies are not implemented.
- Target policy checks DNS answers before connecting; it is not a full proxy-aware SSRF solution for unusual network topologies.
- No distributed poller coordination or leader election.

## Suggested next steps

1. Add SSO/OIDC and an append-only audit trail for sensitive actions.
2. Move the check log to a time-series database and keep only current state in JSON/Redis.
3. Add notification templates, deduplication windows, and escalation policies.
4. Add SNMP interface counters and topology/inventory discovery.
5. Add distributed poller coordination with leader election.

CI runs typecheck, 57 tests, server+web build, browser smoke, and a Docker image build.

## Contributing

Contributions are welcome, especially around the deferred items listed above.

1. Fork the repo and create a branch: `git checkout -b feature/short-name`.
2. Install dependencies with `npm ci`.
3. Make your change, keeping the project safe for localhost/internal-lab use by default.
4. Run `npm run typecheck && npm test && npm run build`.
5. If you touched the UI, also run `npm run test:ui`.
6. Open a pull request describing what changed and how you verified it.

Please don’t add real credentials, internal hostnames, or customer data. Use RFC 5737 addresses in examples and `${ENV_VAR}` references for secrets. For larger changes, open an issue first so we can agree on scope.
