"use client";

import { invoiceAbi, txUrl } from "@aevum-kit/aevum";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useMemo, useState } from "react";
import { formatUnits, type Hex, type PublicClient } from "viem";
import { usePublicClient } from "wagmi";
import { AnimatePresence, motion } from "motion/react";
import { blurUpChild, easeSmooth, springSnappy, staggerParent } from "@/lib/motion";
import { useToken } from "@/components/useToken";
import { ReceiptIcon } from "@/components/Icons";
import { CountUp } from "@/components/CountUp";
import { HeroParticles } from "@/components/HeroParticles";
import { HeroGlow } from "@/components/motion/HeroGlow";
import { SpotlightCard } from "@/components/motion/SpotlightCard";
import { StatusBadge } from "@/components/motion/StatusBadge";
import { InvoiceSkeleton, SyncProgress } from "@/components/motion/SyncProgress";
import { VivusDraw } from "@/components/VivusDraw";
import { fadeUpChild, useEnter } from "@/components/Reveal";
import { useNetwork } from "@/lib/network";
import { fetchInvoiceHistoryFast } from "@/lib/history";
import { explain } from "@/lib/errors";
import { formatDueDate, invoiceLabel, parseInvoiceData, short, statusOf, type InvoiceData, type InvoiceStatus } from "@/lib/invoice";

type Filter = "all" | InvoiceStatus;

const FILTERS: { id: Filter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "open", label: "Open" },
  { id: "paid", label: "Paid" },
  { id: "overdue", label: "Overdue" },
];

interface Row {
  id: Hex;
  inv: InvoiceData;
  paidAt: bigint | null;
  paidTx: Hex | null;
  createdBlock: bigint;
}

