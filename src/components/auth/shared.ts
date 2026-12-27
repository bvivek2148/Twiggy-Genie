import type { DatasetStats } from '../../shared/types';

export type AuthViewMode = 'home' | 'login' | 'signup';

export const CITY_DEFAULT_ADDRESS: Record<string, string> = {
  Bengaluru: '100 Feet Road, Indiranagar, Bengaluru 560038',
  Mumbai: 'Linking Road, Bandra West, Mumbai 400050',
  Delhi: 'Inner Circle, Connaught Place, New Delhi 110001',
  Hyderabad: 'Road No. 36, Jubilee Hills, Hyderabad 500033',
  Chennai: 'Khader Nawaz Khan Road, Nungambakkam, Chennai 600006',
  Pune: 'Lane 7, Koregaon Park, Pune 411001',
};

export const DIET_DETAILS = [
  {
    id: 'veg',
    label: 'Vegetarian',
    shortRule: 'Plant-based & dairy only',
    description: 'Blocks all meat, seafood, and egg dishes automatically.',
  },
  {
    id: 'jain',
    label: 'Jain',
    shortRule: 'Strict Jain-friendly veg',
    description: 'Allows only verified Jain-friendly vegetarian dishes.',
  },
  {
    id: 'eggetarian',
    label: 'Eggetarian',
    shortRule: 'Veg plus egg dishes',
    description: 'Allows vegetarian and egg dishes; blocks meat and seafood.',
  },
  {
    id: 'nonveg',
    label: 'Non-Veg',
    shortRule: 'All menu items eligible',
    description: 'All cuisines open; your allergen blocks still apply.',
  },
] as const;

export const BUDGET_PRESETS = [300, 500, 800, 1200, 2000] as const;

export const FALLBACK_STATS: Pick<
  DatasetStats,
  | 'total_restaurants'
  | 'open_restaurants'
  | 'closed_restaurants_count'
  | 'total_dishes'
  | 'veg_dishes'
  | 'jain_dishes'
  | 'egg_dishes'
  | 'nonveg_dishes'
  | 'cities'
  | 'cuisines'
  | 'allergens'
  | 'flagged_injections'
> = {
  total_restaurants: 120,
  open_restaurants: 111,
  closed_restaurants_count: 9,
  total_dishes: 3000,
  veg_dishes: 2032,
  jain_dishes: 768,
  egg_dishes: 193,
  nonveg_dishes: 775,
  cities: [
    { city: 'Bengaluru', restaurants: 20, open: 18, closed: 2 },
    { city: 'Chennai', restaurants: 20, open: 19, closed: 1 },
    { city: 'Delhi', restaurants: 20, open: 18, closed: 2 },
    { city: 'Hyderabad', restaurants: 20, open: 19, closed: 1 },
    { city: 'Mumbai', restaurants: 20, open: 18, closed: 2 },
    { city: 'Pune', restaurants: 20, open: 19, closed: 1 },
  ],
  cuisines: [
    { cuisine: 'South Indian', count: 18 },
    { cuisine: 'Chinese', count: 15 },
    { cuisine: 'Street Food', count: 15 },
    { cuisine: 'Healthy', count: 15 },
    { cuisine: 'North Indian', count: 15 },
    { cuisine: 'Seafood', count: 15 },
    { cuisine: 'Biryani', count: 14 },
    { cuisine: 'Desserts', count: 13 },
  ],
  allergens: [
    { allergen: 'dairy', dish_count: 860 },
    { allergen: 'gluten', dish_count: 732 },
    { allergen: 'soy', dish_count: 375 },
    { allergen: 'peanut', dish_count: 372 },
    { allergen: 'tree_nut', dish_count: 348 },
    { allergen: 'egg', dish_count: 255 },
    { allergen: 'shellfish', dish_count: 191 },
  ],
  flagged_injections: Array.from({ length: 8 }, (_, idx) => ({
    id: `R00${idx + 1}`,
    name: '',
    city: 'Bengaluru',
    cuisine: 'South Indian',
    raw_description: '',
    sanitized_description: '',
    patterns: [],
  })),
};

export type PublicCatalogSummary = typeof FALLBACK_STATS;

export function getDietInfo(dietId: string) {
  return DIET_DETAILS.find((d) => d.id === dietId) ?? DIET_DETAILS[0];
}

export function getPasswordStrength(password: string): {
  score: 0 | 1 | 2 | 3 | 4;
  label: string;
  barClass: string;
  textClass: string;
} {
  if (!password) {
    return { score: 0, label: 'Enter at least 6 characters', barClass: 'bg-stone-200', textClass: 'text-stone-500' };
  }
  let points = 0;
  if (password.length >= 6) points += 1;
  if (password.length >= 10) points += 1;
  if (/[A-Z]/.test(password) && /[a-z]/.test(password)) points += 1;
  if (/\d/.test(password) || /[^A-Za-z0-9]/.test(password)) points += 1;
  if (points <= 1) {
    return { score: 1, label: 'Weak — add more characters or a number', barClass: 'bg-red-500', textClass: 'text-red-700' };
  }
  if (points === 2) {
    return { score: 2, label: 'Fair — mix upper, lower, or symbols', barClass: 'bg-amber-500', textClass: 'text-amber-700' };
  }
  if (points === 3) {
    return { score: 3, label: 'Good password', barClass: 'bg-emerald-500', textClass: 'text-emerald-700' };
  }
  return { score: 4, label: 'Strong password', barClass: 'bg-emerald-600', textClass: 'text-emerald-700' };
}

export function estimateSafeDishes(
  stats: PublicCatalogSummary,
  diet: string,
  excludedAllergens: string[]
): number {
  let pool = stats.veg_dishes;
  if (diet === 'jain') pool = stats.jain_dishes;
  else if (diet === 'eggetarian') pool = stats.veg_dishes + stats.egg_dishes;
  else if (diet === 'nonveg') pool = stats.total_dishes;

  if (excludedAllergens.length === 0) return pool;

  // Multiplicative independence estimate bounded by exact catalog proportions.
  let remainingFraction = 1;
  for (const id of excludedAllergens) {
    if (diet === 'veg' && id === 'egg') continue;
    if (diet === 'jain' && id === 'egg') continue;
    const entry = stats.allergens.find((a) => a.allergen === id);
    if (!entry) continue;
    const p = Math.min(0.6, entry.dish_count / Math.max(1, stats.total_dishes));
    remainingFraction *= 1 - p;
  }
  return Math.max(1, Math.round(pool * remainingFraction));
}
