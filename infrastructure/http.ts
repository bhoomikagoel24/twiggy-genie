import { randomUUID } from "node:crypto";
import type { RequestHandler } from "express";
import type { ServerConfig } from "./config";

/** No Origin is normal for native/CLI MCP clients. A present Origin must be explicitly trusted. */
export function allowedMcpRequest(host: string | undefined, origin: string | undefined,
  config: Pick<ServerConfig, "allowedHosts" | "allowedOrigins">): boolean {
  if (!host || !config.allowedHosts.has(host.toLowerCase())) return false;
  if (origin === undefined) return true;
  return config.allowedOrigins.has(origin);
}

/** Generate our own correlation ID; never log raw URLs, headers, credentials or request bodies. */
export function requestContext(logEnabled: boolean): RequestHandler {
  return (req, res, next) => {
    const requestId = randomUUID();
    res.set("X-Request-Id", requestId);
    if (logEnabled) {
      const began = performance.now();
      const path = req.path;
      const area = path === "/mcp" ? "mcp" : path.startsWith("/api/genie") ? "genie"
        : path.startsWith("/api") ? "commerce" : path === "/health" ? "health" : "web";
      let logged = false;
      const finish = (aborted: boolean) => {
        if (logged) return;
        logged = true;
        console.info(JSON.stringify({ event: "http_request", request_id: requestId,
          area, method: req.method, status: aborted ? null : res.statusCode,
          duration_ms: Math.round(performance.now() - began), aborted }));
      };
      res.once("finish", () => finish(false));
      res.once("close", () => finish(!res.writableFinished));
    }
    next();
  };
}

export function mcpBoundary(config: ServerConfig): RequestHandler {
  return (req, res, next) => {
    res.set("Cache-Control", "no-store");
    if (!allowedMcpRequest(req.headers.host, req.get("origin"), config)) {
      res.status(403).json({ error: "MCP request origin or host is not allowed" });
      return;
    }
    next();
  };
}

/** Reserve synchronously and release exactly once. Scoped to active MCP POST handlers. */
export function concurrencyGate(max: number) {
  let active = 0;
  return {
    acquire(): (() => void) | undefined {
      if (active >= max) return undefined;
      active++;
      let released = false;
      return () => { if (!released) { released = true; active--; } };
    },
  };
}
