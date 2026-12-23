// Auto-buy on a basket's page: a standing order to buy that basket, a fixed amount every so often
// (contracts/auto). Started with one signature, which also sets the allowance the contract takes
// each buy's dollars by; after that nobody signs. A buy waits while the market is shut, the price
// is over the ceiling set here, or the vault's pool is too used.
import { useCallback, useEffect, useState } from "react";
import { LoaderCircle, Repeat, Square } from "lucide-react";
import file from "../../deployments/auto-testnet.json";
import type { Account } from "./account";
import { explainError, fmt, parse7, reader, server, txUrl, usd7 } from "./chain";
import type { Toast } from "./lib";
import { cleanAmount } from "./trade";

/** AutoBuy's contract, and the vaults it buys on: sMAG7's and the baskets'. */
export const AUTO: string = file.auto;
export const autoVault = (vault: string) => file.vaults.some((v) => v.vault === vault);
/** How long the allowance is asked to last, in ledgers: about four months, under what the network keeps an entry. */
const ALLOW_LEDGERS = 2_000_000;

export type Plan = { usd: bigint; every: bigint; next: bigint; max_nav: bigint; left: number; runs: number; spent: bigint; bought: bigint; missed: number };

const AMOUNTS = [10, 25, 50, 100];
const EVERY = [{ label: "Day", s: 86_400 }, { label: "Week", s: 7 * 86_400 }, { label: "Month", s: 30 * 86_400 }];
const TIMES = [4, 12, 52];
const period = (s: number) => EVERY.find((e) => e.s === s)?.label.toLowerCase() ?? (s % 86_400 === 0 ? `${s / 86_400} days` : `${Math.round(s / 3600)} h`);
/** "in 3 h", "in 2 d", or "Due" once the time has come. */
function until(t: number, now: number) {
  const s = t - now;
  if (s <= 0) return "Due";
  return s < 3600 ? `in ${Math.max(1, Math.round(s / 60))} min` : s < 2 * 86_400 ? `in ${Math.round(s / 3600)} h` : `in ${Math.round(s / 86_400)} d`;
}

/** The account's standing order on a vault, read every twenty seconds. Undefined until read, null for none. */
export function useAutoPlan(owner: string | undefined, vault: string) {
  const [got, setGot] = useState<{ key: string; plan: Plan | null } | null>(null);
  const key = `${owner}:${vault}`;
  const load = useCallback(async () => {
    if (!owner) return;
    try {
      const plan = ((await (await reader(AUTO)).plan({ owner, vault })).result ?? null) as Plan | null;
      setGot({ key: `${owner}:${vault}`, plan });
    } catch (e) {
      console.warn("standing order read failed, keeping the last one:", explainError(e));
    }
  }, [owner, vault]);
  useEffect(() => {
    void load();
    const t = setInterval(load, 20_000);
    return () => clearInterval(t);
  }, [load]);
  return { plan: got && got.key === key ? got.plan : undefined, reload: load };
}

