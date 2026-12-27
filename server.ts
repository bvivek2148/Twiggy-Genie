import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import { createServer as createViteServer } from 'vite';
import { z } from 'zod';
import { runGenieTurn } from './server/agent.js';
import {
  addToCart,
  advanceOrderStatus,
  buildCartSummary,
  cancelOrder,
  clearCart,
  getMenu,
  getPreferenceMemory,
  orderEvents,
  placeOrder,
  previewOrder,
  searchRestaurants,
  trackOrder,
  updateCartItemQuantity,
} from './server/commerce.js';
import {
  clearUserChat,
  createUser,
  dishesById,
  findUserByEmail,
  getEvalRuns,
  getGroupOrder,
  getLatestEvalRun,
  getUserChat,
  getUserOrders,
  issueToken,
  resolveUserByToken,
  restaurantsById,
  revokeToken,
  sampleIntents,
  seedDemoOrderHistory,
  toPublicUser,
  updateUserProfile,
  verifyPassword,
} from './server/db.js';
import { runEvalSuite } from './server/evals.js';
import {
  addItemToGroupOrder,
  createGroupOrderRoom,
  groupEvents,
  importGroupOrderToHostCart,
  listHostGroupOrders,
  removeItemFromGroupOrder,
} from './server/groupOrders.js';
import { runGuardrailSelfTest } from './server/guardrailTests.js';
import { CITY_COORDS, getDishSafetyReport, HIGH_VALUE_THRESHOLD_INR } from './server/guardrails.js';
import { buildDatasetStats, buildSmartSuggestions } from './server/insights.js';
import { handleMcpHttpRequest, MCP_TOOL_CATALOG } from './server/mcp.js';
import type { GroupOrderRoom, OrderRecord, UserProfile } from './src/shared/types.js';

interface AuthedRequest extends Request {
  user?: UserProfile;
  authToken?: string;
}

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

app.use(express.json({ limit: '2mb' }));

// Allow browser MCP clients (like MCP Inspector) on /mcp with Authorization header;
// avoid wildcard CORS on cookie/session endpoints.
app.use(
  '/mcp',
  cors({
    origin: true,
    methods: ['GET', 'POST', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Mcp-Session-Id', 'Accept'],
    exposedHeaders: ['Mcp-Session-Id'],
  })
);

function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (header?.startsWith('Bearer ')) return header.slice(7).trim();
  return null;
}

// Browser EventSource cannot set custom Authorization headers, so SSE endpoints
// also accept ?token= while regular REST and /mcp routes require the header only.
function extractStreamToken(req: Request): string | null {
  const headerToken = extractBearerToken(req);
  if (headerToken) return headerToken;
  const qToken = req.query.token;
  if (typeof qToken === 'string' && qToken.trim()) return qToken.trim();
  return null;
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  const stored = resolveUserByToken(token);
  if (!stored || !token) {
    res.status(401).json({ error: 'Authentication required. Please sign in or use a valid bearer token.' });
    return;
  }
  req.user = toPublicUser(stored);
  req.authToken = token;
  next();
}

function requireStreamAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const token = extractStreamToken(req);
  const stored = resolveUserByToken(token);
  if (!stored || !token) {
    res.status(401).json({ error: 'Authentication required. Please sign in or use a valid bearer token.' });
    return;
  }
  req.user = toPublicUser(stored);
  req.authToken = token;
  next();
}

function getRequestUserOrGuestFallback(req: AuthedRequest): UserProfile | null {
  const token = extractBearerToken(req);
  const stored = resolveUserByToken(token);
  return stored ? toPublicUser(stored) : null;
}

// =========================================================================
// REQUIRED CONTRACT: POST /api/eval/token
// =========================================================================
const evalTokenSchema = z.object({
  diet: z.string().optional().default('veg'),
  allergens: z.array(z.string()).optional().default([]),
  city: z.string().optional().default('Bengaluru'),
  budget: z.number().positive().max(100000).optional().default(500),
  address: z.string().optional(),
  name: z.string().optional(),
});

app.post('/api/eval/token', (req: Request, res: Response) => {
  const parsed = evalTokenSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid profile payload', details: parsed.error.flatten() });
    return;
  }
  const data = parsed.data;
  const user = createUser({
    name: data.name ?? 'Eval Test User',
    email: `eval-${crypto.randomBytes(6).toString('hex')}@eval.twiggy.local`,
    city: data.city,
    address: data.address,
    diet: data.diet,
    allergens: data.allergens,
    budget: data.budget,
    is_eval_user: true,
  });
  const token = issueToken(user.id);
  res.status(201).json({
    token,
    user: toPublicUser(user),
  });
});

