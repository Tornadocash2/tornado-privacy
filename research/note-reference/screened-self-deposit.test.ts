/**
 * Local mock-only regression against the pinned, unmodified upstream release.
 * Install this test in the upstream SDK's tests directory, not the custom pool.
 * A successful test is not evidence of real cryptographic proof verification.
 */
import { execFileSync } from "node:child_process";
import { describe, it, beforeAll, afterAll, expect } from "vitest";
import {
  Devnet,
  createDevnetTestEnv,
  createUnattestedAliceTransfers,
  type DevnetTestEnv,
} from "../src/testing/index.js";

const PINNED_REFERENCE = "f7fb72a9a7d0cb1a2ad447fec55c1207029ae093";

describe("Screened same-account note regression (local mock only)", () => {
  let devnet: Devnet | undefined;
  let testEnv: DevnetTestEnv;

  beforeAll(async () => {
    const head = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
    if (head !== PINNED_REFERENCE) {
      throw new Error("Run only against the pinned upstream security-enabled reference.");
    }
    execFileSync("git", ["diff", "HEAD", "--exit-code", "--quiet"]);
    devnet = new Devnet();
    testEnv = await createDevnetTestEnv(devnet);
    expect(testEnv.env.privacy.address).toMatch(/^0x[0-9a-f]+$/i);
  }, 120000);

  afterAll(async () => {
    await devnet?.cleanup();
  });

  it("creates a self-owned note and rejects a subsequent un-attested deposit", async () => {
    if (!devnet || !testEnv) throw new Error("Reference setup failed");
    const { env, transfers } = testEnv;
    await env.alice.execute({
      contractAddress: env.strk,
      entrypoint: "approve",
      calldata: [env.privacy.address, 100n, 0n],
    });

    const result = await transfers.alice.build({
      autoRegister: true,
      autoSetup: true,
      autoDiscover: { notes: "refresh", channels: "refresh" },
    }).with(env.strk).deposit({ amount: 100n })
      .surplusTo(env.alice.address, false).execute();

    const receipt = await devnet.executeOutside(result.callAndProof);
    expect(receipt.isReverted()).toBe(false);
    const discovered = await transfers.alice.discoverNotes();
    const notes = discovered.notes.get(env.strk);
    expect(notes).toHaveLength(1);
    expect(notes?.[0].amount).toBe(100n);

    await env.alice.execute({
      contractAddress: env.strk,
      entrypoint: "approve",
      calldata: [env.privacy.address, 100n, 0n],
    });
    const unattested = createUnattestedAliceTransfers(env);
    const rejected = await unattested.build({
      autoRegister: false,
      autoSetup: false,
      autoDiscover: { notes: "refresh", channels: "refresh" },
    }).with(env.strk).deposit({ amount: 100n })
      .surplusTo(env.alice.address, false).execute();

    await expect(devnet.executeOutside(rejected.callAndProof))
      .rejects.toThrow(/SCREENING_REQUIRED/);

    const after = await transfers.alice.discoverNotes();
    expect(after.notes.get(env.strk)).toHaveLength(1);
    expect(after.notes.get(env.strk)?.[0].amount).toBe(100n);
  }, 120000);
});
