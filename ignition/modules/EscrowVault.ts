import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";

const EscrowVaultModule = buildModule("EscrowVaultModule", (m) => {
  const platformFeeBps = Number(process.env.PLATFORM_FEE_BPS ?? "10");
  const feeRecipient = process.env.PLATFORM_FEE_RECIPIENT ?? m.getAccount(0);

  const escrowVault = m.contract("EscrowVault", [platformFeeBps, feeRecipient]);

  return { escrowVault };
});

export default EscrowVaultModule;