export function AutoBuy({ me, vault, symbol, now, toast, onChange }: {
  me: Account; vault: string; symbol: string; now: number; toast: (t: Toast) => void;
  /** The account's dollars or tokens changed. */
  onChange: () => void;
}) {
  const { plan, reload } = useAutoPlan(me.address, vault);
  const [usd, setUsd] = useState(25);
  const [every, setEvery] = useState(EVERY[1].s);
  const [times, setTimes] = useState(12);
  const [max, setMax] = useState("");
  const [busy, setBusy] = useState(false);
  const active = !!plan && plan.left > 0;

  // What anyone may do for the standing orders, done from here when it is this account's turn:
  // hand out a buy that has filled, and make the buy that is due. The fee account pays; nobody signs.
  const due = active && Number(plan.next) <= now;
  useEffect(() => {
    if (!active) return;
    let live = true;
    const pass = async () => {
      try {
        const auto = await reader(AUTO);
        if ((await auto.batch({ vault })).result) {
          const order = (await (await reader(vault)).order({ user: AUTO })).result;
          if (order) await me.settle(vault).catch(() => "");
          else await me.poke(async (w) => (await w.at(AUTO)).settle({ vault }));
        } else if (due && Number((await auto.ready({ vault })).result) > 0) {
          await me.poke(async (w) => (await w.at(AUTO)).run({ vault }));
        } else return;
        if (live) { await reload(); onChange(); }
      } catch (e) {
        console.warn("standing orders' pass failed:", explainError(e));
      }
    };
    void pass();
    const t = setInterval(pass, 15_000);
    return () => { live = false; clearInterval(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, due, vault, me.address]);

  const act = async (text: string, build: (c: any, until: number) => Promise<unknown>) => { // eslint-disable-line @typescript-eslint/no-explicit-any
    setBusy(true);
    try {
      const last = (await server.getLatestLedger()).sequence + ALLOW_LEDGERS;
      const hash = await me.send(async (w) => build(await w.at(AUTO), last));
      toast({ kind: "ok", text, href: txUrl(hash) });
      await reload();
      onChange();
    } catch (e) {
      toast({ kind: "err", text: explainError(e) });
    } finally {
      setBusy(false);
    }
  };
  const ceiling = max ? parse7(max) * 10n : 0n; // dollars with 8 decimals
  const start = () => act("Auto-buy on", (c, last) => c.start({ owner: me.address, vault, usd: BigInt(usd) * 10_000_000n, every: BigInt(every), runs: times, max_nav: ceiling, until: last }));
  const stop = () => act("Auto-buy off", (c, last) => c.stop({ owner: me.address, vault, until: last }));

  if (plan === undefined) return null;
  return (
    <section className="card ab" aria-label={`Auto-buy ${symbol}`}>
      <div className="ab-head"><span className="ab-ico"><Repeat size={17} /></span><h2>Auto-buy</h2>{active && <b className="ab-on">{usd7(plan.usd, 0)} a {period(Number(plan.every))}</b>}</div>
      {active ? (
        <>
          <dl className="ab-kv">
            <div><dt>Next</dt><dd>{until(Number(plan.next), now)}</dd></div>
            <div><dt>Left</dt><dd>{plan.left}</dd></div>
            <div><dt>Bought</dt><dd>{fmt(plan.bought, 7, 4)}</dd></div>
            <div><dt>Spent</dt><dd>{usd7(plan.spent)}</dd></div>
            {plan.max_nav > 0n && <div><dt>Only under</dt><dd>${fmt(plan.max_nav, 8)}</dd></div>}
            {plan.missed > 0 && <div><dt>Passed over</dt><dd>{plan.missed}</dd></div>}
          </dl>
          <button className="ab-stop" disabled={busy} onClick={() => void stop()}>{busy ? <LoaderCircle className="spin-ico" size={18} /> : <Square size={15} />} Stop</button>
        </>
      ) : (
        <>
          <div className="presets ab-row" role="group" aria-label="Dollars each time">
            {AMOUNTS.map((v) => <button key={v} aria-pressed={usd === v} className={usd === v ? "on" : ""} disabled={busy} onClick={() => setUsd(v)}>${v}</button>)}
          </div>
          <div className="presets ab-row" role="group" aria-label="How often">
            {EVERY.map((e) => <button key={e.s} aria-pressed={every === e.s} className={every === e.s ? "on" : ""} disabled={busy} onClick={() => setEvery(e.s)}>{e.label}</button>)}
          </div>
          <div className="presets ab-row" role="group" aria-label="How many times">
            {TIMES.map((n) => <button key={n} aria-pressed={times === n} className={times === n ? "on" : ""} disabled={busy} onClick={() => setTimes(n)}>× {n}</button>)}
          </div>
          <label className="ab-max">
            <span>Only under</span>
            <span className="ab-field">$<input inputMode="decimal" placeholder="any price" value={max} disabled={busy} onChange={(e) => setMax(cleanAmount(e.target.value, max))} aria-label="Highest price to buy at" /></span>
          </label>
          <button className="cta ab-go" disabled={busy} onClick={() => void start()}>
            {busy ? <><LoaderCircle className="spin-ico" size={20} /> Signing…</> : `Start · $${usd} a ${period(every)}`}
          </button>
        </>
      )}
    </section>
  );
}

/** Every standing order the account has on, for the Portfolio: which basket, how much how often,
 * when the next buy is and how many are left. Nothing when none is on. */
export function AutoPlans({ owner, now }: { owner: string; now: number }) {
  const [got, setGot] = useState<{ owner: string; rows: { symbol: string; vault: string; plan: Plan }[] } | null>(null);
  useEffect(() => {
    let live = true;
    const load = async () => {
      try {
        const auto = await reader(AUTO);
        const all = await Promise.all(file.vaults.map(async (v) => ({ ...v, plan: ((await auto.plan({ owner, vault: v.vault })).result ?? null) as Plan | null })));
        if (live) setGot({ owner, rows: all.filter((x): x is { symbol: string; vault: string; plan: Plan } => !!x.plan && x.plan.left > 0) });
      } catch (e) {
        console.warn("standing orders read failed, keeping the last ones:", explainError(e));
      }
    };
    void load();
    const t = setInterval(load, 30_000);
    return () => { live = false; clearInterval(t); };
  }, [owner]);
  const rows = got && got.owner === owner ? got.rows : [];
  if (!rows.length) return null;
  return (
    <section className="card ab ab-list" aria-label="Auto-buys">
      <div className="ab-head"><span className="ab-ico"><Repeat size={17} /></span><h2>Auto-buy</h2></div>
      <ul>
        {rows.map(({ symbol, plan }) => (
          <li key={symbol}>
            <a href={symbol === "sMAG7" ? "#market" : `#market/${symbol.slice(1)}`}>
              <b>{symbol}</b>
              <span className="ab-on">{usd7(plan.usd, 0)} a {period(Number(plan.every))}</span>
              <b className="ab-next">{until(Number(plan.next), now)} · {plan.left} left</b>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}
