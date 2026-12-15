# Run one price signer on a Linux host

Each operator chooses its own host, RPC endpoints and testnet signing account. Repeat these steps once per operator on three different hosts. The three private keys never need to meet. The [recording](../../deployments/quorum-live.json) uses throwaway accounts and cannot be used for ongoing service.

## Install

1. Install Node 22.12+ in /usr/bin or /usr/local/bin. Use systemd with LoadCredential support. Place a reviewed checkout in /opt/orbit7 and run `npm ci --ignore-scripts --omit=dev` there. The service runs with read-only access to those files.
2. Use the public [deployment procedure](../../docs/quorum.md#run-separate-operators-on-testnet) to deploy a fresh pair of relays and their guard using three public addresses. Compare the deployed code hashes with the local build and verify all public addresses with the other operators.
3. Install the **public** manifest and a local copy of the operator settings. Change `QUORUM_OPERATOR_PUBLIC` in the environment file to the testnet G-address belonging to this host. Endpoints can be customized. The signing key never goes in this file.

```sh
cd /opt/orbit7
sudo install -d -m 0755 /etc/orbit7-quorum
sudo install -m 0644 deployments/quorum-testnet.json /etc/orbit7-quorum/manifest.json
sudo install -m 0600 ops/quorum/operator.env.example /etc/orbit7-quorum/operator.env
sudoedit /etc/orbit7-quorum/operator.env
```

4. Have the operator's secret manager write that host's testnet seed into `/etc/orbit7-quorum/signing-key`, owned by root with mode `0600`. Use one line with the Stellar S-seed. Do not put key material in arguments, the checkout, or the operator environment file. The worker receives a private copy through systemd's `LoadCredential` mechanism. The health service receives no signing credential.
5. Validate and install the units. Use an account with test XLM for transaction fees. The systemd units expect the Node executable in `/usr/local/bin` or `/usr/bin`.

```sh
cd /opt/orbit7
systemd-analyze verify ops/quorum/*.service ops/quorum/*.timer
sudo install -m 0644 ops/quorum/*.service ops/quorum/*.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now orbit7-quorum.service orbit7-quorum-health.timer
```

## Health and maintenance

```sh
systemctl status orbit7-quorum.service orbit7-quorum-health.timer
sudo journalctl -u orbit7-quorum.service -u orbit7-quorum-health.service -n 100 --no-pager
sudo systemctl start orbit7-quorum-health.service
```

The read-only timer polls once per minute after an initial two minutes. Connect your monitoring to `orbit7-quorum-health.service` failures. Exit 2 means at least one source lacks a fresh confirmation or the local operator last voted more than 120 seconds ago. Exit 1 indicates RPC, configuration or verification failure. Closed markets and a legitimate price mismatch can coexist with healthy signers. Inspect `guard.reason` separately before using a price.

The worker handles SIGTERM by finishing the in-flight submission before stopping. Four consecutive incomplete cycles trigger a non-zero exit. The unit restarts it after 30 seconds. A sustained startup failure eventually hits systemd's start-rate limit. Resolve the configuration or funding problem before running `systemctl reset-failed orbit7-quorum` and starting again.

For rolling maintenance on one machine at a time, confirm both remaining signers are posting to both feeds. Stop the worker, update the pinned checkout and dependencies (or provision a replacement host), and restart. Confirm the local address appears in the fresh observations for both feeds before restarting the next operator. Never run two workers with the same signer at once. A change of signing identity requires a new relay/guard deployment, explicit migration of consumers and a fresh deployment manifest. Retire a worker and its timer with

```sh
sudo systemctl disable --now orbit7-quorum-health.timer orbit7-quorum.service
```

These units are for Stellar testnet. The temporary failover run used three child processes on one host. No system service, timer or persistent signing credentials were installed during the run.
