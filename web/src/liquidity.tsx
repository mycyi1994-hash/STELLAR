// Earn's second product: the sMAG7 / USDC pool (contracts/pool). Liquidity sits in price bins; the
// chart shows every bin as a block. Simple lays an amount out evenly over two percent each side of
// the price; Pro chooses the range and the shape. Everything shown is read from the pool contract.
import { PointerEvent, ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FingerprintPattern, LoaderCircle, Minus, Plus, TrendingDown, TrendingUp } from "lucide-react";
import deployed from "../../deployments/pool-testnet.json";
import { BINPOOL } from "./chain";
import type { Account } from "./account";
import { Holdings, explainError, fmt, parse7, reader, txUrl, usd7 } from "./chain";
import { Offer, Shape, layout, reach, toggle, weights } from "./bins";
import { EarnNav } from "./EarnNav";
import { Toast } from "./lib";

const STEP = deployed.config.bin_step_bps / 10_000;
const FEE = `${(deployed.config.fee_bps / 100).toFixed(2)}%`;
/** Bins shown each side of the active one. */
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

async function readPool(user?: string): Promise<Read> {
  const pool = await reader(BINPOOL);
  const info: Info = (await pool.info()).result;
  const [bins, mine] = await Promise.all([
    pool.bins({ from: Math.max(-1000, info.active - VIEW), to: Math.min(1000, info.active + VIEW) }).then((r: { result: Bin[] }) => r.result),
    user ? pool.position({ user }).then((r: { result: Held[] }) => r.result) : Promise.resolve([] as Held[]),
  ]);
  return { info, bins, mine };
}

/** Every bin as a block: dollars under the price, the token over it, the viewer's own part marked,
 * and what a deposit would add drawn on top. */
function Blocks({ r, preview, chosen, onPick }: { r: Read; preview: Offer[];
  /** Pro: the bins the deposit reaches, and a block turned on or off by a click or a drag. */
  chosen?: ReadonlySet<number>; onPick?: (id: number, on: boolean) => void }) {
  const W = 720, H = 220, PAD = 6;
  // A drag paints: the first block decides whether it turns blocks on or off.
  const paint = useRef<boolean | null>(null);
  const at = (e: PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    return r.bins[Math.min(r.bins.length - 1, Math.max(0, Math.floor(((e.clientX - box.left) / box.width) * r.bins.length)))].id;
  };
  const pick = onPick && chosen ? {
    onPointerDown: (e: PointerEvent<SVGSVGElement>) => { const id = at(e); paint.current = !chosen.has(id); onPick(id, paint.current); },
    onPointerMove: (e: PointerEvent<SVGSVGElement>) => { if (paint.current !== null) onPick(at(e), paint.current); },
    onPointerUp: () => { paint.current = null; },
    onPointerLeave: () => { paint.current = null; },
    onPointerCancel: () => { paint.current = null; },
  } : {};
  const price = new Map(r.bins.map((b) => [b.id, b.price]));
  const mine = new Map(r.mine.map((h) => [h.id, h]));
  const add = new Map(preview.map((o) => [o.id, o]));
  const rows = r.bins.map((b) => {
    const own = mine.get(b.id);
    const more = add.get(b.id);
    return { b, all: Number(worth(b, b.price)) / 1e7, own: own ? Number(worth(own, b.price)) / 1e7 : 0, more: more ? Number(worth(more, price.get(b.id) ?? b.price)) / 1e7 : 0 };
  });
  const top = Math.max(1, ...rows.map((x) => x.all + x.more));
  const w = W / rows.length;
  const h = (v: number) => (v / top) * (H - PAD * 2);
  const feedAt = r.info.feed_price > 0n ? r.bins[0].id + Math.log(dollars(r.info.feed_price) / dollars(r.bins[0].price)) / Math.log(1 + STEP) : null;
  return (
    <svg className={`lq-blocks${onPick ? " pick" : ""}`} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Liquidity in each price bin" {...pick}>
      {rows.map(({ b, all, own, more }, i) => {
        const x = i * w + 1.5, bw = w - 3;
        const side = b.id === r.info.active ? "now" : b.id > r.info.active ? "x" : "y";
        return (
          <g key={b.id}>
            {chosen?.has(b.id) && <rect className="lq-sel" x={i * w} y={0} width={w} height={H} />}
            <rect className={`lq-bar ${side}`} x={x} y={H - PAD - h(all)} width={bw} height={h(all)} rx={3} />
            {own > 0 && <rect className="lq-own" x={x} y={H - PAD - h(own)} width={bw} height={h(own)} rx={3} />}
            {more > 0 && <rect className="lq-more" x={x} y={H - PAD - h(all + more)} width={bw} height={h(more)} rx={3} />}
          </g>
        );
      })}
      {feedAt !== null && feedAt >= r.bins[0].id && feedAt <= r.bins[r.bins.length - 1].id + 1 && (
        <line className="lq-feed" x1={(feedAt - r.bins[0].id) * w} x2={(feedAt - r.bins[0].id) * w} y1={0} y2={H} />
      )}
    </svg>
  );
}

