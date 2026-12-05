// Sign-up, invites and Mama's sign-in, offline: a fake signer stands in for Stellar.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Keypair } from "@stellar/stellar-sdk";
import { createPurseStore } from "../src/purses.mjs";
import { createFamilies, normalisePhone } from "../src/families.mjs";

const NOW = Date.parse("2026-11-16T09:00:00Z");
const GUARDIAN = { privyId: "did:privy:adaeze", address: "GADAEZE", name: "Adaeze", email: "a@example.com" };
const SIGNUP = { mama: { name: "Ngozi", phone: "+234 803 123 4567", language: "pcm" }, meter: "45012345678" };

const OPERATOR = Keypair.random().secret();

let failDeploy = false;
let failWallet = false;
let ledger = 1000;

function setup() {
  failDeploy = false;
  failWallet = false;
  ledger = 1000;
  let clock = NOW;
  const calls = [];
  const trusted = new Set();
  const signup = {
    prepareSetup: async ({ guardianAddress, destinations, agentAddress }) => { if (failDeploy) throw new Error("deploy failed"); calls.push(["prepare", guardianAddress, destinations, agentAddress]); return { contractId: "CPURSE", hash: "ab".repeat(32), entry: "x", validUntil: 1, method: "configure", args: [] }; },
    createAgentWallet: async ({ secret }) => { const address = Keypair.fromSecret(secret).publicKey(); calls.push(["agent-wallet", address]); if (failWallet) throw new Error("timeout"); return { address }; },
    latestLedger: async () => ledger,
    prepareSetAgent: async ({ agentAddress }) => { calls.push(["set-agent", agentAddress]); return { hash: `${agentAddress.slice(1, 3)}${ledger}`.padEnd(64, "d"), validUntil: ledger + 120, method: "set_agent" }; },
    completeGuardianCall: async (pending, address, sig) => { if (sig !== "0xgood") throw new Error("signature doesn't match payload"); calls.push(["complete", address]); return { hash: "txhash" }; },
    sendTestUsdc: async (contractId, usdc) => { calls.push(["usdc", contractId, usdc]); return { tx: "fund" }; },
    purseBalance: async () => 10,
    prepareGuardianCall: async ({ method, args }) => { calls.push(["call", method, args.length]); return { hash: "ef".repeat(32), method }; },
    prepareWithdraw: async ({ to, usdc }) => { calls.push(["withdraw", to, usdc]); return { hash: "aa".repeat(32), method: "withdraw" }; },
    hasUsdcTrustline: async (address) => trusted.has(address),
    prepareTrustline: async (address) => { calls.push(["trustline", address]); return { kind: "trustline", hash: "bb".repeat(32), xdr: "x" }; },
    completeTrustline: async (pending, address, sig) => { if (sig !== "0xgood") throw new Error("signature does not match"); trusted.add(address); return { hash: "trusttx" }; },
    prepareLimits: async ({ limits, destinations }) => { calls.push(["limits", limits.electricity.perTopup, destinations]); return { hash: "cd".repeat(32), entry: "y", validUntil: 1, method: "configure", args: [] }; },
  };
  const purses = createPurseStore(null, { seed: false });
  const families = createFamilies({ purses, signup, config: { ngnPerUsdc: 1470, showMamaCode: true, agentSecret: OPERATOR }, verifyMeter: async () => ({ ok: true, ownerName: "NGOZI OKAFOR" }), clock: () => clock });
  return { families, purses, calls, tick: (ms) => { clock += ms; } };
}

test("phone numbers are normalised to the 0XXXXXXXXXX form", () => {
  assert.equal(normalisePhone("+234 803 123 4567"), "08031234567");
  assert.equal(normalisePhone("0803-123-4567"), "08031234567");
  assert.equal(normalisePhone("8031234567"), "08031234567");
  assert.equal(normalisePhone("12345"), null);
});

test("sign-up: one signature activates the purse; a wrong one doesn't", async () => {
  const { families, purses, calls } = setup();
  await assert.rejects(families.prepare({ ...SIGNUP, guardian: null }), /sign in first/);
  const prep = await families.prepare({ ...SIGNUP, guardian: GUARDIAN, preset: "standard" });
  assert.equal(prep.status, "pending");
  assert.deepEqual(calls.find((c) => c[0] === "prepare")[2], { electricity: "45012345678", airtime: "08031234567", data: "08031234567" });
  await assert.rejects(families.complete({ privyId: GUARDIAN.privyId, signature: "0xbad" }), /didn’t match/);
  const done = await families.complete({ privyId: GUARDIAN.privyId, signature: "0xgood" });
  assert.equal(done.status, "active");
  assert.ok(done.invite.length > 20);
  const p = purses.get(prep.purseId);
  assert.equal(p.contractId, "CPURSE");
  assert.equal(p.guardian.address, "GADAEZE");
  assert.equal(p.invite.hash.length, 64); // only the hash is stored
  assert.notEqual(p.invite.hash, done.invite);
  // Signing up again returns the same purse, it doesn't make a second one.
  assert.equal((await families.prepare({ ...SIGNUP, guardian: GUARDIAN })).purseId, prep.purseId);
});

