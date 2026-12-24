# Architecture

> **Agents propose. Code verifies. You authorize.**

[Overview](#1-system-overview) · [Agent](#2-agent-orchestration) · [Checkout](#3-confirmation-bound-checkout) · [Data](#4-persistence-and-isolation) · [Experience](#5-conversation-memory-and-voice) · [Resilience](#6-operational-resilience)

## 1. System overview

<img src="docs/assets/system-topology.svg" alt="Web agent and external MCP clients connect to one authenticated commerce layer; REST and MCP share the service." width="100%">

The production design serves the React/Vite client and the Express API from one origin. Genie is a real MCP client of the same stateless Streamable HTTP endpoint exposed to external hosts. REST and MCP call shared service functions rather than duplicating commerce rules. The inference provider is never given transaction authority.

| Layer | Responsibility | Source |
| :-- | :-- | :-- |
| Presentation | Chat, cart, tool traces, preferences, voice, history | [frontend/src/](frontend/src/) |
| Orchestration | Intent routing, prompt, request constraints and user approval | [genie/agent/](genie/agent/) |
| Protocol | MCP server, bearer authentication and Zod tool contracts | [server.ts](server.ts), [contracts.ts](contracts.ts), [genie/mcp.ts](genie/mcp.ts) |
| Domain | Catalogue projection, diet/allergy rules, lifecycle, transactions | [catalog.ts](catalog.ts), [core.ts](core.ts), [service.ts](service.ts) |
| Persistence | PostgreSQL schema, pooled access, session tokens | [schema.sql](schema.sql), [db.ts](db.ts), [auth.ts](auth.ts) |
| Verification | Independent outcome scoring and safety probes | [evals/](evals/), [docs/TESTING.md](docs/TESTING.md) |

## 2. Agent orchestration

Genie avoids involving an LLM when a request can be interpreted unambiguously in code. Named dish orders, delegated food choice, supported quantity edits and preference recall have dedicated routes. Other requests use bounded tool-calling inference. Ambiguous requests ask a clarifying question rather than authorizing an order.

```mermaid
flowchart TD
    U["User message"] --> C["Extract request constraints and load cart"]
    C --> R{"Recognized intent?"}
    R -->|"Ambiguous"| Q["Clarify · no purchase"]
    R -->|"Supported order / edit / recall"| D["Deterministic execution"]
    R -->|"Complex request"| L["LLM proposes tool calls"]
    D --> P["Policy checks + typed MCP operations"]
    L --> P
    P --> V{"Ready for checkout?"}
    V -->|"No"| A["Respond / show current cart"]
    V -->|"Yes"| B["Create preview · await later approval"]
    classDef intelligence fill:#172338,stroke:#60A5FA,color:#E2E8F0
    classDef commerce fill:#342620,stroke:#FB923C,color:#FDBA74
    classDef verification fill:#122B2C,stroke:#34D399,color:#D1FAE5
    class U,C,R,D,L,Q,A intelligence
    class P,V verification
    class B commerce
```

### Constraint enforcement

| Boundary | Enforcement |
| :-- | :-- |
| Catalogue and profile | Search filters out incompatible dishes; menu exposes blocking reasons. Cart mutation and order placement independently validate current eligibility. |
| Diet and allergens | Four supported profiles (vegetarian, Jain, eggetarian, nonvegetarian); canonical allergy aliases; missing or unrecognized declarations fail closed when safety cannot be established. |
| Budget | Recognized per-request spending caps in Genie are evaluated against the cart total; the stored profile budget is a warning threshold in the commerce preview, not an unconditional transaction cap. |
| ETA and spice | Catalogue-backed filtering; ETA combines prep time and distance-based travel. Genie checks recognized request constraints rather than relying on model prose. |
| Prompt injection | Raw restaurant descriptions are excluded from the model-facing catalogue projection. Model output is still untrusted. |
| Availability | Dataset open/closed flags are enforced; time-window enforcement can also be enabled. |

The ETA is estimated using Haversine distance and a 20 km/h travel assumption, rounded to a whole minute. Initial coordinates are city-centroid estimates, not live geocoding or delivery dispatch. The dataset's allergen declarations cannot establish real-world cross-contact safety.

Genie's model-facing MCP allowlist excludes preview, placement and cancellation. The application controls those operations. Bounded inference and tool execution prevent unbounded reasoning loops; provider rate-limit retries are limited.

## 3. Confirmation-bound checkout

The LLM is a proposer. The user is the approval authority. The server is the transaction authority.

```mermaid
flowchart LR
    A["Cart"] --> B["preview_order"]
    B --> C["User-bound ID · 5 min"]
    C --> D{"Explicit yes"}
    D -->|"No / edit / expiry"| A
    D -->|"Yes"| E{"Total > ₹2,000?"}
    E -->|"Yes"| F["Second distinct approval"]
    E -->|"No"| G["place_order"]
    F --> G
    G --> H["Atomic order + consume ID + clear cart"]
    classDef commerce fill:#342620,stroke:#FB923C,color:#FDBA74
    classDef verification fill:#122B2C,stroke:#34D399,color:#D1FAE5
    class A,B,G commerce
    class C,D,E,F,H verification
```

The confirmation references the authenticated user, expiry, cart fingerprint, total and address. Cart changes invalidate unused confirmations, including changes that restore an earlier basket. Profile changes also revoke checkout authorization. Genie requires a distinct affirmative turn and a second affirmative turn for totals strictly above ₹2,000.

At placement, the service locks the user row, revalidates the cart, claims the unused confirmation and inserts the order in one transaction. It clears the cart in that same transaction. A concurrent duplicate request cannot claim the same confirmation twice. Invalid, expired or consumed IDs never authorize a new order.

For external clients, the typed MCP contract exposes the confirmation ID and high-value acknowledgment parameter. The host must display the preview and collect human consent, including the additional consent above ₹2,000. The server proves confirmation integrity, not the authenticity of a human gesture inside an unrelated host.

### Confirmation as a protocol

```mermaid
sequenceDiagram
    actor U as User
    participant G as Genie policy
    participant M as MCP SDK and registry
    participant S as Commerce service
    participant P as PostgreSQL
    U->>G: Request meal with constraints
    G->>M: Search / menu / set quantity
    M->>S: Validate and mutate
    S->>P: Commit user-owned cart
    G->>M: preview_order
    M->>S: Check current cart and profile
    S->>P: Persist ID, fingerprint, expiry
    P-->>S: Confirmation ID
    S-->>M: Preview + private ID
    M-->>G: Validated preview
    G-->>U: Public preview; ask for yes
    U->>G: Yes
    opt Total above INR 2,000
        G-->>U: Ask again
        U->>G: Second yes
    end
    G->>M: place_order(private ID, ack)
    M->>S: Execute checkout transaction
    S->>P: Lock user, claim ID, revalidate
    S->>P: Insert order, clear cart, commit
    P-->>S: Order ID
    S-->>M: PLACED
    M-->>G: Validated result
    G-->>U: Order ID and tracking
```

The user-facing preview omits the raw confirmation ID; Genie keeps it in server-owned pending state.

### Transaction boundary

```mermaid
flowchart TD
    B["BEGIN"] --> L["SELECT user FOR UPDATE<br/>reload profile"]
    L --> C["Claim unused confirmation<br/>by ID and user"]
    C --> V["Reload and validate cart<br/>expiry, hash, high-value acknowledgement"]
    V --> K{"All checks pass?"}
    K -->|"No"| R["ROLLBACK<br/>claim and writes undone"]
    K -->|"Yes"| O["INSERT order snapshot"]
    O --> E["Clear cart and unused confirmations"]
    E --> COM["COMMIT"]
    classDef safe fill:#E7F1E9,stroke:#61826A,color:#203C29
    classDef blocked fill:#FAE6E4,stroke:#B86559,color:#5A261F
    class COM safe
    class R blocked
```

### Order lifecycle

```mermaid
stateDiagram-v2
    [*] --> PLACED
    PLACED --> ACCEPTED: 1 min
    ACCEPTED --> PREPARING: 3 min
    PREPARING --> OUT_FOR_DELIVERY: 8 min
    OUT_FOR_DELIVERY --> DELIVERED: 15 min
    PLACED --> CANCELLED
    ACCEPTED --> CANCELLED
    DELIVERED --> [*]
    CANCELLED --> [*]
```

Times are elapsed from placement, not the prior transition. The simulator derives status from persisted timestamps; no background dispatch worker or real payment is implied. Cancellation is available only before preparation.

## 4. Persistence and isolation

<img src="docs/assets/domain-graph.svg" alt="Domain graph: a user declares a profile that is checked when dishes enter the cart; a single-use confirmation binds the cart and is consumed to create an order." width="100%">

```mermaid
erDiagram
    USERS ||--o{ API_TOKENS : owns
    USERS ||--o{ CART_ITEMS : owns
    USERS ||--o{ CONFIRMATIONS : owns
    USERS ||--o{ ORDERS : owns
    USERS ||--o{ GENIE_CONVERSATIONS : owns
    RESTAURANTS ||--o{ DISHES : offers
    RESTAURANTS ||--o{ ORDERS : receives
    DISHES ||--o{ CART_ITEMS : references
```

| Entity | Invariant |
| :-- | :-- |
| Users / tokens | Scrypt password hashing with unique salts and timing-safe comparison. Random bearer tokens are hashed in storage and expire; logout revokes the token. |
| Cart | One restaurant per user cart; unique dish within that cart; validated quantities 1–20; zero removes an item. |
| Confirmations | User-owned, expiring and single-use; mutations invalidate earlier previews. |
| Orders | Immutable basket snapshot and total, placement time and cancellation time. |
| Conversations | User-scoped transcript records, separate from live cart and authorization state. |

Authentication resolves the user server-side; the client cannot authorize a different user by supplying an ID. The evaluation endpoint creates a fresh synthetic user and returns a bearer with access to that account only.

## 5. Conversation, memory and voice

### History is not authorization

```mermaid
flowchart LR
    A["Active chat"] -->|"New chat"| B["Save transcript"]
    B --> C["Fresh context"]
    B --> D["Recent chats"]
    D --> E["View / rename / delete"]
    D -->|"Continue"| F["Fresh session from transcript"]
    C --> G["Current cart and orders"]
    F --> G
    classDef info fill:#172338,stroke:#60A5FA,color:#E2E8F0
    classDef safe fill:#122B2C,stroke:#34D399,color:#D1FAE5
    class A,B,D,E info
    class C,F,G safe
```

The persistent archive stores transcript messages, not bearer tokens or live confirmation IDs. Continuing an archived conversation hydrates a fresh agent context, not an earlier approval or abandoned request constraint. New chat and archive navigation do not silently clear the user's current cart or cancel orders.

Preference memory derives from eligible, confirmed and non-cancelled order history. It ranks repeated baskets, reprices against the current catalogue and checks diet, allergies, city, availability and active constraints. A suggestion is read-only; an explicit repeat prepares a fresh cart and requires checkout approval.

### Voice and readable streaming

```mermaid
flowchart LR
    M["Microphone"] --> N["Browser speech recognition"]
    M --> R["Recorded dictation"]
    R --> T["Authenticated transcription API"]
    T --> W["Groq Whisper"]
    N --> E["Editable transcript"]
    W --> E
    E -->|"User sends"| A["Genie agent"]
    classDef intelligence fill:#172338,stroke:#60A5FA,color:#E2E8F0
    classDef approval fill:#342620,stroke:#FB923C,color:#FDBA74
    class M,N,R,T,W,A intelligence
    class E approval
```

Browser speech recognition and recorded dictation are separate paths. The fallback records a short audio clip after permission and forwards it through an authenticated transcription endpoint using Whisper Large V3 Turbo. Recording and upload are bounded; audio is not persisted by the application. The visual waveform indicates capture activity. The editable transcript fills the composer rather than automatically sending or approving an order. Browser speech synthesis can read replies aloud.

Genie's chat endpoint emits SSE events for actual tool starts/ends, cart snapshots, previews, deltas and completion metrics. Order tracking uses an authenticated SSE stream with periodic snapshots of the simulator. Terminal states stop subscriptions; clients can reconnect without inventing state updates.

### Event contracts

| SSE event | Purpose |
|---|---|
| `session` | Binds current conversation |
| `tool_start` / `tool_end` | Actual named operations, arguments, duration and result status; local memory reads are distinct from MCP calls |
| `cart` / `preview` | Current cart and public approval snapshot |
| `policy` / `error` | Rejected action or safe error message |
| `delta` | Assistant response text |
| `order` | Validated order result |
| `done` | Calls, latency, token metrics and estimated cost if known |
| `order_status` | Separate authenticated tracking stream |

## 6. Operational resilience

| Failure / concern | Design response |
| :-- | :-- |
| Transient database acquisition failure | Bounded acquisition timeout; one limited retry before starting a transaction. |
| Connection loss during a transaction | Discard broken connection, attempt rollback when appropriate, return an error. |
| Uncertain commit result | Do not blindly replay a write. Re-read authoritative state before retrying the user action. |
| Database outage | `/health` reports 503; `/live` distinguishes process liveness. |
| Provider rate limit | Bounded backoff respecting supported retry hints; do not auto-approve during recovery. |
| Shutdown | Stop accepting new work, drain active requests and close the pool. |
| MCP ingress | Validate applicable Host/Origin, limit concurrency, parse bounded payloads and authenticate before executing tools. |

See [infrastructure/database.ts](infrastructure/database.ts), [infrastructure/config.ts](infrastructure/config.ts), [infrastructure/http.ts](infrastructure/http.ts) and [genie/providers/](genie/providers/).

## 7. Deliberate trade-offs

- **PostgreSQL over process-only carts:** durable user-owned commerce state and atomic confirmation claims.
- **Stateless MCP transport:** each request re-authenticates; external hosts need no session affinity for the MCP tools.
- **Single application origin:** fewer cross-origin and deployment concerns; process-local active chat state favors a single instance for the current release.
- **Deterministic routing plus an LLM:** reduced inference overhead on well-understood tasks, but language coverage still has gaps. The evaluation explicitly retains failures and review cases.
- **No unsupported guarantees:** simulated delivery, dataset-level allergen facts, no payment integration, no OAuth/Dynamic Client Registration and no proof of universal prompt-injection immunity.

[Benchmark evidence](docs/EVALUATION.md) · [Test procedure](docs/TESTING.md) · [MCP contract](docs/MCP.md) · [Production setup](docs/DEPLOYMENT.md)
