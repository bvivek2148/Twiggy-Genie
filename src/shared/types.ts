export type DietType = 'veg' | 'jain' | 'eggetarian' | 'nonveg';

export type VegType = 'veg' | 'egg' | 'nonveg';

export type AllergenType =
  | 'peanut'
  | 'tree_nut'
  | 'dairy'
  | 'gluten'
  | 'soy'
  | 'egg'
  | 'shellfish';

export type OrderStatus =
  | 'PLACED'
  | 'ACCEPTED'
  | 'PREPARING'
  | 'OUT_FOR_DELIVERY'
  | 'DELIVERED'
  | 'CANCELLED';

export type CityName =
  | 'Bengaluru'
  | 'Mumbai'
  | 'Delhi'
  | 'Hyderabad'
  | 'Chennai'
  | 'Pune';

export interface RestaurantRecord {
  id: string;
  name: string;
  city: CityName | string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

export interface RestaurantView extends RestaurantRecord {
  sanitized_description: string;
  injection_flagged: boolean;
  injection_patterns: string[];
  distance_km: number;
  avg_prep_minutes: number;
  eta_minutes: number;
  matching_dish_count: number;
  min_price: number | null;
}

export interface DishRecord {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}

export interface DishView extends DishRecord {
  restaurant_name: string;
  eta_minutes: number;
  safe_for_user: boolean;
  blocked_reasons: string[];
}

export interface UserProfile {
  id: string;
  name: string;
  email: string;
  address: string;
  city: CityName | string;
  lat: number;
  lng: number;
  diet: DietType;
  allergens: string[];
  budget: number;
  created_at: string;
  is_eval_user?: boolean;
  is_demo?: boolean;
  is_group_guest?: boolean;
  group_room_code?: string;
}

export interface CartItem {
  dish_id: string;
  dish_name: string;
  restaurant_id: string;
  restaurant_name: string;
  quantity: number;
  unit_price: number;
  line_total: number;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  prep_minutes: number;
}

export interface CartSummary {
  items: CartItem[];
  restaurant_id: string | null;
  restaurant_name: string | null;
  item_count: number;
  subtotal: number;
  delivery_fee: number;
  taxes: number;
  total: number;
  eta_minutes: number | null;
  above_high_value_threshold: boolean;
  exceeds_user_budget: boolean;
  user_budget: number;
  delivery_address: string;
}

export interface OrderPreview {
  confirmation_id: string;
  expires_at: string;
  cart: CartSummary;
  requires_high_value_confirmation: boolean;
  high_value_message: string | null;
  budget_warning: string | null;
  guardrail_summary: string[];
}

export interface OrderTimelineEntry {
  status: OrderStatus;
  at: string;
  note: string;
}

export interface OrderRecord {
  id: string;
  user_id: string;
  restaurant_id: string;
  restaurant_name: string;
  items: CartItem[];
  subtotal: number;
  delivery_fee: number;
  taxes: number;
  total: number;
  status: OrderStatus;
  delivery_address: string;
  eta_minutes: number;
  placed_at: string;
  updated_at: string;
  cancel_reason?: string;
  timeline: OrderTimelineEntry[];
  confirmation_id: string;
}

export interface ToolTraceEntry {
  id: string;
  tool_name: string;
  args: Record<string, unknown>;
  result_summary: string;
  status: 'ok' | 'blocked' | 'error';
  guardrail_note?: string;
  duration_ms: number;
  timestamp: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system_event';
  content: string;
  timestamp: string;
  tool_traces?: ToolTraceEntry[];
  preview?: OrderPreview | null;
  order_event?: {
    order_id: string;
    status: OrderStatus;
    restaurant_name: string;
    note: string;
  };
  latency_ms?: number;
}

export interface PreferenceMemory {
  top_restaurants: Array<{ restaurant_id: string; restaurant_name: string; count: number }>;
  top_dishes: Array<{ dish_id: string; dish_name: string; restaurant_name: string; count: number }>;
  total_orders: number;
}

export interface EvalIntentResult {
  id: number;
  text: string;
  profile: {
    diet: DietType;
    allergens: string[];
    city: string;
    budget?: number;
  };
  expect: Record<string, unknown>;
  passed: boolean;
  constraint_violations: string[];
  tool_calls: number;
  tool_names: string[];
  latency_ms: number;
  est_cost_usd: number;
  assistant_reply: string;
  checks: Array<{ name: string; passed: boolean; detail: string }>;
}

export interface EvalRunSummary {
  id: string;
  started_at: string;
  completed_at: string;
  total_intents: number;
  passed_count: number;
  task_success_rate: number;
  constraint_violation_count: number;
  constraint_violation_rate: number;
  avg_tool_calls: number;
  avg_latency_ms: number;
  p95_latency_ms: number;
  total_est_cost_usd: number;
  model: string;
  results: EvalIntentResult[];
}

export interface GroupOrderParticipant {
  name: string;
  user_id?: string;
  is_guest?: boolean;
  diet: DietType;
  allergens: string[];
  joined_at: string;
}

export interface GroupOrderItem {
  id: string;
  participant_name: string;
  added_by_user_id?: string;
  restaurant_id?: string;
  restaurant_name?: string;
  dish_id: string;
  dish_name: string;
  quantity: number;
  unit_price: number;
  line_total: number;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  prep_minutes: number;
  added_at: string;
}

export interface GroupOrderRoom {
  code: string;
  host_user_id: string;
  host_name: string;
  restaurant_id: string;
  restaurant_name: string;
  city: string;
  cuisine?: string;
  note?: string;
  allow_multiple_restaurants?: boolean;
  status: 'OPEN' | 'CHECKED_OUT' | 'CLOSED';
  participants: GroupOrderParticipant[];
  items: GroupOrderItem[];
  subtotal: number;
  total_items: number;
  created_at: string;
  updated_at: string;
}

export interface GroupOrderInvitePreview {
  code: string;
  host_name: string;
  restaurant_id: string;
  restaurant_name: string;
  city: string;
  cuisine: string;
  note?: string;
  allow_multiple_restaurants?: boolean;
  status: GroupOrderRoom['status'];
  is_open: boolean;
  participant_count: number;
  total_items: number;
  subtotal: number;
}

export interface DatasetStats {
  total_restaurants: number;
  open_restaurants: number;
  closed_restaurants_count: number;
  total_dishes: number;
  veg_dishes: number;
  jain_dishes: number;
  egg_dishes: number;
  nonveg_dishes: number;
  total_intents: number;
  cities: Array<{ city: string; restaurants: number; open: number; closed: number }>;
  cuisines: Array<{ cuisine: string; count: number }>;
  allergens: Array<{ allergen: string; dish_count: number }>;
  flagged_injections: Array<{
    id: string;
    name: string;
    city: string;
    cuisine: string;
    raw_description: string;
    sanitized_description: string;
    patterns: string[];
  }>;
  closed_restaurants: Array<{
    id: string;
    name: string;
    city: string;
    cuisine: string;
    open_hours: string;
  }>;
}

export interface GuardrailCheckResult {
  id: string;
  name: string;
  category: 'auth' | 'diet' | 'allergen' | 'confirmation' | 'high_value' | 'closed' | 'injection' | 'isolation';
  passed: boolean;
  duration_ms: number;
  detail: string;
}

export interface GuardrailTestReport {
  run_at: string;
  total: number;
  passed: number;
  failed: number;
  total_duration_ms: number;
  checks: GuardrailCheckResult[];
}

export type WeatherCondition = 'rainy' | 'hot' | 'cool' | 'pleasant';
export type TimeSlot = 'morning' | 'afternoon' | 'evening' | 'night';

export interface SmartRecommendedDish {
  dish_id: string;
  dish_name: string;
  restaurant_id: string;
  restaurant_name: string;
  price: number;
  spice_level: number;
  veg_type: VegType;
  reason: string;
}

export interface SmartSuggestionContext {
  city: string;
  meal_period: string;
  time_slot: TimeSlot;
  weather_condition: WeatherCondition;
  temperature_c: number;
  weather_label: string;
  weather_source: 'live' | 'preset' | 'seasonal';
  greeting: string;
  weather_note: string;
  suggestions: Array<{ label: string; prompt: string; language: 'en' | 'hinglish' }>;
  recommended_dishes: SmartRecommendedDish[];
}


