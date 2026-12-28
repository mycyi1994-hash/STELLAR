// What one transaction can pay. Its fee field is 32 bits of stroops: 429.4967295 XLM for the
// inclusion fee and the resource fee together. The network prices new storage by how full its
// state is, and above its target that price has no ceiling. On testnet it passed the target on
// 22 Dec 2026, and that evening a new loan on Blend asked for more than the field holds
// (`npm run rent` reads the price now). The rule is the tools' own, so both send alike.
export { BID, MAX_FEE, offer, tooDear } from "../../tools/fee.mjs";
