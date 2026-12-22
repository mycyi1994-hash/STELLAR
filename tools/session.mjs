// The market calendar of contracts/session/src/lib.rs (MarketClock's rules) in JavaScript: NYSE
// holidays and early closes, the 24/5 session (Sunday 20:00 to Friday 20:00 New York) and regular
// hours, daylight saving included. Pure, no network: tools/session.test.mjs checks it against dates
// the contract's own tests use.
//
//   node tools/session.mjs --regular    exit 0 in regular NYSE hours, 3 outside them
import { pathToFileURL } from "node:url";

const DAY = 86_400;
const HOUR = 3_600;

/** Days since 1970-01-01 of a calendar date. */
export const dateDay = (y, m, d) => Date.UTC(y, m - 1, d) / 1000 / DAY;
/** 0 = Sunday ... 6 = Saturday. */
export const weekday = (day) => (day + 4) % 7;
const ymd = (day) => {
  const d = new Date(day * DAY * 1000);
  return [d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()];
};
const nthWeekday = (y, m, wd, n) => {
  const first = dateDay(y, m, 1);
  return first + ((wd + 7 - weekday(first)) % 7) + 7 * (n - 1);
};
const lastMondayOfMay = (y) => {
  const last = dateDay(y, 5, 31);
  return last - ((weekday(last) + 6) % 7);
};
function easter(y) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100;
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = h + l - 7 * m + 114;
  return dateDay(y, Math.floor(n / 31), (n % 31) + 1);
}
const observed = (day) => (weekday(day) === 6 ? day - 1 : weekday(day) === 0 ? day + 1 : day);
const thanksgiving = (y) => nthWeekday(y, 11, 4, 4);

/** The NYSE full-day holiday on a New York calendar day, by name, or null. */
export function holidayName(day) {
  const [y] = ymd(day);
  const newYear = dateDay(y, 1, 1);
  if (weekday(newYear) !== 6 && day === observed(newYear)) return "New Year's Day";
  if (day === nthWeekday(y, 1, 1, 3)) return "Martin Luther King Jr. Day";
  if (day === nthWeekday(y, 2, 1, 3)) return "Washington's Birthday";
  if (day === easter(y) - 2) return "Good Friday";
  if (day === lastMondayOfMay(y)) return "Memorial Day";
  if (day === observed(dateDay(y, 6, 19))) return "Juneteenth";
  if (day === observed(dateDay(y, 7, 4))) return "Independence Day";
  if (day === nthWeekday(y, 9, 1, 1)) return "Labor Day";
  if (day === thanksgiving(y)) return "Thanksgiving";
  if (day === observed(dateDay(y, 12, 25))) return "Christmas";
  return null;
}
export const isHoliday = (day) => holidayName(day) !== null;
export function isEarlyClose(day) {
  const [y] = ymd(day);
  const monToThu = weekday(day) >= 1 && weekday(day) <= 4;
  return day === thanksgiving(y) + 1 || (monToThu && (day === dateDay(y, 7, 3) || day === dateDay(y, 12, 24)));
}
export const isTradingDay = (day) => weekday(day) !== 0 && weekday(day) !== 6 && !isHoliday(day);

/** Unix time of a New York day and minute: UTC-4 from 02:00 local on the second Sunday of March
 *  to 02:00 local on the first Sunday of November, UTC-5 otherwise. */
export function instant(day, minute) {
  const [y] = ymd(day);
  const start = nthWeekday(y, 3, 0, 2), end = nthWeekday(y, 11, 0, 1);
  const local = day * 1440 + minute;
  const dst = local >= start * 1440 + 120 && local < end * 1440 + 120;
  return day * DAY + minute * 60 + (dst ? 4 : 5) * HOUR;
}

/** Every closure of the 24/5 session that starts and ends inside [from, to] (unix seconds):
 *  { closesAt, reopensAt, kind, days }. A trading day's session runs from 20:00 New York the
 *  evening before to 20:00 on the day (13:00 on an early close); a gap between sessions is a closure. */
export function closures(from, to) {
  // lastDay / nextDay: the trading days before and after the closure; days: the New York days in between.
  const sessions = [];
  for (let d = Math.floor(from / DAY) - 7; d <= Math.ceil(to / DAY) + 7; d++) {
    if (isTradingDay(d)) sessions.push({ day: d, start: instant(d - 1, 20 * 60), end: instant(d, isEarlyClose(d) ? 13 * 60 : 20 * 60) });
  }
  const out = [];
  for (let i = 1; i < sessions.length; i++) {
    const a = sessions[i - 1], b = sessions[i];
    if (b.start <= a.end) continue; // the sessions run into each other
    if (a.end < from || b.start > to) continue;
    const between = [];
    for (let d = a.day + 1; d < b.day; d++) between.push(d);
    const holidays = between.map(holidayName).filter(Boolean);
    const weekend = between.some((d) => weekday(d) === 0 || weekday(d) === 6);
    const parts = [];
    if (isEarlyClose(a.day)) parts.push("early close");
    if (weekend) parts.push("weekend");
    if (holidays.length) parts.push(holidays.join(", "));
    const name = (d) => ymd(d).map((x) => String(x).padStart(2, "0")).join("-");
    out.push({ closesAt: a.end, reopensAt: b.start, kind: parts.join(" + "), lastDay: name(a.day), nextDay: name(b.day), days: between.map(name) });
  }
  return out;
}

/** New York's calendar day (days since 1970) and minute of the day at unix time `t`. */
export function newYork(t) {
  // The offset is one of two; the right one maps the local time back to `t`.
  for (const off of [4, 5]) {
    const local = t - off * HOUR;
    const day = Math.floor(local / DAY), minute = Math.floor((local - day * DAY) / 60);
    if (instant(day, minute) === t - (t % 60)) return { day, minute };
  }
  // The repeated hour in November reads as its first pass; nothing opens or closes in it.
  const local = t - 5 * HOUR;
  return { day: Math.floor(local / DAY), minute: Math.floor((local % DAY) / 60) };
}

/** When the running 24/5 session opened (MarketClock's `stretch_open`), or null while it is closed. */
export function stretchOpen(t) {
  const { day, minute } = newYork(t);
  const sd = minute >= 1200 ? day + 1 : day;
  if (!isTradingDay(sd) || (sd === day && minute >= (isEarlyClose(sd) ? 780 : 1200))) return null;
  let first = sd;
  while (isTradingDay(first - 1) && !isEarlyClose(first - 1)) first--;
  return instant(first - 1, 1200);
}

/** When today's regular session (09:30 New York) opened, while `t` is in it; else null. */
export function regularOpen(t) {
  const { day, minute } = newYork(t);
  if (!isTradingDay(day) || minute < 570 || minute >= (isEarlyClose(day) ? 780 : 960)) return null;
  return instant(day, 570);
}

/** While the feeds are open: when regular hours last began in this stretch; null before the first time. */
export function lastRegularOpen(t) {
  const opened = stretchOpen(t);
  if (opened === null) return null;
  const { day, minute } = newYork(t);
  const open = instant(minute < 570 ? day - 1 : day, 570);
  return open >= opened ? open : null;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href && process.argv.includes("--regular")) {
  const open = regularOpen(Math.floor(Date.now() / 1000)) !== null;
  console.log(open ? "in regular NYSE hours" : "outside regular NYSE hours");
  process.exit(open ? 0 : 3);
}
