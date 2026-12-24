import { invoke, NODE_URLS } from "@terminal3/t3n-client";
import run from "@/public/run.json";
import { patiently } from "./attack";

export type Vault = "starter" | "sealed";

export const isLive = () => Boolean(process.env.AGENT_API_KEY && process.env.CUSTOMER_DID);

/** One `check` call, made with the agent's own key on behalf of the customer. */
export function check(vault: Vault, cents: number) {
  return patiently(() =>
    invoke({
      baseUrl: NODE_URLS.testnet,
      apiKey: process.env.AGENT_API_KEY!,
      request: {
        contract_id: run.contracts[vault],
        contract_version: "0.1.0",
        function_name: "check",
        pii_did: process.env.CUSTOMER_DID!,
        input: { rules: { min_monthly_income_cents: cents } },
      },
    }),
  ) as Promise<{ answers: Record<string, boolean>; refused?: Record<string, string> }>;
}
