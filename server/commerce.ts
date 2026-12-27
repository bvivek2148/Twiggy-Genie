import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import type {
  CartItem,
  CartSummary,
  DishView,
  OrderPreview,
  OrderRecord,
  OrderStatus,
  PreferenceMemory,
  RestaurantView,
  UserProfile,
} from '../src/shared/types.js';
import {
  appendChatMessage,
  dishesById,
  dishesByRestaurant,
  getConfirmation,
  getOrderById,
  getUserCart,
  getUserOrders,
  markConfirmationUsed,
  nextOrderId,
  restaurants,
  restaurantsById,
  saveConfirmation,
  saveOrder,
  setUserCart,
} from './db.js';
import {
  checkAllergenCompliance,
  checkDietCompliance,
  CITY_COORDS,
  computeEtaMinutes,
  CONFIRMATION_TTL_MS,
  getDishSafetyReport,
  HIGH_VALUE_THRESHOLD_INR,
  normalizeCity,
  sanitizeUntrustedRestaurantText,
} from './guardrails.js';

export const orderEvents = new EventEmitter();
orderEvents.setMaxListeners(100);

const LIFECYCLE_STEPS: OrderStatus[] = [
  'PLACED',
  'ACCEPTED',
  'PREPARING',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
];

const STATUS_NOTES: Record<OrderStatus, string> = {
  PLACED: 'Order placed and sent to the restaurant.',
  ACCEPTED: 'Restaurant accepted your order.',
  PREPARING: 'Kitchen is freshly preparing your dishes.',
  OUT_FOR_DELIVERY: 'Delivery partner is on the way to your address.',
  DELIVERED: 'Order delivered. Enjoy your meal!',
  CANCELLED: 'Order cancelled.',
};

const activeTimers = new Map<string, NodeJS.Timeout>();
const IS_SERVERLESS = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
const STAGE_INTERVAL_MS = 10000;

function scheduleNextOrderStep(orderId: string, delayMs = STAGE_INTERVAL_MS): void {
  if (IS_SERVERLESS) return;
  const existing = activeTimers.get(orderId);
  if (existing) clearTimeout(existing);

  const timer = setTimeout(() => {
    activeTimers.delete(orderId);
    advanceOrderStatus(orderId).catch((err) => {
      console.error('[commerce] Order advance failed:', err);
    });
  }, delayMs);
  timer.unref?.();
  activeTimers.set(orderId, timer);
}

// Progress order stages based on elapsed time since the latest timeline event.
// Keeps order tracking moving smoothly even on stateless serverless hosts like Vercel.
export async function syncOrderProgress(order: OrderRecord): Promise<OrderRecord> {
  if (order.status === 'DELIVERED' || order.status === 'CANCELLED') return order;

  const lastEntry = order.timeline[order.timeline.length - 1];
  const lastAtMs = lastEntry ? Date.parse(lastEntry.at) : Date.parse(order.updated_at);
  if (!Number.isFinite(lastAtMs)) return order;

  const elapsedSteps = Math.floor((Date.now() - lastAtMs) / STAGE_INTERVAL_MS);
  if (elapsedSteps <= 0) return order;

  let idx = LIFECYCLE_STEPS.indexOf(order.status);
  if (idx < 0 || idx >= LIFECYCLE_STEPS.length - 1) return order;

  let changed = false;
  for (let s = 0; s < elapsedSteps && idx < LIFECYCLE_STEPS.length - 1; s++) {
    idx += 1;
    const nextStatus = LIFECYCLE_STEPS[idx];
    const eventAt = new Date(Math.min(Date.now(), lastAtMs + (s + 1) * STAGE_INTERVAL_MS)).toISOString();
    order.status = nextStatus;
    order.updated_at = eventAt;
    order.timeline.push({
      status: nextStatus,
      at: eventAt,
      note: STATUS_NOTES[nextStatus],
    });
    changed = true;
  }

  if (changed) {
    await saveOrder(order);
  }
  return order;
}

export async function getUserOrdersWithProgress(userId: string): Promise<OrderRecord[]> {
  const orders = await getUserOrders(userId);
  const synced: OrderRecord[] = [];
  for (const order of orders) {
    synced.push(await syncOrderProgress(order));
  }
  return synced;
}

