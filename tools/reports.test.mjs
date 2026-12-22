import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { contents, reportIn } from "../sdk/src/reports.mjs";

const { reports } = JSON.parse(readFileSync(new URL("../replays/moments.json", import.meta.url)));

/** ABI-encode a transmit call, as the nodes do. */
function transmit({ context, report, signatures }) {
  const word = (n) => n.toString(16).padStart(64, "0");
  const pad = report.padEnd(Math.ceil(report.length / 64) * 64, "0");
  const list = (xs) => word(xs.length) + xs.join("");
  const rs = signatures.map((s) => s.slice(0, 64));
  const ss = signatures.map((s) => s.slice(64, 128));
  const vs = signatures.map((s) => s.slice(128)).join("").padEnd(64, "0");
  const head = 7 * 32;
  const reportAt = head;
  const rsAt = reportAt + 32 + pad.length / 2;
  const ssAt = rsAt + 32 * (1 + rs.length);
  return "b1dc65a4" + context + word(reportAt) + word(rsAt) + word(ssAt) + vs + word(report.length / 2) + pad + list(rs) + list(ss);
}

test("a report is taken out of transmit calldata as it was signed, also behind a forwarder", () => {
  for (const r of Object.values(reports)) {
    const signed = { context: r.context, report: r.report, signatures: r.signatures };
    assert.deepEqual(reportIn("0x" + transmit(signed)), signed);
    assert.deepEqual(reportIn("0x6fadcf72" + "0".repeat(62) + "aa" + "0".repeat(62) + "40" + transmit(signed)), signed);
    const c = contents(r.report);
    assert.deepEqual([String(c.price), c.time], [r.price, r.time]);
    assert.ok(c.low <= c.price && c.price <= c.high);
  }
  assert.throws(() => reportIn("0xdeadbeef"), /not a transmit/);
});
