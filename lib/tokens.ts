export type Token = {
  symbol: string;
  name: string;
  address: string;
  chainId: number;
  decimals: number;
  logoURI: string;
};

export const NATIVE_TOKEN_ADDRESS = "0x0000000000000000000000000000000000000000";

const TOKENS: Token[] = [
  {
    symbol: "ETH",
    name: "Ether",
    address: NATIVE_TOKEN_ADDRESS,
    chainId: 11155111,
    decimals: 18,
    logoURI: "https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ethereum/info/logo.png",
  },
  {
    symbol: "USDC",
    name: "USD Coin",
    address: "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238",
    chainId: 11155111,
    decimals: 6,
    logoURI:
      "https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ethereum/assets/0xA0b86991c6218b36c1d19d4a2e9eb0ce3606eb48/logo.png",
  },
  {
    symbol: "WETH",
    name: "Wrapped Ether",
    address: "0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14",
    chainId: 11155111,
    decimals: 18,
    logoURI:
      "https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ethereum/assets/0xC02aaA39b223FE8D0A0E5C4F27eAD9083C756Cc2/logo.png",
  },
  {
    symbol: "MATIC",
    name: "Matic",
    address: NATIVE_TOKEN_ADDRESS,
    chainId: 80002,
    decimals: 18,
    logoURI: "https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/polygon/info/logo.png",
  },
  {
    symbol: "USDC",
    name: "USD Coin",
    address: "0x41E94Eb019C0762f9Bfcf9Fb1E58725BfB0e7582",
    chainId: 80002,
    decimals: 6,
    logoURI:
      "https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/polygon/assets/0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174/logo.png",
  },
  {
    symbol: "WMATIC",
    name: "Wrapped Matic",
    address: "0x360ad4f9a9A8EFe9A8DCB5f461c4Cc1047E1Dcf9",
    chainId: 80002,
    decimals: 18,
    logoURI:
      "https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/polygon/assets/0x0d500B1d8E8eD5fEFf5C8C8d4fAadf1270A4BfF0/logo.png",
  },
];

export function getTokensByChain(chainId: number): Token[] {
  return TOKENS.filter((token) => token.chainId === chainId);
}

export function getToken(address: string, chainId: number): Token | undefined {
  const normalizedAddress = address.toLowerCase();
  return TOKENS.find(
    (token) => token.chainId === chainId && token.address.toLowerCase() === normalizedAddress
  );
}

export function getNativeToken(chainId: number): Token | undefined {
  return getToken(NATIVE_TOKEN_ADDRESS, chainId);
}
