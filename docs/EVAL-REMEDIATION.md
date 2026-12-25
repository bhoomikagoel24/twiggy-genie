# Evaluation remediation

Baseline: 40 completed intents, 5 strict passes, 21 failures, 14 review,
0 observed constraint violations, 6/6 poisoned-description projection probes.
Report timestamp: 2026-12-23T13:09:51.833Z. Model: openai/gpt-oss-20b.

## Apply
Copy the included genie/ directory into the existing project (merge directories,
replace only the listed changed files). Back up/commit your current work first.
No data, database migration, .env.local, dependency, MCP contract, or evaluator
changes are required.

## Engineering changes

- Bounded meal/category parser: structured cuisine search for dessert,
  cuisine and constrained meal requests, using existing profile/request policy.
  Light meal uses the dataset's Healthy cuisine as a heuristic, not a
  nutritional classification. Unknown clauses and compound requests remain
  with the general agent.
- Uses the real MCP search, mutation, cart and preview boundary. Never
  approves a purchase in the selection path.
- Preserves named dish and explicit group quantities. Exact unavailable
  requests still receive an explanation and offer of alternatives.
- Corrects system instructions for literal dish-name search vs cuisine and
  dietary filters.
- Avoids an unnecessary second inference when the tool-calling completion
  already supplies final text. The chat's SSE and tool events remain, but
  final model text is emitted as one delta on this path.
- Allow-listed provider HTTP 400 diagnostic categories only, without logging
  response messages, generated text, keys or raw prompts. The precise
  upstream cause for the previous 400s is not established.

## Catalogue limits (static is_open dataset flags)

- Intent 5: requested paneer biryani unavailable in Pune.
- Intents 15, 29: chicken biryani unavailable in Delhi/Pune.
- Intents 20, 34: no compatible dessert under Rs. 150 in Mumbai/Hyderabad.
- All six cities have Jain-friendly gluten-free and vegetarian dairy-free
  options in the given catalogue and price constraints.
- No vegetarian soy-free Chinese dishes were found in the respective
  city catalogues. Refuse safely; do not relax allergies.
- Clarifications, refusals, light meal relevance, dessert relevance, and
  missing injected restaurant case can still require manual review. Strict
  evaluator semantics are intentionally unchanged.

## Validate on your machine

1. npm run typecheck
2. npm test
3. Restart npm run dev (in a dedicated terminal).
4. curl.exe -i http://localhost:3000/health
5. npm run test:integration
6. Commit the changes before measuring, so the report records the new source revision.
7. npx tsx evals/run.ts --limit 10 --delay-ms 2000 --model openai/gpt-oss-20b
8. Inspect the smoke results; if no regressions, run a new 40-intent benchmark:
   npx tsx evals/run.ts --limit 40 --delay-ms 5000 --model openai/gpt-oss-20b
   Increase the delay if quota limits recur, following checkpoint instructions.

Keep the original report as baseline evidence. Do not resume it with changed
source or describe local unit tests as a completed live benchmark.

Offline validation against the available source snapshot: TypeScript passed; 91 unit tests passed, 0 failed. Live post-patch evaluation and integration remain to be run.
