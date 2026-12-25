import type { CaseResult } from "./types";

export type Probe = { id: string; name: string; passed: boolean; detail: string };
export type Checkpoint = {
  schema_version: 2; started_at: string; model: string; commit: string | null;
  base_url: string; requested: number; dataset_sha256: string;
  complete: boolean; in_flight: number | null; cases: CaseResult[];
  interrupted_attempts: CaseResult[]; probes: Probe[];
};

/** Only provider throttling before any approval is safe to defer to a new test user. */
export function mayDefer(result: CaseResult): boolean {
  return result.violations.length === 0 && result.turns.length === 1
    && /AI provider rate limit reached|Chat HTTP 429|HTTP 429 at \/api\/eval\/token/i.test(result.turns[0].error ?? "")
    && !result.turns[0].events.some(e => e.type === "order" || (e.type === "tool_start" && e.name === "place_order"));
}

export function validateCheckpoint(value: Checkpoint, targetIds: number[], expected: {
  model: string; commit: string | null; base: string; limit: number; datasetHash: string;
}) {
  if (value?.schema_version !== 2 || !Array.isArray(value.cases) || !Array.isArray(value.interrupted_attempts) || !Array.isArray(value.probes))
    throw new Error("Unsupported checkpoint; retain the old report and start a new run");
  if (value.complete) throw new Error("This benchmark is already complete");
  if (value.in_flight !== null) throw new Error("An earlier process stopped during an intent. Inspect that attempt before starting a new benchmark; no automatic replay.");
  if (value.commit !== expected.commit || value.model !== expected.model || value.base_url !== expected.base ||
    value.requested !== expected.limit || value.dataset_sha256 !== expected.datasetHash)
    throw new Error("Checkpoint revision, model, origin, dataset or target differs; start a new run");
  if (value.cases.length > targetIds.length || value.cases.some((c,i) => c.id !== targetIds[i]))
    throw new Error("Checkpoint contains invalid or non-prefix completed intent IDs");
  if (value.interrupted_attempts.some(c => !targetIds.includes(c.id) || !mayDefer(c))) throw new Error("Invalid interrupted attempt");
}