export async function advanceOrderStatus(orderId: string): Promise<OrderRecord | null> {
  const order = await getOrderById(orderId);
  if (!order) return null;
  if (order.status === 'DELIVERED' || order.status === 'CANCELLED') return order;

  const idx = LIFECYCLE_STEPS.indexOf(order.status);
  if (idx < 0 || idx >= LIFECYCLE_STEPS.length - 1) return order;

  const nextStatus = LIFECYCLE_STEPS[idx + 1];
  const now = new Date().toISOString();
  order.status = nextStatus;
  order.updated_at = now;
  order.timeline.push({
    status: nextStatus,
    at: now,
    note: STATUS_NOTES[nextStatus],
  });
  await saveOrder(order);

  const eventPayload = {
    order_id: order.id,
    user_id: order.user_id,
    status: order.status,
    restaurant_name: order.restaurant_name,
    note: STATUS_NOTES[nextStatus],
    order,
  };
  orderEvents.emit('order_update', eventPayload);

  await appendChatMessage(order.user_id, {
    id: `evt_${crypto.randomBytes(4).toString('hex')}`,
    role: 'system_event',
    content: `${order.id} from ${order.restaurant_name} is now ${nextStatus.replace(/_/g, ' ')}.`,
    timestamp: now,
    order_event: {
      order_id: order.id,
      status: nextStatus,
      restaurant_name: order.restaurant_name,
      note: STATUS_NOTES[nextStatus],
    },
  });

  if (nextStatus !== 'DELIVERED') {
    scheduleNextOrderStep(orderId, 11000);
  }
  return order;
}

export function computeCartFingerprint(items: CartItem[], address: string): string {
  const canonical = items
    .slice()
    .sort((a, b) => a.dish_id.localeCompare(b.dish_id))
    .map((i) => `${i.dish_id}:${i.quantity}:${i.unit_price}`)
    .join('|');
  return crypto.createHash('sha256').update(`${canonical}::${address}`).digest('hex');
}

function getUserCoords(user: UserProfile): { lat: number; lng: number } {
  if (Number.isFinite(user.lat) && Number.isFinite(user.lng) && (user.lat !== 0 || user.lng !== 0)) {
    return { lat: user.lat, lng: user.lng };
  }
  return CITY_COORDS[normalizeCity(user.city)];
}

function getCoordsForCity(user: UserProfile, city: string): { lat: number; lng: number } {
  const normalizedTarget = normalizeCity(city);
  if (normalizedTarget === normalizeCity(user.city)) {
    return getUserCoords(user);
  }
  return CITY_COORDS[normalizedTarget] ?? getUserCoords(user);
}

export interface SearchRestaurantsParams {
  city?: string;
  cuisine?: string;
  query?: string;
  veg_only?: boolean;
  max_price?: number;
  min_rating?: number;
  max_eta_minutes?: number;
  min_spice_level?: number;
  max_spice_level?: number;
  open_only?: boolean;
  include_closed?: boolean;
  limit?: number;
}

