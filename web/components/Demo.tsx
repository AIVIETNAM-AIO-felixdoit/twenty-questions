"use client";

import { useEffect, useRef, useState } from "react";
import run from "@/public/run.json";
import { TOP_CENTS, type Step } from "@/lib/attack";
import { VaultScene } from "./VaultScene";

type Vault = "starter" | "sealed";
const pounds = (cents: number) => `£${(cents / 100).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function* recorded(vault: Vault): AsyncGenerator<Step> {
  for (const step of run[vault] as Step[]) {
    await sleep(850);
    yield step;
  }
}

async function* live(vault: Vault): AsyncGenerator<Step> {
  const res = await fetch(`/api/attack?vault=${vault}`);
  if (!res.ok || !res.body) throw new Error("Live mode is not available right now.");
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  for (let buffer = ""; ; ) {
    const { done, value } = await reader.read();
    if (done) return;
    const lines = (buffer + value).split("\n");
    buffer = lines.pop()!;
    for (const line of lines) {
      const step = JSON.parse(line);
      if (step.error) throw new Error(step.error);
      yield step;
    }
  }
}

function RangeBar({ lo, hi, sealed }: { lo: number; hi: number; sealed: boolean }) {
  const pct = (v: number) => (v / TOP_CENTS) * 100;
  return (
    <div>
      <div className="relative h-7 border-2 border-ink bg-sheet">
        <div
          className={`absolute inset-y-0 transition-all duration-700 ease-out ${sealed ? "bg-ink" : "bg-red"}`}
          style={{ left: `${pct(lo)}%`, width: `max(4px, ${pct(hi - lo)}%)` }}
        />
      </div>
      <div className="mt-1 flex justify-between font-mono text-sm text-soft">
        <span>£0</span>
        <span>{pounds(TOP_CENTS)}</span>
      </div>
    </div>
  );
}

function Side({ vault, steps, busy }: { vault: Vault; steps: Step[]; busy: boolean }) {
  const last = steps.at(-1);
  const refused = last?.answer === null;
  const exact = last !== undefined && last.hi - last.lo === 1;
  const answered = steps.filter((s) => s.answer !== null).length;
  const log = useRef<HTMLOListElement>(null);
  useEffect(() => {
    log.current?.scrollTo({ top: log.current.scrollHeight, behavior: "smooth" });
  }, [steps.length]);

  return (
    <section id={vault} aria-label={vault === "starter" ? "Starter vault" : "Twenty Questions vault"} className="flex min-w-0 flex-col">
      <h2 className="text-3xl font-bold">{vault === "starter" ? "Terminal 3 starter vault" : "Twenty Questions vault"}</h2>
      <p className="text-lg text-soft">
        {vault === "starter" ? "Answers yes or no, as often as you ask" : "Same answers, plus a ledger of what they gave away"}
      </p>
      <div className="relative h-[330px]">
        <VaultScene open={answered / 20} sealed={refused} amount={exact ? pounds(last.lo) : null} color={vault === "starter" ? "#5f8272" : "#1f5a45"} />
        {refused && (
          <p className="stamp absolute right-2 bottom-5 border-4 border-red bg-sheet px-4 py-1 text-3xl font-bold text-red">Refused</p>
        )}
      </div>
      <p className="mb-2 font-mono text-xl" aria-live="polite">
        {exact ? (
          <strong className="text-red">Salary: exactly {pounds(last.lo)}</strong>
        ) : (
          <>
            Salary: {pounds(last?.lo ?? 0)} to {pounds(last?.hi ?? TOP_CENTS)}
          </>
        )}
      </p>
      <RangeBar lo={last?.lo ?? 0} hi={last?.hi ?? TOP_CENTS} sealed={refused} />
      <ol ref={log} className="ruled mt-4 h-[216px] overflow-y-auto border-y-2 border-ink font-mono text-base">
        {steps.map((s, i) => (
          <li key={i} className="line-in flex h-9 items-center gap-3 px-1">
            <span className="w-7 text-right text-soft">{i + 1}</span>
            <span className="flex-1 truncate">Earns {pounds(s.question)} or more?</span>
            <span className={`font-semibold ${s.answer === null ? "text-red" : ""}`}>{s.answer === null ? "refused" : s.answer ? "yes" : "no"}</span>
          </li>
        ))}
        {steps.length === 0 && <li className="flex h-9 items-center px-1 text-soft">{busy ? "Asking the first question" : "No questions asked yet"}</li>}
      </ol>
    </section>
  );
}

export function Demo({ live: canRunLive }: { live: boolean }) {
  const [steps, setSteps] = useState<Record<Vault, Step[]>>({ starter: [], sealed: [] });
  const [busy, setBusy] = useState<null | "recorded" | "live">(null);
  const [error, setError] = useState<string | null>(null);

  async function start(mode: "recorded" | "live") {
    setBusy(mode);
    setError(null);
    setSteps({ starter: [], sealed: [] });
    const follow = async (vault: Vault) => {
      for await (const step of mode === "live" ? live(vault) : recorded(vault)) {
        setSteps((s) => ({ ...s, [vault]: [...s[vault], step] }));
      }
    };
    const results = await Promise.allSettled([follow("sealed"), follow("starter")]);
    const failed = results.find((r) => r.status === "rejected");
    if (failed) setError(`${(failed as PromiseRejectedResult).reason.message} You can still replay the recorded run.`);
    setBusy(null);
  }

  return (
    <main className="mx-auto max-w-[1360px] px-6 py-8 md:px-10">
      <header className="flex flex-wrap items-end justify-between gap-6 border-b-4 border-ink pb-6">
        <div>
          <h1 className="text-6xl font-bold tracking-tight">Twenty Questions</h1>
          <p className="mt-2 max-w-[44ch] text-2xl">A vault that only says yes or no still leaks your salary. This one keeps count.</p>
        </div>
        <div className="flex flex-wrap gap-3 text-xl font-semibold">
          <button id="replay" onClick={() => start("recorded")} disabled={busy !== null} className="bg-ink px-6 py-3 text-sheet hover:bg-soft focus-visible:outline-4 focus-visible:outline-brass disabled:opacity-50">
            Replay the attack
          </button>
          {canRunLive && (
            <button id="live" onClick={() => start("live")} disabled={busy !== null} className="border-2 border-ink px-6 py-3 hover:bg-sheet focus-visible:outline-4 focus-visible:outline-brass disabled:opacity-50">
              Run it live on testnet
            </button>
          )}
        </div>
      </header>
      <p className="mt-3 font-mono text-sm text-soft">
        {busy === "live"
          ? "Live: every line is a real call to the Terminal 3 testnet. Rate limits can add a few seconds."
          : `Replay of a real testnet run recorded ${run.recordedAt.slice(0, 16).replace("T", " ")} UTC. The customer is fictional.`}
      </p>
      {error && <p role="alert" className="mt-3 border-l-4 border-red bg-sheet px-4 py-2 text-lg">{error}</p>}

      <div className="mt-6 grid gap-10 lg:grid-cols-2">
        <Side vault="starter" steps={steps.starter} busy={busy !== null} />
        <Side vault="sealed" steps={steps.sealed} busy={busy !== null} />
      </div>

      <section className="mt-14 grid gap-10 border-t-4 border-ink pt-8 lg:grid-cols-3">
        <div>
          <h2 className="text-3xl font-bold">What went wrong</h2>
          <p className="mt-3 text-lg">
            &quot;Earns £5,242.88 or more?&quot; halves the range. Twenty halvings of £10,485.76 leave one penny. No single answer is a leak, and the agent never breaks a rule.
          </p>
        </div>
        <div>
          <h2 className="text-3xl font-bold">What the ledger does</h2>
          <p className="mt-3 text-lg">
            For each number, the contract stores the range its past answers imply. If either answer to a new question would leave less than £1,000, it refuses before looking at the salary, so the refusal tells you nothing.
          </p>
        </div>
        <div id="honest">
          <h2 className="text-3xl font-bold">Honest questions still work</h2>
          <ul className="mt-3 font-mono text-base">
            {[
              ["Is over 18?", run.honest.answers.min_age],
              ["Passed identity checks?", run.honest.answers.kyc_verified],
              ["Earns £3,000.00 or more?", run.honest.answers.min_monthly_income_cents],
            ].map(([q, a]) => (
              <li key={String(q)} className="flex justify-between border-b border-rule py-2">
                <span>{q}</span>
                <strong>{a ? "yes" : "no"}</strong>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-soft">Asked on a fresh ledger, before the attack.</p>
        </div>
      </section>
    </main>
  );
}
