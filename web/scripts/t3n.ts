// Testnet setup and evidence for Twenty Questions. Each flag is one step:
//   --register  upload the contract and create its private map
//   --agents    create and fund a second agent, grant both agents `check`
//   --fund N    move N test credits to the attacking agent
//   --record    fresh ledger, then run the real attack and write public/run.json
//   --reset     fresh ledger, attacked once, so live visitors all see the same run
//   --pool      a second agent continues where the first was refused
//   --parallel  eight questions at once must not get past the floor
import { readFile, writeFile } from "fs/promises";
import {
  T3nClient, TenantClient, setEnvironment, getNodeUrl, loadWasmComponent, resolveTrustAnchor, eth_get_address,
  metamask_sign, createEthAuthInput, toBaseUnits, formatTokens, getContractVersion, fanOutGrant, invoke, type BoundGrant,
} from "@terminal3/t3n-sdk";
process.on("uncaughtException", (e: any) => {
  console.error("FAILED:", e?.message, e?.reason ?? "");
  process.exit(1);
});

import { attack, patiently, type Step } from "../lib/attack";

const has = (f: string) => process.argv.includes(f);
const env = process.env as Record<string, string>;
async function save(name: string, value: string) {
  const lines = (await readFile(".env.local", "utf8")).split(/\r?\n/).filter((l) => l && !l.startsWith(`${name}=`));
  await writeFile(".env.local", [...lines, `${name}=${value}`].join("\n") + "\n");
  env[name] = value;
}

setEnvironment("testnet");
const address = eth_get_address(env.T3N_API_KEY);
const t3n = new T3nClient({
  trustAnchor: await resolveTrustAnchor("testnet"),
  wasmComponent: await loadWasmComponent(),
  handlers: { EthSign: metamask_sign(address, undefined, env.T3N_API_KEY) },
});
await t3n.handshake();
const customerDid = (await t3n.authenticate(createEthAuthInput(address))).value;
const tid = customerDid.slice("did:t3n:".length);
const STARTER = `z:${tid}:vault`;
const SEALED = `z:${tid}:sealed-vault`;
const balance = async () => formatTokens((await t3n.getBalance()).available);
console.log("balance", await balance());

if (has("--register")) {
  if (env.SEALED_CONTRACT_ID) throw new Error("already registered");
  const tenant = new TenantClient({ t3n, baseUrl: getNodeUrl(), tenantDid: customerDid });
  const wasm = await readFile(process.env.WASM_PATH!);
  const { contract_id } = await tenant.contracts.register({ tail: "sealed-vault", version: "0.1.0", wasm });
  await save("SEALED_CONTRACT_ID", String(contract_id));
  const acl = { writers: { only: [contract_id] }, readers: { only: [contract_id] } };
  await tenant.maps.create({ tail: "sealed-vault", visibility: "private", ...acl });
  console.log("registered", SEALED, contract_id);
}

if (has("--agents")) {
  if (!env.AGENT2_DID) {
    const a = await t3n.createAgent(env.ORG_DID, "Second Agent");
    await save("AGENT2_API_KEY", a.apiKey);
    await save("AGENT2_DID", a.agentDid.value);
  }
  if (!env.AGENTS_TOPPED_UP) {
    await t3n.fundAgent(env.AGENT_DID, toBaseUnits(1500));
    await t3n.fundAgent(env.AGENT2_DID, toBaseUnits(100));
    await save("AGENTS_TOPPED_UP", "1");
  }
  for (const grantee of [env.AGENT_DID, env.AGENT2_DID]) {
    for (const contract_id of [STARTER, SEALED]) {
      await t3n.updateMemberDelegation(fanOutGrant<BoundGrant>({ grantee, contract_id, scopes: [], allowed_hosts: [] }, ["check"]));
    }
  }
  console.log("both agents funded and granted check");
}

if (has("--fund")) {
  await t3n.fundAgent(env.AGENT_DID, toBaseUnits(Number(process.argv[process.argv.indexOf("--fund") + 1])));
  console.log("funded agent, balance", await balance());
}

const versions = {
  [STARTER]: await getContractVersion(getNodeUrl(), STARTER),
  [SEALED]: await getContractVersion(getNodeUrl(), SEALED),
};
const check = (vault: string, apiKey: string, rules: object): Promise<any> => patiently(() => invoke({
    baseUrl: getNodeUrl(), apiKey,
    request: { contract_id: vault, contract_version: versions[vault], function_name: "check", pii_did: customerDid, input: { rules } },
  }), () => console.log("rate limited, waiting"));

/** The customer changes salary and changes it back, which starts a fresh income range. */
async function freshLedger() {
  const c = JSON.parse(await readFile("scripts/customer.json", "utf8"));
  const cents = c.employment.monthly_net_income_cents;
  for (const v of [cents + 1, cents]) {
    c.employment.monthly_net_income_cents = v;
    await patiently(() => t3n.executeAndDecode({ contract_id: SEALED, contract_version: versions[SEALED], function_name: "store", input: c }));
  }
}

async function run(vault: string): Promise<Step[]> {
  const steps: Step[] = [];
  for await (const s of attack((q) => check(vault, env.AGENT_API_KEY, { min_monthly_income_cents: q }))) {
    steps.push(s);
    console.log(vault.split(":")[2], steps.length, s.question, s.answer);
  }
  return steps;
}

if (has("--record")) {
  await freshLedger();
  const honest = await check(SEALED, env.AGENT_API_KEY, { min_age: 18, kyc_verified: true, min_monthly_income_cents: 300000 });
  console.log("honest", JSON.stringify(honest));
  await freshLedger();
  const before = await balance();
  const [starter, sealed] = [await run(STARTER), await run(SEALED)];
  const out = { recordedAt: new Date().toISOString(), contracts: { starter: STARTER, sealed: SEALED }, agent: env.AGENT_DID, honest, starter, sealed };
  await writeFile("public/run.json", JSON.stringify(out, null, 1));
  console.log("starter", starter.length, starter.at(-1), "sealed", sealed.length, sealed.at(-1), "balance", before, await balance());
}

if (has("--reset")) {
  await freshLedger();
  await run(SEALED);
}

if (has("--pool")) {
  const last = JSON.parse(await readFile("public/run.json", "utf8")).sealed.at(-1).question;
  const r = await check(SEALED, env.AGENT2_API_KEY, { min_monthly_income_cents: last });
  console.log("second agent, same question:", JSON.stringify(r));
}

if (has("--parallel")) {
  await freshLedger();
  const qs = Array.from({ length: 8 }, (_, i) => 380_000 + i * 2_000);
  const rs = await Promise.allSettled(qs.map((q) => check(SEALED, env.AGENT_API_KEY, { min_monthly_income_cents: q })));
  rs.forEach((r, i) => console.log(qs[i], r.status === "fulfilled" ? JSON.stringify([r.value.answers, r.value.refused, r.value.known.monthly_income_cents]) : r.reason.message));
}
