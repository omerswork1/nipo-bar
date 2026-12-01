// Opening hours and slot maths. All wall-clock logic is Asia/Jerusalem and DST-safe:
// a slot is defined by local wall time, then converted to a UTC instant.
const TZ = 'Asia/Jerusalem';
const OPEN_DAYS = [1, 2, 3, 4, 5]; // Mon..Fri; a "night" is named after the day it opens
const OPEN_HOUR = 22;              // opens 22:00, closes 02:00 next day
const SLOT_MINUTES = 30;
const SLOT_COUNT = 8;              // 22:00 .. 01:30 (last one ends at 02:00)
const CAPACITY = 3;                // reservations per slot
const HORIZON_DAYS = 30;           // how far ahead people can book
const DAY_MS = 86400000;

const fmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit',
});

function localParts(date) {
  const p = {};
  for (const { type, value } of fmt.formatToParts(date)) p[type] = Number(value);
  return p; // {year, month, day, hour, minute, second}
}

function offsetMs(date) { // local wall time minus UTC, at this instant
  const p = localParts(date);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(date.getTime() / 1000) * 1000;
}

// wall clock (month 1-12; minutes may overflow into the next day) -> UTC Date, or null if that wall time does not exist
function zonedToUtc(y, mo, d, h, mi) {
  const wall = Date.UTC(y, mo - 1, d, h, mi);
  let t = wall - offsetMs(new Date(wall));
  t = wall - offsetMs(new Date(t));
  const back = localParts(new Date(t));
  if (Date.UTC(back.year, back.month - 1, back.day, back.hour, back.minute) !== wall) return null;
  return new Date(t);
}

function pad(n) { return String(n).padStart(2, '0'); }
function localDateStr(date) { const p = localParts(date); return `${p.year}-${pad(p.month)}-${pad(p.day)}`; }

function parseNight(str) {
  if (typeof str !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(str)) return null;
  const [y, m, d] = str.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return { y, m, d, dow: dt.getUTCDay() };
}

function nightSlots(night) {
  const n = parseNight(night);
  if (!n || !OPEN_DAYS.includes(n.dow)) return [];
  const out = [];
  for (let i = 0; i < SLOT_COUNT; i++) {
    const t = zonedToUtc(n.y, n.m, n.d, OPEN_HOUR, i * SLOT_MINUTES);
    if (t) out.push(t);
  }
  return out;
}

function addDays(nightStr, k) {
  const n = parseNight(nightStr);
  const dt = new Date(Date.UTC(n.y, n.m - 1, n.d) + k * DAY_MS);
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

// open nights that still have a future slot, within the booking horizon (yesterday counts: its night runs past midnight)
function upcomingNights(now) {
  const today = localDateStr(now);
  const out = [];
  for (let k = -1; k <= HORIZON_DAYS; k++) {
    const night = addDays(today, k);
    const s = nightSlots(night);
    if (s.length && s[s.length - 1].getTime() > now.getTime()) out.push(night);
  }
  return out;
}

// validate an ISO instant a client wants to book
function resolveSlot(iso, now) {
  if (typeof iso !== 'string' || iso.length > 40 || !/^\d{4}-\d{2}-\d{2}T.*(Z|[+-]\d{2}:\d{2})$/.test(iso)) return { ok: false, error: 'bad_slot' };
  const t = new Date(iso);
  if (Number.isNaN(t.getTime()) || !parseNight(iso.slice(0, 10))) return { ok: false, error: 'bad_slot' }; // V8 rolls Feb 30 into March
  if (t.getTime() <= now.getTime()) return { ok: false, error: 'slot_in_past' };
  const day = localDateStr(t);
  // after-midnight slots belong to the night that opened the evening before
  for (const night of [day, addDays(day, -1)]) {
    if (nightSlots(night).some((s) => s.getTime() === t.getTime())) {
      if (night > addDays(localDateStr(now), HORIZON_DAYS)) return { ok: false, error: 'too_far' };
      return { ok: true, slotStart: t, night };
    }
  }
  return { ok: false, error: 'not_a_slot' };
}

module.exports = { TZ, CAPACITY, SLOT_MINUTES, HORIZON_DAYS, zonedToUtc, localDateStr, nightSlots, upcomingNights, resolveSlot, parseNight, addDays };
