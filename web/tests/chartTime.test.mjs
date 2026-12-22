import { test } from "node:test";
import assert from "node:assert/strict";
import { holdKind, lastRecord, mergeMarks, nyClock, nyDay, nyWeekday, sessionPart, timeAxis, timeScale, timeTicks, tradingFrom, tradingPoints, linePath } from "../src/chartTime.ts";

// Two sessions of the 24/5 clock in history.json: Sun 20:00 New York to Fri 20:00 New York.
const H = 3600;
const s1 = [Date.UTC(2026, 11, 7, 1) / 1000, Date.UTC(2026, 11, 12, 1) / 1000]; // Dec 6 20:00 .. Dec 11 20:00 NY
const s2 = [Date.UTC(2026, 11, 14, 1) / 1000, Date.UTC(2026, 11, 19, 1) / 1000]; // Dec 13 20:00 .. Dec 18 20:00 NY
const sessions = [s1, s2];
const sat = Date.UTC(2026, 11, 19, 15) / 1000; // Sat Dec 19, 10:00 New York

test("closed time takes no width: the weekend between two sessions is one small gap", () => {
  const t0 = s1[0] + 24 * H;
  const sc = timeScale(t0, sat, sessions, 603, 3);
  assert.equal(sc.breaks, 1);
  // the trading time is 96 h of s1 plus 120 h of s2; 600 px are left after the 3 px gap
  assert.equal(sc.x(t0), 0);
  assert.ok(Math.abs(sc.x(s1[1] - 1) - (96 / 216) * 600) < 0.01);
  assert.ok(Math.abs(sc.x(s2[0]) - ((96 / 216) * 600 + 3)) < 1e-9);
  assert.equal(sc.x(s2[1]), 603);
  // a weekend time sits at the end of the session before it, and the live point after the close at the right edge
  assert.ok(Math.abs(sc.x(s1[1] + 20 * H) - (96 / 216) * 600) < 1e-9);
  assert.equal(sc.x(sat), 603);
  // x never goes backwards
  let prev = -1;
  for (let t = t0; t <= sat; t += 900) { const x = sc.x(t); assert.ok(x >= prev); prev = x; }
});

test("the closed share of the plotted width is the break gaps only", () => {
  const t0 = sat - 30 * 86400;
  const many = [];
  for (let d = -6; d <= 0; d++) many.push([s2[0] + d * 7 * 86400, s2[1] + d * 7 * 86400]);
  const sc = timeScale(t0, sat, many, 800, 3);
  // the width spent on closed time is the gaps: under 2% at 800 px
  assert.ok((sc.breaks * 3) / 800 < 0.02);
});

test("without sessions the axis is plain calendar time", () => {
  const sc = timeScale(0, 100, undefined, 200);
  assert.equal(sc.x(50), 100);
  assert.equal(sc.breaks, 0);
  assert.deepEqual(timeAxis(0, 100).at(25), { f: 0.25, k: 0 });
});

test("1D on a Saturday is the last 24 h of trading, Thursday 20:00 to Friday 20:00 New York", () => {
  assert.equal(tradingFrom(sessions, sat, 86400), s2[1] - 86400);
  // mid-week it is the past 24 h
  const wed = s2[0] + 60 * H;
  assert.equal(tradingFrom(sessions, wed, 86400), wed - 86400);
  // Monday 08:00 reaches back over the weekend into Friday
  const mon = s2[0] + 12 * H;
  assert.equal(tradingFrom(sessions, mon, 86400), s1[1] - 12 * H);
  assert.equal(tradingFrom(undefined, 1000, 100), 900);
});

test("points outside the sessions are dropped, except the live one", () => {
  const pts = [{ t: s1[1] - 900, v: 1 }, { t: s1[1] + 900, v: 1 }, { t: s2[0], v: 2 }, { t: sat, v: 3 }];
  assert.deepEqual(tradingPoints(pts, sessions).map((p) => p.v), [1, 2, 3]);
});

test("the line breaks at each session break", () => {
  const sc = timeScale(s1[0], s2[1], sessions, 300);
  const d = linePath([{ t: s1[0], v: 1 }, { t: s1[1] - 900, v: 1 }, { t: s2[0], v: 2 }, { t: s2[1] - 1, v: 2 }], sc.x, () => 5, sc.part);
  assert.equal((d.match(/M/g) || []).length, 2);
});

