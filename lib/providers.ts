// SECURITY: ESCROW_OWNER_KEY is a relayer-only wallet. It must never hold user funds.
// It only holds enough ETH/MATIC to pay gas for execute() and refund() calls.
// If this wallet is compromised, no user funds are at risk - all funds are held by EscrowVault.sol.
import { Contract, FallbackProvider, JsonRpcProvider, Wallet } from "ethers";

const ESCROW_ABI = [
  "function depositNative(bytes32 swapId, uint256 ttlSeconds) payable",
  "function depositERC20(bytes32 swapId, address token, uint256 amount, uint256 ttlSeconds)",
  "function execute(bytes32 swapId, address to)",
  "function refund(bytes32 swapId)",
  "function updateFee(uint256 newBps, address newRecipient)",
  "event Deposited(bytes32 indexed swapId, address indexed token, uint256 amount, uint256 expiresAt)",
  "event Executed(bytes32 indexed swapId, address indexed to, uint256 netAmount, uint256 fee)",
  "event Refunded(bytes32 indexed swapId, address indexed to, uint256 amount)",
] as const;

function getVaultAddress(chainId: number): string {
  if (chainId === 11155111) {
    const address = process.env.NEXT_PUBLIC_ESCROW_VAULT_SEPOLIA;
    if (!address) {
      throw new Error("Missing NEXT_PUBLIC_ESCROW_VAULT_SEPOLIA");
    }
    return address;
  }

  if (chainId === 80002) {
    const address = process.env.NEXT_PUBLIC_ESCROW_VAULT_AMOY;
    if (!address) {
      throw new Error("Missing NEXT_PUBLIC_ESCROW_VAULT_AMOY");
    }
    return address;
  }

  throw new Error(`Unsupported chainId: ${chainId}`);
}

const providerCache = new Map<number, JsonRpcProvider>();

function getRpcUrls(chainId: number): { primary: string; fallback: string } {
  const alchemyKey = process.env.ALCHEMY_API_KEY;
  const infuraKey = process.env.INFURA_API_KEY;

  if (!alchemyKey) {
    throw new Error("Missing ALCHEMY_API_KEY");
  }
  if (!infuraKey) {
    throw new Error("Missing INFURA_API_KEY");
  }

  if (chainId === 11155111) {
    return {
      primary: `https://eth-sepolia.g.alchemy.com/v2/${alchemyKey}`,
      fallback: `https://sepolia.infura.io/v3/${infuraKey}`,
    };
  }

  if (chainId === 80002) {
    return {
      primary: `https://polygon-amoy.g.alchemy.com/v2/${alchemyKey}`,
      fallback: `https://polygon-amoy.infura.io/v3/${infuraKey}`,
    };
  }

  throw new Error(`Unsupported chainId: ${chainId}`);
}

export function getProvider(chainId: number): JsonRpcProvider {
  const cached = providerCache.get(chainId);
  if (cached) {
    return cached;
  }

  const { primary, fallback } = getRpcUrls(chainId);
  const primaryProvider = new JsonRpcProvider(primary, chainId);
  const fallbackProvider = new JsonRpcProvider(fallback, chainId);

  const combined = new FallbackProvider([
    { provider: primaryProvider, weight: 2, priority: 1 },
    { provider: fallbackProvider, weight: 1, priority: 2 },
  ]);

  const provider = combined as unknown as JsonRpcProvider;
  providerCache.set(chainId, provider);
  return provider;
}

export function getOwnerWallet(chainId: number): Wallet {
  const ownerKey = process.env.ESCROW_OWNER_KEY;
  if (!ownerKey) {
    throw new Error("Missing ESCROW_OWNER_KEY (relayer wallet private key)");
  }

  return new Wallet(ownerKey, getProvider(chainId));
}

export function getEscrowContract(chainId: number): Contract {
  const contractAddress = getVaultAddress(chainId);
  return new Contract(contractAddress, ESCROW_ABI, getOwnerWallet(chainId));
}
