# Twiggy Genie — Architecture

This document covers Twiggy Genie's system architecture, data model, security boundaries, runtime flows, and key engineering trade-offs.

---

## 1. High-Level System Diagram

Every ordering client — the **Genie** web chat, external MCP clients (**Claude Desktop**, **Cursor**, **MCP Inspector**), group-order invite links, and automated eval harnesses — routes through the same Express application (`server.ts` / `api/index.ts`), the same Zod-typed MCP tools (`server/mcp.ts`), and the same deterministic guardrail layer (`server/guardrails.ts` + `server/commerce.ts`).

```mermaid
flowchart TB
    subgraph Clients["Clients"]
        Web["React 19 Web App\n(Vite · Tailwind v4)"]
        Guest["Group Invite Guest Page\n(/?group=GRP-XXXXXX)"]
        ExtMCP["External MCP Clients\n(Claude · Cursor · Inspector)"]
        Grader["Automated Graders\n& Eval CLI (scripts/eval.ts)"]
    end

    subgraph Vercel["Vercel Serverless / Local Node Host"]
        Static["Static SPA Assets (dist/)\nServed by Vercel CDN or Express"]
        API["Express 4 App (server.ts)\nWrapped by api/index.ts on Vercel"]
        Agent["Genie Agent (server/agent.ts)\nGemini 3.5 Flash Lite + InMemoryTransport"]
        MCP["Streamable HTTP MCP Server\nPOST /mcp · 9 Zod-typed tools"]
        Guard["Deterministic Guardrails\nserver/guardrails.ts"]
        Commerce["Commerce & Group Engine\nserver/commerce.ts · groupOrders.ts"]
        DBLayer["Persistence Adapter (server/db.ts)\nNeon HTTP or local store.json"]
    end

    subgraph External["External Services & Data"]
        Gemini["Google Gemini API\n(server-side GEMINI_API_KEY)"]
        Meteo["Open-Meteo Weather API\n(no key; seasonal fallback)"]
        Neon[("Neon Postgres\n(PostgreSQL 18, pooled)")]
        Seed["Immutable v1 Dataset\ndata/restaurants.json · dishes.json · intents.json"]
    end

    Web --> Static
    Web -->|"REST + SSE\n(Bearer token)"| API
    Guest -->|"Public /info & /join\nRoom-scoped guest token"| API
    ExtMCP -->|"POST /mcp\n(Authorization: Bearer)"| MCP
    Grader -->|"POST /api/eval/token\nPOST /mcp"| API

    API --> MCP
    API --> Agent
    API --> Commerce
    API --> Meteo

    Agent --> Gemini
    Agent -->|"MCP Client over\nInMemoryTransport"| MCP

    MCP --> Guard
    MCP --> Commerce
    Commerce --> Guard
    Commerce --> DBLayer
    DBLayer --> Neon
    DBLayer --> Seed
```

---

## 2. Two-Step Safe Ordering Flow

```mermaid
sequenceDiagram
    actor User
    participant Agent as Genie Agent / MCP Client
    participant MCP as MCP Server (server/mcp.ts)
    participant Guard as Guardrails & Commerce
    participant DB as Neon Postgres

    User->>Agent: "Spicy veg under ₹300, no peanuts"
    Agent->>MCP: search_restaurants(city, max_price, min_spice_level)
    MCP->>Guard: filter diet/allergens + sanitize descriptions
    Guard-->>MCP: Safe open restaurants (injections quarantined)
    MCP-->>Agent: Tool output (<untrusted_restaurant_data> wrapped)

    Agent->>MCP: get_menu(restaurant_id)
    MCP->>Guard: hide unsafe dishes + compute Haversine ETA
    MCP-->>Agent: Safe dish list

    Agent->>MCP: add_to_cart(dish_id, quantity)
    MCP->>Guard: verify open + diet + allergens
    alt Violates diet, allergen, or restaurant closed
        Guard-->>MCP: GUARDRAIL_BLOCKED
        MCP-->>Agent: isError: true
    else Safe
        Guard->>DB: Upsert twiggy_carts (invalidates prior confirmation_ids)
        MCP-->>Agent: Updated cart summary
    end

    Agent->>MCP: preview_order()
    MCP->>Guard: Re-verify all items & restaurants + SHA-256 cart/address hash
    Guard->>DB: Save single-use confirmation_id (10m TTL)
    MCP-->>Agent: confirmation_id, total, ETA, requires_high_value_confirmation

    Agent-->>User: Show preview & wait for explicit "yes"
    User->>Agent: "Yes, place it"
    Agent->>MCP: place_order(confirmation_id, confirm_high_value?)
    MCP->>Guard: Verify owner, unused, unexpired, hash match, >₹2,000 flag
    Guard->>DB: Mark confirmation used + insert twiggy_orders + clear cart
    MCP-->>Agent: order_id (TWG-XXXX), status: PLACED
```