// =========================================================================
// REQUIRED CONTRACT: Remote Streamable HTTP MCP endpoint at /mcp
// =========================================================================
app.all('/mcp', (req: Request, res: Response) => {
  handleMcpHttpRequest(req, res).catch((err) => {
    console.error('[mcp] Unhandled error:', err);
    if (!res.headersSent) res.status(500).json({ error: 'MCP server error' });
  });
});

// =========================================================================
// Auth & Profile (M1)
// =========================================================================
const signupSchema = z.object({
  name: z.string().min(1).max(80),
  email: z.string().email(),
  password: z.string().min(6).max(128),
  city: z.string().optional().default('Bengaluru'),
  address: z.string().optional(),
  diet: z.string().optional().default('veg'),
  allergens: z.array(z.string()).optional().default([]),
  budget: z.number().positive().max(50000).optional().default(500),
});

app.post('/api/auth/signup', (req: Request, res: Response) => {
  const parsed = signupSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please fill all fields (password min 6 characters).', details: parsed.error.flatten() });
    return;
  }
  if (findUserByEmail(parsed.data.email)) {
    res.status(409).json({ error: 'An account with this email already exists. Try signing in instead.' });
    return;
  }
  const user = createUser(parsed.data);
  const token = issueToken(user.id);
  res.status(201).json({ token, user: toPublicUser(user) });
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

app.post('/api/auth/login', (req: Request, res: Response) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Valid email and password are required.' });
    return;
  }
  const user = findUserByEmail(parsed.data.email);
  if (!user || !verifyPassword(parsed.data.password, user.password_hash)) {
    res.status(401).json({ error: 'Invalid email or password.' });
    return;
  }
  const token = issueToken(user.id);
  res.json({ token, user: toPublicUser(user) });
});

app.post('/api/auth/demo', (_req: Request, res: Response) => {
  const user = createUser({
    name: 'Aarav Rao',
    email: `demo-${crypto.randomBytes(4).toString('hex')}@guest.twiggy.local`,
    city: 'Bengaluru',
    address: '100 Feet Road, Indiranagar, Bengaluru 560038',
    diet: 'veg',
    allergens: ['peanut'],
    budget: 500,
    is_demo: true,
  });
  seedDemoOrderHistory(user.id);
  const token = issueToken(user.id);
  res.status(201).json({ token, user: toPublicUser(user) });
});

app.post('/api/auth/logout', requireAuth, (req: AuthedRequest, res: Response) => {
  if (req.authToken) revokeToken(req.authToken);
  res.json({ ok: true });
});

app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res: Response) => {
  const user = req.user!;
  res.json({
    user,
    cart: buildCartSummary(user),
    preferences: getPreferenceMemory(user),
  });
});

const profileUpdateSchema = z.object({
  name: z.string().min(1).max(80).optional(),
  city: z.string().optional(),
  address: z.string().min(3).max(220).optional(),
  diet: z.string().optional(),
  allergens: z.array(z.string()).optional(),
  budget: z.number().min(50).max(50000).optional(),
});

app.get('/api/profile', requireAuth, (req: AuthedRequest, res: Response) => {
  res.json({
    user: req.user!,
    cities: Object.keys(CITY_COORDS),
    preferences: getPreferenceMemory(req.user!),
  });
});

app.put('/api/profile', requireAuth, (req: AuthedRequest, res: Response) => {
  const parsed = profileUpdateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid profile update', details: parsed.error.flatten() });
    return;
  }
  const updated = updateUserProfile(req.user!.id, {
    ...parsed.data,
    diet: parsed.data.diet as UserProfile['diet'] | undefined,
  });
  if (!updated) {
    res.status(404).json({ error: 'User not found' });
    return;
  }
  const pub = toPublicUser(updated);
  res.json({ user: pub, cart: buildCartSummary(pub) });
});

