// Which token a trade panel is for. The ticket, the order card and the fill card are the same for
// every vault; this says which vault they talk to and what its token is called.
import { ReactNode, createContext, useContext } from "react";
import { C } from "./chain";
import { Badge } from "./viz";
import { BASKETS } from "./products";

export type Token = {
  symbol: string;
  vault: string;
  /** sMAG7: the one token the sMAG7 / USDC pool also trades. */
  main: boolean;
  icon: (size: number) => ReactNode;
};

export const MAIN: Token = { symbol: "sMAG7", vault: C.vault, main: true, icon: (size) => <img alt="" width={size} src="./smag7.svg" /> };
/** A product's token: its page's key is what the badge is drawn from (the ticker, or the basket's name). */
export const tokenOf = (p: { symbol: string; vault: string; key: string }): Token => ({ symbol: p.symbol, vault: p.vault, main: false, icon: (size) => <Badge sym={p.key} size={BASKETS.some((b) => b.key === p.key) ? Math.round(size * 1.3) : size} /> });

const Ctx = createContext<Token>(MAIN);
export const TokenProvider = Ctx.Provider;
export const useToken = () => useContext(Ctx);