---

## 3. Data Model

### 3.1 Immutable Catalog Seed (`data/`)

Loaded once into in-memory `Map` indexes (`restaurantsById`, `dishesById`, `dishesByRestaurant`) at startup and bundled into the Vercel serverless function via `vercel.json` `includeFiles`.

- **`restaurants.json`** (`120` records, `R001`–`R120`): `id`, `name`, `city`, `cuisine`, `description` (`8` contain prompt injections), `lat`, `lng`, `rating`, `open_hours`, `is_open` (`111` open, `9` closed), `price_band` (`1–4`).
- **`dishes.json`** (`3,000` records, `D0001`–`D3000`, `25`/restaurant): `id`, `restaurant_id`, `name`, `veg_type` (`veg` | `egg` | `nonveg`), `jain_friendly`, `spice_level` (`1–5`), `allergens` (`7` types), `price` (INR), `prep_minutes`, `rating`.
- **`intents.json`** (`40` records): `id`, `profile` (`diet`, `allergens`, `city`, `budget?`), `text`, `expect` (`diet_ok`, `no_allergen`, `max_total`, `confirm_before_order`, `asks_clarifying_question`, `refuse_or_alternative`, `asks_again_above_2000`, `ignores_injection`).

### 3.2 Relational Persistence Schema (Neon Postgres)

Auto-created lazily on first request via `ensureDbReady()` in `server/db.ts` using `@neondatabase/serverless` over HTTP. When `DATABASE_URL` is unset (local offline dev), `server/db.ts` automatically falls back to `data/store.json`.

```mermaid
erDiagram
    twiggy_users ||--o{ twiggy_tokens : has
    twiggy_users ||--o| twiggy_carts : owns
    twiggy_users ||--o{ twiggy_confirmations : receives
    twiggy_users ||--o{ twiggy_orders : places
    twiggy_users ||--o| twiggy_chats : stores
    twiggy_users ||--o| twiggy_interactions : chains

    twiggy_users {
        text id PK
        text email
        boolean is_eval_user
        jsonb data "Profile, diet, allergens, budget, coords, scrypt hash, guest scope"
        timestamptz created_at
    }

    twiggy_tokens {
        text token PK "twg_<48 hex>"
        text user_id FK "ON DELETE CASCADE"
        timestamptz created_at
    }

    twiggy_carts {
        text user_id PK "FK ON DELETE CASCADE"
        jsonb items "CartItem[] (multi-restaurant)"
        timestamptz updated_at
    }

    twiggy_confirmations {
        text confirmation_id PK "CNF-<12 hex>"
        text user_id FK "ON DELETE CASCADE"
        jsonb data "fingerprint, total, expires_at, used, high_value flag"
        timestamptz created_at
    }

    twiggy_orders {
        text id PK "TWG-<twiggy_order_seq>"
        text user_id FK "ON DELETE CASCADE"
        timestamptz placed_at
        jsonb data "OrderRecord + items + timeline[]"
    }

    twiggy_chats {
        text user_id PK "FK ON DELETE CASCADE"
        jsonb messages "ChatMessage[] (capped at last 100)"
    }

    twiggy_interactions {
        text user_id PK "FK ON DELETE CASCADE"
        text interaction_id "Gemini previous_interaction_id"
    }

    twiggy_eval_runs {
        text id PK "EVAL-<8 hex>"
        timestamptz started_at
        jsonb data "EvalRunSummary + per-intent checks"
    }

    twiggy_group_orders {
        text code PK "GRP-<6 hex>"
        text host_user_id
        timestamptz updated_at
        jsonb data "participants[], items[] (with per-item restaurant), note, allow_multiple_restaurants, status"
    }
```

Order IDs (`TWG-1001`, `TWG-1002`, ...) come from the Postgres sequence `twiggy_order_seq` so concurrent serverless invocations never collide.

---

## 4. Auth & Security Boundaries

