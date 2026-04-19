import { config as loadEnv } from "dotenv";
import hardhatToolboxMochaEthersPlugin from "@nomicfoundation/hardhat-toolbox-mocha-ethers";
import { defineConfig } from "hardhat/config";

loadEnv({ path: ".env.local" });

const alchemyKey = process.env.ALCHEMY_API_KEY ?? "";
const infuraKey = process.env.INFURA_API_KEY ?? "";
const escrowOwnerKey = process.env.ESCROW_OWNER_KEY ?? "";

const getRpcUrl = (network: "sepolia" | "amoy"): string => {
  if (alchemyKey) {
    return network === "sepolia"
      ? `https://eth-sepolia.g.alchemy.com/v2/${alchemyKey}`
      : `https://polygon-amoy.g.alchemy.com/v2/${alchemyKey}`;
  }

  if (infuraKey) {
    return network === "sepolia"
      ? `https://sepolia.infura.io/v3/${infuraKey}`
      : `https://polygon-amoy.infura.io/v3/${infuraKey}`;
  }

  return "http://127.0.0.1:8545";
};

export default defineConfig({
  plugins: [hardhatToolboxMochaEthersPlugin],
  solidity: {
    profiles: {
      default: {
        version: "0.8.20",
      },
      production: {
        version: "0.8.20",
        settings: {
          optimizer: {
            enabled: true,
            runs: 200,
          },
        },
      },
    },
  },
  networks: {
    hardhatMainnet: {
      type: "edr-simulated",
      chainType: "l1",
    },
    sepolia: {
      type: "http",
      chainType: "l1",
      url: getRpcUrl("sepolia"),
      accounts: escrowOwnerKey ? [escrowOwnerKey] : [],
    },
    amoy: {
      type: "http",
      chainType: "l1",
      url: getRpcUrl("amoy"),
      accounts: escrowOwnerKey ? [escrowOwnerKey] : [],
    },
  },
  verify: {
    etherscan: {
      enabled: true,
      apiKey: process.env.ETHERSCAN_API_KEY ?? "",
    },
  },
});
