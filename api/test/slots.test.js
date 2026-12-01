const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../src/slots');

const iso = (d) => d.toISOString();
const NOW = new Date('2026-12-01T10:00:00Z'); // Tuesday 12:00 in Jerusalem (UTC+2)

test('a weeknight has 8 half-hour slots from 22:00 to 01:30 local', () => {
  const s = S.nightSlots('2026-12-02'); // Wednesday
  assert.equal(s.length, 8);
  assert.equal(iso(s[0]), '2026-12-02T20:00:00.000Z');
  assert.equal(iso(s[7]), '2026-12-02T23:30:00.000Z');
  for (let i = 1; i < s.length; i++) assert.equal(s[i] - s[i - 1], 30 * 60000);
});

test('closed days and junk dates have no slots', () => {
  for (const n of ['2026-12-05', '2026-12-06', '2026-02-30', '2026-13-01', 'garbage', '', null, undefined, 20261202, '2026-12-2'])
    assert.deepEqual(S.nightSlots(n), [], String(n));
});

test('DST: slots follow local wall time across the spring change (Fri 2027-03-26 02:00)', () => {
  const thu = S.nightSlots('2027-03-25'); // still UTC+2 until 02:00 Friday
  assert.equal(iso(thu[0]), '2027-03-25T20:00:00.000Z');
  assert.equal(iso(thu[7]), '2027-03-25T23:30:00.000Z');
  const fri = S.nightSlots('2027-03-26'); // UTC+3
  assert.equal(iso(fri[0]), '2027-03-26T19:00:00.000Z');
  assert.equal(fri.length, 8);
});

test('DST: autumn change (Sun 2026-10-25 02:00)', () => {
  assert.equal(iso(S.nightSlots('2026-10-23')[0]), '2026-10-23T19:00:00.000Z'); // UTC+3
  assert.equal(iso(S.nightSlots('2026-10-26')[0]), '2026-10-26T20:00:00.000Z'); // UTC+2
});

test('resolveSlot accepts a real slot and maps after-midnight slots to the night before', () => {
  let r = S.resolveSlot('2026-12-02T20:30:00Z', NOW);
  assert.equal(r.ok, true); assert.equal(r.night, '2026-12-02');
  r = S.resolveSlot('2026-12-02T23:30:00Z', NOW); // 01:30 Thursday local
  assert.equal(r.ok, true); assert.equal(r.night, '2026-12-02');
  r = S.resolveSlot('2026-12-02T22:00:00.000+02:00', NOW); // same instant as 20:00Z, other offset notation
  assert.equal(r.ok, true);
});

test('resolveSlot rejects what it should', () => {
  const bad = (v, code, now = NOW) => assert.deepEqual(S.resolveSlot(v, now), { ok: false, error: code }, String(v));
  bad('2026-12-02T20:15:00Z', 'not_a_slot');      // not on a 30-minute boundary
  bad('2026-12-02T20:30:30Z', 'not_a_slot');      // seconds
  bad('2026-12-02T19:30:00Z', 'not_a_slot');      // before opening (21:30 local)
  bad('2026-12-02T00:00:00Z', 'not_a_slot');      // daytime
  bad('2026-12-05T20:00:00Z', 'not_a_slot');      // Saturday is closed
  bad('2026-12-06T00:00:00Z', 'not_a_slot');      // 02:00 Sunday local: closing time, not a slot
  bad('2026-12-02T20:00:00', 'bad_slot');         // no timezone: ambiguous
  bad('2026-12-02', 'bad_slot');
  bad('nope', 'bad_slot'); bad('', 'bad_slot'); bad(null, 'bad_slot'); bad(undefined, 'bad_slot'); bad(12345, 'bad_slot'); bad({}, 'bad_slot');
  bad('2026-02-30T20:00:00Z', 'bad_slot');
  bad('2026-11-30T20:00:00Z', 'slot_in_past');
  bad('2026-12-02T20:00:00Z', 'slot_in_past', new Date('2026-12-02T20:00:00Z')); // the slot starting right now is gone
  bad('2027-03-03T20:00:00Z', 'too_far');         // a Wednesday ~3 months out
});

test('the horizon edge: last bookable night is today + 30 days', () => {
  const edge = S.addDays(S.localDateStr(NOW), S.HORIZON_DAYS);
  const nights = S.upcomingNights(NOW);
  assert.ok(nights.every((n) => n <= edge));
  const last = nights[nights.length - 1];
  const first = S.nightSlots(last)[0];
  assert.equal(S.resolveSlot(iso(first), NOW).ok, true);
  const next = S.addDays(last, 1);
  for (let k = 0; k < 7; k++) { // first open night after the horizon is refused
    const slot = S.nightSlots(S.addDays(next, k))[0];
    if (slot) { assert.equal(S.resolveSlot(iso(slot), NOW).error, 'too_far'); break; }
  }
});

test('upcomingNights skips closed days and keeps a night that is still running after midnight', () => {
  const n = S.upcomingNights(NOW);
  assert.deepEqual(n.slice(0, 5), ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-07']); // tonight (Tue) is still ahead
  const lateMon = new Date('2026-11-30T22:30:00Z'); // 00:30 Tuesday local, Monday night is on
  assert.equal(S.upcomingNights(lateMon)[0], '2026-11-30');
  const after = new Date('2026-12-01T00:30:00Z'); // 02:30 Tuesday local, over
  assert.equal(S.upcomingNights(after)[0], '2026-12-01'); // Mon is over, Tue night is next
});
