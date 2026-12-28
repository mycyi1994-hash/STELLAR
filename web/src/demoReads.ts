// What the pages of the testnet demo's tokens read: their prices, from the contract that keeps them;
// their charts, from the market those prices are copied from (Binance, straight from the browser);
// and what an account holds of them all, in one request.
import { useCallback, useEffect, useState } from "react";
import { Address, scValToNative, xdr } from "@stellar/stellar-sdk";
import { type Market, explainError, readMarket, reader, server } from "./chain";
import type { History, Range } from "./lib";
import { series } from "./klines";
import { DEMO, DEMO_PRICES, OPEN_GUARD, type Product, marketOf } from "./products";

const API = "https://data-api.binance.vision/api/v3";
/** A candle's length and how many of them a chart's range is drawn from. */
const SPAN: Record<Range, { step: number; interval: string; limit: number }> = {
  "1D": { step: 900, interval: "15m", limit: 97 }, "1W": { step: 7200, interval: "2h", limit: 85 }, "1M": { step: 14_400, interval: "4h", limit: 181 },
};
const kept = new Map<string, { at: number; rows: Promise<[number, number][]> }>();
/** One stock's candles as [open time, close], kept for five minutes. */
function candles(symbol: string, range: Range): Promise<[number, number][]> {
  const { interval, limit } = SPAN[range];
  const id = `${symbol} ${range}`;
  const had = kept.get(id);
  if (had && Date.now() - had.at < 300_000) return had.rows;
  const rows = fetch(`${API}/klines?symbol=${marketOf(symbol)}&interval=${interval}&limit=${limit}`)
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
    .then((all: [number, string, string, string, string][]) => all.map((k): [number, number] => [Math.floor(k[0] / 1000), Number(k[4])]));
  rows.catch(() => kept.delete(id));
  kept.set(id, { at: Date.now(), rows });
  return rows;
}

/** The recorded prices of `symbols` over `range`, in the shape the charts take. The market never closes. */
export function useDemoHistory(symbols: string[], range: Range): { hist: History | null; failed: boolean } {
  const key = symbols.join();
  const [got, setGot] = useState<{ id: string; hist: History | null } | null>(null);
  const id = `${key} ${range}`;
  useEffect(() => {
    if (!key) return;
    let live = true;
    const load = async () => {
      const list = key.split(",");
      const all = await Promise.all(list.map((s) => candles(s, range).catch(() => [])));
      if (!live) return;
      const { step } = SPAN[range];
      const s = series(all, step);
      setGot({ id, hist: s && { generated: Math.floor(Date.now() / 1000), step, launch: 0, t0: s.t0, n: s.n, nav: [], prices: Object.fromEntries(list.map((x, i) => [x, s.rows[i]]).filter(([, r]) => r.length)), checks: null, sessions: [] } });
    };
    void load();
    const t = setInterval(load, 300_000);
    return () => { live = false; clearInterval(t); };
  }, [key, range, id]);
  const mine = got?.id === id ? got : null;
  return { hist: mine?.hist ?? null, failed: !!mine && !mine.hist };
}

// One reading for every part of the page that shows a price, taken while any of them is on screen.
let prices: Record<string, bigint> | null = null;
const shown = new Set<() => void>();
let beat: ReturnType<typeof setInterval> | undefined;
async function readPrices() {
  try {
    const read = await Promise.all([
      ...DEMO_PRICES.map(async ({ contract, assets }) => ((await (await reader(contract)).quotes({ assets })).result as { price: bigint }[]).map((q, i) => [assets[i], q.price] as const)),
      (async () => ((await (await reader(OPEN_GUARD.contract)).verdict({ assets: OPEN_GUARD.assets })).result.prices as bigint[]).map((p, i) => [OPEN_GUARD.assets[i], p] as const))(),
    ]);
    prices = Object.fromEntries(read.flat());
    shown.forEach((f) => f());
  } catch (e) {
    console.warn("prices read failed, keeping the last ones:", explainError(e));
  }
}
/** Every price now (8 decimals), by ticker: the copied ones from the demo's contracts, and three coins'
 * from the guard over Stellar's own oracles. Null until read. */
export function useDemoPrices(on = true): Record<string, bigint> | null {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!on) return;
    const f = () => tick((n) => n + 1);
    if (!shown.size) { void readPrices(); beat = setInterval(readPrices, 20_000); }
    shown.add(f);
    return () => { shown.delete(f); if (!shown.size) clearInterval(beat); };
  }, [on]);
  return on ? prices : null;
}

