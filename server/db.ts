import { neon } from '@neondatabase/serverless';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  CartItem,
  ChatMessage,
  DishRecord,
  EvalRunSummary,
  GroupOrderRoom,
  OrderRecord,
  RestaurantRecord,
  UserProfile,
} from '../src/shared/types.js';
import {
  CITY_COORDS,
  normalizeAllergens,
  normalizeCity,
  normalizeDiet,
  resolveCoordsForAddress,
} from './guardrails.js';

export interface StoredUser extends UserProfile {
  password_hash?: string; // scrypt salt:hash for local accounts
}

export interface StoredConfirmation {
  confirmation_id: string;
  user_id: string;
  cart_fingerprint: string;
  total: number;
  requires_high_value_confirmation: boolean;
  created_at: string;
  expires_at: string;
  used: boolean;
}

export interface StoredIntent {
  id: number;
  profile: {
    diet: string;
    allergens: string[];
    city: string;
    budget?: number;
  };
  text: string;
  expect: Record<string, unknown>;
}

interface PersistedState {
  users: Record<string, StoredUser>;
  tokens: Record<string, { user_id: string; created_at: string }>;
  carts: Record<string, CartItem[]>;
  confirmations: Record<string, StoredConfirmation>;
  orders: Record<string, OrderRecord>;
  chats: Record<string, ChatMessage[]>;
  lastInteractionIds: Record<string, string>;
  evalRuns: EvalRunSummary[];
  groupOrders: Record<string, GroupOrderRoom>;
  orderSeq: number;
}

function resolveDataDir(): string {
  const candidates = [
    path.resolve(process.cwd(), 'data'),
    path.resolve(import.meta.dirname ?? process.cwd(), '..', 'data'),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'restaurants.json'))) {
      return dir;
    }
  }
  return candidates[0];
}

const DATA_DIR = resolveDataDir();
const STORE_PATH = path.resolve(DATA_DIR, 'store.json');

export const restaurants: RestaurantRecord[] = JSON.parse(
  fs.readFileSync(path.join(DATA_DIR, 'restaurants.json'), 'utf8')
);
export const dishes: DishRecord[] = JSON.parse(
  fs.readFileSync(path.join(DATA_DIR, 'dishes.json'), 'utf8')
);
export const sampleIntents: StoredIntent[] = JSON.parse(
  fs.readFileSync(path.join(DATA_DIR, 'intents.json'), 'utf8')
);

export const restaurantsById = new Map<string, RestaurantRecord>(restaurants.map((r) => [r.id, r]));
export const dishesById = new Map<string, DishRecord>(dishes.map((d) => [d.id, d]));
export const dishesByRestaurant = new Map<string, DishRecord[]>();
for (const dish of dishes) {
  const arr = dishesByRestaurant.get(dish.restaurant_id) ?? [];
  arr.push(dish);
  dishesByRestaurant.set(dish.restaurant_id, arr);
}

// =========================================================================
// Backend Selection: Neon Postgres (when DATABASE_URL is set) or local JSON
// =========================================================================
type NeonSql = ReturnType<typeof neon>;
let cachedSql: NeonSql | null = null;
let cachedDbUrl: string | undefined;
let schemaReadyPromise: Promise<void> | null = null;

function getSql(): NeonSql | null {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) return null;
  if (cachedSql && cachedDbUrl === url) return cachedSql;
  cachedSql = neon(url);
  cachedDbUrl = url;
  schemaReadyPromise = null;
  return cachedSql;
}

export function isUsingPostgres(): boolean {
  return Boolean(process.env.DATABASE_URL?.trim());
}

