// Pure check of a Studio factory record against the market deployment. No network.
// A factory pins its guard and dollar token at deployment, so a record whose pins differ from
// deployments/testnet.json points every Studio launch and vault check at retired contracts.
export function recordProblems(record, deployment) {
  const problems = [];
  if (record?.network !== "testnet" || deployment?.network !== "testnet") problems.push("network is not testnet");
  if (record?.guard !== deployment?.contracts?.guard)
    problems.push(`guard ${record?.guard} differs from the market guard ${deployment?.contracts?.guard}`);
  if (record?.usd !== deployment?.contracts?.usd)
    problems.push(`usd ${record?.usd} differs from the market dollar ${deployment?.contracts?.usd}`);
  for (const key of ["factoryHash", "vaultHash"])
    if (!/^[0-9a-f]{64}$/.test(record?.[key] ?? "")) problems.push(key + " is not a SHA-256 digest");
  return problems;
}