export default function InvoicesPage() {
  const { net } = useNetwork();
  const appChain = net.chain;
  const invoiceAddress = net.invoice;
  const deployBlock = net.deployBlock;
  const hasExplorer = net.hasExplorer;
  const client = usePublicClient({ chainId: appChain.id }) as PublicClient | undefined;
  const token = useToken();
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [progress, setProgress] = useState(0);

  const invoices = useQuery({
    queryKey: ["invoices", appChain.id, invoiceAddress, deployBlock?.toString()],
    enabled: Boolean(client && invoiceAddress),
    retry: false,
    staleTime: 30_000,
    queryFn: async (): Promise<{ rows: Row[]; from: bigint; head: bigint }> => {
      const c = client!;
      setProgress(0);
      // Full history via the explorer index + a short recent RPC scan; a pure
      // RPC scan from the deploy block would need ~1,700 chunked calls.
      const history = await fetchInvoiceHistoryFast(c, invoiceAddress!, {
        hasExplorer,
        deployBlock,
        onProgress: setProgress,
      });
      const paidById = new Map<string, { paidAt: bigint; tx: Hex | null }>();
      for (const e of history.events) {
        if (e.kind === "paid") paidById.set(e.invoiceId.toLowerCase(), { paidAt: e.paidAt ?? 0n, tx: e.tx });
      }
      const created = history.events.filter((e) => e.kind === "created");
      const ids = [...new Map(created.map((e) => [e.invoiceId.toLowerCase(), e])).values()];
      // Detail comes with the server history when available; only invoices
      // missing detail are read directly, in parallel (multicall against
      // this RPC left the dashboard stuck on its skeleton).
      const missing = ids.filter((e) => !history.details?.[e.invoiceId.toLowerCase()]);
      const settled = await Promise.allSettled(
        missing.map((e) => c.readContract({ address: invoiceAddress!, abi: invoiceAbi, functionName: "getInvoice", args: [e.invoiceId] })),
      );
      const fetched = new Map<string, ReturnType<typeof parseInvoiceData>>();
      settled.forEach((r, i) => {
        if (r.status === "fulfilled") fetched.set(missing[i].invoiceId.toLowerCase(), parseInvoiceData(r.value));
      });
      const rows: Row[] = [];
      ids.forEach((e) => {
        const inv = history.details?.[e.invoiceId.toLowerCase()] ?? fetched.get(e.invoiceId.toLowerCase()) ?? null;
        if (!inv) return;
        const p = paidById.get(e.invoiceId.toLowerCase());
        rows.push({ id: e.invoiceId, inv, paidAt: p?.paidAt ?? null, paidTx: p?.tx ?? null, createdBlock: e.blockNumber });
      });
      rows.sort((a, b) => (a.createdBlock > b.createdBlock ? -1 : 1));
      setProgress(100);
      return { rows, from: history.from, head: history.head };
    },
  });

  const rows = invoices.data?.rows ?? [];
  const counts = useMemo(() => {
    const c: Record<Filter, number> = { all: rows.length, open: 0, paid: 0, overdue: 0 };
    for (const r of rows) c[statusOf(r.inv)]++;
    return c;
  }, [rows]);
  const q = query.trim().toLowerCase();
  const shown = rows.filter(
    (r) =>
      (filter === "all" || statusOf(r.inv) === filter) &&
      (!q ||
        r.id.toLowerCase().includes(q) ||
        r.inv.memo.toLowerCase().includes(q) ||
        r.inv.merchant.toLowerCase().includes(q) ||
        invoiceLabel(r.id).toLowerCase().includes(q)),
  );
  function exportCsv() {
    const esc = (v: string) => `"${v.replaceAll('"', '""')}"`;
    const lines = [
      "invoice_id,status,amount_tusd8,merchant,payer,due_date,memo,paid_tx",
      ...shown.map((r) =>
        [
          r.id,
          statusOf(r.inv),
          formatUnits(r.inv.amount, token.decimals),
          r.inv.merchant,
          r.inv.payer,
          r.inv.dueDate === 0n ? "" : new Date(Number(r.inv.dueDate) * 1000).toISOString(),
          esc(r.inv.memo),
          r.paidTx ?? "",
        ].join(","),
      ),
    ];
    const url = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "aevum-invoices.csv";
    a.click();
    URL.revokeObjectURL(url);
  }
  const openTotal = rows.filter((r) => statusOf(r.inv) !== "paid").reduce((s, r) => s + r.inv.amount, 0n);
  const paidTotal = rows.filter((r) => statusOf(r.inv) === "paid").reduce((s, r) => s + r.inv.amount, 0n);
  const unpaidCount = counts.open + counts.overdue;
  const enter = useEnter();
  const totalValue = paidTotal + openTotal;
  const paidShare = totalValue > 0n ? Number((paidTotal * 100n) / totalValue) : 0;
  const openShare = totalValue > 0n ? 100 - paidShare : 0;

  return (
    <main className="shell">
      <div className="hero-band">
        <HeroParticles />
        <HeroGlow />
        <motion.div className="page-head" variants={staggerParent} {...enter}>
          <div>
            <motion.div className="head-eyebrow-row" variants={blurUpChild}>
              <p className="eyebrow">Aevum testnet · tUSD8</p>
              {invoices.data && (
                <span className="live-chip">
                  <span className="live-dot" aria-hidden="true" />
                  Live · block {invoices.data.head.toString()}
                </span>
              )}
            </motion.div>
            <motion.h1 variants={blurUpChild}>Invoices</motion.h1>
            <motion.p className="lede" variants={blurUpChild}>
              Bills you send as a freelancer or small shop, settled on-chain in tUSD8. A client pays the exact amount, or signs once and a
              relayer submits it, so they need no gas.
            </motion.p>
          </div>
          <motion.div variants={blurUpChild}>
            <motion.span whileTap={{ scale: 0.97 }} style={{ display: "inline-flex" }}>
              <Link className="btn sheen" href="/invoices/new">
                New invoice
              </Link>
            </motion.span>
          </motion.div>
        </motion.div>
      </div>

      <section className="how" aria-label="How it works">
        <ol className="how-steps">
          <li>
            <strong>1 · Create</strong>
            <span>Amount, optional payer, due date, memo. No account, no sign-up.</span>
          </li>
          <li>
            <strong>2 · Share the link</strong>
            <span>Your client opens the invoice page. Browsing needs no wallet.</span>
          </li>
          <li>
            <strong>3 · Get paid exactly</strong>
            <span>Standard approve + pay, or one gasless signature a relayer submits.</span>
          </li>
        </ol>
        <p className="how-safety">
          Enforced on-chain, not by this website: exact amount only, named payer only, pay once. Every payment leaves a receipt
          anyone can verify on the explorer.
        </p>
      </section>

      {!invoiceAddress ? (
        <div className="card empty">
          No Invoice contract configured for {net.label}. Deploy it with <code>make deploy-aevum</code> (or <code>make deploy-fork</code>{" "}
          locally), then set <code>NEXT_PUBLIC_CHECKOUT_{net.key.toUpperCase()}</code> in <code>web/.env.local</code>. The{" "}
          <Link href="/setup">Setup</Link> page checks the rest.
        </div>
      ) : (
        <>
          {invoices.data && (
            <motion.div className="metrics" aria-label="Invoice totals" variants={staggerParent} {...enter}>
              <SpotlightCard className="metric hero" variants={fadeUpChild}>
                <div className="metric-label">Paid in</div>
                <div className="metric-value">
                  <CountUp value={paidTotal} decimals={token.decimals} symbol={token.symbol} />
                </div>
                <div className="metric-note">
                  {counts.paid} invoice{counts.paid === 1 ? "" : "s"} settled on-chain
                </div>
                <div className="share" title={`${paidShare}% of invoiced value settled`}>
                  <span style={{ width: `${paidShare}%` }} />
                </div>
              </SpotlightCard>
              <SpotlightCard className="metric" variants={fadeUpChild}>
                <div className="metric-label">Still open</div>
                <div className="metric-value">
                  {formatUnits(openTotal, token.decimals)} <small>{token.symbol}</small>
                </div>
                <div className="metric-note">
                  across {unpaidCount} unpaid invoice{unpaidCount === 1 ? "" : "s"}
                </div>
                <div className="share navy" title={`${openShare}% of invoiced value still open`}>
                  <span style={{ width: `${openShare}%` }} />
                </div>
              </SpotlightCard>
              <SpotlightCard className="metric" variants={fadeUpChild}>
                <div className="metric-label">Open invoices</div>
                <div className="metric-value">{counts.open}</div>
                <div className="metric-note">awaiting payment</div>
              </SpotlightCard>
              <SpotlightCard className="metric" variants={fadeUpChild}>
                <div className="metric-label">Overdue</div>
                <div className="metric-value">{counts.overdue}</div>
                <div className="metric-note">past due, still payable</div>
              </SpotlightCard>
            </motion.div>
          )}
          <section className="card flush" aria-label="Invoices">
          <div
            style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center", padding: "16px 20px", borderBottom: "1px solid var(--line)" }}
          >
            {FILTERS.map((f) => (
              <button
                key={f.id}
                type="button"
                className="filter-btn"
                aria-pressed={filter === f.id}
                onClick={() => setFilter(f.id)}
              >
                {filter === f.id && <motion.span layoutId="filter-pill" className="filter-pill" transition={springSnappy} aria-hidden="true" />}
                <span className="filter-label">
                  {f.label} · {counts[f.id]}
                </span>
              </button>
            ))}
            <span style={{ marginLeft: "auto", display: "inline-flex", gap: 10, flexWrap: "wrap" }}>
              <input
                className="field"
                style={{ width: 220, minHeight: 36, padding: "6px 10px" }}
                type="search"
                placeholder="Search invoices…"
                aria-label="Search invoices"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              <button type="button" className="btn small secondary" onClick={exportCsv} disabled={shown.length === 0}>
                Export CSV
              </button>
            </span>
          </div>

          {invoices.error && (
            <p className="empty">
              Couldn&apos;t read invoices from the chain. {explain(invoices.error)}{" "}
              <button type="button" className="btn small" onClick={() => invoices.refetch()}>
                Try again
              </button>
            </p>
          )}

          <AnimatePresence mode="wait">
            {!invoices.data && invoices.isFetching ? (
              <motion.div
                key="loading"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.25, ease: easeSmooth }}
              >
                <div style={{ padding: "16px 20px" }}>
                  <SyncProgress progress={progress} label="Reading invoice history from the chain…" />
                </div>
                <InvoiceSkeleton />
              </motion.div>
            ) : invoices.data && rows.length === 0 && !invoices.isFetching ? (
              <motion.div
                key="empty"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.25, ease: easeSmooth }}
              >
                <div className="empty">
                  <VivusDraw className="motif">
                    <ReceiptIcon />
                  </VivusDraw>
                  <p>
                    No invoices yet in blocks {invoices.data.from.toString()}–{invoices.data.head.toString()}.{" "}
                    <Link href="/invoices/new">Send your first one</Link>.
                  </p>
                </div>
              </motion.div>
            ) : invoices.data && rows.length > 0 && shown.length === 0 ? (
              <div className="empty">
                <p>No invoices match this filter or search.</p>
              </div>
            ) : shown.length > 0 ? (
              <motion.div
                key="table"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.25, ease: easeSmooth }}
              >
                <div className="table-wrap">
                  <table className="data">
                    <thead>
                      <tr>
                        <th>Invoice</th>
                        <th>Merchant</th>
                        <th className="right">Amount</th>
                        <th>Status</th>
                        <th>Due</th>
                        <th>Memo</th>
                        <th>Links</th>
                      </tr>
                    </thead>
                    <motion.tbody key={filter} variants={staggerParent} {...enter}>
                      {shown.map((r) => {
                        const status = statusOf(r.inv);
                        return (
                          <motion.tr key={r.id} variants={fadeUpChild}>
                            <td className="mono">
                              <Link href={`/invoices/${r.id}`}>{invoiceLabel(r.id)}</Link>
                            </td>
                            <td className="mono">{short(r.inv.merchant)}</td>
                            <td className="right num">
                              {formatUnits(r.inv.amount, token.decimals)} {token.symbol}
                            </td>
                            <td>
                              <StatusBadge status={status} />
                            </td>
                            <td>{formatDueDate(r.inv.dueDate)}</td>
                            <td style={{ whiteSpace: "normal", maxWidth: 220, overflow: "hidden", textOverflow: "ellipsis" }}>
                              {r.inv.memo || "No memo"}
                            </td>
                            <td style={{ display: "flex", gap: 14 }}>
                              <Link href={`/invoices/${r.id}`}>{status === "paid" ? "Receipt" : "Pay"}</Link>
                              {status === "paid" && r.paidTx && hasExplorer && (
                                <a href={txUrl(r.paidTx)} target="_blank" rel="noreferrer">
                                  Tx
                                </a>
                              )}
                            </td>
                          </motion.tr>
                        );
                      })}
                    </motion.tbody>
                  </table>
                </div>
              </motion.div>
            ) : null}
          </AnimatePresence>
        </section>
        </>
      )}
    </main>
  );
}