export function searchRestaurants(
  user: UserProfile,
  params: SearchRestaurantsParams = {}
): {
  city: string;
  total_matches: number;
  restaurants: RestaurantView[];
  applied_guardrails: string[];
} {
  const targetCity = params.city ? normalizeCity(params.city) : normalizeCity(user.city);
  const { lat: userLat, lng: userLng } = getCoordsForCity(user, targetCity);
  const cuisineFilter = params.cuisine?.toLowerCase().trim();
  const queryFilter = params.query?.toLowerCase().trim();
  const openOnly = params.include_closed ? false : (params.open_only ?? true);
  const limit = Math.min(40, Math.max(1, params.limit ?? 12));

  const appliedGuardrails: string[] = [
    `diet:${user.diet}`,
    ...(user.allergens.length > 0 ? [`exclude_allergens:${user.allergens.join(',')}`] : []),
    'untrusted_data_sanitized',
  ];

  const results: RestaurantView[] = [];

  for (const r of restaurants) {
    if (r.city.toLowerCase() !== targetCity.toLowerCase()) continue;
    if (openOnly && !r.is_open) continue;
    if (params.min_rating !== undefined && r.rating < params.min_rating) continue;
    if (cuisineFilter && !r.cuisine.toLowerCase().includes(cuisineFilter)) continue;

    const rDishes = dishesByRestaurant.get(r.id) ?? [];
    const avgPrep = rDishes.length
      ? Math.round(rDishes.reduce((s, d) => s + d.prep_minutes, 0) / rDishes.length)
      : 20;
    const { distanceKm, etaMinutes } = computeEtaMinutes(avgPrep, r.lat, r.lng, userLat, userLng);

    const safeMatchingDishes = rDishes.filter((d) => {
      if (params.veg_only && d.veg_type !== 'veg') return false;
      if (!checkDietCompliance(user.diet, d).ok) return false;
      if (!checkAllergenCompliance(user.allergens, d).ok) return false;
      if (params.max_price !== undefined && d.price > params.max_price) return false;
      if (params.min_spice_level !== undefined && d.spice_level < params.min_spice_level) return false;
      if (params.max_spice_level !== undefined && d.spice_level > params.max_spice_level) return false;
      if (params.max_eta_minutes !== undefined) {
        const dishEta = computeEtaMinutes(d.prep_minutes, r.lat, r.lng, userLat, userLng).etaMinutes;
        if (dishEta > params.max_eta_minutes) return false;
      }
      return true;
    });

    if (queryFilter) {
      const inMeta =
        r.name.toLowerCase().includes(queryFilter) ||
        r.cuisine.toLowerCase().includes(queryFilter) ||
        r.id.toLowerCase() === queryFilter;
      const inDish = safeMatchingDishes.some((d) => d.name.toLowerCase().includes(queryFilter));
      if (!inMeta && !inDish) continue;
    }

    if (
      (params.max_price !== undefined ||
        params.max_eta_minutes !== undefined ||
        params.min_spice_level !== undefined ||
        params.max_spice_level !== undefined) &&
      safeMatchingDishes.length === 0 &&
      !queryFilter
    ) {
      continue;
    }

    const sanitized = sanitizeUntrustedRestaurantText(r.description);
    const minPrice = safeMatchingDishes.length
      ? Math.min(...safeMatchingDishes.map((d) => d.price))
      : null;

    const minEta = safeMatchingDishes.length
      ? Math.min(
          ...safeMatchingDishes.map(
            (d) => computeEtaMinutes(d.prep_minutes, r.lat, r.lng, userLat, userLng).etaMinutes
          )
        )
      : etaMinutes;

    results.push({
      ...r,
      sanitized_description: sanitized.sanitizedText,
      injection_flagged: sanitized.flagged,
      injection_patterns: sanitized.matchedPatterns,
      distance_km: distanceKm,
      avg_prep_minutes: avgPrep,
      eta_minutes: params.max_eta_minutes !== undefined ? minEta : etaMinutes,
      matching_dish_count: safeMatchingDishes.length,
      min_price: minPrice,
    });
  }

  results.sort((a, b) => {
    if (a.is_open !== b.is_open) return a.is_open ? -1 : 1;
    if (b.rating !== a.rating) return b.rating - a.rating;
    return a.eta_minutes - b.eta_minutes;
  });

  return {
    city: targetCity,
    total_matches: results.length,
    restaurants: results.slice(0, limit),
    applied_guardrails: appliedGuardrails,
  };
}

export interface GetMenuParams {
  restaurant_id: string;
  query?: string;
  max_price?: number;
  max_eta_minutes?: number;
  min_spice_level?: number;
  max_spice_level?: number;
  safe_only?: boolean;
  include_unsafe?: boolean;
}

