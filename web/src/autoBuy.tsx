// Auto-buy on a basket's page: a standing order to buy that basket, a fixed amount every so often
// (contracts/auto). Started with one signature, which also sets the allowance the contract takes
// each buy's dollars by; after that nobody signs. A buy waits while the market is shut, the price
// is over the ceiling set here, or the vault's pool is too used.
import { useCallback, useEffect, useState } from "react";
import { ChevronDown, LoaderCircle, Repeat, Square } from "lucide-react";
import file from "../../deployments/auto-testnet.json";
import type { Account } from "./account";
import { explainError, fmt, parse7, reader, server, txUrl, usd7 } from "./chain";
import type { Toast } from "./lib";
import { Calendar } from "./calendar";
import { cleanAmount } from "./trade";

/** The baskets with an AutoBuy of their own (sMAG7's vault and each basket's), and its contract. */
const AUTOS: { symbol: string; vault: string; auto: string }[] = file.vaults;
const autoOf = (vault: string) => AUTOS.find((v) => v.vault === vault)?.auto ?? "";
export const autoVault = (vault: string) => !!autoOf(vault);
/** How long the allowance is asked to last, in ledgers: about 173 days, under the 180 the network
 *  keeps an entry and over the 24 weeks a standing order can run. */
const ALLOW_LEDGERS = 3_000_000;

export type Plan = { usd: bigint; every: bigint; next: bigint; max_nav: bigint; left: number; runs: number; spent: bigint; bought: bigint; missed: number; slot: number };