export function LiquidityTab({ me, h, refresh, toast, start }: { me: Account | null; h: Holdings | null; refresh: () => Promise<unknown>; toast: (t: Toast) => void; start: ReactNode }) {
  const [r, setR] = useState<Read | null>(null);
  const [down, setDown] = useState(false);
  const user = me?.address;
  const load = useCallback(() => readPool(user).then((x) => { setR(x); setDown(false); }, () => setDown(true)), [user]);
  useEffect(() => {
    void load();
    const t = setInterval(load, 15_000);
    return () => clearInterval(t);
  }, [load]);

  const [out, setOut] = useState(false);
  const [pro, setPro] = useState(false);
  const [shape, setShape] = useState<Shape>("spot");
  const [below, setBelow] = useState(20);
  const [above, setAbove] = useState(20);
  // Pro: blocks inside the reach that were turned off by hand.
  const [skip, setSkip] = useState<ReadonlySet<number>>(new Set());
  const [tok, setTok] = useState("");
  const [usd, setUsd] = useState("");
  const [pct, setPct] = useState(100);
  const [busy, setBusy] = useState(false);

  const x = parse7(tok), y = parse7(usd);
  const active = r?.info.active;
  const offers = useMemo(() => (active !== undefined && !out ? layout(active, pro ? below : 20, pro ? above : 20, x, y, pro ? shape : "spot", pro ? skip : undefined) : []), [active, out, pro, below, above, x, y, shape, skip]);
  const chosen = useMemo(() => { const c = active === undefined ? { up: [], down: [] } : reach(active, below, above, skip); return new Set([...c.up, ...c.down]); }, [active, below, above, skip]);
  const onPick = useCallback((id: number, on: boolean) => {
    if (active === undefined || Math.abs(id - active) > VIEW) return;
    const t = toggle(active, below, above, skip, id, on);
    setBelow(t.below);
    setAbove(t.above);
    setSkip(t.skip);
  }, [active, below, above, skip]);
  // Moving a slider sets that side's reach afresh: the blocks turned off on it come back.
  const slide = (dir: 1 | -1, n: number) => {
    if (active !== undefined) setSkip(new Set([...skip].filter((id) => (id > active ? 1 : -1) !== dir)));
    (dir > 0 ? setAbove : setBelow)(n);
  };
  const held = r?.mine ?? [];
  const mineX = held.reduce((a, b) => a + b.x, 0n), mineY = held.reduce((a, b) => a + b.y, 0n);
  const mineWorth = r ? (mineX * r.info.price) / SCALE + mineY : 0n;
  const inRange = r && held.length > 0 && r.info.active >= Math.min(...held.map((b) => b.id)) - 1 && r.info.active <= Math.max(...held.map((b) => b.id)) + 1;

  const error = out ? (held.length === 0 ? "Nothing to remove" : null)
    : x === 0n && y === 0n ? null : h && x > h.shares ? "Not enough sMAG7" : h && y > h.usd ? "Not enough cash" : null;
  const idle = out ? held.length === 0 : x === 0n && y === 0n;

  const run = async () => {
    if (!me || !r) return;
    setBusy(true);
    try {
      let hash = "";
      if (out) {
        const takes = held.map((b) => ({ id: b.id, shares: (b.shares * BigInt(pct)) / 100n })).filter((t) => t.shares > 0n);
        for (let i = 0; i < takes.length; i += PER_CALL) {
          const part = takes.slice(i, i + PER_CALL);
          hash = await me.send(async (w) => (await w.at(BINPOOL)).remove({ user: me.address, takes: part }));
        }
      } else {
        for (let i = 0; i < offers.length; i += PER_CALL) {
          const part = offers.slice(i, i + PER_CALL);
          hash = await me.send(async (w) => (await w.at(BINPOOL)).add({ user: me.address, offers: part }));
        }
      }
      toast({ kind: "ok", text: out ? "Removed" : "Added", href: txUrl(hash) });
      setTok("");
      setUsd("");
      await Promise.all([load(), refresh()]);
    } catch (e) {
      toast({ kind: "err", text: explainError(e) });
    } finally {
      setBusy(false);
    }
  };

  const spin = me?.kind === "passkey" ? <FingerprintPattern className="pulse-ico" size={22} /> : <LoaderCircle className="spin-ico" size={22} />;
  const field = (label: string, value: string, set: (s: string) => void, max: bigint | undefined) => (
    <label className="lq-field">
      <span>{label}</span>
      <input inputMode="decimal" placeholder="0" value={value} disabled={busy} aria-label={`${label} to add`}
        onChange={(e) => { const s = e.target.value.replace(/[,\s$]/g, ""); if (/^\d{0,9}(\.\d{0,7})?$/.test(s)) set(s); }} />
      {max !== undefined && <button type="button" disabled={busy || max === 0n} onClick={() => set(fmt(max, 7, 7).replace(/,/g, "").replace(/\.?0+$/, ""))}>Max</button>}
    </label>
  );

  return (
    <div className="grid pl lq">
      <section className="main pl-main">
        <header className="pl-head">
          <h1>Earn</h1>
          <EarnNav at="liquidity" />
        </header>
        <section className="pl-card pl-earn" aria-busy={!r && !down}>
          <div className="pl-price">
            <h2 className="pl-title">sMAG7 / USDC</h2>
            <b>{r ? `$${dollars(r.info.price).toFixed(2)}` : down ? "–" : <span className="sk sk-big" />}</b>
          </div>
          <ul className="pl-why">
            <li className="up"><i aria-hidden><TrendingUp size={16} /></i><span>Earns <b>{FEE}</b> of every swap</span></li>
            <li className="down"><i aria-hidden><TrendingDown size={16} /></i><span>Sells as the price rises, buys as it falls</span></li>
          </ul>
        </section>
        <dl className="lq-stats">
          <div><dt>sMAG7 in the pool</dt><dd>{r ? fmt(r.info.x, 7, 4) : "–"}</dd></div>
          <div><dt>USDC in the pool</dt><dd>{r ? usd7(r.info.y) : "–"}</dd></div>
          <div><dt>Guard price</dt><dd>{r ? (r.info.feed_price > 0n ? `$${dollars(r.info.feed_price).toFixed(2)}` : "None") : "–"}</dd></div>
        </dl>
        <section className="pl-card lq-chart" aria-label="Bins">
          {r ? <Blocks r={r} preview={offers} chosen={me && pro && !out ? chosen : undefined} onPick={me && pro && !out && !busy ? onPick : undefined} /> : <div className="lq-wait" role="status">{down ? "Testnet unreachable" : ""}</div>}
          {r && (
            <div className="lq-axis" aria-hidden>
              <span>${dollars(r.bins[0].price).toFixed(2)}</span>
              <span>${dollars(r.info.price).toFixed(2)}</span>
              <span>${dollars(r.bins[r.bins.length - 1].price).toFixed(2)}</span>
            </div>
          )}
        </section>
        {held.length > 0 && r && (
          <section className="pl-card lq-mine" aria-label="Your liquidity">
            <div className="lq-mine-top">
              <h2 className="pl-title">Your liquidity</h2>
              <span className={`pl-status ${inRange ? "ok" : "warn"}`}><i aria-hidden />{inRange ? "In range" : "Out of range"}</span>
            </div>
            <b>{usd7(mineWorth)}</b>
            <dl className="lq-parts">
              <div><dt>sMAG7</dt><dd>{fmt(mineX, 7, 4)}</dd></div>
              <div><dt>USDC</dt><dd>{usd7(mineY)}</dd></div>
              <div><dt>Bins</dt><dd>{held.length}</dd></div>
            </dl>
          </section>
        )}
      </section>

      <aside className="side pl-side">
        {!me ? (
          <section className="card onboard pl-panel pl-start" aria-label="Provide liquidity">
            <h2>Add liquidity</h2>
            {start}
          </section>
        ) : (
          <section className="card share pl-panel lq-panel" aria-label="Your liquidity in the pool">
            <div className="seg" role="group" aria-label="Action">
              {["Add", "Remove"].map((label, i) => (
                <button key={label} disabled={busy} aria-pressed={out === !!i} className={out === !!i ? "on" : ""} onClick={() => setOut(!!i)}>{label}</button>
              ))}
            </div>
            {!out ? (
              <>
                <div className="lq-mode" role="group" aria-label="Mode">
                  {["Simple", "Pro"].map((label, i) => (
                    <button key={label} disabled={busy} aria-pressed={pro === !!i} className={pro === !!i ? "on" : ""} onClick={() => setPro(!!i)}>{label}</button>
                  ))}
                </div>
                {field("sMAG7", tok, setTok, h?.shares)}
                {field("USDC", usd, setUsd, h?.usd)}
                {pro && (
                  <div className="lq-pro">
                    <div className="lq-shapes" role="group" aria-label="Shape">
                      {(["spot", "curve", "bidask"] as Shape[]).map((s) => (
                        <button key={s} disabled={busy} aria-pressed={shape === s} className={shape === s ? "on" : ""} onClick={() => setShape(s)}>
                          <svg viewBox="0 0 30 18" aria-hidden>{weights(5, s).map((k, i) => <rect key={i} x={i * 6 + 1} y={18 - (k / Math.max(...weights(5, s))) * 16} width={4} height={(k / Math.max(...weights(5, s))) * 16} rx={1} />)}</svg>
                          {s === "spot" ? "Spot" : s === "curve" ? "Curve" : "Bid-Ask"}
                        </button>
                      ))}
                    </div>
                    <label className="lq-range"><span>Below</span><input type="range" min={1} max={VIEW} value={below} disabled={busy} onChange={(e) => slide(-1, Number(e.target.value))} aria-label="Bins below the price" /><b>−{(below * STEP * 100).toFixed(1)}%</b></label>
                    <label className="lq-range"><span>Above</span><input type="range" min={1} max={VIEW} value={above} disabled={busy} onChange={(e) => slide(1, Number(e.target.value))} aria-label="Bins above the price" /><b>+{(above * STEP * 100).toFixed(1)}%</b></label>
                  </div>
                )}
              </>
            ) : (
              <div className="presets lq-pct">
                {[25, 50, 100].map((p) => (
                  <button key={p} disabled={busy || held.length === 0} aria-pressed={pct === p} className={pct === p ? "on" : ""} onClick={() => setPct(p)}>{p === 100 ? "All" : `${p}%`}</button>
                ))}
              </div>
            )}
            <button className="cta" disabled={busy || idle || !!error || !r} onClick={run} aria-label={error ?? (out ? "Remove liquidity" : "Add liquidity")}>
              {busy ? spin : error ?? (out ? <><Minus size={20} /> Remove</> : <><Plus size={20} /> Add liquidity</>)}
            </button>
          </section>
        )}
      </aside>
    </div>
  );
}
