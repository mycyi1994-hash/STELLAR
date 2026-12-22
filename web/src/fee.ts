// What one transaction can pay. Its fee field is 32 bits of stroops: 429.4967295 XLM for the
// inclusion fee and the resource fee together. The network prices new storage by how full its
// state is, and above its target that price has no ceiling. On testnet it passed the target on
// 22 Dec 2026, and that evening a new loan on Blend asked for more than the field holds
// (`npm run rent` reads the price now).

export const MAX_FEE = 4_294_967_295n;
/** Kept under the limit for the inclusion fee: 1 XLM, where ours is 0.1 at most. */
const INCLUSION = 10_000_000n;

/**
 * The resource fee to offer for a simulated one: half as much again, and what is unused comes
 * back. When that margin no longer fits the fee field it shrinks to what does. A simulated fee
 * that does not fit by itself goes as it is, and the SDK refuses to build the transaction.
 */
export function offer(simulated: bigint): bigint {
  const room = MAX_FEE - INCLUSION;
  const wanted = (simulated * 3n) / 2n;
  if (wanted <= room) return wanted;
  return simulated <= room ? room : simulated;
}

/** That refusal as a sentence for the person who pressed the button; null for any other error. */
export function tooDear(message: string): string | null {
  const m = /exceeds the maximum uint32 value[\s\S]*?Got (\d+)/.exec(message);
  if (!m) return null;
  return `Testnet asks ${Math.ceil(Number(m[1]) / 1e7)} XLM to store this. One transaction can pay 429 at most, so nothing was sent.`;
}
