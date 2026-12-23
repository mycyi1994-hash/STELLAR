// The second timer (tools/timer): what it reads, when it starts a job, and that it never guesses.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { Address, TransactionBuilder, nativeToScVal, scValToNative, xdr } from "@stellar/stellar-sdk";
import { SYMBOLS } from "./feeds.mjs";
import { ROLES } from "./relay.mjs";
import { deployment } from "./stellar.mjs";
import { STALE_AFTER as WATCHDOG } from "./watchdog.mjs";
import { calls } from "./timer/build.mjs";
import { STALE_AFTER, scval, stale, tick, tokenFor } from "./timer/timer.mjs";

const CALLS = JSON.parse(readFileSync(new URL("./timer/calls.json", import.meta.url), "utf8"));
const NOW = 1_800_000_000;
const quote = (checked_at, price = 34_228_168_843n) =>
  nativeToScVal({ checked_at, price, round: 36893488147419103835n, source_time: Math.max(0, checked_at - 40) }, { type: { checked_at: ["symbol", "u64"], price: ["symbol", "i128"], round: ["symbol", "u128"], source_time: ["symbol", "u64"] } });
const answer = (times) => xdr.ScVal.scvVec(times.map((t) => quote(t))).toXDR("base64");

/** A network in which each source was last confirmed `ages[source]` seconds ago, and GitHub lists
 *  `runs`. Records every request. */
function world({ ages, runs = [], rpc = 200, list = 200 }) {
  const seen = [];
  const fetch = async (url, init = {}) => {
    seen.push({ url, method: init.method ?? "GET", headers: init.headers ?? {}, body: init.body ? JSON.parse(init.body) : null });
    if (url === CALLS.rpcUrl) {
      const source = Object.keys(CALLS.sources).find((k) => CALLS.sources[k].transaction === seen.at(-1).body.params.transaction);
      const times = ages[source] === null ? [0, 0] : [NOW - ages[source] - 500, NOW - ages[source]];
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { results: [{ auth: [], xdr: answer(times) }] } }), { status: rpc });
    }
    if (url.endsWith("/runs?per_page=40")) return new Response(JSON.stringify({ workflow_runs: runs.map(([display_title, status]) => ({ display_title, status })) }), { status: list });
    if (url.endsWith("/dispatches")) return new Response(null, { status: 204 });
    throw new Error(`unexpected request to ${url}`);
  };
  return { fetch, seen, started: () => seen.filter((r) => r.method === "POST" && r.url.endsWith("/dispatches")) };
}
const fresh = { primary: 20, check: 31, witness: 75 };

test("it reads a contract's answer as the SDK does, with no SDK", () => {
  const value = xdr.ScVal.scvVec([
    quote(NOW),
    xdr.ScVal.scvVoid(),
    nativeToScVal({ a: -5n, bcdef: 2n ** 100n + 7n, flag: true, n: 9, list: ["XLM", "GOOGL"] }, { type: { a: ["symbol", "i128"], bcdef: ["symbol", "u128"], flag: ["symbol"], n: ["symbol", "u32"], list: ["symbol", "symbol"] } }),
  ]);
  const [read, end] = scval(new Uint8Array(value.toXDR()));
  const sdk = scValToNative(value);
  assert.equal(end, value.toXDR().length);
  assert.deepEqual(read[0], sdk[0]);
  assert.equal(read[1], null);
  assert.deepEqual({ ...read[2], n: Number(read[2].n) }, sdk[2]);
  assert.throws(() => scval(new Uint8Array(Address.fromString(CALLS.sources.primary.contract).toScVal().toXDR())), /does not hold/);
});

test("a source stopped after as long without a confirmation as the watchdog allows", () => {
  assert.equal(STALE_AFTER, WATCHDOG);
  assert.deepEqual(stale({ primary: STALE_AFTER, check: STALE_AFTER + 1, witness: null }), ["check", "witness"]);
});

test("while every source is confirmed it asks GitHub nothing", async () => {
  const w = world({ ages: fresh });
  const r = await tick({ token: "t", fetch: w.fetch, now: NOW });
  assert.deepEqual(r.ages, fresh);
  assert.deepEqual([r.stale, r.started, r.error], [[], [], undefined]);
  assert.ok(w.seen.every((q) => q.url === CALLS.rpcUrl));
});