export async function ensureDbReady(): Promise<void> {
  const sql = getSql();
  if (!sql) return;
  if (!schemaReadyPromise) {
    schemaReadyPromise = (async () => {
      await sql.query(`CREATE SEQUENCE IF NOT EXISTS twiggy_order_seq START 1001`);
      await sql.query(`
        CREATE TABLE IF NOT EXISTS twiggy_users (
          id TEXT PRIMARY KEY,
          email TEXT NOT NULL,
          is_eval_user BOOLEAN NOT NULL DEFAULT FALSE,
          data JSONB NOT NULL,
          created_at TIMESTAMPTZ NOT NULL
        )
      `);
      await sql.query(`CREATE INDEX IF NOT EXISTS idx_twiggy_users_email ON twiggy_users (email)`);
      await sql.query(`
        CREATE TABLE IF NOT EXISTS twiggy_tokens (
          token TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES twiggy_users(id) ON DELETE CASCADE,
          created_at TIMESTAMPTZ NOT NULL
        )
      `);
      await sql.query(`
        CREATE TABLE IF NOT EXISTS twiggy_carts (
          user_id TEXT PRIMARY KEY REFERENCES twiggy_users(id) ON DELETE CASCADE,
          items JSONB NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL
        )
      `);
      await sql.query(`
        CREATE TABLE IF NOT EXISTS twiggy_confirmations (
          confirmation_id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES twiggy_users(id) ON DELETE CASCADE,
          data JSONB NOT NULL,
          created_at TIMESTAMPTZ NOT NULL
        )
      `);
      await sql.query(`CREATE INDEX IF NOT EXISTS idx_twiggy_conf_user ON twiggy_confirmations (user_id)`);
      await sql.query(`
        CREATE TABLE IF NOT EXISTS twiggy_orders (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES twiggy_users(id) ON DELETE CASCADE,
          placed_at TIMESTAMPTZ NOT NULL,
          data JSONB NOT NULL
        )
      `);
      await sql.query(`CREATE INDEX IF NOT EXISTS idx_twiggy_orders_user_placed ON twiggy_orders (user_id, placed_at DESC)`);
      await sql.query(`
        CREATE TABLE IF NOT EXISTS twiggy_chats (
          user_id TEXT PRIMARY KEY REFERENCES twiggy_users(id) ON DELETE CASCADE,
          messages JSONB NOT NULL
        )
      `);
      await sql.query(`
        CREATE TABLE IF NOT EXISTS twiggy_interactions (
          user_id TEXT PRIMARY KEY REFERENCES twiggy_users(id) ON DELETE CASCADE,
          interaction_id TEXT NOT NULL
        )
      `);
      await sql.query(`
        CREATE TABLE IF NOT EXISTS twiggy_eval_runs (
          id TEXT PRIMARY KEY,
          started_at TIMESTAMPTZ NOT NULL,
          data JSONB NOT NULL
        )
      `);
      await sql.query(`
        CREATE TABLE IF NOT EXISTS twiggy_group_orders (
          code TEXT PRIMARY KEY,
          host_user_id TEXT NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL,
          data JSONB NOT NULL
        )
      `);
      await sql.query(`CREATE INDEX IF NOT EXISTS idx_twiggy_group_host ON twiggy_group_orders (host_user_id, updated_at DESC)`);
    })().catch((err) => {
      schemaReadyPromise = null;
      throw err;
    });
  }
  await schemaReadyPromise;
}

// =========================================================================
// Local JSON fallback (used only when DATABASE_URL is not configured)
// =========================================================================
function emptyState(): PersistedState {
  return {
    users: {},
    tokens: {},
    carts: {},
    confirmations: {},
    orders: {},
    chats: {},
    lastInteractionIds: {},
    evalRuns: [],
    groupOrders: {},
    orderSeq: 1001,
  };
}

let jsonState: PersistedState | null = null;
let persistTimer: NodeJS.Timeout | null = null;

function getJsonState(): PersistedState {
  if (jsonState) return jsonState;
  try {
    if (fs.existsSync(STORE_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(STORE_PATH, 'utf8')) as Partial<PersistedState>;
      jsonState = { ...emptyState(), ...parsed };
      return jsonState;
    }
  } catch (err) {
    console.error('[db] Could not read store.json, starting fresh:', err);
  }
  jsonState = emptyState();
  return jsonState;
}

