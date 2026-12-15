// node --test src/routes/leads/report.test.mjs (Node 24)
import test from 'node:test';
import assert from 'node:assert/strict';
import { day, loadReport, matches, ReportError, statuses, totalFor } from './report.ts';

const date = '2026-12-14';
const secret = 'workspace-test-key';
const controller = new AbortController();
const row = { reference: 'b39d6a01', form_id: '827', site: 'demo.example' };

test('Needs review includes all actionable exceptions and never counts pending or verified records', () => {
  const counts = { total: 7, pending: 1, verified: 1 };
  const relevant = Object.keys(statuses).filter(status => matches({ ...row, status }, 'review', ''));
  assert.deepEqual(relevant, ['missing', 'unassigned', 'misrouted', 'ambiguous', 'unavailable']);
  assert.equal(totalFor(counts, 'review'), relevant.length);
  assert.equal(totalFor(counts, 'all'), 7);
  assert.equal(totalFor(counts, 'verified'), 1);
});

test('status and search filters combine across site, form ID and reference', () => {
  const record = { ...row, status: 'missing' };
  assert.ok(matches(record, 'all', ' EXAMple '));
  assert.ok(matches(record, 'missing', 'b39D'));
  assert.ok(matches(record, 'review', '827'));
  assert.equal(matches(record, 'unavailable', 'demo'), false);
  assert.equal(matches(record, 'review', 'no match'), false);
});

test('navigation uses the UTC calendar across year and leap-day boundaries', () => {
  assert.equal(day(new Date('2026-12-31T21:23:00-05:00')), '2027-01-01');
  assert.equal(day(new Date('2026-12-31'), 1), '2027-01-01');
  assert.equal(day(new Date('2024-03-01'), -1), '2024-02-29');
});

test('operator recheck passes only the reference, then fetches fresh data for the same day', async t => {
  const calls = [];
  const report = { date, rows: [], apps: ['Forms', 'Leads'], brief: {}, counts: { total: 0 } };
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push(url);
    assert.equal(options.headers.Authorization, 'Bearer ' + secret);
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'error');
    assert.equal(options.cache, 'no-store');
    assert.equal(options.signal, controller.signal);
    if (url === '/api/leads/recheck') {
      assert.equal(options.method, 'POST');
      assert.equal(options.headers['Content-Type'], 'application/json');
      assert.deepEqual(JSON.parse(options.body), { reference: row.reference });
      return Response.json('checked');
    }
    assert.equal(options.body, undefined);
    return Response.json(report);
  });
  assert.deepEqual(await loadReport(secret, date, controller.signal, row.reference), report);
  assert.deepEqual(calls, ['/api/leads/recheck', '/api/leads/report?date=' + date]);
});

test('HTTP failures never reflect server content or retry a rejected operation', async t => {
  const fn = t.mock.method(globalThis, 'fetch', async () => new Response(secret, { status: 403 }));
  await assert.rejects(loadReport(secret, date, controller.signal, row.reference), error =>
    error instanceof ReportError && error.status === 403 && !error.message.includes(secret));
  assert.equal(fn.mock.callCount(), 1);
});

test('an unconfigured backend or a report for the wrong day is never shown as a valid report', async t => {
  const fn = t.mock.method(globalThis, 'fetch', async () => new Response('<html></html>'));
  await assert.rejects(loadReport(secret, date, controller.signal), { status: 404 });
  fn.mock.mockImplementation(async () => Response.json({ date: '2025-12-14', counts: {}, brief: {}, rows: [] }));
  await assert.rejects(loadReport(secret, date, controller.signal), { status: 502 });
});
