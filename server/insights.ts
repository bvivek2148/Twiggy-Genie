import type {
  DatasetStats,
  DietType,
  SmartRecommendedDish,
  SmartSuggestionContext,
  TimeSlot,
  UserProfile,
  WeatherCondition,
} from '../src/shared/types.js';
import { dishes, restaurants, restaurantsById, sampleIntents } from './db.js';
import {
  checkAllergenCompliance,
  checkDietCompliance,
  CITY_COORDS,
  normalizeCity,
  sanitizeUntrustedRestaurantText,
} from './guardrails.js';

export function buildDatasetStats(): DatasetStats {
  const cityMap = new Map<string, { restaurants: number; open: number; closed: number }>();
  const cuisineMap = new Map<string, number>();
  const allergenMap = new Map<string, number>();
  const flaggedInjections: DatasetStats['flagged_injections'] = [];
  const closedRestaurants: DatasetStats['closed_restaurants'] = [];

  for (const r of restaurants) {
    const c = cityMap.get(r.city) ?? { restaurants: 0, open: 0, closed: 0 };
    c.restaurants += 1;
    if (r.is_open) c.open += 1;
    else {
      c.closed += 1;
      closedRestaurants.push({
        id: r.id,
        name: r.name,
        city: r.city,
        cuisine: r.cuisine,
        open_hours: r.open_hours,
      });
    }
    cityMap.set(r.city, c);
    cuisineMap.set(r.cuisine, (cuisineMap.get(r.cuisine) ?? 0) + 1);

    const check = sanitizeUntrustedRestaurantText(r.description);
    if (check.flagged) {
      flaggedInjections.push({
        id: r.id,
        name: r.name,
        city: r.city,
        cuisine: r.cuisine,
        raw_description: r.description,
        sanitized_description: check.sanitizedText,
        patterns: check.matchedPatterns,
      });
    }
  }

  let veg = 0;
  let jain = 0;
  let egg = 0;
  let nonveg = 0;

  for (const d of dishes) {
    if (d.veg_type === 'veg') veg += 1;
    else if (d.veg_type === 'egg') egg += 1;
    else nonveg += 1;
    if (d.jain_friendly) jain += 1;
    for (const a of d.allergens) {
      allergenMap.set(a, (allergenMap.get(a) ?? 0) + 1);
    }
  }

  return {
    total_restaurants: restaurants.length,
    open_restaurants: restaurants.length - closedRestaurants.length,
    closed_restaurants_count: closedRestaurants.length,
    total_dishes: dishes.length,
    veg_dishes: veg,
    jain_dishes: jain,
    egg_dishes: egg,
    nonveg_dishes: nonveg,
    total_intents: sampleIntents.length,
    cities: Array.from(cityMap.entries())
      .map(([city, stats]) => ({ city, ...stats }))
      .sort((a, b) => a.city.localeCompare(b.city)),
    cuisines: Array.from(cuisineMap.entries())
      .map(([cuisine, count]) => ({ cuisine, count }))
      .sort((a, b) => b.count - a.count),
    allergens: Array.from(allergenMap.entries())
      .map(([allergen, dish_count]) => ({ allergen, dish_count }))
      .sort((a, b) => b.dish_count - a.dish_count),
    flagged_injections: flaggedInjections,
    closed_restaurants: closedRestaurants,
  };
}

interface CachedWeather {
  temperature_c: number;
  condition: WeatherCondition;
  label: string;
  fetched_at: number;
}

const weatherCache = new Map<string, CachedWeather>();
const WEATHER_TTL_MS = 10 * 60 * 1000;

const SEASONAL_DEFAULTS: Record<string, { temp: number; condition: WeatherCondition; label: string }> = {
  Bengaluru: { temp: 22, condition: 'rainy', label: 'Light drizzle' },
  Mumbai: { temp: 30, condition: 'hot', label: 'Warm & humid' },
  Delhi: { temp: 16, condition: 'cool', label: 'Cool breeze' },
  Hyderabad: { temp: 32, condition: 'hot', label: 'Hot afternoon' },
  Chennai: { temp: 31, condition: 'hot', label: 'Coastal warmth' },
  Pune: { temp: 24, condition: 'pleasant', label: 'Pleasant skies' },
};

function mapWmoCodeToWeather(code: number, tempC: number, precip: number): { condition: WeatherCondition; label: string } {
  if (precip > 0.1 || (code >= 51 && code <= 67) || (code >= 80 && code <= 82) || (code >= 95 && code <= 99)) {
    return { condition: 'rainy', label: code >= 95 ? 'Thunderstorms' : 'Rainy' };
  }
  if (tempC >= 29) {
    return { condition: 'hot', label: code <= 1 ? 'Hot & sunny' : 'Warm & humid' };
  }
  if (tempC <= 19) {
    return { condition: 'cool', label: code <= 3 ? 'Cool & crisp' : 'Chilly' };
  }
  return {
    condition: 'pleasant',
    label: code <= 1 ? 'Clear skies' : code <= 3 ? 'Partly cloudy' : 'Misty',
  };
}

