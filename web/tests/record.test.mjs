import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { asUptime, pctText, sinceText, spanText, waitText } from "../src/record.ts";

const nb = (s) => s.replace(/\u00a0/g, " ");

test("a share of minutes is never rounded up to a clean record", () => {
  assert.equal(pctText(99.219), "99.2%");
  assert.equal(pctText(99.96), "99.9%");
  assert.equal(pctText(100), "100%");
  assert.equal(pctText(0), "0%");
  // A source with no open minutes yet has no share.
  assert.equal(pctText(null), "–");
});

test("the record's span and its longest wait, in their two largest units", () => {
  assert.equal(nb(spanText("2026-12-22T05:48:13.000Z", "2026-12-22T07:56:11.000Z")), "2 h 7 min");
  assert.equal(nb(spanText("2026-12-22T05:48:13.000Z", "2026-12-25T09:50:00.000Z")), "3 d 4 h");
  assert.equal(nb(spanText("2026-12-22T05:48:13.000Z", "2026-12-22T06:28:13.000Z")), "40 min");
  assert.equal(nb(sinceText("2026-12-22T05:48:13.000Z")), "22 Dec, 05:48 UTC");
  assert.equal(nb(waitText(138, 128)), "2 min 18 s");
  assert.equal(nb(waitText(38, 128)), "38 s");
  assert.equal(nb(waitText(3900, 500)), "1 h 5 min");
  // No open minute on record: there was nothing to wait for.
  assert.equal(waitText(0, 0), "–");
});

test("the bundled record has the shape the card shows, and anything else is left out", () => {
  const file = JSON.parse(readFileSync(new URL("../public/uptime.json", import.meta.url), "utf8"));
  const u = asUptime(file);
  assert.ok(u);
  for (const k of ["primary", "check", "witness"]) assert.equal(typeof u.sources[k].confirmations, "number");
  assert.equal(asUptime(null), null);
  assert.equal(asUptime({ from: "2026-12-22T05:48:13.000Z" }), null);
  assert.equal(asUptime({ ...file, sources: { primary: file.sources.primary } }), null);
});
