// Asking the contracts about a past moment. Both calls are read-only simulations: no account, no
// signature, no fee. Loaded after the page paints, because it brings the Stellar SDK.
import data from "../../replays/moments.json";
import { toContract } from "../../sdk/src/reports.mjs";
import { C, DEPLOY, reader } from "./chain";
import { bits, type Incident, type Moment, type Shown, type SignedReport } from "./replayModel";

const reports = data.reports as unknown as Record<string, SignedReport>;
type Answer = { price: bigint; time: bigint; signed_by: number };
type Played = { verdict: { reason: number; prices: bigint[]; checks: bigint[]; gaps: number[] }; primary: Answer[]; check: Answer[] };

const asked = new Map<string, Promise<Shown>>();
/** The guard's verdict on one moment of an incident. Asked once per page. */
export function ask(e: Incident, m: Moment): Promise<Shown> {
  const key = `${e.id}/${m.name}`;
  const known = asked.get(key);
  if (known) return known;
  const p = (async () => {
    const contract = await reader(DEPLOY.replay.replay);
    const tx = await contract.play({
      at: BigInt(m.at),
      primary: [toContract(e.symbol, reports[m.primary])],
      check: [toContract(e.symbol, reports[m.check])],
      witness: [{ asset: e.symbol, price: BigInt(m.witness.price), time: BigInt(m.witness.time) }],
      assets: [e.symbol],
    });
    const { verdict, primary, check } = tx.result as Played;
    const arbitrum = verdict.checks[0] === check[0]?.price && verdict.checks[0] !== BigInt(m.witness.price);
    return { by: arbitrum ? `Arbitrum's signed $${(Number(check[0].price) / 1e8).toFixed(2)}` : "Binance", reason: verdict.reason, price: Number(verdict.prices[0] ?? 0n) / 1e8, gapBps: verdict.gaps[0] ?? 0, signatures: bits(primary[0].signed_by) };
  })();
  asked.set(key, p);
  p.catch(() => asked.delete(key));
  return p;
}

/** Whether the live feed's contract accepts a report: how many nodes signed it, or its error code. */
export async function verify(symbol: string, r: SignedReport): Promise<{ ok: true; signatures: number; price: number } | { ok: false; code: number }> {
  const feed = await reader(C.primaryFeed);
  const tx = await feed.verify({ report: toContract(symbol, r) });
  // A refusal is an answer: the client keeps it in the simulation, and `result` would not throw.
  const failed: string | undefined = tx.simulation?.error;
  const code = /Error\(Contract, #(\d+)\)/.exec(failed ?? "")?.[1];
  if (code) return { ok: false, code: Number(code) };
  if (failed) throw new Error(failed);
  const a = tx.result as Answer;
  return { ok: true, signatures: bits(a.signed_by), price: Number(a.price) / 1e8 };
}
