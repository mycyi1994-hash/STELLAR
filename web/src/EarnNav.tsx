// Earn has two products. This is the switch between them, at the top of both pages.
const PRODUCTS = [
  { id: "vault", label: "USDC vault", hash: "#pool" },
  { id: "liquidity", label: "sMAG7 / USDC pool", hash: "#pool/liquidity" },
] as const;

export function EarnNav({ at }: { at: (typeof PRODUCTS)[number]["id"] }) {
  return (
    <nav className="earn-nav" aria-label="Earn">
      {PRODUCTS.map((p) => (
        <a key={p.id} href={p.hash} className={p.id === at ? "on" : ""} aria-current={p.id === at ? "page" : undefined}>{p.label}</a>
      ))}
    </nav>
  );
}