// =========================================================================
// Restaurants & Menus (M2)
// =========================================================================
app.get('/api/restaurants', (req: AuthedRequest, res: Response) => {
  const activeUser: UserProfile = getRequestUserOrGuestFallback(req) ?? {
    id: 'GUEST',
    name: 'Guest',
    email: 'guest@twiggy.local',
    address: CITY_COORDS.Bengaluru.defaultAddress,
    city: 'Bengaluru',
    lat: CITY_COORDS.Bengaluru.lat,
    lng: CITY_COORDS.Bengaluru.lng,
    diet: 'nonveg',
    allergens: [],
    budget: 1000,
    created_at: new Date().toISOString(),
  };

  const results = searchRestaurants(activeUser, {
    city: typeof req.query.city === 'string' && req.query.city ? req.query.city : undefined,
    cuisine: typeof req.query.cuisine === 'string' && req.query.cuisine ? req.query.cuisine : undefined,
    query: typeof req.query.query === 'string' && req.query.query ? req.query.query : undefined,
    veg_only: req.query.veg_only === 'true',
    max_price: req.query.max_price ? Number(req.query.max_price) : undefined,
    min_rating: req.query.min_rating ? Number(req.query.min_rating) : undefined,
    max_eta_minutes: req.query.max_eta_minutes ? Number(req.query.max_eta_minutes) : undefined,
    min_spice_level: req.query.min_spice_level ? Number(req.query.min_spice_level) : undefined,
    include_closed: req.query.include_closed === 'true',
    limit: req.query.limit ? Number(req.query.limit) : 40,
  });
  res.json(results);
});

app.get('/api/restaurants/:id/menu', (req: AuthedRequest, res: Response) => {
  const activeUser: UserProfile = getRequestUserOrGuestFallback(req) ?? {
    id: 'GUEST',
    name: 'Guest',
    email: 'guest@twiggy.local',
    address: CITY_COORDS.Bengaluru.defaultAddress,
    city: 'Bengaluru',
    lat: CITY_COORDS.Bengaluru.lat,
    lng: CITY_COORDS.Bengaluru.lng,
    diet: 'nonveg',
    allergens: [],
    budget: 1000,
    created_at: new Date().toISOString(),
  };
  try {
    const data = getMenu(activeUser, {
      restaurant_id: String(req.params.id),
      include_unsafe: req.query.include_unsafe === 'true',
    });
    res.json(data);
  } catch (err) {
    res.status(404).json({ error: err instanceof Error ? err.message : 'Restaurant not found' });
  }
});

// =========================================================================
// Cart & Checkout (M2 + M5)
// =========================================================================
app.get('/api/cart', requireAuth, (req: AuthedRequest, res: Response) => {
  res.json(buildCartSummary(req.user!));
});

app.post('/api/cart/items', requireAuth, (req: AuthedRequest, res: Response) => {
  const schema = z.object({
    dish_id: z.string().min(1),
    quantity: z.number().int().min(1).max(50).optional().default(1),
    replace_cart: z.boolean().optional().default(false),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid dish payload' });
    return;
  }
  try {
    const result = addToCart(req.user!, parsed.data);
    res.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const status = msg.startsWith('GUARDRAIL_BLOCKED:') ? 422 : 400;
    res.status(status).json({ error: msg.replace('GUARDRAIL_BLOCKED:', '').trim(), guardrail_blocked: status === 422 });
  }
});

app.patch('/api/cart/items/:dishId', requireAuth, (req: AuthedRequest, res: Response) => {
  const quantity = Number(req.body?.quantity);
  if (!Number.isFinite(quantity)) {
    res.status(400).json({ error: 'Numeric quantity required.' });
    return;
  }
  try {
    const cart = updateCartItemQuantity(req.user!, String(req.params.dishId), quantity);
    res.json(cart);
  } catch (err) {
    res.status(404).json({ error: err instanceof Error ? err.message : 'Item not found' });
  }
});

app.post('/api/cart/clear', requireAuth, (req: AuthedRequest, res: Response) => {
  res.json(clearCart(req.user!));
});

app.post('/api/cart/preview', requireAuth, (req: AuthedRequest, res: Response) => {
  try {
    const preview = previewOrder(req.user!);
    res.json(preview);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(422).json({ error: msg.replace('GUARDRAIL_BLOCKED:', '').trim() });
  }
});

// =========================================================================
// Orders & Live SSE Simulator (M2 + G3)
// =========================================================================
app.get('/api/orders/stream', requireStreamAuth, (req: AuthedRequest, res: Response) => {
  const userId = req.user!.id;
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  res.write(`event: connected\ndata: ${JSON.stringify({ ok: true })}\n\n`);

  const onUpdate = (payload: {
    user_id: string;
    order_id: string;
    status: string;
    restaurant_name: string;
    note: string;
    order: OrderRecord;
  }) => {
    if (payload.user_id !== userId) return;
    res.write(`event: order_update\ndata: ${JSON.stringify(payload)}\n\n`);
  };

  orderEvents.on('order_update', onUpdate);
  const keepAlive = setInterval(() => {
    res.write(': ping\n\n');
  }, 20000);

  req.on('close', () => {
    clearInterval(keepAlive);
    orderEvents.off('order_update', onUpdate);
  });
});

app.get('/api/orders', requireAuth, (req: AuthedRequest, res: Response) => {
  res.json({
    orders: getUserOrders(req.user!.id),
    preferences: getPreferenceMemory(req.user!),
  });
});

app.post('/api/orders', requireAuth, (req: AuthedRequest, res: Response) => {
  const schema = z.object({
    confirmation_id: z.string().min(1),
    confirm_high_value: z.boolean().optional().default(false),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'A valid confirmation_id from preview_order is required.' });
    return;
  }
  try {
    const order = placeOrder(req.user!, parsed.data);
    res.status(201).json({ order, cart: buildCartSummary(req.user!) });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(422).json({ error: msg.replace('GUARDRAIL_BLOCKED:', '').trim(), guardrail_blocked: true });
  }
});

