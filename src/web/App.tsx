import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { api, getApiToken, setApiToken } from './api';
import { AddDeviceDialog } from './components/AddDeviceDialog';
import { DeviceTable } from './components/DeviceTable';
import { HistoryChart } from './components/HistoryChart';
import { IncidentFeed } from './components/IncidentFeed';
import { KpiCard } from './components/KpiCard';
import { relativeTime } from './format';
import type { DeviceDraft, DeviceStatus, DeviceView, Incident, Summary } from './types';

type Nav = 'overview' | 'devices' | 'incidents';

const navItems: Array<{ id: Nav; label: string; icon: string }> = [
  { id: 'overview', label: 'Overview', icon: '▦' },
  { id: 'devices', label: 'Devices', icon: '◈' },
  { id: 'incidents', label: 'Incidents', icon: '⚑' },
];

export default function App() {
  const [nav, setNav] = useState<Nav>('overview');
  const [summary, setSummary] = useState<Summary | null>(null);
  const [devices, setDevices] = useState<DeviceView[]>([]);
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | DeviceStatus>('all');
  const [showAdd, setShowAdd] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [authEnabled, setAuthEnabled] = useState(false);
  const [token, setToken] = useState(() => getApiToken());
  const [tokenDraft, setTokenDraft] = useState('');

  const refresh = useCallback(async () => {
    try {
      const [nextSummary, nextDevices, nextIncidents] = await Promise.all([
        api.summary(),
        api.devices(),
        api.incidents(),
      ]);
      setSummary(nextSummary);
      setDevices(nextDevices);
      setIncidents(nextIncidents);
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load monitoring data');
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    void api.authStatus()
      .then((status) => setAuthEnabled(status.enabled))
      .catch(() => setAuthEnabled(false));
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (authEnabled && !token) return;
    const source = new EventSource(api.streamUrl());
    source.addEventListener('snapshot', () => void refresh());
    const fallback = setInterval(() => void refresh(), 20_000);
    return () => {
      source.close();
      clearInterval(fallback);
    };
  }, [authEnabled, refresh, token]);

  useEffect(() => {
    if (!selectedId && devices.length > 0) setSelectedId(devices[0]!.id);
  }, [devices, selectedId]);

  const filteredDevices = useMemo(() => {
    const query = search.trim().toLowerCase();
    return devices.filter((device) => {
      const matchesQuery =
        !query ||
        device.name.toLowerCase().includes(query) ||
        device.host.toLowerCase().includes(query) ||
        device.site.toLowerCase().includes(query);
      const matchesStatus = statusFilter === 'all' || device.status === statusFilter;
      return matchesQuery && matchesStatus;
    });
  }, [devices, search, statusFilter]);

  const selected = devices.find((device) => device.id === selectedId);

  const runAction = async (id: string, action: () => Promise<unknown>): Promise<void> => {
    setBusyId(id);
    try {
      await action();
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Action failed');
    } finally {
      setBusyId(null);
    }
  };

  const addDevice = async (draft: DeviceDraft): Promise<void> => {
    setSubmitting(true);
    try {
      await api.addDevice(draft);
      setShowAdd(false);
      await refresh();
    } finally {
      setSubmitting(false);
    }
  };

  const saveToken = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const value = tokenDraft.trim();
    if (!value) return;
    setApiToken(value);
    setToken(value);
    setTokenDraft('');
    setError(null);
    void refresh();
  };

  const clearToken = (): void => {
    setApiToken('');
    setToken('');
    void refresh();
  };

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">N</div>
          <div>
            <div className="brand-name">NETMON</div>
            <div className="brand-sub">Network Operations</div>
          </div>
        </div>
        <nav>
          {navItems.map((item) => (
            <button
              key={item.id}
              className={`nav-item ${nav === item.id ? 'active' : ''}`}
              onClick={() => setNav(item.id)}
            >
              <span className="nav-icon">{item.icon}</span>
              {item.label}
              {item.id === 'incidents' && summary && summary.openIncidents > 0 && (
                <span className="nav-badge">{summary.openIncidents}</span>
              )}
            </button>
          ))}
        </nav>
        <div className="sidebar-footer">
          <div className="live-indicator"><span className="pulse" /> Polling active</div>
          <div className="version">Prototype v0.2</div>
        </div>
      </aside>

      <main className="main">
        <header className="topbar">
          <div>
            <h1>{nav === 'overview' ? 'Network overview' : nav === 'devices' ? 'Devices' : 'Incidents'}</h1>
            <p className="topbar-sub">
              Last poll {relativeTime(summary?.lastPollAt ?? undefined)} · {summary?.enabled ?? 0} devices monitored
            </p>
          </div>
          <div className="topbar-actions">
            <span className="env-tag">LAB ENVIRONMENT</span>
            {authEnabled && (
              <form className="token-controls" onSubmit={saveToken}>
                <input
                  type="password"
                  aria-label="API token"
                  placeholder={token ? 'Token set' : 'API token required'}
                  value={tokenDraft}
                  onChange={(event) => setTokenDraft(event.target.value)}
                />
                <button className="button ghost" type="submit" disabled={!tokenDraft.trim()}>Set</button>
                {token && <button className="text-button" type="button" onClick={clearToken}>Clear</button>}
              </form>
            )}
            <button className="button primary" onClick={() => setShowAdd(true)}>+ Add device</button>
          </div>
        </header>

        {error && (
          <div className="banner error-banner">
            <span>{error}</span>
            <button className="text-button" onClick={() => void refresh()}>Retry</button>
          </div>
        )}

        {!loaded && !error && <div className="banner">Loading monitoring data…</div>}

        <section className="kpi-grid">
          <KpiCard label="Total devices" value={summary?.total ?? '—'} hint={`${summary?.enabled ?? 0} enabled`} />
          <KpiCard label="Healthy" value={summary?.up ?? '—'} tone="good" hint="passing all checks" />
          <KpiCard label="Failing" value={summary?.failing ?? '—'} tone="warn" hint="1 of 2 strikes" />
          <KpiCard label="Degraded" value={summary?.degraded ?? '—'} tone="warn" hint="high latency" />
          <KpiCard label="Down" value={summary?.down ?? '—'} tone="bad" hint="failed health checks" />
          <KpiCard
            label="Open incidents"
            value={summary?.openIncidents ?? '—'}
            tone={summary && summary.openIncidents > 0 ? 'bad' : 'good'}
          />
          <KpiCard
            label="Avg latency"
            value={summary?.avgLatencyMs === null || !summary ? '—' : `${summary.avgLatencyMs}ms`}
            hint="latest successful checks"
          />
        </section>

        {nav !== 'incidents' && (
          <section className="panel device-panel">
            <div className="panel-header">
              <div>
                <h2>Device health</h2>
                <p>Live status from the polling engine</p>
              </div>
              <div className="filters">
                <input
                  className="search-input"
                  placeholder="Search name, host, site…"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                />
                <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as 'all' | DeviceStatus)}>
                  <option value="all">All statuses</option>
                  <option value="up">Up</option>
                  <option value="failing">Failing</option>
                  <option value="degraded">Degraded</option>
                  <option value="down">Down</option>
                  <option value="unknown">Unknown</option>
                  <option value="disabled">Disabled</option>
                </select>
              </div>
            </div>
            <DeviceTable
              devices={filteredDevices}
              selectedId={selectedId}
              busyId={busyId}
              onSelect={setSelectedId}
              onCheck={(id) => void runAction(id, () => api.checkDevice(id))}
              onToggle={(device) =>
                void runAction(device.id, () => api.patchDevice(device.id, { enabled: !device.enabled }))
              }
              onDelete={(id) => {
                if (window.confirm(`Remove ${devices.find((device) => device.id === id)?.name ?? 'device'}?`)) {
                  void runAction(id, () => api.deleteDevice(id));
                }
              }}
            />
          </section>
        )}

        <div className={`content-grid ${nav === 'incidents' ? 'incidents-only' : ''}`}>
          {nav !== 'incidents' && (
            <section className="panel detail-panel">
              <div className="panel-header">
                <div>
                  <h2>{selected ? selected.name : 'Device detail'}</h2>
                  <p>{selected ? `${selected.host} · ${selected.site}` : 'Select a device to inspect its history'}</p>
                </div>
                {selected && (
                  <span className="check-count">{selected.history.length} checks retained</span>
                )}
              </div>
              {selected ? (
                <>
                  <HistoryChart device={selected} />
                  <div className="detail-meta">
                    <div><span>Check type</span>{selected.checkType}</div>
                    <div><span>Interval</span>{selected.intervalMs / 1000}s</div>
                    <div><span>Timeout</span>{selected.timeoutMs}ms</div>
                    <div><span>Threshold</span>{selected.latencyWarnMs}ms</div>
                    <div><span>Uptime</span>{selected.uptimePct === null ? '—' : `${selected.uptimePct}%`}</div>
                    <div><span>Last result</span>{selected.lastCheck?.ok ? 'Success' : selected.lastCheck ? 'Failed' : '—'}</div>
                    {selected.checkType === 'https' && (
                      <div><span>TLS verify</span>{selected.tlsVerify === false ? 'Disabled' : 'Enabled'}</div>
                    )}
                    {(selected.expectedStatus !== undefined || selected.expectedBodyContains) && (
                      <div>
                        <span>Assertions</span>
                        {[
                          selected.expectedStatus !== undefined ? `status ${selected.expectedStatus}` : null,
                          selected.expectedBodyContains ? `body contains "${selected.expectedBodyContains}"` : null,
                        ].filter(Boolean).join(' · ')}
                      </div>
                    )}
                    {selected.headers && Object.keys(selected.headers).length > 0 && (
                      <div><span>Headers</span>{Object.keys(selected.headers).length} configured</div>
                    )}
                  </div>
                </>
              ) : (
                <div className="empty-state compact">No device selected.</div>
              )}
            </section>
          )}

          <section className="panel incident-panel">
            <div className="panel-header">
              <div>
                <h2>Incident feed</h2>
                <p>{summary?.openIncidents ?? 0} open · {incidents.length} total</p>
              </div>
            </div>
            <IncidentFeed
              incidents={incidents}
              onAcknowledge={(id) => void runAction(id, () => api.acknowledge(id))}
            />
          </section>
        </div>

        <footer className="app-footer">
          NetMon prototype · Local JSON persistence · Simulated probes by default
        </footer>
      </main>

      {showAdd && (
        <AddDeviceDialog onClose={() => setShowAdd(false)} onSubmit={addDevice} submitting={submitting} />
      )}
    </div>
  );
}
