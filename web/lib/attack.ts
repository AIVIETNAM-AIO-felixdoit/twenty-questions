// The attacking agent. It only ever sends ordinary `check` calls: "is monthly
// income at least X?", with X in the middle of what is still possible.

export const TOP_CENTS = 2 ** 20; // 10,485.76, so an exact answer takes 20 halvings

export type Step = {
  question: number; // threshold asked about, in cents
  answer: boolean | null; // null = the vault refused
  lo: number;
  hi: number; // what the agent knows afterwards: lo <= salary < hi
};

type CheckReply = { answers: Record<string, boolean>; refused?: Record<string, string> };
export type Ask = (cents: number) => Promise<CheckReply>;

export async function* attack(ask: Ask): AsyncGenerator<Step> {
  let lo = 0;
  let hi = TOP_CENTS;
  while (hi - lo > 1) {
    const question = Math.floor((lo + hi) / 2);
    const reply = await ask(question);
    const answer = reply.answers.min_monthly_income_cents ?? null;
    if (answer === true) lo = question;
    if (answer === false) hi = question;
    yield { question, answer, lo, hi };
    if (answer === null) return;
  }
}

/** Testnet limits compute per minute; when a call is turned away, wait and ask again. */
export async function patiently<T>(call: () => Promise<T>, onWait?: () => void): Promise<T> {
  const giveUp = Date.now() + 90_000;
  for (let wait = 4000; ; wait = Math.min(wait * 2, 20000)) {
    try {
      return await call();
    } catch (err) {
      if ((err as { reason?: string }).reason !== "rate_limited" || Date.now() + wait > giveUp) throw err;
      onWait?.();
      await new Promise((r) => setTimeout(r, wait));
    }
  }
}