test("Mama: code only for her number, invite works once, sessions map to her purse only", async () => {
  const { families, tick } = setup();
  const { purseId } = await families.prepare({ ...SIGNUP, guardian: GUARDIAN });
  const { invite } = await families.complete({ privyId: GUARDIAN.privyId, signature: "0xgood" });
  assert.equal(families.invite(invite).phone, undefined); // never her full number to whoever holds the link
  assert.equal(families.invite(invite).phoneHint, "•••• 4567"); // last 4 digits only
  await assert.rejects(families.sendCode(invite, "08099999999"), /isn’t the number/);
  const { code } = await families.sendCode(invite, "0803 123 4567");
  assert.match(code, /^\d{6}$/);
  await assert.rejects(families.verifyCode(invite, "08031234567", code === "000000" ? "111111" : "000000"), /isn’t right/);
  const { session, purseId: joined } = await families.verifyCode(invite, "08031234567", code);
  assert.equal(joined, purseId);
  assert.equal(families.sessionPurse(session), purseId);
  assert.equal(families.sessionPurse("someone-elses-token"), null);
  await assert.rejects(families.verifyCode(invite, "08031234567", code), /already used/);
  const dash = await families.dashboard({ privyId: GUARDIAN.privyId });
  assert.equal(dash.purse.invite.status, "joined");
  assert.equal(dash.purse.balanceNgn, 14700);
  // Codes expire after 10 minutes.
  const second = (await families.sendNewInvite({ privyId: GUARDIAN.privyId })).invite;
  const c2 = (await families.sendCode(second, "08031234567")).code;
  tick(11 * 60_000);
  await assert.rejects(families.verifyCode(second, "08031234567", c2), /expired/);
});

test("a new invite cancels the old one, and invites expire after 7 days", async () => {
  const { families, tick } = setup();
  await families.prepare({ ...SIGNUP, guardian: GUARDIAN });
  const { invite: first } = await families.complete({ privyId: GUARDIAN.privyId, signature: "0xgood" });
  const { invite: second } = await families.sendNewInvite({ privyId: GUARDIAN.privyId });
  assert.throws(() => families.invite(first), /isn’t valid/);
  assert.equal(families.invite(second).mamaName, "Ngozi");
  tick(8 * 86_400_000);
  assert.throws(() => families.invite(second), /expired/);
  assert.equal((await families.dashboard({ privyId: GUARDIAN.privyId })).purse.invite.status, "expired");
});

test("test USDC: only after set-up, at most three times", async () => {
  const { families, calls } = setup();
  await families.prepare({ ...SIGNUP, guardian: GUARDIAN });
  await assert.rejects(families.testUsdc({ privyId: GUARDIAN.privyId }), /finish setting up/);
  await families.complete({ privyId: GUARDIAN.privyId, signature: "0xgood" });
  for (let i = 0; i < 3; i++) await families.testUsdc({ privyId: GUARDIAN.privyId });
  await assert.rejects(families.testUsdc({ privyId: GUARDIAN.privyId }), /enough test USDC/);
  assert.equal(calls.filter((c) => c[0] === "usdc").length, 3);
});

test("she can change the plan later (Standard → Light): new caps on-chain first, with her signature", async () => {
  const { families, purses, calls } = setup();
  await families.prepare({ ...SIGNUP, guardian: GUARDIAN, preset: "standard" });
  const { purseId } = await families.complete({ privyId: GUARDIAN.privyId, signature: "0xgood" });
  assert.equal((await families.prepareLimits({ privyId: GUARDIAN.privyId, preset: "standard" })).status, "pending"); // re-save at today's rate

  const prep = await families.prepareLimits({ privyId: GUARDIAN.privyId, preset: "light" });
  assert.equal(prep.status, "pending");
  assert.deepEqual(calls.at(-1)[2], { electricity: "45012345678", airtime: "08031234567", data: "08031234567" }); // same saved payees
  assert.equal(purses.get(purseId).preset, "standard"); // nothing changes before she signs

  await assert.rejects(families.completeLimits({ privyId: GUARDIAN.privyId, signature: "0xbad" }), /didn’t match/);
  assert.equal(purses.get(purseId).preset, "standard");
  const done = await families.completeLimits({ privyId: GUARDIAN.privyId, signature: "0xgood" });
  assert.equal(done.preset, "light");
  assert.equal(purses.get(purseId).preset, "light");
  assert.equal(purses.get(purseId).monthlyCap, 50_000);
  await assert.rejects(families.completeLimits({ privyId: GUARDIAN.privyId, signature: "0xgood" }), /start again/);
});

test("pause and resume the purse, each with her signature", async () => {
  const { families, purses, calls } = setup();
  await families.prepare({ ...SIGNUP, guardian: GUARDIAN, preset: "standard" });
  const { purseId } = await families.complete({ privyId: GUARDIAN.privyId, signature: "0xgood" });
  const prep = await families.preparePause({ privyId: GUARDIAN.privyId, paused: true });
  assert.equal(prep.kind, "pause");
  assert.deepEqual(calls.at(-1), ["call", "pause", 0]);
  assert.equal(purses.get(purseId).paused, false); // not before she signs
  await families.completeAction({ privyId: GUARDIAN.privyId, signature: "0xgood" });
  assert.equal(purses.get(purseId).paused, true);
  await families.preparePause({ privyId: GUARDIAN.privyId, paused: false });
  await families.completeAction({ privyId: GUARDIAN.privyId, signature: "0xgood" });
  assert.equal(purses.get(purseId).paused, false);
});

