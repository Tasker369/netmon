import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseDeviceInput } from '../src/server/validation.js';

test('validates a full HTTPS health-check configuration', () => {
  const input = parseDeviceInput({
    name: 'api-gateway',
    host: 'api.internal',
    checkType: 'https',
    port: 8443,
    path: '/healthz',
    headers: { Authorization: 'Bearer ${HEALTHCHECK_TOKEN}' },
    expectedStatus: 200,
    expectedBodyContains: '"status":"ok"',
    tlsVerify: false,
    intervalMs: 15_000,
  });
  assert.equal(input.checkType, 'https');
  assert.equal(input.headers?.Authorization, 'Bearer ${HEALTHCHECK_TOKEN}');
  assert.equal(input.expectedStatus, 200);
  assert.equal(input.tlsVerify, false);
});

test('rejects invalid check types and out-of-range values', () => {
  assert.throws(() => parseDeviceInput({ name: 'x', host: 'y', checkType: 'icmp' }), /checkType must be one of/);
  assert.throws(() => parseDeviceInput({ name: 'x', host: 'y', port: 99_999 }), /port must be between/);
  assert.throws(() => parseDeviceInput({ name: 'x', host: 'y', intervalMs: 0 }), /intervalMs must be a positive number/);
  assert.throws(() => parseDeviceInput({ name: 'x', host: 'y', expectedStatus: 700 }), /expectedStatus must be/);
  assert.throws(() => parseDeviceInput({ name: '', host: 'y' }), /name and host are required/);
});

test('rejects malformed headers', () => {
  assert.throws(() => parseDeviceInput({ name: 'x', host: 'y', headers: ['bad'] }), /headers must be an object/);
  assert.throws(() => parseDeviceInput({ name: 'x', host: 'y', headers: { 'Bad Header': 'v' } }), /Invalid header name/);
  assert.throws(() => parseDeviceInput({ name: 'x', host: 'y', headers: { 'X-Empty': '' } }), /must be a non-empty string/);
});
