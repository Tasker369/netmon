import { useState, type FormEvent } from 'react';
import type { DeviceDraft } from '../types';

const initialDraft: DeviceDraft = {
  name: '',
  host: '',
  site: 'Unassigned',
  kind: 'server',
  checkType: 'simulated',
  port: '443',
  path: '/',
  intervalMs: '10000',
  latencyWarnMs: '300',
  simProfile: 'healthy',
  headersText: '',
  expectedStatus: '',
  expectedBodyContains: '',
  tlsVerify: true,
};

export function AddDeviceDialog({
  onClose,
  onSubmit,
  submitting,
}: {
  onClose: () => void;
  onSubmit: (draft: DeviceDraft) => Promise<void>;
  submitting: boolean;
}) {
  const [draft, setDraft] = useState<DeviceDraft>(initialDraft);
  const [error, setError] = useState<string | null>(null);

  const set = <K extends keyof DeviceDraft>(key: K, value: DeviceDraft[K]): void => {
    setDraft((current) => ({ ...current, [key]: value }));
  };

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    setError(null);
    try {
      await onSubmit(draft);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not add device');
    }
  };

  const isHttpCheck = draft.checkType === 'http' || draft.checkType === 'https';

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div className="modal" role="dialog" aria-modal="true" aria-label="Add device" onMouseDown={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <h2>Add device</h2>
            <p>Register a host for continuous health checks.</p>
          </div>
          <button className="icon-button" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>
        <form onSubmit={(event) => void submit(event)}>
          <div className="form-grid">
            <label>
              Name
              <input required value={draft.name} onChange={(e) => set('name', e.target.value)} placeholder="edge-rtr-02" />
            </label>
            <label>
              Host / IP
              <input required value={draft.host} onChange={(e) => set('host', e.target.value)} placeholder="192.0.2.2" />
            </label>
            <label>
              Site
              <input value={draft.site} onChange={(e) => set('site', e.target.value)} />
            </label>
            <label>
              Kind
              <select value={draft.kind} onChange={(e) => set('kind', e.target.value as DeviceDraft['kind'])}>
                <option value="router">Router</option>
                <option value="switch">Switch</option>
                <option value="firewall">Firewall</option>
                <option value="server">Server</option>
                <option value="service">Service</option>
              </select>
            </label>
            <label>
              Check type
              <select value={draft.checkType} onChange={(e) => set('checkType', e.target.value as DeviceDraft['checkType'])}>
                <option value="simulated">Simulated (demo)</option>
                <option value="tcp">TCP connect</option>
                <option value="http">HTTP request</option>
                <option value="https">HTTPS request</option>
              </select>
            </label>
            {draft.checkType === 'simulated' ? (
              <label>
                Demo behaviour
                <select value={draft.simProfile} onChange={(e) => set('simProfile', e.target.value as DeviceDraft['simProfile'])}>
                  <option value="healthy">Healthy</option>
                  <option value="flaky">Flaky</option>
                  <option value="down">Down</option>
                </select>
              </label>
            ) : (
              <label>
                Port
                <input value={draft.port} onChange={(e) => set('port', e.target.value)} inputMode="numeric" />
              </label>
            )}
            {isHttpCheck && (
              <label>
                Path
                <input value={draft.path} onChange={(e) => set('path', e.target.value)} placeholder="/healthz" />
              </label>
            )}
            <label>
              Interval (ms)
              <input value={draft.intervalMs} onChange={(e) => set('intervalMs', e.target.value)} inputMode="numeric" />
            </label>
            <label>
              Latency warning (ms)
              <input value={draft.latencyWarnMs} onChange={(e) => set('latencyWarnMs', e.target.value)} inputMode="numeric" />
            </label>
          </div>

          {isHttpCheck && (
            <fieldset className="advanced-fields">
              <legend>HTTP options</legend>
              {draft.checkType === 'https' && (
                <label className="checkbox-label">
                  <input
                    type="checkbox"
                    checked={draft.tlsVerify}
                    onChange={(e) => set('tlsVerify', e.target.checked)}
                  />
                  Verify TLS certificate (disable only for controlled lab endpoints)
                </label>
              )}
              <label>
                Headers (one per line, e.g. <code>{'Authorization: Bearer ${HEALTHCHECK_TOKEN}'}</code>)
                <textarea
                  rows={2}
                  value={draft.headersText}
                  onChange={(e) => set('headersText', e.target.value)}
                  placeholder={'Authorization: Bearer ${HEALTHCHECK_TOKEN}'}
                />
              </label>
              <div className="form-grid">
                <label>
                  Expected status (blank = 2xx/3xx)
                  <input
                    value={draft.expectedStatus}
                    onChange={(e) => set('expectedStatus', e.target.value)}
                    inputMode="numeric"
                    placeholder="200"
                  />
                </label>
                <label>
                  Expected body contains
                  <input
                    value={draft.expectedBodyContains}
                    onChange={(e) => set('expectedBodyContains', e.target.value)}
                    placeholder='"status":"ok"'
                  />
                </label>
              </div>
            </fieldset>
          )}

          {error && <div className="form-error">{error}</div>}
          <div className="modal-footer">
            <button type="button" className="button ghost" onClick={onClose}>Cancel</button>
            <button type="submit" className="button primary" disabled={submitting}>
              {submitting ? 'Adding…' : 'Add device'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
