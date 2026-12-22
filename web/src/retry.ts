// The public RPC turns a burst away in two ways: HTTP 429 when many readers share one address, and
// an answer that says "preflight queue full; retry later" (-32004). Wait and ask again, twice.
type Answer = { status?: number; config?: unknown; data?: { error?: { code?: number } } };
type Failed = { response?: Answer; config?: unknown };

export const busy = (answer?: Answer) => answer?.status === 429 || answer?.data?.error?.code === -32004;

/** What an RPC client does with an answer, and with a failure: a busy one is asked again. */
export function patient<T extends Answer>(again: (config: unknown) => Promise<T>, wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))) {
  // `last` gives back the latest busy outcome as it came: an answer, or a failure thrown again.
  const ask = async (config: unknown, last: () => T): Promise<T> => {
    for (const ms of [600, 1500]) {
      await wait(ms);
      try {
        const answer = await again(config);
        if (!busy(answer)) return answer;
        last = () => answer;
      } catch (e) {
        if (!busy((e as Failed)?.response)) throw e;
        last = () => {
          throw e;
        };
      }
    }
    return last();
  };
  const answered = async (answer: T): Promise<T> => (busy(answer) && answer.config ? ask(answer.config, () => answer) : answer);
  const failed = async (error: Failed): Promise<T> => {
    const config = error?.config ?? error?.response?.config;
    if (!busy(error?.response) || !config) throw error;
    return ask(config, () => {
      throw error;
    });
  };
  return [answered, failed] as const;
}
