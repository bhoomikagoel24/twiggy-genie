/** Runtime config is validated at entrypoints, not during offline unit tests. */
type Env = Record<string, string | undefined>;

export class ConfigError extends Error {
  constructor(message: string) { super(message); this.name = "ConfigError"; }
}

function integer(env: Env, name: string, fallback: number, min: number, max: number) {
  const raw = env[name];
  if (raw === undefined || raw === "") return fallback;
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(Number(raw)) || Number(raw) < min || Number(raw) > max)
    throw new ConfigError(`${name} must be an integer between ${min} and ${max}`);
  return Number(raw);
}

const loopback = new Set(["localhost", "127.0.0.1", "[::1]"]);

export function databaseUrl(env: Env = process.env): string {
  if (env.NODE_TLS_REJECT_UNAUTHORIZED === "0") throw new ConfigError("NODE_TLS_REJECT_UNAUTHORIZED=0 is not permitted");
  if (!env.DATABASE_URL?.trim()) throw new ConfigError("DATABASE_URL is required");
  let url: URL;
  try { url = new URL(env.DATABASE_URL); }
  catch { throw new ConfigError("DATABASE_URL must be a valid PostgreSQL URL"); }
  if (!["postgres:", "postgresql:"].includes(url.protocol) || !url.hostname || url.pathname.length <= 1)
    throw new ConfigError("DATABASE_URL must identify a PostgreSQL host and database");
  // URL query parameters can override pg connection config; reject duplicate or
  // conflicting TLS mode settings rather than guessing which takes precedence.
  const params = url.searchParams;
  // pg's connection-string properties override constructor properties. Keep
  // operational limits in the validated DB_* configuration, not the URL.
  const managed = new Set(["query_timeout", "statement_timeout", "lock_timeout",
    "idle_in_transaction_session_timeout", "connectionTimeoutMillis",
    "keepAlive", "keepAliveInitialDelayMillis"]);
  for (const key of params.keys()) {
    if (managed.has(key)) throw new ConfigError("Configure database timeouts and keepalive through the application configuration, not DATABASE_URL");
  }
  if (params.getAll("sslmode").length > 1 || params.has("uselibpqcompat") || params.has("ssl") || params.has("host"))
    throw new ConfigError("DATABASE_URL must use a single sslmode without host, ssl or uselibpqcompat overrides");
  // Remote databases and production connections must verify the peer identity.
  // Current pg versions interpret require/prefer/verify-ca as verify-full;
  // explicitly setting verify-full preserves that protection across upgrades.
  const mode = params.get("sslmode");
  if (mode && !["disable", "prefer", "require", "verify-ca", "verify-full"].includes(mode))
    throw new ConfigError("DATABASE_URL contains an unsupported sslmode");
  if (!loopback.has(url.hostname) || env.NODE_ENV === "production") {
    if (mode === "disable") throw new ConfigError("Remote or production DATABASE_URL requires verified TLS");
    params.set("sslmode", "verify-full");
  } else if (mode && mode !== "disable") {
    params.set("sslmode", "verify-full");
  }
  // Never print or return this value to HTTP clients.
  return url.toString();
}

function origin(raw: string, name: string, httpsOnly = false): URL {
  let url: URL;
  try { url = new URL(raw); } catch { throw new ConfigError(`${name} must contain an HTTP(S) origin`); }
  if (!["http:", "https:"].includes(url.protocol) || (httpsOnly && url.protocol !== "https:")
    || url.username || url.password || url.pathname !== "/" || url.search || url.hash)
    throw new ConfigError(`${name} must contain only an ${httpsOnly ? "HTTPS" : "HTTP(S)"} origin (no path or credentials)`);
  return url;
}

export type ServerConfig = {
  port: number; production: boolean; trustProxyHops: number; httpLogging: boolean;
  allowedHosts: ReadonlySet<string>; allowedOrigins: ReadonlySet<string>; mcpConcurrency: number;
};

