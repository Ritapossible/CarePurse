"use client";
// The public demo's facts: who you are chatting as, her saved numbers, her limits, and what Mhasibu AI
// can't do. Numbers and limits come live from Mhasibu (the demo purse); the Standard plan is the fallback.
import { useEffect, useState } from "react";
import { type DemoSummary, loadStatus } from "@/lib/mhasibu";

const FALLBACK: DemoSummary = {
  mama: "Ngozi",
  guardian: "Adaeze",
  destinations: { electricity: "1111111111111", airtime: "08011111111", data: "08011111111" },
  providers: { disco: "ikeja-electric", network: "mtn" },
  limits: { electricity: { perTopup: 5000, perWeek: 15000 }, airtime: { perTopup: 500, perDay: 1000 }, data: { perTopup: 1000, perDay: 1000 } },
  monthlyCap: 120_000,
  paused: false,
};

const DISCO: Record<string, string> = { "ikeja-electric": "Ikeja Electric", "eko-electric": "Eko Electric", "abuja-electric": "Abuja Electric" };
const NETWORK: Record<string, string> = { mtn: "MTN", airtel: "Airtel", glo: "Glo", etisalat: "9mobile" };
const naira = (n: number) => `₦${Math.round(n).toLocaleString("en-NG")}`;
const group = (n: string, sizes: number[]) => {
  const out: string[] = [];
  let i = 0;
  for (const s of sizes) { out.push(n.slice(i, i + s)); i += s; }
  if (i < n.length) out.push(n.slice(i));
  return out.filter(Boolean).join(" ");
};
type Limit = DemoSummary["limits"]["electricity"];
const period = (l: Limit) =>
  l.perDay ? `${naira(l.perDay)} a day` : l.perWeek ? `${naira(l.perWeek)} a week` : l.perMonth ? `${naira(l.perMonth)} a month` : "No period limit";

const CANNOT = [
  { title: "Pay any other meter or phone", text: "Only the two numbers above. A number typed in the chat is never paid: she’s told only her daughter can change numbers, and her daughter is asked." },
  { title: "Go over a limit", text: "Not even if asked nicely or tricked. Mhasibu AI checks first, then the purse contract on Stellar checks again and refuses anything over the cap." },
  { title: "Change the rules", text: "Limits, numbers, pause and withdraw belong to the daughter. Each change needs her own wallet’s signature." },
  { title: "Send money anywhere else", text: "It signs short-lived x402 payments in testnet USDC to CarePurse’s own payment gateway only. Any other address, network or price is rejected." },
  { title: "Buy while the purse is paused", text: "When the daughter pauses the purse, every top-up stops until she resumes it." },
  { title: "Buy anything but light, airtime and data", text: "Cable TV (DStv, GOtv, StarTimes) comes later. Everything else is out of scope." },
];

const TRY = [
  { ask: "Light don almost finish", shows: "a normal electricity top-up and a token" },
  { ask: "Buy ₦20,000 light", shows: "the per top-up limit at work" },
  { ask: "Send airtime to 08031234567", shows: "that only her daughter can add a number" },
  { ask: "How much is left?", shows: "what she can still spend today and this week" },
];

