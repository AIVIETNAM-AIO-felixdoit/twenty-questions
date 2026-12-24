<p align="center">
  <img src="docs/banner.jpg" alt="Twenty Questions: yes or no, and never the number" width="100%">
</p>

# Twenty Questions

**Twenty Questions is a private vault for AI agents that answers yes or no, keeps count of what those answers have given away, and stops before they add up to the number itself.**

[![Live demo](https://img.shields.io/badge/demo-twenty--questions--theta.vercel.app-17352b)](https://twenty-questions-theta.vercel.app)
[![Demo video](https://img.shields.io/badge/demo-video-b3261e?logo=youtube&logoColor=white)](https://youtu.be/J0Bv_X-gA04)
[![Terminal 3 ADK](https://img.shields.io/badge/Terminal%203-ADK-1f5a45)](https://docs.terminal3.io/developers/adk/overview/what-is-adk)
[![Rust](https://img.shields.io/badge/Rust-WASM%20component-b7410e?logo=rust&logoColor=white)](contract/src/ledger.rs)
[![Next.js](https://img.shields.io/badge/Next.js-16-000000?logo=nextdotjs)](https://nextjs.org)
[![License](https://img.shields.io/badge/license-Apache--2.0-c08a2d)](LICENSE)

- **[Live demo](https://twenty-questions-theta.vercel.app)**: replays the recorded testnet attack in the browser, no install
- **[Demo video](https://youtu.be/J0Bv_X-gA04)** (1 min 21 s)
- **[The ledger](contract/src/ledger.rs)**: the Rust that runs inside the enclave
- **[The recorded attack](web/public/run.json)**: 24 real calls to the Terminal 3 testnet
- Built during the **[Terminal 3 Build+Scale Agent Micro Grant](https://dorahacks.io/hackathon/t3-build-scale-grant/detail)** (DoraHacks, 2026)

## The problem

"Do you earn £5,242.88 or more?" No. "£2,621.44 or more?" Yes. "£3,932.16 or more?" No. Seventeen questions later, an agent that was only ever allowed to hear yes or no knows the salary is exactly £3,850.00.

Letting an agent ask yes/no questions about private data is a good pattern, and it is the one Terminal 3's [starter vault](https://github.com/Terminal-3/agent-vault-starter) teaches. Each answer is safe. The trouble is that twenty of them make a binary search. The agent does not need to break anything: every call is granted, signed and logged as a normal check. This matters to anyone who lets an agent check income, balance or age for a loan, a lease or a sign-up.

## What it does

The web page runs one attacking agent against two vaults that hold the same fictional customer.

| Starter vault | Twenty Questions vault | Normal use |
| --- | --- | --- |
| ![The starter vault open, showing a salary of exactly £3,850.00 after 20 questions](docs/starter.png) | ![The Twenty Questions vault bolted shut and stamped Refused after three answers](docs/sealed.png) | ![Three honest questions, each answered yes](docs/honest.png) |

1. The agent asks whether the salary is above the middle of what is still possible.
2. Both vaults answer. The range halves.
3. After three answers the range is £2,621.44 to £3,932.16.
4. The Twenty Questions vault refuses the fourth question.
5. The starter vault keeps answering until one penny is left.

"Replay the attack" plays back the recorded testnet run. "Run it live on testnet" appears when the server has an agent key, and makes the calls again.

## How the ledger works

For each number, the contract stores the range that all past answers imply. A new question splits that range in two. If either half would be narrower than a floor, the contract refuses.

```mermaid
flowchart LR
  A[Agent asks: income at least X?] --> B{Already implied by past answers?}
  B -- yes --> C[Answer again, nothing new revealed]
  B -- no --> D{Would yes or no leave less than the floor?}
  D -- yes --> E[Refuse]
  D -- no --> F[Read the value, save the new range, answer]
```

The refusal is decided from the range and the question, before the salary is compared with anything. So a refusal says nothing about the salary. Any two salaries inside the final range produce exactly the same transcript, refusals included.

| Number | Floor |
| --- | --- |
| Monthly income | £1,000 |
| Balance | £1,000 |
| Date of birth | 3 years |
| Account opening date | 180 days |

Ages are stored as a range of birth dates. Otherwise an agent could ask "is she 37?" every morning and learn the birthday on the day the answer changes. Country questions have no order to search, so the vault answers three different lists per customer and then stops.

The ledger belongs to the customer, not to the agent. Two agents working together get no further than one.

## How it uses Terminal 3

- The vault is a [TEE contract](contract/src/lib.rs), a Rust crate compiled to a WASM component and registered on testnet as `z:975b6891c69ee580ed78e5b7a0da297064980933:sealed-vault`.
- Record and ledger sit in one private map that only this contract can read or write.
- The agents have their own `did:t3n` identities, created through an organisation, and pay for their own calls.
- The customer grants each agent `check` and nothing else. `store` and `forget` refuse every delegated call.
- The number of answers and refusals is attached to each entry in the activity log.
- The web server calls the contract with [`@terminal3/t3n-client`](web/lib/server.ts) and holds only the agent's key.

## What is real and what is not

| Part | Status |
| --- | --- |
| Both vaults, both agents, grants, refusals | Real, on the Terminal 3 testnet |
| The attack on the page | Replay of a recorded testnet run, or live calls when a key is configured |
| The customer | Fictional, from Terminal 3's starter example |
| The attacking agent | A fixed strategy (binary search), with no language model |

## Run it

The page needs Node.js 22 and no keys:

```bash
cd web
npm install
npm run dev
```

For live calls, copy `web/.env.example` to `web/.env.local` and fill in the agent's key and the customer's DID.

The contract needs Rust with the `wasm32-wasip2` target:

```bash
cd contract
cargo test
cargo build --release --target wasm32-wasip2
```

To deploy your own copy, finish Terminal 3's [Get Started guide](https://docs.terminal3.io/developers/adk/get-started/quickstart) first. Then put `T3N_API_KEY`, `ORG_DID`, `AGENT_DID` and `AGENT_API_KEY` in `web/.env.local`, set `WASM_PATH` to the built file, and run the steps listed at the top of [`web/scripts/t3n.ts`](web/scripts/t3n.ts), for example `npm run t3n -- --register`.

## Tests

`cargo test` runs 20 tests: 11 from the starter vault, kept as they were, and 9 for the ledger. The most important one plays 2,000 random question lists against random salaries. For each, it replays the list with 22 other salaries from the final range and checks that every answer and refusal is identical.

Three things were checked on testnet with real calls:

- The same attack got the exact salary from the starter vault in 20 questions, and was refused by this vault on question 4.
- A second agent, with its own identity and key, asked the refused question and was refused too.
- Eight questions sent at the same moment got one answer and seven refusals, so parallel calls do not slip past the ledger.

## Limits

- **One greedy agent can use up the range for everyone.** After an attack, an honest "£3,000 or more?" is refused too. That is the price of a shared ledger. The customer can see the calls in the activity log and revoke the grant.
- **Changing a number starts a new range for it.** Otherwise the old answers would be wrong. Someone who watches a salary change twice learns about two different salaries.
- **Related numbers are tracked separately.** The ledger does not know that a balance can hint at an income.
- **The floors are fixed in the contract.** They should be the customer's choice.
- **There are no outside users yet.** The project was built at the end of the grant period.

## What's next

1. Let each customer set their own floors when they store a record.
2. Give each agent a share of the range, so that one agent cannot lock out the rest.
3. Offer the ledger as a small Rust crate that any T3N contract can add to its yes/no checks.

## Credits

The contract starts from Terminal 3's [agent-vault-starter](https://github.com/Terminal-3/agent-vault-starter) (Apache-2.0); [NOTICE](contract/NOTICE) lists the changes. The page uses Next.js, React, Tailwind CSS and Three.js, with the Zilla Slab and IBM Plex Mono fonts. Licensed under [Apache-2.0](LICENSE).