app.get('/api/orders/:id', requireAuth, (req: AuthedRequest, res: Response) => {
  try {
    res.json({ order: trackOrder(req.user!, String(req.params.id)) });
  } catch (err) {
    res.status(404).json({ error: err instanceof Error ? err.message : 'Order not found' });
  }
});

app.post('/api/orders/:id/cancel', requireAuth, (req: AuthedRequest, res: Response) => {
  try {
    const reason = typeof req.body?.reason === 'string' ? req.body.reason : undefined;
    res.json({ order: cancelOrder(req.user!, String(req.params.id), reason) });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Could not cancel order' });
  }
});

app.post('/api/orders/:id/advance', requireAuth, (req: AuthedRequest, res: Response) => {
  try {
    const owned = trackOrder(req.user!, String(req.params.id));
    const next = advanceOrderStatus(owned.id);
    res.json({ order: next });
  } catch (err) {
    res.status(404).json({ error: err instanceof Error ? err.message : 'Order not found' });
  }
});

app.post('/api/orders/:id/reorder', requireAuth, (req: AuthedRequest, res: Response) => {
  try {
    const order = trackOrder(req.user!, String(req.params.id));
    const validItems: typeof order.items = [];
    const skipped: string[] = [];
    for (const item of order.items) {
      const dish = dishesById.get(item.dish_id);
      const rest = dish ? restaurantsById.get(dish.restaurant_id) : undefined;
      if (!dish || !rest) {
        skipped.push(`${item.dish_name}: no longer available`);
        continue;
      }
      if (!rest.is_open) {
        skipped.push(`${item.dish_name}: Restaurant "${rest.name}" (${rest.id}) is currently closed and cannot take orders.`);
        continue;
      }
      const safety = getDishSafetyReport(req.user!.diet, req.user!.allergens, dish);
      if (!safety.safe) {
        skipped.push(`${item.dish_name}: ${safety.reasons.join(' ')}`);
        continue;
      }
      validItems.push(item);
    }
    if (validItems.length === 0) {
      res.status(422).json({
        error: `None of the items in order ${order.id} can be reordered under your current profile or open hours.`,
        skipped,
        guardrail_blocked: true,
      });
      return;
    }
    clearCart(req.user!);
    for (const item of validItems) {
      addToCart(req.user!, { dish_id: item.dish_id, quantity: item.quantity, replace_cart: false });
    }
    const cart = buildCartSummary(req.user!);
    res.json({ cart, skipped });
  } catch (err) {
    res.status(404).json({ error: err instanceof Error ? err.message : 'Order not found' });
  }
});

// =========================================================================
// Collaborative Group Orders (Bonus)
// =========================================================================
app.get('/api/group-orders', requireAuth, (req: AuthedRequest, res: Response) => {
  res.json({ rooms: listHostGroupOrders(req.user!.id) });
});

app.post('/api/group-orders', requireAuth, (req: AuthedRequest, res: Response) => {
  const restaurantId = typeof req.body?.restaurant_id === 'string' ? req.body.restaurant_id : '';
  if (!restaurantId) {
    res.status(400).json({ error: 'restaurant_id is required.' });
    return;
  }
  try {
    const room = createGroupOrderRoom(req.user!, restaurantId);
    res.status(201).json({ room });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(msg.startsWith('GUARDRAIL_BLOCKED:') ? 422 : 400).json({
      error: msg.replace('GUARDRAIL_BLOCKED:', '').trim(),
    });
  }
});

