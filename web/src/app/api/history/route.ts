import { after, NextResponse } from "next/server";
import { createPublicClient, http, isAddress, type Address } from "viem";
import { defaultNetwork } from "@/lib/env";
import {
  fetchInvoiceDetails,
  fetchInvoiceHistory,
  seedHistory,
  serializeHistory,
  type InvoiceHistory,
} from "@/lib/history";

/**
 * Server-side invoice history: GET /api/history?address=0x…
 *
 * The explorer's indexed log API can take >10s, so browsers must never wait
 * on it directly (Invoices/Activity looked stuck loading). Here the full
 * explorer+RPC history is fetched server-side and cached for a minute;
 * while a refresh is in flight — or on a cold cache — the verifiable seed
 * history answers immediately and the refresh continues in the background.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CACHE_MS = 60_000;

interface Entry {
  at: number;
  data: InvoiceHistory;
}
const cache = new Map<string, Entry>();
const inflight = new Map<string, Promise<InvoiceHistory>>();

function refresh(address: Address): Promise<InvoiceHistory> {
  const key = address.toLowerCase();
  let p = inflight.get(key);
  if (!p) {
    const client = createPublicClient({
      chain: defaultNetwork.chain,
      transport: http(undefined, { timeout: 8_000, retryCount: 0 }),
    });
    p = fetchInvoiceHistory(client, address, {
      hasExplorer: defaultNetwork.hasExplorer,
      deployBlock: defaultNetwork.deployBlock,
    }).then((h) => fetchInvoiceDetails(client, address, h))
      .then((data) => {
        cache.set(key, { at: Date.now(), data });
        return data;
      })
      .finally(() => inflight.delete(key));
    inflight.set(key, p);
  }
  return p;
}

export async function GET(req: Request) {
  const address = new URL(req.url).searchParams.get("address") ?? "";
  if (!isAddress(address)) {
    return NextResponse.json({ error: "address must be a valid EVM address" }, { status: 400 });
  }
  const key = address.toLowerCase();
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) {
    return NextResponse.json(serializeHistory(hit.data), {
      headers: { "Cache-Control": "public, s-maxage=30, stale-while-revalidate=120" },
    });
  }

  const pending = refresh(address as Address);
  // Serverless instances freeze after the response; after() keeps this one
  // alive long enough for the refresh to land in cache.
  after(pending.catch(() => null));
  // Stale cache beats waiting; seed beats a spinner. Answer immediately and
  // let the refresh land in cache for the next request.
  const immediate = hit?.data ?? seedHistory(address as Address);
  const data = immediate ?? (await pending.catch(() => null));

  if (!data) {
    return NextResponse.json(
      { error: "Could not load invoice history. Try again." },
      { status: 502, headers: { "Cache-Control": "no-store" } },
    );
  }
  const fresh = cache.get(key)?.data === data;
  return NextResponse.json(serializeHistory(data), {
    headers: {
      "Cache-Control": fresh
        ? "public, s-maxage=30, stale-while-revalidate=120"
        : "no-store",
    },
  });
}
