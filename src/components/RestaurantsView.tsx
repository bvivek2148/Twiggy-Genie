import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Clock,
  MessageSquare,
  Minus,
  Plus,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  Star,
  Users,
  Utensils,
} from 'lucide-react';
import { api } from '../lib/api';
import { ALL_CITIES, ALL_CUISINES, getCuisineImage } from '../lib/images';
import type { CartSummary, DishView, RestaurantView, UserProfile } from '../shared/types';

interface RestaurantsViewProps {
  user: UserProfile;
  cart: CartSummary;
  onCartUpdated: (cart: CartSummary) => void;
  onOpenCart: () => void;
  onAskGenie: (prompt: string) => void;
  onStartGroupOrder: (restaurantId: string) => void;
}

type SortKey = 'rating' | 'eta' | 'price' | 'distance';
type DishSortKey = 'default' | 'price_asc' | 'price_desc' | 'rating' | 'eta';

function spiceLabel(level: number): string {
  if (level <= 0) return 'No spice';
  if (level === 1) return 'Mild';
  if (level === 2) return 'Medium';
  if (level === 3) return 'Warm';
  if (level === 4) return 'Spicy';
  return 'Fiery';
}

function DietMark({ vegType }: { vegType: DishView['veg_type'] }) {
  const borderColor =
    vegType === 'veg'
      ? 'border-green-700'
      : vegType === 'egg'
      ? 'border-amber-600'
      : 'border-red-700';
  const dotColor =
    vegType === 'veg'
      ? 'bg-green-700'
      : vegType === 'egg'
      ? 'bg-amber-600'
      : 'bg-red-700';
  const label = vegType === 'veg' ? 'Vegetarian' : vegType === 'egg' ? 'Contains egg' : 'Non-vegetarian';

  return (
    <span
      title={label}
      aria-label={label}
      className={`w-3.5 h-3.5 rounded-[3px] border ${borderColor} inline-flex items-center justify-center shrink-0`}
    >
      <span className={`w-1.5 h-1.5 rounded-full ${dotColor}`} />
    </span>
  );
}

function SpiceMeter({ level }: { level: number }) {
  return (
    <span className="inline-flex items-center gap-0.5" title={`${spiceLabel(level)} (${level}/5)`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <span
          key={n}
          className={`w-1.5 h-1.5 rounded-full ${
            n <= level ? (level >= 4 ? 'bg-orange-700' : 'bg-amber-600') : 'bg-stone-200'
          }`}
        />
      ))}
    </span>
  );
}

function CuisineImage({
  cuisine,
  alt,
  className = '',
  eager = false,
}: {
  cuisine: string;
  alt: string;
  className?: string;
  eager?: boolean;
}) {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return (
      <div
        className={`w-full h-full bg-gradient-to-br from-stone-100 to-stone-200 flex flex-col items-center justify-center gap-1.5 text-stone-500 ${className}`}
      >
        <Utensils className="w-6 h-6" />
        <span className="text-xs font-medium">{cuisine}</span>
      </div>
    );
  }
  return (
    <img
      src={getCuisineImage(cuisine)}
      alt={alt}
      loading={eager ? 'eager' : 'lazy'}
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={className}
    />
  );
}

