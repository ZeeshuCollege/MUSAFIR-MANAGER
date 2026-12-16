import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getIstDayKey,
  formatIstDayLabel,
  formatIstClock,
  getMsUntilNextIstMidnight,
} from '../src/utils/istTime.js';

test('getIstDayKey rolls over at exact IST midnight (18:30:00 UTC)', () => {
  // 2026-12-16T18:29:59Z === 2026-12-16 23:59:59 IST
  const beforeMidnight = Date.UTC(2026, 11, 16, 18, 29, 59);
  assert.equal(getIstDayKey(beforeMidnight), '2026-12-16');

  // 2026-12-16T18:30:00Z === 2026-12-17 00:00:00 IST
  const atMidnight = Date.UTC(2026, 11, 16, 18, 30, 0);
  assert.equal(getIstDayKey(atMidnight), '2026-12-17');
});

test('formatIstDayLabel, formatIstClock, and countdown format accurately', () => {
  const sampleMs = Date.UTC(2026, 11, 16, 8, 1, 0); // 13:31 IST
  assert.equal(formatIstDayLabel('2026-12-16'), '16 Dec 2026');
  assert.equal(formatIstClock(sampleMs), '13:31 IST');
  // Remaining until 18:30Z = 10h 29m = 37740_000 ms
  assert.equal(getMsUntilNextIstMidnight(sampleMs), 10 * 3600_000 + 29 * 60_000);
});
