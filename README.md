# SRDex — Cross-Chain Token Swap
Production-grade cross-chain swap platform built on Ethereum Sepolia and Polygon Amoy.

## Overview
SRDex enables users to initiate cross-chain token swaps from a single interface while the backend orchestrates deposit detection, confirmation validation, execution, and refund safety rails. The platform combines an on-chain escrow vault with an off-chain state machine and queue-driven workers for deterministic, recoverable swap processing. It is built for production-style reliability, observability, and security-first operation on public testnets.

Architecture diagram (high-level):
```text
User
  -> SwapWidget
  -> /api/swap/initiate
  -> Redis FSM
  -> Alchemy Webhook
  -> BullMQ Workers
  -> EscrowVault
  -> LI.FI
  -> Destination
```

## Tech Stack
| Layer | Technology | Purpose |
|---|---|---|
| Frontend | Next.js App Router + React + Tailwind CSS | Swap UI, status tracking, history views |
| Wallet UX | Wagmi v2 + RainbowKit | Wallet connection, chain context, balance hooks |
| API Layer | Next.js Route Handlers | Swap initiation, status polling, webhook intake, history |
| State Machine | Upstash Redis | Atomic 8-state swap lifecycle + TTL management |
| Queueing | BullMQ + ioredis | Confirmation, refund, and expiry background processing |
| Execution/Routing | LI.FI API | Cross-chain quote, route discovery, status polling |
| Chain Infra | Alchemy + Infura | RPC access and webhook event ingestion |
| Smart Contract | Solidity + OpenZeppelin | Non-custodial escrow, execute/refund settlement |
| Database | Neon Postgres (@vercel/postgres) | Persistent swap history records |
| Testing | Hardhat + Jest | Contract, worker, API, and security validation |
| Tooling | TypeScript + tsx | Type safety and local automation scripts |

## Architecture
SRDex follows an ingress -> processing -> egress design:

1. Ingress
- User submits swap parameters via `SwapWidget`.
- `POST /api/swap/initiate` validates input, fetches LI.FI quote, allocates deposit address, writes initial swap state.

2. Processing
- Redis FSM stores canonical state and transition metadata.
- Alchemy webhook detects inbound deposits and transitions swap from `PENDING` to `DETECTED`.
- BullMQ confirmation worker validates confirmations, checks reorg safety, executes escrow + route handling, and handles failures/refunds.

3. Egress
- On success, state transitions to `COMPLETE` with destination tx hash.
- On failure/expiry, swap transitions to `FAILED` or `EXPIRED`, then `REFUNDED` after refund worker completion.
- Status and history APIs expose user-facing lifecycle state.

8-state FSM and valid transitions:
```text
PENDING    -> DETECTED, EXPIRED
DETECTED   -> PENDING, DETECTED, VALIDATING
VALIDATING -> EXECUTING, FAILED
EXECUTING  -> COMPLETE, FAILED
FAILED     -> REFUNDED
EXPIRED    -> REFUNDED
COMPLETE   -> (terminal)
REFUNDED   -> (terminal)
```

Security model (no backend custody):
- Backend uses a relayer-only key (`ESCROW_OWNER_KEY`) for gas-paying execution and refunds.
- User funds are locked and managed in `EscrowVault.sol`, not in backend wallets.
- If backend infrastructure is compromised, escrowed funds remain contract-governed.

## Smart Contract
`contracts/EscrowVault.sol` is the settlement core that receives deposits, executes routed payouts, and processes refunds.

Deployed addresses:
- Sepolia: `<add-after-deployment>`
- Polygon Amoy: `<add-after-deployment>`

Key functions:
- `depositNative(bytes32 swapId, uint256 ttlSeconds)`
- `depositERC20(bytes32 swapId, address token, uint256 amount, uint256 ttlSeconds)`
- `execute(bytes32 swapId, address to)`
- `refund(bytes32 swapId)`

## Getting Started
### Prerequisites
- Node.js 18+
- An Alchemy account (free tier works)
- An Infura account (free tier works)
- Upstash Redis account (free tier works)
- Neon Postgres account (free tier works)

### Installation
```bash
git clone <repo>
cd srdex
npm install
cd contracts && npm install
```

### Environment Setup
Copy `.env.example` to `.env.local` and fill in all values.

