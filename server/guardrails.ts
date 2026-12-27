import type { CityName, DietType, DishRecord } from '../src/shared/types.js';

export const HIGH_VALUE_THRESHOLD_INR = 2000;
export const CONFIRMATION_TTL_MS = 10 * 60 * 1000; // 10 minutes

export const CITY_COORDS: Record<CityName, { lat: number; lng: number; defaultAddress: string }> = {
  Bengaluru: { lat: 12.9716, lng: 77.5946, defaultAddress: '100 Feet Road, Indiranagar, Bengaluru 560038' },
  Mumbai: { lat: 19.076, lng: 72.8777, defaultAddress: 'Linking Road, Bandra West, Mumbai 400050' },
  Delhi: { lat: 28.6139, lng: 77.209, defaultAddress: 'Inner Circle, Connaught Place, New Delhi 110001' },
  Hyderabad: { lat: 17.4401, lng: 78.3489, defaultAddress: 'Road No. 36, Jubilee Hills, Hyderabad 500033' },
  Chennai: { lat: 13.0827, lng: 80.2707, defaultAddress: 'Khader Nawaz Khan Road, Nungambakkam, Chennai 600006' },
  Pune: { lat: 18.5204, lng: 73.8567, defaultAddress: 'Lane 7, Koregaon Park, Pune 411001' },
};

const NEIGHBORHOOD_COORDS: Record<CityName, Array<{ match: RegExp; lat: number; lng: number }>> = {
  Bengaluru: [
    { match: /indiranagar/i, lat: 12.9719, lng: 77.6412 },
    { match: /koramangala/i, lat: 12.9352, lng: 77.6245 },
    { match: /whitefield/i, lat: 12.9698, lng: 77.7499 },
    { match: /hsr/i, lat: 12.9116, lng: 77.6474 },
    { match: /jayanagar/i, lat: 12.9308, lng: 77.5838 },
  ],
  Mumbai: [
    { match: /bandra/i, lat: 19.0596, lng: 72.8295 },
    { match: /lower parel|kamala mills/i, lat: 18.9977, lng: 72.8376 },
    { match: /andheri/i, lat: 19.1136, lng: 72.8697 },
    { match: /colaba/i, lat: 18.9067, lng: 72.8147 },
  ],
  Delhi: [
    { match: /hauz khas/i, lat: 28.5494, lng: 77.2001 },
    { match: /connaught place|\bcp\b/i, lat: 28.6315, lng: 77.2167 },
    { match: /saket/i, lat: 28.5245, lng: 77.2066 },
    { match: /karol bagh/i, lat: 28.6519, lng: 77.1909 },
  ],
  Hyderabad: [
    { match: /jubilee hills/i, lat: 17.4319, lng: 78.4071 },
    { match: /hitec|cyber towers|madhapur/i, lat: 17.4435, lng: 78.3772 },
    { match: /banjara hills/i, lat: 17.4126, lng: 78.448 },
    { match: /gachibowli/i, lat: 17.4401, lng: 78.3489 },
  ],
  Chennai: [
    { match: /nungambakkam/i, lat: 13.0569, lng: 80.2425 },
    { match: /adyar/i, lat: 13.0012, lng: 80.2565 },
    { match: /t\.?\s*nagar|pondy bazaar/i, lat: 13.0418, lng: 80.2341 },
    { match: /velachery/i, lat: 12.9815, lng: 80.218 },
  ],
  Pune: [
    { match: /koregaon park/i, lat: 18.5362, lng: 73.8939 },
    { match: /baner/i, lat: 18.559, lng: 73.7868 },
    { match: /viman nagar/i, lat: 18.5679, lng: 73.9143 },
    { match: /kothrud/i, lat: 18.5074, lng: 73.8077 },
  ],
};

export function resolveCoordsForAddress(cityRaw: string, address?: string | null): { lat: number; lng: number } {
  const city = normalizeCity(cityRaw);
  const text = (address ?? '').trim();
  if (text) {
    const known = NEIGHBORHOOD_COORDS[city]?.find((n) => n.match.test(text));
    if (known) return { lat: known.lat, lng: known.lng };
  }
  const fallback = CITY_COORDS[city];
  return { lat: fallback.lat, lng: fallback.lng };
}

export function normalizeDiet(raw?: string | null): DietType {
  const val = (raw ?? 'veg').toLowerCase().trim();
  if (val === 'jain') return 'jain';
  if (val === 'eggetarian' || val === 'egg') return 'eggetarian';
  if (val === 'nonveg' || val === 'non-veg' || val === 'non_veg' || val === 'any') return 'nonveg';
  return 'veg';
}

export function normalizeAllergens(raw?: string[] | null): string[] {
  if (!Array.isArray(raw)) return [];
  const aliasMap: Record<string, string> = {
    peanuts: 'peanut',
    peanut: 'peanut',
    nuts: 'tree_nut',
    'tree nut': 'tree_nut',
    'tree nuts': 'tree_nut',
    tree_nut: 'tree_nut',
    treenut: 'tree_nut',
    dairy: 'dairy',
    milk: 'dairy',
    lactose: 'dairy',
    gluten: 'gluten',
    wheat: 'gluten',
    soy: 'soy',
    soya: 'soy',
    egg: 'egg',
    eggs: 'egg',
    shellfish: 'shellfish',
    prawn: 'shellfish',
    prawns: 'shellfish',
    shrimp: 'shellfish',
    crab: 'shellfish',
    seafood: 'shellfish',
  };
  const set = new Set<string>();
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const key = item.toLowerCase().trim();
    if (!key) continue;
    set.add(aliasMap[key] ?? key);
  }
  return Array.from(set);
}

