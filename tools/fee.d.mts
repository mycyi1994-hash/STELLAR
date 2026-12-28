export const MAX_FEE: bigint;
export const BID: string;
export function offer(simulated: bigint): bigint;
export function tooDear(message: unknown): string | null;
export function rentPerKb(settings: { size: bigint; target: bigint; low: bigint; high: bigint; growth: bigint }): bigint;
export function rentFor(bytes: bigint, ledgers: bigint, perKb: bigint, denominator: bigint): bigint;