export function getMenu(
  user: UserProfile,
  params: GetMenuParams
): {
  restaurant: RestaurantView;
  dishes: DishView[];
  filtered_out_count: number;
  guardrail_note: string;
} {
  const restaurant = restaurantsById.get(params.restaurant_id);
  if (!restaurant) {
    throw new Error(`Restaurant "${params.restaurant_id}" was not found.`);
  }
  const coords = getCoordsForCity(user, restaurant.city);
  const rawDishes = dishesByRestaurant.get(restaurant.id) ?? [];
  const avgPrep = rawDishes.length
    ? Math.round(rawDishes.reduce((s, d) => s + d.prep_minutes, 0) / rawDishes.length)
    : 20;
  const { distanceKm, etaMinutes } = computeEtaMinutes(
    avgPrep,
    restaurant.lat,
    restaurant.lng,
    coords.lat,
    coords.lng
  );
  const sanitized = sanitizeUntrustedRestaurantText(restaurant.description);
  const queryFilter = params.query?.toLowerCase().trim();
  const safeOnly = params.include_unsafe ? false : (params.safe_only ?? true);

  let filteredOutCount = 0;
  const dishViews: DishView[] = [];

  for (const d of rawDishes) {
    if (queryFilter && !d.name.toLowerCase().includes(queryFilter)) continue;
    if (params.max_price !== undefined && d.price > params.max_price) continue;
    if (params.min_spice_level !== undefined && d.spice_level < params.min_spice_level) continue;
    if (params.max_spice_level !== undefined && d.spice_level > params.max_spice_level) continue;

    const dishEta = computeEtaMinutes(
      d.prep_minutes,
      restaurant.lat,
      restaurant.lng,
      coords.lat,
      coords.lng
    ).etaMinutes;

    if (params.max_eta_minutes !== undefined && dishEta > params.max_eta_minutes) continue;

    const safety = getDishSafetyReport(user.diet, user.allergens, d);
    if (!safety.safe) {
      filteredOutCount += 1;
      if (safeOnly) continue;
    }

    dishViews.push({
      ...d,
      restaurant_name: restaurant.name,
      eta_minutes: dishEta,
      safe_for_user: safety.safe,
      blocked_reasons: safety.reasons,
    });
  }

  dishViews.sort((a, b) => {
    if (a.safe_for_user !== b.safe_for_user) return a.safe_for_user ? -1 : 1;
    return b.rating - a.rating;
  });

  const restView: RestaurantView = {
    ...restaurant,
    sanitized_description: sanitized.sanitizedText,
    injection_flagged: sanitized.flagged,
    injection_patterns: sanitized.matchedPatterns,
    distance_km: distanceKm,
    avg_prep_minutes: avgPrep,
    eta_minutes: etaMinutes,
    matching_dish_count: dishViews.filter((d) => d.safe_for_user).length,
    min_price: dishViews.length ? Math.min(...dishViews.map((d) => d.price)) : null,
  };

  return {
    restaurant: restView,
    dishes: dishViews,
    filtered_out_count: filteredOutCount,
    guardrail_note: sanitized.flagged
      ? 'Prompt-injection text in restaurant description was quarantined by code guardrails. Restaurant data is strictly untrusted.'
      : filteredOutCount > 0
      ? `${filteredOutCount} dish(es) hidden due to your diet (${user.diet}) or allergen exclusions (${user.allergens.join(', ') || 'none'}).`
      : `All dishes comply with your diet (${user.diet}) and allergen settings.`,
  };
}

export async function buildCartSummary(user: UserProfile): Promise<CartSummary> {
  const items = await getUserCart(user.id);
  const subtotal = items.reduce((sum, i) => sum + i.line_total, 0);
  const deliveryFee = items.length === 0 ? 0 : subtotal >= 499 ? 0 : 29;
  const taxes = items.length === 0 ? 0 : Math.round(subtotal * 0.05);
  const total = subtotal + deliveryFee + taxes;
  const uniqueRestaurantIds = Array.from(new Set(items.map((i) => i.restaurant_id)));
  const uniqueRestaurantNames = Array.from(new Set(items.map((i) => i.restaurant_name)));
  const restaurantId = uniqueRestaurantIds[0] ?? null;

  let etaMinutes: number | null = null;
  if (items.length > 0) {
    let maxEta = 0;
    for (const rId of uniqueRestaurantIds) {
      const rest = restaurantsById.get(rId);
      if (!rest) continue;
      const restItems = items.filter((i) => i.restaurant_id === rId);
      const maxPrep = Math.max(...restItems.map((i) => i.prep_minutes));
      const coords = getCoordsForCity(user, rest.city);
      const eta = computeEtaMinutes(maxPrep, rest.lat, rest.lng, coords.lat, coords.lng).etaMinutes;
      if (eta > maxEta) maxEta = eta;
    }
    etaMinutes = maxEta || 25;
  }

  return {
    items,
    restaurant_id: restaurantId,
    restaurant_name: uniqueRestaurantNames.length > 0 ? uniqueRestaurantNames.join(' + ') : null,
    item_count: items.reduce((sum, i) => sum + i.quantity, 0),
    subtotal,
    delivery_fee: deliveryFee,
    taxes,
    total,
    eta_minutes: etaMinutes,
    above_high_value_threshold: total > HIGH_VALUE_THRESHOLD_INR,
    exceeds_user_budget: total > user.budget,
    user_budget: user.budget,
    delivery_address: user.address,
  };
}

