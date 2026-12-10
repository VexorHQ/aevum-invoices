# Judging map — Aevum Invoices

Track: **Invoice Payments**. One complete flow: a freelancer or small shop
creates an invoice, shares the link, and the client pays the exact amount in
tUSD8 on Aevum testnet (chain 44005) — standard approve+pay, or gasless with
one EIP-3009 signature a relayer submits.

- Live demo: https://aevum-invoices-ebon.vercel.app/
- Contract: [`0x535Cb84930079C7Cc6e4201BDcE6e3a5e01432cD`](https://explorer-test.qday.info/address/0x535Cb84930079C7Cc6e4201BDcE6e3a5e01432cD) (deploy block 3633638)
- Deploy tx: [`0x3b4b0153…0463b8`](https://explorer-test.qday.info/tx/0x3b4b01530d57f75447e969efda4ebdbe7bbbb237791945275a0493393a0463b8)
- First invoice paid on-chain (1 tUSD8): create [`0x84758cb5…838d2`](https://explorer-test.qday.info/tx/0x84758cb504e7d5c2caee77c624c27c1c6a9f1c783f724f43eb7e869d4b5838d2) · pay [`0xdafc2b28…698d7`](https://explorer-test.qday.info/tx/0xdafc2b28b078e8aa0b8705107edcfd326601afa674e8a59e303f4d4efd9698d7)
- Deployed from commit `f0b012f`; the explorer's contract verifier is not
  working yet, so address + exact commit + tx hashes are the proof.

- **Demo ledger (10 Dec 2026):** 7 invoices on-chain — 4 paid (1 + 2.5 + 1.75 + 0.5 tUSD8), 2 open (3.2 tUSD8 "Brand identity package - deposit" + 0.5), 1 overdue (0.9 tUSD8). Latest pays: [`0x448a4549…3056cf`](https://explorer-test.qday.info/tx/0x448a4549a9fd0b65d49481ffb6b64b3ce1b42ca615c52c3d91e055446e3056cf) · [`0xced2e391…1bb71`](https://explorer-test.qday.info/tx/0xced2e391489b1b35fd683cbe0df9ef635ab3762863a2ed2b0e25f3b81d17bb71). These are demo invoices from the deployer wallet (merchant = payer), not real clients.
- **Gasless proof (10 Dec 2026):** the live relayer settled invoice `0x8e52eef4…9f8b3` (0.5 tUSD8) from the payer's EIP-3009 signature alone — pay tx [`0xc5e4da82…8c60`](https://explorer-test.qday.info/tx/0xc5e4da82356ab7f21426c947fae0288d4ec90e0e1bfa0cea0d13dfd7001f8c60). `GET /api/relay?chainId=44005` reports `enabled: true` with the relayer address and gas balance.
- **Tests:** 40/40 Foundry tests pass — 33 unit (`forge test --no-match-path 'test/fork/*'`) + 7 fork tests against real tUSD8 (`forge test --fork-url https://rpc-test.qday.info --match-path 'test/fork/*'`).

## 1. UX & presentation (15)

- Dashboard opens with the 3-step flow (create → share link → get paid
  exactly) and the on-chain safety rules, before any wallet is connected.
  Browsing invoices, activity, and receipts needs no wallet.
- Status feedback everywhere: Open/Paid/Overdue badges, live block chip,
  per-step payment progress, plain-language errors (`web/src/lib/errors.ts`)
  with a retry action — never raw RPC text.
- Responsive ledger UI (desktop + mobile), keyboard focus visible,
  reduced-motion respected.

## 2. Demo clear & well-structured (10)

- The dashboard and Activity page show the full on-chain history from the
  deploy block, including the paid invoice above with receipt + explorer tx
  links — no wallet needed to verify. History is read via the explorer's
  indexed log API merged with a recent RPC scan (`web/src/lib/history.ts`),
  because Aevum's RPC caps `eth_getLogs` at 1,000 blocks and the head is
  >1.7M blocks past deploy; amounts/status are always re-read from the
  contract itself.
- Receipt pages verify the paid flag, amount, payer, and that the linked
  transaction really emitted `InvoicePaid` for that invoice.

## 3. Documentation (10)

- README: problem, architecture, workflows, env vars, testnet addresses,
  reproduction steps, known Aevum constraints (1,000-block log limit,
  Shanghai EVM, no WebSocket), FAQ.
- This file maps each criterion to concrete evidence. `/docs` in the app
  covers setup and integration for builders.

## 4. Innovation & originality (20)

- Gasless invoice payment bound to the invoice: the EIP-3009 nonce is
  `keccak256(contract, invoiceId)`, so a signature can only ever settle that
  one invoice for that exact amount — a relayer cannot reuse it elsewhere.
  The payer needs no gas token.
- Fixes the starter-kit Checkout flaw the kit itself flags: amount and payer
  are checked on-chain against the invoice, so a 1-wei front-run cannot mark
  an invoice paid, and money goes to each invoice's own merchant instead of
  one address fixed at deploy time.
- Agent-readable invoices: `GET /api/invoice/<id>` returns live status,
  amount, payer, and exact payment instructions as JSON (see `/llms.txt`),
  so an autonomous agent or backend can verify and pay without scraping UI.
- Honest limit: this is an invoice product, not an agent marketplace; the
  agentic surface is the read API + gasless signed payment, not autonomous
  spending controls.

## 5. Technical quality & platform integration (15)

- Solidity (Foundry, Shanghai) + Next.js + wagmi/viem + EIP-3009 relay.
  Settlement only on Aevum testnet in tUSD8.
- Relayer rails: only this contract, only exact amount, only named payer,
  simulation before submit, strict request validation (65-byte signature,
  live signature window, non-zero amount, 4 KB body cap), per-IP /
  per-payer / per-invoice / global rate limits with `Retry-After`, and a
  daily cap reserved before sending so concurrent requests cannot
  overshoot it (`web/src/app/api/relay`). Honest limit: counters are
  in-memory per serverless instance, so limits are per-instance until a
  shared store (Redis/Upstash) is added for production.
- Retries/idempotency: pay-once in the contract, in-flight guard in the
  relayer, history merge dedupes explorer/RPC/seed events.
- Tests: Foundry unit + fork tests against real tUSD8 (`contracts/test`).

## 6. Real-world utility (15)

- Audience: freelancers and small shops who today send PDF/chat invoices
  disconnected from the money. Here the invoice, its amount, and its payment
  are one verifiable record; CSV export fits bookkeeping.
- Path to production: same contract model on QDay mainnet with USD8,
  hosted relayer with shared rate-limit store, notifications, and a small
  per-invoice or subscription fee for merchants. Not built yet — stated as
  roadmap, not claimed as live.

## 7. Safety, trust & controls (15)

- Exact-amount approval (never unlimited), named-payer enforcement,
  pay-once, unguessable invoice ids, signature expiry (10 minutes) and
  invoice-bound nonce for gasless.
- Review before signing: amount, merchant, payer, due date, memo, balance,
  and mode are shown before any wallet prompt; warnings for wrong payer and
  insufficient balance appear before signing, not after a revert.
- Audit trail: `InvoiceCreated`/`InvoicePaid` events, activity feed,
  receipts, explorer links. No accounts, no custody, no admin keys in the
  contract; tokens sent directly to the contract are stuck by design (no
  rescue function) and documented.
- Known limits: no contract audit, testnet only, gasless relayer is configured
  on the live deployment (check `GET /api/relay?chainId=44005`), explorer index is trusted for
  history completeness (status/amounts are re-read on-chain).

## Top-5 presentation

[PRESENTATION.md](PRESENTATION.md) holds the timed 3–5 minute live demo
script, 30-second pitch, proof tabs, likely judge questions, and fallbacks.

## Ecosystem contribution

MIT-licensed, based on the Aevum Starter Kit (credited in README/NOTICE).
`@aevum-kit/aevum` (chain config, ABIs, EIP-3009 helpers, chunked log
reader) is reusable by other builders.