export function validateServerConfig(env: Env = process.env): ServerConfig {
  const production = env.NODE_ENV === "production";
  databaseUrl(env);
  databasePoolOptions(env);
  databaseTransactionOptions(env);
  const port = integer(env, "PORT", 3000, 1, 65535);
  const trustProxyHops = integer(env, "TRUST_PROXY_HOPS", 0, 0, 5);
  const mcpConcurrency = integer(env, "MCP_MAX_CONCURRENT", 64, 4, 256);
  const provider = (env.GENIE_PROVIDER || "groq").toLowerCase();
  if (provider !== "groq" && provider !== "gemini") throw new ConfigError("GENIE_PROVIDER must be groq or gemini");
  if (!(provider === "groq" ? env.GROQ_API_KEY : env.GEMINI_API_KEY)?.trim())
    throw new ConfigError(provider === "groq" ? "GROQ_API_KEY is required" : "GEMINI_API_KEY is required");
  if (provider === "gemini" && !env.GENIE_MODEL?.trim()) throw new ConfigError("GENIE_MODEL is required for Gemini");
  if (env.GENIE_MODEL && !env.GENIE_MODEL.trim()) throw new ConfigError("GENIE_MODEL cannot contain only whitespace");
  const prices = [env.GENIE_INPUT_USD_PER_MILLION, env.GENIE_OUTPUT_USD_PER_MILLION];
  const populated = prices.map(value => !!value?.trim());
  if (populated.some(Boolean) && !populated.every(Boolean))
    throw new ConfigError("Configure both Genie token prices or leave both unset");
  if (populated.every(Boolean) && prices.some(value => !Number.isFinite(Number(value)) || Number(value) < 0))
    throw new ConfigError("Genie token prices must be finite, nonnegative numbers");
  for (const name of ["ENFORCE_HOURS", "LOG_HTTP"] as const)
    if (env[name] !== undefined && env[name] !== "" && !["0", "1"].includes(env[name]!))
      throw new ConfigError(`${name} must be 0 or 1`);
  const allowedHosts = new Set([...loopback].map(host => `${host}:${port}`));
  if (port === 80) for (const host of loopback) allowedHosts.add(host);
  const allowedOrigins = new Set<string>();
  if (!production) {
    for (const host of loopback) for (const p of [port, 5173, 6274])
      allowedOrigins.add(new URL(`http://${host}:${p}`).origin);
  }
  if (production && !env.PUBLIC_ORIGIN?.trim()) throw new ConfigError("PUBLIC_ORIGIN is required in production");
  if (env.PUBLIC_ORIGIN?.trim()) {
    const publicUrl = origin(env.PUBLIC_ORIGIN.trim(), "PUBLIC_ORIGIN", production);
    allowedHosts.add(publicUrl.host.toLowerCase());
    if (!publicUrl.port) allowedHosts.add(`${publicUrl.hostname}:${publicUrl.protocol === "https:" ? 443 : 80}`);
    allowedOrigins.add(publicUrl.origin);
  }
  for (const value of (env.MCP_ALLOWED_ORIGINS ?? "").split(",").map(x => x.trim()).filter(Boolean))
    allowedOrigins.add(origin(value, "MCP_ALLOWED_ORIGINS", production).origin);
  return { port, production, trustProxyHops, mcpConcurrency,
    httpLogging: env.LOG_HTTP ? env.LOG_HTTP === "1" : production, allowedHosts, allowedOrigins };
}

export function databasePoolOptions(env: Env = process.env) {
  return {
    max: integer(env, "DB_POOL_MAX", 10, 1, 50),
    connectionTimeoutMillis: integer(env, "DB_CONNECT_TIMEOUT_MS", 10000, 1000, 60000),
    idleTimeoutMillis: 30000,
    maxLifetimeSeconds: 300,
    keepAlive: true,
    keepAliveInitialDelayMillis: 10000,
    query_timeout: integer(env, "DB_QUERY_TIMEOUT_MS", 15000, 5000, 60000),
    application_name: "twiggy-genie",
  };
}

export function databaseTransactionOptions(env: Env = process.env) {
  const queryTimeout = databasePoolOptions(env).query_timeout;
  const statementTimeoutMs = integer(env, "DB_STATEMENT_TIMEOUT_MS", Math.min(10000, queryTimeout - 1000), 1000, 59000);
  const lockTimeoutMs = integer(env, "DB_LOCK_TIMEOUT_MS", Math.min(4000, statementTimeoutMs), 100, 59000);
  if (statementTimeoutMs >= queryTimeout || lockTimeoutMs > statementTimeoutMs)
    throw new ConfigError("Database timeouts must satisfy lock <= statement < client query timeout");
  return {
    statementTimeoutMs, lockTimeoutMs,
    idleTransactionTimeoutMs: 20000,
  };
}
