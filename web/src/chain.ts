import { contract, rpc } from "@stellar/stellar-sdk";
import * as freighter from "@stellar/freighter-api";
import deploy from "./deploy.json";

export const DEPLOY = deploy;
export const server = new rpc.Server(deploy.rpcUrl);

export type NavInfo = {
  nav: bigint;
  oldest_source_time: bigint;
  oldest_check: bigint;
  stretch_open: bigint;
  fresh: boolean;
  state: number;
  next_open: bigint;
  closes_at: bigint;
  tradable: boolean;
};
export type Component = {
  symbol: string;
  units: bigint;
  price: bigint;
  value: bigint;
  weight_bps: number;
  source_time: bigint;
};
export type Pool = {
  assets: bigint;
  liability: bigint;
  lp_equity: bigint;
  supply: bigint;
  lp_supply: bigint;
  exposure_bps: bigint;
  paused: boolean;
  last_rebalance: bigint;
};

// Contract error codes (contracts/index/src/lib.rs, contracts/sep41, contracts/test-usd).
const VAULT_ERRORS: Record<number, string> = {
  2: "The index has not started yet.",
  4: "The US market feeds are closed. Trading reopens at the time shown above.",
  5: "Waiting for the relayer to confirm this session's prices. Try again in a minute.",
  6: "New buys are paused. Selling still works.",
  7: "Enter an amount.",
  8: "That is above the 1,000 per-trade limit. Split it into smaller trades.",
  9: "The price moved. Check the new quote and try again.",
  10: "The pool cannot take that much exposure right now. Try a smaller amount.",
  11: "The pool is short. Buys are off and sellers get a fair share of the pool.",
  12: "You do not have that many LP shares.",
  102: "Not enough balance.",
};