Environment variables:
- `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID`: WalletConnect project id for frontend wallet sessions.
- `NEXT_PUBLIC_ALCHEMY_API_KEY`: Public Alchemy key used by client-side wallet/RPC config.
- `NEXT_PUBLIC_ESCROW_VAULT_SEPOLIA`: EscrowVault contract address on Ethereum Sepolia.
- `NEXT_PUBLIC_ESCROW_VAULT_AMOY`: EscrowVault contract address on Polygon Amoy.
- `ALCHEMY_API_KEY`: Server-side Alchemy RPC key for workers and providers.
- `ALCHEMY_WEBHOOK_SIGNING_KEY`: HMAC secret used to verify Alchemy webhook authenticity.
- `ALCHEMY_WEBHOOK_ID_SEPOLIA`: Alchemy webhook id configured for Sepolia activity.
- `ALCHEMY_WEBHOOK_ID_AMOY`: Alchemy webhook id configured for Amoy activity.
- `INFURA_API_KEY`: Infura fallback RPC key for provider redundancy.
- `LIFI_API_KEY`: LI.FI API key for quote/route/status API access.
- `LIFI_INTEGRATOR`: Integrator label sent to LI.FI requests.
- `UPSTASH_REDIS_REST_URL`: Upstash REST endpoint for FSM and script-level checks.
- `UPSTASH_REDIS_REST_TOKEN`: Upstash REST auth token.
- `REDIS_URL`: Redis connection string for BullMQ workers.
- `DATABASE_URL`: Neon Postgres connection string.
- `ESCROW_OWNER_KEY`: Relayer private key for `execute()` and `refund()` gas-paying calls.
- `PLATFORM_FEE_BPS`: Platform fee in basis points.
- `PLATFORM_FEE_RECIPIENT`: Address that receives platform fee distributions.
- `MIN_DEPOSIT_WEI`: Minimum accepted deposit amount in wei (server-side guard).
- `MAX_DEPOSIT_WEI`: Maximum accepted deposit amount in wei (server-side guard).
- `MIN_DEPOSIT_USD`: Optional UI/business minimum in USD.
- `MAX_DEPOSIT_USD`: Optional UI/business maximum in USD.
- `ESCROW_VAULT_SEPOLIA`: Legacy/deployment output var for Sepolia contract address.
- `ESCROW_VAULT_AMOY`: Legacy/deployment output var for Amoy contract address.
- `ETHERSCAN_API_KEY`: Etherscan API key for contract/source verification workflows.
- `POLYGONSCAN_API_KEY`: Polygonscan API key for verification workflows.

### Deploy Contracts
```bash
npm run deploy:sepolia
npm run deploy:amoy
```

Then update `NEXT_PUBLIC_ESCROW_VAULT_SEPOLIA` and `NEXT_PUBLIC_ESCROW_VAULT_AMOY` in `.env.local`.

### Run Pre-flight Check
```bash
npx tsx scripts/preflight.ts
```

### Start Development
```bash
# Terminal 1 - Next.js dev server
npm run dev

# Terminal 2 - BullMQ workers
npm run workers
```

### Run E2E Smoke Test
```bash
npx tsx scripts/e2eSmoke.ts
```

### Run Tests
```bash
npm test
```

## API Reference
### 1) Initiate Swap
- Method: `POST`
- Path: `/api/swap/initiate`
- Request body:
```json
{
  "inputToken": "0x...",
  "inputChainId": 11155111,
  "outputToken": "0x...",
  "outputChainId": 80002,
  "fromAmount": "10000000000000000",
  "destinationAddress": "0x...",
  "slippageBps": 50
}
```
- Response shape:
```json
{
  "swapId": "uuid",
  "depositAddress": "0x...",
  "depositToken": "0x...",
  "depositAmount": "string",
  "estimatedOutput": "string|null",
  "estimatedTimeSeconds": 120,
  "expiresAt": "ISO8601",
  "fees": {
    "gasCostUSD": "string",
    "platformFeeBps": 10,
    "lpFeeBps": 5,
    "totalFeeUSD": "string"
  },
  "route": []
}
```

### 2) Swap Status
- Method: `GET`
- Path: `/api/swap/status/[swapId]`
- Params: `swapId` (UUID)
- Response shape:
```json
{
  "swapId": "uuid",
  "state": "PENDING|DETECTED|VALIDATING|EXECUTING|COMPLETE|FAILED|EXPIRED|REFUNDED",
  "inputToken": "0x...",
  "inputChainId": 11155111,
  "outputToken": "0x...",
  "outputChainId": 80002,
  "fromAmount": "string",
  "destinationAddress": "0x...",
  "depositAddress": "0x...",
  "confirmations": 0,
  "confirmationsRequired": 12,
  "depositTxHash": "0x...|null",
  "destinationTxHash": "0x...|null",
  "refundTxHash": "0x...|null",
  "estimatedOutput": "string|null",
  "failureReason": "string|null",
  "createdAt": "ISO8601",
  "expiresAt": "ISO8601",
  "completedAt": "ISO8601|null"
}
```