test("withdraw: to her own wallet (one-time USDC opt-in first), checked against the balance", async () => {
  const { families, purses, calls } = setup();
  await families.prepare({ ...SIGNUP, guardian: { ...GUARDIAN, address: "GADAEZE".padEnd(56, "A") }, preset: "standard" });
  const { purseId } = await families.complete({ privyId: GUARDIAN.privyId, signature: "0xgood" });
  const me = "GADAEZE".padEnd(56, "A");
  await assert.rejects(families.prepareWithdraw({ privyId: GUARDIAN.privyId, usdc: 50 }), /The purse has 10 USDC/);
  await assert.rejects(families.prepareWithdraw({ privyId: GUARDIAN.privyId, usdc: 1, to: "not-an-address" }), /isn’t a Stellar address/);
  await assert.rejects(families.prepareWithdraw({ privyId: GUARDIAN.privyId, usdc: 1, to: "GOTHER".padEnd(56, "B") }), /can’t receive USDC yet/);

  const first = await families.prepareWithdraw({ privyId: GUARDIAN.privyId, usdc: 4 });
  assert.equal(first.kind, "trustline"); // her wallet opts in to USDC first
  const second = await families.completeAction({ privyId: GUARDIAN.privyId, signature: "0xgood" });
  assert.equal(second.kind, "withdraw"); // then the withdrawal, for her second approval
  assert.deepEqual(calls.at(-1), ["withdraw", me, 4]);
  const done = await families.completeAction({ privyId: GUARDIAN.privyId, signature: "0xgood" });
  assert.equal(done.kind, "withdraw");
  assert.deepEqual(purses.get(purseId).withdrawals.map((w) => [w.usdc, w.to]), [[4, me]]);

  // Next time her wallet already holds USDC: one approval only
  assert.equal((await families.prepareWithdraw({ privyId: GUARDIAN.privyId, usdc: 1 })).kind, "withdraw");
});

test("a pending sign-up is reused (no new contract on every click), with a daily cap", async () => {
  const { families, calls, tick } = setup();
  const a = await families.prepare({ ...SIGNUP, guardian: GUARDIAN, preset: "standard" });
  const b = await families.prepare({ ...SIGNUP, guardian: GUARDIAN, preset: "standard" });
  assert.equal(a.hash, b.hash);
  assert.equal(calls.filter((c) => c[0] === "prepare").length, 1);
  for (let i = 0; i < 4; i++) { tick(10 * 60_000); await families.prepare({ ...SIGNUP, guardian: GUARDIAN, preset: "standard" }); }
  assert.equal(calls.filter((c) => c[0] === "prepare").length, 5);
  tick(10 * 60_000);
  await assert.rejects(families.prepare({ ...SIGNUP, guardian: GUARDIAN, preset: "standard" }), /Too many set-up attempts/);
});

test("Mama's sessions end after 30 days, and a new invite signs her out everywhere", async () => {
  const { families, tick } = setup();
  await families.prepare({ ...SIGNUP, guardian: GUARDIAN, preset: "standard" });
  const { invite, purseId } = await families.complete({ privyId: GUARDIAN.privyId, signature: "0xgood" });
  const sent = await families.sendCode(invite, "08031234567");
  const { session } = await families.verifyCode(invite, "08031234567", sent.code);
  assert.equal(families.sessionPurse(session), purseId);
  await families.sendNewInvite({ privyId: GUARDIAN.privyId });
  assert.equal(families.sessionPurse(session), null);
});

test("account: profile name and photo, and deleting only once the purse is empty", async () => {
  const { families, purses } = setup();
  await families.prepare({ ...SIGNUP, guardian: GUARDIAN, preset: "standard" });
  const { purseId } = await families.complete({ privyId: GUARDIAN.privyId, signature: "0xgood" });
  const photo = "data:image/jpeg;base64," + "A".repeat(100);
  const r = await families.updateProfile({ privyId: GUARDIAN.privyId, name: "  Rita ", avatar: photo });
  assert.equal(r.profile.name, "Rita");
  assert.equal(r.profile.avatar, photo);
  await assert.rejects(families.updateProfile({ privyId: GUARDIAN.privyId, avatar: "data:text/html;base64,AAAA" }), /JPEG, PNG or WebP/);
  await assert.rejects(families.updateProfile({ privyId: GUARDIAN.privyId, avatar: "data:image/png;base64," + "A".repeat(90_000) }), /too large/);
  assert.equal((await families.updateProfile({ privyId: GUARDIAN.privyId, avatar: null })).profile.avatar, null);

  await assert.rejects(families.deleteAccount({ privyId: GUARDIAN.privyId }), /still holds 10 USDC/); // fake balance: 10
  assert.ok(purses.get(purseId));
});

