# SDK release and independent consumer

The web app's API tab downloads a local tarball built from `sdk/`. The independent Node client under [examples/integrator](../examples/integrator/README.md) consumes the installed package over Stellar testnet. The demonstration runs in a temporary project outside the Orbit7 tree so workspace module resolution cannot silently replace the artifact. It is maintained by Orbit7.

## Build a candidate

From the repository root with Node 22.12+ and npm, install dependencies once. The release check runs deterministic tests, rebuilds the package twice and requires identical SHA-256 digests and an exact allowlist of distributable files. It runs npm's offline publish simulation on that tarball, installs the tarball in the temporary project with lifecycle scripts disabled, compiles the consumer's strict TypeScript usage, and checks that ESM resolved into that project's own node_modules.

```sh
npm ci
npm --prefix sdk run release:check
```

Add `-- --live` to run read-only testnet checks from the clean install. This checks the sAI vault, the original price guard, a separate scripted quorum fixture and a redeemed mock basket. The public market can be closed, so the consumer permits a held quote and prints null. It exits unsuccessfully on deployment identity mismatch, unavailable dependencies or RPC failure. No identity, signer, admin role or funded account is used.

```sh
npm --prefix sdk run release:check -- --live
(cd sdk/dist-release && sha256sum -c orbit7-sdk-0.4.0.tgz.sha256)
npm run build
cmp sdk/dist-release/orbit7-sdk-0.4.0.tgz web/dist/orbit7-sdk-0.4.0.tgz
```

The install may fetch public dependencies from the npm registry. Only the publish simulation is forced offline. Generated tarballs stay out of Git. Use the same source revision, Node, npm and TypeScript versions when comparing builds. The web artifact and verified tarball should be compared on the same machine. The SDK pins its direct dependency. This check makes no claim that future installations will resolve identical transitive dependencies.

## Registry status

These commands stop at a verified tarball. They never publish a version, request a token, update registry settings or enroll an npm organization. A dry run verifies the tarball and metadata locally. It cannot confirm ownership of the `@orbit7` scope or availability of this version on npm. Before a public release, the maintainer needs to confirm control of that namespace, inspect the exact candidate and use an authorized publisher for the registry.

## Read model

See the [SDK documentation](../sdk/README.md) for deployment pins, units, and query boundaries. The API's verified factory reads compare local deployment expectations and on-chain code returned by the selected Soroban RPC. The signing policy, stock-issuer approval, legal rights and access to external services are separate from that comparison.