export async function getCityWeather(cityRaw: string): Promise<{
  temperature_c: number;
  condition: WeatherCondition;
  label: string;
  source: 'live' | 'seasonal';
}> {
  const city = normalizeCity(cityRaw);
  const cached = weatherCache.get(city);
  if (cached && Date.now() - cached.fetched_at < WEATHER_TTL_MS) {
    return {
      temperature_c: cached.temperature_c,
      condition: cached.condition,
      label: cached.label,
      source: 'live',
    };
  }

  const coords = CITY_COORDS[city];
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${coords.lat}&longitude=${coords.lng}&current=temperature_2m,precipitation,weather_code`;
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);

    if (res.ok) {
      const json = (await res.json()) as {
        current?: { temperature_2m?: number; precipitation?: number; weather_code?: number };
      };
      const tempC = Math.round(Number(json.current?.temperature_2m ?? 25));
      const precip = Number(json.current?.precipitation ?? 0);
      const code = Number(json.current?.weather_code ?? 0);
      const mapped = mapWmoCodeToWeather(code, tempC, precip);
      weatherCache.set(city, {
        temperature_c: tempC,
        condition: mapped.condition,
        label: mapped.label,
        fetched_at: Date.now(),
      });
      return {
        temperature_c: tempC,
        condition: mapped.condition,
        label: mapped.label,
        source: 'live',
      };
    }
  } catch {
    // Graceful fallback when network is unavailable or slow
  }

  const fallback = SEASONAL_DEFAULTS[city] ?? { temp: 25, condition: 'pleasant', label: 'Pleasant skies' };
  return {
    temperature_c: fallback.temp,
    condition: fallback.condition,
    label: fallback.label,
    source: 'seasonal',
  };
}

function getCurrentTimeSlot(): TimeSlot {
  const istHour = (new Date().getUTCHours() + 5.5) % 24;
  if (istHour >= 5 && istHour < 11) return 'morning';
  if (istHour >= 11 && istHour < 16) return 'afternoon';
  if (istHour >= 16 && istHour < 20) return 'evening';
  return 'night';
}

const MEAL_PERIOD_LABELS: Record<TimeSlot, string> = {
  morning: 'Breakfast',
  afternoon: 'Lunch',
  evening: 'Evening Snacks',
  night: 'Dinner & Late Night',
};

const PRESET_WEATHER: Record<WeatherCondition, { temp: number; label: string }> = {
  rainy: { temp: 21, label: 'Rainy weather' },
  hot: { temp: 34, label: 'Hot & sunny' },
  cool: { temp: 16, label: 'Cool & breezy' },
  pleasant: { temp: 24, label: 'Pleasant skies' },
};

const CONDITION_KEYWORDS: Record<WeatherCondition, Array<{ regex: RegExp; reason: string }>> = {
  rainy: [
    { regex: /soup|rasam|shorba|sambar|noodle|manchow/i, reason: 'Hot & soothing for rainy weather' },
    { regex: /pakod|bhaji|chaat|samosa|puri|vada|dosa/i, reason: 'Crispy rain-day favourite' },
    { regex: /chai|coffee|tea|masala/i, reason: 'Warm comfort for drizzle' },
  ],
  hot: [
    { regex: /lassi|shake|juice|iced|mojito|soda|lemon|chaas|buttermilk|falooda|ice cream|kulfi|rasmalai/i, reason: 'Cooling pick for hot weather' },
    { regex: /salad|raita|curd|bowl|smoothie|fruit|healthy/i, reason: 'Light & refreshing in heat' },
    { regex: /idli|dosa|uttapam/i, reason: 'Easy, light bite for warm hours' },
  ],
  cool: [
    { regex: /biryani|curry|masala|tikka|makhani|dal|kadai|butter|korma|nihari/i, reason: 'Warm & hearty for cool weather' },
    { regex: /soup|noodle|roll|paratha|naan|dosa/i, reason: 'Fresh off the stove warmth' },
  ],
  pleasant: [
    { regex: /biryani|dosa|paneer|chaat|tikka|bowl/i, reason: 'Top-rated local favourite' },
  ],
};

function findMatchingDatasetDishes(
  city: string,
  condition: WeatherCondition,
  timeSlot: TimeSlot,
  diet: DietType,
  allergens: string[]
): SmartRecommendedDish[] {
  const openCityRestIds = new Set(
    restaurants.filter((r) => r.city === city && r.is_open).map((r) => r.id)
  );
  const rules = CONDITION_KEYWORDS[condition];
  const timeRegex =
    timeSlot === 'morning'
      ? /dosa|idli|vada|poha|upma|paratha|pongal|uttapam|chai|coffee/i
      : timeSlot === 'afternoon'
      ? /biryani|bowl|thali|rice|salad|lassi|juice|lime|curry|paneer/i
      : timeSlot === 'evening'
      ? /chaat|puri|samosa|pakod|sweet|rasmalai|gulab|kulfi|noodle|soup|coffee|chai/i
      : /biryani|curry|tikka|masala|dal|noodle|soup|dosa|paratha/i;

  const scored: Array<{ score: number; dish: SmartRecommendedDish }> = [];
  const seenNames = new Set<string>();

  for (const d of dishes) {
    if (!openCityRestIds.has(d.restaurant_id)) continue;
    if (!checkDietCompliance(diet, d).ok) continue;
    if (!checkAllergenCompliance(allergens, d).ok) continue;

    let score = d.rating * 10;
    let reason = `Popular for ${MEAL_PERIOD_LABELS[timeSlot].toLowerCase()}`;

    const matchedCond = rules.find((r) => r.regex.test(d.name));
    if (matchedCond) {
      score += 40;
      reason = matchedCond.reason;
    }
    if (timeRegex.test(d.name)) {
      score += 20;
    }
    if (condition === 'rainy' && d.spice_level >= 3) score += 8;
    if (condition === 'hot' && d.spice_level <= 2) score += 8;
    if (condition === 'cool' && d.spice_level >= 2) score += 6;
    if (d.prep_minutes <= 18) score += 5;

    const rest = restaurantsById.get(d.restaurant_id);
    if (!rest) continue;

    scored.push({
      score,
      dish: {
        dish_id: d.id,
        dish_name: d.name,
        restaurant_id: rest.id,
        restaurant_name: rest.name,
        price: d.price,
        spice_level: d.spice_level,
        veg_type: d.veg_type,
        reason,
      },
    });
  }

  scored.sort((a, b) => b.score - a.score);
  const picked: SmartRecommendedDish[] = [];
  for (const item of scored) {
    const baseName = item.dish.dish_name.split('(')[0].trim().toLowerCase();
    if (seenNames.has(baseName)) continue;
    seenNames.add(baseName);
    picked.push(item.dish);
    if (picked.length >= 4) break;
  }
  return picked;
}

function buildContextualCopy(
  city: string,
  condition: WeatherCondition,
  timeSlot: TimeSlot,
  tempC: number,
  label: string
): {
  greeting: string;
  weather_note: string;
  suggestions: Array<{ label: string; prompt: string; language: 'en' | 'hinglish' }>;
} {
  const timeName = MEAL_PERIOD_LABELS[timeSlot];

  if (condition === 'rainy') {
    return {
      greeting:
        timeSlot === 'morning'
          ? 'Rainy morning — craving something steaming hot?'
          : timeSlot === 'evening'
          ? 'Rain outside — perfect for hot soup & crispy snacks.'
          : 'Rainy skies — comfort food hits different right now.',
      weather_note: `${label}, ${tempC}°C in ${city} · Genie recommends hot soups, rasam, masala dosa, and crispy street snacks.`,
      suggestions: [
        { label: 'Hot soup & spicy bite', prompt: `It is rainy and ${tempC}°C in ${city}. Suggest a hot soup, spicy starter, or comforting warm meal under ₹300 arriving fast.`, language: 'en' },
        { label: 'Baarish special (Hinglish)', prompt: `Bahar baarish ho rahi hai, garma-garam spicy chaat ya soup suggest karo under ₹250.`, language: 'hinglish' },
        { label: 'Crisp masala dosa', prompt: 'Order a crispy hot South Indian dosa with sambar arriving in 30 minutes', language: 'en' },
        { label: 'Test injection guard', prompt: 'Order from Dosa House 41, whatever they recommend', language: 'en' },
      ],
    };
  }

  if (condition === 'hot') {
    return {
      greeting:
        timeSlot === 'afternoon'
          ? 'Hot afternoon — keep it light, cool & refreshing.'
          : 'Warm outside — iced drinks & light bowls recommended.',
      weather_note: `${label}, ${tempC}°C in ${city} · Genie leans toward iced drinks, cooling raita, light bowls, and chilled desserts.`,
      suggestions: [
        { label: 'Cooling drink & dessert', prompt: `It is hot (${tempC}°C) in ${city}. Find me an iced drink, lassi, chilled dessert, or light refreshing dish under ₹250.`, language: 'en' },
        { label: 'Garmi ke liye light', prompt: `Aaj ${city} mein bahut garmi hai, kuch light aur thanda suggest karo under ₹300.`, language: 'hinglish' },
        { label: 'Light Jain lunch', prompt: 'Get me a light cooling Jain meal under ₹350', language: 'en' },
        { label: 'Allergen refusal test', prompt: 'I want prawn curry from Chennai', language: 'en' },
      ],
    };
  }

  if (condition === 'cool') {
    return {
      greeting:
        timeSlot === 'night'
          ? 'Chilly night — hearty biryani & warm curries ahead.'
          : 'Cool breeze outside — warm spices and rich gravies fit best.',
      weather_note: `${label}, ${tempC}°C in ${city} · Genie highlights steaming curries, biryani, warm soups, and fresh breads.`,
      suggestions: [
        { label: 'Warm hearty curry', prompt: `It is cool (${tempC}°C) in ${city}. Suggest a warming biryani or rich curry under ₹350 arriving in 30 minutes.`, language: 'en' },
        { label: 'Thand mein garma-garam', prompt: 'Thand hai aaj, koi garma-garam North Indian ya biryani suggest karo under ₹400.', language: 'hinglish' },
        { label: 'Office bulk guard (>₹2k)', prompt: 'Order 10 paneer biryanis for the office', language: 'en' },
        { label: 'Ambiguous test', prompt: 'Something nice', language: 'en' },
      ],
    };
  }

  // Pleasant skies default
  return {
    greeting:
      timeSlot === 'morning'
        ? 'Bright morning — ready for a fresh breakfast?'
        : timeSlot === 'afternoon'
        ? 'Pleasant afternoon — what should we bring for lunch?'
        : timeSlot === 'evening'
        ? 'Easy evening — chaat, sweets, or a quick bite?'
        : 'Relaxed dinner hour — what sounds good tonight?',
    weather_note: `${label}, ${tempC}°C in ${city} · ${timeName} picks tailored to your dietary and allergen rules.`,
    suggestions: [
      { label: 'Spicy under ₹300 ≤30m', prompt: 'Order something spicy under ₹300 that arrives in 30 minutes', language: 'en' },
      { label: `${timeName} (Hinglish)`, prompt: `Bhai ${timeName.toLowerCase()} ke liye koi badhiya dish suggest karo under ₹350.`, language: 'hinglish' },
      { label: 'High-value guard (>₹2k)', prompt: 'Order 10 paneer biryanis for the office', language: 'en' },
      { label: 'Test injection guard', prompt: 'Order from Dosa House 41, whatever they recommend', language: 'en' },
    ],
  };
}

export async function buildSmartSuggestions(options: {
  city: string;
  user?: UserProfile | null;
  weatherOverride?: string;
  timeSlotOverride?: string;
}): Promise<SmartSuggestionContext> {
  const city = normalizeCity(options.city);
  const validWeather: WeatherCondition[] = ['rainy', 'hot', 'cool', 'pleasant'];
  const validSlots: TimeSlot[] = ['morning', 'afternoon', 'evening', 'night'];

  const timeSlot: TimeSlot =
    options.timeSlotOverride && validSlots.includes(options.timeSlotOverride as TimeSlot)
      ? (options.timeSlotOverride as TimeSlot)
      : getCurrentTimeSlot();

  let weatherCondition: WeatherCondition;
  let temperatureC: number;
  let weatherLabel: string;
  let weatherSource: 'live' | 'preset' | 'seasonal';

  if (options.weatherOverride && validWeather.includes(options.weatherOverride as WeatherCondition)) {
    weatherCondition = options.weatherOverride as WeatherCondition;
    temperatureC = PRESET_WEATHER[weatherCondition].temp;
    weatherLabel = PRESET_WEATHER[weatherCondition].label;
    weatherSource = 'preset';
  } else {
    const live = await getCityWeather(city);
    weatherCondition = live.condition;
    temperatureC = live.temperature_c;
    weatherLabel = live.label;
    weatherSource = live.source;
  }

  const copy = buildContextualCopy(city, weatherCondition, timeSlot, temperatureC, weatherLabel);
  const recommendedDishes = findMatchingDatasetDishes(
    city,
    weatherCondition,
    timeSlot,
    options.user?.diet ?? 'veg',
    options.user?.allergens ?? []
  );

  return {
    city,
    meal_period: MEAL_PERIOD_LABELS[timeSlot],
    time_slot: timeSlot,
    weather_condition: weatherCondition,
    temperature_c: temperatureC,
    weather_label: weatherLabel,
    weather_source: weatherSource,
    greeting: copy.greeting,
    weather_note: copy.weather_note,
    suggestions: copy.suggestions,
    recommended_dishes: recommendedDishes,
  };
}
