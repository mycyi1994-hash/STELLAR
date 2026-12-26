// Earn's second product: the sMAG7 / USDC pool (contracts/pool). Liquidity sits in price bins; the
// chart shows every bin as a block. Simple lays an amount out evenly over two percent each side of
// the price; Pro chooses the range and the shape. Everything shown is read from the pool contract.
import { ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import { CircleDollarSign, FingerprintPattern, LoaderCircle, Minus, Plus, TrendingDown } from "lucide-react";
import { Face, TileMap } from "./tileMap";
import deployed from "../../deployments/pool-testnet.json";
import { BINPOOL } from "./chain";
import type { Account } from "./account";
import { Holdings, explainError, fmt, parse7, reader, txUrl, usd7 } from "./chain";
import { LEVELS, Offer, Shape, blocksFrom, fitBlocks, layoutBlocks } from "./bins";
import { BlockGrid } from "./BlockGrid";
import { EarnHead } from "./EarnNav";
import { Toast, useNarrow } from "./lib";

const STEP = deployed.config.bin_step_bps / 10_000;
const FEE = `${(deployed.config.fee_bps / 100).toFixed(2)}%`;
/** Bins shown each side of the active one. */
const VIEW = 30;
/** The most bins one deposit or withdrawal names (the contract's limit is 64). */
const PER_CALL = 60;
const SCALE = 10n ** 18n;
const SIMPLE = blocksFrom("spot", 20);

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
function Blocks({ r, preview }: { r: Read; preview: Offer[] }) {
  const W = 720, H = 220, PAD = 6;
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
    <svg className="lq-blocks" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Liquidity in each price bin">
      {rows.map(({ b, all, own, more }, i) => {
        const x = i * w + 1.5, bw = w - 3;
        const side = b.id === r.info.active ? "now" : b.id > r.info.active ? "x" : "y";
        return (
          <g key={b.id}>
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
  // Pro: the deposit's shape as columns of blocks, `reach` bins a side; `shape` names the preset it
  // still is, and is none once a block was moved by hand.
  const [reach, setReach] = useState(20);
  const [levels, setLevels] = useState<number[]>(() => blocksFrom("spot", 20));
  const [shape, setShape] = useState<Shape | null>("spot");
  const [tok, setTok] = useState("");
  const [usd, setUsd] = useState("");
  const [pct, setPct] = useState(100);
  const [busy, setBusy] = useState(false);

  const x = parse7(tok), y = parse7(usd);
  const active = r?.info.active;
  // Simple is Spot over twenty bins a side; Pro is the drawing.
  const offers = useMemo(() => (active !== undefined && !out ? layoutBlocks(active, pro ? levels : SIMPLE, x, y) : []), [active, out, pro, levels, x, y]);
  const pick = (next: Shape) => { setShape(next); setLevels(blocksFrom(next, reach)); };
  const widen = (n: number) => { setReach(n); setLevels(shape ? blocksFrom(shape, n) : fitBlocks(levels, n)); };
  const drawing = !!me && pro && !out;
  // A side with an amount and no block to take it.
  const half = levels.length / 2;
  const undrawn = drawing && ((x > 0n && levels.slice(half).every((v) => v === 0)) || (y > 0n && levels.slice(0, half).every((v) => v === 0)));
  const held = r?.mine ?? [];
  const mineX = held.reduce((a, b) => a + b.x, 0n), mineY = held.reduce((a, b) => a + b.y, 0n);
  const mineWorth = r ? (mineX * r.info.price) / SCALE + mineY : 0n;
  const inRange = r && held.length > 0 && r.info.active >= Math.min(...held.map((b) => b.id)) - 1 && r.info.active <= Math.max(...held.map((b) => b.id)) + 1;

  const error = out ? (held.length === 0 ? "Nothing to remove" : null)
    : x === 0n && y === 0n ? null : h && x > h.shares ? "Not enough sMAG7" : h && y > h.usd ? "Not enough cash" : undrawn ? "Draw blocks first" : null;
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
  // Not read yet: the placeholder. Unreachable: a dash.
  const none = down ? "–" : <span className="sk sk-num" />;
  const narrow = useNarrow("(max-width: 600px)");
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
        <EarnHead title="sMAG7 / USDC pool" />
        <section className="pl-card pl-earn" aria-busy={!r && !down}>
          <div className="pl-price">
            <h2 className="pl-title">sMAG7 / USDC</h2>
            <b>{r ? `$${dollars(r.info.price).toFixed(2)}` : down ? "–" : <span className="sk sk-big" />}</b>
          </div>
          {/* The price the pool trades around, beside the price it is at. */}
          <div className="pl-guard">
            <h2 className="pl-title">Guard price</h2>
            <b>{r ? (r.info.feed_price > 0n ? `$${dollars(r.info.feed_price).toFixed(2)}` : "None") : none}</b>
          </div>
          <ul className="pl-why">
            <li className="down"><i aria-hidden><TrendingDown size={16} /></i><span>Sells as the price rises, buys as it falls</span></li>
          </ul>
        </section>
        {/* What the pool holds, a tile a side, as large as its dollars at the pool's own price. */}
        <section className="pl-card pl-map lq-stats" aria-label="In the pool">
          {r ? (
            <TileMap fill narrow={narrow} height={narrow ? 148 : 96} min={0.24} label="In the pool: sMAG7 and USDC" tiles={[
              { key: "x", weight: Number((r.info.x * r.info.price) / 10n ** 18n), className: "k-smag7", label: `sMAG7 in the pool: ${fmt(r.info.x, 7, 4)}`,
                face: <Face icon={<img alt="" width={26} height={26} src="./smag7.svg" />} name="sMAG7" value={fmt(r.info.x, 7, 4)} /> },
              { key: "y", weight: Number(r.info.y), className: "k-usd", label: `USDC in the pool: ${usd7(r.info.y)}`,
                face: <Face icon={<CircleDollarSign size={22} />} name="USDC" value={usd7(r.info.y)} /> },
            ]} />
          ) : !down && <div className="tm tm-wait" style={{ height: narrow ? 148 : 96 }} aria-hidden><span className="sk" /></div>}
        </section>
        <section className="pl-card lq-chart" aria-label="Bins">
          {!r ? <div className="lq-wait" role="status">{down ? "Testnet unreachable" : ""}</div>
            : drawing ? <BlockGrid levels={levels} price={dollars(r.info.price)} low={dollars(r.info.price) * (1 + STEP) ** -reach} high={dollars(r.info.price) * (1 + STEP) ** reach}
                onPaint={(next) => { if (!busy) { setShape(null); setLevels(next); } }} />
            : <Blocks r={r} preview={offers} />}
          {r && !drawing && (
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
              {!inRange && <span className="pl-status warn"><i aria-hidden />Out of range</span>}
              <dl className="lq-parts">
                <div><dt>Bins</dt><dd>{held.length}</dd></div>
              </dl>
            </div>
            <b>{usd7(mineWorth)}</b>
            <TileMap fill narrow={narrow} height={narrow ? 132 : 84} min={0.24} label="Your liquidity: sMAG7 and USDC" tiles={[
              { key: "x", weight: Number(mineWorth > mineY ? mineWorth - mineY : 0n), className: "k-smag7", label: `sMAG7: ${fmt(mineX, 7, 4)}`,
                face: <Face icon={<img alt="" width={26} height={26} src="./smag7.svg" />} name="sMAG7" value={fmt(mineX, 7, 4)} /> },
              { key: "y", weight: Number(mineY), className: "k-usd", label: `USDC: ${usd7(mineY)}`,
                face: <Face icon={<CircleDollarSign size={22} />} name="USDC" value={usd7(mineY)} /> },
            ]} />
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
                      {(["spot", "curve", "bidask"] as Shape[]).map((k) => (
                        <button key={k} disabled={busy} aria-pressed={shape === k} className={shape === k ? "on" : ""} onClick={() => pick(k)}>
                          <svg viewBox="0 0 48 18" aria-hidden>{blocksFrom(k, 4).map((v, i) => <rect key={i} x={i * 6 + 1} y={18 - (v / LEVELS) * 16} width={4} height={(v / LEVELS) * 16} rx={1} />)}</svg>
                          {k === "spot" ? "Spot" : k === "curve" ? "Curve" : "Bid-Ask"}
                        </button>
                      ))}
                    </div>
                    <div className="lq-reach" role="group" aria-label="Range">
                      {[10, 20, 30].map((n) => (
                        <button key={n} disabled={busy} aria-pressed={reach === n} className={reach === n ? "on" : ""} onClick={() => widen(n)}>±{(n * STEP * 100).toFixed(0)}%</button>
                      ))}
                    </div>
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
