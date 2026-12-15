// Integer math for receipt balances. All asset amounts are seven-decimal stroops.
export type AssetInfo = {
  code: string;
  token: string;
  units: string;
  kind: string;
  synthetic: boolean;
  decimals: number;
  status: string;
  issuer?: string | null;
  admin?: string;
  allowRevocation?: boolean;
};
export type Reserve = {
  leg: { token: string; units: bigint; synthetic: boolean };
  held: bigint;
  required: bigint;
};
export type Balance = { rows: Reserve[]; supply: bigint; owned: bigint; available: bigint[] };
export type Trade = "issue" | "redeem";
export function validateBalances(items: AssetInfo[], b: Balance) {
  if (
    b.supply < 0n ||
    b.owned < 0n ||
    b.owned > b.supply ||
    b.rows.length !== items.length ||
    b.available.length !== items.length
  )
    throw Error("Inconsistent token supply. Refresh before continuing.");
  items.forEach((a, i) => {
    const r = b.rows[i];
    if (
      r.leg.token !== a.token ||
      r.leg.units !== BigInt(a.units) ||
      r.leg.synthetic ||
      a.synthetic ||
      a.decimals !== 7 ||
      r.leg.units <= 0n
    )
      throw Error("The reserve recipe differs from the approved assets.");
    if (r.required !== r.leg.units * b.supply || r.held < r.required)
      throw Error("Backing is insufficient or readings changed. Refresh before signing.");
  });
}
export function quote(items: AssetInfo[], b: Balance, raw: string, max: number, side: Trade) {
  validateBalances(items, b);
  if (!/^[1-9]\d{0,5}$/.test(raw) || Number(raw) > max) throw Error("Enter 1 to " + max + " whole lots.");
  const lots = BigInt(raw);
  if (side === "redeem" && lots > b.owned) throw Error("Your wallet holds " + b.owned + " receipts.");
  const assets = items.map((a, i) => {
    const qty = BigInt(a.units) * lots;
    if (a.status !== "active" && !(side === "redeem" && a.status === "exit-only"))
      throw Error(a.code + " has restricted transfers.");
    if (side === "issue" && b.available[i] < qty) throw Error("Not enough test " + a.code + ".");
    return { code: a.code, qty, after: b.available[i] + (side === "issue" ? -qty : qty) };
  });
  return { lots, assets, after: b.owned + (side === "issue" ? lots : -lots) };
}

export type Flags = { auth_revocable: boolean; auth_clawback_enabled: boolean; auth_required: boolean };
export type Line = {
  asset_code: string;
  asset_issuer: string;
  is_authorized: boolean;
  is_clawback_enabled?: boolean;
  balance: string;
  selling_liabilities: string;
  buying_liabilities: string;
  limit: string;
};
function stroops(n: string) {
  if (!/^\d{1,16}(\.\d{1,7})?$/.test(n)) throw Error("Invalid trustline amount.");
  const [i, f = ""] = n.split(".");
  return BigInt(i + f.padEnd(7, "0"));
}
export function checkIssuer(asset: AssetInfo, flags: Flags, lines: Line[] | null, side: Trade, lots: bigint) {
  if (
    !flags ||
    [flags.auth_clawback_enabled, flags.auth_revocable, flags.auth_required].some((v) => typeof v !== "boolean")
  )
    throw Error("Issuer flags unavailable.");
  if (side === "issue" && (flags.auth_clawback_enabled || (flags.auth_revocable && !asset.allowRevocation)))
    throw Error("Issuer permissions changed. Issuance blocked.");
  if (lines === null) return; // Smart accounts use the SAC authorization check instead.
  const line = lines.find((l) => l.asset_code === asset.code && l.asset_issuer === asset.issuer);
  if (!line || line.is_authorized !== true || (side === "issue" && line.is_clawback_enabled))
    throw Error("Missing or restricted USDC trustline.");
  const room =
    side === "issue"
      ? stroops(line.balance) - stroops(line.selling_liabilities)
      : stroops(line.limit) - stroops(line.balance) - stroops(line.buying_liabilities);
  if (room < lots * BigInt(asset.units)) throw Error("Insufficient spendable balance or receiving capacity.");
}
export type FeedHealth = {
  since: bigint;
  as_of: bigint;
  confirmed_at: bigint;
  active_minutes: bigint[];
  participants: number;
};
export function health(h: FeedHealth, max = 300) {
  if (
    h.as_of < h.since ||
    h.confirmed_at > h.as_of ||
    h.active_minutes.length !== 3 ||
    !Number.isSafeInteger(h.participants) ||
    h.participants < 0 ||
    h.participants > 7
  )
    throw Error("Invalid feed health.");
  const age = h.confirmed_at === 0n ? null : Number(h.as_of - h.confirmed_at);
  const minutes = Number(h.as_of / 60n - h.since / 60n + 1n);
  const workers = h.active_minutes.map((n, i) => {
    if (n < 0n || n > minutes) throw Error("Invalid activity counter.");
    return { signed: (h.participants & (1 << i)) !== 0, active: Number(n), rate: (Number(n) * 100) / minutes };
  });
  return { age, minutes, workers, ok: age !== null && age <= max && workers.filter((w) => w.signed).length >= 2 };
}
