// Say why a testnet transaction refused, so that it reads as a reason and not as `settle(10) -> 0`.
// From the vault's events: `held` carries the guard's reason code, `refund` the vault's. From a replay
// (`play`), which has no event, the verdict it returned. Printed as a sentence (tools/explain.mjs).
// Needs no key and sends nothing.
//
//   node tools/refusal.mjs <tx hash> [more hashes]
//
// The result meta comes from stellar.expert's public API, which keeps it after the RPC's
// seven-day window; the RPC is the fallback for a transaction stellar.expert has not indexed yet.
import { scValToNative, StrKey, xdr } from "@stellar/stellar-sdk";
import { pathToFileURL } from "node:url";
import { explainCode } from "./explain.mjs";
import { deployment } from "./stellar.mjs";

async function metaXdr(hash) {
  const r = await fetch(`https://api.stellar.expert/explorer/testnet/tx/${hash}`);
  if (r.ok) {
    const j = await r.json();
    if (j.meta) return j.meta;
  }
  const d = deployment();
  const rpc = await fetch(d.rpcUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getTransaction", params: { hash } }),
  }).then((x) => x.json());
  if (rpc.result?.resultMetaXdr) return rpc.result.resultMetaXdr;
  throw Error(`no result meta for ${hash} (status ${rpc.result?.status ?? "unknown"})`);
}

/** Contract events of a TransactionMeta (v3 or v4) as { contract, topics, data } with native values. */
export function contractEvents(metaB64) {
  const meta = xdr.TransactionMeta.fromXDR(metaB64, "base64").value;
  // v4 keeps each operation's events with the operation; v3 keeps them in sorobanMeta.
  const raw = meta.operations ? meta.operations.flatMap((op) => op.events ?? []) : (meta.sorobanMeta?.events ?? []);
  return raw
    .filter((e) => e.type?.name === "contract")
    .map((e) => {
      const body = e.body.value;
      return {
        contract: e.contractId ? StrKey.encodeContract(Buffer.from(e.contractId.value ?? e.contractId)) : null,
        topics: body.topics.map((t) => scValToNative(t)),
        data: scValToNative(body.data),
      };
    });
}

/** What the transaction's contract call returned, as native values, or null. */
export function returned(metaB64) {
  const value = xdr.TransactionMeta.fromXDR(metaB64, "base64").value.sorobanMeta?.returnValue;
  return value ? scValToNative(value) : null;
}

/** The guard's answer in what a replay returned, or null for anything else. */
export function judged(value) {
  const v = value?.verdict;
  if (typeof v?.reason !== "number") return null;
  return v.reason ? `the guard refused, reason #${v.reason}: ${explainCode(v.reason)}` : `the guard priced it at $${(Number(v.prices[0]) / 1e8).toFixed(2)}`;
}

/** One line per vault event that says what happened to waiting orders. */
export function describe(events) {
  const out = [];
  for (const e of events) {
    const name = String(e.topics[0]);
    if (name === "held") {
      const code = Array.isArray(e.data) ? Number(e.data[0]) : Number(e.data);
      out.push(`held, reason #${code}: ${explainCode(code)}`);
    } else if (name === "refund") {
      const code = Array.isArray(e.data) ? Number(e.data.at(-1)) : Number(e.data);
      out.push(`refunded, reason #${code}: ${explainCode(code)}`);
    } else if (name === "fill") {
      out.push("filled");
    }
  }
  return out;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const hashes = process.argv.slice(2);
  if (!hashes.length) {
    console.log("usage: node tools/refusal.mjs <tx hash> [more hashes]");
    process.exit(1);
  }
  for (const h of hashes) {
    const meta = await metaXdr(h);
    const events = contractEvents(meta);
    const lines = [judged(returned(meta)), ...describe(events)].filter(Boolean);
    console.log(`${h.slice(0, 8)}…  ${lines.length ? lines.join("; ") : "no refusal, refund, fill or replay in it"}`);
    if (process.env.VERBOSE) for (const e of events) console.log("   ", JSON.stringify(e, (_k, v) => (typeof v === "bigint" ? String(v) : v)));
  }
}