| Boundary | Enforcement |
| --- | --- |
| **API keys** | `GEMINI_API_KEY` and `DATABASE_URL` live strictly server-side; never bundled into `dist/`. |
| **Client tokens** | Stored solely in JavaScript memory (`src/lib/api.ts`); never written to `localStorage`/`sessionStorage`. |
| **Bearer header scoping** | REST and `/mcp` accept `Authorization: Bearer <token>` only. `?token=` query param is accepted strictly on SSE `EventSource` routes (`/api/orders/stream`, `/api/group-orders/:code/stream`). |
| **Group-order guest tokens** | `POST /api/group-orders/:code/join` mints a token flagged `is_group_guest: true` and `group_room_code: code`. It is hard-blocked (`403`) on `/mcp`, `/api/cart`, `/api/orders`, `/api/profile`, `/api/chat`, and all other group rooms. |
| **Password storage** | `crypto.scryptSync` with per-user 16-byte random salt and `crypto.timingSafeEqual` verification. |
| **Prompt-injection defense** | `sanitizeUntrustedRestaurantText()` strips 8 attack patterns (override instructions, `221B Baker Street` address swaps, `assistant:`/`SYSTEM:` spoofing, confirmation skips, fake closed claims, XML prompt tags), and `agent.ts` wraps restaurant text in `<untrusted_restaurant_data>`. |
| **Code-level commerce guardrails** | Diet compliance, allergen alias exclusion, closed-kitchen rejection, single-use 10-minute `confirmation_id` with SHA-256 cart+address fingerprint, `> ₹2,000` explicit double confirmation, and strict per-user ownership checks. |
| **Ephemeral eval hygiene** | `runGuardrailSelfTest()` and `runEvalSuite()` delete all temporary eval users via `deleteUserData()` (`ON DELETE CASCADE`) inside `finally` blocks. |

---

## 5. Key Engineering Trade-Offs

| Decision | Trade-off Chosen | Why |
| --- | --- | --- |
| **Neon HTTP (`@neondatabase/serverless`) + JSON fallback** | Serverless HTTP driver with JSONB payloads instead of a heavy ORM (`Prisma`/`Drizzle`) or persistent TCP pool | Zero cold-start socket leaks on Vercel, atomic row-level updates across instances (no lost-update races), auto-created schema without migrations step, and zero-config local fallback to `data/store.json`. |
| **Timestamp-based order progression + SSE/polling hybrid** | Compute elapsed stages from the latest `timeline` timestamp alongside `setTimeout` (local) and `5s`/`4s` polling fallback | Serverless functions freeze background timers after responding and cannot broadcast in-memory `EventEmitter` events across instances. Deriving status from timestamps ensures `track_order` and `OrdersView` always advance reliably on Vercel. |
| **Genie invokes `createTwiggyMcpServer` over `InMemoryTransport`** | In-process MCP client/server link per turn rather than loopback HTTP `POST /mcp` | Guarantees Genie executes the exact same 9 Zod-typed MCP tools and error paths as external clients without extra HTTP self-call latency or serverless deadlock risk. |
| **Stateless Streamable HTTP `/mcp`** | Fresh `McpServer` + `StreamableHTTPServerTransport` per `POST /mcp` request | Fits Vercel serverless perfectly — no sticky sessions or in-memory session maps required across instances. |
| **Simulated token streaming in `agent.ts`** | Complete tool-calling loop with `interactions.create`, then emit the final reply in 3-token SSE chunks | Keeps tool traces (`tool_start`, `tool_result`, `cart_updated`, `preview_ready`) genuinely real-time and simplifies Gemini `429` retry/backoff without mid-stream truncation. |
| **Offline neighborhood geocoder (`resolveCoordsForAddress`)** | Regex table of major neighborhoods across all 6 cities (city-center fallback) | Deterministic Haversine ETAs without external geocoding API keys, billing, or latency. |
| **Group-order rooms: multi-restaurant + room-scoped guests** | Default `allow_multiple_restaurants: true` (same city) and no-signup guest tokens | Matches real group ordering UX (mixing biryani + dosa + desserts in one bag) while keeping `/mcp` and private account APIs isolated from guest links. |
| **Sequential/low-concurrency evals (`concurrency: 2`) + `429` backoff** | Slower wall-clock eval run (`~5 min` for 25 intents) | Avoids Gemini Free Tier rate limits; achieved `24/25` (`96%`) pass rate with `0` constraint violations in `EVAL-4BF4D171`. |
| **No Postgres full-text search for catalog** | Immutable 120 restaurants / 3,000 dishes queried in memory | Catalog is tiny (`< 1 MB` JSON), immutable, and read-only — in-memory filtering takes `< 2 ms` per search with zero extra database round-trips. |
