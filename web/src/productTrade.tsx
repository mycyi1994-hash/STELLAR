// The trade panel of a basket's or a single stock's page: the same ticket, order card and fill card
// as sMAG7's, talking to that product's vault. It reads the vault and the account's holdings in it,
// fills the account's own order when its price has arrived (anyone may), and shows the fill.
import { ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Account } from "./account";
import { Fill, Holdings, Market, explainError, readHoldings, readMarket, reader } from "./chain";
import { Guard, Toast, gapLimit } from "./lib";
import { marketNotice } from "./marketStatus";
import { BASKETS, PRODUCTS, type Product } from "./products";
import { TokenProvider, tokenOf } from "./token";
import { StartPanel, Trade, WaitPanel, notifyFill } from "./trade";

/** The product's vault, read every ten seconds while its page is open. Null until the first read. */
export function useProductMarket(p: Product | null): { pm: Market | null; reload: () => Promise<Market | null> } {
  const [got, setGot] = useState<{ vault: string; m: Market } | null>(null);
  const vault = p?.vault;
  const reload = useCallback(async () => {
    if (!vault) return null;
    try {
      const m = await readMarket(vault);
      setGot({ vault, m });
      return m;
    } catch (e) {
      console.warn("product read failed, keeping the last one:", explainError(e));
      return null;
    }
  }, [vault]);
  useEffect(() => {
    if (!vault) return;
    void reload();
    const t = setInterval(reload, 10_000);
    return () => clearInterval(t);
  }, [vault, reload]);
  // Another product's reading is not this one's.
  return { pm: got && got.vault === vault ? got.m : null, reload };
}

/** Every basket's vault, read every thirty seconds while `on`: the baskets' rows on the index's page. */
export function useBasketMarkets(on: boolean): Record<string, Market | undefined> {
  const [all, setAll] = useState<Record<string, Market | undefined>>({});
  useEffect(() => {
    if (!on) return;
    let live = true;
    const load = () => BASKETS.forEach((b) => readMarket(b.vault).then((m) => live && setAll((a) => ({ ...a, [b.key]: m })), () => {}));
    load();
    const t = setInterval(load, 30_000);
    return () => { live = false; clearInterval(t); };
  }, [on]);
  return all;
}

export type ProductHolding = { p: Product; shares: bigint; value: bigint };
/** What `address` holds of every product, read every thirty seconds: the tokens, and their worth in
 * dollars (7 decimals) at each vault's price now. Null until the first read is in. */
export function useProductHoldings(address: string | undefined): ProductHolding[] | null {
  const [got, setGot] = useState<{ address: string; rows: ProductHolding[] } | null>(null);
  useEffect(() => {
    if (!address) return;
    let live = true;
    const load = async () => {
      try {
        const rows = await Promise.all(PRODUCTS.map(async (p) => {
          const v = await reader(p.vault);
          const shares: bigint = (await v.balance({ id: address })).result;
          if (shares === 0n) return null;
          const nav: bigint = (await v.nav_info()).result.nav;
          return { p, shares, value: (shares * nav) / 100_000_000n };
        }));
        if (live) setGot({ address, rows: rows.filter((r): r is ProductHolding => !!r) });
      } catch (e) {
        console.warn("product balances read failed, keeping the last ones:", explainError(e));
      }
    };
    void load();
    const t = setInterval(load, 30_000);
    return () => { live = false; clearInterval(t); };
  }, [address]);
  return got && got.address === address ? got.rows : null;
}

/** The account as this vault's trader: its orders, cancels and fills go to `vault`, not sMAG7's. */
function trading(me: Account, vault: string): Account {
  return { ...me, send: (build) => me.send(async (w) => build({ ...w, vault: await w.at(vault) })), settle: () => me.settle(vault) };
}

export function ProductTrade(p: {
  product: Product;
  pm: Market | null;
  reload: () => Promise<Market | null>;
  g: Guard;
  /** Signed in, signed out (null), or a saved account still connecting (undefined). */
  me: Account | null | undefined;
  now: number;
  toast: (t: Toast) => void;
  draft: string;
  setDraft: (a: string) => void;
  start: ReactNode;
  /** The account's dollars changed (an order took or returned them): the app reads its balances again. */
  onChange: () => void;
}) {
  const { product, pm, reload, g, me, now, toast, draft, setDraft, start, onChange } = p;
  const token = useMemo(() => tokenOf(product), [product]);
  const mine = useMemo(() => (me ? trading(me, product.vault) : null), [me, product.vault]);
  const [got, setGot] = useState<{ key: string; h: Holdings } | null>(null);
  const [done, setDone] = useState<Fill | null>(null);
  const key = `${me?.address}:${product.vault}`;
  const prev = useRef<Holdings | null>(null);
  const lastFill = useRef<bigint>(-1n);
  const settling = useRef(false);
  const pmRef = useRef(pm);
  pmRef.current = pm;

  const load = useCallback(async () => {
    if (!me) return;
    let next: Holdings;
    try {
      next = await readHoldings(me.address, product.vault);
    } catch (e) {
      console.warn("balance read failed, keeping the last one:", explainError(e));
      return;
    }
    const before = prev.current;
    prev.current = next;
    if (next.order && next.ready && !settling.current) {
      settling.current = true;
      me.settle(product.vault).catch(() => "").finally(() => (settling.current = false));
    }
    if (!before?.order && next.order) lastFill.current = pmRef.current?.fills.find((f) => f.user === me.address)?.at ?? -1n;
    if (before?.order && !next.order) {
      // The fill and the order's removal land in one transaction: read the fills before showing it.
      const mk = await reload();
      const fill = mk?.fills.find((f) => f.user === me.address);
      if (fill && fill.at !== lastFill.current) {
        lastFill.current = fill.at;
        setDone(fill);
        notifyFill(fill, product.symbol);
      }
      onChange();
    }
    setGot({ key: `${me.address}:${product.vault}`, h: next });
  }, [me, product.vault, product.symbol, reload, onChange]);

  useEffect(() => {
    prev.current = null;
    setDone(null);
    if (!me) return;
    void load();
    const t = setInterval(load, 4_000);
    return () => clearInterval(t);
  }, [me, load]);

  const h = got && got.key === key ? got.h : null;
  const refresh = useCallback(async () => { await Promise.all([load(), reload()]); onChange(); }, [load, reload, onChange]);
  const notice = pm ? marketNotice(pm, gapLimit()) : null;

  return (
    <TokenProvider value={token}>
      {!pm ? (
        me === null ? <StartPanel nav={0n} components={[]} amt={draft} setAmt={setDraft} wait="Connecting…" start={start} />
          : <WaitPanel nav={0n} components={[]} amt={draft} setAmt={setDraft} wait="Connecting…" />
      ) : mine ? (
        <Trade key={key} m={pm} g={g} me={mine} h={h} now={now} refresh={refresh} toast={toast} done={done} clearDone={() => setDone(null)} initial={draft} notice={notice} />
      ) : me === undefined ? (
        <WaitPanel nav={pm.nav.nav} components={pm.components} amt={draft} setAmt={setDraft} wait="Connecting…" />
      ) : (
        <StartPanel m={pm} notice={notice} amt={draft} setAmt={setDraft} start={start} />
      )}
    </TokenProvider>
  );
}
