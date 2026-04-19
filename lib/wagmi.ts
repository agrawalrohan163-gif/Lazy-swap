import { getDefaultConfig } from "@rainbow-me/rainbowkit";
import {
  coinbaseWallet,
  metaMaskWallet,
  walletConnectWallet,
} from "@rainbow-me/rainbowkit/wallets";
import { polygonAmoy, sepolia } from "viem/chains";
import { http } from "wagmi";

const walletConnectProjectId = process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID ?? "";
const alchemyApiKey = process.env.NEXT_PUBLIC_ALCHEMY_API_KEY ?? "";

const chains = [sepolia, polygonAmoy] as const;

const getRpcUrl = (chainId: number): string => {
  if (alchemyApiKey.length === 0) {
    return chainId === sepolia.id
      ? sepolia.rpcUrls.default.http[0]
      : polygonAmoy.rpcUrls.default.http[0];
  }

  if (chainId === sepolia.id) {
    return `https://eth-sepolia.g.alchemy.com/v2/${alchemyApiKey}`;
  }

  return `https://polygon-amoy.g.alchemy.com/v2/${alchemyApiKey}`;
};

export const wagmiConfig = getDefaultConfig({
  appName: "SRDex",
  projectId: walletConnectProjectId.length > 0 ? walletConnectProjectId : "srdex",
  chains,
  wallets: [
    {
      groupName: "Wallets",
      wallets: [metaMaskWallet, walletConnectWallet, coinbaseWallet],
    },
  ],
  transports: {
    [sepolia.id]: http(getRpcUrl(sepolia.id)),
    [polygonAmoy.id]: http(getRpcUrl(polygonAmoy.id)),
  },
  ssr: true,
});
