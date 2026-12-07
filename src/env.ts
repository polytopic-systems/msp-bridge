export interface Env {
  DB: D1Database;
  /** Static assets: the docs site (Astro Starlight) built into web-dist/docs. */
  ASSETS?: Fetcher;
  /** 'production' | 'staging' | 'development' */
  SITE_ENV: string;
  /** Public origin, e.g. https://mspbridge.polytopic.systems (no trailing slash). The MCP URL is SITE_URL + /mcp. */
  SITE_URL: string;
  CLERK_PUBLISHABLE_KEY: string;
  /** Comma-separated origins allowed as the session token's `azp`. */
  CLERK_AUTHORIZED_PARTIES: string;
  /** Optional: Clerk Frontend API host when it isn't the one in the publishable key. */
  CLERK_FRONTEND_API?: string;
  /** Secrets. */
  CLERK_SECRET_KEY: string;
  CLERK_JWT_KEY?: string;
  MASTER_KEY: string;
  MASTER_KEY_PREVIOUS?: string;
  /** "off" turns off token-header mode on /mcp (X-Firewalla-MSP-Token without sign-in). On by default. */
  MCP_TOKEN_HEADER?: string;
  /** Rate limits (optional bindings). */
  RL_API?: RateLimit;
  RL_MCP?: RateLimit;
}
