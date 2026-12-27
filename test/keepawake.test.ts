import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startKeepAwake } from '../src/keepAwake.js';

const SITE = 'https://bhav-bolo.onrender.com';
const PATH = '/health';
const FROM = '2027-01-26T01:00:00Z';
const UNTIL = '2027-02-17T06:30:00Z';
const at = (iso: string) => () => Date.parse(iso);

test('keep-awake waits for the window, visits inside it and stops at the end', async () => {
  let clock = Date.parse(FROM) - 60_000;
  const visits: string[] = [];
  const keep = startKeepAwake({ url: SITE, path: PATH, from: FROM, until: UNTIL, now: () => clock, fetch: async (url) => void visits.push(url) });
  assert.ok(keep);
  assert.equal(keep.target, SITE + PATH);
  assert.equal(await keep.tick(), false, 'no visit before the window');
  clock = Date.parse(FROM);
  assert.equal(await keep.tick(), true);
  clock = Date.parse(UNTIL);
  assert.equal(await keep.tick(), false);
  assert.deepEqual(visits, [SITE + PATH]);
});

test('without a start time it visits right away', async () => {
  const visits: string[] = [];
  const keep = startKeepAwake({ url: SITE, path: PATH, until: UNTIL, now: at(FROM), fetch: async (url) => void visits.push(url) });
  assert.equal(await keep!.tick(), true);
  assert.equal(visits.length, 1);
  keep!.stop();
});

test('a failed visit does not throw', async () => {
  const keep = startKeepAwake({ url: SITE, path: PATH, from: FROM, until: UNTIL, now: at(FROM), fetch: async () => { throw new Error('502'); } });
  assert.equal(await keep!.tick(), true);
  keep!.stop();
});

test('keep-awake is off without an address or end time, after the end, or with a bad start time', () => {
  assert.equal(startKeepAwake({ url: undefined, path: PATH, until: UNTIL }), undefined);
  assert.equal(startKeepAwake({ url: SITE, path: PATH, until: undefined }), undefined);
  assert.equal(startKeepAwake({ url: SITE, path: PATH, until: 'soon' }), undefined);
  assert.equal(startKeepAwake({ url: SITE, path: PATH, until: UNTIL, now: at(UNTIL) }), undefined);
  assert.equal(startKeepAwake({ url: SITE, path: PATH, from: 'later', until: UNTIL, now: at(FROM) }), undefined);
  assert.equal(startKeepAwake({ url: SITE, path: PATH, from: UNTIL, until: UNTIL, now: at(FROM) }), undefined);
});