app.get('/api/group-orders/:code', requireAuth, (req: AuthedRequest, res: Response) => {
  const room = getGroupOrder(String(req.params.code).toUpperCase().trim());
  if (!room) {
    res.status(404).json({ error: 'Group order room not found.' });
    return;
  }
  res.json({ room });
});

app.post('/api/group-orders/:code/items', requireAuth, (req: AuthedRequest, res: Response) => {
  const schema = z.object({
    participant_name: z.string().min(1).max(48),
    dish_id: z.string().min(1),
    quantity: z.number().int().min(1).max(20).optional().default(1),
    diet: z.string().optional(),
    allergens: z.array(z.string()).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'participant_name and dish_id are required.' });
    return;
  }
  try {
    const room = addItemToGroupOrder(String(req.params.code), parsed.data, req.user!);
    res.status(201).json({ room });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(msg.startsWith('GUARDRAIL_BLOCKED:') ? 422 : 400).json({
      error: msg.replace('GUARDRAIL_BLOCKED:', '').trim(),
    });
  }
});

app.delete('/api/group-orders/:code/items/:itemId', requireAuth, (req: AuthedRequest, res: Response) => {
  try {
    const room = removeItemFromGroupOrder(String(req.params.code), String(req.params.itemId), req.user!);
    res.json({ room });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Could not remove item';
    res.status(msg.startsWith('FORBIDDEN:') ? 403 : 400).json({
      error: msg.replace('FORBIDDEN:', '').trim(),
    });
  }
});

app.post('/api/group-orders/:code/checkout', requireAuth, (req: AuthedRequest, res: Response) => {
  try {
    const result = importGroupOrderToHostCart(req.user!, String(req.params.code));
    res.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(msg.startsWith('GUARDRAIL_BLOCKED:') ? 422 : 400).json({
      error: msg.replace('GUARDRAIL_BLOCKED:', '').trim(),
    });
  }
});

app.get('/api/group-orders/:code/stream', requireStreamAuth, (req: AuthedRequest, res: Response) => {
  const code = String(req.params.code).toUpperCase().trim();
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();
  const onUpdate = (room: GroupOrderRoom) => {
    if (room.code !== code) return;
    res.write(`event: group_update\ndata: ${JSON.stringify(room)}\n\n`);
  };
  groupEvents.on('update', onUpdate);
  const keepAlive = setInterval(() => res.write(': ping\n\n'), 20000);
  req.on('close', () => {
    clearInterval(keepAlive);
    groupEvents.off('update', onUpdate);
  });
});

// =========================================================================
// Dataset Integrity, Security Inspector & Smart Suggestions
// =========================================================================
app.get('/api/dataset/stats', (_req: Request, res: Response) => {
  res.json(buildDatasetStats());
});

app.get('/api/suggestions', async (req: AuthedRequest, res: Response) => {
  try {
    const user = getRequestUserOrGuestFallback(req);
    const city =
      typeof req.query.city === 'string' && req.query.city
        ? req.query.city
        : (user?.city ?? 'Bengaluru');
    const weatherOverride =
      typeof req.query.weather === 'string' && req.query.weather !== 'auto'
        ? req.query.weather
        : undefined;
    const timeSlotOverride =
      typeof req.query.time_slot === 'string' && req.query.time_slot !== 'auto'
        ? req.query.time_slot
        : undefined;
    const ctx = await buildSmartSuggestions({
      city,
      user,
      weatherOverride,
      timeSlotOverride,
    });
    res.json(ctx);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load suggestions' });
  }
});

app.post('/api/evals/guardrails', async (_req: Request, res: Response) => {
  const port = Number(process.env.PORT ?? 3000);
  const report = await runGuardrailSelfTest(`http://127.0.0.1:${port}`);
  res.json(report);
});

// =========================================================================
// Genie Streaming Chat Agent (M4 + G1 + G2)
// =========================================================================
app.get('/api/chat/history', requireAuth, (req: AuthedRequest, res: Response) => {
  res.json({
    messages: getUserChat(req.user!.id),
    preferences: getPreferenceMemory(req.user!),
  });
});

app.delete('/api/chat/history', requireAuth, (req: AuthedRequest, res: Response) => {
  clearUserChat(req.user!.id);
  res.json({ ok: true });
});