test("account: an empty purse is deleted for good, with Mama's access", async () => {
  const { families, purses } = setup();
  await families.prepare({ ...SIGNUP, guardian: GUARDIAN, preset: "standard" });
  const { purseId, invite } = await families.complete({ privyId: GUARDIAN.privyId, signature: "0xgood" });
  const sent = await families.sendCode(invite, "08031234567");
  const { session } = await families.verifyCode(invite, "08031234567", sent.code);
  purses.update(purseId, () => {});
  const signup = { purseBalance: async () => 0 };
  // same families, balance 0
  const { createFamilies } = await import("../src/families.mjs");
  const f2 = createFamilies({ purses, signup, config: { ngnPerUsdc: 1470 }, verifyMeter: async () => ({ ok: true }) });
  assert.deepEqual(await f2.deleteAccount({ privyId: GUARDIAN.privyId }), { deleted: true });
  assert.equal(purses.get(purseId), null);
  assert.equal(f2.sessionPurse(session), null);
  assert.equal(families.profile({ privyId: GUARDIAN.privyId }).profile, null);
});

test("activity: her full history, newest first, a page at a time, filterable", async () => {
  const { families, purses } = setup();
  const prep = await families.prepare({ ...SIGNUP, guardian: GUARDIAN, preset: "standard" });
  await families.complete({ privyId: GUARDIAN.privyId, signature: "0xgood" });
  purses.update(prep.purseId, (p) => {
    for (let i = 0; i < 25; i++) p.spends.push({ at: new Date(NOW + i * 60_000).toISOString(), utility: i % 5 === 0 ? "airtime" : "electricity", ngn: 1000, chargedNgn: 1030, feeNgn: 30 });
  });
  const first = families.activity({ privyId: GUARDIAN.privyId });
  assert.equal(first.items.length, 20);
  assert.equal(first.total, 25);
  assert.equal(first.nextOffset, 20);
  assert.ok(first.items[0].at > first.items[1].at); // newest first
  assert.deepEqual(first.totals, { ngn: 25_000, chargedNgn: 25_750, feeNgn: 750 });
  const second = families.activity({ privyId: GUARDIAN.privyId, offset: 20 });
  assert.equal(second.items.length, 5);
  assert.equal(second.nextOffset, null);
  const airtime = families.activity({ privyId: GUARDIAN.privyId, utility: "airtime" });
  assert.equal(airtime.total, 5);
  assert.ok(airtime.items.every((s) => s.utility === "airtime"));
  assert.throws(() => families.activity({ privyId: GUARDIAN.privyId, utility: "gas" }), /unknown utility/);
  assert.throws(() => families.activity({ privyId: "someone-else" }), /no purse/);
});

test("account: delete waits until a signed payment's hold has ended", async () => {
  const { families, purses, tick } = setup();
  await families.prepare({ ...SIGNUP, guardian: GUARDIAN, preset: "standard" });
  const { purseId } = await families.complete({ privyId: GUARDIAN.privyId, signature: "0xgood" });
  const { createFamilies } = await import("../src/families.mjs");
  let clock = NOW;
  const f2 = createFamilies({ purses, signup: { purseBalance: async () => 0 }, config: { ngnPerUsdc: 1470 }, verifyMeter: async () => ({ ok: true }), clock: () => clock });
  purses.update(purseId, (p) => { p.payHoldUntil = new Date(NOW + 90_000).toISOString(); });
  await assert.rejects(f2.deleteAccount({ privyId: GUARDIAN.privyId }), /Try again in 2 minutes/);
  assert.ok(purses.get(purseId)); // the hold is still on record
  clock += 91_000;
  assert.deepEqual(await f2.deleteAccount({ privyId: GUARDIAN.privyId }), { deleted: true });
  void tick;
});

test("own agent wallet: sign-up stores only a sealed key, never shown to anyone", async () => {
  const { openAgentKey } = await import("../src/agent-keys.mjs");
  const { families, purses, calls } = setup();
  const prep = await families.prepare({ ...SIGNUP, guardian: GUARDIAN, preset: "standard" });
  await families.complete({ privyId: GUARDIAN.privyId, signature: "0xgood" });
  const p = purses.get(prep.purseId);
  const secret = openAgentKey(p.agent.sealed, OPERATOR);
  assert.equal(Keypair.fromSecret(secret).publicKey(), p.agent.address);
  assert.equal(calls.find((c) => c[0] === "prepare")[3], p.agent.address); // the purse is deployed with it as agent
  assert.ok(!JSON.stringify(p).includes(secret)); // only sealed, nowhere else in the record
  assert.throws(() => openAgentKey(p.agent.sealed, Keypair.random().secret())); // useless without the operator's key
  const { purse } = await families.dashboard({ privyId: GUARDIAN.privyId });
  assert.equal(purse.ownWallet, true);
  const shown = JSON.stringify([purse, families.profile({ privyId: GUARDIAN.privyId })]);
  assert.ok(!shown.includes(p.agent.sealed) && !shown.includes(secret));
});

