// Earn's first page: the three ways to earn, as three equal cards. A card says what goes in, what it
// earns and what of it is one's own, and opens its page. The vaults, one a token, are one card: the
// token is chosen on the vault's page.
import { ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import { CircleDollarSign } from "lucide-react";
import { LEVELS, blocksFrom } from "./bins";
import { CASH, useLent } from "./lend";
import { POOL_FEE } from "./liquidity";
import { aprText } from "./portfolioModel";
import type { Account } from "./account";
import { DEPLOY, Holdings, Market, explainError, readHoldings, reader, usd7 } from "./chain";
import type { Toast } from "./lib";
import { PoolTab, VaultWait } from "./pool";
import { PRODUCTS, type Product } from "./products";
import { trading, useProductMarket } from "./productTrade";
import { Logo } from "./viz";

/** sMAG7's vault's page key, beside the products' own. */
export const MAIN_KEY = "MAG7";
const VAULT_FEE = `${(DEPLOY.config.fee_bps / 100).toFixed(2)}%`;
/** Under a cent is not a deposit: an emptied one leaves slivers. */
const DUST = 100_000n;

/** The account's part of each product's vault, by page key, read every thirty seconds. */
function useVaultParts(address: string | undefined): Record<string, bigint> {
  const [got, setGot] = useState<{ address: string; mine: Record<string, bigint> } | null>(null);
  useEffect(() => {
    if (!address) return;
    let live = true;
    const load = async () => {
      const all = await Promise.all(PRODUCTS.map(async (p) => {
        try {
          return [p.key, (await (await reader(p.vault)).lp_value({ who: address })).result as bigint] as const;
        } catch (e) {
          console.warn(`${p.symbol} vault read failed:`, explainError(e));
          return null;
        }
      }));
      if (live) setGot((was) => ({ address, mine: { ...(was?.address === address ? was.mine : {}), ...Object.fromEntries(all.filter((x) => !!x)) } }));
    };
    void load();
    const t = setInterval(load, 30_000);
    return () => { live = false; clearInterval(t); };
  }, [address]);
  return got && got.address === address ? got.mine : {};
}

/* ---------- the three drawings ---------- */
/** Dollars that grow: three stacks of coins, each taller than the last. */
function LendArt() {
  return (
    <svg viewBox="0 0 240 110" aria-hidden>
      {[2, 4, 6].map((n, s) => Array.from({ length: n }, (_, i) => {
        const x = 52 + s * 68, y = 92 - i * 12;
        return <g key={`${s}-${i}`} className={s === 2 && i === n - 1 ? "hot" : ""}><path d={`M${x - 26},${y}v8a26,8 0 0 0 52,0v-8`} /><ellipse cx={x} cy={y} rx={26} ry={8} /></g>;
      }))}
    </svg>
  );
}
/** Blocks stacked around a price: dollars under it, the token over it. */
function LiquidityArt() {
  const cols = blocksFrom("curve", 6);
  return (
    <svg viewBox="0 0 240 110" aria-hidden>
      {cols.map((v, i) => Array.from({ length: Math.max(1, Math.round((v / LEVELS) * 7)) }, (_, r) => (
        <rect key={`${i}-${r}`} className={i < 6 ? "ink" : "hot"} x={12 + i * 18 + (i >= 6 ? 4 : 0)} y={92 - r * 13} width={14} height={10} rx={3} />
      )))}
    </svg>
  );
}
/** The tokens whose trades a vault takes the other side of. */
function VaultArt() {
  return (
    <span className="ev-logos" aria-hidden>
      <img alt="" src="./smag7.svg" width={72} height={72} />
      {["NVDA", "AAPL", "TSLA", "MSFT", "GOOGL", "AMZN"].map((x) => <Logo key={x} sym={x} size={38} />)}
    </span>
  );
}

const Usdc = () => <span className="logo" style={{ width: 26, height: 26 }}><CircleDollarSign size={16} /></span>;

/** One way to earn. All of the card is the way in; the button is where the eye looks for it. */
function Way({ href, art, name, goes, coin, earns, per, mine }: { href: string; art: ReactNode; name: string; goes: string; coin: ReactNode; earns: ReactNode; per: string; mine: bigint | null | undefined }) {
  const has = !!mine && mine >= DUST;
  return (
    <a className="ev-card" href={href} aria-label={`${name}. Deposit ${goes}${has ? `. Yours: ${usd7(mine)}` : ""}`}>
      <span className="ev-art">{art}</span>
      <span className="ev-name"><h2>{name}</h2>{has && <span className="ev-mine">Yours <b>{usd7(mine)}</b></span>}</span>
      <span className="ev-goes">{coin}<b>{goes}</b></span>
      <span className="ev-earns"><b>{earns}</b> {per}</span>
      <span className="ev-go">Deposit</span>
    </a>
  );
}

export function EarnHub({ m, h, me }: { /** sMAG7's market; null until its first read. */ m: Market | null; h: Holdings | null; me: Account | null }) {
  const { lent } = useLent(me?.address);
  const parts = useVaultParts(me?.address);
  const bins = h?.bins && m ? (h.bins.x * m.nav.nav) / 100_000_000n + h.bins.y : null;
  const main = h?.lpValue ?? 0n;
  const vaults = Object.values(parts).reduce((a, b) => a + b, main);
  // The card opens the vault one has a deposit in; with none, sMAG7's.
  const at = main >= DUST ? MAIN_KEY : PRODUCTS.find((p) => (parts[p.key] ?? 0n) >= DUST)?.key ?? MAIN_KEY;
  return (
    <div className="eh">
      <header className="pl-head"><h1>Earn</h1></header>
      <div className="ev">
        {CASH && <Way href="#pool/lend" art={<LendArt />} name="Lend" goes="USDC" coin={<Usdc />} earns={lent ? aprText(lent.apr) : <span className="sk" />} per="a year" mine={lent?.mine} />}
        <Way href="#pool/liquidity" art={<LiquidityArt />} name="Liquidity" goes="sMAG7 + USDC" coin={<span className="eh-pair"><img alt="" width={26} height={26} src="./smag7.svg" /><Usdc /></span>} earns={POOL_FEE} per="a swap" mine={bins} />
        <Way href={`#pool/vault/${at}`} art={<VaultArt />} name="Vault" goes="USDC" coin={<Usdc />} earns={VAULT_FEE} per="a trade" mine={vaults} />
      </div>
    </div>
  );
}

/** A product's own USDC vault: the same page as sMAG7's, on that product's vault. */
export function ProductVault(p: { product: Product; me: Account | null; now: number; toast: (t: Toast) => void; start: ReactNode; onChange: () => void }) {
  const { product, me, now, toast, start, onChange } = p;
  const { pm, reload } = useProductMarket(product);
  const mine = useMemo(() => (me ? trading(me, product.vault) : null), [me, product.vault]);
  const [got, setGot] = useState<{ key: string; h: Holdings } | null>(null);
  const key = `${me?.address}:${product.vault}`;
  const load = useCallback(async () => {
    if (!me) return;
    try {
      setGot({ key: `${me.address}:${product.vault}`, h: await readHoldings(me.address, product.vault) });
    } catch (e) {
      console.warn("balance read failed, keeping the last one:", explainError(e));
    }
  }, [me, product.vault]);
  useEffect(() => {
    void load();
    const t = setInterval(load, 15_000);
    return () => clearInterval(t);
  }, [load]);
  const refresh = useCallback(async () => { await Promise.all([load(), reload()]); onChange(); }, [load, reload, onChange]);
  if (!pm) return <VaultWait symbol={product.symbol} />;
  return <PoolTab m={pm} me={mine} h={got && got.key === key ? got.h : null} now={now} refresh={refresh} toast={toast} onChange={onChange} start={start} symbol={product.symbol} />;
}
