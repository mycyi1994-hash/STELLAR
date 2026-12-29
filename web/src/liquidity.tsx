// Earn → Liquidity: one token's pool with USDC (contracts/pool). Liquidity sits in price bins, and the page
// is the grid one stacks it on: a column of blocks a bin, over what the pool holds there already.
// Three shapes and three ranges to start from. Everything shown is read from the pool contract.
import { ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import { ArrowDownLeft, ArrowUpRight, FingerprintPattern, LoaderCircle, Minus, Pencil, Plus } from "lucide-react";
import deployed from "../../deployments/pool-testnet.json";
import type { Account } from "./account";
import { Holdings, explainError, fmt, parse7, readHoldings, reader, txUrl, usd7 } from "./chain";
import { LEVELS, Shape, blocksFrom, fitBlocks, layoutBlocks } from "./bins";
import { BlockGrid } from "./BlockGrid";
import { inkAt } from "./viz";
import { EarnHead } from "./EarnNav";
import { Facts } from "./Facts";
import type { ActivityLog, Market } from "./chain";
import { PoolPrice } from "./poolPrice";
import { useSwaps } from "./poolReads";
import { type BinPool, MAIN_KEY } from "./pools";
import { useProductMarket } from "./productTrade";
import { type History, Toast, age, useNarrow } from "./lib";

const STEP = deployed.config.bin_step_bps / 10_000;
/** What the pool keeps of a swap: while the guard has a price, and while it has none. */
export const POOL_FEE = `${(deployed.config.fee_bps / 100).toFixed(2)}%`;
export const CLOSED_FEE = `${(deployed.config.closed_fee_bps / 100).toFixed(2)}%`;
/** Bins read each side of the active one. */
const VIEW = 30;
/** The most bins one deposit or withdrawal names (the contract's limit is 64). */
const PER_CALL = 60;
const SCALE = 10n ** 18n;

type Bin = { id: number; price: bigint; x: bigint; y: bigint; shares: bigint };
type Held = { id: number; shares: bigint; x: bigint; y: bigint };
type Info = { active: number; price: bigint; feed_price: bigint; x: bigint; y: bigint };
type Read = { info: Info; bins: Bin[]; mine: Held[] };

const dollars = (price: bigint) => Number(price) / 1e18;
/** A bin's worth in dollars (7 decimals), at its own price. */
const worth = (b: { x: bigint; y: bigint }, price: bigint) => (b.x * price) / SCALE + b.y;

async function readPool(id: string, user?: string): Promise<Read> {
  const pool = await reader(id);
  const info: Info = (await pool.info()).result;
  const [bins, mine] = await Promise.all([
    pool.bins({ from: Math.max(-1000, info.active - VIEW), to: Math.min(1000, info.active + VIEW) }).then((r: { result: Bin[] }) => r.result),
    user ? pool.position({ user }).then((r: { result: Held[] }) => r.result) : Promise.resolve([] as Held[]),
  ]);
  return { info, bins, mine };
}

/** `n` columns each side of the active bin, lowest price first, from what each bin is worth. */
const columns = (active: number, n: number, of: Map<number, number>) =>
  Array.from({ length: n * 2 }, (_, i) => of.get(i < n ? active - (n - i) : active + 1 + (i - n)) ?? 0);

/** The account's holdings of the pool's token: sMAG7's are the app's own, another's are read here. */
function useTokenHoldings(at: BinPool, address: string | undefined, main: Holdings | null) {
  const [got, setGot] = useState<{ key: string; h: Holdings } | null>(null);
  const key = `${address}:${at.token}`;
  const load = useCallback(async () => {
    if (!address || !at.product) return;
    try {
      setGot({ key: `${address}:${at.token}`, h: await readHoldings(address, at.token) });
    } catch (e) {
      console.warn("balance read failed, keeping the last one:", explainError(e));
    }
  }, [address, at]);
  useEffect(() => {
    void load();
    const t = setInterval(load, 15_000);
    return () => clearInterval(t);
  }, [load]);
  return { h: at.product ? (got && got.key === key ? got.h : null) : main, reload: load };
}

export function LiquidityTab({ at, m: index, hist, now, log, me, h: main, refresh, toast, start }: { at: BinPool; /** sMAG7's market. */ m: Market | null; hist: History | null; now: number; /** What the account did, for what its liquidity has made. */ log: ActivityLog | null; me: Account | null; h: Holdings | null; refresh: () => Promise<unknown>; toast: (t: Toast) => void; start: ReactNode }) {
  const [r, setR] = useState<Read | null>(null);
  const [down, setDown] = useState(false);
  const user = me?.address;
  const load = useCallback(() => readPool(at.pool, user).then((x) => { setR(x); setDown(false); }, () => setDown(true)), [at.pool, user]);
  const { pm } = useProductMarket(at.product);
  const m = at.product ? pm : index;
  const { h, reload: reloadHeld } = useTokenHoldings(at, user, main);
  useEffect(() => {
    void load();
    const t = setInterval(load, 15_000);
    return () => clearInterval(t);
  }, [load]);

  // The pool's trades over the last day; null until read.
  const day = useSwaps();
  const swaps = useMemo(() => day?.filter((x) => x.pool === at.pool) ?? null, [day, at.pool]);

  const [out, setOut] = useState(false);
  // The deposit's shape as columns of blocks, `reach` bins a side; `shape` names the preset it still
  // is, and is none once a block was moved by hand. A phone starts on the nearest bins, so that a
  // column is as wide as a finger needs.
  const narrow = useNarrow("(max-width: 600px)");
  const [reach, setReach] = useState(() => (narrow ? 10 : 20));
  const [levels, setLevels] = useState<number[]>(() => blocksFrom("spot", narrow ? 10 : 20));
  const [shape, setShape] = useState<Shape | null>("spot");
  const [stamp, setStamp] = useState(0);
  // Custom was just chosen and nothing is drawn yet: the grid says what to do.
  const [fresh, setFresh] = useState(false);
  const [tok, setTok] = useState("");
  const [usd, setUsd] = useState("");
  const [pct, setPct] = useState(100);
  const [busy, setBusy] = useState(false);

  const x = parse7(tok), y = parse7(usd);
  const active = r?.info.active;
  const offers = useMemo(() => (active !== undefined && !out ? layoutBlocks(active, levels, x, y) : []), [active, out, levels, x, y]);
  const pick = (next: Shape) => { setStamp(stamp + 1); setShape(next); setLevels(blocksFrom(next, reach)); };
  const widen = (n: number) => { setStamp(stamp + 1); setReach(n); setLevels(shape ? blocksFrom(shape, n) : fitBlocks(levels, n)); };
  // A side with an amount and no block to take it.
  const half = levels.length / 2;
  const undrawn = !out && ((x > 0n && levels.slice(half).every((v) => v === 0)) || (y > 0n && levels.slice(0, half).every((v) => v === 0)));
  const held = r?.mine ?? [];
  const mineX = held.reduce((a, b) => a + b.x, 0n), mineY = held.reduce((a, b) => a + b.y, 0n);
  const mineWorth = r ? (mineX * r.info.price) / SCALE + mineY : 0n;
  const inRange = r && held.length > 0 && r.info.active >= Math.min(...held.map((b) => b.id)) - 1 && r.info.active <= Math.max(...held.map((b) => b.id)) + 1;

  // Adding: what the pool holds in each column, against the fullest. Taking out: one's own, as blocks.
  const pool = useMemo(() => {
    if (!r) return [];
    const cols = columns(r.info.active, reach, new Map(r.bins.map((b) => [b.id, Number(worth(b, b.price))])));
    const top = Math.max(1, ...cols);
    return cols.map((v) => v / top);
  }, [r, reach]);
  const own = useMemo(() => {
    if (!r) return [];
    const at = new Map(r.bins.map((b) => [b.id, b.price]));
    const cols = columns(r.info.active, reach, new Map(r.mine.map((b) => [b.id, Number(worth(b, at.get(b.id) ?? r.info.price))])));
    const top = Math.max(1, ...cols);
    return cols.map((v) => (v > 0 ? Math.max(1, Math.round((v / top) * LEVELS)) : 0));
  }, [r, reach]);

  const error = out ? (held.length === 0 ? "Nothing to remove" : null)
    : x === 0n && y === 0n ? null : h && x > h.shares ? `Not enough ${at.symbol}` : h && y > h.usd ? "Not enough cash" : undrawn ? "Draw blocks first" : null;
  const idle = out ? held.length === 0 : x === 0n && y === 0n;

  useEffect(() => { if (r && held.length === 0) setOut(false); }, [r, held.length]);

  const run = async () => {
    if (!me || !r) return;
    setBusy(true);
    try {
      let hash = "";
      if (out) {
        const takes = held.map((b) => ({ id: b.id, shares: (b.shares * BigInt(pct)) / 100n })).filter((t) => t.shares > 0n);
        for (let i = 0; i < takes.length; i += PER_CALL) {
          const part = takes.slice(i, i + PER_CALL);
          hash = await me.send(async (w) => (await w.at(at.pool)).remove({ user: me.address, takes: part }));
        }
      } else {
        for (let i = 0; i < offers.length; i += PER_CALL) {
          const part = offers.slice(i, i + PER_CALL);
          hash = await me.send(async (w) => (await w.at(at.pool)).add({ user: me.address, offers: part }));
        }
      }
      toast({ kind: "ok", text: out ? "Removed" : "Added", href: txUrl(hash) });
      setTok("");
      setUsd("");
      await Promise.all([load(), reloadHeld(), refresh()]);
    } catch (e) {
      toast({ kind: "err", text: explainError(e) });
    } finally {
      setBusy(false);
    }
  };

  const spin = me?.kind === "passkey" ? <FingerprintPattern className="pulse-ico" size={22} /> : <LoaderCircle className="spin-ico" size={22} />;
  const field = (label: string, side: "usd" | "tok", value: string, set: (s: string) => void, max: bigint | undefined) => (
    <label className={`lq-field ${side}`}>
      <span><i aria-hidden />{label}</span>
      <input inputMode="decimal" placeholder="0" value={value} disabled={busy} aria-label={`${label} to add`}
        onChange={(e) => { const s = e.target.value.replace(/[,\s$]/g, ""); if (/^\d{0,9}(\.\d{0,7})?$/.test(s)) set(s); }} />
      {max !== undefined && <button type="button" disabled={busy || max === 0n} onClick={() => set(fmt(max, 7, 7).replace(/,/g, "").replace(/\.?0+$/, ""))}>Max</button>}
    </label>
  );

  const tall = narrow ? 340 : 480;
  const tvl = r ? (r.info.x * r.info.price) / SCALE + r.info.y : null;
  const volume = swaps?.reduce((a, x) => a + x.usd, 0n) ?? null;
  const fees = swaps?.reduce((a, x) => a + x.fee, 0n) ?? null;
  const cents = (v: bigint) => (v > 0n && v < 100_000n ? "<$0.01" : usd7(v));
  const price = r ? dollars(r.info.price) : 0;
  const [low, high] = [price * (1 + STEP) ** -reach, price * (1 + STEP) ** reach];
  const total = r ? (x * r.info.price) / SCALE + y : 0n;
  // What one's liquidity has made against having kept what was put in: what is there now, less that,
  // both at the pool's price. Known while the network still keeps every deposit and withdrawal.
  const moves = log?.complete ? log.items.filter((x) => x.pool === at.pool) : [];
  const net = moves.reduce((a, x) => { const k = x.kind === "bin_add" ? 1n : -1n; return { x: a.x + k * (x.shares ?? 0n), y: a.y + k * (x.usd ?? 0n) }; }, { x: 0n, y: 0n });
  const made = r && held.length > 0 && moves.some((x) => x.kind === "bin_add") ? ((mineX - net.x) * r.info.price) / SCALE + mineY - net.y : null;
  // What one column is: its bin's price, what is in it, and what is or would be one's own.
  const tip = (i: number) => {
    if (!r) return null;
    const id = i < reach ? r.info.active - (reach - i) : r.info.active + 1 + (i - reach);
    const bin = r.bins.find((b) => b.id === id), own = r.mine.find((b) => b.id === id), add = offers.find((o) => o.id === id);
    const at = bin?.price ?? r.info.price;
    return (
      <>
        <b>${dollars(at).toFixed(2)}</b>
        <dl>
          <div><dt>In the pool</dt><dd>{cents(bin ? worth(bin, at) : 0n)}</dd></div>
          {own && <div><dt>Yours</dt><dd>{cents(worth(own, at))}</dd></div>}
          {add && <div><dt>You add</dt><dd>{cents(worth(add, at))}</dd></div>}
        </dl>
      </>
    );
  };
  // The swap pointed at, by its place in the list, and the column of the bin whose price it got.
  const [over, setOver] = useState<string | null>(null);
  const lit = useMemo(() => {
    const s = over !== null && r ? swaps?.find((x) => x.id === over) : undefined;
    if (!s || !r || s.shares <= 0n || !r.bins.length) return null;
    const paid = Number(s.usd) / Number(s.shares), off = (b: Bin) => Math.abs(Math.log(dollars(b.price) / paid));
    const id = r.bins.reduce((a, b) => (off(b) < off(a) ? b : a)).id - r.info.active;
    const at = id < 0 ? reach + id : reach + id - 1;
    return id === 0 ? reach - (s.buy ? 0 : 1) : at >= 0 && at < reach * 2 ? at : null;
  }, [over, swaps, r, reach]);
  return (
    <div className="lq" style={{ ["--tok" as string]: inkAt(at.key, 0) }}>
      <EarnHead title={`${at.symbol} / USDC`}>
        {held.length > 0 && !inRange && <span className="pl-status warn"><i aria-hidden />Out of range</span>}
        <a className="pl-go" href={at.key === MAIN_KEY ? "#market" : `#market/${at.key}`}>Trade {at.symbol}</a>
      </EarnHead>
      <Facts label="The pool" of={[
        { k: "In the pool", mark: "pool", v: tvl === null ? null : usd7(tvl, 0) },
        { k: "Volume, 24h", v: volume === null ? null : usd7(volume, 0) },
        { k: "Fees, 24h", v: fees === null ? null : usd7(fees) },
        { k: "Earned per $100, 24h", v: fees === null || !tvl ? null : `$${((Number(fees) / Number(tvl)) * 100).toFixed(2)}` },
        { k: "Fee per trade", v: r ? (r.info.feed_price > 0n ? POOL_FEE : CLOSED_FEE) : null },
      ]} />
      <PoolPrice symbol={at.symbol} main={!at.product} m={m} hist={hist} now={now} band={r ? [low, high] : null} />
      <section className="pl-card lq-board" aria-label={out ? "Remove liquidity" : "Add liquidity"}>
        <div className="lq-tools">
          {me && (
            <div className="seg" role="group" aria-label="Action">
              {["Add", "Remove"].map((label, i) => (
                <button key={label} disabled={busy || (!!i && held.length === 0)} aria-pressed={out === !!i} className={out === !!i ? "on" : ""} onClick={() => setOut(!!i)}>{label}</button>
              ))}
            </div>
          )}
          {!out && (
            <div className="lq-shapes" role="group" aria-label="Shape">
              {(["spot", "curve", "bidask"] as Shape[]).map((k) => (
                <button key={k} disabled={busy} aria-pressed={shape === k} className={shape === k ? "on" : ""} onClick={() => pick(k)}>
                  <svg viewBox="0 0 48 18" aria-hidden>{blocksFrom(k, 4).map((v, i) => <rect key={i} x={i * 6 + 1} y={18 - (v / LEVELS) * 16} width={4} height={(v / LEVELS) * 16} rx={1} />)}</svg>
                  {k === "spot" ? "Spot" : k === "curve" ? "Curve" : "Bid-Ask"}
                </button>
              ))}
              {/* One's own: one block a column to draw on. A block moved by hand is the same choice. */}
              <button disabled={busy} aria-pressed={shape === null} className={shape === null ? "on" : ""} onClick={() => { if (shape === null) return; setStamp(stamp + 1); setShape(null); setLevels(levels.map(() => 1)); setFresh(true); }}>
                <Pencil size={16} aria-hidden /> Custom
              </button>
            </div>
          )}
          <div className="lq-reach" role="group" aria-label="Range">
            {[10, 20, 30].map((n) => (
              <button key={n} disabled={busy} aria-pressed={reach === n} className={reach === n ? "on" : ""} onClick={() => widen(n)}>±{(n * STEP * 100).toFixed(0)}%</button>
            ))}
          </div>
        </div>
        {!r ? <div className="lq-wait" style={{ height: tall }} role="status">{down ? "Testnet unreachable" : <span className="sk" />}</div>
          : <BlockGrid sym={at.key} lit={lit} levels={out ? own : levels} height={tall} pool={out ? undefined : pool} price={price} low={low} high={high} tip={tip} stamp={`${out ? "mine" : "add"} ${stamp}`}
              quiet={out || x > 0n === y > 0n ? null : x > 0n ? "usd" : "tok"}
              hint={!out && shape === null && fresh ? "Drag to draw" : undefined}
              onPaint={out ? undefined : (next) => { if (!busy) { setFresh(false); setShape(null); setLevels(next); } }} />}
        <div className={"lq-row" + (out ? " out" : "")}>
          {out ? (
            <div className="presets lq-pct">
              {[25, 50, 100].map((p) => (
                <button key={p} disabled={busy || held.length === 0} aria-pressed={pct === p} className={pct === p ? "on" : ""} onClick={() => setPct(p)}>{p === 100 ? "All" : `${p}%`}</button>
              ))}
            </div>
          ) : <>
            {field("USDC", "usd", usd, setUsd, h?.usd)}
            {field(at.symbol, "tok", tok, setTok, h?.shares)}
          </>}
          {!me ? <div className="onboard pl-start">{start}</div> : (
            <button className="cta" disabled={busy || idle || !!error || !r} onClick={run} aria-label={error ?? (out ? "Remove liquidity" : "Add liquidity")}>
              {busy ? spin : error ?? (out ? <><Minus size={20} /> Remove</> : <><Plus size={20} /> Add liquidity</>)}
            </button>
          )}
        </div>
        <dl className="lq-sum">
          {out ? <>
            <div><dt>You get</dt><dd>{usd7((mineWorth * BigInt(pct)) / 100n)}</dd></div>
            <div><dt>USDC</dt><dd>{usd7((mineY * BigInt(pct)) / 100n)}</dd></div>
            <div><dt>{at.symbol}</dt><dd>{fmt((mineX * BigInt(pct)) / 100n, 7, 4)}</dd></div>
          </> : <>
            <div><dt>You add</dt><dd>{usd7(total)}</dd></div>
            <div><dt>Range</dt><dd>{r ? `$${low.toFixed(2)} – $${high.toFixed(2)}` : "–"}</dd></div>
            <div><dt>Bins</dt><dd>{levels.filter((v) => v > 0).length}</dd></div>
          </>}
        </dl>
      </section>
      {held.length > 0 && r && (
        <section className="pl-card lq-mine" aria-label="Your liquidity">
          <h2>Your liquidity</h2>
          <b>{usd7(mineWorth)}</b>
          <dl className="lq-parts">
            <div><dt>USDC</dt><dd>{usd7(mineY)}</dd></div>
            <div><dt>{at.symbol}</dt><dd>{fmt(mineX, 7, 4)}</dd></div>
            <div><dt>Bins</dt><dd>{held.length}</dd></div>
            {/* under a cent either way is the bins' rounding, not something made or lost */}
            {made !== null && (made >= 100_000n || made <= -100_000n) && <div><dt>Against holding</dt><dd className={made < 0n ? "down" : "up"}>{made < 0n ? "−" : "+"}{cents(made < 0n ? -made : made)}</dd></div>}
          </dl>
        </section>
      )}
      {/* after the pool's own read, which says whether one's liquidity stands above it */}
      {r && swaps && swaps.length > 0 && (
        <section className="pl-card lq-swaps" aria-label="Swaps">
          <h2>Swaps</h2>
          <ul>
            {swaps.slice(0, 8).map((x) => (
              <li key={x.id}>
                <a href={txUrl(x.tx)} target="_blank" rel="noreferrer" onPointerEnter={() => setOver(x.id)} onPointerLeave={() => setOver(null)} onFocus={() => setOver(x.id)} onBlur={() => setOver(null)}>
                  <i className={x.buy ? "buy" : "sell"} aria-hidden>{x.buy ? <ArrowDownLeft size={17} /> : <ArrowUpRight size={17} />}</i>
                  <b>{x.buy ? "Buy" : "Sell"}</b>
                  <span>{fmt(x.shares, 7, 4)} {at.symbol}</span>
                  <span>{x.shares > 0n ? `$${(Number(x.usd) / Number(x.shares)).toFixed(2)}` : "–"}</span>
                  <b>{usd7(x.usd)}</b>
                  <span>{age(Math.max(0, now - x.at))} ago</span>
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
