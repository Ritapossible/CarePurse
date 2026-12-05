// The public demo ("Try the demo" in the footer): Mama's chat and the live Agent & x402 Log, then
// who you're chatting as, her limits and what Mhasibu AI can't do. Testnet and the VTpass sandbox only.
import type { Metadata } from "next";
import AgentLog from "@/components/AgentLog";
import Chat from "@/components/Chat";
import DemoDetails from "@/components/DemoDetails";
import SiteFooter from "@/components/SiteFooter";
import SiteHeader from "@/components/SiteHeader";

export const metadata: Metadata = {
  title: "Try the demo · CarePurse",
  description: "Chat with Mhasibu AI as Mama, on the Stellar testnet with the VTpass sandbox's test meter and phone. See her limits and what the agent can't do.",
};

export default function DemoPage() {
  return (
    <div className="min-h-dvh bg-[#fbf9f6]">
      <SiteHeader />
      <main className="mx-auto w-full max-w-6xl px-4 pb-16 pt-8 sm:px-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="max-w-2xl">
            <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-[#8a5a2b]">Live demo</p>
            <h1 className="mt-2 text-3xl font-semibold tracking-[-0.02em] sm:text-4xl">Chat with Mhasibu AI as Mama</h1>
            <p className="mt-3 text-secondary">
              Ask for light, airtime or data in English or Pidgin. Watch every step on the right: the checks, the x402 payment and the
              contract’s answer on Stellar. No sign-up needed.
            </p>
          </div>
          <span className="inline-flex items-center gap-2 rounded-full border border-line bg-white px-3 py-1.5 text-sm text-secondary">
            <span className="h-2 w-2 rounded-full bg-live" /> Stellar testnet · VTpass sandbox
          </span>
        </div>

        <div className="mt-8 grid grid-cols-1 gap-4 md:h-[min(720px,calc(100dvh-140px))] md:grid-cols-[minmax(0,420px)_minmax(0,1fr)]">
          {/* On phones the chat gets its own frame (it draws one itself from the sm breakpoint). */}
          <div className="h-[600px] min-h-0 min-w-0 overflow-hidden rounded-[20px] border border-line sm:overflow-visible sm:rounded-none sm:border-0 md:h-auto">
            <Chat />
          </div>
          <div className="h-[520px] min-h-0 min-w-0 md:h-auto">
            <AgentLog />
          </div>
        </div>

        <div className="mt-10">
          <DemoDetails />
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
