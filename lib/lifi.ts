export type QuoteParams = {
  fromChainId: number;
  toChainId: number;
  fromToken: string;
  toToken: string;
  fromAmount: string;
  slippageBps: number;
  integrator?: string;
};

type LifiEstimate = {
  toAmount?: string;
  executionDuration?: number;
  gasCosts?: Array<{ amountUSD?: string; [key: string]: unknown }>;
  [key: string]: unknown;
};

export type LifiRoute = {
  steps?: Array<{ [key: string]: unknown }>;
  [key: string]: unknown;
};

export type LifiQuote = {
  estimate?: LifiEstimate;
  includedSteps?: Array<{ [key: string]: unknown }>;
  routes?: LifiRoute[];
  [key: string]: unknown;
};

const LIFI_BASE_URL = "https://li.quest/v1";
const REQUEST_TIMEOUT_MS = 10_000;
const RETRY_DELAYS_MS = [1_000, 2_000, 4_000];

const sleep = async (ms: number): Promise<void> => {
  await new Promise<void>((resolve) => setTimeout(resolve, ms));
};

const withRetry = async <T>(operation: () => Promise<T>): Promise<T> => {
  let lastError: unknown;

  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      lastError = error;
      if (attempt === RETRY_DELAYS_MS.length) {
        break;
      }
      await sleep(RETRY_DELAYS_MS[attempt]);
    }
  }

  throw lastError;
};

const makeTimeoutController = (): { controller: AbortController; timeout: NodeJS.Timeout } => {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  return { controller, timeout };
};

const toSlippageDecimal = (slippageBps: number): string => (slippageBps / 10000).toString();

const getIntegrator = (integrator?: string): string =>
  integrator ?? process.env.LIFI_INTEGRATOR ?? "chainbridge";

const ensureHasRoutes = (payload: unknown): void => {
  if (typeof payload !== "object" || payload === null) {
    return;
  }

  const maybeRoutes = (payload as { routes?: unknown }).routes;
  if (Array.isArray(maybeRoutes) && maybeRoutes.length === 0) {
    throw new Error("NO_ROUTE");
  }
};

export async function getQuote(params: QuoteParams): Promise<LifiQuote> {
  return withRetry(async () => {
    const url = new URL(`${LIFI_BASE_URL}/quote`);
    url.searchParams.set("fromChain", String(params.fromChainId));
    url.searchParams.set("toChain", String(params.toChainId));
    url.searchParams.set("fromToken", params.fromToken);
    url.searchParams.set("toToken", params.toToken);
    url.searchParams.set("fromAmount", params.fromAmount);
    url.searchParams.set("slippage", toSlippageDecimal(params.slippageBps));
    url.searchParams.set("integrator", getIntegrator(params.integrator));

    const { controller, timeout } = makeTimeoutController();
    try {
      const response = await fetch(url.toString(), {
        method: "GET",
        signal: controller.signal,
      });

      if (response.status === 404) {
        throw new Error("NO_ROUTE");
      }

      if (!response.ok) {
        throw new Error(`LIFI_QUOTE_HTTP_${response.status}`);
      }

      const payload = (await response.json()) as LifiQuote;
      ensureHasRoutes(payload);
      return payload;
    } finally {
      clearTimeout(timeout);
    }
  });
}

export async function getRoutes(params: QuoteParams): Promise<LifiRoute[]> {
  return withRetry(async () => {
    const { controller, timeout } = makeTimeoutController();
    try {
      const response = await fetch(`${LIFI_BASE_URL}/advanced/routes`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          fromChainId: params.fromChainId,
          toChainId: params.toChainId,
          fromTokenAddress: params.fromToken,
          toTokenAddress: params.toToken,
          fromAmount: params.fromAmount,
          slippage: toSlippageDecimal(params.slippageBps),
          integrator: getIntegrator(params.integrator),
        }),
        signal: controller.signal,
      });

      if (response.status === 404) {
        throw new Error("NO_ROUTE");
      }

      if (!response.ok) {
        throw new Error(`LIFI_ROUTES_HTTP_${response.status}`);
      }

      const payload = (await response.json()) as { routes?: LifiRoute[] };
      const routes = payload.routes;
      if (!Array.isArray(routes) || routes.length === 0) {
        throw new Error("NO_ROUTE");
      }

      return routes;
    } finally {
      clearTimeout(timeout);
    }
  });
}
