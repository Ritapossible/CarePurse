"use client";
// The Agent & x402 Log: every step Mhasibu takes, live, for the judges.
// Mama never sees this; it sits beside her chat on the demo page.
import { useEffect, useRef, useState } from "react";
import { type LogEvent, type Status, eventsUrl, loadStatus, short, tryOverspend, tryWrongDestination, usdc } from "@/lib/mhasibu";

type Tone = "plain" | "x402" | "chain" | "ok" | "no";
type Row = { tone: Tone; label: string; detail: string; link?: string };

function describe(e: LogEvent): Row | null {
  switch (e.type) {
    case "mama":
      return { tone: "plain", label: "Mama", detail: `“${e.text}”` };
    case "understood":
      // `by`: the private model, or the keyword parser when the model was refused or failed.
      return { tone: String(e.by ?? "model").startsWith("scripted") ? "no" : "plain", label: String(e.by ?? "model").startsWith("scripted") ? "Understood (keyword parser)" : "Understood (private model)", detail: [e.intent, e.utility, e.choice != null ? `option ${e.choice}` : null].filter(Boolean).join(" · ") };
    case "pay-hold":
      return { tone: "no", label: "Waiting", detail: `an earlier signed payment is valid for ${e.seconds ?? "a few"} more seconds; no new money is released until it expires` };
    case "rules-ok":
      return { tone: "ok", label: "Rules in code", detail: `allowlist, quoted price, saved destination, limits and balance all pass for ₦${e.ngn?.toLocaleString("en-NG")}` };
    case "order":
      return { tone: "plain", label: "Order", detail: `${e.id} → GET ${e.payPath?.split("?")[0]}` };
    case "quote":
      return { tone: "x402", label: "402 Payment Required", detail: `scheme exact · ${e.network} · ${usdc(e.amount)} USDC to ${short(e.payTo)} (PAYMENT-REQUIRED)${e.feeNgn ? ` · ₦${e.ngn?.toLocaleString("en-NG")} + ₦${e.feeNgn.toLocaleString("en-NG")} service fee` : ""}` };
    case "contract-check":
      return { tone: "chain", label: "Soroban purse contract", detail: `buy(${e.utility}, ${usdc(e.amount)} USDC): checking Adaeze's caps and saved destination on-chain` };
    case "contract-ok":
      return { tone: "ok", label: "Contract approved", detail: e.text ?? "caps passed; released exactly this amount to the agent wallet", link: e.link };
    case "contract-refused":
      return { tone: "no", label: "Refused on-chain", detail: e.rule === "destination" ? `the meter is not one Adaeze saved (Error #${e.code}). No USDC moved.` : `the purse contract said no: ${e.rule} limit (Error #${e.code}). No USDC moved.` };
    case "signing":
      return { tone: "x402", label: "Sign and retry", detail: `signed a Soroban auth entry for exactly ${usdc(e.amount)} USDC, retried with PAYMENT-SIGNATURE` };
    case "paid":
      return { tone: "ok", label: "Settled on Stellar Testnet", detail: `the facilitator settled the payment (PAYMENT-RESPONSE) · ₦${e.ngn?.toLocaleString("en-NG")} ${e.utility}`, link: e.link };
    case "release-unknown":
      return { tone: "no", label: "Release not confirmed", detail: `${e.message ?? ""}: kept as an open order and settled on the next message (refund or commit)` };
    case "paid-direct":
      return { tone: "chain", label: "Paid the gateway directly", detail: "the token was issued but the x402 settlement failed, so Mhasibu paid the exact amount to the gateway (recovery only)", link: e.link };
    case "committed":
      return { tone: "chain", label: "Order closed on-chain", detail: "paid and delivered, so the purse contract marks it final (commit); the next top-up can start", link: e.link };
    case "commit-failed":
      return { tone: "no", label: "Commit pending", detail: `${e.message ?? ""} (retried on the next message)` };
    case "refunded":
      return { tone: "chain", label: "Refunded to the purse", detail: `the payment failed, so ${usdc(e.amount)} USDC went back to the purse contract and the cap room was restored`, link: e.link };
    case "refund-failed":
      return { tone: "no", label: "Refund failed", detail: `${e.message ?? ""} (Adaeze asked to check)` };
    case "refused":
      return { tone: "no", label: "Refused by the rules", detail: `${e.rule}: ${e.reason}` };
    case "notify-guardian":
      return { tone: "plain", label: "Adaeze notified", detail: `${e.kind}` };
    case "attack":
      return { tone: "no", label: e.kind === "wrong-destination" ? "Wrong meter attempt" : "Overspend attempt", detail: e.text ?? "" };
    case "payment-failed":
    case "error":
      return { tone: "no", label: "Error", detail: e.message ?? "" };
    default:
      return null;
  }
}

