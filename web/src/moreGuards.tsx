// The same PriceGuard code, deployed twice more with other rules: one that takes two signed prices
// or none, and one over the oracles that post on Stellar themselves. Then what our relayers did,
// counted from Horizon by tools/uptime.mjs. Read by anybody: no account.
import { ReactNode, useEffect, useState } from "react";
import { Activity, ArrowUpRight, Check, ExternalLink, Hourglass, Layers, Minus } from "lucide-react";
import blend from "../../deployments/blend-testnet.json";
import { C, DEPLOY, contractUrl, fmt, reader, type Pick, type Verdict } from "./chain";
import { regularHours } from "./lib";
import { Head } from "./ui";
import ERRORS from "./guardErrors";
import { asUptime, pctText, sinceText, spanText, waitText, type Uptime } from "./record";

const OPEN = DEPLOY.open;
const STOCKS = DEPLOY.config.components;
/** The second guard's sources, in the guard's order: 0 price, 1 witness, 2 check, 3 none. */
const OPEN_SOURCE = ["Chainlink", "Reflector", "RedStone", "–"] as const;
/** The Blend pool that lends against XLM at the second guard's price, once `tools/blend.mjs` has made it. */
const XLM_POOL = (blend as { open?: { pool?: string } }).open?.pool ?? null;
/** The Blend pool that lends against the test AAPL token at the strict guard's price. */
const STRICT_POOL = (blend as { strict?: { pool?: string } }).strict?.pool ?? null;

const readStrict = async (): Promise<Verdict> => (await (await reader(C.strictGuard)).verdict({ assets: STOCKS })).result;
const readOpen = async (): Promise<[Verdict, Pick[]]> => (await (await reader(OPEN.guard)).verdict_and_sources({ assets: OPEN.assets })).result;

/** A contract read, repeated every minute. `down` once a read has failed. */
function useRead<T>(read: () => Promise<T>) {
  const [r, setR] = useState<T | null>(null);
  const [down, setDown] = useState(false);
  useEffect(() => {
    let on = true;
    const go = () => read().then((x) => { if (on) { setR(x); setDown(false); } }, () => { if (on) setDown(true); });
    void go();
    const t = setInterval(go, 60_000);
    return () => { on = false; clearInterval(t); };
  }, [read]);
  return { r, down };
}

type Tone = "ok" | "off" | "warn";
const ICON: Record<Tone, ReactNode> = {
  ok: <Check size={13} strokeWidth={3} />,
  warn: <Hourglass size={12} strokeWidth={2.6} />,
  off: <Minus size={13} strokeWidth={3} />,
};
/** A guard's answer in one word, and its code when it gives no price. */
function State({ v, down, shut = false }: { v: Verdict | null; down: boolean; shut?: boolean }) {
  if (!v) return <p className={"gm-state off" + (down ? " down" : "")} role="status">{down ? "Could not be read" : <span className="sk sk-val" />}</p>;
  const tone: Tone = v.reason === 0 ? "ok" : v.reason === 4 || shut ? "off" : "warn";
  return (
    <p className={`gm-state ${tone}`} role="status">
      <span className="gd-dot" aria-hidden>{ICON[tone]}</span>
      <b>{v.reason === 0 ? "Prices pass" : v.reason === 4 ? "Closed" : shut ? "Closed until 09:30" : "Waiting"}</b>
      {v.reason !== 0 && <code>Error {v.reason} · {ERRORS[v.reason] ?? "Unknown"}</code>}
    </p>
  );
}

/** Why the strict guard has no price, in a few words. Outside regular hours it never has one. */
function strictWhy(reason: number, now: number) {
  if (reason === 4) return "US market closed.";
  if (!regularHours(now)) return "Prices 09:30 to 16:00 New York only.";
  if (reason === 9) return "The two signed prices are too far apart.";
  if (reason === 19) return "USDC is off $1.";
  return "Waiting for two signed prices.";
}

function Link({ id, children }: { id: string; children: ReactNode }) {
  return <a className="src" href={contractUrl(id)} target="_blank" rel="noreferrer">{children} <ExternalLink size={14} aria-hidden /></a>;
}

