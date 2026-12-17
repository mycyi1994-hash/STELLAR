import type { Holdings, Pool } from "./chain";

// lp_withdraw requires claims <= remaining equity * cap / 10,000.
// Round required equity up and never offer more than the holder's share.
export function exitLimit(p: Pick<Pool, "liability" | "lp_equity">, h: Pick<Holdings, "lpValue">, capBps: number) {
  if (capBps <= 0 || p.lp_equity <= 0n || h.lpValue <= 0n) return 0n;
  const cap = BigInt(capBps);
  const room = p.lp_equity - (p.liability * 10000n + cap - 1n) / cap;
  return room < 0n ? 0n : room < h.lpValue ? room : h.lpValue;
}