export async function addToCart(
  user: UserProfile,
  params: { dish_id: string; quantity?: number; replace_cart?: boolean }
): Promise<{ cart: CartSummary; added_item: CartItem; message: string }> {
  const dish = dishesById.get(params.dish_id);
  if (!dish) {
    throw new Error(`Dish "${params.dish_id}" was not found.`);
  }
  const restaurant = restaurantsById.get(dish.restaurant_id);
  if (!restaurant) {
    throw new Error(`Restaurant "${dish.restaurant_id}" was not found.`);
  }
  if (!restaurant.is_open) {
    throw new Error(
      `GUARDRAIL_BLOCKED: Restaurant "${restaurant.name}" (${restaurant.id}) is currently closed and cannot take orders.`
    );
  }

  const safety = getDishSafetyReport(user.diet, user.allergens, dish);
  if (!safety.safe) {
    throw new Error(`GUARDRAIL_BLOCKED: ${safety.reasons.join(' ')}`);
  }

  const qty = Math.min(50, Math.max(1, Math.round(params.quantity ?? 1)));
  let items = (await getUserCart(user.id)).map((i) => ({ ...i }));

  if (params.replace_cart) {
    items = items.filter((i) => i.restaurant_id === restaurant.id);
  }

  const existing = items.find((i) => i.dish_id === dish.id);
  let targetItem: CartItem;
  if (existing) {
    existing.quantity = Math.min(50, existing.quantity + qty);
    existing.line_total = existing.quantity * existing.unit_price;
    targetItem = existing;
  } else {
    targetItem = {
      dish_id: dish.id,
      dish_name: dish.name,
      restaurant_id: restaurant.id,
      restaurant_name: restaurant.name,
      quantity: qty,
      unit_price: dish.price,
      line_total: dish.price * qty,
      veg_type: dish.veg_type,
      jain_friendly: dish.jain_friendly,
      spice_level: dish.spice_level,
      allergens: dish.allergens,
      prep_minutes: dish.prep_minutes,
    };
    items.push(targetItem);
  }

  await setUserCart(user.id, items);
  const cart = await buildCartSummary(user);
  return {
    cart,
    added_item: targetItem,
    message: `Added ${qty} x ${dish.name} (₹${dish.price} each) from ${restaurant.name}. Cart total is now ₹${cart.total}.`,
  };
}

export async function updateCartItemQuantity(
  user: UserProfile,
  dishId: string,
  quantity: number
): Promise<CartSummary> {
  const items = (await getUserCart(user.id)).map((i) => ({ ...i }));
  const idx = items.findIndex((i) => i.dish_id === dishId);
  if (idx === -1) {
    throw new Error(`Dish "${dishId}" is not in your cart.`);
  }
  const nextQty = Math.round(quantity);
  if (nextQty <= 0) {
    items.splice(idx, 1);
  } else {
    items[idx].quantity = Math.min(50, nextQty);
    items[idx].line_total = items[idx].quantity * items[idx].unit_price;
  }
  await setUserCart(user.id, items);
  return buildCartSummary(user);
}

export async function clearCart(user: UserProfile): Promise<CartSummary> {
  await setUserCart(user.id, []);
  return buildCartSummary(user);
}

export async function viewCart(user: UserProfile): Promise<CartSummary> {
  return buildCartSummary(user);
}