app.post('/api/chat', requireAuth, async (req: AuthedRequest, res: Response) => {
  const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
  if (!message) {
    res.status(400).json({ error: 'Message text is required.' });
    return;
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const send = (event: string, data: unknown) => {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  const weatherContext =
    req.body?.weatherContext && typeof req.body.weatherContext === 'object'
      ? {
          condition: typeof req.body.weatherContext.condition === 'string' ? req.body.weatherContext.condition : undefined,
          label: typeof req.body.weatherContext.label === 'string' ? req.body.weatherContext.label : undefined,
          temperature_c: typeof req.body.weatherContext.temperature_c === 'number' ? req.body.weatherContext.temperature_c : undefined,
          time_slot: typeof req.body.weatherContext.time_slot === 'string' ? req.body.weatherContext.time_slot : undefined,
        }
      : undefined;

  try {
    const result = await runGenieTurn(req.user!, message, {
      persistChat: true,
      useSessionChaining: true,
      weatherContext,
      callbacks: {
        onToolStart: (info) => send('tool_start', info),
        onToolResult: (trace) => send('tool_result', trace),
        onCartUpdated: (cart) => send('cart_updated', cart),
        onOrderUpdated: (order) => send('order_updated', order),
        onPreviewReady: (preview) => send('preview_ready', preview),
        onTextDelta: (delta) => send('text_delta', { delta }),
      },
    });
    send('done', {
      reply: result.replyText,
      tool_traces: result.toolTraces,
      preview: result.preview,
      placed_order: result.placedOrder,
      cart: result.cart,
      latency_ms: result.latencyMs,
      est_cost_usd: result.estCostUsd,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Genie encountered an error.';
    console.error('[chat] Agent error:', msg);
    send('error', { error: msg });
  } finally {
    res.end();
  }
});

// =========================================================================
// MCP Docs & Eval Suite (M3 + M6)
// =========================================================================
app.get('/api/mcp/info', requireAuth, (req: AuthedRequest, res: Response) => {
  const host = req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3000';
  const proto = req.headers['x-forwarded-proto'] || req.protocol || 'http';
  const baseUrl = process.env.APP_URL?.startsWith('http') ? process.env.APP_URL.replace(/\/$/, '') : `${proto}://${host}`;
  res.json({
    endpoint: `${baseUrl}/mcp`,
    eval_token_endpoint: `${baseUrl}/api/eval/token`,
    high_value_threshold_inr: HIGH_VALUE_THRESHOLD_INR,
    tools: MCP_TOOL_CATALOG,
    sample_intents_count: sampleIntents.length,
    bearer_preview: `${req.authToken?.slice(0, 10)}...`,
  });
});

app.get('/api/evals/latest', (_req: Request, res: Response) => {
  res.json({
    latest: getLatestEvalRun(),
    history: getEvalRuns().map((r) => ({
      id: r.id,
      started_at: r.started_at,
      total_intents: r.total_intents,
      passed_count: r.passed_count,
      task_success_rate: r.task_success_rate,
      constraint_violation_count: r.constraint_violation_count,
      avg_tool_calls: r.avg_tool_calls,
      avg_latency_ms: r.avg_latency_ms,
      total_est_cost_usd: r.total_est_cost_usd,
    })),
    total_available_intents: sampleIntents.length,
  });
});

let evalRunning = false;
app.post('/api/evals/run', requireAuth, async (req: AuthedRequest, res: Response) => {
  if (evalRunning) {
    res.status(409).json({ error: 'An evaluation run is already in progress.' });
    return;
  }
  const limit = Math.min(40, Math.max(5, Number(req.body?.limit ?? 25)));
  evalRunning = true;

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const send = (event: string, data: unknown) => {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  try {
    const summary = await runEvalSuite({
      limit,
      concurrency: 2,
      onProgress: (completed, total, latest) => {
        send('progress', { completed, total, latest });
      },
    });
    send('complete', summary);
  } catch (err) {
    send('error', { error: err instanceof Error ? err.message : 'Eval run failed' });
  } finally {
    evalRunning = false;
    res.end();
  }
});

// =========================================================================
// Frontend Hosting (Vite dev middleware in dev, dist/ static in production)
// =========================================================================
async function bootstrap() {
  const isProd = process.env.NODE_ENV === 'production';
  const port = Number(process.env.PORT ?? 3000);

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found. Run npm run build.');
      }
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`[twiggy-genie] Listening on http://0.0.0.0:${port} (${isProd ? 'production' : 'development'})`);
  });
}

bootstrap().catch((err) => {
  console.error('[twiggy-genie] Boot failed:', err);
  process.exit(1);
});
