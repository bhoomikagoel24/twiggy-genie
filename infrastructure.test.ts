import assert from "node:assert/strict";
import { test } from "node:test";
import { EventEmitter } from "node:events";
import type { Request, Response } from "express";
import { databaseUrl, databasePoolOptions, validateServerConfig, ConfigError } from "./infrastructure/config";
import { allowedMcpRequest, concurrencyGate, requestContext } from "./infrastructure/http";

const env = {
  DATABASE_URL: "postgresql://user:fixture-password@db.example.test/twiggy?sslmode=require&channel_binding=require",
  GROQ_API_KEY: "fixture-key",
};

test("remote database URL preserves connection parameters and normalizes TLS", () => {
  const result = new URL(databaseUrl(env));
  assert.equal(result.searchParams.get("sslmode"), "verify-full");
  assert.equal(result.searchParams.get("channel_binding"), "require");
  assert.equal(result.password, "fixture-password");
  assert.equal(new URL(databaseUrl({DATABASE_URL: "postgresql://user:pw@localhost/twiggy"})).searchParams.get("sslmode"), null);
});

test("database TLS cannot be disabled remotely or bypassed by conflicting parameters", () => {
  for (const suffix of ["sslmode=disable", "sslmode=no-verify", "sslmode=require&sslmode=disable",
    "sslmode=require&uselibpqcompat=true", "ssl=0", "host=localhost"]) {
    assert.throws(() => databaseUrl({ DATABASE_URL: "postgresql://user:pw@db.example.test/twiggy?" + suffix }), ConfigError);
  }
  assert.throws(() => databaseUrl({...env, NODE_TLS_REJECT_UNAUTHORIZED: "0"}), ConfigError);
  assert.throws(() => databaseUrl({DATABASE_URL:"postgresql://u:p@localhost/twiggy?sslmode=disable", NODE_ENV:"production"}), ConfigError);
});

test("configuration rejects missing keys, invalid URLs, invalid ports and partial pricing", () => {
  assert.throws(() => validateServerConfig({}), /DATABASE_URL/);
  assert.throws(() => validateServerConfig({...env,GROQ_API_KEY:""}), /GROQ_API_KEY/);
  assert.throws(() => validateServerConfig({...env,GENIE_PROVIDER:"arbitrary"}), /GENIE_PROVIDER/);
  assert.throws(() => validateServerConfig({...env,GENIE_PROVIDER:"gemini",GEMINI_API_KEY:"fixture"}), /GENIE_MODEL/);
  assert.throws(() => validateServerConfig({...env,PORT:"3000.5"}), /PORT/);
  assert.throws(() => validateServerConfig({...env,GENIE_INPUT_USD_PER_MILLION:"0.1"}), /both/);
  assert.throws(() => validateServerConfig({...env,GENIE_INPUT_USD_PER_MILLION:"-1",GENIE_OUTPUT_USD_PER_MILLION:"1"}), /nonnegative/);
  assert.doesNotThrow(() => validateServerConfig({...env,GENIE_INPUT_USD_PER_MILLION:"0",GENIE_OUTPUT_USD_PER_MILLION:"0"}));
  assert.throws(() => databaseUrl({DATABASE_URL:"https://private-fixture-password"}), err => err instanceof ConfigError && !err.message.includes("private-fixture-password"));
});

test("production requires a valid HTTPS origin; proxy trust is explicit", () => {
  assert.throws(() => validateServerConfig({...env,NODE_ENV:"production"}), /PUBLIC_ORIGIN/);
  assert.throws(() => validateServerConfig({...env,NODE_ENV:"production",PUBLIC_ORIGIN:"http://app.example.test"}), /HTTPS/);
  assert.throws(() => validateServerConfig({...env,PUBLIC_ORIGIN:"https://app.example.test/mcp"}), /no path/);
  assert.throws(() => validateServerConfig({...env,TRUST_PROXY_HOPS:"true"}), /TRUST_PROXY_HOPS/);
  const config = validateServerConfig({...env,NODE_ENV:"production",PUBLIC_ORIGIN:"https://app.example.test"});
  assert.equal(config.trustProxyHops,0);
  assert.equal(config.httpLogging,true);
  assert.ok(config.allowedHosts.has("app.example.test"));
});

test("MCP validates exact host and browser origin without blocking native clients", () => {
  const local = validateServerConfig(env);
  assert.equal(allowedMcpRequest("localhost:3000",undefined,local),true);
  assert.equal(allowedMcpRequest("127.0.0.1:3000","http://127.0.0.1:6274",local),true);
  assert.equal(allowedMcpRequest("localhost:3000","https://untrusted.example.test",local),false);
  assert.equal(allowedMcpRequest("attacker.example.test",undefined,local),false);
  assert.equal(allowedMcpRequest("localhost:3000","null",local),false);
  assert.equal(allowedMcpRequest(undefined,undefined,local),false);
  const prod=validateServerConfig({...env,NODE_ENV:"production",PUBLIC_ORIGIN:"https://app.example.test",MCP_ALLOWED_ORIGINS:"https://client.example.test"});
  assert.equal(allowedMcpRequest("app.example.test","https://client.example.test",prod),true);
  assert.equal(allowedMcpRequest("app.example.test",undefined,prod),true);
  assert.equal(allowedMcpRequest("127.0.0.1:3000",undefined,prod),true);
  assert.equal(allowedMcpRequest("app.example.test","http://localhost:6274",prod),false);
});

test("pool configuration bounds connection resources and rejects invalid values", () => {
  assert.equal(databasePoolOptions({}).max,10);
  assert.equal(databasePoolOptions({DB_POOL_MAX:"5"}).max,5);
  assert.throws(() => databasePoolOptions({DB_POOL_MAX:"0"}), /DB_POOL_MAX/);
});

test("MCP capacity is bounded and releases are idempotent", () => {
  const gate = concurrencyGate(1);
  const release = gate.acquire();
  assert.ok(release);
  assert.equal(gate.acquire(),undefined);
  release();
  release();
  const next = gate.acquire();
  assert.ok(next);
  assert.equal(gate.acquire(),undefined);
  next();
});

test("request logging uses correlation IDs and excludes credentials and payloads", t => {
  const logs: string[] = [];
  t.mock.method(console, "info", (line: string) => logs.push(line));
  const response = new EventEmitter() as EventEmitter & {statusCode:number; writableFinished:boolean; set:(name:string,value:string)=>void};
  let id = "";
  response.statusCode = 200;
  response.writableFinished = true;
  response.set = (name,value) => { if(name==="X-Request-Id") id=value; };
  const req = {path:"/api/orders/private-order-id",method:"POST",headers:{authorization:"Bearer secret-token"},body:{password:"private-password"}};
  let continued = false;
  requestContext(true)(req as unknown as Request,response as unknown as Response,()=>{continued=true});
  response.emit("finish"); response.emit("close");
  assert.ok(continued);
  assert.match(id,/^[a-f0-9-]{36}$/);
  assert.equal(logs.length,1);
  assert.equal(JSON.parse(logs[0]!).request_id,id);
  assert.equal(JSON.parse(logs[0]!).area,"commerce");
  assert.doesNotMatch(logs[0]!,/private-order-id|secret-token|private-password/);
});
