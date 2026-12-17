# External asset pilot on Stellar testnet

One whole receipt in [this basket](https://stellar.expert/explorer/testnet/contract/CANGSPUJ2DYNSEXFLYVFWZSDDT3AWMOCWK443RC3UBOJKPJWUYITC4BI) redeems for **0.25 test USDC and 0.125 test XLM**. The holder receives the original assets back in kind. The test uses the [published Circle testnet issuer](https://developers.circle.com/stablecoins/usdc-contract-addresses) and Stellar's native test asset. No equity issuer, stock transfer, or claim on an off-chain security is involved.

## Recorded trial

A fresh account used Friendbot XLM to [obtain 5 test USDC](https://stellar.expert/explorer/testnet/tx/238c93d28ab0f5ec84a9632d13f7d589364246e01e1c2d071d50033a84bb2213) on Stellar's DEX. It [deployed the basket](https://stellar.expert/explorer/testnet/tx/3e660490daa7c90ddff4a2e8afb914e6337e2c7b6106641a4908c7bccec3f7bf) with the same optimized code as the prior [mock asset experiment](backing.md).

| Confirmed operation | Ledger | Lots outstanding | Basket USDC | Basket XLM | Holder USDC |
| --- | ---: | ---: | ---: | ---: | ---: |
| [Issue 8](https://stellar.expert/explorer/testnet/tx/89474578866d163faf0551fac333d1854e4cb71d2b27a55ae491b3ba5bee332c) | 6292106 | 8 | 2 | 1 | 3 |
| [Redeem 3](https://stellar.expert/explorer/testnet/tx/7a6cb96073c61c1c09c777d2c3281282275dc2309784e3cb93e9e1404f532317) | 6292107 | 5 | 1.25 | 0.625 | 3.75 |
| [Redeem 5](https://stellar.expert/explorer/testnet/tx/65f40eef8ec3981e0f15edf2db3f0d8d9b146fd32c1960d2c1b354433fb46811) | 6292108 | 0 | 0 | 0 | 5 |

The [record](../deployments/issuer-testnet.json) contains snapshots taken immediately after each transaction. Later activity may change current reserves. XLM transfers in the table exclude the transaction fees paid separately by the account.

## Reproduce

Run from the repository root after `npm ci`. The first three commands work without network access. The fourth performs read-only RPC checks while the ledger history remains available.

```sh
node --test tools/issuer.test.mjs
node tools/issuer.mjs
node tools/issuer-check.mjs
node tools/issuer-check.mjs --rpc
```

The RPC checker compares the contract code and ingredient list, validates the method and holder, and checks mint or burn, exchange and both transfer events for each transaction. This ties the token amounts to the recorded transactions. It does not attest to issuer reserves or future transfer eligibility.

Simulate a fresh deposit for a public testnet address with an authorized USDC trustline. The preview never signs or broadcasts. This example uses the public address from the recorded run.

```sh
node tools/issuer-preview.mjs issue 1 GAO2XARR6R75JBRGNSEPVU3LD73WISU2RQLJUOOB54HSPYCPIEKITPQ2
```

A new trial needs the pinned Rust toolchain, Stellar CLI 30.0.1 with its optimizer, Friendbot, the testnet DEX, Horizon and RPC. This signs testnet transactions with a new disposable key held only in memory. The script writes a fresh file under `target/`. The deployed contract referenced by Studio is unchanged.

```sh
stellar contract build --locked --package orbit7-backing --optimize=true
node tools/issuer.mjs --send
# Replace CONTRACT_ID with the value printed by the trial.
node tools/issuer-check.mjs target/issuer-CONTRACT_ID.json --rpc
```

## Use the adapter

The [Node adapter](../tools/issuer-adapter.mjs) accepts a funded classic G account and an optional Stellar SDK signer callback. It only targets Stellar testnet. A reviewer controls the [registry](../deployments/issuer-registry.json) and the chosen basket address. Load those from trusted application configuration. A token symbol supplied by a user cannot establish the issuer.

```js
import { issuerAdapter } from "./tools/issuer-adapter.mjs";
import proof from "./deployments/issuer-testnet.json" with { type: "json" };

const adapter = issuerAdapter({ basketId: proof.contract });
const { checked, tx } = await adapter.prepare({
  holder: walletPublicKey,
  lots: 2n,
  action: "redeem",
  signTransaction: walletSignTransaction,
});
// Review the actual transaction with the holder before calling tx.signAndSend().
console.log(checked.policy);
```

`inspect` reads the basket's WASM hash, immutable recipe, supply, reserves and holder balance. It checks each token's identity and the issuer restrictions below. `prepare` runs those checks again and simulates the full transfer. A native balance includes XLM that may be reserved, so only simulation determines whether a native transfer can proceed. A changed state may still block a transaction after simulation.

| Registry kind | Required identity and transfer checks |
| --- | --- |
| `classic` | Match the Stellar Asset Contract derived from the approved code, issuer and testnet passphrase. Match the actual SAC administrator. Require the issuer account, an authorized holder trustline and on-chain authorization for both parties. Subtract outstanding offer liabilities from spending or receiving capacity. |
| `native` | Match the testnet XLM asset contract, its native symbol and seven decimals. XLM has no issuer. The recorded eligibility flag for XLM indicates there was no issuer gate. |
| `sep41` | Pin the contract ID, WASM hash, exact symbol, decimals and `admin()` address. Set `issuer` to this admin and `authorization` to `authorized` if `authorized({id})` is available, or `simulate` for contracts enforcing transfers in their own code. A missing policy flag is reported as unknown. This route is covered by registry tests. The recorded trial used the other two routes. |

The adapter permits whole lots up to the registry limit. `active` allows both actions, `exit-only` allows redemption, and `blocked` rejects both. New deposits of clawback-enabled assets are refused. Revocable issuers require explicit `allowRevocation`. USDC's testnet issuer had revocation enabled during this trial. A future freeze of any leg can stop in-kind redemption of the entire basket.

**Scope of enforcement.** The allowlist, issuer flags and lot cap are adapter checks. Direct contract callers can bypass these application checks. The [basket](../contracts/backing/src/lib.rs) itself enforces holder authorization, exact transfers, whole receipts and sufficient reserves. If the asset recipe changes, deploy a separate basket and review the address and registry together. A real securities integration would need its own issuer agreement, transfer and custody controls.