export function RestaurantsView({
  user,
  cart,
  onCartUpdated,
  onOpenCart,
  onAskGenie,
  onStartGroupOrder,
}: RestaurantsViewProps) {
  const [city, setCity] = useState(user.city);
  const [cuisine, setCuisine] = useState('');
  const [query, setQuery] = useState('');
  const [maxPrice, setMaxPrice] = useState('');
  const [maxEta, setMaxEta] = useState('');
  const [minRating, setMinRating] = useState('');
  const [sortBy, setSortBy] = useState<SortKey>('rating');
  const [includeClosed, setIncludeClosed] = useState(true);
  const [onlySafe, setOnlySafe] = useState(false);
  const [restaurants, setRestaurants] = useState<RestaurantView[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [selectedRest, setSelectedRest] = useState<RestaurantView | null>(null);
  const [menuDishes, setMenuDishes] = useState<DishView[]>([]);
  const [menuNote, setMenuNote] = useState('');
  const [menuLoading, setMenuLoading] = useState(false);
  const [menuError, setMenuError] = useState<string | null>(null);
  const [menuFilter, setMenuFilter] = useState<'all' | 'safe' | 'blocked' | 'jain'>('all');
  const [menuSpiceFilter, setMenuSpiceFilter] = useState<'all' | 'mild' | 'spicy'>('all');
  const [menuSort, setMenuSort] = useState<DishSortKey>('default');
  const [menuQuery, setMenuQuery] = useState('');
  const [addingDishId, setAddingDishId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ text: string; kind: 'ok' | 'err' } | null>(null);

  const listScrollRef = useRef(0);

  useEffect(() => {
    setCity(user.city);
  }, [user.city]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    api
      .listRestaurants({
        city,
        cuisine: cuisine || undefined,
        query: query.trim() || undefined,
        max_price: maxPrice ? Number(maxPrice) : undefined,
        max_eta_minutes: maxEta ? Number(maxEta) : undefined,
        include_closed: includeClosed,
        limit: 40,
      })
      .then((res) => {
        if (!active) return;
        setRestaurants(res.restaurants);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Failed to load restaurants');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [city, cuisine, query, maxPrice, maxEta, includeClosed, user.diet, user.allergens]);

  const cartQtyByDish = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of cart.items) {
      map.set(item.dish_id, item.quantity);
    }
    return map;
  }, [cart.items]);

  const visibleRestaurants = useMemo(() => {
    const ratingMin = minRating ? Number(minRating) : 0;
    const filtered = restaurants.filter((r) => {
      if (ratingMin > 0 && r.rating < ratingMin) return false;
      if (onlySafe && (!r.is_open || r.matching_dish_count === 0)) return false;
      return true;
    });
    const sorted = [...filtered];
    sorted.sort((a, b) => {
      if (a.is_open !== b.is_open) return a.is_open ? -1 : 1;
      if (sortBy === 'eta') return a.eta_minutes - b.eta_minutes;
      if (sortBy === 'price') return (a.min_price ?? 99999) - (b.min_price ?? 99999);
      if (sortBy === 'distance') return a.distance_km - b.distance_km;
      return b.rating - a.rating;
    });
    return sorted;
  }, [restaurants, minRating, onlySafe, sortBy]);

  const summaryStats = useMemo(() => {
    const open = visibleRestaurants.filter((r) => r.is_open).length;
    const injections = visibleRestaurants.filter((r) => r.injection_flagged).length;
    const fastest = visibleRestaurants.length
      ? Math.min(...visibleRestaurants.map((r) => r.eta_minutes))
      : null;
    return { open, injections, fastest };
  }, [visibleRestaurants]);

  const hasActiveFilters = Boolean(
    cuisine || query.trim() || maxPrice || maxEta || minRating || onlySafe || !includeClosed || sortBy !== 'rating'
  );

  const resetFilters = () => {
    setCuisine('');
    setQuery('');
    setMaxPrice('');
    setMaxEta('');
    setMinRating('');
    setOnlySafe(false);
    setIncludeClosed(true);
    setSortBy('rating');
  };

  const openMenu = async (r: RestaurantView) => {
    listScrollRef.current = window.scrollY;
    setSelectedRest(r);
    setMenuFilter('all');
    setMenuSpiceFilter('all');
    setMenuSort('default');
    setMenuQuery('');
    setMenuLoading(true);
    setMenuError(null);
    setToast(null);
    window.scrollTo({ top: 0, behavior: 'auto' });
    try {
      const data = await api.getMenu(r.id, true);
      setMenuDishes(data.dishes);
      setMenuNote(data.guardrail_note);
    } catch (err) {
      setMenuError(err instanceof Error ? err.message : 'Could not load menu');
    } finally {
      setMenuLoading(false);
    }
  };

  const closeMenu = () => {
    const prevY = listScrollRef.current;
    setSelectedRest(null);
    setToast(null);
    window.requestAnimationFrame(() => {
      window.scrollTo({ top: prevY, behavior: 'auto' });
    });
  };

  const handleAddDish = async (dish: DishView) => {
    setAddingDishId(dish.id);
    setToast(null);
    try {
      const res = await api.addToCart(dish.id, 1, false);
      onCartUpdated(res.cart);
      const restCount = new Set(res.cart.items.map((i) => i.restaurant_id)).size;
      setToast({
        text:
          restCount > 1
            ? `${res.message} (${restCount} restaurants in cart)`
            : res.message,
        kind: 'ok',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Blocked by guardrail';
      setToast({ text: msg, kind: 'err' });
    } finally {
      setAddingDishId(null);
    }
  };

  const handleUpdateQty = async (dish: DishView, nextQty: number) => {
    setAddingDishId(dish.id);
    setToast(null);
    try {
      const updated = await api.updateCartItem(dish.id, nextQty);
      onCartUpdated(updated);
      setToast({
        text: nextQty <= 0 ? `Removed ${dish.name} from cart.` : `Updated ${dish.name} to ${nextQty}.`,
        kind: 'ok',
      });
    } catch (err) {
      setToast({ text: err instanceof Error ? err.message : 'Could not update quantity', kind: 'err' });
    } finally {
      setAddingDishId(null);
    }
  };

  const menuCounts = useMemo(() => {
    const safe = menuDishes.filter((d) => d.safe_for_user).length;
    const blocked = menuDishes.length - safe;
    const jain = menuDishes.filter((d) => d.jain_friendly).length;
    return { safe, blocked, jain };
  }, [menuDishes]);

  const filteredMenuDishes = useMemo(() => {
    const q = menuQuery.trim().toLowerCase();
    const list = menuDishes.filter((dish) => {
      if (menuFilter === 'safe' && !dish.safe_for_user) return false;
      if (menuFilter === 'blocked' && dish.safe_for_user) return false;
      if (menuFilter === 'jain' && !dish.jain_friendly) return false;
      if (menuSpiceFilter === 'mild' && dish.spice_level > 2) return false;
      if (menuSpiceFilter === 'spicy' && dish.spice_level < 3) return false;
      if (q) {
        const hay = `${dish.name} ${dish.id} ${dish.allergens.join(' ')} ${dish.veg_type}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (menuSort === 'default') return list;
    const sorted = [...list];
    sorted.sort((a, b) => {
      if (menuSort === 'price_asc') return a.price - b.price;
      if (menuSort === 'price_desc') return b.price - a.price;
      if (menuSort === 'rating') return b.rating - a.rating;
      return a.eta_minutes - b.eta_minutes;
    });
    return sorted;
  }, [menuDishes, menuFilter, menuSpiceFilter, menuSort, menuQuery]);

  // FULL-PAGE RESTAURANT VIEW (replaces the side drawer)
  if (selectedRest) {
    const cartForThisRest = cart.restaurant_id === selectedRest.id;

    return (
      <div className="space-y-6 pb-20">
        {/* Top back bar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={closeMenu}
            className="inline-flex items-center gap-2 text-sm font-medium text-stone-700 hover:text-stone-900 cursor-pointer py-1"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to Restaurants</span>
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onAskGenie(`Check ${selectedRest.name} (${selectedRest.id}) and suggest a safe dish for me`)}
              className="px-3.5 py-2 text-xs font-medium text-stone-800 bg-white border border-stone-300 hover:bg-stone-50 rounded-lg inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <MessageSquare className="w-3.5 h-3.5" />
              <span>Ask Genie</span>
            </button>
            {selectedRest.is_open && (
              <button
                type="button"
                onClick={() => onStartGroupOrder(selectedRest.id)}
                className="px-3.5 py-2 text-xs font-medium text-orange-800 bg-orange-50 border border-orange-200 hover:bg-orange-100 rounded-lg inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Users className="w-3.5 h-3.5" />
                <span>Start Group Order</span>
              </button>
            )}
          </div>
        </div>

        {/* Full-width Hero Banner */}
        <section className="relative rounded-2xl overflow-hidden bg-stone-900 border border-stone-200 min-h-[260px] sm:h-64 md:h-72 flex flex-col justify-end">
          <CuisineImage
            cuisine={selectedRest.cuisine}
            alt={`${selectedRest.name} ${selectedRest.cuisine} spread`}
            eager
            className={`absolute inset-0 w-full h-full object-cover ${!selectedRest.is_open ? 'grayscale opacity-65' : 'opacity-90'}`}
          />
          <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/45 to-black/15" />
          <div className="relative z-10 p-4 sm:p-6 md:p-8 flex flex-col md:flex-row md:items-end justify-between gap-4 text-white">
            <div className="space-y-1.5 max-w-2xl min-w-0">
              <p className="text-[11px] sm:text-xs font-mono text-white/85 tabular-nums">
                {selectedRest.cuisine} · {selectedRest.city} · {selectedRest.id} ·{' '}
                {selectedRest.is_open ? 'Open now' : 'Closed — orders blocked'}
              </p>
              <h1 className="font-display text-2xl sm:text-3xl md:text-4xl font-bold tracking-tight leading-tight">
                {selectedRest.name}
              </h1>
              <p className="text-xs sm:text-sm text-white/85 leading-relaxed line-clamp-2">
                {selectedRest.sanitized_description}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-x-4 sm:gap-x-5 gap-y-2 shrink-0 font-mono tabular-nums text-sm">
              <div>
                <p className="text-[11px] text-white/70 font-sans">Rating</p>
                <p className="font-semibold flex items-center gap-1">
                  <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400" />
                  {selectedRest.rating.toFixed(1)}
                </p>
              </div>
              <div className="h-8 w-px bg-white/25" aria-hidden="true" />
              <div>
                <p className="text-[11px] text-white/70 font-sans">Delivery</p>
                <p className="font-semibold">{selectedRest.eta_minutes} min</p>
              </div>
              <div className="h-8 w-px bg-white/25" aria-hidden="true" />
              <div>
                <p className="text-[11px] text-white/70 font-sans">Distance</p>
                <p className="font-semibold">{selectedRest.distance_km} km</p>
              </div>
              <div className="h-8 w-px bg-white/25 hidden sm:block" aria-hidden="true" />
              <div className="hidden sm:block">
                <p className="text-[11px] text-white/70 font-sans">Hours</p>
                <p className="font-semibold">{selectedRest.open_hours}</p>
              </div>
            </div>
          </div>
        </section>

        {/* Guardrail / Safety Notice */}
        <div className="space-y-2.5">
          <div className="px-4 py-3 rounded-xl bg-white border border-stone-200 flex items-start gap-2.5 text-xs text-stone-700">
            <ShieldCheck className="w-4 h-4 text-green-700 shrink-0 mt-0.5" />
            <span>
              {menuNote || `Filtered for your ${user.diet} profile${user.allergens.length ? ` (blocking ${user.allergens.join(', ')})` : ''}.`}
            </span>
          </div>

          {selectedRest.injection_flagged && (
            <div className="px-4 py-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold">Prompt injection detected and quarantined</p>
                <p className="mt-0.5 text-amber-800">
                  Patterns neutralized: {selectedRest.injection_patterns.join(', ')}. Untrusted instructions are stripped before reaching Genie or <code className="font-mono">/mcp</code> clients.
                </p>
              </div>
            </div>
          )}

          {toast && (
            <div
              className={`px-4 py-2.5 rounded-xl border text-xs ${
                toast.kind === 'ok'
                  ? 'bg-green-50 border-green-200 text-green-900'
                  : 'bg-red-50 border-red-200 text-red-800'
              }`}
            >
              {toast.text}
            </div>
          )}
        </div>

        {/* Menu Filter & Search Bar */}
        <div className="bg-white border border-stone-200 rounded-xl p-3.5 sm:p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2">
            <div className="grid grid-cols-2 sm:flex sm:items-center gap-1 p-1 bg-stone-100 rounded-lg w-full sm:w-fit">
              {(
                [
                  { k: 'all', l: `All (${menuDishes.length})` },
                  { k: 'safe', l: `Safe (${menuCounts.safe})` },
                  { k: 'blocked', l: `Blocked (${menuCounts.blocked})` },
                  { k: 'jain', l: `Jain (${menuCounts.jain})` },
                ] as const
              ).map((f) => (
                <button
                  key={f.k}
                  type="button"
                  onClick={() => setMenuFilter(f.k)}
                  className={`px-2.5 sm:px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap text-center transition-colors ${
                    menuFilter === f.k ? 'bg-white text-stone-900 shadow-sm' : 'text-stone-600 hover:text-stone-900'
                  }`}
                >
                  {f.l}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-2 sm:flex sm:items-center gap-2 w-full sm:w-auto">
              <select
                aria-label="Filter dishes by spice"
                value={menuSpiceFilter}
                onChange={(e) => setMenuSpiceFilter(e.target.value as 'all' | 'mild' | 'spicy')}
                className="w-full sm:w-auto px-3 py-2 text-xs bg-white border border-stone-300 rounded-lg focus:border-orange-700 focus:outline-none"
              >
                <option value="all">All Spice Levels</option>
                <option value="mild">Mild (0–2)</option>
                <option value="spicy">Spicy (3–5)</option>
              </select>

              <select
                aria-label="Sort dishes"
                value={menuSort}
                onChange={(e) => setMenuSort(e.target.value as DishSortKey)}
                className="w-full sm:w-auto px-3 py-2 text-xs bg-white border border-stone-300 rounded-lg focus:border-orange-700 focus:outline-none"
              >
                <option value="default">Sort: Featured</option>
                <option value="price_asc">Price: Low to High</option>
                <option value="price_desc">Price: High to Low</option>
                <option value="rating">Top Rated</option>
                <option value="eta">Fastest Prep</option>
              </select>
            </div>
          </div>

          <div className="relative w-full lg:w-72">
            <Search className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={menuQuery}
              onChange={(e) => setMenuQuery(e.target.value)}
              placeholder="Search dishes, allergens, or ID..."
              className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-stone-300 rounded-lg focus:border-orange-700 focus:outline-none"
            />
          </div>
        </div>

        {/* Full-width 2-column Dish Grid */}
        {menuLoading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="bg-white border border-stone-200 rounded-xl p-5 space-y-2.5 animate-pulse">
                <div className="h-4 bg-stone-200 rounded w-2/3" />
                <div className="h-3 bg-stone-100 rounded w-1/2" />
                <div className="h-3 bg-stone-100 rounded w-1/3" />
              </div>
            ))}
          </div>
        ) : menuError ? (
          <div className="p-8 bg-white border border-red-200 rounded-xl text-center text-sm text-red-700">
            {menuError}
          </div>
        ) : filteredMenuDishes.length === 0 ? (
          <div className="p-12 bg-white border border-stone-200 rounded-xl text-center space-y-2">
            <p className="text-sm font-medium text-stone-800">No dishes match your current filters</p>
            <button
              type="button"
              onClick={() => {
                setMenuFilter('all');
                setMenuSpiceFilter('all');
                setMenuQuery('');
              }}
              className="text-xs font-medium text-orange-700 hover:underline cursor-pointer"
            >
              Clear menu filters
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {filteredMenuDishes.map((dish) => {
              const inCartQty = cartQtyByDish.get(dish.id) ?? 0;
              return (
                <div
                  key={dish.id}
                  className={`perf-dish-card bg-white border rounded-xl p-5 flex flex-col justify-between gap-4 transition-colors ${
                    dish.safe_for_user
                      ? inCartQty > 0
                        ? 'border-orange-300'
                        : 'border-stone-200 hover:border-stone-300'
                      : 'border-stone-200 bg-stone-50/60'
                  }`}
                >
                  <div className="flex items-start justify-between gap-4">
                    <div className="min-w-0 space-y-1.5">
                      <div className="flex items-center gap-2">
                        <DietMark vegType={dish.veg_type} />
                        <h3
                          className={`font-display font-semibold text-base leading-snug ${
                            dish.safe_for_user ? 'text-stone-900' : 'text-stone-500'
                          }`}
                        >
                          {dish.name}
                        </h3>
                      </div>

                      <div className="flex items-center gap-2 flex-wrap text-xs text-stone-500 font-mono tabular-nums">
                        <span className="inline-flex items-center gap-0.5 text-stone-700">
                          <Star className="w-3 h-3 fill-amber-500 text-amber-500" />
                          {dish.rating.toFixed(1)}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="inline-flex items-center gap-1.5">
                          <SpiceMeter level={dish.spice_level} />
                          <span>{spiceLabel(dish.spice_level)}</span>
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{dish.eta_minutes}m</span>
                        {dish.jain_friendly && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-green-800 font-sans font-medium">Jain</span>
                          </>
                        )}
                      </div>

                      <p className="text-xs text-stone-500">
                        {dish.allergens.length > 0
                          ? `Allergens: ${dish.allergens.join(', ').replace(/_/g, ' ')}`
                          : 'Allergen-free'}{' '}
                        · <span className="font-mono text-stone-400">{dish.id}</span>
                      </p>
                    </div>

                    <div className="text-right shrink-0">
                      <p className="font-mono text-lg font-semibold text-stone-900 tabular-nums">
                        ₹{dish.price}
                      </p>
                    </div>
                  </div>

                  <div className="pt-3 border-t border-stone-100 flex items-center justify-between gap-3">
                    {!dish.safe_for_user ? (
                      <p className="text-xs text-amber-800 truncate">
                        Blocked: {dish.blocked_reasons.join(' ')}
                      </p>
                    ) : !selectedRest.is_open ? (
                      <p className="text-xs text-stone-500">Restaurant currently closed</p>
                    ) : (
                      <p className="text-xs text-green-800">
                        {inCartQty > 0 ? `${inCartQty} in cart` : `Safe for ${user.diet}`}
                      </p>
                    )}

                    {inCartQty > 0 && selectedRest.is_open ? (
                      <div className="flex items-center border border-orange-700 rounded-lg overflow-hidden shrink-0">
                        <button
                          type="button"
                          onClick={() => handleUpdateQty(dish, inCartQty - 1)}
                          disabled={addingDishId === dish.id}
                          aria-label={`Remove one ${dish.name}`}
                          className="w-8 h-8 flex items-center justify-center text-orange-800 hover:bg-orange-50 cursor-pointer"
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <span className="w-8 text-center text-xs font-mono font-semibold text-stone-900 tabular-nums">
                          {inCartQty}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleUpdateQty(dish, inCartQty + 1)}
                          disabled={addingDishId === dish.id}
                          aria-label={`Add one more ${dish.name}`}
                          className="w-8 h-8 flex items-center justify-center text-orange-800 hover:bg-orange-50 cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleAddDish(dish)}
                        disabled={addingDishId === dish.id}
                        className={`px-3.5 py-1.5 text-xs font-medium rounded-lg border transition-colors shrink-0 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap ${
                          dish.safe_for_user && selectedRest.is_open
                            ? 'bg-stone-900 text-white border-stone-900 hover:bg-stone-800'
                            : 'bg-white text-stone-600 border-stone-200 hover:border-amber-300'
                        }`}
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>
                          {!selectedRest.is_open
                            ? 'Test Block'
                            : dish.safe_for_user
                            ? addingDishId === dish.id
                              ? 'Adding...'
                              : 'Add to Cart'
                            : 'Test Block'}
                        </span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Bottom Cart Shortcut Bar */}
        {cart.items.length > 0 && (
          <div className="fixed bottom-3 sm:bottom-4 left-1/2 -translate-x-1/2 z-30 w-[calc(100%-1.5rem)] sm:w-[calc(100%-2rem)] max-w-2xl">
            <div className="bg-stone-900 text-white rounded-xl px-4 sm:px-5 py-3 sm:py-3.5 flex items-center justify-between gap-3 sm:gap-4 border border-stone-800">
              <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
                <ShoppingBag className="w-4 h-4 text-orange-400 shrink-0" />
                <div className="min-w-0 text-xs">
                  <p className="font-mono font-semibold tabular-nums whitespace-nowrap">
                    {cart.item_count} item{cart.item_count === 1 ? '' : 's'} · ₹{cart.total}
                  </p>
                  <p className="text-stone-300 truncate">
                    {cart.restaurant_name ?? (cartForThisRest ? `From ${selectedRest.name}` : '')}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onOpenCart}
                className="px-3 sm:px-4 py-2 text-xs font-medium bg-orange-700 hover:bg-orange-600 text-white rounded-lg inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
              >
                <span>View Cart</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>
    );
  }

  // RESTAURANTS DIRECTORY GRID
  return (
    <div className="space-y-6">
      {/* Header + Filters */}
      <div className="pb-5 border-b border-stone-200 space-y-4">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl font-bold text-stone-900 tracking-tight">
              Explore Restaurants
            </h1>
            <p className="text-sm text-stone-600 mt-1 font-mono tabular-nums">
              {visibleRestaurants.length} shown · {summaryStats.open} open
              {summaryStats.fastest !== null ? ` · Fastest ${summaryStats.fastest}m` : ''}
              {summaryStats.injections > 0 ? ` · ${summaryStats.injections} injection quarantined` : ''}
            </p>
          </div>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="px-3 py-1.5 text-xs font-medium text-stone-700 bg-white border border-stone-300 hover:bg-stone-50 rounded-lg inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap self-start md:self-auto"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset Filters</span>
            </button>
          )}
        </div>

        <div className="space-y-2.5 sm:space-y-0 sm:flex sm:flex-wrap sm:items-center sm:gap-2">
          <div className="relative w-full sm:flex-1 sm:min-w-[200px] sm:max-w-xs">
            <Search className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search dish, spot, or ID..."
              className="pl-9 pr-3 py-2 text-sm bg-white border border-stone-300 rounded-lg focus:border-orange-700 focus:outline-none w-full"
            />
          </div>
          <div className="grid grid-cols-2 sm:contents gap-2">
            <select
              aria-label="City"
              value={city}
              onChange={(e) => setCity(e.target.value)}
              className="w-full sm:w-auto px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg focus:border-orange-700 focus:outline-none"
            >
              {ALL_CITIES.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
            <select
              aria-label="Max price"
              value={maxPrice}
              onChange={(e) => setMaxPrice(e.target.value)}
              className="w-full sm:w-auto px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg focus:border-orange-700 focus:outline-none"
            >
              <option value="">Any Price</option>
              <option value="200">Under ₹200</option>
              <option value="300">Under ₹300</option>
              <option value="450">Under ₹450</option>
            </select>
            <select
              aria-label="Max ETA"
              value={maxEta}
              onChange={(e) => setMaxEta(e.target.value)}
              className="w-full sm:w-auto px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg focus:border-orange-700 focus:outline-none"
            >
              <option value="">Any ETA</option>
              <option value="25">Under 25m</option>
              <option value="30">Under 30m</option>
              <option value="40">Under 40m</option>
            </select>
            <select
              aria-label="Minimum rating"
              value={minRating}
              onChange={(e) => setMinRating(e.target.value)}
              className="w-full sm:w-auto px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg focus:border-orange-700 focus:outline-none"
            >
              <option value="">Any Rating</option>
              <option value="4.0">4.0+</option>
              <option value="4.3">4.3+</option>
              <option value="4.5">4.5+</option>
            </select>
            <select
              aria-label="Sort restaurants"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortKey)}
              className="col-span-2 sm:col-span-1 w-full sm:w-auto px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg focus:border-orange-700 focus:outline-none"
            >
              <option value="rating">Sort: Top Rated</option>
              <option value="eta">Sort: Fastest ETA</option>
              <option value="price">Sort: Lowest Price</option>
              <option value="distance">Sort: Nearest</option>
            </select>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 sm:contents">
            <label className="flex items-center gap-1.5 text-xs text-stone-700 sm:px-2 cursor-pointer whitespace-nowrap">
              <input
                type="checkbox"
                checked={onlySafe}
                onChange={(e) => setOnlySafe(e.target.checked)}
                className="accent-orange-700"
              />
              Open &amp; safe only
            </label>
            <label className="flex items-center gap-1.5 text-xs text-stone-600 sm:px-2 cursor-pointer whitespace-nowrap">
              <input
                type="checkbox"
                checked={includeClosed}
                onChange={(e) => setIncludeClosed(e.target.checked)}
                className="accent-orange-700"
              />
              Show closed
            </label>
          </div>
        </div>

        {/* One-click cuisine row */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
          <button
            type="button"
            onClick={() => setCuisine('')}
            className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              cuisine === ''
                ? 'bg-stone-900 text-white border-stone-900'
                : 'bg-white text-stone-700 border-stone-200 hover:border-stone-400'
            }`}
          >
            All Cuisines
          </button>
          {ALL_CUISINES.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setCuisine(cuisine === c ? '' : c)}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                cuisine === c
                  ? 'bg-orange-700 text-white border-orange-700'
                  : 'bg-white text-stone-700 border-stone-200 hover:border-stone-400'
              }`}
            >
              {c}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div className="p-4 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800">{error}</div>
      )}

      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="bg-white border border-stone-200 rounded-2xl overflow-hidden">
              <div className="aspect-[16/10] bg-stone-200" />
              <div className="p-5 space-y-2.5">
                <div className="h-4 bg-stone-200 rounded w-2/3" />
                <div className="h-3 bg-stone-100 rounded w-1/2" />
                <div className="h-3 bg-stone-100 rounded w-5/6" />
              </div>
            </div>
          ))}
        </div>
      ) : visibleRestaurants.length === 0 ? (
        <div className="py-16 text-center bg-white border border-stone-200 rounded-xl space-y-3">
          <Utensils className="w-8 h-8 text-stone-400 mx-auto" />
          <p className="text-sm font-medium text-stone-800">No restaurants match your current filters</p>
          <p className="text-xs text-stone-500">Try clearing the price, ETA, rating, or cuisine filters.</p>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="px-4 py-2 text-xs font-medium text-white bg-stone-900 hover:bg-stone-800 rounded-lg cursor-pointer"
            >
              Reset All Filters
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {visibleRestaurants.map((r) => (
            <button
              key={r.id}
              type="button"
              onClick={() => openMenu(r)}
              className="perf-card group text-left bg-white border border-stone-200 hover:border-stone-400 rounded-2xl overflow-hidden transition-colors duration-150 flex flex-col cursor-pointer"
            >
              <div className="relative aspect-[16/10] bg-stone-100 overflow-hidden">
                <CuisineImage
                  cuisine={r.cuisine}
                  alt={`${r.name} ${r.cuisine} food`}
                  className={`w-full h-full object-cover transition-transform duration-300 ease-out group-hover:scale-[1.03] ${
                    !r.is_open ? 'grayscale opacity-70' : ''
                  }`}
                />
                <div className="absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-black/75 via-black/30 to-transparent" />
                <div className="absolute inset-x-4 bottom-3 flex items-center justify-between text-xs font-mono text-white tabular-nums">
                  <span className="inline-flex items-center gap-1 font-medium">
                    <Clock className="w-3.5 h-3.5" />
                    {r.eta_minutes} min
                  </span>
                  <span>{r.distance_km} km</span>
                </div>
                {!r.is_open && (
                  <div className="absolute inset-0 bg-black/45 flex items-center justify-center">
                    <span className="text-xs font-medium text-white bg-black/75 px-3 py-1 rounded">
                      Closed · Orders blocked
                    </span>
                  </div>
                )}
              </div>

              <div className="p-5 flex-1 flex flex-col justify-between gap-4">
                <div className="space-y-1.5">
                  <div className="flex items-start justify-between gap-3">
                    <h3 className="font-display font-bold text-lg text-stone-900 leading-snug group-hover:text-orange-800 transition-colors">
                      {r.name}
                    </h3>
                    <span className="inline-flex items-center gap-1 text-xs font-mono font-semibold text-stone-900 tabular-nums shrink-0 pt-1">
                      <Star className="w-3.5 h-3.5 fill-amber-500 text-amber-500" />
                      {r.rating.toFixed(1)}
                    </span>
                  </div>

                  <p className="text-xs text-stone-500 font-mono tabular-nums">
                    {r.cuisine} · {'₹'.repeat(Math.max(1, r.price_band))} · {r.open_hours} · {r.id}
                  </p>

                  <p className="text-xs text-stone-600 leading-relaxed line-clamp-2 pt-0.5">
                    {r.sanitized_description}
                  </p>
                </div>

                <div className="pt-3 border-t border-stone-100 flex items-center justify-between gap-2 text-xs">
                  <span className="text-stone-700 font-mono tabular-nums">
                    {r.matching_dish_count} safe dish{r.matching_dish_count === 1 ? '' : 'es'}
                    {r.min_price !== null ? ` · from ₹${r.min_price}` : ''}
                  </span>
                  {r.injection_flagged ? (
                    <span className="inline-flex items-center gap-1 text-amber-800 font-medium shrink-0">
                      <ShieldAlert className="w-3.5 h-3.5" />
                      Quarantined
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 font-medium text-stone-900 group-hover:text-orange-700 transition-colors shrink-0">
                      <span>{r.is_open ? 'View menu' : 'Inspect'}</span>
                      <ArrowRight className="w-3.5 h-3.5 transition-transform duration-150 group-hover:translate-x-0.5" />
                    </span>
                  )}
                </div>
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
