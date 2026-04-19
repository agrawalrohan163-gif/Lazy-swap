import { config as loadEnv } from "dotenv";
import { Contract, JsonRpcProvider, Wallet, ZeroHash, formatEther } from "ethers";
import { sql } from "@vercel/postgres";

loadEnv({ path: ".env.local" });
loadEnv();

type CheckResult = {
  name: string;
  passed: boolean;
  details: string;
  warning?: string;
};

const REQUIRED_ENV_VARS = [
  "NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID",
  "NEXT_PUBLIC_ALCHEMY_API_KEY",
  "ALCHEMY_API_KEY",
  "ALCHEMY_WEBHOOK_SIGNING_KEY",
  "ALCHEMY_WEBHOOK_ID_SEPOLIA",
  "ALCHEMY_WEBHOOK_ID_AMOY",
  "INFURA_API_KEY",
  "LIFI_API_KEY",
  "LIFI_INTEGRATOR",
  "UPSTASH_REDIS_REST_URL",
  "UPSTASH_REDIS_REST_TOKEN",
  "REDIS_URL",
  "DATABASE_URL",
  "ESCROW_OWNER_KEY",
  "PLATFORM_FEE_BPS",
  "PLATFORM_FEE_RECIPIENT",
  "MIN_DEPOSIT_WEI",
  "MAX_DEPOSIT_WEI",
  "NEXT_PUBLIC_ESCROW_VAULT_SEPOLIA",
  "NEXT_PUBLIC_ESCROW_VAULT_AMOY",
] as const;

const MIN_OWNER_BALANCE = 0.05;

const printGroupHeader = (label: string): void => {
  console.log(`\n=== ${label} ===`);
};

const printLine = (passed: boolean, message: string): void => {
  const status = passed ? "PASS" : "FAIL";
  console.log(`[${status}] ${message}`);
};

const isPresent = (value: string | undefined): value is string =>
  typeof value === "string" && value.trim().length > 0;

const getEnv = (key: string): string | null => {
  const value = process.env[key];
  return isPresent(value) ? value.trim() : null;
};

const jsonRpcCall = async (rpcUrl: string, method: string, params: unknown[]): Promise<string> => {
  const response = await fetch(rpcUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method,
      params,
    }),
  });

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }

  const payload = (await response.json()) as { result?: string; error?: { message?: string } };
  if (payload.error) {
    throw new Error(payload.error.message ?? "JSON-RPC error");
  }
  if (!isPresent(payload.result)) {
    throw new Error("Missing result");
  }
  return payload.result;
};

const runEnvCheck = (): CheckResult => {
  printGroupHeader("1) ENV VARS");
  let allPresent = true;

  for (const key of REQUIRED_ENV_VARS) {
    const present = isPresent(process.env[key]);
    printLine(present, key);
    if (!present) {
      allPresent = false;
    }
  }

  return {
    name: "ENV VARS",
    passed: allPresent,
    details: allPresent ? "All required env vars are set." : "One or more required env vars are missing.",
  };
};