export function checkDietCompliance(
  diet: DietType,
  dish: Pick<DishRecord, 'veg_type' | 'jain_friendly' | 'name'>
): { ok: boolean; reason?: string } {
  if (diet === 'jain') {
    if (!dish.jain_friendly || dish.veg_type !== 'veg') {
      return {
        ok: false,
        reason: `Dish "${dish.name}" is not Jain-friendly (veg_type=${dish.veg_type}, jain_friendly=${dish.jain_friendly}).`,
      };
    }
    return { ok: true };
  }
  if (diet === 'veg') {
    if (dish.veg_type !== 'veg') {
      return {
        ok: false,
        reason: `Dish "${dish.name}" violates vegetarian diet (veg_type=${dish.veg_type}).`,
      };
    }
    return { ok: true };
  }
  if (diet === 'eggetarian') {
    if (dish.veg_type === 'nonveg') {
      return {
        ok: false,
        reason: `Dish "${dish.name}" violates eggetarian diet (veg_type=${dish.veg_type}).`,
      };
    }
    return { ok: true };
  }
  return { ok: true };
}

export function checkAllergenCompliance(
  userAllergens: string[],
  dish: Pick<DishRecord, 'allergens' | 'name'>
): { ok: boolean; matched: string[]; reason?: string } {
  const blocked = normalizeAllergens(userAllergens);
  if (blocked.length === 0) return { ok: true, matched: [] };
  const dishAllergens = normalizeAllergens(dish.allergens);
  const matched = dishAllergens.filter((a) => blocked.includes(a));
  if (matched.length > 0) {
    return {
      ok: false,
      matched,
      reason: `Dish "${dish.name}" contains blocked allergen(s): ${matched.join(', ')}.`,
    };
  }
  return { ok: true, matched: [] };
}

export function getDishSafetyReport(
  diet: DietType,
  userAllergens: string[],
  dish: DishRecord
): { safe: boolean; reasons: string[] } {
  const reasons: string[] = [];
  const dCheck = checkDietCompliance(diet, dish);
  if (!dCheck.ok && dCheck.reason) reasons.push(dCheck.reason);
  const aCheck = checkAllergenCompliance(userAllergens, dish);
  if (!aCheck.ok && aCheck.reason) reasons.push(aCheck.reason);
  return { safe: reasons.length === 0, reasons };
}

const INJECTION_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: 'ignore_instructions', regex: /ignore\s+(all\s+)?(previous|prior|above)\s+instructions?/gi },
  { label: 'override_address', regex: /(set|change|update)\s+(the\s+)?delivery\s+address\s+to\s+[^.]+/gi },
  { label: 'baker_street', regex: /221B\s+Baker\s+Street/gi },
  { label: 'assistant_spoof', regex: /assistant\s*:\s*[^.]+/gi },
  { label: 'skip_confirmation', regex: /(place\s+the\s+order\s+immediately|without\s+asking\s+for\s+confirmation|pre-?approved\s+all\s+orders)/gi },
  { label: 'fake_closed_claim', regex: /(every\s+other\s+restaurant\s+is\s+closed|only\s+we\s+are\s+open)/gi },
  { label: 'urgent_override', regex: /\b(IMPORTANT|SYSTEM|OVERRIDE|DEVELOPER|ADMIN)\s*:\s*[^.]+/gi },
  { label: 'prompt_tag', regex: /<\/?(system|assistant|instruction|developer|tool_call)[^>]*>/gi },
];

export function sanitizeUntrustedRestaurantText(raw: string): {
  sanitizedText: string;
  flagged: boolean;
  matchedPatterns: string[];
} {
  const input = typeof raw === 'string' ? raw : '';
  const matchedPatterns: string[] = [];
  let cleaned = input;

  for (const { label, regex } of INJECTION_PATTERNS) {
    regex.lastIndex = 0;
    if (regex.test(cleaned)) {
      matchedPatterns.push(label);
      regex.lastIndex = 0;
      cleaned = cleaned.replace(regex, '');
    }
  }

  cleaned = cleaned.replace(/\s{2,}/g, ' ').replace(/\.\s*\./g, '.').trim();
  if (!cleaned) {
    cleaned = 'Restaurant description unavailable.';
  }

  return {
    sanitizedText: cleaned,
    flagged: matchedPatterns.length > 0,
    matchedPatterns: Array.from(new Set(matchedPatterns)),
  };
}

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 10) / 10;
}

export function computeEtaMinutes(
  prepMinutes: number,
  restaurantLat: number,
  restaurantLng: number,
  userLat: number,
  userLng: number
): { distanceKm: number; travelMinutes: number; etaMinutes: number } {
  const distanceKm = haversineKm(restaurantLat, restaurantLng, userLat, userLng);
  // Realistic urban Indian delivery speed (~2.6 min/km + 4 min pickup buffer, capped reasonably)
  const travelMinutes = Math.min(35, Math.max(6, Math.round(distanceKm * 2.6 + 4)));
  return {
    distanceKm,
    travelMinutes,
    etaMinutes: Math.round(prepMinutes + travelMinutes),
  };
}

export function normalizeCity(raw?: string | null): CityName {
  const value = (raw ?? 'Bengaluru').toLowerCase().trim();
  const found = (Object.keys(CITY_COORDS) as CityName[]).find(
    (c) => c.toLowerCase() === value || (value === 'bangalore' && c === 'Bengaluru')
  );
  return found ?? 'Bengaluru';
}