export default function DemoDetails() {
  const [demo, setDemo] = useState<DemoSummary>(FALLBACK);
  useEffect(() => {
    loadStatus().then((s) => { if (s.demo) setDemo(s.demo); }).catch(() => {});
  }, []);

  const rows: [string, Limit][] = [["Electricity", demo.limits.electricity], ["Airtime", demo.limits.airtime], ["Data", demo.limits.data]];

  return (
    <div className="space-y-6">
      <div className="grid gap-6 lg:grid-cols-2">
        <section aria-labelledby="demo-who" className="rounded-[20px] border border-line bg-white p-6">
          <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-[#8a5a2b]">You’re chatting as</p>
          <h2 id="demo-who" className="mt-2 text-xl font-semibold">Mama {demo.mama}</h2>
          <p className="mt-1 text-sm text-secondary">Her daughter {demo.guardian} funded the purse and saved these numbers. They’re the VTpass sandbox’s test numbers, so every top-up works and nothing real is bought.</p>
          <dl className="mt-5 divide-y divide-line border-y border-line">
            <div className="flex items-baseline justify-between gap-4 py-3">
              <dt className="text-secondary">Prepaid meter</dt>
              <dd className="text-right"><span className="whitespace-nowrap font-mono">{group(demo.destinations.electricity, [4, 4, 5])}</span><span className="block text-xs text-muted">{DISCO[demo.providers.disco] ?? demo.providers.disco}</span></dd>
            </div>
            <div className="flex items-baseline justify-between gap-4 py-3">
              <dt className="text-secondary">Phone</dt>
              <dd className="text-right"><span className="whitespace-nowrap font-mono">{group(demo.destinations.airtime, [4, 3, 4])}</span><span className="block text-xs text-muted">{NETWORK[demo.providers.network] ?? demo.providers.network} · airtime and data</span></dd>
            </div>
          </dl>
          {demo.paused && <p className="mt-4 rounded-xl bg-danger-soft px-4 py-3 text-sm text-danger">The demo purse is paused right now, so Mhasibu AI will refuse every top-up.</p>}
        </section>

        <section aria-labelledby="demo-limits" className="rounded-[20px] border border-line bg-white p-6">
          <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-[#8a5a2b]">Her limits</p>
          <h2 id="demo-limits" className="mt-2 text-xl font-semibold">What she can spend</h2>
          <p className="mt-1 text-sm text-secondary">Set by {demo.guardian}, checked by Mhasibu AI, then enforced by the purse contract on Stellar.</p>
          <table className="mt-5 w-full text-left text-[15px]">
            <thead>
              <tr className="border-b border-line text-xs uppercase tracking-[0.08em] text-muted">
                <th scope="col" className="py-2 font-medium">Bill</th>
                <th scope="col" className="py-2 font-medium">Per top-up</th>
                <th scope="col" className="py-2 text-right font-medium">In total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.map(([label, l]) => (
                <tr key={label}>
                  <th scope="row" className="py-3 font-medium">{label}</th>
                  <td className="whitespace-nowrap py-3">{l.perTopup ? naira(l.perTopup) : "No limit"}</td>
                  <td className="whitespace-nowrap py-3 text-right">{period(l)}</td>
                </tr>
              ))}
              <tr>
                <th scope="row" className="py-3 font-medium">All bills</th>
                <td className="py-3 text-muted">·</td>
                <td className="whitespace-nowrap py-3 text-right">{naira(demo.monthlyCap)} a month</td>
              </tr>
            </tbody>
          </table>
          <p className="mt-4 text-xs text-muted">Days start at midnight and weeks on Monday, Lagos time. Amounts are what Mama receives.</p>
        </section>
      </div>

      <section aria-labelledby="demo-cannot" className="rounded-[20px] border border-line bg-white p-6">
        <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-[#8a5a2b]">Guardrails</p>
        <h2 id="demo-cannot" className="mt-2 text-xl font-semibold">What Mhasibu AI can’t do</h2>
        <p className="mt-1 text-sm text-secondary">These rules live in code and in the purse contract, not in the AI’s instructions, so no message can talk it out of them.</p>
        <ul className="mt-5 grid gap-x-8 gap-y-5 sm:grid-cols-2 lg:grid-cols-3">
          {CANNOT.map((c) => (
            <li key={c.title} className="flex gap-3">
              <span aria-hidden="true" className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-danger-soft text-danger">
                <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
              </span>
              <div>
                <h3 className="font-medium">{c.title}</h3>
                <p className="mt-1 text-sm text-secondary">{c.text}</p>
              </div>
            </li>
          ))}
        </ul>
      </section>

      <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
        <section aria-labelledby="demo-try" className="rounded-[20px] border border-line bg-white p-6">
          <h2 id="demo-try" className="text-lg font-semibold">Things to try</h2>
          <ul className="mt-4 divide-y divide-line">
            {TRY.map((t) => (
              <li key={t.ask} className="flex flex-col gap-1 py-3 sm:flex-row sm:items-baseline sm:justify-between sm:gap-6">
                <span className="font-medium">“{t.ask}”</span>
                <span className="text-sm text-secondary sm:text-right">Shows {t.shows}</span>
              </li>
            ))}
          </ul>
        </section>
        <section aria-labelledby="demo-know" className="rounded-[20px] bg-foreground p-6 text-background">
          <h2 id="demo-know" className="text-lg font-semibold">Good to know</h2>
          <ul className="mt-4 space-y-3 text-sm text-background/80">
            <li><strong className="text-background">No real money.</strong> Payments are real transactions on the Stellar testnet; top-ups come from the VTpass sandbox, so tokens and airtime are test values.</li>
            <li><strong className="text-background">Shared by every visitor.</strong> If today’s limit is already used, Mhasibu AI will say so. That’s the limit working.</li>
            <li><strong className="text-background">Fair use.</strong> Up to 15 messages a minute per visitor.</li>
          </ul>
        </section>
      </div>
    </div>
  );
}