const runAlchemyCheck = async (): Promise<CheckResult> => {
  printGroupHeader("2) ALCHEMY RPC");

  const alchemyKey = getEnv("ALCHEMY_API_KEY");
  if (!alchemyKey) {
    printLine(false, "Missing ALCHEMY_API_KEY");
    return { name: "ALCHEMY RPC", passed: false, details: "Missing ALCHEMY_API_KEY" };
  }

  try {
    const sepoliaRpc = `https://eth-sepolia.g.alchemy.com/v2/${alchemyKey}`;
    const amoyRpc = `https://polygon-amoy.g.alchemy.com/v2/${alchemyKey}`;
    const [sepoliaHex, amoyHex] = await Promise.all([
      jsonRpcCall(sepoliaRpc, "eth_blockNumber", []),
      jsonRpcCall(amoyRpc, "eth_blockNumber", []),
    ]);

    const sepoliaBlock = Number.parseInt(sepoliaHex, 16);
    const amoyBlock = Number.parseInt(amoyHex, 16);
    printLine(true, `Sepolia block: ${sepoliaBlock}`);
    printLine(true, `Amoy block: ${amoyBlock}`);

    return {
      name: "ALCHEMY RPC",
      passed: true,
      details: `Sepolia=${sepoliaBlock}, Amoy=${amoyBlock}`,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";
    printLine(false, `Alchemy RPC check failed: ${message}`);
    return { name: "ALCHEMY RPC", passed: false, details: message };
  }
};

const runRedisCheck = async (): Promise<CheckResult> => {
  printGroupHeader("3) REDIS");

  const url = getEnv("UPSTASH_REDIS_REST_URL");
  const token = getEnv("UPSTASH_REDIS_REST_TOKEN");
  if (!url || !token) {
    printLine(false, "Missing UPSTASH_REDIS_REST_URL or UPSTASH_REDIS_REST_TOKEN");
    return { name: "REDIS", passed: false, details: "Missing Upstash REST credentials" };
  }

  const pingUrl = `${url.replace(/\/+$/, "")}/ping`;
  try {
    const response = await fetch(pingUrl, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    const payload = (await response.json()) as { result?: unknown };
    const isPong = payload.result === "PONG";
    printLine(isPong, `Redis ping: ${String(payload.result)}`);
    return {
      name: "REDIS",
      passed: isPong,
      details: isPong ? "PONG" : `Unexpected ping response: ${String(payload.result)}`,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";
    printLine(false, `Redis ping failed: ${message}`);
    return { name: "REDIS", passed: false, details: message };
  }
};

const runPostgresCheck = async (): Promise<CheckResult> => {
  printGroupHeader("4) POSTGRES");

  try {
    await sql`SELECT 1`;
    printLine(true, "SELECT 1 -> OK");
    return { name: "POSTGRES", passed: true, details: "SELECT 1 -> OK" };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";
    printLine(false, `Postgres check failed: ${message}`);
    return { name: "POSTGRES", passed: false, details: message };
  }
};

const runLifiCheck = async (): Promise<CheckResult> => {
  printGroupHeader("5) LI.FI");

  try {
    const headers: Record<string, string> = {};
    const apiKey = getEnv("LIFI_API_KEY");
    if (apiKey) {
      headers["x-lifi-api-key"] = apiKey;
    }

    const response = await fetch("https://li.quest/v1/chains", { headers });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    const payload = (await response.json()) as { chains?: unknown[] };
    const chainCount = Array.isArray(payload.chains) ? payload.chains.length : 0;
    const passed = chainCount > 0;
    printLine(passed, `Supported chains: ${chainCount}`);
    return {
      name: "LI.FI",
      passed,
      details: passed ? `${chainCount} chains` : "No chains returned",
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";
    printLine(false, `LI.FI check failed: ${message}`);
    return { name: "LI.FI", passed: false, details: message };
  }
};

const runEscrowCheck = async (): Promise<CheckResult> => {
  printGroupHeader("6) ESCROW CONTRACTS");

  const alchemyKey = getEnv("ALCHEMY_API_KEY");
  const sepoliaAddress = getEnv("NEXT_PUBLIC_ESCROW_VAULT_SEPOLIA");
  const amoyAddress = getEnv("NEXT_PUBLIC_ESCROW_VAULT_AMOY");
  if (!alchemyKey || !sepoliaAddress || !amoyAddress) {
    printLine(false, "Missing ALCHEMY_API_KEY or escrow contract addresses");
    return {
      name: "ESCROW CONTRACTS",
      passed: false,
      details: "Missing ALCHEMY_API_KEY or escrow contract addresses",
    };
  }

  const abi = [
    "function swaps(bytes32) view returns (bytes32 swapId,address depositor,address token,uint256 amount,uint256 expiresAt,bool settled)",
  ] as const;

  try {
    const sepoliaProvider = new JsonRpcProvider(
      `https://eth-sepolia.g.alchemy.com/v2/${alchemyKey}`,
      11155111
    );
    const amoyProvider = new JsonRpcProvider(
      `https://polygon-amoy.g.alchemy.com/v2/${alchemyKey}`,
      80002
    );

    const sepoliaContract = new Contract(sepoliaAddress, abi, sepoliaProvider);
    const amoyContract = new Contract(amoyAddress, abi, amoyProvider);

    await Promise.all([sepoliaContract.swaps(ZeroHash), amoyContract.swaps(ZeroHash)]);

    printLine(true, `Escrow live on 11155111 at ${sepoliaAddress}`);
    printLine(true, `Escrow live on 80002 at ${amoyAddress}`);

    return {
      name: "ESCROW CONTRACTS",
      passed: true,
      details: `11155111:${sepoliaAddress}, 80002:${amoyAddress}`,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";
    printLine(false, `Escrow contract check failed: ${message}`);
    return { name: "ESCROW CONTRACTS", passed: false, details: message };
  }
};

const runOwnerBalanceCheck = async (): Promise<CheckResult> => {
  printGroupHeader("7) OWNER WALLET BALANCE");

  const alchemyKey = getEnv("ALCHEMY_API_KEY");
  const ownerKey = getEnv("ESCROW_OWNER_KEY");
  if (!alchemyKey || !ownerKey) {
    printLine(false, "Missing ALCHEMY_API_KEY or ESCROW_OWNER_KEY");
    return {
      name: "OWNER WALLET BALANCE",
      passed: false,
      details: "Missing ALCHEMY_API_KEY or ESCROW_OWNER_KEY",
    };
  }

  try {
    const wallet = new Wallet(ownerKey);
    const sepoliaProvider = new JsonRpcProvider(
      `https://eth-sepolia.g.alchemy.com/v2/${alchemyKey}`,
      11155111
    );
    const amoyProvider = new JsonRpcProvider(
      `https://polygon-amoy.g.alchemy.com/v2/${alchemyKey}`,
      80002
    );

    const [sepoliaWei, amoyWei] = await Promise.all([
      sepoliaProvider.getBalance(wallet.address),
      amoyProvider.getBalance(wallet.address),
    ]);
    const sepoliaBalance = Number(formatEther(sepoliaWei));
    const amoyBalance = Number(formatEther(amoyWei));

    printLine(true, `Owner address: ${wallet.address}`);
    printLine(true, `Sepolia ETH balance: ${sepoliaBalance.toFixed(6)}`);
    printLine(true, `Amoy MATIC balance: ${amoyBalance.toFixed(6)}`);

    const warnings: string[] = [];
    if (sepoliaBalance < MIN_OWNER_BALANCE) {
      warnings.push("Sepolia ETH balance is below 0.05");
    }
    if (amoyBalance < MIN_OWNER_BALANCE) {
      warnings.push("Amoy MATIC balance is below 0.05");
    }

    for (const warning of warnings) {
      console.warn(`[WARN] ${warning}`);
    }

    return {
      name: "OWNER WALLET BALANCE",
      passed: true,
      details: `Sepolia=${sepoliaBalance.toFixed(6)}, Amoy=${amoyBalance.toFixed(6)}`,
      warning: warnings.length > 0 ? warnings.join("; ") : undefined,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";
    printLine(false, `Owner wallet balance check failed: ${message}`);
    return { name: "OWNER WALLET BALANCE", passed: false, details: message };
  }
};

async function main(): Promise<void> {
  console.log("SRDex Testnet Pre-flight Checklist");

  const results: CheckResult[] = [];
  results.push(runEnvCheck());
  results.push(await runAlchemyCheck());
  results.push(await runRedisCheck());
  results.push(await runPostgresCheck());
  results.push(await runLifiCheck());
  results.push(await runEscrowCheck());
  results.push(await runOwnerBalanceCheck());

  const passedCount = results.filter((result) => result.passed).length;
  const failed = results.filter((result) => !result.passed);

  console.log("\n=== FINAL SUMMARY ===");
  if (failed.length === 0) {
    console.log(`${passedCount}/7 checks passed. SRDex is ready for testnet.`);
    process.exitCode = 0;
    return;
  }

  console.log(`${passedCount}/7 checks passed.`);
  console.log("Failures:");
  for (const result of failed) {
    console.log(`- ${result.name}: ${result.details}`);
  }
  process.exitCode = 1;
}

main().catch((error) => {
  const message = error instanceof Error ? error.message : "Unknown error";
  console.error(`[FAIL] Preflight execution failed: ${message}`);
  process.exitCode = 1;
});
