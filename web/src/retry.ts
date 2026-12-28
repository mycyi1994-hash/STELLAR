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

/** Whether a transaction did what it was sent for. The ledger can take one in and fail it (two sent
 *  at once that touch the same entry, a resource the simulation asked too little of), and the client
 *  hands that back like any other: said here, so that nothing is called done that was not. */
export function landed(answer?: { status?: unknown }): true {
  if (answer?.status === "FAILED") throw new Error("It did not go through. Try again.");
  return true;
}

/** What a read came back with. A contract that refuses with an error of its own is not thrown by the
 *  client but handed back in the value's place (the SDK's `Err`): thrown here, so that no page
 *  takes a refusal for a number. */
export function value<T>(answer: T): T {
  const said = answer as { isErr?: () => boolean; error?: { message?: string } } | null;
  if (said && typeof said === "object" && said.isErr?.()) throw new Error(said.error?.message || "The contract refused.");
  return answer;
}