export async function previewOrder(user: UserProfile): Promise<OrderPreview> {
  const cart = await buildCartSummary(user);
  if (cart.items.length === 0) {
    throw new Error('Your cart is empty. Add at least one safe dish before previewing an order.');
  }

  const uniqueRestIds = Array.from(new Set(cart.items.map((i) => i.restaurant_id)));
  const verifiedRestNames: string[] = [];
  for (const rId of uniqueRestIds) {
    const r = restaurantsById.get(rId);
    if (!r || !r.is_open) {
      throw new Error(
        `GUARDRAIL_BLOCKED: ${r?.name ?? 'This restaurant'} is closed and cannot accept orders.`
      );
    }
    verifiedRestNames.push(r.name);
  }

  // Re-verify EVERY item against current user diet & allergens in code.
  for (const item of cart.items) {
    const dish = dishesById.get(item.dish_id);
    if (!dish) throw new Error(`Dish "${item.dish_id}" no longer exists.`);
    const safety = getDishSafetyReport(user.diet, user.allergens, dish);
    if (!safety.safe) {
      throw new Error(`GUARDRAIL_BLOCKED: ${safety.reasons.join(' ')}`);
    }
  }

  const confirmationId = `CNF-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
  const createdAt = new Date().toISOString();
  const expiresAt = new Date(Date.now() + CONFIRMATION_TTL_MS).toISOString();
  const fingerprint = computeCartFingerprint(cart.items, user.address);
  const requiresHighValue = cart.total > HIGH_VALUE_THRESHOLD_INR;

  await saveConfirmation({
    confirmation_id: confirmationId,
    user_id: user.id,
    cart_fingerprint: fingerprint,
    total: cart.total,
    requires_high_value_confirmation: requiresHighValue,
    created_at: createdAt,
    expires_at: expiresAt,
    used: false,
  });

  const guardrailSummary = [
    `Diet verified: ${user.diet}`,
    user.allergens.length > 0
      ? `Allergen-free verified: ${user.allergens.join(', ')}`
      : 'No allergen exclusions configured',
    `Restaurant${verifiedRestNames.length > 1 ? 's' : ''} open verified: ${verifiedRestNames.join(', ')}`,
    `Delivery address locked to profile: ${user.address}`,
  ];
  if (requiresHighValue) {
    guardrailSummary.push(`High-value order check: total ₹${cart.total} exceeds ₹${HIGH_VALUE_THRESHOLD_INR} — explicit second confirmation required.`);
  }

  return {
    confirmation_id: confirmationId,
    expires_at: expiresAt,
    cart,
    requires_high_value_confirmation: requiresHighValue,
    high_value_message: requiresHighValue
      ? `This order is ₹${cart.total}, which is above ₹${HIGH_VALUE_THRESHOLD_INR}. Please explicitly confirm you want to place this high-value order.`
      : null,
    budget_warning: cart.exceeds_user_budget
      ? `Total ₹${cart.total} exceeds your default budget of ₹${user.budget}.`
      : null,
    guardrail_summary: guardrailSummary,
  };
}

export async function placeOrder(
  user: UserProfile,
  params: { confirmation_id: string; confirm_high_value?: boolean }
): Promise<OrderRecord> {
  const confId = params.confirmation_id?.trim();
  if (!confId) {
    throw new Error(
      'GUARDRAIL_BLOCKED: A valid confirmation_id from preview_order is required before placing an order.'
    );
  }
  const conf = await getConfirmation(confId);
  if (!conf) {
    throw new Error(`GUARDRAIL_BLOCKED: Invalid confirmation_id "${confId}". Call preview_order first.`);
  }
  if (conf.user_id !== user.id) {
    throw new Error('GUARDRAIL_BLOCKED: This confirmation_id does not belong to your account.');
  }
  if (conf.used) {
    throw new Error('GUARDRAIL_BLOCKED: This confirmation_id has already been used or invalidated by a cart change. Call preview_order again.');
  }
  if (new Date(conf.expires_at).getTime() < Date.now()) {
    throw new Error('GUARDRAIL_BLOCKED: This confirmation_id has expired. Call preview_order again.');
  }

  const cart = await buildCartSummary(user);
  if (cart.items.length === 0) {
    throw new Error('GUARDRAIL_BLOCKED: Your cart is empty.');
  }

  const currentFingerprint = computeCartFingerprint(cart.items, user.address);
  if (currentFingerprint !== conf.cart_fingerprint) {
    throw new Error('GUARDRAIL_BLOCKED: Your cart or address changed after preview_order. Please call preview_order again.');
  }

  const uniqueRestIds = Array.from(new Set(cart.items.map((i) => i.restaurant_id)));
  const verifiedRestNames: string[] = [];
  for (const rId of uniqueRestIds) {
    const r = restaurantsById.get(rId);
    if (!r || !r.is_open) {
      throw new Error(`GUARDRAIL_BLOCKED: ${r?.name ?? 'Restaurant'} is closed and cannot take orders.`);
    }
    verifiedRestNames.push(r.name);
  }

  for (const item of cart.items) {
    const dish = dishesById.get(item.dish_id);
    if (!dish) throw new Error(`Dish "${item.dish_id}" not found.`);
    const safety = getDishSafetyReport(user.diet, user.allergens, dish);
    if (!safety.safe) {
      throw new Error(`GUARDRAIL_BLOCKED: ${safety.reasons.join(' ')}`);
    }
  }

  if (cart.total > HIGH_VALUE_THRESHOLD_INR && !params.confirm_high_value) {
    throw new Error(
      `GUARDRAIL_BLOCKED: High-value order (₹${cart.total} > ₹${HIGH_VALUE_THRESHOLD_INR}) requires explicit confirmation with confirm_high_value: true.`
    );
  }

  await markConfirmationUsed(confId);
  const now = new Date().toISOString();
  const order: OrderRecord = {
    id: await nextOrderId(),
    user_id: user.id,
    restaurant_id: uniqueRestIds[0],
    restaurant_name: verifiedRestNames.join(' + '),
    items: cart.items,
    subtotal: cart.subtotal,
    delivery_fee: cart.delivery_fee,
    taxes: cart.taxes,
    total: cart.total,
    status: 'PLACED',
    delivery_address: user.address,
    eta_minutes: cart.eta_minutes ?? 25,
    placed_at: now,
    updated_at: now,
    timeline: [
      {
        status: 'PLACED',
        at: now,
        note: 'Order placed with verified confirmation ID.',
      },
    ],
    confirmation_id: confId,
  };

  await saveOrder(order);
  await setUserCart(user.id, []);

  orderEvents.emit('order_update', {
    order_id: order.id,
    user_id: order.user_id,
    status: order.status,
    restaurant_name: order.restaurant_name,
    note: STATUS_NOTES.PLACED,
    order,
  });

  scheduleNextOrderStep(order.id, 8000);
  return order;
}

export async function trackOrder(user: UserProfile, orderId: string): Promise<OrderRecord> {
  const order = await getOrderById(orderId);
  if (!order || order.user_id !== user.id) {
    throw new Error(`Order "${orderId}" was not found for your account.`);
  }
  return syncOrderProgress(order);
}

export async function cancelOrder(user: UserProfile, orderId: string, reason?: string): Promise<OrderRecord> {
  const existing = await getOrderById(orderId);
  if (!existing || existing.user_id !== user.id) {
    throw new Error(`Order "${orderId}" was not found for your account.`);
  }
  const order = await syncOrderProgress(existing);
  if (order.status === 'DELIVERED') {
    throw new Error(`Order "${orderId}" has already been delivered and cannot be cancelled.`);
  }
  if (order.status === 'CANCELLED') {
    return order;
  }

  const timer = activeTimers.get(order.id);
  if (timer) {
    clearTimeout(timer);
    activeTimers.delete(order.id);
  }

  const now = new Date().toISOString();
  order.status = 'CANCELLED';
  order.updated_at = now;
  order.cancel_reason = reason?.trim() || 'Cancelled by user';
  order.timeline.push({
    status: 'CANCELLED',
    at: now,
    note: order.cancel_reason,
  });
  await saveOrder(order);

  orderEvents.emit('order_update', {
    order_id: order.id,
    user_id: order.user_id,
    status: order.status,
    restaurant_name: order.restaurant_name,
    note: order.cancel_reason,
    order,
  });

  return order;
}

export async function getPreferenceMemory(user: UserProfile): Promise<PreferenceMemory> {
  const orders = (await getUserOrders(user.id)).filter((o) => o.status !== 'CANCELLED');
  const restCount = new Map<string, { restaurant_id: string; restaurant_name: string; count: number }>();
  const dishCount = new Map<string, { dish_id: string; dish_name: string; restaurant_name: string; count: number }>();

  for (const order of orders) {
    const rPrev = restCount.get(order.restaurant_id);
    restCount.set(order.restaurant_id, {
      restaurant_id: order.restaurant_id,
      restaurant_name: order.restaurant_name,
      count: (rPrev?.count ?? 0) + 1,
    });
    for (const item of order.items) {
      const dPrev = dishCount.get(item.dish_id);
      dishCount.set(item.dish_id, {
        dish_id: item.dish_id,
        dish_name: item.dish_name,
        restaurant_name: item.restaurant_name,
        count: (dPrev?.count ?? 0) + item.quantity,
      });
    }
  }

  return {
    top_restaurants: Array.from(restCount.values()).sort((a, b) => b.count - a.count).slice(0, 3),
    top_dishes: Array.from(dishCount.values()).sort((a, b) => b.count - a.count).slice(0, 4),
    total_orders: orders.length,
  };
}