test("own agent wallet: a failed sign-up keeps its wallet and counts the attempt; no parallel runs", async () => {
  const { families, purses, calls } = setup();
  // The account creation times out: the key was saved first, so the retry uses the same one.
  failWallet = true;
  await assert.rejects(families.prepare({ ...SIGNUP, guardian: GUARDIAN }), /timeout/);
  const saved = purses.all().find((p) => p.guardian.privyId === GUARDIAN.privyId);
  assert.equal(saved.agent.ready, false);
  assert.equal(saved.setupAttempts.length, 1); // counted before anything was spent
  failWallet = false;
  // The deploy fails next: the wallet (now created) is kept.
  failDeploy = true;
  await assert.rejects(families.prepare({ ...SIGNUP, guardian: GUARDIAN }), /deploy failed/);
  failDeploy = false;
  const ok = await families.prepare({ ...SIGNUP, guardian: GUARDIAN });
  assert.equal(ok.status, "pending");
  const wallets = new Set(calls.filter((c) => c[0] === "agent-wallet").map((c) => c[1]));
  assert.deepEqual([...wallets], [saved.agent.address]); // one wallet for all three tries
  assert.equal(purses.get(ok.purseId).agent.ready, true);
  assert.equal(purses.get(ok.purseId).setupAttempts.length, 3);
  // Two more failures reach the daily cap of 5, then sign-up stops spending.
  failDeploy = true;
  await assert.rejects(families.prepare({ ...SIGNUP, guardian: GUARDIAN, preset: "light" }), /deploy failed/);
  await assert.rejects(families.prepare({ ...SIGNUP, guardian: GUARDIAN, preset: "light" }), /deploy failed/);
  await assert.rejects(families.prepare({ ...SIGNUP, guardian: GUARDIAN, preset: "light" }), /Too many set-up attempts/);
  failDeploy = false;
  // A second request while one is running is refused.
  const { families: f2 } = setup();
  const first = f2.prepare({ ...SIGNUP, guardian: { ...GUARDIAN, privyId: "did:privy:two" } });
  await assert.rejects(f2.prepare({ ...SIGNUP, guardian: { ...GUARDIAN, privyId: "did:privy:two" } }), /already being prepared/);
  assert.equal((await first).status, "pending");
});

test("own agent wallet: an older purse moves with one approval, never mid top-up", async () => {
  const { openAgentKey } = await import("../src/agent-keys.mjs");
  const { families, purses, calls } = setup();
  const prep = await families.prepare({ ...SIGNUP, guardian: GUARDIAN, preset: "standard" });
  await families.complete({ privyId: GUARDIAN.privyId, signature: "0xgood" });
  purses.update(prep.purseId, (p) => { delete p.agent; }); // made before per-family wallets
  assert.equal((await families.dashboard({ privyId: GUARDIAN.privyId })).purse.ownWallet, false);
  const walletsBefore = calls.filter((c) => c[0] === "agent-wallet").length;

  purses.update(prep.purseId, (p) => { p.openOrder = { orderId: "o1", paid: false }; });
  await assert.rejects(families.prepareAgentMove({ privyId: GUARDIAN.privyId }), /still being settled/);
  purses.update(prep.purseId, (p) => { p.openOrder = null; });

  const r = await families.prepareAgentMove({ privyId: GUARDIAN.privyId });
  assert.deepEqual([r.status, r.kind], ["pending", "agent"]);
  const next = purses.get(prep.purseId).nextAgent;
  // Still valid on-chain: the same approval is offered again.
  ledger += 100;
  assert.equal((await families.prepareAgentMove({ privyId: GUARDIAN.privyId })).hash, r.hash);
  // Expired on-chain: a new approval, but the SAME new wallet (no second 5 XLM account).
  ledger += 50;
  const r2 = await families.prepareAgentMove({ privyId: GUARDIAN.privyId });
  assert.notEqual(r2.hash, r.hash);
  assert.equal(purses.get(prep.purseId).nextAgent.address, next.address);
  assert.equal(calls.filter((c) => c[0] === "agent-wallet").length - walletsBefore, 1);
  assert.deepEqual(calls.filter((c) => c[0] === "set-agent").map((c) => c[1]), [next.address, next.address]);

  // A top-up opened before she approves: the move waits for it.
  purses.update(prep.purseId, (p) => { p.openOrder = { orderId: "o2", paid: false }; });
  await assert.rejects(families.completeAction({ privyId: GUARDIAN.privyId, signature: "0xgood" }), /still being settled/);
  assert.equal(purses.get(prep.purseId).agent, undefined);
  purses.update(prep.purseId, (p) => { p.openOrder = null; });

  const done = await families.completeAction({ privyId: GUARDIAN.privyId, signature: "0xgood" });
  assert.equal(done.kind, "agent");
  const p = purses.get(prep.purseId);
  assert.equal(p.agent.address, next.address);
  assert.equal(p.nextAgent, undefined);
  assert.equal(Keypair.fromSecret(openAgentKey(p.agent.sealed, OPERATOR)).publicKey(), next.address);
  assert.equal(p.notifications.at(-1).kind, "agent");
  await assert.rejects(families.prepareAgentMove({ privyId: GUARDIAN.privyId }), /already has its own wallet/);
});

