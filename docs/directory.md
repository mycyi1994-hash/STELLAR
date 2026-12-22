# Custom vault directory

Open **Studio → Factory → Vault directory** or use `#studio/factory/explore`. Filter by ticker, public creator address or vault ID. A ticker is unique only for its creator. Use **Show full addresses** on a checked vault to compare the creator and contract with the party who shared it.

- **Latest** reads up to 200 creation events from the most recent 10,000 testnet ledgers. Results are sorted by ledger, newest first. The list flags a full page and includes the recorded sAI demo even if its event has expired. Receipt links open the corresponding creation transaction in Stellar Expert.
- **Saved** keeps up to 50 bookmarks per wallet. Open a verified vault to save it. **Recent** keeps the last 12 checked vaults. Clearing this list leaves bookmarks intact.
- **Mine** appears for a connected wallet. It filters the current event page and local lists for launches by this address.
- Local lists use browser storage scoped by factory and account. Browsing without a connected account uses the guest list. Other browsers and devices do not receive the list. A blocked storage write shows a warning.

For a vault outside the event window, enter the creator and ticker under **Open an existing index** in Factory. Copy the link from the vault page. The fragment carries a public creator address and ticker, for example:

```text
#studio/factory/GACSSVLAYVNA3ZSZNYA3IQP7X53ENK5OVYXIQYW7SVJWQWY6SK2SVLWC/sAI
```

Opening a shared link is read-only. Orbit7 checks the creator and ticker, resolves them through the testnet registry, compares the factory and vault WASM hashes against the bundled deployment record, and validates the guard, dollar asset, weights and policy with the SDK. It repeats these checks against the displayed vault ID before every transaction from this screen. A new deployment checks the factory template before the creator signs. These checks rely on the connected testnet RPC. They attest neither to the creator's reputation nor to future returns. Testnet expiration and resets can invalidate a link.

### Import a basket

In Factory, select **JSON** to download the current allocation. Select **Import** to preview a compatible JSON file. Try [the sAI plan](factory-example.json) to see the three target weights. The editor validates the six expected fields, rejects extra fields, and applies the contract bounds. The input limit is 16 KB. **Replace draft** changes only editable settings. Launching on testnet requires a separate review and confirmation. The editor displays components in the standard seven-stock order and preserves each symbol's target weight.

### Checks

```sh
node --experimental-strip-types --test web/tests/directory.test.mjs
npm run e2e -w web -- directory.spec.ts studio.spec.ts
```

The browser tests block network access to verify local import, bookmark recovery and the response to unverifiable or malformed links. To check a live launch, open the sAI demo, save it, copy the link, reload, and open **Directory → Saved**. Verify that **Show full addresses** matches [the sample deployment](../deployments/factory-example-testnet.json).