test("ticks: New York hours for a day, trading midnights for a week, Mondays for a month", () => {
  const from = tradingFrom(sessions, sat, 86400);
  const day = timeTicks(from, s2[1], true, 5, sessions);
  assert.deepEqual(day.map(nyClock), ["00:00", "06:00", "12:00", "18:00"]);
  const week = timeTicks(sat - 7 * 86400, sat, false, 5, sessions);
  assert.deepEqual(week.map(nyDay), ["Dec 14", "Dec 15", "Dec 16", "Dec 17", "Dec 18"]);
  const many = [];
  for (let d = -6; d <= 0; d++) many.push([s2[0] + d * 7 * 86400, s2[1] + d * 7 * 86400]);
  const month = timeTicks(sat - 30 * 86400, sat, false, 5, many);
  assert.ok(month.length <= 5 && month.length >= 3);
  for (const t of month) assert.match(new Date(t * 1000).toLocaleDateString("en-US", { timeZone: "America/New_York", weekday: "short" }), /Mon/);
  // no tick in closed time
  for (const t of [...day, ...week, ...month]) assert.ok(sessions.concat(many).some(([a, b]) => t >= a && t < b));
});

test("ticks without sessions keep calendar steps and use the 24 h clock", () => {
  const t = timeTicks(Date.UTC(2026, 11, 18, 5) / 1000, Date.UTC(2026, 11, 19, 5) / 1000, true);
  assert.ok(t.length <= 5);
  for (const x of t) assert.match(nyClock(x), /^\d\d:00$/);
});

test("fill markers closer than 8 px merge into the latest", () => {
  const x = (t) => t;
  const m = mergeMarks([{ t: 10, buy: true }, { t: 3, buy: false }, { t: 5, buy: true }, { t: 30, buy: false }], x, 8);
  assert.deepEqual(m.map((k) => k.t), [10, 30]);
  assert.equal(m[0].buy, true);
});

test("a live price after the close is a closed hold; after unrecorded trading time, a gap", () => {
  const step = 900;
  // recorded up to the last step of Friday's session, live on Saturday: closed
  const fri = [{ t: s2[1] - 2 * step, v: 1 }, { t: s2[1] - step, v: 1 }, { t: sat, v: 1 }];
  assert.equal(holdKind(fri, sessions, step), "closed");
  // the record stops on Wednesday, live on Saturday: trading time went by with no record
  const wed = [{ t: s2[0] + 48 * H, v: 1 }, { t: s2[0] + 48 * H + step, v: 1 }, { t: sat, v: 2 }];
  assert.equal(holdKind(wed, sessions, step), "gap");
  // live within the hold limit of the record: no hold
  const fresh = [{ t: s2[0] + 48 * H, v: 1 }, { t: s2[0] + 49 * H, v: 1 }, { t: s2[0] + 50 * H, v: 2 }];
  assert.equal(holdKind(fresh, sessions, step), null);
  assert.equal(holdKind(fri.slice(1), sessions, step), null);
});

test("the last record inside a session names the trading day a weekend 1D shows", () => {
  const step = 3600;
  const t0 = s1[0];
  const n = Math.floor((sat - t0) / step) + 1;
  // Saturday's samples are outside the sessions: the last record is Friday 19:00 New York
  assert.equal(lastRecord(t0, step, n, sat, sessions), s2[1] - step);
  assert.equal(nyWeekday(s2[1] - step), "Fri, Dec 18");
  // a shorter series ends earlier
  assert.equal(lastRecord(t0, step, 10, sat, sessions), t0 + 9 * step);
  assert.equal(lastRecord(sat, step, 1, sat, sessions), null);
});

test("the 24/5 session names its hour, in New York time", () => {
  const at = (iso) => sessionPart(Date.parse(iso) / 1000);
  assert.equal(at("2026-12-21T14:29:00Z"), "Pre-market");
  assert.equal(at("2026-12-21T14:30:00Z"), "Regular hours");
  assert.equal(at("2026-12-21T21:00:00Z"), "After hours");
  assert.equal(at("2026-12-22T01:00:00Z"), "Overnight");
  assert.equal(at("2026-12-22T09:00:00Z"), "Pre-market");
  assert.equal(at("2026-07-06T13:30:00Z"), "Regular hours"); // daylight time
});
