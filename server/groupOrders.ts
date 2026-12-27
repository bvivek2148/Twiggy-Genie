import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import type {
  GroupOrderInvitePreview,
  GroupOrderRoom,
  UserProfile,
} from '../src/shared/types.js';
import { addToCart, buildCartSummary, clearCart } from './commerce.js';
import {
  createUser,
  deleteGroupOrder,
  dishesById,
  getGroupOrder,
  getUserGroupOrders,
  issueToken,
  restaurantsById,
  saveGroupOrder,
  toPublicUser,
} from './db.js';
import { getDishSafetyReport, normalizeAllergens, normalizeDiet } from './guardrails.js';

export const groupEvents = new EventEmitter();
groupEvents.setMaxListeners(100);

export function normalizeGroupCode(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  // Allow pasting a full shareable URL like https://.../?group=GRP-ABC123
  const urlMatch = trimmed.match(/[?&]group=([A-Za-z0-9-]+)/i);
  const extracted = (urlMatch ? urlMatch[1] : trimmed).toUpperCase().replace(/[^A-Z0-9-]/g, '');
  if (/^[A-F0-9]{6}$/.test(extracted)) {
    return `GRP-${extracted}`;
  }
  return extracted;
}

function generateGroupCode(): string {
  return `GRP-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

function recalc(room: GroupOrderRoom): GroupOrderRoom {
  room.subtotal = room.items.reduce((s, i) => s + i.line_total, 0);
  room.total_items = room.items.reduce((s, i) => s + i.quantity, 0);
  room.updated_at = new Date().toISOString();
  return room;
}

export async function createGroupOrderRoom(
  host: UserProfile,
  restaurantId: string,
  note?: string,
  allowMultipleRestaurants = true
): Promise<GroupOrderRoom> {
  const restaurant = restaurantsById.get(restaurantId.trim().toUpperCase());
  if (!restaurant) {
    throw new Error(`Restaurant "${restaurantId}" was not found.`);
  }
  if (!restaurant.is_open) {
    throw new Error(`GUARDRAIL_BLOCKED: "${restaurant.name}" is closed and cannot host group orders.`);
  }

  const now = new Date().toISOString();
  const cleanNote = typeof note === 'string' && note.trim() ? note.trim().slice(0, 140) : undefined;
  const room: GroupOrderRoom = {
    code: generateGroupCode(),
    host_user_id: host.id,
    host_name: host.name,
    restaurant_id: restaurant.id,
    restaurant_name: restaurant.name,
    city: restaurant.city,
    cuisine: restaurant.cuisine,
    ...(cleanNote ? { note: cleanNote } : {}),
    allow_multiple_restaurants: allowMultipleRestaurants,
    status: 'OPEN',
    participants: [
      {
        name: host.name,
        user_id: host.id,
        is_guest: false,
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

export async function getGroupOrderInvitePreview(codeRaw: string): Promise<GroupOrderInvitePreview | null> {
  const code = normalizeGroupCode(codeRaw);
  if (!code) return null;
  const room = await getGroupOrder(code);
  if (!room) return null;
  const restaurant = restaurantsById.get(room.restaurant_id);
  return {
    code: room.code,
    host_name: room.host_name,
    restaurant_id: room.restaurant_id,
    restaurant_name: room.restaurant_name,
    city: room.city,
    cuisine: room.cuisine ?? restaurant?.cuisine ?? 'Indian',
    note: room.note,
    allow_multiple_restaurants: room.allow_multiple_restaurants ?? true,
    status: room.status,
    is_open: Boolean(restaurant?.is_open),
    participant_count: room.participants.length,
    total_items: room.total_items,
    subtotal: room.subtotal,
  };
}

export async function joinGroupOrderAsGuest(
  codeRaw: string,
  input: { name: string; diet?: string; allergens?: string[] }
): Promise<{ token: string; user: UserProfile; room: GroupOrderRoom }> {
  const code = normalizeGroupCode(codeRaw);
  const room = await getGroupOrder(code);
  if (!room) throw new Error(`Group order "${code || codeRaw}" was not found.`);

  const cleanName = input.name.trim().slice(0, 48);
  if (!cleanName) throw new Error('Please enter your name to join.');

  const diet = normalizeDiet(input.diet ?? 'veg');
  const allergens = normalizeAllergens(input.allergens ?? []);

  const stored = await createUser({
    name: cleanName,
    email: `grp-${code.toLowerCase()}-${crypto.randomBytes(4).toString('hex')}@group.twiggy.local`,
    city: room.city,
    diet,
    allergens,
    budget: 1000,
    is_group_guest: true,
    group_room_code: code,
  });
  const token = await issueToken(stored.id);
  const guestUser = toPublicUser(stored);

  if (room.status === 'OPEN') {
    const existing = room.participants.find(
      (p) => p.name.toLowerCase() === cleanName.toLowerCase() && p.is_guest
    );
    if (!existing) {
      room.participants.push({
        name: cleanName,
        user_id: guestUser.id,
        is_guest: true,
        diet,
        allergens,
        joined_at: new Date().toISOString(),
      });
    } else {
      existing.user_id = guestUser.id;
      existing.diet = diet;
      existing.allergens = allergens;
    }
    room.updated_at = new Date().toISOString();
    await saveGroupOrder(room);
    groupEvents.emit('update', room);
  }

  return { token, user: guestUser, room };
}

export async function joinGroupOrderAsMember(user: UserProfile, codeRaw: string): Promise<GroupOrderRoom> {
  const code = normalizeGroupCode(codeRaw);
  const room = await getGroupOrder(code);
  if (!room) throw new Error(`Group order "${code || codeRaw}" was not found.`);

  const already = room.participants.some((p) => p.user_id === user.id);
  if (!already && room.status === 'OPEN') {
    room.participants.push({
      name: user.name,
      user_id: user.id,
      is_guest: false,
      diet: user.diet,
      allergens: user.allergens,
      joined_at: new Date().toISOString(),
    });
    room.updated_at = new Date().toISOString();
    await saveGroupOrder(room);
    groupEvents.emit('update', room);
  }
  return room;
}

export async function addItemToGroupOrder(
  codeRaw: string,
  input: {
    participant_name: string;
    dish_id: string;
    quantity?: number;
    diet?: string;
    allergens?: string[];
  },
  actor: UserProfile
): Promise<GroupOrderRoom> {
  const code = normalizeGroupCode(codeRaw);
  const room = await getGroupOrder(code);
  if (!room) throw new Error(`Group order "${code || codeRaw}" was not found.`);
  if (room.status !== 'OPEN') throw new Error(`Group order "${code}" is currently locked and not accepting new items.`);

  const dish = dishesById.get(input.dish_id);
  if (!dish) throw new Error(`Dish "${input.dish_id}" was not found.`);

  const allowMulti = room.allow_multiple_restaurants ?? true;
  if (!allowMulti && dish.restaurant_id !== room.restaurant_id) {
    throw new Error(`This group order is locked to dishes from ${room.restaurant_name} only.`);
  }

  const restaurant = restaurantsById.get(dish.restaurant_id);
  if (!restaurant) {
    throw new Error(`Restaurant "${dish.restaurant_id}" was not found.`);
  }
  if (restaurant.city.toLowerCase() !== room.city.toLowerCase()) {
    throw new Error(
      `GUARDRAIL_BLOCKED: "${restaurant.name}" is in ${restaurant.city}, but this group order delivers in ${room.city}.`
    );
  }
  if (!restaurant.is_open) {
    throw new Error(`GUARDRAIL_BLOCKED: "${restaurant.name}" is currently closed.`);
  }

  const pName = actor.is_group_guest
    ? actor.name
    : input.participant_name.trim().slice(0, 48) || actor.name || 'Friend';
  const diet = normalizeDiet(input.diet ?? actor.diet ?? 'veg');
  const allergens = normalizeAllergens(input.allergens ?? actor.allergens ?? []);

  // Validate against participant's own dietary & allergen rules!
  const safety = getDishSafetyReport(diet, allergens, dish);
  if (!safety.safe) {
    throw new Error(`GUARDRAIL_BLOCKED: ${safety.reasons.join(' ')}`);
  }

  const existingParticipant = room.participants.find(
    (p) => (p.user_id && p.user_id === actor.id && p.name.toLowerCase() === pName.toLowerCase()) ||
      p.name.toLowerCase() === pName.toLowerCase()
  );
  if (!existingParticipant) {
    room.participants.push({
      name: pName,
      user_id: actor.id,
      is_guest: Boolean(actor.is_group_guest),
      diet,
      allergens,
      joined_at: new Date().toISOString(),
    });
  } else {
    existingParticipant.diet = diet;
    existingParticipant.allergens = allergens;
  }

  const qty = Math.min(20, Math.max(1, Math.round(input.quantity ?? 1)));
  // Merge identical dish added by the same participant name + actor
  const existingItem = room.items.find(
    (i) =>
      i.dish_id === dish.id &&
      i.participant_name.toLowerCase() === pName.toLowerCase() &&
      i.added_by_user_id === actor.id
  );
  if (existingItem) {
    existingItem.quantity = Math.min(20, existingItem.quantity + qty);
    existingItem.line_total = existingItem.quantity * existingItem.unit_price;
  } else {
    room.items.push({
      id: `gi_${crypto.randomBytes(4).toString('hex')}`,
      participant_name: pName,
      added_by_user_id: actor.id,
      restaurant_id: restaurant.id,
      restaurant_name: restaurant.name,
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
  }

  recalc(room);
  await saveGroupOrder(room);
  groupEvents.emit('update', room);
  return room;
}

export async function updateGroupOrderItemQuantity(
  codeRaw: string,
  itemId: string,
  quantity: number,
  actor: UserProfile
): Promise<GroupOrderRoom> {
  const code = normalizeGroupCode(codeRaw);
  const room = await getGroupOrder(code);
  if (!room) throw new Error(`Group order "${code || codeRaw}" was not found.`);
  if (room.status !== 'OPEN') throw new Error('Group order is locked.');

  const idx = room.items.findIndex((i) => i.id === itemId);
  if (idx === -1) throw new Error('Item was not found in this group order.');

  const target = room.items[idx];
  if (room.host_user_id !== actor.id && target.added_by_user_id !== actor.id) {
    throw new Error('FORBIDDEN: Only the host or the participant who added this item can update it.');
  }

  const nextQty = Math.round(quantity);
  if (nextQty <= 0) {
    room.items.splice(idx, 1);
  } else {
    target.quantity = Math.min(20, nextQty);
    target.line_total = target.quantity * target.unit_price;
  }

  recalc(room);
  await saveGroupOrder(room);
  groupEvents.emit('update', room);
  return room;
}

export async function removeItemFromGroupOrder(
  codeRaw: string,
  itemId: string,
  actor: UserProfile
): Promise<GroupOrderRoom> {
  return updateGroupOrderItemQuantity(codeRaw, itemId, 0, actor);
}

export async function setGroupOrderStatus(
  codeRaw: string,
  status: 'OPEN' | 'CLOSED',
  host: UserProfile
): Promise<GroupOrderRoom> {
  const code = normalizeGroupCode(codeRaw);
  const room = await getGroupOrder(code);
  if (!room) throw new Error(`Group order "${code || codeRaw}" was not found.`);
  if (room.host_user_id !== host.id) {
    throw new Error('FORBIDDEN: Only the group order host can lock or reopen this room.');
  }
  if (room.status === 'CHECKED_OUT') {
    throw new Error('This group order has already been loaded into checkout.');
  }
  room.status = status;
  recalc(room);
  await saveGroupOrder(room);
  groupEvents.emit('update', room);
  return room;
}

export async function deleteGroupOrderRoom(codeRaw: string, host: UserProfile): Promise<void> {
  const code = normalizeGroupCode(codeRaw);
  const room = await getGroupOrder(code);
  if (!room) throw new Error(`Group order "${code || codeRaw}" was not found.`);
  if (room.host_user_id !== host.id) {
    throw new Error('FORBIDDEN: Only the group order host can delete this room.');
  }
  await deleteGroupOrder(code);
}

export async function importGroupOrderToHostCart(host: UserProfile, codeRaw: string) {
  const code = normalizeGroupCode(codeRaw);
  const room = await getGroupOrder(code);
  if (!room) throw new Error(`Group order "${code || codeRaw}" was not found.`);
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
    const rest = restaurantsById.get(dish.restaurant_id);
    if (!rest || !rest.is_open) {
      skipped.push(`${dish.name} (${rest?.name ?? dish.restaurant_id} is closed)`);
      continue;
    }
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

export async function listHostGroupOrders(userId: string): Promise<GroupOrderRoom[]> {
  return getUserGroupOrders(userId);
}