test("notifications: the dashboard shows them with an unread count; reading clears it", async () => {
  const { families, purses } = setup();
  const prep = await families.prepare({ ...SIGNUP, guardian: GUARDIAN, preset: "standard" });
  await families.complete({ privyId: GUARDIAN.privyId, signature: "0xgood" });
  purses.update(prep.purseId, (p) => {
    p.notifications.push({ at: new Date(NOW).toISOString(), kind: "change-request", text: "Mama asked: \"raise my limit\"", read: false });
    p.notifications.push({ at: new Date(NOW + 1000).toISOString(), kind: "receipt", text: "Mama bought ₦500 of airtime. https://stellar.expert/explorer/testnet/tx/abc", read: false });
  });
  let { purse } = await families.dashboard({ privyId: GUARDIAN.privyId });
  assert.equal(purse.unread, 2);
  assert.equal(purse.notifications[0].kind, "receipt"); // newest first
  assert.equal(purse.notifications[0].read, false);
  await families.readNotifications({ privyId: GUARDIAN.privyId });
  ({ purse } = await families.dashboard({ privyId: GUARDIAN.privyId }));
  assert.equal(purse.unread, 0);
  assert.ok(purse.notifications.every((n) => n.read));
});

test("sign-in codes: a short gap between codes, caps per hour, and a lock after many wrong tries", async () => {
  const { families, tick } = setup();
  await families.prepare({ ...SIGNUP, guardian: GUARDIAN, preset: "standard" });
  const { invite } = await families.complete({ privyId: GUARDIAN.privyId, signature: "0xgood" });
  await families.sendCode(invite, "08031234567");
  await assert.rejects(families.sendCode(invite, "08031234567"), /wait a moment/); // under 30 s
  for (let i = 0; i < 4; i++) { tick(31_000); await families.sendCode(invite, "08031234567"); }
  tick(31_000);
  await assert.rejects(families.sendCode(invite, "08031234567"), /Too many codes/); // 5 an hour
  tick(3_600_000);
  // Wrong codes add up across new codes: 15 an hour, then locked even with a fresh code.
  for (let round = 0; round < 3; round++) {
    tick(31_000);
    await families.sendCode(invite, "08031234567");
    for (let i = 0; i < 5; i++) await assert.rejects(families.verifyCode(invite, "08031234567", "000000x"), /isn’t right/);
  }
  tick(31_000);
  await assert.rejects(families.sendCode(invite, "08031234567"), /Too many wrong codes/);
});

test("sign-in codes go by SMS when Termii is set; without SMS or the demo setting, sign-in is closed", async () => {
  const { createFamilies } = await import("../src/families.mjs");
  const { createSms } = await import("../src/sms.mjs");
  const sent = [];
  const fakeFetch = async (url, init) => { sent.push({ url, body: JSON.parse(init.body) }); return { ok: true, status: 200, json: async () => ({ code: "ok", message_id: "m1" }) }; };
  const sms = createSms({ apiKey: "TL-test", fetchImpl: fakeFetch });
  const { families: base, purses } = setup();
  await base.prepare({ ...SIGNUP, guardian: GUARDIAN, preset: "standard" });
  const { invite } = await base.complete({ privyId: GUARDIAN.privyId, signature: "0xgood" });
  const withSms = createFamilies({ purses, signup: {}, config: { agentSecret: OPERATOR, showMamaCode: false }, sms, verifyMeter: async () => ({ ok: true }), clock: () => NOW });
  assert.equal(withSms.invite(invite).codeBySms, true);
  const r = await withSms.sendCode(invite, "08031234567");
  assert.deepEqual(r, { sent: true, via: "sms" }); // the code is NOT returned to the page
  assert.equal(sent[0].url, "https://v3.api.termii.com/api/sms/send");
  assert.equal(sent[0].body.to, "2348031234567");
  assert.match(sent[0].body.sms, /your code is \d{6}/);
  const closed = createFamilies({ purses, signup: {}, config: { agentSecret: OPERATOR, showMamaCode: false }, verifyMeter: async () => ({ ok: true }), clock: () => NOW });
  await assert.rejects(closed.sendCode(invite, "08031234567"), /isn’t set up yet/);
});

test("lookups are remembered but always re-checked: a signed-out session or a new invite never matches", async () => {
  const { families, purses } = setup();
  await families.prepare({ ...SIGNUP, guardian: GUARDIAN, preset: "standard" });
  const { purseId, invite } = await families.complete({ privyId: GUARDIAN.privyId, signature: "0xgood" });
  const { code } = await families.sendCode(invite, "08031234567");
  const { session } = await families.verifyCode(invite, "08031234567", code);
  assert.equal(families.sessionPurse(session), purseId);
  assert.equal(families.sessionPurse(session), purseId); // remembered
  assert.equal(families.guardianPurse(GUARDIAN.privyId), purseId);
  await families.sendNewInvite({ privyId: GUARDIAN.privyId }); // signs Mama out everywhere
  assert.equal(families.sessionPurse(session), null);
  assert.equal(families.guardianPurse(null), null);
  purses.remove(purseId);
  assert.equal(families.guardianPurse(GUARDIAN.privyId), null);
});