export function persistState(immediate = false): void {
  if (getSql()) return;
  const state = getJsonState();
  const writeNow = () => {
    const tmp = `${STORE_PATH}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8');
    fs.renameSync(tmp, STORE_PATH);
  };
  if (immediate) {
    if (persistTimer) {
      clearTimeout(persistTimer);
      persistTimer = null;
    }
    writeNow();
    return;
  }
  if (!persistTimer) {
    persistTimer = setTimeout(() => {
      persistTimer = null;
      try {
        writeNow();
      } catch (err) {
        console.error('[db] Failed to persist store.json:', err);
      }
    }, 120);
  }
}

function asRowArray(result: unknown): Array<Record<string, unknown>> {
  return Array.isArray(result) ? (result as Array<Record<string, unknown>>) : [];
}

// =========================================================================
// Password & User Serialization Helpers
// =========================================================================
export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash?: string): boolean {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, keyHex] = storedHash.split(':');
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

export function toPublicUser(user: StoredUser): UserProfile {
  const { password_hash: _pw, ...pub } = user;
  return pub;
}

// =========================================================================
// Users & Auth Tokens
// =========================================================================
export async function createUser(input: {
  name: string;
  email: string;
  password?: string;
  city?: string;
  address?: string;
  diet?: string;
  allergens?: string[];
  budget?: number;
  is_eval_user?: boolean;
  is_demo?: boolean;
  is_group_guest?: boolean;
  group_room_code?: string;
}): Promise<StoredUser> {
  const city = normalizeCity(input.city);
  const address = input.address?.trim() || CITY_COORDS[city].defaultAddress;
  const coords = resolveCoordsForAddress(city, address);
  const id = `U_${crypto.randomBytes(6).toString('hex')}`;
  const createdAt = new Date().toISOString();
  const user: StoredUser = {
    id,
    name: input.name.trim() || 'Twiggy Guest',
    email: input.email.toLowerCase().trim(),
    address,
    city,
    lat: coords.lat,
    lng: coords.lng,
    diet: normalizeDiet(input.diet),
    allergens: normalizeAllergens(input.allergens),
    budget:
      typeof input.budget === 'number' && Number.isFinite(input.budget) && input.budget > 0
        ? Math.round(input.budget)
        : 500,
    created_at: createdAt,
    is_eval_user: input.is_eval_user,
    is_demo: input.is_demo,
    is_group_guest: input.is_group_guest,
    group_room_code: input.group_room_code,
    ...(input.password ? { password_hash: hashPassword(input.password) } : {}),
  };

  const sql = getSql();
  if (sql) {
    await ensureDbReady();
    await sql.query(
      `INSERT INTO twiggy_users (id, email, is_eval_user, data, created_at) VALUES ($1, $2, $3, $4::jsonb, $5::timestamptz)`,
      [id, user.email, Boolean(user.is_eval_user), JSON.stringify(user), createdAt]
    );
    await sql.query(
      `INSERT INTO twiggy_carts (user_id, items, updated_at) VALUES ($1, '[]'::jsonb, $2::timestamptz) ON CONFLICT (user_id) DO NOTHING`,
      [id, createdAt]
    );
    await sql.query(
      `INSERT INTO twiggy_chats (user_id, messages) VALUES ($1, '[]'::jsonb) ON CONFLICT (user_id) DO NOTHING`,
      [id]
    );
    return user;
  }

  const state = getJsonState();
  state.users[id] = user;
  state.carts[id] = [];
  state.chats[id] = [];
  persistState(true);
  return user;
}

export async function findUserByEmail(email: string): Promise<StoredUser | null> {
  const norm = email.toLowerCase().trim();
  const sql = getSql();
  if (sql) {
    await ensureDbReady();
    const rows = asRowArray(
      await sql.query(
        `SELECT data FROM twiggy_users WHERE email = $1 AND is_eval_user = FALSE LIMIT 1`,
        [norm]
      )
    );
    return (rows[0]?.data as StoredUser | undefined) ?? null;
  }

  for (const user of Object.values(getJsonState().users)) {
    if (user.email === norm && !user.is_eval_user) return user;
  }
  return null;
}

export async function findUserById(userId: string): Promise<StoredUser | null> {
  const sql = getSql();
  if (sql) {
    await ensureDbReady();
    const rows = asRowArray(await sql.query(`SELECT data FROM twiggy_users WHERE id = $1`, [userId]));
    return (rows[0]?.data as StoredUser | undefined) ?? null;
  }
  return getJsonState().users[userId] ?? null;
}

export async function issueToken(userId: string): Promise<string> {
  const token = `twg_${crypto.randomBytes(24).toString('hex')}`;
  const createdAt = new Date().toISOString();
  const sql = getSql();
  if (sql) {
    await ensureDbReady();
    await sql.query(
      `INSERT INTO twiggy_tokens (token, user_id, created_at) VALUES ($1, $2, $3::timestamptz)`,
      [token, userId, createdAt]
    );
    return token;
  }

  const state = getJsonState();
  state.tokens[token] = { user_id: userId, created_at: createdAt };
  persistState(true);
  return token;
}

export async function revokeToken(token: string): Promise<void> {
  const sql = getSql();
  if (sql) {
    await ensureDbReady();
    await sql.query(`DELETE FROM twiggy_tokens WHERE token = $1`, [token]);
    return;
  }

  const state = getJsonState();
  if (state.tokens[token]) {
    delete state.tokens[token];
    persistState();
  }
}

export async function resolveUserByToken(token?: string | null): Promise<StoredUser | null> {
  if (!token) return null;
  const sql = getSql();
  if (sql) {
    await ensureDbReady();
    const rows = asRowArray(
      await sql.query(
        `SELECT u.data FROM twiggy_tokens t JOIN twiggy_users u ON u.id = t.user_id WHERE t.token = $1 LIMIT 1`,
        [token]
      )
    );
    return (rows[0]?.data as StoredUser | undefined) ?? null;
  }

  const state = getJsonState();
  const entry = state.tokens[token];
  if (!entry) return null;
  return state.users[entry.user_id] ?? null;
}

export async function deleteUserData(userId: string, persist = true): Promise<void> {
  const sql = getSql();
  if (sql) {
    await ensureDbReady();
    // ON DELETE CASCADE clears tokens, carts, confirmations, orders, chats, and interactions.
    await sql.query(`DELETE FROM twiggy_group_orders WHERE host_user_id = $1`, [userId]);
    await sql.query(`DELETE FROM twiggy_users WHERE id = $1`, [userId]);
    return;
  }

  const state = getJsonState();
  delete state.users[userId];
  delete state.carts[userId];
  delete state.chats[userId];
  delete state.lastInteractionIds[userId];
  for (const [token, entry] of Object.entries(state.tokens)) {
    if (entry.user_id === userId) delete state.tokens[token];
  }
  for (const [confId, conf] of Object.entries(state.confirmations)) {
    if (conf.user_id === userId) delete state.confirmations[confId];
  }
  for (const [orderId, order] of Object.entries(state.orders)) {
    if (order.user_id === userId) delete state.orders[orderId];
  }
  if (state.groupOrders) {
    for (const [code, room] of Object.entries(state.groupOrders)) {
      if (room.host_user_id === userId) delete state.groupOrders[code];
    }
  }
  if (persist) persistState(true);
}

export async function updateUserProfile(
  userId: string,
  updates: Partial<Pick<UserProfile, 'name' | 'address' | 'city' | 'diet' | 'allergens' | 'budget'>>
): Promise<StoredUser | null> {
  const user = await findUserById(userId);
  if (!user) return null;

  const next: StoredUser = { ...user };
  if (typeof updates.name === 'string' && updates.name.trim()) {
    next.name = updates.name.trim().slice(0, 80);
  }
  if (updates.city !== undefined) {
    const city = normalizeCity(updates.city);
    next.city = city;
    if (!updates.address) {
      next.address = CITY_COORDS[city].defaultAddress;
    }
  }
  if (typeof updates.address === 'string' && updates.address.trim()) {
    next.address = updates.address.trim().slice(0, 220);
  }
  if (updates.city !== undefined || updates.address !== undefined) {
    const coords = resolveCoordsForAddress(next.city, next.address);
    next.lat = coords.lat;
    next.lng = coords.lng;
  }
  if (updates.diet !== undefined) {
    next.diet = normalizeDiet(updates.diet);
  }
  if (updates.allergens !== undefined) {
    next.allergens = normalizeAllergens(updates.allergens);
  }
  if (typeof updates.budget === 'number' && Number.isFinite(updates.budget) && updates.budget >= 50) {
    next.budget = Math.min(50000, Math.round(updates.budget));
  }

  const sql = getSql();
  if (sql) {
    await ensureDbReady();
    await sql.query(`UPDATE twiggy_users SET data = $2::jsonb WHERE id = $1`, [
      userId,
      JSON.stringify(next),
    ]);
    await invalidateUserConfirmations(userId);
    return next;
  }

  getJsonState().users[userId] = next;
  await invalidateUserConfirmations(userId);
  persistState(true);
  return next;
}

// =========================================================================
// Carts
// =========================================================================
export async function getUserCart(userId: string): Promise<CartItem[]> {
  const sql = getSql();
  if (sql) {
    await ensureDbReady();
    const rows = asRowArray(
      await sql.query(`SELECT items FROM twiggy_carts WHERE user_id = $1`, [userId])
    );
    const items = rows[0]?.items;
    return Array.isArray(items) ? (items as CartItem[]) : [];
  }

  const state = getJsonState();
  if (!state.carts[userId]) state.carts[userId] = [];
  return state.carts[userId];
}

export async function setUserCart(userId: string, items: CartItem[]): Promise<void> {
  const sql = getSql();
  if (sql) {
    await ensureDbReady();
    await sql.query(
      `INSERT INTO twiggy_carts (user_id, items, updated_at)
       VALUES ($1, $2::jsonb, NOW())
       ON CONFLICT (user_id) DO UPDATE SET items = EXCLUDED.items, updated_at = NOW()`,
      [userId, JSON.stringify(items)]
    );
    await invalidateUserConfirmations(userId);
    return;
  }

  getJsonState().carts[userId] = items;
  await invalidateUserConfirmations(userId);
  persistState(true);
}

// =========================================================================
// Single-Use Confirmation IDs
// =========================================================================
export async function saveConfirmation(conf: StoredConfirmation): Promise<void> {
  const sql = getSql();
  if (sql) {
    await ensureDbReady();
    await sql.query(
      `INSERT INTO twiggy_confirmations (confirmation_id, user_id, data, created_at)
       VALUES ($1, $2, $3::jsonb, $4::timestamptz)
       ON CONFLICT (confirmation_id) DO UPDATE SET data = EXCLUDED.data`,
      [conf.confirmation_id, conf.user_id, JSON.stringify(conf), conf.created_at]
    );
    return;
  }

  getJsonState().confirmations[conf.confirmation_id] = conf;
  persistState(true);
}

export async function getConfirmation(confirmationId: string): Promise<StoredConfirmation | null> {
  const sql = getSql();
  if (sql) {
    await ensureDbReady();
    const rows = asRowArray(
      await sql.query(`SELECT data FROM twiggy_confirmations WHERE confirmation_id = $1`, [
        confirmationId,
      ])
    );
    return (rows[0]?.data as StoredConfirmation | undefined) ?? null;
  }

  return getJsonState().confirmations[confirmationId] ?? null;
}

export async function markConfirmationUsed(confirmationId: string): Promise<void> {
  const sql = getSql();
  if (sql) {
    await ensureDbReady();
    await sql.query(
      `UPDATE twiggy_confirmations SET data = jsonb_set(data, '{used}', 'true'::jsonb) WHERE confirmation_id = $1`,
      [confirmationId]
    );
    return;
  }

  const conf = getJsonState().confirmations[confirmationId];
  if (conf) {
    conf.used = true;
    persistState(true);
  }
}

export async function invalidateUserConfirmations(userId: string): Promise<void> {
  const sql = getSql();
  if (sql) {
    await ensureDbReady();
    await sql.query(
      `UPDATE twiggy_confirmations
       SET data = jsonb_set(data, '{used}', 'true'::jsonb)
       WHERE user_id = $1 AND COALESCE((data->>'used')::boolean, false) = false`,
      [userId]
    );
    return;
  }

  for (const conf of Object.values(getJsonState().confirmations)) {
    if (conf.user_id === userId && !conf.used) {
      conf.used = true;
    }
  }
}

// =========================================================================
// Orders
// =========================================================================
export async function nextOrderId(): Promise<string> {
  const sql = getSql();
  if (sql) {
    await ensureDbReady();
    const rows = asRowArray(await sql.query(`SELECT nextval('twiggy_order_seq')::bigint AS seq`));
    return `TWG-${String(rows[0]?.seq ?? Date.now())}`;
  }

  const state = getJsonState();
  const id = `TWG-${state.orderSeq}`;
  state.orderSeq += 1;
  persistState();
  return id;
}

export async function saveOrder(order: OrderRecord): Promise<void> {
  const sql = getSql();
  if (sql) {
    await ensureDbReady();
    await sql.query(
      `INSERT INTO twiggy_orders (id, user_id, placed_at, data)
       VALUES ($1, $2, $3::timestamptz, $4::jsonb)
       ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data`,
      [order.id, order.user_id, order.placed_at, JSON.stringify(order)]
    );
    return;
  }

  getJsonState().orders[order.id] = order;
  persistState(true);
}

export async function getOrderById(orderId: string): Promise<OrderRecord | null> {
  const sql = getSql();
  if (sql) {
    await ensureDbReady();
    const rows = asRowArray(
      await sql.query(`SELECT data FROM twiggy_orders WHERE id = $1`, [orderId])
    );
    return (rows[0]?.data as OrderRecord | undefined) ?? null;
  }

  return getJsonState().orders[orderId] ?? null;
}

export async function getUserOrders(userId: string): Promise<OrderRecord[]> {
  const sql = getSql();
  if (sql) {
    await ensureDbReady();
    const rows = asRowArray(
      await sql.query(
        `SELECT data FROM twiggy_orders WHERE user_id = $1 ORDER BY placed_at DESC`,
        [userId]
      )
    );
    return rows.map((r) => r.data as OrderRecord);
  }

  return Object.values(getJsonState().orders)
    .filter((o) => o.user_id === userId)
    .sort((a, b) => new Date(b.placed_at).getTime() - new Date(a.placed_at).getTime());
}

// =========================================================================
// Chat History & Interaction Chaining
// =========================================================================
export async function getUserChat(userId: string): Promise<ChatMessage[]> {
  const sql = getSql();
  if (sql) {
    await ensureDbReady();
    const rows = asRowArray(
      await sql.query(`SELECT messages FROM twiggy_chats WHERE user_id = $1`, [userId])
    );
    const msgs = rows[0]?.messages;
    return Array.isArray(msgs) ? (msgs as ChatMessage[]) : [];
  }

  const state = getJsonState();
  if (!state.chats[userId]) state.chats[userId] = [];
  return state.chats[userId];
}

export async function appendChatMessage(userId: string, message: ChatMessage): Promise<void> {
  const sql = getSql();
  if (sql) {
    await ensureDbReady();
    const current = await getUserChat(userId);
    const next = [...current, message].slice(-100);
    await sql.query(
      `INSERT INTO twiggy_chats (user_id, messages)
       VALUES ($1, $2::jsonb)
       ON CONFLICT (user_id) DO UPDATE SET messages = EXCLUDED.messages`,
      [userId, JSON.stringify(next)]
    );
    return;
  }

  const state = getJsonState();
  const list = await getUserChat(userId);
  list.push(message);
  if (list.length > 100) {
    state.chats[userId] = list.slice(-100);
  }
  persistState();
}

export async function clearUserChat(userId: string): Promise<void> {
  const sql = getSql();
  if (sql) {
    await ensureDbReady();
    await sql.query(
      `INSERT INTO twiggy_chats (user_id, messages)
       VALUES ($1, '[]'::jsonb)
       ON CONFLICT (user_id) DO UPDATE SET messages = '[]'::jsonb`,
      [userId]
    );
    await sql.query(`DELETE FROM twiggy_interactions WHERE user_id = $1`, [userId]);
    return;
  }

  const state = getJsonState();
  state.chats[userId] = [];
  delete state.lastInteractionIds[userId];
  persistState(true);
}

export async function getLastInteractionId(userId: string): Promise<string | undefined> {
  const sql = getSql();
  if (sql) {
    await ensureDbReady();
    const rows = asRowArray(
      await sql.query(`SELECT interaction_id FROM twiggy_interactions WHERE user_id = $1`, [userId])
    );
    const val = rows[0]?.interaction_id;
    return typeof val === 'string' && val ? val : undefined;
  }

  return getJsonState().lastInteractionIds[userId];
}

export async function setLastInteractionId(userId: string, id?: string): Promise<void> {
  const sql = getSql();
  if (sql) {
    await ensureDbReady();
    if (id) {
      await sql.query(
        `INSERT INTO twiggy_interactions (user_id, interaction_id)
         VALUES ($1, $2)
         ON CONFLICT (user_id) DO UPDATE SET interaction_id = EXCLUDED.interaction_id`,
        [userId, id]
      );
    } else {
      await sql.query(`DELETE FROM twiggy_interactions WHERE user_id = $1`, [userId]);
    }
    return;
  }

  const state = getJsonState();
  if (id) state.lastInteractionIds[userId] = id;
  else delete state.lastInteractionIds[userId];
  persistState();
}

// =========================================================================
// Eval Runs
// =========================================================================
export async function saveEvalRun(run: EvalRunSummary): Promise<void> {
  const sql = getSql();
  if (sql) {
    await ensureDbReady();
    await sql.query(
      `INSERT INTO twiggy_eval_runs (id, started_at, data)
       VALUES ($1, $2::timestamptz, $3::jsonb)
       ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data`,
      [run.id, run.started_at, JSON.stringify(run)]
    );
    await sql.query(
      `DELETE FROM twiggy_eval_runs
       WHERE id NOT IN (SELECT id FROM twiggy_eval_runs ORDER BY started_at DESC LIMIT 10)`
    );
    return;
  }

  const state = getJsonState();
  state.evalRuns.unshift(run);
  state.evalRuns = state.evalRuns.slice(0, 10);
  persistState(true);
}

export async function getLatestEvalRun(): Promise<EvalRunSummary | null> {
  const sql = getSql();
  if (sql) {
    await ensureDbReady();
    const rows = asRowArray(
      await sql.query(`SELECT data FROM twiggy_eval_runs ORDER BY started_at DESC LIMIT 1`)
    );
    return (rows[0]?.data as EvalRunSummary | undefined) ?? null;
  }

  return getJsonState().evalRuns[0] ?? null;
}

export async function getEvalRuns(): Promise<EvalRunSummary[]> {
  const sql = getSql();
  if (sql) {
    await ensureDbReady();
    const rows = asRowArray(
      await sql.query(`SELECT data FROM twiggy_eval_runs ORDER BY started_at DESC LIMIT 10`)
    );
    return rows.map((r) => r.data as EvalRunSummary);
  }

  return getJsonState().evalRuns;
}

// =========================================================================
// Group Orders
// =========================================================================
export async function saveGroupOrder(room: GroupOrderRoom): Promise<void> {
  const sql = getSql();
  if (sql) {
    await ensureDbReady();
    await sql.query(
      `INSERT INTO twiggy_group_orders (code, host_user_id, updated_at, data)
       VALUES ($1, $2, $3::timestamptz, $4::jsonb)
       ON CONFLICT (code) DO UPDATE SET updated_at = EXCLUDED.updated_at, data = EXCLUDED.data`,
      [room.code, room.host_user_id, room.updated_at, JSON.stringify(room)]
    );
    return;
  }

  const state = getJsonState();
  if (!state.groupOrders) state.groupOrders = {};
  state.groupOrders[room.code] = room;
  persistState(true);
}

export async function getGroupOrder(code: string): Promise<GroupOrderRoom | null> {
  const sql = getSql();
  if (sql) {
    await ensureDbReady();
    const rows = asRowArray(
      await sql.query(`SELECT data FROM twiggy_group_orders WHERE code = $1`, [code])
    );
    return (rows[0]?.data as GroupOrderRoom | undefined) ?? null;
  }

  return getJsonState().groupOrders?.[code] ?? null;
}

export async function deleteGroupOrder(code: string): Promise<void> {
  const sql = getSql();
  if (sql) {
    await ensureDbReady();
    await sql.query(`DELETE FROM twiggy_group_orders WHERE code = $1`, [code]);
    return;
  }

  const state = getJsonState();
  if (state.groupOrders?.[code]) {
    delete state.groupOrders[code];
    persistState(true);
  }
}

export async function getUserGroupOrders(userId: string): Promise<GroupOrderRoom[]> {
  const sql = getSql();
  if (sql) {
    await ensureDbReady();
    const rows = asRowArray(
      await sql.query(
        `SELECT data FROM twiggy_group_orders
         WHERE host_user_id = $1
            OR EXISTS (
              SELECT 1
              FROM jsonb_array_elements(COALESCE(data->'participants', '[]'::jsonb)) p
              WHERE p->>'user_id' = $1
            )
         ORDER BY updated_at DESC`,
        [userId]
      )
    );
    return rows.map((r) => r.data as GroupOrderRoom);
  }

  const state = getJsonState();
  if (!state.groupOrders) return [];
  return Object.values(state.groupOrders)
    .filter(
      (g) =>
        g.host_user_id === userId ||
        g.participants.some((p) => p.user_id === userId)
    )
    .sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime());
}

// =========================================================================
// Demo Order History Seeder
// =========================================================================
export async function seedDemoOrderHistory(userId: string): Promise<void> {
  const user = await findUserById(userId);
  if (!user) return;
  const existing = await getUserOrders(userId);
  if (existing.length > 0) return;
  const r001 = restaurantsById.get('R001');
  const d0001 = dishesById.get('D0001');
  if (!r001 || !d0001) return;

  const placedAt = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();
  const order: OrderRecord = {
    id: await nextOrderId(),
    user_id: userId,
    restaurant_id: r001.id,
    restaurant_name: r001.name,
    items: [
      {
        dish_id: d0001.id,
        dish_name: d0001.name,
        restaurant_id: r001.id,
        restaurant_name: r001.name,
        quantity: 1,
        unit_price: d0001.price,
        line_total: d0001.price,
        veg_type: d0001.veg_type,
        jain_friendly: d0001.jain_friendly,
        spice_level: d0001.spice_level,
        allergens: d0001.allergens,
        prep_minutes: d0001.prep_minutes,
      },
    ],
    subtotal: d0001.price,
    delivery_fee: 29,
    taxes: Math.round(d0001.price * 0.05),
    total: d0001.price + 29 + Math.round(d0001.price * 0.05),
    status: 'DELIVERED',
    delivery_address: user.address,
    eta_minutes: 24,
    placed_at: placedAt,
    updated_at: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000 + 24 * 60 * 1000).toISOString(),
    timeline: [
      { status: 'PLACED', at: placedAt, note: 'Order confirmed by user.' },
      { status: 'ACCEPTED', at: new Date(Date.parse(placedAt) + 2 * 60000).toISOString(), note: `${r001.name} accepted your order.` },
      { status: 'PREPARING', at: new Date(Date.parse(placedAt) + 5 * 60000).toISOString(), note: 'Kitchen started preparing your food.' },
      { status: 'OUT_FOR_DELIVERY', at: new Date(Date.parse(placedAt) + 15 * 60000).toISOString(), note: 'Delivery partner picked up your order.' },
      { status: 'DELIVERED', at: new Date(Date.parse(placedAt) + 24 * 60000).toISOString(), note: 'Delivered safely.' },
    ],
    confirmation_id: 'CONF-SEED-DEMO',
  };
  await saveOrder(order);
}
