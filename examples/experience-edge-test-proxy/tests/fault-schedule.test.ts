import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readConfig } from '../src/config.ts';
import { getFaultState, readSchedule } from '../src/fault-schedule.ts';
import entrypoint from '../api/index.ts';

test('UTC start and duration in minutes determine exact inclusive-start/exclusive-end boundaries', () => {
  const schedule = readSchedule({
    EDGE_TEST_PROXY_FAULT_MODE: 'graphql-500',
    EDGE_TEST_PROXY_FAULT_START: '2026-12-16T18:30Z',
    EDGE_TEST_PROXY_FAULT_DURATION_MINUTES: '10',
  });
  const start = Date.parse('2026-12-16T18:30:00Z');
  const end = Date.parse('2026-12-16T18:40:00Z');
  assert.equal(schedule.startsAt, start);
  assert.equal(schedule.endsAt, end);
  assert.equal(getFaultState(schedule, start - 1).phase, 'scheduled');
  assert.equal(getFaultState(schedule, start).mode, 'graphql-500');
  assert.equal(getFaultState(schedule, end - 1).mode, 'graphql-500');
  assert.equal(getFaultState(schedule, end).mode, 'healthy');
  assert.equal(getFaultState(schedule, end).phase, 'finished');
});

test('missing mode is healthy and faults cannot activate when the proxy is disabled', () => {
  assert.equal(getFaultState(readSchedule({}), Date.now()).phase, 'disabled');
  const schedule = readSchedule({
    EDGE_TEST_PROXY_FAULT_MODE: 'graphql-delay',
    EDGE_TEST_PROXY_FAULT_START: '2026-12-16T18:30:00.125Z',
  });
  assert.equal(schedule.endsAt, Date.parse('2026-12-16T18:40:00.125Z'));
  assert.equal(getFaultState(schedule, Date.parse('2026-12-16T18:31Z')).delayMs, 10000);
  assert.equal(getFaultState(schedule, Date.parse('2026-12-16T18:31Z'), false).mode, 'healthy');
});

test('invalid mode, ambiguous or impossible timestamps, and invalid intervals are rejected', () => {
  const env = {
    EDGE_TEST_PROXY_FAULT_MODE: 'graphql-500',
    EDGE_TEST_PROXY_FAULT_START: '2026-12-16T18:30:00Z',
  };
  assert.throws(() => readSchedule({ ...env, EDGE_TEST_PROXY_FAULT_MODE: 'unknown' }), /FAULT_MODE/);
  for (const start of [
    '', '2026-12-16T18:30', '2026-02-30T18:30Z',
    '2026-12-16T25:30Z', '2026-12-16T18:30:60Z', 'not a date',
  ]) {
    assert.throws(() => readSchedule({ ...env, EDGE_TEST_PROXY_FAULT_START: start }), /FAULT_START/);
  }
  for (const duration of ['0', '-1', '1.5', '1441', 'ten', '1e2']) {
    assert.throws(() => readSchedule({ ...env, EDGE_TEST_PROXY_FAULT_DURATION_MINUTES: duration }), /DURATION_MINUTES/);
  }
  for (const delay of ['0', '-1', '1.5', '45001', 'ten']) {
    assert.throws(() => readSchedule({ ...env, EDGE_TEST_PROXY_FAULT_DELAY_MS: delay }), /DELAY_MS/);
  }
  const max = readSchedule({ ...env, EDGE_TEST_PROXY_FAULT_DURATION_MINUTES: '1440' });
  assert.equal((max.endsAt ?? 0) - (max.startsAt ?? 0), 24 * 60 * 60 * 1000);
});

test('configuration needs only context IDs, browser origins and schedule, not storage or admin secrets', () => {
  const env = {
    EDGE_TEST_PROXY_ENABLED: 'true',
    EDGE_TEST_PROXY_CONTEXT_IDS: 'test-context',
    EDGE_TEST_PROXY_ALLOWED_ORIGINS: 'https://head.example,http://localhost:3000',
  };
  assert.equal(readConfig(env).enabled, true);
  assert.equal(readConfig(env).schedule.mode, 'healthy');
  assert.throws(() => readConfig({ ...env, EDGE_TEST_PROXY_CONTEXT_IDS: 'test-context,' }), /CONTEXT_IDS/);
  assert.throws(() => readConfig({ ...env, EDGE_TEST_PROXY_ALLOWED_ORIGINS: 'https://head.example/path' }), /ALLOWED_ORIGINS/);
});

test('invalid deployment schedule returns an explicit configuration error', async (context) => {
  context.mock.method(console, 'error', () => {});
  const env = { ...process.env };
  try {
    process.env.EDGE_TEST_PROXY_CONTEXT_IDS = 'test-context';
    process.env.EDGE_TEST_PROXY_FAULT_MODE = 'graphql-500';
    process.env.EDGE_TEST_PROXY_FAULT_START = 'invalid';
    const response = await entrypoint.fetch(new Request('https://proxy.example/healthz'));
    assert.equal(response.status, 503);
    assert.match(await response.text(), /configuration is invalid/);
  } finally {
    process.env = env;
  }
});
