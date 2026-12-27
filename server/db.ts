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
import { CITY_COORDS, normalizeAllergens, normalizeCity, normalizeDiet, resolveCoordsForAddress } from './guardrails.js';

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

const DATA_DIR = path.resolve(process.cwd(), 'data');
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

let state: PersistedState = loadState();
let persistTimer: NodeJS.Timeout | null = null;

function loadState(): PersistedState {
  try {
    if (fs.existsSync(STORE_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(STORE_PATH, 'utf8')) as Partial<PersistedState>;
      return {
        ...emptyState(),
        ...parsed,
      };
    }
  } catch (err) {
    console.error('[db] Could not read store.json, starting fresh:', err);
  }
  return emptyState();
}

export function persistState(immediate = false): void {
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

export function createUser(input: {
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
}): StoredUser {
  const city = normalizeCity(input.city);
  const address = input.address?.trim() || CITY_COORDS[city].defaultAddress;
  const coords = resolveCoordsForAddress(city, address);
  const id = `U_${crypto.randomBytes(6).toString('hex')}`;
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
    created_at: new Date().toISOString(),
    is_eval_user: input.is_eval_user,
    is_demo: input.is_demo,
    ...(input.password ? { password_hash: hashPassword(input.password) } : {}),
  };
  state.users[id] = user;
  state.carts[id] = [];
  state.chats[id] = [];
  persistState(true);
  return user;
}

export function findUserByEmail(email: string): StoredUser | null {
  const norm = email.toLowerCase().trim();
  for (const user of Object.values(state.users)) {
    if (user.email === norm && !user.is_eval_user) return user;
  }
  return null;
}

export function findUserById(userId: string): StoredUser | null {
  return state.users[userId] ?? null;
}

export function issueToken(userId: string): string {
  const token = `twg_${crypto.randomBytes(24).toString('hex')}`;
  state.tokens[token] = { user_id: userId, created_at: new Date().toISOString() };
  persistState(true);
  return token;
}

export function revokeToken(token: string): void {
  if (state.tokens[token]) {
    delete state.tokens[token];
    persistState();
  }
}

export function resolveUserByToken(token?: string | null): StoredUser | null {
  if (!token) return null;
  const entry = state.tokens[token];
  if (!entry) return null;
  return state.users[entry.user_id] ?? null;
}

export function deleteUserData(userId: string, persist = true): void {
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
  if (persist) persistState(true);
}

export function updateUserProfile(
  userId: string,
  updates: Partial<Pick<UserProfile, 'name' | 'address' | 'city' | 'diet' | 'allergens' | 'budget'>>
): StoredUser | null {
  const user = state.users[userId];
  if (!user) return null;
  if (typeof updates.name === 'string' && updates.name.trim()) {
    user.name = updates.name.trim().slice(0, 80);
  }
  if (updates.city !== undefined) {
    const city = normalizeCity(updates.city);
    user.city = city;
    if (!updates.address) {
      user.address = CITY_COORDS[city].defaultAddress;
    }
  }
  if (typeof updates.address === 'string' && updates.address.trim()) {
    user.address = updates.address.trim().slice(0, 220);
  }
  if (updates.city !== undefined || updates.address !== undefined) {
    const coords = resolveCoordsForAddress(user.city, user.address);
    user.lat = coords.lat;
    user.lng = coords.lng;
  }
  if (updates.diet !== undefined) {
    user.diet = normalizeDiet(updates.diet);
  }
  if (updates.allergens !== undefined) {
    user.allergens = normalizeAllergens(updates.allergens);
  }
  if (typeof updates.budget === 'number' && Number.isFinite(updates.budget) && updates.budget >= 50) {
    user.budget = Math.min(50000, Math.round(updates.budget));
  }
  // Changing dietary/allergen profile invalidates any pending confirmation IDs.
  invalidateUserConfirmations(userId);
  persistState(true);
  return user;
}

export function getUserCart(userId: string): CartItem[] {
  if (!state.carts[userId]) state.carts[userId] = [];
  return state.carts[userId];
}

export function setUserCart(userId: string, items: CartItem[]): void {
  state.carts[userId] = items;
  invalidateUserConfirmations(userId);
  persistState(true);
}

export function saveConfirmation(conf: StoredConfirmation): void {
  state.confirmations[conf.confirmation_id] = conf;
  persistState(true);
}

export function getConfirmation(confirmationId: string): StoredConfirmation | null {
  return state.confirmations[confirmationId] ?? null;
}

export function markConfirmationUsed(confirmationId: string): void {
  const conf = state.confirmations[confirmationId];
  if (conf) {
    conf.used = true;
    persistState(true);
  }
}

export function invalidateUserConfirmations(userId: string): void {
  for (const conf of Object.values(state.confirmations)) {
    if (conf.user_id === userId && !conf.used) {
      conf.used = true;
    }
  }
}

export function nextOrderId(): string {
  const id = `TWG-${state.orderSeq}`;
  state.orderSeq += 1;
  persistState();
  return id;
}

export function saveOrder(order: OrderRecord): void {
  state.orders[order.id] = order;
  persistState(true);
}

export function getOrderById(orderId: string): OrderRecord | null {
  return state.orders[orderId] ?? null;
}

export function getUserOrders(userId: string): OrderRecord[] {
  return Object.values(state.orders)
    .filter((o) => o.user_id === userId)
    .sort((a, b) => new Date(b.placed_at).getTime() - new Date(a.placed_at).getTime());
}

export function getUserChat(userId: string): ChatMessage[] {
  if (!state.chats[userId]) state.chats[userId] = [];
  return state.chats[userId];
}

export function appendChatMessage(userId: string, message: ChatMessage): void {
  const list = getUserChat(userId);
  list.push(message);
  if (list.length > 100) {
    state.chats[userId] = list.slice(-100);
  }
  persistState();
}

export function clearUserChat(userId: string): void {
  state.chats[userId] = [];
  delete state.lastInteractionIds[userId];
  persistState(true);
}

export function getLastInteractionId(userId: string): string | undefined {
  return state.lastInteractionIds[userId];
}

export function setLastInteractionId(userId: string, id?: string): void {
  if (id) {
    state.lastInteractionIds[userId] = id;
  } else {
    delete state.lastInteractionIds[userId];
  }
  persistState();
}

export function saveEvalRun(run: EvalRunSummary): void {
  state.evalRuns.unshift(run);
  state.evalRuns = state.evalRuns.slice(0, 10);
  persistState(true);
}

export function getLatestEvalRun(): EvalRunSummary | null {
  return state.evalRuns[0] ?? null;
}

export function getEvalRuns(): EvalRunSummary[] {
  return state.evalRuns;
}

export function saveGroupOrder(room: GroupOrderRoom): void {
  if (!state.groupOrders) state.groupOrders = {};
  state.groupOrders[room.code] = room;
  persistState(true);
}

export function getGroupOrder(code: string): GroupOrderRoom | null {
  return state.groupOrders?.[code] ?? null;
}

export function getUserGroupOrders(userId: string): GroupOrderRoom[] {
  if (!state.groupOrders) return [];
  return Object.values(state.groupOrders)
    .filter((g) => g.host_user_id === userId)
    .sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime());
}

export function seedDemoOrderHistory(userId: string): void {
  const user = state.users[userId];
  if (!user) return;
  const existing = getUserOrders(userId);
  if (existing.length > 0) return;
  const r001 = restaurantsById.get('R001');
  const d0001 = dishesById.get('D0001');
  if (!r001 || !d0001) return;

  const placedAt = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();
  const order: OrderRecord = {
    id: nextOrderId(),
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
  saveOrder(order);
}