function Strict() {
  const { r, down } = useRead(readStrict);
  const now = Math.floor(Date.now() / 1000);
  return (
    <div className="gm-part" aria-busy={!r && !down}>
      <div className="gm-top"><h3>Regular hours only</h3><Link id={C.strictGuard}>Contract</Link></div>
      <State v={r} down={down} shut={!regularHours(now)} />
      {(r || !down) && (
        <p className="gm-fig">
          {!r ? <span className="sk sk-val" /> : r.reason === 0 ? `${STOCKS.length} stocks · largest gap ${(r.max_gap_bps / 100).toFixed(2)}%` : strictWhy(r.reason, now)}
        </p>
      )}
      <p className="gm-note">Two signed prices must agree. No unsigned source can let a price through.</p>
      {STRICT_POOL && (
        <a className="text-link" href={contractUrl(STRICT_POOL)} target="_blank" rel="noreferrer">
          A Blend pool lends against test AAPL at this price <ArrowUpRight size={15} aria-hidden />
        </a>
      )}
    </div>
  );
}

/** A dollar price with the digits its size needs: $0.2431, $98,120.55. */
const price = (p: bigint) => `$${fmt(p, 8, p < 1_000_000_000n ? 4 : 2)}`;

function Open() {
  const { r, down } = useRead(readOpen);
  const [v, picks] = r ?? [null, null];
  const cell = (x: string) => (r ? x : down ? "–" : <span className="sk sk-val" />);
  return (
    <div className="gm-part" aria-busy={!r && !down}>
      <div className="gm-top"><h3>Stellar's own oracles</h3><Link id={OPEN.guard}>Contract</Link></div>
      <State v={v} down={down} />
      <table className="gm-table">
        <thead><tr><th>Asset</th><th>Price</th><th>From</th><th>Agreed</th></tr></thead>
        <tbody>
          {OPEN.assets.map((a, i) => {
            const p = picks?.[i];
            const has = !!v && !!p && p.price < 3 && v.prices[i] > 0n;
            return (
              <tr key={a}>
                <th scope="row">{a}</th>
                <td>{cell(has ? price(v.prices[i]) : "–")}</td>
                <td>{cell(has ? OPEN_SOURCE[p.price] : "–")}</td>
                <td>{cell(has && p.check < 3 ? OPEN_SOURCE[p.check] : "–")}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="gm-note">Chainlink, RedStone and Reflector post on Stellar themselves. No relayer of ours.</p>
      {XLM_POOL && (
        <a className="text-link" href={contractUrl(XLM_POOL)} target="_blank" rel="noreferrer">
          A Blend pool lends against XLM at this price <ArrowUpRight size={15} aria-hidden />
        </a>
      )}
    </div>
  );
}

export function MoreGuards() {
  return (
    <section className="card gd-more" id="g-more">
      <Head icon={<Layers size={18} />} title="Two more guards, same code" />
      <div className="gm-parts">
        <Strict />
        <Open />
      </div>
    </section>
  );
}

/* ---------- the relayers' record ---------- */
const ROWS = [["primary", "Coinbase feed"], ["check", "Arbitrum feed"], ["witness", "Binance"]] as const;

/** web/public/uptime.json, or nothing: the card is left out when the file is missing or not this shape. */
export function RelayerRecord() {
  const [u, setU] = useState<Uptime | null>(null);
  useEffect(() => {
    let on = true;
    fetch("./uptime.json", { cache: "no-cache" })
      .then((r) => (r.ok ? r.json() : null))
      .then((x) => { if (on) setU(asUptime(x)); }, () => {});
    return () => { on = false; };
  }, []);
  if (!u) return null;
  return (
    <section className="card gd-record" id="g-record">
      <Head icon={<Activity size={18} />} title="Relayers on record" />
      <div className="gr-body">
        <p className="gr-head">
          <b>{pctText(u.enough_for_a_price.pct)}</b>
          <span>of open minutes had prices fresh enough for the guard<small>Since {sinceText(u.from)} · {spanText(u.from, u.generated)} · counted {sinceText(u.generated)}</small></span>
        </p>
        <table className="gr-table">
          <thead><tr><th>Source</th><th>Confirmations</th><th>Fresh</th><th>Longest wait</th></tr></thead>
          <tbody>
            {ROWS.map(([k, name]) => {
              const s = u.sources[k];
              return (
                <tr key={k}>
                  <th scope="row">{name}</th>
                  <td>{s.confirmations.toLocaleString("en-US")}</td>
                  <td>{pctText(s.fresh_pct)}</td>
                  <td>{waitText(s.longest_wait_s, s.open_minutes)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="gr-foot">Counted from Stellar's own history (Horizon) · <code>npm run uptime</code></p>
    </section>
  );
}
