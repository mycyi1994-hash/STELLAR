// Keeps the testnet contracts from being archived. On Stellar every ledger entry has a time to live;
// an instance or code entry that runs out is archived, and the app and the read-only checks then find
// nothing until someone restores it. Anyone may extend any entry, so this needs none of our keys: it
// makes throwaway accounts, funds them with Friendbot and discards them when it ends.
//
//   node ttl.mjs [--dry] [--ledgers 2000000] [--below 1800000] [file.json ...]
//
// It reads every contract id (C...) in deployments/*.json, or in the files named, and extends to
// --ledgers from now, where fewer than --below are left:
//   - each contract's instance (configuration, order queue, supply) and its code;
//   - the persistent entries that calls do not renew by themselves: the feeds' quotes and node lists, and token
//     balances, LP shares, open orders and Blend positions held by any address in the same file.
// 2,000,000 ledgers are about 115 days at 5 s each; the network refuses more than 3,110,400.
// Entries already archived or missing are listed, not restored.
//
// Exit code: 0 all extended or long enough · 1 some could not be extended or read.
// .github/workflows/ttl.yml runs it weekly.
import { readdirSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { Address, Contract, Keypair, Operation, SorobanDataBuilder, TransactionBuilder, xdr } from "@stellar/stellar-sdk";
import { SYMBOLS } from "./feeds.mjs";
import { deployment, friendbot, serverFor } from "./stellar.mjs";

const XLM = 10_000_000n;
/** Friendbot's 10,000 XLM, less a margin for the account reserve and rounding. */
const PURSE = 9_900n * XLM;
const BATCH = 20;
const TOO_DEAR = "more than one Friendbot account holds";
/** A fee is a uint32 of stroops, 429 XLM at most, and the rent of a large contract's code to
 *  2,000,000 ledgers is more than that: code is extended by this many ledgers per transaction, and
 *  by half as many whenever that still costs too much. What a ledger of rent costs follows the size
 *  of testnet's whole state: on 22 Dec 2026 it rose about twenty times within an hour, and 13 kB of
 *  code then cost 390 XLM for 80,000 ledgers. */
const HOP = 800_000;
const MIN_HOP = 10_000;

/** Contract ids and all addresses named in a JSON text. */
export function idsIn(text) {
  const all = new Set(text.match(/\b[CG][A-Z2-7]{55}\b/g) ?? []);
  return { contracts: [...all].filter((a) => a[0] === "C"), addresses: [...all] };
}

/** Split `entries` into those with fewer than `below` ledgers left at `latest`, and the rest. */
export function due(entries, latest, below) {
  const out = { extend: [], enough: [] };
  for (const e of entries) (e.until - latest < below ? out.extend : out.enough).push(e);
  return out;
}

/** The step to try after `step` cost more than one transaction can pay: half, never under `min`.
 *  Null when there is none smaller. */
export function smaller(step, min = MIN_HOP) {
  return step > min ? Math.max(min, step >> 1) : null;
}

export function chunks(xs, n) {
  const out = [];
  for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n));
  return out;
}

const sym = (s) => xdr.ScVal.scvSymbol(s);
const persistent = (contract, ...parts) =>
  xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({ contract: new Address(contract).toScAddress(), key: xdr.ScVal.scvVec(parts), durability: xdr.ContractDataDurability.persistent }));