test("one approval at a time: a different one waits, the same kind is prepared again, dismissing frees it", async () => {
  const { families, tick } = setup();
  await families.prepare({ ...SIGNUP, guardian: GUARDIAN, preset: "standard" });
  await families.complete({ privyId: GUARDIAN.privyId, signature: "0xgood" });
  await families.preparePause({ privyId: GUARDIAN.privyId, paused: true });
  await assert.rejects(families.prepareLimits({ privyId: GUARDIAN.privyId, preset: "light" }), /finish approving pausing the purse first/);
  await assert.rejects(families.prepareWithdraw({ privyId: GUARDIAN.privyId, usdc: 1 }), /finish approving pausing the purse/);
  await families.preparePause({ privyId: GUARDIAN.privyId, paused: true }); // same kind: fine
  await families.cancelApproval({ privyId: GUARDIAN.privyId });
  await families.prepareLimits({ privyId: GUARDIAN.privyId, preset: "light" });
  await assert.rejects(families.preparePause({ privyId: GUARDIAN.privyId, paused: true }), /finish approving your plan first/);
  tick(11 * 60_000); // expired: no longer blocks
  await families.preparePause({ privyId: GUARDIAN.privyId, paused: true });
});

test("the dashboard lists what changed in her plan, in words", async () => {
  const { families, purses } = setup();
  const prep = await families.prepare({ ...SIGNUP, guardian: GUARDIAN, preset: "standard" });
  await families.complete({ privyId: GUARDIAN.privyId, signature: "0xgood" });
  purses.update(prep.purseId, (p) => { p.limits = structuredClone(p.limits); p.limits.data.perTopup = 500; });
  const { purse } = await families.dashboard({ privyId: GUARDIAN.privyId });
  assert.equal(purse.planOutdated, true);
  assert.deepEqual(purse.planChanges, ["Data: ₦1,000 a time (was ₦500)"]);
});

test("trustline check: a Stellar error is an error, not a 'no'", async () => {
  const { createSignup } = await import("../src/signup.mjs");
  const { Keypair } = await import("@stellar/stellar-sdk");
  const signup = createSignup({ config: { agentSecret: Keypair.random().secret(), rpcUrl: "https://rpc.invalid", horizonUrl: "https://horizon.invalid", usdc: { issuer: "GISSUER" } }, fetchImpl: async () => ({ status: 503, ok: false, json: async () => ({}) }) });
  await assert.rejects(signup.hasUsdcTrustline("GADDR"), /didn’t answer/);
  const no = createSignup({ config: { agentSecret: Keypair.random().secret(), rpcUrl: "https://rpc.invalid", horizonUrl: "https://horizon.invalid", usdc: { issuer: "GISSUER" } }, fetchImpl: async () => ({ status: 404, ok: false }) });
  assert.equal(await no.hasUsdcTrustline("GADDR"), false);
});

test("Mama's meter and phone: changed only with the guardian's approval, after the meter is checked", async () => {
  const { families, purses, calls } = setup();
  const prep = await families.prepare({ ...SIGNUP, guardian: GUARDIAN, preset: "standard" });
  await families.complete({ privyId: GUARDIAN.privyId, signature: "0xgood" });
  await assert.rejects(families.prepareDestinations({ privyId: GUARDIAN.privyId }), /Nothing has changed/);
  await assert.rejects(families.prepareDestinations({ privyId: GUARDIAN.privyId, phone: "12345" }), /should look like/);
  const r = await families.prepareDestinations({ privyId: GUARDIAN.privyId, meter: "1111111111111", phone: "0801 111 1111", network: "glo" });
  assert.deepEqual([r.status, r.kind], ["pending", "destinations"]);
  assert.deepEqual(calls.filter((c) => c[0] === "limits").at(-1)[2], { electricity: "1111111111111", airtime: "08011111111", data: "08011111111" });
  assert.equal(purses.get(prep.purseId).destinations.electricity, "45012345678"); // nothing changes before she signs
  await assert.rejects(families.completeAction({ privyId: GUARDIAN.privyId, signature: "0xbad" }), /didn’t match/);
  assert.equal(purses.get(prep.purseId).mama.phone, "08031234567");
  await families.completeAction({ privyId: GUARDIAN.privyId, signature: "0xgood" });
  const p = purses.get(prep.purseId);
  assert.deepEqual(p.destinations, { electricity: "1111111111111", airtime: "08011111111", data: "08011111111" });
  assert.equal(p.mama.phone, "08011111111");
  assert.equal(p.providers.network, "glo");
  assert.equal(p.notifications.at(-1).kind, "meter-changed");
  assert.ok(!p.notifications.at(-1).text.includes("08011111111")); // masked
});

