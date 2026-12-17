// Read-only measurement: the page runs as a fresh, unfunded test key; every simulation that names it is
// rewritten to name a wallet that has (or has not) an open order. No transaction can be submitted.
const { chromium } = require('playwright');
const { Keypair, xdr, Address, contract } = require('@stellar/stellar-sdk');
const fs = require('fs');
const d = JSON.parse(fs.readFileSync('/home/user/orbit7-codex/deployments/testnet.json'));
const stress = JSON.parse(fs.readFileSync('/home/user/orbit7-codex/deployments/stress-testnet.json'));
(async () => {
  const v = await contract.Client.from({ contractId: d.contracts.vault, networkPassphrase: d.passphrase, rpcUrl: d.rpcUrl });
  let queue = [];
  const refreshQueue = async () => { try { queue = (await v.queue()).result; } catch {} };
  await refreshQueue();
  console.log('queue size', queue.length);
  const qt = setInterval(refreshQueue, 3000);
  const noOrder = (stress.wallets.map(w => typeof w === 'string' ? w : (w.address || w.public || w.pk))).find(a => a && !queue.includes(a));
  const browser = await chromium.launch();
  for (const mode of ['with-order', 'no-order']) {
    const kp = Keypair.random();
    const fakeG = kp.publicKey();
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
    await ctx.addInitScript(([s]) => { localStorage.setItem('orbit7.kind', 'key'); localStorage.setItem('orbit7.fee', s); }, [kp.secret()]);
    const page = await ctx.newPage();
    const calls = [];
    let errs = 0;
    page.on('pageerror', () => errs++);
    await page.route('https://soroban-testnet.stellar.org/**', async (route) => {
      const req = route.request();
      let body; try { body = JSON.parse(req.postData() || '{}'); } catch { return route.continue(); }
      if (body.method !== 'simulateTransaction') return route.continue();
      try {
        const env = xdr.TransactionEnvelope.fromXDR(body.params.transaction, 'base64');
        const target = mode === 'with-order' ? queue[queue.length - 1] : noOrder;
        let hit = false, fn = '?';
        const walk = (o, depth) => {
          if (!o || typeof o !== 'object' || depth > 12) return;
          for (const k of Object.keys(o)) {
            const val = o[k];
            if (/function_?name/i.test(k)) fn = String(val);
            if (val && typeof val === 'object' && val.type === 'scvAddress') {
              let g = ''; try { g = Address.fromScVal(val).toString(); } catch {}
              if (g === fakeG) { o[k] = new Address(target).toScVal(); hit = true; continue; }
            }
            walk(val, depth + 1);
          }
        };
        walk(env, 0);
        if (hit) { calls.push([Date.now(), fn]); body.params.transaction = env.toXDR('base64'); return route.continue({ postData: JSON.stringify(body) }); }
      } catch (e) { if (!globalThis.__e) { globalThis.__e = 1; console.log('route err', e.message); } }
      return route.continue();
    });
    await page.goto('http://localhost:4399/#market');
    await page.waitForTimeout(8000);
    const t0 = Date.now(); const before = calls.length;
    await page.waitForTimeout(30000);
    const win = calls.filter(([t]) => t >= t0);
    const by = {}; for (const [, f] of win) by[f] = (by[f] || 0) + 1;
    console.log(mode, 'target', mode === 'with-order' ? '(queue tail)' : noOrder, '| simulations naming the account in 30 s:', win.length, by, '| page errors', errs);
    console.log('  order card shown:', await page.$('.card.order') !== null);
    await ctx.close();
  }
  clearInterval(qt);
  await browser.close();
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
