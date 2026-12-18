# Standalone Orbit7 consumer

Copy this directory outside the repository. Install the tarball from the Orbit7 web build in this directory using Node 22.12+.

```sh
npm install --ignore-scripts --no-save /path/to/orbit7-sdk-0.3.1.tgz
npm start
```

The program pins one weighted vault's creator, ticker, address, targets and recipe. It compares the live registry, deployed code and trading parameters against the SDK's trusted deployment. It then reads a fresh verdict from the PriceGuard that vault was launched on (the 17 December 2026 guard, which compares two Chainlink sources; the sMAG7 market has since moved to a two-of-three guard) and applies its own stricter policy: a 1.50% maximum gap and a 180-second maximum confirmation age. During a guard hold, the quote becomes null. RPC failures and identity mismatches make the process exit unsuccessfully. No private key, wallet or database is used.

The separate fixtures report on an isolated scripted relay and a redeemed mock basket. Expect an expired confirmation and zero outstanding lots after the one-shot demo. Those addresses have no authority over this vault’s quotes. All reads target Stellar testnet. A reset can retire these addresses. Set `STELLAR_RPC_URL` to select another testnet RPC.

The repository's release check copies this project to a temporary directory and installs the exact package artifact there. This is a reference integration maintained by Orbit7. It does not demonstrate third-party adoption.
