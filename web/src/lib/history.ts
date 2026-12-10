import { getLogsChunked, invoiceAbi, links } from "@aevum-kit/aevum";
import { decodeEventLog, getAbiItem, type Address, type Hex, type PublicClient } from "viem";
import { parseInvoiceData, type InvoiceData } from "./invoice";

/**
 * Full invoice history without scanning millions of blocks.
 *
 * Aevum's RPC serves at most 1,000 blocks per eth_getLogs call and the chain
 * head is now >1.7M blocks past this contract's deploy block, so a pure RPC
 * scan from deploy would need ~1,700 sequential calls per event type. Instead:
 *
 *  1. The explorer's indexed log API (Blockscout v2) returns every
 *     InvoiceCreated / InvoicePaid log for the contract in one paginated
 *     request. Logs are decoded locally against the ABI — the explorer is an
 *     index, never a source of truth for amounts or status (the dashboard
 *     re-reads each invoice with getInvoice, receipts verify the paid flag).
 *  2. A short recent RPC scan (last 2,000 blocks, chunked at 1,000) merges in
 *     anything the explorer has not indexed yet.
 *  3. If the explorer is unreachable, the recent RPC scan still runs and, for
 *     the production contract, the first paid invoice (public, verifiable
 *     on-chain, also listed in the README) is merged in as a seed so the demo
 *     never shows an empty ledger while history exists.
 */

export interface InvoiceEvent {
  kind: "created" | "paid";
  invoiceId: Hex;
  merchant?: Address;
  payer?: Address;
  amount: bigint;
  paidAt?: bigint;
  blockNumber: bigint;
  tx: Hex | null;
  logIndex: number;
}

export type HistorySource = "explorer+rpc" | "rpc+seed" | "rpc";

export interface InvoiceHistory {
  events: InvoiceEvent[];
  /** getInvoice detail per invoice id (lowercase), when fetched server-side. */
  details?: Record<string, InvoiceData>;
  head: bigint;
  /** Earliest block the merged history is known to cover. */
  from: bigint;
  source: HistorySource;
}

const RECENT_BLOCKS = 2_000n;
const EXPLORER_TIMEOUT_MS = 12_000;
const MAX_EXPLORER_PAGES = 20;

