// What Earn's pages read from the liquidity pools: what is in each, one's own part, and the last
// day's swaps. The swaps are one read for every pool, kept for whichever page asks next.
import { useEffect, useState } from "react";
import { type Swap, explainError, readSwaps, reader } from "./chain";
import { POOLS } from "./pools";

const SCALE = 10n ** 18n;

let swaps: { at: number; all: Swap[] } | null = null;
let reading: Promise<Swap[]> | null = null;
function lastSwaps(): Promise<Swap[]> {
  if (swaps && Date.now() - swaps.at < 45_000) return Promise.resolve(swaps.all);
  reading ??= readSwaps().then((all) => { swaps = { at: Date.now(), all }; return all; }).finally(() => { reading = null; });
  return reading;
}
/** Every pool's swaps over the last day, newest first; null until read. */
export function useSwaps(): Swap[] | null {
  const [got, setGot] = useState<Swap[] | null>(swaps?.all ?? null);
  useEffect(() => {
    let live = true;
    const read = () => lastSwaps().then((x) => { if (live) setGot(x); }, (e) => console.warn("swaps read failed:", explainError(e)));
    void read();
    const t = setInterval(read, 60_000);
    return () => { live = false; clearInterval(t); };
  }, []);
  return got;
}

/** A pool now, in dollars (7 decimals) at its own price: what is in it, the token's side of that, and
 * one's own part (null without an account). */
export type PoolNow = { size: bigint; x: bigint; mine: bigint | null; /** What the `NEAR` bins each side of the price hold, in dollars, lowest price first; not read yet: absent. */ bins?: number[] };
/** Bins each side of the price in a pool's small drawing. */
const NEAR = 20;
/** Every pool, read every thirty seconds, by page key. A pool that does not answer keeps its last reading. */
export function usePools(address: string | undefined): Record<string, PoolNow | undefined> {
  const [got, setGot] = useState<{ address: string | undefined; all: Record<string, PoolNow | undefined> }>({ address, all: {} });
  useEffect(() => {
    let live = true;
    const load = () => Promise.all(POOLS.map(async (p) => {
      try {
        const pool = await reader(p.pool);
        const [info, pos] = await Promise.all([pool.info(), address ? pool.position({ user: address }) : null]);
        const i = info.result as { active: number; price: bigint; x: bigint; y: bigint };
        const x = (i.x * i.price) / SCALE;
        const mine = pos ? (pos.result as { x: bigint; y: bigint }[]).reduce((a, b) => a + (b.x * i.price) / SCALE + b.y, 0n) : null;
        const put = (more: Partial<PoolNow>) => { if (live) setGot((was) => { const all = was.address === address ? was.all : {}; return { address, all: { ...all, [p.key]: { ...all[p.key], size: x + i.y, x, mine, ...more } } }; }); };
        put({});
        // Its blocks after its figures: the list does not wait for them.
        const at = i.active;
        const all = (await pool.bins({ from: at - NEAR, to: at + NEAR })).result as { id: number; price: bigint; x: bigint; y: bigint }[];
        put({ bins: all.filter((b) => b.id !== at).map((b) => Number((b.x * b.price) / SCALE + b.y) / 1e7) });
      } catch (e) {
        console.warn(`${p.symbol} pool read failed:`, explainError(e));
      }
    }));
    void load();
    const t = setInterval(load, 30_000);
    return () => { live = false; clearInterval(t); };
  }, [address]);
  return got.address === address ? got.all : {};
}
