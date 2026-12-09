import { Devnet } from "../src/testing/devnet.js";
import { createDevnetTestEnv } from "../src/testing/devnet.js";
import { createPrivateTransfers } from "../src/index.js";
import { CallMockProofProvider } from "../src/internal/mock-proving.js";
import { ContractDiscoveryProvider } from "../src/internal/contract-discovery.js";
import { toBigInt, toHex } from "../src/utils/convert.js";

async function main() {
  console.log("Starting devnet...");
  const devnet = new Devnet();
  const env = await devnet.initialize();
  
  console.log("Chain ID:", env.chainId);
  console.log("Alice:", env.alice.address);
  console.log("STRK:", env.strk);
  console.log("Privacy contract:", env.privacy.address);
  
  // Approve STRK spending
  console.log("Approving STRK...");
  await env.alice.execute({
    contractAddress: env.strk,
    entrypoint: "approve",
    calldata: [env.privacy.address, 100n, 0n],
  });
  console.log("Approved");
  
  // Create transfers with mock proof provider
  const chainId = await env.node.getChainId();
  const transfers = createPrivateTransfers({
    account: env.alice,
    viewingKeyProvider: { getViewingKey: async () => toBigInt("0xA11CE") },
    provingProvider: new CallMockProofProvider(env.node, chainId, { validateSignature: true }),
    discoveryProvider: new ContractDiscoveryProvider(env.privacy),
    poolContractAddress: env.privacy.address,
  });
  
  // Register and deposit in one transaction
  console.log("Registering and depositing 100 STRK...");
  const { callAndProof } = await transfers
    .build({
      autoRegister: true,
      autoSetup: true,
      autoDiscover: { notes: "refresh", channels: "refresh" },
    })
    .with(env.strk)
    .deposit({ amount: 100n })
    .surplusTo(env.alice.address)
    .execute();
  
  console.log("Executing deposit...");
  const receipt = await devnet.executeOutside(callAndProof);
  console.log("Deposit status:", receipt.execution_status);
  if (receipt.isReverted()) {
    console.error("Deposit REVERTED:", receipt.revert_reason);
    process.exit(1);
  }
  
  // Discover notes
  console.log("Discovering notes...");
  const notes = await transfers.discoverNotes();
  const strkNotes = notes.notes.get(env.strk) ?? [];
  console.log("STRK notes:", strkNotes.length);
  
  for (const note of strkNotes) {
    console.log("Note:", {
      id: note.id,
      amount: note.amount.toString(),
      open: note.open,
      token: toHex(note.token),
    });
  }
  
  if (strkNotes.length === 0) {
    console.error("No notes found!");
    process.exit(1);
  }
  
  const depositNote = strkNotes[0];
  console.log("SUCCESS: Deposit note generated!");
  console.log("Note ID:", depositNote.id);
  console.log("Amount:", depositNote.amount.toString());
  console.log("Open:", depositNote.open);
  
  await devnet.cleanup();
  process.exit(0);
}

main().catch((e) => {
  console.error("Error:", e);
  process.exit(1);
});