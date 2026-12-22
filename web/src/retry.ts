// The public RPC answers 429 when many readers share one address. Wait and ask again, twice.
type Failed = { response?: { status?: number; config?: unknown }; config?: unknown };

export function retry429<T>(again: (config: unknown) => Promise<T>, wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))) {
  return async (error: Failed): Promise<T> => {
    const config = error?.config ?? error?.response?.config;
    if (error?.response?.status !== 429 || !config) throw error;
    let last: Failed = error;
    for (const ms of [600, 1500]) {
      await wait(ms);
      try {
        return await again(config);
      } catch (e) {
        last = e as Failed;
        if (last?.response?.status !== 429) throw e;
      }
    }
    throw last;
  };
}
