// Decode the vault's events in a testnet transaction, so a refusal reads as a reason and not as
// `settle(10) -> 0`. A `held` event's first value is the guard's reason code; `refund` carries the
// vault's; both are printed as a sentence (tools/explain.mjs). Needs no key and sends nothing.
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
    const events = contractEvents(await metaXdr(h));
    const lines = describe(events);
    console.log(`${h.slice(0, 8)}…  ${lines.length ? lines.join("; ") : "no held, refund or fill event"}`);
    if (process.env.VERBOSE) for (const e of events) console.log("   ", JSON.stringify(e, (_k, v) => (typeof v === "bigint" ? String(v) : v)));
  }
}
