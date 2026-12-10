import { NextResponse } from "next/server";
import { createPublicClient, formatUnits, http, isHex, type Hex } from "viem";
import { addressUrl, invoiceAbi, TUSD8_ADDRESS, TUSD8_DECIMALS } from "@aevum-kit/aevum";
import { defaultNetwork } from "@/lib/env";
import { invoiceExists, parseInvoiceData, statusOf, ZERO_ADDRESS } from "@/lib/invoice";

/**
 * Agent-readable invoice status: GET /api/invoice/<invoiceId>
 *
 * An autonomous agent (or any backend) can check an invoice and learn exactly
 * how to pay it without scraping the UI or trusting a database: every field
 * is read from Invoice.getInvoice on Aevum testnet at request time. Read-only;
 * paying still requires the payer's own wallet signature/transaction, and the
 * contract enforces exact amount, named payer, and pay-once.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_req: Request, ctx: { params: Promise<{ invoiceId: string }> }) {
  const { invoiceId } = await ctx.params;
  if (!isHex(invoiceId) || invoiceId.length !== 66) {
    return NextResponse.json({ error: "invoiceId must be 0x + 64 hex characters" }, { status: 400 });
  }
  const net = defaultNetwork;
  if (!net.invoice) {
    return NextResponse.json({ error: `No Invoice contract configured for ${net.label}` }, { status: 503 });
  }
  const client = createPublicClient({ chain: net.chain, transport: http() });
  let raw: unknown;
  try {
    raw = await client.readContract({
      address: net.invoice,
      abi: invoiceAbi,
      functionName: "getInvoice",
      args: [invoiceId as Hex],
    });
  } catch {
    return NextResponse.json({ error: "Could not read the invoice from the chain. Try again." }, { status: 502 });
  }
  const inv = parseInvoiceData(raw);
  if (!inv || !invoiceExists(inv)) {
    return NextResponse.json({ error: "No invoice with this id exists on this network" }, { status: 404 });
  }
  const status = statusOf(inv);
  let authorizationNonce: string | null = null;
  if (!inv.paid) {
    try {
      authorizationNonce = await client.readContract({
        address: net.invoice,
        abi: invoiceAbi,
        functionName: "authorizationNonce",
        args: [invoiceId as Hex],
      });
    } catch {
      authorizationNonce = null;
    }
  }
  const origin = new URL(_req.url).origin;
  return NextResponse.json({
    invoiceId,
    status,
    chain: { id: net.chain.id, name: net.chain.name },
    contract: net.invoice,
    contractExplorer: net.hasExplorer ? addressUrl(net.invoice) : null,
    merchant: inv.merchant,
    payer: inv.payer === ZERO_ADDRESS ? null : inv.payer,
    amount: {
      baseUnits: inv.amount.toString(),
      formatted: formatUnits(inv.amount, TUSD8_DECIMALS),
      token: "tUSD8",
      tokenAddress: TUSD8_ADDRESS,
      decimals: TUSD8_DECIMALS,
    },
    dueDate: inv.dueDate === 0n ? null : Number(inv.dueDate),
    memo: inv.memo || null,
    paid: inv.paid,
    paidBy: inv.paid ? inv.paidBy : null,
    paidAt: inv.paid && inv.paidAt > 0n ? Number(inv.paidAt) : null,
    payUrl: `${origin}/invoices/${invoiceId}`,
    receiptUrl: inv.paid ? `${origin}/receipts/${invoiceId}` : null,
    pay: inv.paid
      ? null
      : {
          rules: "Exact amount only. Named payer only (if payer is set). Pay once; a second payment reverts.",
          standard: `approve(${net.invoice}, ${inv.amount}) on tUSD8, then pay(invoiceId, ${inv.amount}) on the Invoice contract`,
          gasless: {
            how: "Sign an EIP-3009 ReceiveWithAuthorization for the exact amount with the nonce below, then POST it to the relay; the payer needs no gas token. Signature window max 1 hour.",
            authorizationNonce,
            relayEndpoint: `${origin}/api/relay`,
            relayStatus: `${origin}/api/relay?chainId=${net.chain.id}`,
            postBody: "{ chainId, invoiceId, from, amount (base units, string), validAfter, validBefore, signature }",
          },
        },
  });
}