/** The deployed production contract and its first paid invoice (README proof). */
const PRODUCTION_CONTRACT = "0x535cb84930079c7cc6e4201bdce6e3a5e01432cd";
const SEED_EVENTS: InvoiceEvent[] = [
  {
    kind: "created",
    invoiceId: "0x6d6d14c65f272fa0b731a3bb7b04c13d3097c7c0192459217b3acef94d6a2639",
    merchant: "0x6A194cc7009b3D0ADBDA7858a5E582e4381F34E8",
    amount: 1_000_000n,
    blockNumber: 3_640_069n,
    tx: "0x84758cb504e7d5c2caee77c624c27c1c6a9f1c783f724f43eb7e869d4b5838d2",
    logIndex: 0,
  },
  {
    kind: "paid",
    invoiceId: "0x6d6d14c65f272fa0b731a3bb7b04c13d3097c7c0192459217b3acef94d6a2639",
    payer: "0x6A194cc7009b3D0ADBDA7858a5E582e4381F34E8",
    amount: 1_000_000n,
    paidAt: 1_795_155_589n,
    blockNumber: 3_640_082n,
    tx: "0xdafc2b28b078e8aa0b8705107edcfd326601afa674e8a59e303f4d4efd9698d7",
    logIndex: 0,
  },
  // Demo invoices created 10 Dec 2026 (2 paid, 1 open, 1 overdue) — same seed role as above.
  { kind: "created", invoiceId: "0xc040a7f6467186bcc85dc7de2bd6528d986a3f79367a9077ca889054d14bc7ab", merchant: "0x6A194cc7009b3D0ADBDA7858a5E582e4381F34E8", amount: 2_500_000n, blockNumber: 5_342_557n, tx: "0x505ee208ecaf8a12787248df21a7c76e5ec36a86b94061739ac6d055bcc9d589", logIndex: 0 },
  { kind: "paid", invoiceId: "0xc040a7f6467186bcc85dc7de2bd6528d986a3f79367a9077ca889054d14bc7ab", payer: "0x6A194cc7009b3D0ADBDA7858a5E582e4381F34E8", amount: 2_500_000n, blockNumber: 5_342_604n, tx: "0x448a4549a9fd0b65d49481ffb6b64b3ce1b42ca615c52c3d91e055446e3056cf", logIndex: 0 },
  { kind: "created", invoiceId: "0x52d760496413ab3ebf55090c78087ad23760d831960dace89d21af1c5b598c42", merchant: "0x6A194cc7009b3D0ADBDA7858a5E582e4381F34E8", amount: 1_750_000n, blockNumber: 5_342_574n, tx: "0xa4d6227a22cce8919f704bb8a7a683c5d1b8ac5637059bb6bbb2cf877f0c2fee", logIndex: 0 },
  { kind: "paid", invoiceId: "0x52d760496413ab3ebf55090c78087ad23760d831960dace89d21af1c5b598c42", payer: "0x6A194cc7009b3D0ADBDA7858a5E582e4381F34E8", amount: 1_750_000n, paidAt: 1_796_892_950n, blockNumber: 5_342_615n, tx: "0xced2e391489b1b35fd683cbe0df9ef635ab3762863a2ed2b0e25f3b81d17bb71", logIndex: 0 },
  { kind: "created", invoiceId: "0x48d5c486c90576e179adf672f0d0ca5bae6d8cbf6f35150d453ae63c2e61f51c", merchant: "0x6A194cc7009b3D0ADBDA7858a5E582e4381F34E8", amount: 3_200_000n, blockNumber: 5_342_580n, tx: "0x69774aa5759fd2f9ebf73e1b7f24fe9aa9233236a31113ea33eb100fd0b4202a", logIndex: 0 },
  { kind: "created", invoiceId: "0x61a440689a96ff237ff449d508c3286f7db91449afdefc7329e790f1de852d0e", merchant: "0x6A194cc7009b3D0ADBDA7858a5E582e4381F34E8", amount: 900_000n, blockNumber: 5_342_583n, tx: "0x9f7ae3fecf41123ce4c068d8192f44bca11c517bff52bf85d3ac77bddc306a4e", logIndex: 0 },
  // Gasless demo invoices 10 Dec 2026 (1 open, 1 created+paid via relayer).
  { kind: "created", invoiceId: "0x8129b3ed8910447a97874c0bd4384f08e35141829a584c0b68dd1ba7d7ec97a5", merchant: "0x6A194cc7009b3D0ADBDA7858a5E582e4381F34E8", amount: 500_000n, blockNumber: 5_343_225n, tx: "0xc32825e3548eea5c665a7a3051d2a5f7f5820084eb976b49fa4d9632101fc10e", logIndex: 0 },
  { kind: "created", invoiceId: "0x8e52eef48707586cf0c52443ffd84939e88e94447a873df630b2ab1e1139f8b3", merchant: "0x6A194cc7009b3D0ADBDA7858a5E582e4381F34E8", amount: 500_000n, blockNumber: 5_343_253n, tx: "0xbc7eb24d8b19f00a52154d17a52ef52d067ca0f811d8de5efc30a51612a7f9bf", logIndex: 0 },
  { kind: "paid", invoiceId: "0x8e52eef48707586cf0c52443ffd84939e88e94447a873df630b2ab1e1139f8b3", payer: "0x6A194cc7009b3D0ADBDA7858a5E582e4381F34E8", amount: 500_000n, blockNumber: 5_343_266n, tx: "0xc5e4da82356ab7f21426c947fae0288d4ec90e0e1bfa0cea0d13dfd7001f8c60", logIndex: 0 },
];

interface ExplorerLog {
  block_number?: number;
  transaction_hash?: string;
  index?: number;
  topics?: (string | null)[];
  data?: string;
}

async function fetchExplorerEvents(address: Address): Promise<InvoiceEvent[]> {
  const events: InvoiceEvent[] = [];
  let url: string | null = `${links.explorer}/api/v2/addresses/${address}/logs`;
  for (let page = 0; url && page < MAX_EXPLORER_PAGES; page++) {
    const res = await fetch(url, { signal: AbortSignal.timeout(EXPLORER_TIMEOUT_MS) });
    if (!res.ok) throw new Error(`explorer logs ${res.status}`);
    const body = (await res.json()) as { items?: ExplorerLog[]; next_page_params?: Record<string, string | number> | null };
    for (const item of body.items ?? []) {
      const topics = (item.topics ?? []).filter((t): t is Hex => typeof t === "string" && t.startsWith("0x"));
      if (!item.data || topics.length === 0) continue;
      try {
        const decoded = decodeEventLog({ abi: invoiceAbi, topics: topics as [Hex, ...Hex[]], data: item.data as Hex });
        const args = decoded.args as unknown as Record<string, unknown>;
        const invoiceId = args.invoiceId as Hex | undefined;
        if (!invoiceId) continue;
        if (decoded.eventName === "InvoiceCreated") {
          events.push({
            kind: "created",
            invoiceId,
            merchant: args.merchant as Address,
            amount: (args.amount as bigint) ?? 0n,
            blockNumber: BigInt(item.block_number ?? 0),
            tx: (item.transaction_hash as Hex) ?? null,
            logIndex: item.index ?? 0,
          });
        } else if (decoded.eventName === "InvoicePaid") {
          events.push({
            kind: "paid",
            invoiceId,
            payer: args.payer as Address,
            amount: (args.amount as bigint) ?? 0n,
            paidAt: args.paidAt as bigint | undefined,
            blockNumber: BigInt(item.block_number ?? 0),
            tx: (item.transaction_hash as Hex) ?? null,
            logIndex: item.index ?? 0,
          });
        }
      } catch {
        // A log that does not decode against our ABI is not ours; skip it.
      }
    }
    const next = body.next_page_params;
    url = next
      ? `${links.explorer}/api/v2/addresses/${address}/logs?${new URLSearchParams(
          Object.entries(next).map(([k, v]) => [k, String(v)]),
        ).toString()}`
      : null;
  }
  return events;
}

