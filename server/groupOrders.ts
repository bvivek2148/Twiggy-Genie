import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import type { GroupOrderRoom, UserProfile } from '../src/shared/types.js';
import { addToCart, buildCartSummary, clearCart } from './commerce.js';
import {
  dishesById,
  getGroupOrder,
  getUserGroupOrders,
  restaurantsById,
  saveGroupOrder,
} from './db.js';
import { getDishSafetyReport, normalizeAllergens, normalizeDiet } from './guardrails.js';

export const groupEvents = new EventEmitter();
groupEvents.setMaxListeners(100);

function generateGroupCode(): string {
  return `GRP-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

function recalc(room: GroupOrderRoom): GroupOrderRoom {
  room.subtotal = room.items.reduce((s, i) => s + i.line_total, 0);
  room.total_items = room.items.reduce((s, i) => s + i.quantity, 0);
  room.updated_at = new Date().toISOString();
  return room;
}

export async function createGroupOrderRoom(host: UserProfile, restaurantId: string): Promise<GroupOrderRoom> {
  const restaurant = restaurantsById.get(restaurantId);
  if (!restaurant) {
    throw new Error(`Restaurant "${restaurantId}" was not found.`);
  }
  if (!restaurant.is_open) {
    throw new Error(`GUARDRAIL_BLOCKED: "${restaurant.name}" is closed and cannot host group orders.`);
  }

  const now = new Date().toISOString();
  const room: GroupOrderRoom = {
    code: generateGroupCode(),
    host_user_id: host.id,
    host_name: host.name,
    restaurant_id: restaurant.id,
    restaurant_name: restaurant.name,
    city: restaurant.city,
    status: 'OPEN',
    participants: [
      {
        name: host.name,
        diet: host.diet,
        allergens: host.allergens,
        joined_at: now,
      },
    ],
    items: [],
    subtotal: 0,
    total_items: 0,
    created_at: now,
    updated_at: now,
  };
  await saveGroupOrder(room);
  groupEvents.emit('update', room);
  return room;
}

export async function addItemToGroupOrder(
  code: string,
  input: {
    participant_name: string;
    dish_id: string;
    quantity?: number;
    diet?: string;
    allergens?: string[];
  },
  fallbackUser?: UserProfile | null
): Promise<GroupOrderRoom> {
  const room = await getGroupOrder(code.toUpperCase().trim());
  if (!room) throw new Error(`Group order "${code}" was not found.`);
  if (room.status !== 'OPEN') throw new Error(`Group order "${code}" is no longer accepting items.`);

  const dish = dishesById.get(input.dish_id);
  if (!dish) throw new Error(`Dish "${input.dish_id}" was not found.`);
  if (dish.restaurant_id !== room.restaurant_id) {
    throw new Error(`Dish "${dish.name}" is not from ${room.restaurant_name}.`);
  }

  const restaurant = restaurantsById.get(room.restaurant_id);
  if (!restaurant || !restaurant.is_open) {
    throw new Error(`GUARDRAIL_BLOCKED: "${room.restaurant_name}" is currently closed.`);
  }

  const pName = input.participant_name.trim().slice(0, 48) || fallbackUser?.name || 'Friend';
  const diet = normalizeDiet(input.diet ?? fallbackUser?.diet ?? 'nonveg');
  const allergens = normalizeAllergens(input.allergens ?? fallbackUser?.allergens ?? []);

  // Validate against participant's own dietary & allergen rules!
  const safety = getDishSafetyReport(diet, allergens, dish);
  if (!safety.safe) {
    throw new Error(`GUARDRAIL_BLOCKED: ${safety.reasons.join(' ')}`);
  }

  if (!room.participants.some((p) => p.name.toLowerCase() === pName.toLowerCase())) {
    room.participants.push({ name: pName, diet, allergens, joined_at: new Date().toISOString() });
  }

  const qty = Math.min(20, Math.max(1, Math.round(input.quantity ?? 1)));
  room.items.push({
    id: `gi_${crypto.randomBytes(4).toString('hex')}`,
    participant_name: pName,
    added_by_user_id: fallbackUser?.id,
    dish_id: dish.id,
    dish_name: dish.name,
    quantity: qty,
    unit_price: dish.price,
    line_total: dish.price * qty,
    veg_type: dish.veg_type,
    jain_friendly: dish.jain_friendly,
    spice_level: dish.spice_level,
    allergens: dish.allergens,
    prep_minutes: dish.prep_minutes,
    added_at: new Date().toISOString(),
  });

  recalc(room);
  await saveGroupOrder(room);
  groupEvents.emit('update', room);
  return room;
}

export async function removeItemFromGroupOrder(
  code: string,
  itemId: string,
  actor: UserProfile
): Promise<GroupOrderRoom> {
  const room = await getGroupOrder(code.toUpperCase().trim());
  if (!room) throw new Error(`Group order "${code}" was not found.`);
  if (room.status !== 'OPEN') throw new Error('Group order is closed.');
  const target = room.items.find((i) => i.id === itemId);
  if (!target) throw new Error('Item was not found in this group order.');
  if (room.host_user_id !== actor.id && target.added_by_user_id !== actor.id) {
    throw new Error('FORBIDDEN: Only the host or the participant who added this item can remove it.');
  }
  room.items = room.items.filter((i) => i.id !== itemId);
  recalc(room);
  await saveGroupOrder(room);
  groupEvents.emit('update', room);
  return room;
}

export async function importGroupOrderToHostCart(host: UserProfile, code: string) {
  const room = await getGroupOrder(code.toUpperCase().trim());
  if (!room) throw new Error(`Group order "${code}" was not found.`);
  if (room.host_user_id !== host.id) {
    throw new Error('Only the group order host can load this order into checkout.');
  }
  if (room.items.length === 0) {
    throw new Error('Add at least one item to the group order before checking out.');
  }

  // Merge quantities by dish_id, validating each dish against host's rules too
  const agg = new Map<string, number>();
  for (const item of room.items) {
    agg.set(item.dish_id, (agg.get(item.dish_id) ?? 0) + item.quantity);
  }

  // First dry-check every dish so host doesn't end up with a half-cleared cart
  const skipped: string[] = [];
  const validEntries: Array<{ dish_id: string; quantity: number }> = [];
  for (const [dishId, qty] of agg.entries()) {
    const dish = dishesById.get(dishId);
    if (!dish) continue;
    const safety = getDishSafetyReport(host.diet, host.allergens, dish);
    if (!safety.safe) {
      skipped.push(`${dish.name} (${safety.reasons[0]})`);
    } else {
      validEntries.push({ dish_id: dishId, quantity: qty });
    }
  }

  if (validEntries.length === 0) {
    throw new Error(`GUARDRAIL_BLOCKED: No group items satisfy your host diet/allergen profile (${host.diet}).`);
  }

  await clearCart(host);
  for (const entry of validEntries) {
    await addToCart(host, { dish_id: entry.dish_id, quantity: entry.quantity, replace_cart: false });
  }

  room.status = 'CHECKED_OUT';
  recalc(room);
  await saveGroupOrder(room);
  groupEvents.emit('update', room);

  return {
    cart: await buildCartSummary(host),
    room,
    skipped_items: skipped,
  };
}

export async function listHostGroupOrders(hostId: string): Promise<GroupOrderRoom[]> {
  return getUserGroupOrders(hostId);
}