async function main() {
  const argv = process.argv.slice(2);
  const opt = (name, d) => {
    const i = argv.indexOf(`--${name}`);
    return i < 0 ? d : Number(argv.splice(i, 2)[1]);
  };
  const target = opt("ledgers", 2_000_000);
  const below = opt("below", Math.floor(target * 0.9));
  const dry = argv.includes("--dry");
  const dir = new URL("../deployments/", import.meta.url);
  const named = argv.filter((a) => !a.startsWith("--"));
  const files = named.length ? named : readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => new URL(f, dir));
  const d = deployment();
  if (!d.passphrase.startsWith("Test SDF Network")) throw new Error("testnet only");
  const server = serverFor(d.rpcUrl);

  const texts = files.map((f) => idsIn(readFileSync(f, "utf8")));
  const contracts = [...new Set(texts.flatMap((t) => t.contracts))];
  // Every key worth looking at, once, with a name for the report.
  const keys = new Map();
  const want = (key, name) => keys.set(key.toXdr("base64"), { key, name });
  for (const c of contracts) want(new Contract(c).getFootprint(), `${c} instance`);
  for (const t of texts)
    for (const c of t.contracts) {
      for (const s of SYMBOLS) for (const kind of ["Quote", "Nodes"]) want(persistent(c, sym(kind), sym(s)), `${c} ${kind} ${s}`);
      for (const a of t.addresses)
        for (const kind of ["Balance", "Lp", "Order", "ResConfig", "ResData", "Positions"])
          want(persistent(c, sym(kind), new Address(a).toScVal()), `${c} ${kind} ${a}`);
    }

  let latest = 0;
  async function load(list) {
    const found = [];
    for (const part of chunks(list, 200)) {
      const r = await server.getLedgerEntries(...part.map((k) => k.key));
      latest = r.latestLedger;
      for (const e of r.entries) {
        const k = keys.get(e.key.toXdr("base64"));
        found.push({ ...k, until: e.liveUntilLedgerSeq ?? 0, val: e.val });
      }
    }
    return found;
  }
  const found = await load([...keys.values()]);
  const seen = new Set(found.map((e) => e.name));
  const missing = contracts.filter((c) => !seen.has(`${c} instance`));
  const codes = new Map();
  for (const e of found) {
    const x = e.name.endsWith(" instance") ? e.val.contractData.val.instance.executable : null;
    if (x?.type !== "contractExecutableWasm") continue;
    const hash = String(x.wasmHash); // hex
    codes.set(hash, { key: xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: x.wasmHash })), name: `code ${hash.slice(0, 16)}` });
  }
  for (const c of codes.values()) keys.set(c.key.toXdr("base64"), c);
  const code = await load([...codes.values()]);

  // An archived entry has a live-until ledger behind us: extending does nothing for it.
  const all = [...found, ...code];
  const archived = all.filter((e) => e.until < latest);
  const { extend, enough } = due(all.filter((e) => e.until >= latest), latest, below);
  console.log(`${contracts.length} contracts, ${codes.size} code entries, ${all.length - contracts.length + missing.length - code.length} data entries at ledger ${latest}`);
  console.log(`${enough.length} have ${below.toLocaleString("en-US")} ledgers or more left; ${extend.length} to extend to ${target.toLocaleString("en-US")}`);
  const soonest = [...extend].sort((a, b) => a.until - b.until)[0];
  if (soonest) console.log(`soonest to run out: ${soonest.name}, in ${soonest.until - latest} ledgers (about ${(((soonest.until - latest) * 5) / 86_400).toFixed(1)} days)`);
  for (const c of missing) console.log(`missing or archived: ${c}`);
  for (const e of archived) console.log(`archived: ${e.name}`);
  if (dry || !extend.length) return missing.length || archived.length ? note(missing, archived) : 0;

  let purse = null;
  let spent = 0n;
  async function newPurse() {
    const kp = Keypair.random();
    for (let i = 1; ; i++)
      try {
        await friendbot(kp.publicKey());
        break;
      } catch (e) {
        if (i >= 5) throw e;
        await new Promise((r) => setTimeout(r, 5000 * i));
      }
    purse = { kp, left: PURSE };
    let account = null;
    for (let i = 0; i < 20 && !account; i++) {
      account = await server.getAccount(kp.publicKey()).catch(() => null);
      if (!account) await new Promise((r) => setTimeout(r, 2000));
    }
  }
  async function extendKeys(list, to = target) {
    if (!purse) await newPurse();
    // The sequence number is read every time: a transaction built and then not sent has used one up.
    const build = async () =>
      new TransactionBuilder(await server.getAccount(purse.kp.publicKey()), { fee: "100000", networkPassphrase: d.passphrase })
        .addOperation(Operation.extendFootprintTtl({ extendTo: to }))
        .setSorobanData(new SorobanDataBuilder().setReadOnly(list.map((e) => e.key)).build())
        .setTimeout(120)
        .build();
    let tx = await server.prepareTransaction(await build());
    if (BigInt(tx.fee) > purse.left) {
      if (purse.left === PURSE) throw new Error(`costs ${BigInt(tx.fee) / XLM} XLM, ${TOO_DEAR}`);
      await newPurse();
      tx = await server.prepareTransaction(await build());
    }
    tx.sign(purse.kp);
    const sent = await server.sendTransaction(tx);
    const r = sent.status === "PENDING" ? await server.pollTransaction(sent.hash, { attempts: 40 }) : sent;
    if (r.status !== "SUCCESS") {
      purse = null; // it may still land: do not reuse its sequence number
      throw new Error(`${r.status} ${r.errorResult?.result?.type ?? ""} ${sent.hash}`);
    }
    purse.left -= BigInt(tx.fee);
    spent += BigInt(tx.fee);
    return sent.hash;
  }
  const isCode = (e) => e.name.startsWith("code ");
  /** Code, in steps that one transaction can pay for. */
  async function extendCode(e) {
    let [hash, step] = [undefined, HOP];
    for (let left = e.until - latest; left < target; ) {
      const to = Math.min(target, left + step);
      try {
        hash = await extendKeys([e], to);
        left = to;
      } catch (err) {
        const less = new RegExp(`exceeds the maximum uint32|${TOO_DEAR}`).test(String(err?.message ?? err)) ? smaller(step) : null;
        if (less === null) throw err;
        step = less;
      }
    }
    return hash;
  }
  /** A batch that fails is halved, so one bad entry cannot hold back the others. */
  let failed = 0;
  async function run(list) {
    try {
      let hash;
      if (list.length === 1 && isCode(list[0])) hash = await extendCode(list[0]);
      else hash = await extendKeys(list);
      console.log(`extended ${list.length === 1 ? list[0].name : `${list.length} entries`}  ${hash}`);
    } catch (e) {
      if (list.length > 1) {
        const half = list.length >> 1;
        await run(list.slice(0, half));
        await run(list.slice(half));
      } else {
        failed++;
        console.log(`NOT extended: ${list[0].name}: ${String(e?.message ?? e).split("\n")[0].slice(0, 160)}`);
      }
    }
  }
  for (const part of chunks(extend.filter((e) => !isCode(e)), BATCH)) await run(part);
  // The rent of code is large: one at a time, in steps, the one that runs out soonest first.
  for (const e of extend.filter(isCode).sort((a, b) => a.until - b.until)) await run([e]);

  const after = await load(extend);
  const short = after.filter((e) => e.until - latest < below);
  console.log(`done: ${extend.length - failed} extended, ${failed} failed, at most ${(Number(spent / 100_000n) / 100).toFixed(2)} test XLM in fees and rent; ${short.length} of them still under the limit`);
  return failed || short.length || missing.length || archived.length ? note(missing, archived) || 1 : 0;
}

function note(missing, archived) {
  console.log(`${missing.length + archived.length} missing or archived (restore with: stellar contract restore)`);
  return 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) process.exit(await main());