const TONE: Record<Tone, string> = {
  plain: "border-line",
  x402: "border-foreground",
  chain: "border-line bg-surface",
  ok: "border-line border-l-4 border-l-live",
  no: "border-danger/30 bg-danger-soft",
};

export default function AgentLog() {
  const [events, setEvents] = useState<LogEvent[]>([]);
  const [status, setStatus] = useState<Status | null>(null);
  const [live, setLive] = useState(false);
  const [trying, setTrying] = useState<"overspend" | "destination" | null>(null);
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // The status call carries the access code, so the relay sets its cookie first; the live log
    // (which can't send headers) then opens with that cookie.
    let source: EventSource | null = null;
    let closed = false;
    loadStatus().then(setStatus).catch(() => {}).finally(() => {
      if (closed) return;
      source = new EventSource(eventsUrl());
      source.onopen = () => setLive(true);
      source.onerror = () => setLive(false);
      source.onmessage = (m) => setEvents((list) => [...list.slice(-150), JSON.parse(m.data)]);
    });
    return () => { closed = true; source?.close(); };
  }, []);

  useEffect(() => {
    end.current?.scrollIntoView({ behavior: "smooth" });
  }, [events]);

  const rows = events.map((e) => ({ e, row: describe(e) })).filter((r) => r.row);

  return (
    <section className="flex h-full min-h-0 flex-col rounded-[20px] border border-line bg-white">
      <header className="flex items-center justify-between border-b border-line px-5 py-4">
        <div>
          <div className="font-medium">Agent &amp; x402 Log</div>
          <div className="text-sm text-muted">
            {status ? (
              <>
                {status.understander} · {status.phase === 2 ? "limits enforced on-chain" : "limits in code"} ·{" "}
                {status.purseContractLink ? (
                  <a className="underline" href={status.purseContractLink} target="_blank" rel="noreferrer">
                    purse contract {short(status.purseContract ?? "")}
                  </a>
                ) : (
                  "no contract"
                )}
              </>
            ) : (
              "connecting…"
            )}
          </div>
        </div>
        <span className={`flex items-center gap-2 text-sm ${live ? "text-accent" : "text-muted"}`}>
          <span className={`h-2 w-2 rounded-full ${live ? "bg-accent" : "bg-muted"}`} /> {live ? "live" : "offline"}
        </span>
      </header>

      <ol className="flex-1 space-y-2 overflow-y-auto px-4 py-4 font-mono text-[13px] leading-snug">
        {rows.length === 0 && <li className="font-sans text-muted">Waiting for Mama&rsquo;s first message…</li>}
        {rows.map(({ e, row }, i) => (
          <li key={i} className={`rounded-xl border px-3 py-2 ${TONE[row!.tone]}`}>
            <div className="flex justify-between gap-3">
              <span className="font-medium">{row!.label}</span>
              <span className="text-muted">{new Date(e.at).toLocaleTimeString("en-GB")}</span>
            </div>
            <div className="mt-0.5 break-words">{row!.detail}</div>
            {row!.link && (
              <a href={row!.link} target="_blank" rel="noreferrer" className="mt-1 inline-block underline">
                tx {short(e.tx)} on stellar.expert
              </a>
            )}
          </li>
        ))}
        <div ref={end} />
      </ol>

      {status?.demoMode && status.phase === 2 && (
        <div className="space-y-3 border-t border-line px-5 py-3">
          <div className="flex flex-col items-stretch gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
            <p className="text-sm text-muted">Skip Mhasibu&rsquo;s checks and ask the contract for more than Adaeze allows</p>
            <button
              disabled={trying !== null}
              onClick={async () => {
                setTrying("overspend");
                await tryOverspend().finally(() => setTrying(null));
              }}
              className="shrink-0 rounded-[10px] border border-danger px-4 py-2.5 text-sm sm:py-2 font-medium text-danger transition-colors duration-150 hover:bg-danger-soft disabled:opacity-50"
            >
              {trying === "overspend" ? "Asking the contract…" : "Try to take more than the cap"}
            </button>
          </div>
          <div className="flex flex-col items-stretch gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
            <p className="text-sm text-muted">Ask the contract to pay a meter Adaeze never saved</p>
            <button
              disabled={trying !== null}
              onClick={async () => {
                setTrying("destination");
                await tryWrongDestination().finally(() => setTrying(null));
              }}
              className="shrink-0 rounded-[10px] border border-danger px-4 py-2.5 text-sm sm:py-2 font-medium text-danger transition-colors duration-150 hover:bg-danger-soft disabled:opacity-50"
            >
              {trying === "destination" ? "Asking the contract…" : "Try a different meter"}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
