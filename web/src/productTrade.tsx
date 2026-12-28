// The trade panel of a basket's or a single stock's page: the same ticket, order card and fill card
// as sMAG7's, talking to that product's vault. It reads the vault and the account's holdings in it,
// fills the account's own order when its price has arrived (anyone may), and shows the fill.
import { ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Account } from "./account";
import { Borrow, BorrowWait } from "./borrow";
import { Fill, Holdings, type Lend, Loan, Market, binHoldings, explainError, readHoldings, readLoan, readMarket, reader } from "./chain";
import { BLEND } from "./chain";
import { Guard, Toast, gapLimit } from "./lib";
import { isClosed, marketNotice } from "./marketStatus";
import { BASKETS, PRODUCTS, type Product, lendFor } from "./products";
import { TokenProvider, tokenOf } from "./token";
import { OnboardWait, StartPanel, Trade, WaitPanel, notifyFill } from "./trade";
import { demoHoldings } from "./demoReads";
import { AutoBuy, AutoBuyWait, autoVault } from "./autoBuy";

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

/** `posted`: of `shares`, how many are collateral on Blend. */
export type ProductHolding = { p: Product; shares: bigint; posted: bigint; value: bigint };
export type ProductHoldings = { rows: ProductHolding[]; /** Owed to the products' Blend pool. */ debt: bigint;
  /** The account's deposits in the products' own USDC vaults, in dollars (7 decimals). */ vaults: { p: Product; value: bigint }[];
  /** Its liquidity in the products' pools: tokens and dollars, and their worth together. */ bins: { p: Product; x: bigint; y: bigint; value: bigint }[] };
const R12 = 1_000_000_000_000n;
/** What the account has on the products' Blend pool: tokens posted, by vault, and dollars owed. */
async function onProductsPool(address: string): Promise<{ posted: Map<string, bigint>; debt: bigint }> {
  const lends = PRODUCTS.map(lendFor).filter((l): l is Lend => !!l);
  const posted = new Map<string, bigint>();
  if (!lends.length) return { posted, debt: 0n };
  const pool = await reader(lends[0].pool);
  const pos = (await pool.get_positions({ address })).result as { collateral: unknown; liabilities: unknown };
  const collateral = new Map((pos.collateral as [number, bigint][]) ?? []);
  const owed = new Map((pos.liabilities as [number, bigint][]) ?? []).get(lends[0].usdcIndex) ?? 0n;
  const rate = async (asset: string) => (await pool.get_reserve({ asset })).result.data as { b_rate: bigint; d_rate: bigint };
  await Promise.all(lends.filter((l) => (collateral.get(l.index) ?? 0n) > 0n).map(async (l) => posted.set(l.token, (collateral.get(l.index)! * (await rate(l.token)).b_rate) / R12)));
  const debt = owed > 0n ? (owed * (await rate(lends[0].usdc ?? BLEND.usdc)).d_rate + R12 - 1n) / R12 : 0n;
  return { posted, debt };
}

/** What `address` holds of every product now: the tokens in the wallet and on Blend, their worth in
 * dollars (7 decimals) at each vault's price now, and what is owed against them. */
async function readProductHoldings(address: string): Promise<ProductHoldings> {
  // A Blend read that fails leaves the posted tokens out rather than hold up the wallet's.
  const pool = onProductsPool(address).catch(() => ({ posted: new Map<string, bigint>(), debt: 0n }));
  const demo = demoHoldings(address).catch((e) => { console.warn("demo balances read failed:", explainError(e)); return []; });
  const vaults: { p: Product; value: bigint }[] = [];
  const bins: ProductHoldings["bins"] = [];
  const rows = await Promise.all(PRODUCTS.map(async (p) => {
    const v = await reader(p.vault);
    const [blend, bal, lp, held] = await Promise.all([pool, v.balance({ id: address }), v.lp_value({ who: address }), binHoldings(address, p.vault).catch(() => undefined)]);
    const posted = blend.posted.get(p.vault) ?? 0n;
    if ((lp.result as bigint) > 0n) vaults.push({ p, value: lp.result as bigint });
    const shares: bigint = bal.result + posted;
    const inPool = !!held && (held.x > 0n || held.y > 0n);
    if (shares === 0n && !inPool) return null;
    const nav: bigint = (await v.nav_info()).result.nav;
    if (inPool) bins.push({ p, ...held, value: (held.x * nav) / 100_000_000n + held.y });
    if (shares === 0n) return null;
    return { p, shares, posted, value: (shares * nav) / 100_000_000n };
  }));
  vaults.sort((a, b) => PRODUCTS.indexOf(a.p) - PRODUCTS.indexOf(b.p));
  bins.sort((a, b) => PRODUCTS.indexOf(a.p) - PRODUCTS.indexOf(b.p));
  return { rows: [...rows.filter((r): r is ProductHolding => !!r), ...(await demo)], debt: (await pool).debt, vaults, bins };
}

