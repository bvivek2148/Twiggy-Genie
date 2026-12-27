export const HERO_SPREAD_IMAGE = '/src/assets/images/hero_indian_spread_1798286818856.jpg';

const CUISINE_IMAGE_MAP: Record<string, string> = {
  'South Indian': '/src/assets/images/cuisine_south_indian_1798286820974.jpg',
  Biryani: '/src/assets/images/cuisine_biryani_1798286819931.jpg',
  'North Indian': '/src/assets/images/cuisine_north_indian_1798286820253.jpg',
  Healthy: '/src/assets/images/cuisine_healthy_bowl_1798295916949.jpg',
  Chinese: '/src/assets/images/cuisine_chinese_noodles_1798295916469.jpg',
  Seafood: '/src/assets/images/cuisine_seafood_curry_1798295916411.jpg',
  Desserts: '/src/assets/images/cuisine_desserts_chaat_1798286821086.jpg',
  'Street Food': '/src/assets/images/cuisine_desserts_chaat_1798286821086.jpg',
};

export function getCuisineImage(cuisine: string): string {
  return CUISINE_IMAGE_MAP[cuisine] ?? HERO_SPREAD_IMAGE;
}

export const ALL_CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'] as const;
export const ALL_CUISINES = [
  'South Indian',
  'North Indian',
  'Biryani',
  'Chinese',
  'Street Food',
  'Healthy',
  'Desserts',
  'Seafood',
] as const;
export const ALL_ALLERGENS = [
  { id: 'peanut', label: 'Peanut' },
  { id: 'tree_nut', label: 'Tree Nut' },
  { id: 'dairy', label: 'Dairy' },
  { id: 'gluten', label: 'Gluten' },
  { id: 'soy', label: 'Soy' },
  { id: 'egg', label: 'Egg' },
  { id: 'shellfish', label: 'Shellfish' },
] as const;
export const ALL_DIETS = [
  { id: 'veg', label: 'Vegetarian' },
  { id: 'jain', label: 'Jain' },
  { id: 'eggetarian', label: 'Eggetarian' },
  { id: 'nonveg', label: 'Non-Veg' },
] as const;
