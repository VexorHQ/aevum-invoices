"use client";

import { links, TUSD8_ADDRESS, erc20Abi } from "@aevum-kit/aevum";
import { formatEther, formatUnits } from "viem";
import { useAccount, useBalance, useBytecode, useReadContract, useWatchAsset } from "wagmi";
import { AnimatePresence, motion } from "motion/react";
import { CheckIcon, CrossIcon, WarnIcon } from "@/components/Icons";
import { CountUp } from "@/components/CountUp";
import { SpotlightCard } from "@/components/motion/SpotlightCard";
import { fadeUpChild, staggerParent, useEnter } from "@/components/Reveal";
import { useToken } from "@/components/useToken";
import { useNetwork } from "@/lib/network";
import { short } from "@/lib/invoice";

type Status = "ok" | "warn" | "bad" | "idle";
interface Check {
  title: string;
  status: Status;
  value: string;
  detail: string;
  action?: { label: string; href?: string; onClick?: () => void };
}

const DISCORD_FAUCET = "Verify in the QDay Discord, then run /faucet <your address> (1 tQDAY + 5 tUSD8, once). Docs › Get test tokens has the steps.";

// Shown on a fork, where balances surprise people: they are the real testnet balances.
const FORK_COPY = "Copied from Aevum testnet when the fork started. Spending it here doesn't touch the real testnet.";