### 3) Swap History
- Method: `GET`
- Path: `/api/swap/history?address=0x...`
- Query params: `address` (wallet address)
- Response shape:
```json
[
  {
    "swapId": "uuid",
    "state": "COMPLETE",
    "inputToken": "0x...",
    "inputChainId": 11155111,
    "outputToken": "0x...",
    "outputChainId": 80002,
    "fromAmount": "string|null",
    "toAmount": "string|null",
    "destinationAddress": "0x...|null",
    "depositTxHash": "0x...|null",
    "destinationTxHash": "0x...|null",
    "refundTxHash": "0x...|null",
    "failureReason": "string|null",
    "createdAt": "ISO8601|null",
    "completedAt": "ISO8601|null",
    "refundedAt": "ISO8601|null"
  }
]
```

### 4) Alchemy Webhook
- Method: `POST`
- Path: `/api/webhook/alchemy`
- Headers: `X-Alchemy-Signature` (HMAC SHA-256)
- Request body: Alchemy address activity payload (raw JSON, signature-verified).
- Response shape:
```json
{
  "status": "queued|already_processed|unknown_address|lock_contention",
  "swapId": "uuid"
}
```

## Security
Security checklist status (all PASS):
- PASS - Alchemy webhook HMAC-SHA256 signature verified on every request.
- PASS - Redis `SETNX` lock enforced for all FSM state transitions.
- PASS - Deposit address TTL enforced in Redis and escrow expiry flow.
- PASS - Chain reorg detection in confirmation worker with reset logic.
- PASS - Min/max deposit validated server-side with BigInt-safe comparisons.
- PASS - Destination address validated server-side with `ethers.isAddress`.
- PASS - Every `FAILED` transition in confirmation paths enqueues refund job.
- PASS - Refund flow uses retries/backoff and manual-refund-required logging.
- PASS - Relayer wallet model documented and enforced (`ESCROW_OWNER_KEY`).
- PASS - Public API routes are rate-limited at handler entry.
- PASS - Swap IDs are UUID-based (`crypto.randomUUID`).
- PASS - Postgres queries use parameterized SQL templates.
- PASS - Escrow contract uses `ReentrancyGuard` on state-changing functions.
- PASS - Escrow contract uses `SafeERC20` for token transfers.
- PASS - No raw private keys in env beyond `ESCROW_OWNER_KEY`.
- PASS - `.env.local` is ignored by git.
- PASS - Webhook handler returns immediately after queue enqueue.
- PASS - Frontend status polling intervals are cleaned up on unmount.

Relayer-only wallet model:
- Backend relayer key only signs operational transactions (`execute`, `refund`).
- EscrowVault is the asset custodian; backend servers do not custody user funds.

## Project Structure
```text
srdex/
|-- app/
|   |-- api/
|   |   |-- swap/
|   |   |   |-- initiate/route.ts
|   |   |   |-- status/[swapId]/route.ts
|   |   |   `-- history/route.ts
|   |   `-- webhook/alchemy/route.ts
|   |-- status/[swapId]/page.tsx
|   |-- history/page.tsx
|   |-- layout.tsx
|   `-- page.tsx
|-- components/
|   |-- SwapWidget.tsx
|   |-- TokenSelector.tsx
|   |-- ChainSelector.tsx
|   |-- Navbar.tsx
|   |-- TxHash.tsx
|   `-- StatusBadge.tsx
|-- contracts/
|   `-- EscrowVault.sol
|-- lib/
|   |-- swapFsm.ts
|   |-- lifi.ts
|   |-- providers.ts
|   |-- queues.ts
|   |-- rateLimit.ts
|   |-- redis.ts
|   |-- tokens.ts
|   `-- tests/
|-- workers/
|   |-- confirmationWorker.ts
|   |-- refundWorker.ts
|   |-- ttlExpiryWorker.ts
|   `-- index.ts
|-- scripts/
|   |-- preflight.ts
|   `-- e2eSmoke.ts
`-- README.md
```

## Built By
SRD - ECE student building toward a semiconductor venture.

This project demonstrates production-grade Web3 architecture including cross-chain swap pipelines, smart contract escrow, Redis FSM state machines, and secure webhook handling.
