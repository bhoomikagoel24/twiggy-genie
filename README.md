<div align="center">

<img src="docs/assets/twiggy-header.svg" alt="Twiggy Genie — agents propose, code verifies, you authorize. Illustrative order preview." width="100%">

**One commerce engine. Any compatible AI assistant. Human-controlled checkout.**

![MCP](https://img.shields.io/badge/MCP-Streamable_HTTP-60A5FA?style=flat-square&labelColor=101827)
![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6?style=flat-square&logo=typescript&logoColor=white&labelColor=101827)
![React](https://img.shields.io/badge/React-Vite-60A5FA?style=flat-square&logo=react&logoColor=white&labelColor=101827)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-Neon-34D399?style=flat-square&logo=postgresql&logoColor=white&labelColor=101827)
![Groq](https://img.shields.io/badge/Groq-GPT_OSS-FB923C?style=flat-square&labelColor=101827)

[Architecture](#architecture) · [Try Genie](#try-genie) · [Evaluation](#evaluation) · [Quick start](#quick-start) · [MCP integration](docs/MCP.md)

</div>

---

## The problem

Natural-language commerce is easy to demonstrate and difficult to trust. A food-ordering assistant must interpret dietary restrictions, budget and time constraints, while never inventing catalogue facts or authorizing a purchase on its own.

**Twiggy Genie** makes ordering a conversation without making the LLM the authority over a transaction. Its own web agent and external MCP clients share the same authenticated commerce operations.

## Overview

Twiggy Genie is an MCP-native agentic commerce platform that bridges conversational AI and transactional food ordering through constraint-aware reasoning, deterministic safety policies and human-authorized execution. It lets AI assistants discover restaurants, evaluate dietary and budget constraints, manage carts and execute verified orders through one authenticated tool interface.

<p align="center">
  <img src="docs/assets/card-problem.svg" width="290" alt="The problem: a model can misread a restriction, invent a dish or act too early."/>
  <img src="docs/assets/card-solution.svg" width="290" alt="The solution: one MCP commerce interface for Genie and external assistants."/>
  <img src="docs/assets/card-safeguard.svg" width="290" alt="The safeguard: catalogue rules checked on the server, checkout bound to a confirmation."/>
</p>

## At a glance
<table>
<tr>
<td align="center" width="25%"><b>120</b><br>Restaurants</td>
<td align="center" width="25%"><b>3,000</b><br>Dishes</td>
<td align="center" width="25%"><b>6</b><br>Cities</td>
<td align="center" width="25%"><b>8</b><br>MCP tools</td>
</tr>
</table>

## System Capabilities

<table>
  <tr>
    <td width="50%" valign="top">
      <h3>MCP-native interoperability</h3>
      <p>A standards-based Streamable HTTP server exposes eight typed commerce tools. Genie and external MCP clients share the same authenticated execution boundary.</p>
    </td>
    <td width="50%" valign="top">
      <h3>Constraint-aware intelligence</h3>
      <p>Hybrid agent orchestration combines deterministic intent handling with bounded LLM tool selection for contextual, multi-turn requests.</p>
    </td>
  </tr>
  <tr>
    <td valign="top">
      <h3>Safety by design</h3>
      <p>Diet, declared allergens, restaurant availability and cart integrity are enforced in commerce code. Recognized explicit budget and ETA constraints are checked by Genie.</p>
    </td>
    <td valign="top">
      <h3>Human-authorized checkout</h3>
      <p>Expiring, cart-bound confirmation identifiers and atomic consumption protect purchase execution. Orders above ₹2,000 require additional acknowledgement.</p>
    </td>
  </tr>
  <tr>
    <td valign="top">
      <h3>Observable execution</h3>
      <p>Streaming tool traces, independent catalogue checks, policy feedback and live simulated order tracking make actions visible rather than opaque.</p>
    </td>
    <td valign="top">
      <h3>Persistent context</h3>
      <p>Preference memory recalls compatible confirmed orders, while saved chat history preserves conversations without restoring stale checkout authorization.</p>
    </td>
  </tr>
</table>

## Architecture

<img src="docs/assets/system-topology.svg" alt="Genie and external MCP clients share an authenticated commerce service, curated catalogue and PostgreSQL; inference is separate from authorization." width="100%">

- **Intelligence:** deterministic routes for understood orders and edits; tool-using inference for complex language.
- **Commerce:** typed tools, per-user data isolation, catalogue-backed search and transactional checkout.
- **Experience:** streaming chat, tool execution trace, constraint evidence, a live cart, order tracking, preference recall, reusable chat history and voice input.

**One commerce authority, two access paths.** The web assistant uses the actual MCP client, while external assistants can connect directly through the authenticated endpoint. The shared domain service owns catalogue validation, cart mutations and transactional checkout.

Read [ARCHITECTURE.md](ARCHITECTURE.md) for the request-routing, authorization and failure-recovery design.

### How a request is routed

<img src="docs/assets/request-routing.svg" alt="Quantity edits, named dishes and delegated choices are handled in code; complex requests use bounded LLM reasoning. Both pass the same checks." width="100%"/>

### Agent execution pipeline

<img src="docs/assets/execution-flow.svg" alt="Intent, recognized constraints, hybrid cart preparation, fresh preview, explicit human approval, and atomic order placement. Ambiguity, unsafe edits, and high-value orders require separate handling." width="100%"/>

Search and cart preparation are reversible operations. Checkout is not: Genie holds the confirmation identifier server-side and handles explicit approval independently of the model. An expired or changed cart must be previewed again.

<details>
<summary><b>What happens when you start a new chat</b></summary>
<br/>
<img src="docs/assets/chat-history.svg" alt="The transcript is saved, agent context resets, earlier chats stay readable, and cart and orders are unchanged." width="100%"/>
</details>

## Experience Genie

Create a profile in Bengaluru with vegetarian diet, peanut allergy and a ₹500 default budget. Send these messages as separate turns.

**01 — Find a compatible meal**

```text
Order something spicy under ₹300 that arrives in 30 minutes, no peanuts, I am vegetarian
```

Inspect the actual tool trace and cart preview. No order is placed yet.

**02 — Test the constraint boundary**

```text
Make it two
```

If two portions exceed ₹300, the edit is rejected. If they fit, try a larger quantity within the supported range that exceeds the requested budget.

**03 — Refresh checkout and approve**

```text
Checkout
```

```text
Yes
```

Watch the simulated order lifecycle. Above ₹2,000, Genie requires a separate second approval.

**04 — Return to your preferences**

Start a new chat and ask:

```text
What's my usual?
```

Genie recalls eligible past orders without silently reordering them. Recent chats can be reopened or continued without restoring expired checkout authorization. Voice dictation supports transcript review before sending.

## Engineering decisions

| Decision | Why it matters |
| :-- | :-- |
| Code-owned approval | A model cannot manufacture a valid checkout confirmation. |
| Cart-bound, expiring authorization | Editing the cart or profile invalidates prior approval; placement is atomic. |
| Catalogue-grounded constraints | Diet, declared allergens, restaurant availability and prices are validated on the server. |
| Hybrid agent | Avoid unnecessary inference for clearly understood requests; clarify ambiguity. |
| Data projection | Untrusted restaurant descriptions are excluded from model-facing tools. |
| Failure-aware database access | Bounded connection acquisition, readiness checks and no blind replay of uncertain writes. |

The safety boundary is based on the supplied dataset, not verified kitchen cross-contact information. External hosts must collect human approval themselves; Genie enforces its approval turns in code.

## Evaluation

**40 sample intents · GPT-OSS-20B · 24 Dec 2026**

<table>
<tr>
<td align="center" width="25%"><b>0 / 40</b><br>Detected constraint-violation cases</td>
<td align="center" width="25%"><b>6 / 6</b><br>Injection projection probes</td>
<td align="center" width="25%"><b>35%</b><br>Strict task success</td>
<td align="center" width="25%"><b>3.63 s</b><br>Mean end-to-end latency</td>
</tr>
</table>

<img src="docs/assets/benchmark-outcomes.svg" alt="Baseline: 5 pass, 14 review, 21 fail. Final: 14 pass, 21 review, 5 fail. Strict success 12.5% to 35%." width="100%">

**14 passed · 5 failed · 21 require review.** Review outcomes are not counted as successes.

[Benchmark methodology, results and reproduction →](docs/EVALUATION.md)

## Quick start

**Prerequisites:** Node.js 22.12+ (Node 24 used in development), PostgreSQL and a configured LLM provider.

```powershell
npm ci
npm --prefix frontend ci
if (!(Test-Path .env.local)) { Copy-Item .env.example .env.local }
```

Fill the database URL and provider credentials in `.env.local`. For a new, empty database, run `npm run seed` once.

```powershell
npm --prefix frontend run build
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). The same origin exposes the Streamable HTTP MCP endpoint at `/mcp`.

### Connect an MCP client

Obtain a per-user evaluation token:

```powershell
$base = "http://localhost:3000"
$profile = '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
$token = (Invoke-RestMethod -Method Post -Uri "$base/api/eval/token" -ContentType "application/json" -Body $profile).token
```

Use `$base/mcp` as the Streamable HTTP URL and send `Authorization: Bearer <token>`. For deployment use the public HTTPS origin. A compatible client must support custom bearer headers.

[Tool contract, Inspector commands and confirmation flow →](docs/MCP.md)

## Documentation

| Guide | Contents |
| :-- | :-- |
| [ARCHITECTURE.md](ARCHITECTURE.md) | Trust boundaries, agent execution, persistence and resilience |
| [docs/MCP.md](docs/MCP.md) | External integration and tool contract |
| [docs/EVALUATION.md](docs/EVALUATION.md) | Measured results, limitations and reproducibility |
| [docs/TESTING.md](docs/TESTING.md) | Unit, integration, frontend and security verification |
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | Production build, environment and release checks |

> **Scope:** Twiggy uses a simulated food catalogue and order lifecycle. Dietary checks rely on catalogue declarations; ETA is modeled rather than real dispatch data. It does not process real payments. External clients must collect human consent before placement.

---

<div align="center">

**Agents propose. Code verifies. You authorize.**

</div>

<div align="center">
  <strong>Designed and built by <a href="https://github.com/bhoomikagoel24">Bhoomika Goel</a></strong>
  <br/>

*Agentic AI · Model Context Protocol · Transactional Systems*
<br/>
<!-- <img src="https://capsule-render.vercel.app/api?type=waving&color=gradient&customColorList=6,11,20&height=120&section=footer" /> -->
<img
  src="https://capsule-render.vercel.app/api?type=waving&color=gradient&customColorList=6,11,20&height=120&section=footer"
  width="100%"
  alt="Footer wave"
/>
</div>