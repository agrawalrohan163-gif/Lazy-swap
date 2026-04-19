declare module "next/font/google" {
  export type NextFont = {
    className: string;
    style: {
      fontFamily: string;
    };
    variable?: string;
  };

  export type InterOptions = {
    subsets?: string[];
    weight?: string[];
    style?: string[];
    display?: "auto" | "block" | "swap" | "fallback" | "optional";
    preload?: boolean;
    variable?: string;
    fallback?: string[];
    adjustFontFallback?: boolean;
  };

  export function Inter(options?: InterOptions): NextFont;
}

declare module "next/navigation" {
  export type Params = Record<string, string | string[]>;

  export type NavigateOptions = {
    scroll?: boolean;
  };

  export type PrefetchOptions = {
    onInvalidate?: () => void;
  };

  export type AppRouterInstance = {
    back(): void;
    forward(): void;
    refresh(): void;
    push(href: string, options?: NavigateOptions): void;
    replace(href: string, options?: NavigateOptions): void;
    prefetch(href: string, options?: PrefetchOptions): void;
  };

  export function useRouter(): AppRouterInstance;
  export function usePathname(): string;
  export function useParams<T extends Params = Params>(): T;
}

declare module "next/link" {
  import type { AnchorHTMLAttributes, ReactNode } from "react";

  export type LinkProps = {
    href: string;
    children?: ReactNode;
    prefetch?: boolean;
    replace?: boolean;
    scroll?: boolean;
    className?: string;
  } & Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href">;

  export default function Link(props: LinkProps): JSX.Element;
}