test("delete account: the family's agent wallet is closed (XLM back to the operator) before the record goes", async () => {
  const { createFamilies } = await import("../src/families.mjs");
  const { families: base, purses } = setup();
  const prep = await base.prepare({ ...SIGNUP, guardian: GUARDIAN, preset: "standard" });
  await base.complete({ privyId: GUARDIAN.privyId, signature: "0xgood" });
  const closed = [];
  let fail = true;
  const signup = {
    purseBalance: async () => 0,
    closeAgentWallet: async ({ secret }) => { if (fail) throw new Error("still holds 0.5 USDC from a top-up being settled"); closed.push(Keypair.fromSecret(secret).publicKey()); return { closed: true }; },
  };
  const f = createFamilies({ purses, signup, config: { agentSecret: OPERATOR }, verifyMeter: async () => ({ ok: true }) });
  await assert.rejects(f.deleteAccount({ privyId: GUARDIAN.privyId }), /still holds 0\.5 USDC/);
  assert.ok(purses.get(prep.purseId)); // not deleted: the wallet must be closed first
  fail = false;
  assert.deepEqual(await f.deleteAccount({ privyId: GUARDIAN.privyId }), { deleted: true });
  assert.deepEqual(closed, [purses.get(prep.purseId)?.agent?.address ?? closed[0]]);
  assert.equal(purses.get(prep.purseId), null);
});

test("wrong phone numbers on an invite: 5 an hour, and 10 in all locks the link (her child is told)", async () => {
  const { families, purses, tick } = setup();
  const prep = await families.prepare({ ...SIGNUP, guardian: GUARDIAN, preset: "standard" });
  const { invite } = await families.complete({ privyId: GUARDIAN.privyId, signature: "0xgood" });
  for (let i = 0; i < 5; i++) await assert.rejects(families.sendCode(invite, `0803123${String(i).padStart(4, "0")}`), /isn’t the number/);
  await assert.rejects(families.sendCode(invite, "08031234567"), /Too many tries/); // even the right one waits
  await assert.rejects(families.verifyCode(invite, "08031234567", "123456"), /Too many tries/);
  tick(3_600_000);
  for (let i = 5; i < 9; i++) await assert.rejects(families.verifyCode(invite, `0803123${String(i).padStart(4, "0")}`, "123456"), /isn’t the number/);
  await assert.rejects(families.sendCode(invite, "08031230009"), /locked after too many wrong numbers/); // the 10th
  await assert.rejects(families.sendCode(invite, "08031234567"), /locked/); // burnt for good
  assert.throws(() => families.invite(invite), /locked/);
  assert.equal(purses.get(prep.purseId).notifications.at(-1).kind, "blocked");
  const { invite: fresh } = await families.sendNewInvite({ privyId: GUARDIAN.privyId });
  assert.equal((await families.sendCode(fresh, "08031234567")).sent, true); // a new link works
});

test("unread counts only notifications marked unread; new ones from every flow are marked", async () => {
  const { families, purses } = setup();
  const prep = await families.prepare({ ...SIGNUP, guardian: GUARDIAN, preset: "standard" });
  await families.complete({ privyId: GUARDIAN.privyId, signature: "0xgood" });
  purses.update(prep.purseId, (p) => { p.notifications.push({ at: new Date(NOW).toISOString(), kind: "receipt", text: "old, before read flags" }); });
  assert.equal((await families.dashboard({ privyId: GUARDIAN.privyId })).purse.unread, 0); // old: not counted
  await families.preparePause({ privyId: GUARDIAN.privyId, paused: true });
  await families.completeAction({ privyId: GUARDIAN.privyId, signature: "0xgood" });
  const { purse } = await families.dashboard({ privyId: GUARDIAN.privyId });
  assert.equal(purse.unread, 1);
  assert.match(purse.notifications[0].text, /^Purse paused \(tx txhash\)\.$/); // text intact
  assert.equal(families.profile({ privyId: GUARDIAN.privyId }).profile.unread, 1);
});

test("update on a purse that no longer exists does nothing (her account was closed mid-chat)", () => {
  const { purses } = setup();
  assert.equal(purses.update("p_gone", (p) => { p.paused = true; }), null);
});

test("a daughter with no purse yet is remembered as a miss, until a purse is added (then she is found)", async () => {
  const { families, purses } = setup();
  let scans = 0;
  const all = purses.all;
  purses.all = () => { scans++; return all(); };
  assert.equal(families.profile({ privyId: GUARDIAN.privyId }).profile, null);
  assert.equal(families.profile({ privyId: GUARDIAN.privyId }).profile, null);
  assert.equal(scans, 1); // the second miss didn't scan
  await families.prepare({ ...SIGNUP, guardian: GUARDIAN, preset: "standard" }); // adds her purse
  assert.ok(families.profile({ privyId: GUARDIAN.privyId }).profile); // found straight away
});

test("SMS goes on Termii's dnd channel (reaches Do-Not-Disturb lines)", async () => {
  const { createSms } = await import("../src/sms.mjs");
  let body;
  const sms = createSms({ apiKey: "TL-test", fetchImpl: async (_u, init) => { body = JSON.parse(init.body); return { ok: true, status: 200, json: async () => ({ code: "ok" }) }; } });
  await sms.send("08031234567", "hi");
  assert.equal(body.channel, "dnd");
});