const AMOUNTS = [10, 25, 50, 100];
// How many times, by how often: no order runs longer than 24 weeks, the life of the allowance that pays for it.
const EVERY = [{ label: "Day", s: 86_400, times: [7, 30, 90] }, { label: "Week", s: 7 * 86_400, times: [4, 12, 24] }, { label: "Month", s: 30 * 86_400, times: [3, 6] }];
const timesFor = (s: number) => EVERY.find((e) => e.s === s)?.times ?? EVERY[1].times;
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
      const plan = ((await (await reader(autoOf(vault))).plan({ owner })).result ?? null) as Plan | null;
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
  const AUTO = autoOf(vault);
  const { plan, reload } = useAutoPlan(me.address, vault);
  const [usd, setUsd] = useState(25);
  const [every, setEvery] = useState(EVERY[1].s);
  const [times, setTimes] = useState(12);
  const [max, setMax] = useState("");
  const [busy, setBusy] = useState(false);
  // Folded to its name (and what it buys, once on) until it is asked for: the page's one action is the ticket's.
  const [open, setOpen] = useState(false);
  const active = !!plan && plan.left > 0;

  // Dollars kept for this account because they could not be delivered are sent to it, once.
  useEffect(() => {
    void (async () => {
      try {
        if (((await (await reader(AUTO)).owed({ owner: me.address })).result as bigint) > 0n) await me.poke(async (w) => (await w.at(AUTO)).claim({ owner: me.address }));
      } catch (e) {
        console.warn("kept dollars could not be claimed:", explainError(e));
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [AUTO, me.address]);

  // What anyone may do for the standing orders, done from here when it is this account's turn:
  // hand out a buy that has filled, and make the buy that is due. The fee account pays; nobody signs.
  const due = active && Number(plan.next) <= now;
  useEffect(() => {
    if (!active) return;
    let live = true;
    const pass = async () => {
      try {
        const auto = await reader(AUTO);
        if ((await auto.batch()).result) {
          const order = (await (await reader(vault)).order({ user: AUTO })).result;
          if (order) await me.settle(vault).catch(() => "");
          else await me.poke(async (w) => (await w.at(AUTO)).settle());
          // Asked first without sending: the buy is made only if it would be (the market open, the price under the ceiling, the dollars there).
        } else if (due && Number((await auto.run({ owners: [me.address] })).result) > 0) {
          await me.poke(async (w) => (await w.at(AUTO)).run({ owners: [me.address] }));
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
  const start = () => act("Auto-buy on", (c, last) => c.start({ owner: me.address, usd: BigInt(usd) * 10_000_000n, every: BigInt(every), runs: times, max_nav: ceiling, until: last }));
  const stop = () => act("Auto-buy off", (c) => c.stop({ owner: me.address }));
  const pickEvery = (s: number) => { setEvery(s); if (!timesFor(s).includes(times)) setTimes(timesFor(s)[1] ?? timesFor(s)[0]); };

  // The line is there from the first paint; it opens once the standing order is read.
  const shown = open && plan !== undefined;
  return (
    <section className={"card ab fold-card" + (shown ? " open" : "")} aria-label={`Auto-buy ${symbol}`}>
      <h2 className="fold-h">
        <button type="button" className="fold" aria-expanded={shown} disabled={plan === undefined} onClick={() => setOpen(!open)}>
          <span className="ab-ico"><Repeat size={17} /></span>
          <span className="fold-name">Auto-buy</span>
          {active && <b className="ab-on">{usd7(plan.usd, 0)} a {period(Number(plan.every))}</b>}
          <ChevronDown size={18} className="fold-chev" aria-hidden />
        </button>
      </h2>
      {!shown ? null : active ? (
        <>
          <Calendar now={now} next={Number(plan.next)} every={Number(plan.every)} left={plan.left} done={plan.runs} />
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
            {EVERY.map((e) => <button key={e.s} aria-pressed={every === e.s} className={every === e.s ? "on" : ""} disabled={busy} onClick={() => pickEvery(e.s)}>{e.label}</button>)}
          </div>
          <div className="presets ab-row" role="group" aria-label="How many times">
            {timesFor(every).map((n) => <button key={n} aria-pressed={times === n} className={times === n ? "on" : ""} disabled={busy} onClick={() => setTimes(n)}>× {n}</button>)}
          </div>
          <label className="ab-max">
            <span>Only under</span>
            <span className="ab-field">$<input inputMode="decimal" placeholder="any price" value={max} disabled={busy} onChange={(e) => setMax(cleanAmount(e.target.value, max))} aria-label="Highest price to buy at" /></span>
          </label>
          <Calendar now={now} next={now} every={every} left={times} />
          <button className="ab-go" disabled={busy} onClick={() => void start()}>
            {busy ? <><LoaderCircle className="spin-ico" size={20} /> Signing…</> : `Start · $${usd} a ${period(every)}`}
          </button>
        </>
      )}
    </section>
  );
}

/** Auto-buy's line before the account or the market is there: the same line, closed, nothing to press. */
export function AutoBuyWait() {
  return (
    <section className="card ab fold-card" aria-label="Auto-buy" aria-busy="true">
      <h2 className="fold-h">
        <button type="button" className="fold" aria-expanded={false} disabled>
          <span className="ab-ico"><Repeat size={17} /></span>
          <span className="fold-name">Auto-buy</span>
          <ChevronDown size={18} className="fold-chev" aria-hidden />
        </button>
      </h2>
    </section>
  );
}

export type PlanRow = { symbol: string; vault: string; auto: string; plan: Plan };

/** Every standing order the account has on, read every thirty seconds. Undefined until the first read. */
export function useAutoPlans(owner: string): PlanRow[] | undefined {
  const [got, setGot] = useState<{ owner: string; rows: PlanRow[] } | null>(null);
  useEffect(() => {
    let live = true;
    const load = async () => {
      try {
        const all = await Promise.all(AUTOS.map(async (v) => ({ ...v, plan: ((await (await reader(v.auto)).plan({ owner })).result ?? null) as Plan | null })));
        if (live) setGot({ owner, rows: all.filter((x): x is PlanRow => !!x.plan && x.plan.left > 0) });
      } catch (e) {
        console.warn("standing orders read failed, keeping the last ones:", explainError(e));
        if (live) setGot((was) => was ?? { owner, rows: [] });
      }
    };
    void load();
    const t = setInterval(load, 30_000);
    return () => { live = false; clearInterval(t); };
  }, [owner]);
  return got && got.owner === owner ? got.rows : undefined;
}

/** The standing orders that are on, for the Portfolio: which basket, how much how often, when the
 * next buy is and how many are left. Nothing when none is on. */
export function AutoPlans({ rows, now }: { rows: PlanRow[]; now: number }) {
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
            <Calendar now={now} next={Number(plan.next)} every={Number(plan.every)} left={plan.left} done={plan.runs} />
          </li>
        ))}
      </ul>
    </section>
  );
}