/** How much each of `symbols` moved over the week, in percent, by ticker: one request for fifty. */
export function useWeekMoves(symbols: string[]): Record<string, number> {
  const [got, setGot] = useState<Record<string, number>>({});
  const key = symbols.join();
  useEffect(() => {
    let live = true;
    const list = key.split(",").filter(Boolean);
    const of = new Map(list.map((s) => [marketOf(s), s]));
    const load = () => {
      for (let i = 0; i < list.length; i += 50) {
        const q = encodeURIComponent(JSON.stringify(list.slice(i, i + 50).map(marketOf)));
        fetch(`${API}/ticker?windowSize=7d&type=MINI&symbols=${q}`).then((r) => (r.ok ? r.json() : [])).then((rows: { symbol: string; openPrice: string; lastPrice: string }[]) => {
          if (live) setGot((a) => ({ ...a, ...Object.fromEntries(rows.map((x) => [of.get(x.symbol)!, (Number(x.lastPrice) / Number(x.openPrice) - 1) * 100])) }));
        }, () => {});
      }
    };
    load();
    const t = setInterval(load, 120_000);
    return () => { live = false; clearInterval(t); };
  }, [key]);
  return got;
}

/** One token's price as its vault gives it, in dollars, while `on`; null until read. */
export function useNav(vault: string, on: boolean): number | null {
  const [got, setGot] = useState<{ vault: string; nav: number } | null>(null);
  useEffect(() => {
    if (!on) return;
    let live = true;
    const load = () => void reader(vault).then((v) => v.nav_info()).then((r) => live && setGot({ vault, nav: Number(r.result.nav) / 1e8 }), () => {});
    load();
    const t = setInterval(load, 60_000);
    return () => { live = false; clearInterval(t); };
  }, [vault, on]);
  return got?.vault === vault ? got.nav : null;
}

/** The vaults of some demo tokens, by page key, read every thirty seconds. */
export function useDemoMarkets(keys: string[]): Record<string, Market | undefined> {
  const [all, setAll] = useState<Record<string, Market | undefined>>({});
  const id = keys.join();
  useEffect(() => {
    if (!id) return;
    let live = true;
    const load = () => DEMO.filter((p) => id.split(",").includes(p.key)).forEach((p) => readMarket(p.vault).then((m) => live && setAll((a) => ({ ...a, [p.key]: m })), () => {}));
    load();
    const t = setInterval(load, 30_000);
    return () => { live = false; clearInterval(t); };
  }, [id]);
  return all;
}

const balanceKey = (vault: string, who: string) => xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({
  contract: new Address(vault).toScAddress(),
  key: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Balance"), new Address(who).toScVal()]),
  durability: xdr.ContractDataDurability.persistent,
}));
/** What `address` holds of the demo's tokens: one request for all of them, then each held one's price. */
export async function demoHoldings(address: string): Promise<{ p: Product; shares: bigint; posted: bigint; value: bigint }[]> {
  if (!DEMO.length) return [];
  const { entries } = await server.getLedgerEntries(...DEMO.map((p) => balanceKey(p.vault, address)));
  const held = entries.flatMap((e) => {
    if (e.val.type !== "contractData") return [];
    const d = e.val.contractData;
    const vault = Address.fromScAddress(d.contract).toString();
    const p = DEMO.find((x) => x.vault === vault);
    const shares = BigInt(scValToNative(d.val));
    return p && shares > 0n ? [{ p, shares }] : [];
  });
  const rows = await Promise.all(held.map(async ({ p, shares }) => {
    const nav = (await (await reader(p.vault)).nav_info()).result.nav as bigint;
    return { p, shares, posted: 0n, value: (shares * nav) / 100_000_000n };
  }));
  return rows.sort((a, b) => DEMO.indexOf(a.p) - DEMO.indexOf(b.p));
}

export type Day = { high: number; low: number; volume: number; trades: number };
/** A stock token's last day on the market its price is copied from. */
export function useDay(symbol: string | null): Day | null {
  const [got, setGot] = useState<{ symbol: string; day: Day } | null>(null);
  const load = useCallback(async () => {
    if (!symbol) return;
    try {
      const r = await fetch(`${API}/ticker/24hr?symbol=${marketOf(symbol)}`);
      if (!r.ok) return;
      const d = await r.json();
      setGot({ symbol, day: { high: Number(d.highPrice), low: Number(d.lowPrice), volume: Number(d.quoteVolume), trades: Number(d.count) } });
    } catch { /* offline: the figures wait */ }
  }, [symbol]);
  useEffect(() => {
    void load();
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, [load]);
  return got && got.symbol === symbol ? got.day : null;
}