async function fetchRecentRpcEvents(
  client: PublicClient,
  address: Address,
  head: bigint,
  onProgress?: (percent: number) => void,
): Promise<InvoiceEvent[]> {
  const from = head > RECENT_BLOCKS ? head - RECENT_BLOCKS + 1n : 0n;
  const created = await getLogsChunked(client, {
    address,
    event: getAbiItem({ abi: invoiceAbi, name: "InvoiceCreated" }),
    fromBlock: from,
    toBlock: head,
    onProgress: (done, total) => onProgress?.(total ? Number((done * 50n) / total) : 50),
  });
  const paid = await getLogsChunked(client, {
    address,
    event: getAbiItem({ abi: invoiceAbi, name: "InvoicePaid" }),
    fromBlock: from,
    toBlock: head,
    onProgress: (done, total) => onProgress?.(50 + (total ? Number((done * 50n) / total) : 50)),
  });
  const events: InvoiceEvent[] = [];
  for (const l of created) {
    if (!l.args.invoiceId) continue;
    events.push({
      kind: "created",
      invoiceId: l.args.invoiceId,
      merchant: l.args.merchant,
      amount: l.args.amount ?? 0n,
      blockNumber: l.blockNumber ?? 0n,
      tx: (l.transactionHash ?? null) as Hex | null,
      logIndex: l.logIndex ?? 0,
    });
  }
  for (const l of paid) {
    if (!l.args.invoiceId) continue;
    events.push({
      kind: "paid",
      invoiceId: l.args.invoiceId,
      payer: l.args.payer,
      amount: l.args.amount ?? 0n,
      paidAt: l.args.paidAt,
      blockNumber: l.blockNumber ?? 0n,
      tx: (l.transactionHash ?? null) as Hex | null,
      logIndex: l.logIndex ?? 0,
    });
  }
  return events;
}

function merge(...lists: InvoiceEvent[][]): InvoiceEvent[] {
  const byKey = new Map<string, InvoiceEvent>();
  for (const list of lists) {
    for (const e of list) {
      // Key on tx+kind+invoice, not logIndex: the explorer index and the RPC
      // logIndex disagree for some logs, which duplicated 3 events in Activity.
      const key = e.tx ? `${e.tx.toLowerCase()}-${e.kind}-${e.invoiceId.toLowerCase()}` : `${e.kind}-${e.invoiceId.toLowerCase()}-${e.blockNumber}`;
      if (!byKey.has(key)) byKey.set(key, e);
    }
  }
  return [...byKey.values()].sort((a, b) =>
    a.blockNumber === b.blockNumber ? b.logIndex - a.logIndex : a.blockNumber > b.blockNumber ? -1 : 1,
  );
}

export async function fetchInvoiceHistory(
  client: PublicClient,
  address: Address,
  opts: { hasExplorer: boolean; deployBlock?: bigint; onProgress?: (percent: number) => void },
): Promise<InvoiceHistory> {
  const head = await client.getBlockNumber();
  const recentFrom = head > RECENT_BLOCKS ? head - RECENT_BLOCKS + 1n : 0n;

  // Explorer index and recent RPC scan run in parallel: the explorer can
  // take >10s, and serialising the RPC scan after it made pages look stuck.
  const [explorerEvents, recent] = await Promise.all([
    opts.hasExplorer
      ? fetchExplorerEvents(address).catch(() => null)
      : Promise.resolve(null),
    fetchRecentRpcEvents(client, address, head, opts.onProgress),
  ]);

  if (explorerEvents) {
    return {
      events: merge(explorerEvents, recent),
      head,
      from: opts.deployBlock ?? 0n,
      source: "explorer+rpc",
    };
  }
  const seed = address.toLowerCase() === PRODUCTION_CONTRACT ? SEED_EVENTS : [];
  return {
    events: merge(seed, recent),
    head,
    from: seed.length ? seed[0].blockNumber : recentFrom,
    source: seed.length ? "rpc+seed" : "rpc",
  };
}

