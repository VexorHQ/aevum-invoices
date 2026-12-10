# Top-5 live demo script — Aevum Invoices (3–5 minutes)

For the live video-call walkthrough if this project reaches the top 5.
Everything below is already live; nothing here needs a new deploy.

- Live: https://aevum-invoices-ebon.vercel.app/
- Repo: https://github.com/VexorHQ/aevum-invoices
- Contract (Aevum testnet, chain 44005):
  `0x535Cb84930079C7Cc6e4201BDcE6e3a5e01432cD`

## 30-second pitch

"Freelancers and small shops send invoices as PDFs and chat messages,
disconnected from the money — so they get paid late, or never, and cannot
prove what was agreed. Aevum Invoices puts the invoice itself on-chain:
the merchant creates it, shares one link or QR, and the client pays the
exact amount in tUSD8 — either standard approve+pay, or gasless with one
signature and no gas token. The contract enforces exact amount, named
payer, and pay-once, and every payment leaves a receipt anyone can verify."

## Timed walkthrough

| Time | Screen | Say / do |
|---|---|---|
| 0:00–0:30 | Dashboard (no wallet) | Pitch above. Point at the 3-step strip and the safety rules — they are visible before connecting anything. |
| 0:30–1:15 | Dashboard ledger | "This is real testnet history, read from the chain: 4 paid, 2 open, 1 overdue." Show Paid/Open/Overdue totals, search, and Export CSV for bookkeeping. |
| 1:15–2:00 | A paid invoice → Receipt | Open a paid invoice, then its receipt: amount, payer, memo, and the explorer tx link. "The receipt checks the transaction really emitted `InvoicePaid` for this invoice." |
| 2:00–2:45 | New invoice form | Fill amount + memo + optional payer + due date. Show the review step before any wallet prompt. Do not submit unless the demo wallet is ready. |
| 2:45–3:45 | Pay page (open invoice) | Show Copy pay link + QR. Explain the two modes: Standard (approve exact amount + pay) and Gasless (one EIP-3009 signature; the relayer submits). "The signature's nonce is bound to this invoice, so it can only ever settle this invoice for this amount." |
| 3:45–4:30 | Activity + agent API | Activity feed with explorer links. Then `GET /api/invoice/<id>`: "An AI agent or backend can read live status and exact payment instructions as JSON — no UI scraping." |
| 4:30–5:00 | Close | "40 Foundry tests, unit + fork against real tUSD8. MIT, built on the Aevum Starter Kit. Next: mainnet USD8, hosted relayer with a shared rate-limit store, notifications." |

Short version (3 minutes): pitch → ledger → receipt → gasless pay page → close.

## Proof points to have open in tabs

1. Dashboard with the 7-invoice demo ledger (4 paid / 2 open / 1 overdue).
2. Gasless pay tx on the explorer:
   `0xc5e4da82356ab7f21426c947fae0288d4ec90e0e1bfa0cea0d13dfd7001f8c60`
   (0.5 tUSD8 settled from the payer's signature alone).
3. `GET /api/relay?chainId=44005` showing `enabled: true` + relayer gas.
4. `GET /api/invoice/<paid-id>` JSON with status `paid`.
5. JUDGING.md for the criterion-by-criterion evidence map.

Honest framing, say it before judges ask: the demo invoices are from the
deployer wallet (merchant = payer), not real clients; testnet only; no
contract audit yet.

## Likely questions

- **Why not just a payment link?** A link alone does not bind amount and
  payer. Here both are checked on-chain, so a 1-wei front-run cannot mark
  an invoice paid, and money goes to each invoice's own merchant.
- **What stops relayer abuse?** Only this contract, only exact amount,
  only the named payer, simulation before submit, per-IP / per-payer /
  per-invoice / global rate limits, and a daily cap. Limits are in-memory
  per serverless instance today — a shared store is the production step,
  stated openly in JUDGING.md.
- **What if the client has no gas?** Gasless mode: one signature, the
  relayer pays gas. Signature expires in 10 minutes and is invoice-bound.
- **Where is the innovation?** Invoice-bound EIP-3009 nonce, the
  starter-kit Checkout flaw fixed (amount/payer checked on-chain), and
  agent-readable invoices via JSON API + `/llms.txt`.
- **Business model?** Roadmap, not live: small per-invoice or subscription
  fee for merchants on mainnet. Not claimed as built.

## Fallbacks during the call

- Wallet will not connect → stay on the no-wallet tour: dashboard,
  receipt, activity, agent API. The full history is verifiable without a
  wallet by design.
- RPC/explorer slow → use the pre-opened explorer tabs and JUDGING.md tx
  hashes; amounts and status are re-read from the contract, so a refresh
  is the fix, not a redeploy.
- Asked for something not built → name it as roadmap. Do not improvise a
  claim; the honest limits are already written in JUDGING.md.

## Pre-call checklist

- [ ] Open live dashboard; confirm ledger shows 4 paid / 2 open / 1 overdue.
- [ ] Open the gasless tx + one receipt in explorer tabs.
- [ ] Check `GET /api/relay?chainId=44005` returns `enabled: true`.
- [ ] Demo wallet funded with test tQDAY + tUSD8 if a live payment is planned.
- [ ] This file + JUDGING.md open; screen share at a readable zoom.
