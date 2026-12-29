// Earn → Borrow, the arithmetic: what a set of tokens lets an account owe on the lending pool, and
// what its requests are. Pure, so that the page and the tests share it.

/** A token the pool takes: what the account has of it in the wallet and posted (7 decimals), its price
 * (8 decimals) and the part of its worth that counts (7 decimals: 0.5 is 5,000,000). `priced` is false
 * while the pool's oracle has no price for the token: `price` is then the vault's last one, for showing
 * only. The token backs nothing, and the pool refuses a loan it is part of. */
export type Stake = { key: string; token: string; wallet: bigint; posted: bigint; price: bigint; cFactor: number; priced?: boolean };
export type Ask = { request_type: number; address: string; amount: bigint };

const P8 = 100_000_000n;
const D7 = 10_000_000n;
/** The part of the limit "Max" borrows: past it a small fall in price would put the loan up for sale. */
export const SAFE = 0.9;

export const worthOf = (s: Pick<Stake, "price">, amount: bigint) => (amount * s.price) / P8;

/** The most that can be owed against what is posted and, of the tokens picked, what is in the wallet.
 * A token the pool has no price for counts for nothing. */
export function limitOf(stakes: Stake[], picked: ReadonlySet<string>, lFactor: number): bigint {
  return stakes.reduce((a, s) => (s.priced === false ? a : a + (worthOf(s, s.posted + (picked.has(s.key) ? s.wallet : 0n)) * BigInt(s.cFactor) * BigInt(lFactor)) / (D7 * D7)), 0n);
}

/** The tokens of a loan that the pool has no price for now: what is posted and, of the tokens picked,
 * what is in the wallet. The pool prices all of an account's collateral before it lends, so while
 * there is one it refuses the loan, whatever the others are worth. */
export function unpriced(stakes: Stake[], picked: ReadonlySet<string>): Stake[] {
  return stakes.filter((s) => s.priced === false && (s.posted > 0n || (picked.has(s.key) && s.wallet > 0n)));
}

/** Why a new loan cannot be had for want of a price, in the words of the page's button, or null when
 * the pool has a price for everything the loan would rest on. `opens` is when the stock market opens
 * again, while it is shut. With nothing of the account's priced at all, the loan waits whatever is
 * picked. */
export function noPriceReason(stakes: Stake[], picked: ReadonlySet<string>, nameOf: (key: string) => string, opens: string | null): string | null {
  const blind = unpriced(stakes, picked);
  const mine = stakes.filter((s) => s.wallet > 0n || s.posted > 0n);
  const dark = mine.length > 0 && mine.every((s) => s.priced === false);
  if (!blind.length && !dark) return null;
  if (opens) return `Opens ${opens}`;
  if (blind.length === 1) return `No ${nameOf(blind[0].key)} price now`;
  return blind.length ? "Some have no price now" : "Waiting for a price";
}

/** How far the tokens can fall before the loan can be sold off, 0 to 1; null while nothing is owed. */
export function roomToFall(debt: bigint, limit: bigint): number | null {
  if (debt <= 0n) return null;
  return limit <= debt ? 0 : 1 - Number(debt) / Number(limit);
}

/** Post what is picked, then borrow. */
export function borrowAsks(stakes: Stake[], picked: ReadonlySet<string>, dollar: string, amount: bigint): Ask[] {
  return [
    ...stakes.filter((s) => picked.has(s.key) && s.wallet > 0n).map((s) => ({ request_type: 2, address: s.token, amount: s.wallet })),
    { request_type: 4, address: dollar, amount },
  ];
}

/**
 * Pay back, and with all of it take every token home. The debt grows every second, so paying "all"
 * offers a little over and the pool gives back the rest; the same for the tokens, whose interest is
 * also still running.
 */
export function repayAsks(stakes: Stake[], dollar: string, debt: bigint, amount: bigint, all: boolean): Ask[] {
  const out: Ask[] = [];
  if (all ? debt > 0n : amount > 0n) out.push({ request_type: 5, address: dollar, amount: all ? debt + debt / 1000n + 1n : amount });
  if (all) for (const s of stakes) if (s.posted > 0n) out.push({ request_type: 3, address: s.token, amount: s.posted + s.posted / 1000n + 1n });
  return out;
}
