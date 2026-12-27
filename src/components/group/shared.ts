import type { DishView, GroupOrderItem, GroupOrderRoom } from '../../shared/types';

export const FREE_DELIVERY_THRESHOLD = 499;

export function normalizeClientGroupCode(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const urlMatch = trimmed.match(/[?&]group=([A-Za-z0-9-]+)/i);
  const extracted = (urlMatch ? urlMatch[1] : trimmed).toUpperCase().replace(/[^A-Z0-9-]/g, '');
  if (/^[A-F0-9]{6}$/.test(extracted)) {
    return `GRP-${extracted}`;
  }
  return extracted;
}

export function buildGroupShareUrl(code: string): string {
  const origin =
    typeof window !== 'undefined'
      ? window.location.origin
      : 'https://twiggy-genie-seven-vert.vercel.app';
  return `${origin}/?group=${encodeURIComponent(code)}`;
}

export function buildInviteMessage(room: GroupOrderRoom): string {
  const link = buildGroupShareUrl(room.code);
  const multi = room.allow_multiple_restaurants ?? true;
  const spotLine = multi
    ? `any open restaurant in ${room.city} (starting from ${room.restaurant_name})`
    : `${room.restaurant_name} (${room.city})`;
  const noteLine = room.note ? `\nNote: ${room.note}` : '';
  return `Join my Twiggy Genie group order — pick dishes from ${spotLine}!${noteLine}\nRoom code: ${room.code}\nAdd your dishes here: ${link}`;
}

export function checkDishSafetyForParticipant(
  dish: DishView,
  diet: string,
  allergens: string[]
): { safe: boolean; reason?: string } {
  if (diet === 'jain' && (!dish.jain_friendly || dish.veg_type !== 'veg')) {
    return { safe: false, reason: 'Not Jain-friendly' };
  }
  if (diet === 'veg' && dish.veg_type !== 'veg') {
    return { safe: false, reason: `Not vegetarian (${dish.veg_type})` };
  }
  if (diet === 'eggetarian' && dish.veg_type === 'nonveg') {
    return { safe: false, reason: 'Contains meat/seafood' };
  }
  if (allergens.length > 0) {
    const blocked = dish.allergens.filter((a) => allergens.includes(a));
    if (blocked.length > 0) {
      return {
        safe: false,
        reason: `Contains ${blocked.join(', ').replace(/_/g, ' ')}`,
      };
    }
  }
  return { safe: true };
}

export function groupItemsByParticipant(
  items: GroupOrderItem[]
): Array<{ name: string; items: GroupOrderItem[]; subtotal: number; count: number }> {
  const map = new Map<
    string,
    { name: string; items: GroupOrderItem[]; subtotal: number; count: number }
  >();
  for (const item of items) {
    const key = item.participant_name.toLowerCase();
    let group = map.get(key);
    if (!group) {
      group = { name: item.participant_name, items: [], subtotal: 0, count: 0 };
      map.set(key, group);
    }
    group.items.push(item);
    group.subtotal += item.line_total;
    group.count += item.quantity;
  }
  return Array.from(map.values());
}

export function groupItemsByRestaurant(
  items: GroupOrderItem[],
  fallbackRestaurantId: string,
  fallbackRestaurantName: string
): Array<{
  restaurant_id: string;
  restaurant_name: string;
  items: GroupOrderItem[];
  subtotal: number;
  count: number;
}> {
  const map = new Map<
    string,
    {
      restaurant_id: string;
      restaurant_name: string;
      items: GroupOrderItem[];
      subtotal: number;
      count: number;
    }
  >();
  for (const item of items) {
    const rId = item.restaurant_id ?? fallbackRestaurantId;
    const rName = item.restaurant_name ?? fallbackRestaurantName;
    let group = map.get(rId);
    if (!group) {
      group = { restaurant_id: rId, restaurant_name: rName, items: [], subtotal: 0, count: 0 };
      map.set(rId, group);
    }
    group.items.push(item);
    group.subtotal += item.line_total;
    group.count += item.quantity;
  }
  return Array.from(map.values());
}

export function countUniqueRestaurants(
  items: GroupOrderItem[],
  fallbackRestaurantId: string
): number {
  if (items.length === 0) return 0;
  return new Set(items.map((i) => i.restaurant_id ?? fallbackRestaurantId)).size;
}

export function estimateGroupFees(subtotal: number): {
  deliveryFee: number;
  taxes: number;
  total: number;
  freeDeliveryRemaining: number;
  freeDeliveryPct: number;
} {
  if (subtotal <= 0) {
    return {
      deliveryFee: 0,
      taxes: 0,
      total: 0,
      freeDeliveryRemaining: FREE_DELIVERY_THRESHOLD,
      freeDeliveryPct: 0,
    };
  }
  const deliveryFee = subtotal >= FREE_DELIVERY_THRESHOLD ? 0 : 29;
  const taxes = Math.round(subtotal * 0.05);
  return {
    deliveryFee,
    taxes,
    total: subtotal + deliveryFee + taxes,
    freeDeliveryRemaining: Math.max(0, FREE_DELIVERY_THRESHOLD - subtotal),
    freeDeliveryPct: Math.min(100, Math.round((subtotal / FREE_DELIVERY_THRESHOLD) * 100)),
  };
}

export function buildSplitSummaryText(room: GroupOrderRoom): string {
  const byPerson = groupItemsByParticipant(room.items);
  const fees = estimateGroupFees(room.subtotal);
  const spotCount = countUniqueRestaurants(room.items, room.restaurant_id);
  const lines = [
    `Twiggy Genie Split · Room ${room.code} (${spotCount} restaurant${spotCount === 1 ? '' : 's'})`,
    '—',
    ...byPerson.map((p) => {
      const shareRatio = room.subtotal > 0 ? p.subtotal / room.subtotal : 0;
      const withFees = Math.round(p.subtotal + (fees.deliveryFee + fees.taxes) * shareRatio);
      return `${p.name}: ₹${p.subtotal} items (~₹${withFees} incl. share of GST & delivery)`;
    }),
    '—',
    `Items: ₹${room.subtotal} · Delivery: ${fees.deliveryFee === 0 ? 'Free' : `₹${fees.deliveryFee}`} · GST: ₹${fees.taxes}`,
    `Total: ₹${fees.total}`,
  ];
  return lines.join('\n');
}

export function statusMeta(status: GroupOrderRoom['status']): {
  label: string;
  classes: string;
} {
  if (status === 'OPEN') {
    return { label: 'Open', classes: 'bg-green-50 text-green-800 border-green-200' };
  }
  if (status === 'CLOSED') {
    return { label: 'Locked', classes: 'bg-amber-50 text-amber-900 border-amber-200' };
  }
  return { label: 'Checked out', classes: 'bg-stone-100 text-stone-700 border-stone-200' };
}