export function explainError(e: unknown): string {
  const msg = String((e as Error)?.message ?? e);
  const m = msg.match(/Error\(Contract, #(\d+)\)/);
  if (m) {
    const code = Number(m[1]);
    if (msg.includes(deploy.usd) && code === 1) return "You already used the faucet today.";
    return VAULT_ERRORS[code] ?? `Contract error #${code}.`;
  }
  if (/User declined|rejected/i.test(msg)) return "You cancelled in Freighter.";
  if (/not found|Account not found/i.test(msg)) return "This account is not on testnet yet. Fund it first.";
  return msg.length > 160 ? msg.slice(0, 160) + "…" : msg;
}

let readClients: { vault?: contract.Client; usd?: contract.Client } = {};

async function client(id: string, publicKey?: string): Promise<contract.Client> {
  return contract.Client.from({
    contractId: id,
    networkPassphrase: deploy.networkPassphrase,
    rpcUrl: deploy.rpcUrl,
    publicKey,
    signTransaction: publicKey
      ? async (xdr: string) => {
          const r = await freighter.signTransaction(xdr, { networkPassphrase: deploy.networkPassphrase, address: publicKey });
          if (r.error) throw new Error(r.error.message ?? String(r.error));
          return { signedTxXdr: r.signedTxXdr, signerAddress: r.signerAddress };
        }
      : undefined,
  });
}

async function vaultRead() {
  readClients.vault ??= await client(deploy.vault);
  return readClients.vault as any;
}
async function usdRead() {
  readClients.usd ??= await client(deploy.usd);
  return readClients.usd as any;
}

export async function readIndex(): Promise<{ nav: NavInfo; components: Component[]; pool: Pool }> {
  const v = await vaultRead();
  const [nav, components, pool] = await Promise.all([v.nav_info(), v.components(), v.pool()]);
  return { nav: nav.result, components: components.result, pool: pool.result };
}

export async function readUser(addr: string) {
  const v = await vaultRead();
  const u = await usdRead();
  const [usd, smag, lp, lpValue, wait] = await Promise.all([
    u.balance({ id: addr }),
    v.balance({ id: addr }),
    v.lp_balance({ who: addr }),
    v.lp_value({ who: addr }),
    u.faucet_wait({ who: addr }),
  ]);
  return {
    usd: usd.result as bigint,
    smag: smag.result as bigint,
    lp: lp.result as bigint,
    lpValue: lpValue.result as bigint,
    faucetWait: wait.result as bigint,
  };
}

export async function quoteBuy(usd: bigint): Promise<bigint> {
  return (await (await vaultRead()).quote_buy({ usd_in: usd })).result;
}
export async function quoteSell(shares: bigint): Promise<bigint> {
  return (await (await vaultRead()).quote_sell({ shares })).result;
}

export async function accountExists(addr: string): Promise<boolean> {
  try {
    await server.getAccount(addr);
    return true;
  } catch {
    return false;
  }
}

export async function fundWithFriendbot(addr: string) {
  const r = await fetch(`${deploy.friendbot}/?addr=${encodeURIComponent(addr)}`);
  if (!r.ok && r.status !== 400) throw new Error(`Friendbot answered ${r.status}`);
}

export async function connect(): Promise<string> {
  const c = await freighter.isConnected();
  if (!c.isConnected) throw new Error("Freighter is not installed. Get it at freighter.app, then reload.");
  const r = await freighter.requestAccess();
  if (r.error) throw new Error(r.error.message ?? "Freighter refused access.");
  const net = await freighter.getNetworkDetails();
  if (!net.error && net.networkPassphrase !== deploy.networkPassphrase) {
    throw new Error("Switch Freighter to Testnet (Settings → Network), then connect again.");
  }
  return r.address;
}

export type Sent = { hash: string; result: unknown };

async function send(id: string, who: string, method: string, args: Record<string, unknown>): Promise<Sent> {
  const c = (await client(id, who)) as any;
  const tx = await c[method](args);
  const sent = await tx.signAndSend();
  const hash = sent.sendTransactionResponse?.hash ?? sent.getTransactionResponse?.txHash ?? "";
  return { hash, result: sent.result };
}

export const actions = {
  faucet: (who: string) => send(deploy.usd, who, "faucet", { to: who }),
  buy: (who: string, usd: bigint, minShares: bigint) => send(deploy.vault, who, "buy", { user: who, usd_in: usd, min_shares: minShares }),
  sell: (who: string, shares: bigint, minUsd: bigint) => send(deploy.vault, who, "sell", { user: who, shares, min_usd: minUsd }),
  lpDeposit: (who: string, usd: bigint) => send(deploy.vault, who, "lp_deposit", { user: who, usd_in: usd }),
  lpWithdraw: (who: string, lp: bigint) => send(deploy.vault, who, "lp_withdraw", { user: who, lp_shares: lp }),
};

// ---- formatting ---------------------------------------------------------------------------------

export const D7 = 10_000_000n;
export const P8 = 100_000_000n;

export function fmt(v: bigint, decimals: number, shown = 2): string {
  const neg = v < 0n;
  const a = neg ? -v : v;
  const base = 10n ** BigInt(decimals);
  const whole = a / base;
  const frac = (a % base).toString().padStart(decimals, "0").slice(0, shown);
  const w = whole.toLocaleString("en-US");
  return (neg ? "-" : "") + (shown > 0 ? `${w}.${frac}` : w);
}

export function parse7(s: string): bigint {
  const t = s.trim().replace(/,/g, "");
  if (!/^\d*(\.\d{0,7})?$/.test(t) || t === "" || t === ".") return 0n;
  const [w, f = ""] = t.split(".");
  return BigInt(w || "0") * D7 + BigInt((f + "0000000").slice(0, 7));
}

export const STATE_LABEL = ["Open", "Weekend", "Holiday", "Early close", "Closed"];

export const NAMES: Record<string, string> = {
  AAPL: "Apple",
  MSFT: "Microsoft",
  NVDA: "NVIDIA",
  AMZN: "Amazon",
  META: "Meta",
  TSLA: "Tesla",
  GOOGL: "Alphabet",
};

export const BASE_FEEDS: Record<string, string> = {
  AAPL: "0x787f13dEa48Db0897CbCDD985de77809D837F988",
  MSFT: "0xeB10A6c9aa7E537aEd766C08c35Dae35B321b18c",
  NVDA: "0x04689a41629776563E6822F76f2e57D148d28513",
  AMZN: "0x06A8E4b3aBB3B7543d8396FB2B763d22820cB295",
  META: "0x6526aE6797A76123638b863AeE4dD27Ba4E4b27D",
  TSLA: "0xFaf869185383a24F8cb00e27BdA6b63B9905DCb4",
  GOOGL: "0x5bF49E0ffA937CE2FfF033c739aD7C634c4D34F2",
};