/** A read begun before the page that shows it is there (the market's own read comes first). */
let early: { address: string; at: number; all: Promise<ProductHoldings> } | null = null;
export function readAhead(address: string) {
  if (early?.address === address && Date.now() - early.at < 10_000) return;
  early = { address, at: Date.now(), all: readProductHoldings(address) };
  early.all.catch(() => { early = null; });
}

/** The same, read every thirty seconds. Null until the first read is in. */
export function useProductHoldings(address: string | undefined): ProductHoldings | null {
  const [got, setGot] = useState<{ address: string; all: ProductHoldings } | null>(null);
  useEffect(() => {
    if (!address) return;
    let live = true;
    const load = async () => {
      const ahead = early;
      early = null;
      try {
        const all = await (ahead?.address === address && Date.now() - ahead.at < 10_000 ? ahead.all : readProductHoldings(address));
        if (live) setGot({ address, all });
      } catch (e) {
        console.warn("product balances read failed, keeping the last ones:", explainError(e));
      }
    };
    void load();
    const t = setInterval(load, 30_000);
    return () => { live = false; clearInterval(t); };
  }, [address]);
  return got && got.address === address ? got.all : null;
}

/** The account's loan against one product's token, read every twenty seconds. */
function useProductLoan(address: string | undefined, lend: Lend | null) {
  const [got, setGot] = useState<{ key: string; loan: Loan } | null>(null);
  const key = `${address}:${lend?.token}`;
  const reload = useCallback(async () => {
    if (!address || !lend) return;
    try {
      setGot({ key: `${address}:${lend.token}`, loan: await readLoan(address, lend) });
    } catch (e) {
      console.warn("loan read failed, keeping the last one:", explainError(e));
    }
  }, [address, lend]);
  useEffect(() => {
    void reload();
    const t = setInterval(reload, 20_000);
    return () => clearInterval(t);
  }, [reload]);
  return { loan: got && got.key === key ? got.loan : null, reload };
}

/** The account as this vault's trader: its orders, cancels and fills go to `vault`, not sMAG7's. */
export function trading(me: Account, vault: string): Account {
  return { ...me, send: (build) => me.send(async (w) => build({ ...w, vault: await w.at(vault) })), settle: () => me.settle(vault) };
}

export function ProductTrade(p: {
  product: Product;
  pm: Market | null;
  reload: () => Promise<Market | null>;
  /** Null until the index's market is read: the ticket waits as this product's own. */
  g: Guard | null;
  /** What the waiting ticket's button says (default: connecting). */
  wait?: string;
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
  const { product, pm, reload, g, me, now, toast, draft, setDraft, start, onChange, wait = "Connecting…" } = p;
  const token = useMemo(() => tokenOf(product), [product]);
  const lend = useMemo(() => lendFor(product), [product]);
  const { loan, reload: reloadLoan } = useProductLoan(me?.address, lend);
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
      {!pm || !g ? (
        me === null ? <StartPanel nav={0n} components={[]} amt={draft} setAmt={setDraft} wait={wait} start={start ?? <OnboardWait wait={wait} />} />
          : <>
            <WaitPanel nav={0n} components={[]} amt={draft} setAmt={setDraft} wait={wait} />
            {autoVault(product.vault) && <AutoBuyWait />}
            {lend && <BorrowWait symbol={lend.symbol} />}
          </>
      ) : mine ? (
        <>
          <Trade key={key} m={pm} g={g} me={mine} h={h} now={now} refresh={refresh} toast={toast} done={done} clearDone={() => setDone(null)} initial={draft} notice={notice} />
          {/* A standing order to buy this basket: ours only, where AutoBuy is deployed for it */}
          {me && autoVault(product.vault) && <AutoBuy me={me} vault={product.vault} symbol={product.symbol} now={now} toast={toast} onChange={refresh} />}
          {/* Borrow against this token on Blend: the card appears once there is some to post, or a loan */}
          {me && !h && lend && <BorrowWait symbol={lend.symbol} />}
          {me && h && lend && notice && <Borrow me={me} h={h} loan={loan} nav={pm.nav.nav} guard={{ code: isClosed(pm.nav) ? 4 : pm.nav.blocked_by, ...notice }}
            refresh={refresh} reload={reloadLoan} toast={toast} onDone={onChange} lend={lend} />}
        </>
      ) : me === undefined ? (
        <>
          <WaitPanel nav={pm.nav.nav} components={pm.components} amt={draft} setAmt={setDraft} wait="Connecting…" />
          {autoVault(product.vault) && <AutoBuyWait />}
          {lend && <BorrowWait symbol={lend.symbol} />}
        </>
      ) : (
        <StartPanel m={pm} notice={notice} amt={draft} setAmt={setDraft} start={start} />
      )}
    </TokenProvider>
  );
}
