# Evaluations: quota resilience and safe resume

## Install
Replace genie/llm.ts and evals/run.ts with the supplied versions. Add genie/rate-limit.ts,
genie/rate-limit.test.ts, evals/checkpoint.ts and evals/checkpoint.test.ts.
Keep the prior orchestration and M5/M6 files unchanged. No schema migration or dependency
change is required. Commit the patch before starting a new benchmark; keep the server
revision and model unchanged while resuming.

## Validate
    npx tsc --noEmit
    npx tsx --test genie/rate-limit.test.ts evals/checkpoint.test.ts evals/criteria.test.ts

Six new unit tests cover retry timing, limits, cancellation, safe deferral and checkpoint identity.
A mock HTTP/SSE run was also used to verify the checkpoint-and-resume lifecycle.
Restart the server after changes, then keep it listening.

## Run the real benchmark
    npx tsx evals/run.ts --limit 40 --delay-ms 30000 --model openai/gpt-oss-20b

The runner checks /health before creating the report. Thirty seconds is only a starting
pacing setting, not a promise to avoid free-tier token or daily quota limits.
If quota is exhausted before approval, the runner preserves the attempt, pauses, and prints
the exact --resume command. Wait until the provider's quota is restored before resuming.
Increase the inter-intent delay when necessary.

    npx tsx evals/run.ts --resume "evals/results/EXACT_CHECKPOINT.json" --delay-ms 60000

The current runner binds the checkpoint to the target intent IDs, dataset digest, model
label, Git HEAD, target count and server origin. Use the exact same implementation and
configuration (the Git commit cannot detect uncommitted or deployment changes).
Older v1 reports are baseline artifacts, not resumable checkpoints. Do not edit reports.

Ctrl+C requests a stop after the active intent; allow the process to finish saving.
If the process died with in_flight set, resume is deliberately refused because the checkout
outcome may be unknown. Inspect the previous synthetic user's traces if available and
start a new run; do not retry an unknown order. Do not launch two runners against the
same checkpoint. Tests create new synthetic users and can create simulated orders.

## Rate limits and measurement
Only explicit HTTP 429 inference rejections are retried, at most twice. Retry-After is
respected up to 15 seconds, otherwise the error is surfaced. If absent, bounded exponential
backoff with jitter is used. Overall request deadline stays 45 seconds.
Never retry a POST order placement or an interrupted streaming body. A provider retry occurs
before any new provider response/tool call, not by replaying the whole chat.
The evaluator only defers known quota errors before approval and with no observed violation
or placement attempt. All deferred attempts retain full evidence in interrupted_attempts.
Completed genuine failures and review cases stay in the denominator; no criteria are changed.
Cost aggregates every recorded attempt, and remains unknown if even one turn lacks cost
coverage. Tool call and latency averages describe completed intent cases; reports separately
show total_attempts, rate_limited_attempts and cost coverage. A partial report is not M6 completion.
A completed 40-intent report provides coverage; task success remains the actual measured result.