test("it starts the job of a source that stopped and has none, on main, with the token", async () => {
  const w = world({ ages: { ...fresh, witness: 4000 }, runs: [["relayer (primary)", "in_progress"], ["relayer (witness)", "completed"]] });
  const r = await tick({ token: "t0ken", fetch: w.fetch, now: NOW });
  assert.deepEqual([r.stale, r.busy, r.started], [["witness"], [], ["witness"]]);
  const [sent] = w.started();
  assert.equal(sent.url, "https://api.github.com/repos/mycyi1994-hash/STELLAR/actions/workflows/relayer.yml/dispatches");
  assert.deepEqual(sent.body, { ref: "main", inputs: { source: "witness" } });
  assert.equal(sent.headers.authorization, "Bearer t0ken");
  assert.equal(w.started().length, 1);
});

test("it leaves a stopped source alone while a job of it, or of all three, is running or waiting", async () => {
  for (const run of [["relayer (check)", "in_progress"], ["relayer (check)", "pending"], ["relayer (all)", "queued"]]) {
    const w = world({ ages: { ...fresh, check: null }, runs: [run] });
    const r = await tick({ token: "t", fetch: w.fetch, now: NOW });
    assert.deepEqual([r.stale, r.busy, r.started], [["check"], ["check"], []], run.join(" "));
    assert.equal(w.started().length, 0);
  }
});

test("all three gone: it starts all three", async () => {
  const w = world({ ages: { primary: 7200, check: 7200, witness: 7200 }, runs: [["relayer (all)", "completed"]] });
  const r = await tick({ token: "t", fetch: w.fetch, now: NOW });
  assert.deepEqual(r.started, ["primary", "check", "witness"]);
});

test("without a token it starts nothing and says what it would", async () => {
  const w = world({ ages: { ...fresh, primary: 1000 } });
  const r = await tick({ fetch: w.fetch, now: NOW });
  assert.deepEqual([r.started, r.wouldStart], [[], ["primary"]]);
  assert.equal(w.started().length, 0);
  assert.ok(w.seen.every((q) => !("authorization" in q.headers)));
});

test("when the chain or GitHub cannot be read it starts nothing", async () => {
  for (const broken of [{ rpc: 503 }, { list: 403 }]) {
    const w = world({ ages: { primary: 9000, check: 9000, witness: 9000 }, ...broken });
    const r = await tick({ token: "t", fetch: w.fetch, now: NOW });
    assert.ok(r.error, JSON.stringify(broken));
    assert.deepEqual(r.started, []);
    assert.equal(w.started().length, 0);
  }
});

test("its three calls are of this deployment, and each only reads the quotes of the seven stocks", () => {
  const d = deployment();
  assert.deepEqual(CALLS, calls(d), "node timer/build.mjs");
  for (const [role, { contract }] of Object.entries(ROLES)) {
    const tx = TransactionBuilder.fromXDR(CALLS.sources[role].transaction, d.passphrase);
    const [op] = tx.operations;
    const call = op.func.invokeContract;
    assert.equal(tx.operations.length, 1);
    assert.equal(Address.fromScAddress(call.contractAddress).toString(), d.contracts[contract]);
    assert.equal(call.functionName.toString(), "quotes");
    assert.deepEqual(call.args.map(scValToNative), [SYMBOLS]);
    // Nobody's account, no signature, no time limit: it can be simulated for ever and never sent.
    assert.equal(tx.source, "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF");
    assert.deepEqual([tx.signatures.length, tx.timeBounds.maxTime], [0, "0"]);
  }
});

test("from the command line a token is used only when asked to start jobs", () => {
  const env = { GH_TOKEN: "a token that happens to be in the shell" };
  assert.equal(tokenFor(["node", "run.mjs"], env), undefined);
  assert.equal(tokenFor(["node", "run.mjs", "--loop"], env), undefined);
  assert.equal(tokenFor(["node", "run.mjs", "--start"], env), env.GH_TOKEN);
  assert.equal(tokenFor(["node", "run.mjs", "--start"], {}), undefined);
  assert.equal(tokenFor(["node", "run.mjs", "--start"], { GH_TOKEN: "" }), undefined);
});