export default function SetupPage() {
  const { net, select } = useNetwork();
  const appChain = net.chain;
  const chainMode = net.key;
  const invoiceAddress = net.invoice;
  const { address, isConnected, chainId, connector } = useAccount();
  const onChain = isConnected && chainId === appChain.id;
  const token = useToken();

  const gas = useBalance({ address, chainId: appChain.id, query: { enabled: onChain } });
  const tokenBal = useReadContract({
    address: token.address,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: address ? [address] : undefined,
    chainId: appChain.id,
    query: { enabled: onChain && Boolean(token.address) },
  });
  const code = useBytecode({ address: invoiceAddress, chainId: appChain.id, query: { enabled: Boolean(invoiceAddress) } });

  // Wallets don't list tokens on custom networks by themselves. This asks the wallet to show it
  // on the network it is on now (the app's network, since the button only shows when onChain).
  const { watchAsset } = useWatchAsset();
  const addToken =
    onChain && token.address
      ? {
          label: `Add ${token.symbol} to wallet`,
          onClick: () =>
            watchAsset({ type: "ERC20", options: { address: token.address!, symbol: token.symbol, decimals: token.decimals } }),
        }
      : undefined;

  const gasValue = gas.data?.value;
  const tokenValue = tokenBal.data;

  const checks: Check[] = [
    isConnected
      ? { title: "Wallet connected", status: "ok", value: short(address ?? ""), detail: `${connector?.name ?? "Wallet"} is connected.` }
      : { title: "Wallet connected", status: "bad", value: "not connected", detail: "Connect MetaMask, Rabby or any browser wallet with the button at the top right." },
    !isConnected
      ? { title: "Network", status: "idle", value: "Not checked", detail: `Needs ${appChain.name} (${appChain.id}).` }
      : onChain
        ? { title: "Network", status: "ok", value: `chain ${appChain.id}`, detail: `Connected to ${appChain.rpcUrls.default.http[0]}.` }
        : {
            title: "Network",
            status: "bad",
            value: `chain ${chainId}`,
            detail: `Switch to ${appChain.name} (${appChain.id}). Your wallet will offer to add it.`,
            action: { label: "Switch network", onClick: () => select(net.key) },
          },
    !onChain || gasValue === undefined
      ? { title: `Gas (${appChain.nativeCurrency.symbol})`, status: "idle", value: "Not checked", detail: "Pays for transactions. Gasless payment doesn't need it." }
      : gasValue > 0n
        ? { title: `Gas (${appChain.nativeCurrency.symbol})`, status: "ok", value: `${Number(formatEther(gasValue)).toFixed(4)} ${appChain.nativeCurrency.symbol}`, detail: chainMode === "fork" ? FORK_COPY : "1 tQDAY covers hundreds of contract calls at 1 gwei." }
        : chainMode === "aevum"
          ? { title: "Gas (tQDAY)", status: "warn", value: "0 tQDAY", detail: DISCORD_FAUCET, action: { label: "Open web faucet", href: links.faucetWeb } }
          : { title: "Gas", status: "warn", value: "0", detail: chainMode === "fork" ? "Give yourself tQDAY and tUSD8 with `make deal TO=<address>`." : "Import one of anvil's default accounts into your wallet (local chain only)." },
    !onChain || tokenValue === undefined
      ? { title: `${token.symbol} balance`, status: "idle", value: "Not checked", detail: "The stablecoin invoices settle in (6 decimals)." }
      : tokenValue > 0n
        ? { title: `${token.symbol} balance`, status: "ok", value: `${formatUnits(tokenValue, token.decimals)} ${token.symbol}`, detail: chainMode === "fork" ? "Ready to pay. Also copied from Aevum testnet." : "Ready to pay.", action: addToken }
        : chainMode === "aevum"
          ? { title: "tUSD8 balance", status: "warn", value: "0 tUSD8", detail: DISCORD_FAUCET, action: addToken }
          : { title: `${token.symbol} balance`, status: "warn", value: "0", detail: chainMode === "fork" ? "On a fork, give yourself tUSD8 with `make deal TO=<address>`." : "MockUSD8 lets anyone mint: `make mint TO=<address>`.", action: addToken },
    !invoiceAddress
      ? { title: "Invoice contract", status: "warn", value: "not set", detail: chainMode === "aevum" ? "Deploy it with `make deploy-aevum`, then set NEXT_PUBLIC_CHECKOUT_AEVUM in web/.env.local." : chainMode === "fork" ? "Deploy it with `make deploy-fork`, then set NEXT_PUBLIC_CHECKOUT_FORK in web/.env.local." : "Deploy it with `make deploy-local`, then set NEXT_PUBLIC_CHECKOUT_LOCAL in web/.env.local." }
      : code.isLoading
        ? { title: "Invoice contract", status: "idle", value: short(invoiceAddress), detail: "Looking it up…" }
        : code.isError
          ? { title: "Invoice contract", status: "warn", value: short(invoiceAddress), detail: `Couldn't reach ${appChain.name} to check this contract. Reload to try again.` }
        : code.data && code.data !== "0x"
          ? { title: "Invoice contract", status: "ok", value: short(invoiceAddress), detail: "Deployed and reachable." }
          : { title: "Invoice contract", status: "bad", value: short(invoiceAddress), detail: `No contract at this address on ${appChain.name}. Check the address in web/.env.local.` },
  ];

  const passed = checks.filter((c) => c.status === "ok").length;
  // Idle checks haven't run yet (usually: no wallet connected) — they are not
  // failures, so they must not be reported as items "to fix".
  const toFix = checks.filter((c) => c.status === "bad" || c.status === "warn").length;
  const notChecked = checks.filter((c) => c.status === "idle").length;
  const summary =
    toFix === 0 && notChecked === 0
      ? "Ready to build"
      : [
          toFix ? `${toFix} item${toFix > 1 ? "s" : ""} to fix` : null,
          notChecked ? `${notChecked} not checked yet` : null,
        ]
          .filter(Boolean)
          .join(" · ");
  const enter = useEnter();

  return (
    <main className="shell">
      <section className="page-head">
        <div>
          <p className="eyebrow" data-slop-allow="hero-kicker-eyebrow">Step 0 · Before you build</p>
          <h1>Is your setup ready for Aevum?</h1>
          <p className="lede">We check your wallet, network, balances and contract, and tell you exactly what to fix.</p>
        </div>
        <div className="score" aria-live="polite">
          <span className="score-num">
            <CountUp value={BigInt(passed)} decimals={0} />
            <small> / {checks.length}</small>
          </span>
          <span style={{ fontSize: 13, fontWeight: 600, color: toFix ? "var(--warn)" : notChecked ? "var(--muted, #64748b)" : "var(--good)" }}>
            {summary}
          </span>
        </div>
      </section>

      <section className="grid-2" aria-label="Checks">
        <motion.div className="card flush" variants={staggerParent} {...enter}>
          {checks.map((c) => (
            <motion.div className="check" key={c.title} variants={fadeUpChild} layout>
              <div className={`chip ${c.status}`}>
                <AnimatePresence mode="wait" initial={false}>
                  <motion.span
                    key={c.status}
                    initial={{ opacity: 0, scale: 0.7 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.7 }}
                    transition={{ duration: 0.15 }}
                    style={{ display: "inline-flex" }}
                  >
                    {c.status === "ok" ? <CheckIcon /> : c.status === "bad" ? <CrossIcon /> : c.status === "warn" ? <WarnIcon /> : null}
                  </motion.span>
                </AnimatePresence>
              </div>
              <div className="check-body">
                <div className="check-top">
                  <span className="check-title">{c.title}</span>
                  <span className={`check-value ${c.status === "warn" ? "warn" : c.status === "bad" ? "bad" : ""}`}>{c.value}</span>
                </div>
                <p className="check-detail">{c.detail}</p>
                {c.action && (
                  <div className="check-action">
                    {c.action.href ? (
                      <a className="btn small" href={c.action.href} target="_blank" rel="noreferrer">
                        {c.action.label}
                      </a>
                    ) : (
                      <button type="button" className="btn small" onClick={c.action.onClick}>
                        {c.action.label}
                      </button>
                    )}
                  </div>
                )}
              </div>
            </motion.div>
          ))}
        </motion.div>

        <div className="stack">
          <SpotlightCard className="card">
            <h2>Network details</h2>
            <p className="sub">
              Already set in <code>packages/aevum/src/chain.ts</code>.
              {chainMode === "fork" && " Balances start as a copy of Aevum testnet; what you spend here stays on your machine."}
            </p>
            <dl className="kv">
              <dt>Name</dt>
              <dd>{appChain.name}</dd>
              <dt>Chain ID</dt>
              <dd>{appChain.id}</dd>
              <dt>RPC</dt>
              <dd>{appChain.rpcUrls.default.http[0]}</dd>
              <dt>Explorer</dt>
              <dd>{net.hasExplorer ? links.explorer.replace("https://", "") : "none (local chain)"}</dd>
              <dt>tUSD8</dt>
              <dd>{chainMode === "local" ? "MockUSD8 (local)" : `${short(TUSD8_ADDRESS)} · 6 dec`}</dd>
              <dt>EVM</dt>
              <dd>shanghai</dd>
            </dl>
            {isConnected && !onChain && (
              <button type="button" className="btn secondary block" style={{ marginTop: 16 }} onClick={() => select(net.key)}>
                Add {appChain.name} to wallet
              </button>
            )}
          </SpotlightCard>

          <SpotlightCard className="card info">
            <h2>Known gotchas</h2>
            <ul>
              <li>
                Compile with <code>evm_version = &quot;shanghai&quot;</code>. Cancun builds deploy, then fail with <em>invalid opcode: MCOPY</em>.
              </li>
              <li>
                <code>eth_getLogs</code> accepts at most 1,000 blocks per call. Use <code>getLogsChunked</code> from the kit.
              </li>
              <li>No WebSocket RPC. Poll over HTTPS.</li>
              <li>Contract verification on the explorer isn&apos;t available yet. Link your repo and deployment in your submission instead.</li>
              <li>
                Judging counts activity <strong>on Aevum</strong>. Payments that settle only on another chain don&apos;t count.
              </li>
            </ul>
          </SpotlightCard>
        </div>
      </section>
    </main>
  );
}
