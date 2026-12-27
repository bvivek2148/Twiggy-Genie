import type { DishView, GroupOrderItem, GroupOrderRoom } from '../../shared/types';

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
  const noteLine = room.note ? `\nNote: ${room.note}` : '';
  return `Join my Twiggy Genie group order from ${room.restaurant_name} (${room.city})!${noteLine}\nRoom code: ${room.code}\nAdd your dishes here: ${link}`;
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

export function estimateGroupFees(subtotal: number): {
  deliveryFee: number;
  taxes: number;
  total: number;
} {
  if (subtotal <= 0) return { deliveryFee: 0, taxes: 0, total: 0 };
  const deliveryFee = subtotal >= 499 ? 0 : 29;
  const taxes = Math.round(subtotal * 0.05);
  return { deliveryFee, taxes, total: subtotal + deliveryFee + taxes };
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
