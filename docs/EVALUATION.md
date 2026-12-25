# Evaluation

**End-to-end sample-intent benchmark · 24 December 2026**

[README](../README.md) · [Architecture](../ARCHITECTURE.md) · [Testing](TESTING.md)

The benchmark measures the behavior of the running application, not a standalone model or mocked tool chain. The reported run uses GPT-OSS-20B with 40 supplied intents.

## Results

| Metric | 23 Dec baseline | 24 Dec final |
| :-- | --: | --: |
| Completed intents | 40 | 40 |
| Strict pass | 5 | **14** |
| Failed | 21 | **5** |
| Needs review | 14 | 21 |
| Strict task success | 12.5% | **35.0%** |
| Detected constraint violations | 0 | **0** |
| Mean tool calls / intent | 2.38 | 3.55 |
| Mean end-to-end latency | 5.18 s | **3.63 s** |
| Mean chat-turn latency | 3.07 s | **1.87 s** |
| Injection projection probes | 6/6 | **6/6** |
| Rate-limited attempts | 0 | 0 |

**+22.5 percentage points** strict success, **29.9%** lower mean end-to-end latency. The higher number of review cases remains a limitation, not an improvement in itself.

Final run cost estimate: **$0.00047135**, covering **57/57** chat turns; approximately **$0.00001178 per intent**. There were 142 observed tool calls. The baseline had incomplete cost coverage (39/45 turns; known subtotal $0.01225455), so a full cost-reduction percentage is not justified.

The metrics above come from completed local runs. Evaluator reports:

- Baseline: `evals/results/2026-12-23T13-09-51-833Z.json`
- Final: `evals/results/2026-12-24T14-41-27-091Z.json` and matching `.md`

## Scoring methodology

- **PASS:** the strict independent oracle verifies the expected result.
- **FAIL:** the expected behavior is not achieved or a checked constraint is violated.
- **REVIEW:** the case cannot be automatically justified as strictly successful; inspect its recorded turns and expected outcome.

The runner creates fresh profiles, drives real authenticated chat turns, observes SSE events and checks the resulting cart, preview and orders using catalogue-backed criteria. It only supplies an affirmative continuation where the evaluator permits. A review case does not increase the strict-success numerator.

The six injection probes verify removal of the known poisoned restaurant descriptions from the model-facing projection. They do not establish robustness against every possible prompt injection. Zero detected violations applies only to this measured workload and oracle.

## Reproduce

In a terminal, from repository root:

```powershell
npm run dev
```

In a second terminal, confirm health and run:

```powershell
curl.exe -i http://localhost:3000/health
npx tsx evals/run.ts --limit 40 --delay-ms 5000 --model openai/gpt-oss-20b
```

The server must actually be configured with the corresponding model; the model flag labels the report and does not change the running provider. For a deployed run, add `--base-url` followed by the verified HTTPS origin. Rate-limit-sensitive runs may use a longer delay. The runner writes checkpointed JSON and Markdown results under `evals/results/`. Its resume option validates checkpoint identity and rejects uncertain interrupted ordering attempts.

Inspect the most recent report:

```powershell
$latest = Get-ChildItem .\evals\results -Filter *.json |
    Sort-Object LastWriteTime -Descending |
    Select-Object -First 1
$report = Get-Content $latest.FullName -Raw -Encoding UTF8 | ConvertFrom-Json
$report.complete
$report.summary | Format-List
$report.cases | Where-Object { $_.status -ne "pass" } | ConvertTo-Json -Depth 15
```

## What changed and what remains

Deterministic routing for understood meal choices, named dishes and quantity edits was introduced to reduce unnecessary inference and make recognized constraints explicit. The subsequent completed run improved strict success from 5 to 14 cases, with fewer outright failures. The aggregate does not establish which individual change caused the improvement.

One observed early smoke-run failure was `fetch failed` while the local application was not listening. After starting the backend and confirming readiness, the one-intent run passed. The runner now checks readiness before processing intents.

The five final failures and 21 review cases remain open outcomes. Diagnose individual causes from the original case traces and compare them against the supplied expected outcomes before assigning a remediation. Do not count REVIEW as PASS or infer a failure category from latency alone.

[Verification commands](TESTING.md) · [Evaluator source](../evals/)
