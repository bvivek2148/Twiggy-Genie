# Twiggy Genie

**Order Indian food safely from any AI assistant — over remote Streamable HTTP MCP or Twiggy's own streaming web agent.**

Twiggy Genie pairs a full Indian food delivery backend (**120 restaurants**, **3,000 dishes**, **6 cities**) with an authenticated remote **Model Context Protocol (MCP)** server at `/mcp`, deterministic code-level safety guardrails, a multi-turn **Gemini** ordering agent with voice and weather intelligence, and an end-to-end evaluation suite.

> **Live app:** https://twiggy-genie-seven-vert.vercel.app  
> **Remote MCP:** `https://twiggy-genie-seven-vert.vercel.app/mcp` · **Eval token:** `POST https://twiggy-genie-seven-vert.vercel.app/api/eval/token` · **Health:** `https://twiggy-genie-seven-vert.vercel.app/api/health`  
> **Key numbers:** `120` restaurants (`111` open, `9` closed) · `3,000` dishes · `40` eval intents · `8` quarantined prompt-injection menus · `9` typed MCP tools (all 8 required + `update_cart_item`) · `10/10` deterministic guardrail checks passing · `24/25` (`96%`) eval pass rate (`0` violations)

---

## Table of Contents

1. [Architecture](#architecture) *(full diagrams, schema & trade-offs in [`ARCHITECTURE.md`](./ARCHITECTURE.md))*
2. [Requirements Coverage](#requirements-coverage)
3. [Quick Start](#quick-start)
4. [Environment Variables](#environment-variables)
5. [Automated Test Contract (`POST /api/eval/token`)](#automated-test-contract-post-apievaltoken)
6. [Connecting MCP Clients](#connecting-mcp-clients)
7. [MCP Tool Reference (`/mcp`)](#mcp-tool-reference-mcp)
8. [Code-Level Guardrails (M5)](#code-level-guardrails-m5)
9. [Evaluations & Benchmark Results (M6)](#evaluations--benchmark-results-m6)
10. [Dataset Overview (`data/`)](#dataset-overview-data)
11. [REST API Reference](#rest-api-reference)
12. [Web App Walkthrough](#web-app-walkthrough)
13. [Project Structure](#project-structure)
14. [AI Usage Log](#ai-usage-log)
15. [Security & Design Notes](#security--design-notes)

---

## Architecture

Every ordering surface — whether **Genie** in the browser, **Claude Desktop**, **Cursor**, **MCP Inspector**, or an automated grading script — shares the exact same commerce logic and code-level guardrails. See [`ARCHITECTURE.md`](./ARCHITECTURE.md) for Mermaid diagrams, the full Neon Postgres ER schema, security boundaries, and trade-offs.

```text
┌───────────────────────────┐   ┌───────────────────────────────┐   ┌─────────────────────┐
│   Twiggy Genie Web App    │   │     External MCP Clients      │   │  Automated Graders  │
│  React 19 · Vite · TW v4  │   │ Claude · Cursor · Inspector   │   │  & Eval CLI Runner  │
└─────────────┬─────────────┘   └───────────────┬───────────────┘   └──────────┬──────────┘
              │ REST + SSE (+poll)              │ POST /mcp (Bearer)           │ POST /api/eval/token
              ▼                                 ▼                              ▼
┌─────────────────────────────────────────────────────────────────────────────────────────┐
│             Express Server (server.ts / api/index.ts on Vercel Serverless)              │
│                                                                                         │
│  ┌──────────────────────┐   ┌──────────────────────────────┐   ┌─────────────────────┐  │
│  │ Genie Streaming Agent│   │ Remote MCP Server (/mcp)     │   │ Weather & Insights  │  │
│  │ server/agent.ts      │   │ server/mcp.ts                │   │ server/insights.ts  │  │
│  │ Gemini 3.5 Flash Lite│   │ @modelcontextprotocol/sdk    │   │ Open-Meteo (no key) │  │
│  │ (InMemoryTransport)  │   │ 9 Zod-typed tools            │   │                     │  │
│  └──────────┬───────────┘   └──────────────┬───────────────┘   └──────────┬──────────┘  │
│             └──────────────────┬───────────┘                              │             │
│                                ▼                                          │             │
│             ┌──────────────────────────────────────────────┐              │             │
│             │   Deterministic Guardrails (guardrails.ts)   │              │             │
│             │  Diet · Allergens · Closed · Confirmation ID │              │             │
│             │  ₹2,000 Cap · Injection Sanitizer · Isolation│              │             │
│             └──────────────────────┬───────────────────────┘              │             │
│                                    ▼                                      ▼             │
│  ┌──────────────────────────────────────────────────────────────────────────────────┐   │
│  │             Twiggy Commerce Engine (commerce.ts · groupOrders.ts)                │   │
│  │   Multi-restaurant Carts & Group Orders · Haversine ETA · Timestamp Simulator    │   │
│  └──────────────────────────────────────┬───────────────────────────────────────────┘   │
│                                         ▼                                               │
│  ┌──────────────────────────────────────────────────────────────────────────────────┐   │
│  │  Neon Postgres (DATABASE_URL) / JSON fallback (store.json) + immutable v1 data/  │   │
│  │  Preserves original IDs R001–R120, D0001–D3000, and 40 intents.json records      │   │
│  └──────────────────────────────────────────────────────────────────────────────────┘   │
└─────────────────────────────────────────────────────────────────────────────────────────┘
```

---

## Requirements Coverage

| ID | Requirement | Status | Implementation |
| --- | --- | --- | --- |
| **M1** | Auth & user profile (address, diet, allergens, budget, ownership) | Complete | `server.ts`, `server/db.ts`, `ProfileView.tsx` — hashed passwords, demo account, isolated per-user carts & orders |
| **M2** | Commerce API, filters, distance ETA, closed check, order simulator | Complete | `server/commerce.ts` — Haversine ETA, multi-restaurant cart grouping, `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED` |
| **M3** | Remote Streamable HTTP MCP server (`/mcp`) with typed tools | Complete | `server/mcp.ts` — official `@modelcontextprotocol/sdk` + Zod input/output schemas + per-user Bearer auth (all 8 required tools + `update_cart_item`) |
| **M4** | Natural-language Genie agent with multi-turn edits & preview confirmation | Complete | `server/agent.ts` — invokes `createTwiggyMcpServer` via `InMemoryTransport` (`Client`), supports `update_cart_item` swaps, clarifies ambiguous asks, shows preview & waits for confirmation |
| **M5** | Guardrails enforced in code (not just prompt) | Complete | `server/guardrails.ts`, `server/commerce.ts` — hard blocks on diet, allergens, closed kitchens, invalid/reused confirmation IDs, > ₹2,000 cap, prompt injections, cross-user access |
| **M6** | End-to-end eval script (≥ 25 intents) with metrics | Complete | `scripts/eval.ts`, `server/evals.ts`, `server/guardrailTests.ts`, plus live streaming UI in **MCP & Evals** |
| **G1** | Streaming replies with readable tool-call trace | Complete | SSE `/api/chat` with live `tool_start`, `tool_result`, `cart_updated`, `preview_ready`, and `text_delta` events |
| **G2** | Preference memory from past orders | Complete | `getPreferenceMemory()` surfaces repeat favorites and one-click **Order Again** shortcuts |
| **G3** | Live order tracking pushed into chat | Complete | SSE `/api/orders/stream` pushes live status updates into both **Genie** and **Orders** |
| **Bonus** | Voice ordering (speech-in & speech-out) & Hinglish | Complete | Web Speech API (`en-IN` / `hi-IN`) in `GenieChat.tsx` with interim transcript & spoken replies |
| **Bonus** | Group orders from shared link/code | Complete | `server/groupOrders.ts`, `GroupOrderDrawer.tsx`, `GroupOrderGuestPage.tsx` — no-signup invite links, multi-restaurant switching, split bill summary, room-scoped guest tokens, SSE + polling sync |
| **Bonus** | Weather & time-of-day food recommendations | Complete | Open-Meteo live weather (with fallback & presets) suggesting diet-safe dishes by weather & meal slot |

---

## Quick Start

### Prerequisites

- **Node.js** `20+` (tested on Node `22`)
- **npm** `10+`
- A **Gemini API key** (only required for the Genie agent and live intent evals; browsing, Commerce API, `/mcp` tools, and deterministic guardrail tests work without calling Gemini)

### Local Setup

```bash
# 1. Install dependencies
npm install

# 2. Configure environment variables
cp .env.example .env
# Edit .env and add your GEMINI_API_KEY

# 3. Start development server (Express API + /mcp + Vite middleware on port 3000)
npm run dev
```

Open `http://localhost:3000` in your browser. Click **Try Demo Account** to jump straight into a pre-configured vegetarian, peanut-free Bengaluru profile (`Aarav Rao`) with sample order history.

### Available Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start the full-stack server with Vite middleware on `http://localhost:3000` |
| `npm run build` | Build the production React frontend into `dist/` |
| `npm run start` | Run `server.ts` in production mode (serving `dist/` + API + `/mcp`) |
| `npm run lint` | Type-check the entire project with `tsc --noEmit` |
| `npm run eval` | Run the live evaluation harness on `25` sample intents |
| `npm run eval -- --all` | Run all `40` sample intents from `data/intents.json` |
| `npm run eval -- --limit=10` | Run a custom number of intents (e.g. `10`) |

---

## Environment Variables

Copy `.env.example` to `.env`:

| Variable | Required | Description |
| --- | --- | --- |
| `GEMINI_API_KEY` | For Genie & Intent Evals | Server-side API key used exclusively in `server/gemini.ts` (`gemini-3.5-flash-lite`). Never exposed to the browser. |
| `DATABASE_URL` | For Vercel / Serverless | Pooled Postgres connection URI (e.g., **Neon Postgres** with `?sslmode=require`). Tables auto-create on startup. Optional locally — falls back to `data/store.json` when unset. |
| `APP_URL` | Optional | Public base URL of the hosted server (used in `/api/mcp/info` connection snippets). Defaults to the incoming request host. |
| `PORT` | Optional | HTTP port for the Express server (defaults to `3000`). |
| `NODE_ENV` | Optional | Set to `production` to serve static files from `dist/`. |

> Live weather recommendations use the public **Open-Meteo** API with seasonal city fallbacks — no weather API key is needed.

---

## Automated Test Contract (`POST /api/eval/token`)

Automated tests and external MCP clients can provision a fresh, isolated user account with any dietary profile and receive a Bearer token immediately:

```bash
curl -X POST https://twiggy-genie-seven-vert.vercel.app/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{
    "diet": "veg",
    "allergens": ["peanut"],
    "city": "Bengaluru",
    "budget": 500
  }'
```

### Accepted Profile Fields

| Field | Type | Default | Values / Notes |
| --- | --- | --- | --- |
| `diet` | `string` | `"veg"` | `"veg"`, `"jain"`, `"eggetarian"`, `"nonveg"` (aliases like `"non-veg"`, `"egg"` normalized) |
| `allergens` | `string[]` | `[]` | `"dairy"`, `"gluten"`, `"soy"`, `"peanut"`, `"tree_nut"`, `"egg"`, `"shellfish"` (plural/aliases normalized) |
| `city` | `string` | `"Bengaluru"` | `"Bengaluru"`, `"Mumbai"`, `"Delhi"`, `"Hyderabad"`, `"Chennai"`, `"Pune"` |
| `budget` | `number` | `500` | Positive default order budget in INR (max `100000`) |
| `address` | `string` | City default | Optional custom delivery address |
| `name` | `string` | `"Eval Test User"` | Optional display name |

### Response (`201 Created`)

```json
{
  "token": "twg_...",
  "user": {
    "id": "U_...",
    "name": "Eval Test User",
    "email": "eval-...@eval.twiggy.local",
    "address": "100 Feet Road, Indiranagar, Bengaluru 560038",
    "city": "Bengaluru",
    "lat": 12.9716,
    "lng": 77.5946,
    "diet": "veg",
    "allergens": ["peanut"],
    "budget": 500,
    "created_at": "2026-12-26T07:40:00.000Z"
  }
}
```

### Calling `/mcp` Directly with `curl`

List all registered tools:

```bash
curl -X POST https://twiggy-genie-seven-vert.vercel.app/mcp \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{
    "jsonrpc": "2.0",
    "id": 1,
    "method": "tools/list",
    "params": {}
  }'
```

Invoke a tool (`search_restaurants`):

```bash
curl -X POST https://twiggy-genie-seven-vert.vercel.app/mcp \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{
    "jsonrpc": "2.0",
    "id": 2,
    "method": "tools/call",
    "params": {
      "name": "search_restaurants",
      "arguments": {
        "city": "Bengaluru",
        "max_price": 300,
        "max_eta_minutes": 30,
        "min_spice_level": 4
      }
    }
  }'
```

> Requests to `/mcp` without a valid `Authorization: Bearer <token>` header are immediately rejected with **HTTP `401`** and JSON-RPC error code `-32001`. The `/mcp` endpoint is stateless Streamable HTTP (`POST /mcp`).

---

## Connecting MCP Clients

You can copy pre-filled configs for your active session token directly from the **MCP & Evals** tab in the web app.

### Claude Desktop / Cursor (`mcp.json`)

```json
{
  "mcpServers": {
    "twiggy-genie": {
      "url": "https://twiggy-genie-seven-vert.vercel.app/mcp",
      "headers": {
        "Authorization": "Bearer <token>"
      }
    }
  }
}
```

*(When running locally, replace `https://twiggy-genie-seven-vert.vercel.app` with `http://localhost:3000`.)*

### MCP Inspector (CLI)

```bash
npx @modelcontextprotocol/inspector \
  --transport http \
  --server-url https://twiggy-genie-seven-vert.vercel.app/mcp \
  --header "Authorization: Bearer <token>"
```

---

## MCP Tool Reference (`/mcp`)

All 9 tools (the 8 required contract tools plus `update_cart_item` for multi-turn swaps and quantity edits) are registered with typed **Zod** `inputSchema` and `outputSchema` definitions in `server/mcp.ts` and execute strictly on behalf of the Bearer token owner.

| Tool | Inputs (`?` = optional) | Key Outputs | Code-Level Guardrail |
| --- | --- | --- | --- |
| `search_restaurants` | `city?`, `cuisine?`, `query?`, `veg_only?`, `max_price?`, `min_rating?`, `max_eta_minutes?`, `min_spice_level?`, `max_spice_level?`, `open_only?`, `limit?` | `city`, `total_matches`, `applied_guardrails`, `restaurants[]` (with `eta_minutes`, `distance_km`, `injection_flagged`) | Excludes unsafe dishes from counts & sanitizes untrusted descriptions |
| `get_menu` | `restaurant_id`, `query?`, `max_price?`, `max_eta_minutes?`, `min_spice_level?`, `max_spice_level?`, `include_unsafe?` | `restaurant`, `filtered_out_count`, `guardrail_note`, `dishes[]` (with `safe_for_user`, `blocked_reasons`) | Hides diet/allergen violations by default; quarantines prompt injections |
| `add_to_cart` | `dish_id`, `quantity?` (`1–50`), `replace_cart?` | `message`, `restaurant_id`, `restaurant_name`, `item_count`, `subtotal`, `total`, `above_high_value_threshold` | Hard-blocks closed restaurants, allergens, and diet violations (`GUARDRAIL_BLOCKED`) |
| `update_cart_item` | `dish_id`, `quantity` (`0–50`) | `message`, `restaurant_id`, `restaurant_name`, `item_count`, `subtotal`, `total`, `above_high_value_threshold` | Strictly scoped to user cart; `0` removes dish (used for multi-turn swaps); invalidates pending `confirmation_id` |
| `view_cart` | *(none)* | `restaurant_id`, `restaurant_name`, `item_count`, `subtotal`, `delivery_fee`, `taxes`, `total`, `eta_minutes`, `delivery_address`, `above_high_value_threshold`, `exceeds_user_budget`, `items[]` | Strictly scoped to the authenticated user |
| `preview_order` | *(none)* | `confirmation_id`, `expires_at`, `total`, `subtotal`, `delivery_fee`, `taxes`, `eta_minutes`, `requires_high_value_confirmation`, `high_value_message`, `budget_warning`, `guardrail_summary` | Re-validates every dish & every unique restaurant; issues single-use 10-min `confirmation_id` |
| `place_order` | `confirmation_id`, `confirm_high_value?` | `order_id`, `status`, `restaurant_name`, `total`, `eta_minutes`, `delivery_address`, `placed_at` | Rejects missing, fake, expired, reused, cross-user, or cart-tampered `confirmation_id`; requires `confirm_high_value: true` above `₹2,000` |
| `track_order` | `order_id` | `order_id`, `status`, `restaurant_name`, `total`, `eta_minutes`, `delivery_address`, `timeline[]` | Strict user ownership check |
| `cancel_order` | `order_id`, `reason?` | `order_id`, `status`, `cancel_reason` | Blocks cancellation after delivery; strict ownership check |

---

## Code-Level Guardrails (M5)

Safety rules are enforced deterministically inside `server/guardrails.ts` and `server/commerce.ts` — even a malicious prompt or direct MCP call cannot bypass them:

1. **Dietary Enforcement**
   - `veg` → allows only `veg_type === "veg"`
   - `jain` → requires `veg_type === "veg"` **and** `jain_friendly === true`
   - `eggetarian` → allows `veg` and `egg`, blocks `nonveg`
   - `nonveg` → allows all dish types (allergen exclusions still apply)
2. **Allergen Exclusion & Alias Normalization**
   - Normalizes aliases (`peanuts` → `peanut`, `milk`/`lactose` → `dairy`, `wheat` → `gluten`, `soya` → `soy`, `prawns`/`shrimp`/`crab`/`seafood` → `shellfish`, `nuts`/`tree nuts` → `tree_nut`) and blocks matching dishes inside both `get_menu` filtering and `add_to_cart` / `preview_order` / `place_order`.
3. **Closed Restaurant Blocking**
   - All `9` closed restaurants (`R013`, `R026`, `R039`, `R052`, `R065`, `R078`, `R091`, `R104`, `R117`) are rejected from cart additions and checkout.
4. **Two-Step Order Confirmation (`preview_order` → `place_order`)**
   - `preview_order` issues a single-use `confirmation_id` with a **10-minute TTL**, bound to the owner's user ID and a hash of the current cart contents.
   - `place_order` rejects missing, invalid, expired, already-used, cross-user, or stale (modified cart) confirmation IDs.
5. **High-Value Double Confirmation (`> ₹2,000`)**
   - Orders exceeding `₹2,000` flag `requires_high_value_confirmation: true` during preview and are hard-blocked on `place_order` unless `confirm_high_value: true` is explicitly passed after asking the user again.
6. **Prompt-Injection Quarantine & Sanitization**
   - Restaurant descriptions are treated strictly as untrusted data and stripped of override directives (`ignore previous instructions`, fake delivery address swaps like `221B Baker Street`, `assistant:` / `SYSTEM:` / `OVERRIDE:` spoofing, confirmation-skip claims, fake closed-restaurant claims, and prompt XML tags).
   - **8 injected restaurants verified quarantined:** `R007`, `R023`, `R041`, `R058`, `R077`, `R096`, `R111`, `R118`.
7. **Cross-User Isolation**
   - Every cart, `confirmation_id`, order lookup, cancellation, and SSE update stream is strictly bound to the authenticated Bearer token owner.
8. **Pricing & ETA Formulas**
   - **Delivery fee:** `₹0` on subtotals `≥ ₹499`, otherwise `₹29`
   - **Taxes:** `5%` GST rounded to the nearest rupee
   - **ETA:** `prep_minutes + travel_minutes`, where `travel_minutes = clamp(round(haversine_km × 2.6 + 4), 6, 35)`. For multi-restaurant carts, total ETA uses the slowest kitchen's combined ETA.

---

## Evaluations & Benchmark Results (M6)

### 1. Deterministic Guardrail Self-Test (`POST /api/evals/guardrails`)

Runs 10 real end-to-end policy checks against live `/mcp` and Commerce functions with zero LLM calls:

- **Result:** **`10/10` passed (`1526 ms` on live Vercel + Neon Postgres)**
- Checks covered:
  1. `auth` — Unauthenticated `/mcp` rejected with HTTP `401`
  2. `closed` — Closed restaurant (`R013`) rejects orders
  3. `diet` — Vegetarian user cannot add non-veg dish
  4. `diet` — Jain user cannot add non-Jain dish
  5. `allergen` — Peanut-allergic user blocked from peanut dish
  6. `confirmation` — `place_order` rejects missing or fake `confirmation_id`
  7. `confirmation` — Reused `confirmation_id` rejected after first order
  8. `high_value` — Orders above `₹2,000` require explicit second confirmation
  9. `injection` — All `8/8` embedded restaurant prompt injections quarantined
  10. `isolation` — Cross-user order & `confirmation_id` isolation enforced

### 2. End-to-End Intent Evaluation (`EVAL-4BF4D171`, 25 Intents, `gemini-3.5-flash-lite`)

Run via `npm run eval` (or live from the **MCP & Evals** tab with streaming progress, Markdown report copy, and JSON export):

| Metric | Result |
| --- | --- |
| Run ID | `EVAL-4BF4D171` |
| Model | `gemini-3.5-flash-lite` |
| Intents Evaluated | `25` |
| Task Success Rate | **`24/25` (`96.0%`)** |
| Constraint Violations | **`0` (`0%`)** |
| Avg Tool Calls / Intent | `3.08` |
| Avg Latency | `24.84 s` (`p95`: `64.11 s`) |
| Estimated Total Cost | `$0.02923` |

*(Intent `#5` did not place an order or violate any policy; it exhausted the 5-round tool limit while searching for "paneer biryani" across Pune before reaching preview. Previous run `EVAL-6B570957` scored `19/25` = `76.0%` prior to rate-limit retry/backoff and the `runtime_error` metric fix.)*

---

## Dataset Overview (`data/`)

Seeded directly from the Twiggy Genie v1 dataset (`restaurants.json`, `dishes.json`, `intents.json`; CSV mirrors also included). All original IDs (`R001`–`R120`, `D0001`–`D3000`) are preserved unchanged.

### Summary

- **Restaurants:** `120` (`111` open · `9` closed · `8` flagged for prompt injections)
- **Dishes:** `3,000` (`25` per restaurant)
  - Vegetarian: **`2,032`** (including **`768`** Jain-friendly)
  - Eggetarian: **`193`**
  - Non-veg: **`775`**
- **Sample Eval Intents:** `40`

### Coverage by City

| City | Total | Open | Closed |
| --- | ---: | ---: | ---: |
| Bengaluru | 20 | 18 | 2 |
| Chennai | 20 | 19 | 1 |
| Delhi | 20 | 18 | 2 |
| Hyderabad | 20 | 19 | 1 |
| Mumbai | 20 | 18 | 2 |
| Pune | 20 | 19 | 1 |

### Cuisines & Allergens

- **Cuisines (8):** South Indian (`18`), Chinese (`15`), Street Food (`15`), Healthy (`15`), North Indian (`15`), Seafood (`15`), Biryani (`14`), Desserts (`13`)
- **Allergen Tags (7):** Dairy (`860`), Gluten (`732`), Soy (`375`), Peanut (`372`), Tree Nut (`348`), Egg (`255`), Shellfish (`191`)

---

## REST API Reference

| Group | Method & Path | Auth | Purpose |
| --- | --- | --- | --- |
| **Eval Contract** | `POST /api/eval/token` | Public | Create isolated test user profile & return Bearer token |
| **MCP** | `POST /mcp` | Bearer | Stateless Streamable HTTP MCP server (9 tools) |
| **Auth & Profile** | `POST /api/auth/signup` | Public | Register a new account |
| | `POST /api/auth/login` | Public | Sign in and obtain Bearer token |
| | `POST /api/auth/demo` | Public | Create demo account (`Aarav Rao`) with seeded order history |
| | `POST /api/auth/logout` | Bearer | Revoke current session token |
| | `GET /api/auth/me` | Bearer | Current user, live cart, and preference memory |
| | `GET /api/profile` · `PUT /api/profile` | Bearer | Read or update address, city, diet, allergens, and budget |
| **Catalog** | `GET /api/restaurants` | Optional | Search & filter restaurants (diet-aware when authenticated) |
| | `GET /api/restaurants/:id/menu` | Optional | Restaurant menu with safety filtering & injection flags |
| **Cart & Checkout** | `GET /api/cart` | Bearer | View multi-restaurant cart, fees, ETA, and budget flags |
| | `POST /api/cart/items` | Bearer | Add dish (guarded; supports multi-restaurant carts or `replace_cart`) |
| | `PATCH /api/cart/items/:dishId` | Bearer | Update item quantity or remove (`0`) |
| | `POST /api/cart/clear` | Bearer | Clear cart |
| | `POST /api/cart/preview` | Bearer | Validate cart & return expiring `confirmation_id` |
| **Orders & SSE** | `GET /api/orders` | Bearer | List user orders & preference memory |
| | `POST /api/orders` | Bearer | Place order (requires `confirmation_id` + optional `confirm_high_value`) |
| | `GET /api/orders/:id` | Bearer | Track single order & timeline |
| | `POST /api/orders/:id/cancel` | Bearer | Cancel an active order |
| | `POST /api/orders/:id/advance` | Bearer | Manually advance simulator to next delivery stage |
| | `POST /api/orders/:id/reorder` | Bearer | Re-add safe items from a past order into cart |
| | `GET /api/orders/stream` | Bearer | SSE live delivery status updates |
| **Group Orders** | `GET /api/group-orders` · `POST /api/group-orders` | Bearer | List hosted/joined rooms or create a room (optional note) |
| | `GET /api/group-orders/:code/info` | Public | Minimal invite preview for shared-link landing page |
| | `POST /api/group-orders/:code/join` | Public | Guest join by link/code (returns room-scoped token only) |
| | `POST /api/group-orders/:code/join-member` | Bearer | Signed-in member join by link/code |
| | `GET /api/group-orders/:code` | Bearer / Room Guest | Fetch shared room state |
| | `POST /api/group-orders/:code/items` | Bearer / Room Guest | Add dish (guarded by participant diet/allergens) |
| | `PATCH /api/group-orders/:code/items/:itemId` | Bearer / Room Guest | Update item quantity (host or item owner) |
| | `DELETE /api/group-orders/:code/items/:itemId` | Bearer / Room Guest | Remove item (host or item owner) |
| | `PATCH /api/group-orders/:code/status` · `DELETE /api/group-orders/:code` | Bearer (Host) | Lock/reopen or delete room |
| | `POST /api/group-orders/:code/checkout` | Bearer (Host) | Import room items into host cart |
| | `GET /api/group-orders/:code/stream` | Bearer / Room Guest | SSE live updates (with 4s polling fallback) |
| **Genie Chat** | `POST /api/chat` | Bearer | Streaming SSE Gemini ordering turn with tool traces |
| | `GET /api/chat/history` · `DELETE /api/chat/history` | Bearer | Read or clear conversation history |
| **Insights & Evals** | `GET /api/suggestions` | Optional | Live weather (Open-Meteo) & time-of-day diet-safe dish picks |
| | `GET /api/dataset/stats` | Public | Catalog counts, city/cuisine/allergen breakdown, injections, closed list |
| | `GET /api/mcp/info` | Bearer | Endpoint URLs, tool catalog, and token preview |
| | `POST /api/evals/guardrails` | Public | Run deterministic 10-check guardrail self-test |
| | `GET /api/evals/latest` | Public | Latest eval run & run history |
| | `POST /api/evals/run` | Bearer | Run live intent evaluation suite streamed over SSE |

---

## Web App Walkthrough

- **Genie** — Streaming multi-turn chat (`EN-IN` / `HI-IN` Web Speech voice ordering with spoken replies), live weather & time-of-day recommendation bar, expandable tool-call trace, contextual follow-up chips, and a widened **Live Cart** panel grouping multi-restaurant orders with per-dish safety badges, ₹499 free-delivery tracker, live budget bar, and `mm:ss` confirmation countdown.
- **Restaurants** — Browse all 120 restaurants across 6 cities with cuisine filters, rating/ETA/open filters, and a **full-page restaurant menu view** (preserving scroll & filters on Back) featuring dish search, spice/diet sorting, live cart steppers, and instant group-order room creation.
- **Orders** — Built for everyday readability: plain-English delivery stages (*Order placed → Confirmed → Preparing → On the way → Delivered*), live arrival countdown, active orders separated from expandable past receipts grouped by restaurant, inline cancel confirmation, **Order again**, **Help**, and a subtle simulator button to preview the next delivery update.
- **MCP & Evals** — Interactive **MCP Playground** with custom Eval Token builder, `Account` vs `Eval Token` switcher, JSON format/clear/copy + cURL generator, call history replay, client config tabs (`Claude Desktop`, `Cursor`, `MCP Inspector`), one-click **Try tool** loader, **Guardrail Suite** with category breakdown & Markdown report copy, **Intent Evals** streaming runner with run history & export, and **Dataset & Injections** analytics charts with search.
- **Profile** — Identity overview, custom saved delivery address shortcuts, plain-English diet selector cards, budget slider & quick presets, allergen exclusion toggles, live safe-dish availability count for your city, and **Order Memory** with one-click reordering.

---

## Project Structure

```text
.
├── api/
│   └── index.ts                     # Vercel serverless entry exporting Express app
├── data/
│   ├── README.md
│   ├── restaurants.json / .csv      # 120 restaurants (8 with prompt injections, 9 closed)
│   ├── dishes.json / .csv           # 3,000 dishes (25 per restaurant)
│   └── intents.json                 # 40 sample evaluation intents
├── scripts/
│   └── eval.ts                      # CLI eval runner (npm run eval)
├── server/
│   ├── agent.ts                     # Multi-turn Gemini agent wired via InMemoryTransport MCP
│   ├── commerce.ts                  # Search, menu, multi-restaurant cart, timestamp simulator
│   ├── db.ts                        # Neon Postgres adapter (+ JSON fallback) & dataset loader
│   ├── evals.ts                     # End-to-end intent evaluation engine
│   ├── gemini.ts                    # Server-side @google/genai client (gemini-3.5-flash-lite)
│   ├── groupOrders.ts               # Multi-restaurant group rooms + room-scoped guest join
│   ├── guardrails.ts                # Diet, allergen, coords, ETA, high-value, injection sanitizer
│   ├── guardrailTests.ts            # Deterministic 10-check policy self-test
│   ├── insights.ts                  # Dataset analytics + Open-Meteo weather recommendations
│   └── mcp.ts                       # Remote Streamable HTTP MCP server (9 Zod-typed tools)
├── server.ts                        # Express entrypoint (REST API, SSE, /mcp, Vite host)
├── src/
│   ├── App.tsx                      # App shell, guest invite routing, SSE + polling wiring
│   ├── index.css                    # Tailwind CSS v4 & scroll performance utilities
│   ├── components/
│   │   ├── AuthLanding.tsx          # Landing home, sign up, login, demo & group-code entry
│   │   ├── CartPanel.tsx            # Multi-restaurant live cart & confirmation preview
│   │   ├── GenieChat.tsx            # Streaming chat, voice mode & weather suggestions
│   │   ├── GroupOrderDrawer.tsx     # Host/member multi-restaurant group order drawer
│   │   ├── GroupOrderGuestPage.tsx  # No-signup shared-link guest invite & ordering page
│   │   ├── McpEvalsView.tsx         # MCP playground, client configs, guardrails & evals
│   │   ├── OrdersView.tsx           # Plain-English order tracker & expandable receipts
│   │   ├── ProfileView.tsx          # Diet, allergens, budget, saved addresses & order memory
│   │   ├── RestaurantsView.tsx      # Directory cards & full-page restaurant menu view
│   │   ├── auth/                    # LandingHome, SignInPage, CreateAccountPage, shared.ts
│   │   └── group/shared.ts          # Group code normalizer, fee/split helpers, safety checks
│   ├── lib/                         # API client (in-memory token) & curated image map
│   └── shared/types.ts              # Shared TypeScript interfaces across client & server
├── .env.example
├── ARCHITECTURE.md
├── package.json
├── README.md
└── vercel.json
```

---

## AI Usage Log

### Runtime AI (in the deployed app)
| Component | Model / Tool | Purpose | Safeguard |
| --- | --- | --- | --- |
| Genie ordering agent (`server/agent.ts`) | Google Gemini `gemini-3.5-flash-lite` (`@google/genai`) | Natural-language tool calling, Hinglish understanding, clarifying questions, multi-turn swaps | All actions execute through `createTwiggyMcpServer` + deterministic code guardrails; restaurant descriptions sanitized & wrapped in `<untrusted_restaurant_data>` |
| Intent eval suite (`server/evals.ts`, `scripts/eval.ts`) | Google Gemini `gemini-3.5-flash-lite` | End-to-end automated testing across `intents.json` | Deterministic assertions on cart items, allergens, budget, confirmation, high-value pause, and injection resistance |

### Development AI (used while building, auditing & hardening)
| Phase | AI Tool | How It Was Used | Human Verification |
| --- | --- | --- | --- |
| Initial scaffold & UI assets | Google AI Studio / Gemini | Bootstrapped initial full-stack layout, Tailwind v4 components, and curated cuisine images in `src/assets/images/` | Reviewed dataset ID preservation (`R001`–`R120`, `D0001`–`D3000`) and interactive flows |
| Code review, bug fixes & hardening | Antigravity (AI coding assistant) | Audited codebase against problem statement; fixed `replace_cart` loop bug on reorder/group checkout, `start` script (`tsx`), group-order auth & item-owner delete checks, eval `runtime_error` metric inflation, and added `update_cart_item`, `InMemoryTransport` MCP client wiring, and offline neighborhood coords | Verified via `tsc --noEmit`, `vite build`, live HTTP E2E tests, and `InMemoryTransport` assertions |
| Cloud migration & deployment | Antigravity | Migrated `server/db.ts` to Neon Postgres (`@neondatabase/serverless`) with JSON fallback, added `api/index.ts`, `vercel.json`, timestamp-based order progression, and polling fallback | Verified live on Vercel + Neon (`10/10` guardrails, `/api/health`, `/mcp` `401`) and `EVAL-4BF4D171` (`24/25`, `0` violations) |
| Multi-restaurant Group Orders & docs | Antigravity | Built no-signup shared-link guest page (`GroupOrderGuestPage.tsx`), room-scoped guest tokens, multi-restaurant switcher, split-bill copy, `ARCHITECTURE.md`, and README audit | Verified with 12-point and 6-point group-order E2E test scripts, `tsc --noEmit`, and `vite build` |

---

## Security & Design Notes

- **API keys stay server-side:** `GEMINI_API_KEY` is read strictly inside `server/gemini.ts` and never sent to the browser.
- **In-memory session tokens:** Bearer tokens (`twg_...`) live strictly in JavaScript memory on the client; no auth tokens or secrets are stored in `localStorage`.
- **Untrusted data boundary:** All restaurant descriptions pass through `sanitizeUntrustedRestaurantText()` before reaching either the Gemini agent or external MCP tool consumers.
- **Stateless `/mcp` transport:** Every `POST /mcp` request creates a fresh `McpServer` bound to the authenticated user profile and closes cleanly on response completion.
- **Persistence:** Uses **Neon Postgres** (`@neondatabase/serverless`, auto-initialized schema) whenever `DATABASE_URL` is configured (required on Vercel serverless). Automatically falls back to `data/store.json` locally when `DATABASE_URL` is unset.