/** Instant fallback history (production contract only): every demo invoice
 *  event, all verifiable on-chain. Used so pages never sit on a spinner
 *  while the slow explorer index is fetched server-side. */
export function seedHistory(address: Address): InvoiceHistory | null {
  if (address.toLowerCase() !== PRODUCTION_CONTRACT) return null;
  const events = merge(SEED_EVENTS);
  return { events, head: events[0]?.blockNumber ?? 0n, from: 3_633_638n, source: "rpc+seed" };
}

export type SerializedInvoice = Omit<InvoiceData, "amount" | "dueDate" | "paidAt"> & {
  amount: string; dueDate: string; paidAt: string;
};

export interface SerializedHistory {
  events: Array<Omit<InvoiceEvent, "amount" | "paidAt" | "blockNumber"> & { amount: string; paidAt?: string; blockNumber: string }>;
  details?: Record<string, SerializedInvoice>;
  head: string;
  from: string;
  source: HistorySource;
}

export function serializeHistory(h: InvoiceHistory): SerializedHistory {
  return {
    events: h.events.map((e) => ({ ...e, amount: e.amount.toString(), paidAt: e.paidAt?.toString(), blockNumber: e.blockNumber.toString() })),
    details: h.details
      ? Object.fromEntries(Object.entries(h.details).map(([k, v]) => [k, { ...v, amount: v.amount.toString(), dueDate: v.dueDate.toString(), paidAt: v.paidAt.toString() }]))
      : undefined,
    head: h.head.toString(),
    from: h.from.toString(),
    source: h.source,
  };
}

export function deserializeHistory(h: SerializedHistory): InvoiceHistory {
  return {
    events: h.events.map((e) => ({ ...e, amount: BigInt(e.amount), paidAt: e.paidAt ? BigInt(e.paidAt) : undefined, blockNumber: BigInt(e.blockNumber) })),
    details: h.details
      ? Object.fromEntries(Object.entries(h.details).map(([k, v]) => [k, { ...v, amount: BigInt(v.amount), dueDate: BigInt(v.dueDate), paidAt: BigInt(v.paidAt) }]))
      : undefined,
    head: BigInt(h.head),
    from: BigInt(h.from),
    source: h.source,
  };
}

/**
 * Browser entry point. On the real testnet the history comes from our own
 * /api/history route (server-side explorer+RPC with cache and an instant
 * seed fallback), so a slow explorer can never leave the page loading.
 * Local fork/anvil networks keep the direct client scan.
 */
export async function fetchInvoiceHistoryFast(
  client: PublicClient,
  address: Address,
  opts: { hasExplorer: boolean; deployBlock?: bigint; onProgress?: (percent: number) => void },
): Promise<InvoiceHistory> {
  if (!opts.hasExplorer) return fetchInvoiceHistory(client, address, opts);
  try {
    const res = await fetch(`/api/history?address=${address}`, { signal: AbortSignal.timeout(8_000) });
    if (!res.ok) throw new Error(`history ${res.status}`);
    opts.onProgress?.(100);
    return deserializeHistory((await res.json()) as SerializedHistory);
  } catch {
    const seed = seedHistory(address);
    if (seed) return seed;
    throw new Error("Could not load invoice history. Check your connection and try again.");
  }
}

/** Read getInvoice for every created invoice in parallel (server-side use:
 *  browsers doing this via multicall/RPC left the dashboard on a skeleton). */
export async function fetchInvoiceDetails(
  client: PublicClient,
  address: Address,
  history: InvoiceHistory,
): Promise<InvoiceHistory> {
  const ids = [...new Map(history.events.filter((e) => e.kind === "created").map((e) => [e.invoiceId.toLowerCase(), e.invoiceId])).values()];
  const settled = await Promise.allSettled(
    ids.map((id) => client.readContract({ address, abi: invoiceAbi, functionName: "getInvoice", args: [id] })),
  );
  const details: Record<string, InvoiceData> = {};
  settled.forEach((r, i) => {
    if (r.status !== "fulfilled") return;
    const inv = parseInvoiceData(r.value);
    if (inv) details[ids[i].toLowerCase()] = inv;
  });
  return { ...history, details };
}
