// The chain helpers: one transaction at a time per account, retries, and the send outcomes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createSoroban, retryOnBadSeq, withAccount } from "../src/purse-contract.mjs";

test("one account's transactions never overlap; other accounts run in parallel", async () => {
  const events = [];
  const job = (acct, name, ms) => withAccount(acct, async () => { events.push(`${name}+`); await new Promise((r) => setTimeout(r, ms)); events.push(`${name}-`); return name; });
  const results = await Promise.all([job("OP", "a", 30), job("OP", "b", 5), job("OTHER", "x", 5), job("OP", "c", 1)]);
  assert.deepEqual(results, ["a", "b", "x", "c"]);
  const op = events.filter((e) => /^[abc]/.test(e));
  assert.deepEqual(op, ["a+", "a-", "b+", "b-", "c+", "c-"]); // strictly one after another
  assert.ok(events.indexOf("x+") < events.indexOf("a-")); // OTHER didn't wait for OP
  // A failure doesn't block the queue.
  await assert.rejects(withAccount("OP", async () => { throw new Error("boom"); }), /boom/);
  assert.equal(await withAccount("OP", async () => "after"), "after");
});

test("a stale sequence number is rebuilt and retried; other errors are not", async () => {
  let n = 0;
  assert.equal(await retryOnBadSeq(async () => { n++; if (n < 3) throw Object.assign(new Error("send failed: txBadSeq"), { badSeq: true }); return "ok"; }), "ok");
  assert.equal(n, 3);
  let m = 0;
  await assert.rejects(retryOnBadSeq(async () => { m++; throw new Error("real failure"); }), /real failure/);
  assert.equal(m, 1);
});

test("submit: a busy node is retried, a duplicate is awaited, a bad sequence is flagged", async () => {
  const soroban = createSoroban({ rpcUrl: "https://fake-rpc.invalid" });
  const tx = { hash: () => Buffer.alloc(32) };
  let calls = [];
  soroban.server.pollTransaction = async () => ({ status: "SUCCESS" });
  soroban.server.sendTransaction = async () => { calls.push("send"); return calls.length < 2 ? { status: "TRY_AGAIN_LATER" } : { status: "PENDING", hash: "h1" }; };
  assert.equal((await soroban.submit(tx)).hash, "h1");
  assert.equal(calls.length, 2);
  soroban.server.sendTransaction = async () => ({ status: "DUPLICATE", hash: "h2" });
  assert.equal((await soroban.submit(tx)).hash, "h2");
  soroban.server.sendTransaction = async () => ({ status: "ERROR", errorResult: { result: () => ({ switch: () => ({ name: "txBadSeq" }) }) } });
  const err = await soroban.submit(tx).catch((e) => e);
  assert.equal(err.badSeq, true);
  for (const name of ["txInsufficientBalance", "txInsufficientFee"]) {
    soroban.server.sendTransaction = async () => ({ status: "ERROR", errorResult: { result: () => ({ switch: () => ({ name }) }) } });
    const low = await soroban.submit(tx).catch((e) => e);
    assert.equal(low.lowBalance, true, name); // too little XLM for the fee: rejected before the ledger
    assert.equal(low.badSeq, false);
  }
  assert.equal(createSoroban({ rpcUrl: "https://fake-rpc.invalid" }), soroban); // one client per address
});

test("archived storage: a restore is sent first, then the call is simulated again", async () => {
  const { Account, Keypair, Operation, SorobanDataBuilder, TransactionBuilder } = await import("@stellar/stellar-sdk");
  const { ContractRefused } = await import("../src/purse-contract.mjs");
  const soroban = createSoroban({ rpcUrl: "https://restore-test.invalid" });
  const signer = Keypair.random();
  const sent = [];
  let sims = 0;
  soroban.server.getAccount = async (pk) => new Account(pk, String(100 + sent.length));
  soroban.server.sendTransaction = async (tx) => { sent.push(tx.operations.map((o) => o.type)); return { status: "PENDING", hash: `h${sent.length}` }; };
  soroban.server.pollTransaction = async () => ({ status: "SUCCESS" });
  soroban.server.simulateTransaction = async () => {
    sims++;
    if (sims === 1) return { transactionData: new SorobanDataBuilder(), restorePreamble: { minResourceFee: "1000", transactionData: new SorobanDataBuilder() }, result: {} };
    return { error: "HostError: Error(Contract, #3)" }; // the real call, now on live storage: refused
  };
  const op = Operation.invokeContractFunction({ contract: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC", function: "buy", args: [] });
  const err = await soroban.send(signer, op).catch((e) => e);
  assert.deepEqual(sent, [["restoreFootprint"]]); // the restore went out first
  assert.equal(sims, 2); // then the call was simulated again
  assert.ok(err instanceof ContractRefused && err.code === 3);
  // Nothing archived: no restore.
  const before = sent.length;
  assert.equal(await soroban.restoreIfArchived({ transactionData: new SorobanDataBuilder() }, signer), false);
  assert.equal(sent.length, before);
  void TransactionBuilder;
});

test("an agent wallet too low on XLM for the fee is topped up once, then the call is sent again", async () => {
  const { Keypair } = await import("@stellar/stellar-sdk");
  const { createWallet } = await import("../src/wallet.mjs");
  const agent = Keypair.random();
  const rpcUrl = "https://fake-rpc-lowbalance.invalid";
  const soroban = createSoroban({ rpcUrl });
  const low = () => Object.assign(new Error("send failed: txInsufficientBalance"), { lowBalance: true });
  const base = { rpcUrl, agentSecret: agent.secret(), purseContractId: "CDDLZRUO6RDQIL7DRSYADU7S5GHA4AFEYMUEU3SC5AEKQT3NH3CPZ6UB", ngnPerUsdc: 1500, network: "stellar:testnet", usdc: { contractId: "CUSDC" } };

  let sends = 0;
  const toppedUp = [];
  soroban.invoke = async (_signer, _id, method) => { sends++; if (sends === 1) throw low(); return { hash: `h-${method}` }; };
  const wallet = createWallet({ ...base, topUpAgent: async (address) => { toppedUp.push(address); } });
  assert.equal((await wallet.commitRef("ab".repeat(32))).tx, "h-commit");
  assert.equal(sends, 2);
  assert.deepEqual(toppedUp, [agent.publicKey()]);

  // Still too low after the top-up: the error goes up, no third send.
  sends = 0;
  soroban.invoke = async () => { sends++; throw low(); };
  await assert.rejects(wallet.refundRef("ab".repeat(32)), /txInsufficientBalance/);
  assert.equal(sends, 2);

  // Any other failure, or no top-up hook: no retry.
  sends = 0;
  soroban.invoke = async () => { sends++; throw new Error("transaction FAILED"); };
  await assert.rejects(wallet.commitRef("ab".repeat(32)), /FAILED/);
  assert.equal(sends, 1);
  sends = 0;
  soroban.invoke = async () => { sends++; throw low(); };
  await assert.rejects(createWallet(base).commitRef("ab".repeat(32)), /txInsufficientBalance/);
  assert.equal(sends, 1);
});
