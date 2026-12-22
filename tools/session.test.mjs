import test from "node:test";
import assert from "node:assert/strict";
import { closures, lastRegularOpen, regularOpen, stretchOpen } from "./session.mjs";

const utc = (...a) => { const [y, m, d, h = 0, n = 0] = a; return Date.UTC(y, m - 1, d, h, n) / 1000; };

// The dates of contracts/session/src/lib.rs's own tests: the two calendars must agree.
test("the running session's start is MarketClock's stretch_open", () => {
  assert.equal(stretchOpen(utc(2026, 12, 21, 0, 59)), null); // Sunday 19:59 New York
  assert.equal(stretchOpen(utc(2026, 12, 21, 1, 0)), utc(2026, 12, 21, 1, 0));
  assert.equal(stretchOpen(utc(2026, 12, 23, 15, 0)), utc(2026, 12, 21, 1, 0));
  assert.equal(stretchOpen(utc(2026, 12, 28, 15, 0)), utc(2026, 12, 28, 1, 0)); // after Christmas
  assert.equal(stretchOpen(utc(2026, 11, 26, 1, 0)), null); // Thanksgiving
  assert.equal(stretchOpen(utc(2026, 11, 27, 15, 0)), utc(2026, 11, 27, 1, 0));
  assert.equal(stretchOpen(utc(2026, 11, 27, 18, 0)), null); // the early close
});

test("regular hours: 09:30 to 16:00 New York, 13:00 on an early close, daylight saving included", () => {
  const open = utc(2026, 12, 21, 14, 30);
  assert.equal(regularOpen(open), open);
  assert.equal(regularOpen(open - 1), null);
  assert.equal(regularOpen(utc(2026, 12, 21, 20, 59)), open);
  assert.equal(regularOpen(utc(2026, 12, 21, 21, 0)), null);
  assert.equal(regularOpen(utc(2026, 7, 1, 13, 30)), utc(2026, 7, 1, 13, 30));
  assert.ok(regularOpen(utc(2026, 11, 27, 17, 59)));
  assert.equal(regularOpen(utc(2026, 11, 27, 18, 0)), null);
  assert.equal(regularOpen(utc(2027, 3, 15, 13, 30)), utc(2027, 3, 15, 13, 30));
  assert.equal(regularOpen(utc(2026, 12, 25, 15, 0)), null);
});

test("the last 09:30 holds until the next one or the end of the stretch", () => {
  const monday = utc(2026, 12, 21, 14, 30);
  assert.equal(lastRegularOpen(utc(2026, 12, 21, 1, 0)), null); // Sunday 20:00 New York
  assert.equal(lastRegularOpen(monday - 1), null);
  assert.equal(lastRegularOpen(monday), monday);
  assert.equal(lastRegularOpen(utc(2026, 12, 21, 21, 0)), monday); // 16:00
  assert.equal(lastRegularOpen(monday + 86_399), monday);
  assert.equal(lastRegularOpen(monday + 86_400), monday + 86_400);
  assert.equal(lastRegularOpen(utc(2026, 12, 25, 15, 0)), null);
});

test("a session's start is the reopening of the closure before it, all year", () => {
  for (const c of closures(utc(2026, 1, 1), utc(2027, 12, 31))) {
    assert.equal(stretchOpen(c.reopensAt), c.reopensAt);
    assert.equal(stretchOpen(c.reopensAt - 1), null);
    assert.equal(stretchOpen(c.closesAt), null);
    assert.notEqual(stretchOpen(c.closesAt - 60), null);
  }
});
