import assert from 'node:assert/strict';
import type { IncomingMessage } from 'node:http';
import { test } from 'node:test';

process.env.NETMON_API_TOKENS = JSON.stringify([
  { token: 'test-viewer-token', role: 'viewer' },
  { token: 'test-operator-token', role: 'operator' },
  { token: 'test-admin-token', role: 'admin' },
]);

const { authEnabled, authenticate, roleAllows } = await import('../src/server/auth.js');

function asRequest(authorization?: string): IncomingMessage {
  return { headers: authorization ? { authorization } : {} } as unknown as IncomingMessage;
}

test('configured tokens enable authentication', () => {
  assert.equal(authEnabled(), true);
});

test('missing, query, bearer, and invalid credentials are distinguished', () => {
  assert.equal(authenticate(asRequest(), null), null);
  assert.equal(authenticate(asRequest(), 'wrong-token'), null);
  assert.deepEqual(authenticate(asRequest('Bearer test-viewer-token'), null), { role: 'viewer', demo: false });
  assert.deepEqual(authenticate(asRequest(), 'test-operator-token'), { role: 'operator', demo: false });
});

test('roles gate write actions', () => {
  assert.equal(roleAllows('viewer', 'GET', '/api/devices'), true);
  assert.equal(roleAllows('viewer', 'POST', '/api/devices'), false);
  assert.equal(roleAllows('viewer', 'POST', '/api/devices/abc/check'), false);
  assert.equal(roleAllows('operator', 'POST', '/api/devices/abc/check'), true);
  assert.equal(roleAllows('operator', 'POST', '/api/incidents/abc/ack'), true);
  assert.equal(roleAllows('operator', 'DELETE', '/api/devices/abc'), false);
  assert.equal(roleAllows('admin', 'DELETE', '/api/devices/abc'), true);
});
