import { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Lock,
  LogOut,
  MapPin,
  Plus,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Utensils,
} from 'lucide-react';
import { api } from '../lib/api';
import { ALL_ALLERGENS, ALL_CITIES, ALL_DIETS } from '../lib/images';
import type { CartSummary, PreferenceMemory, UserProfile } from '../shared/types';

interface ProfileViewProps {
  user: UserProfile;
  preferences: PreferenceMemory | null;
  onProfileSaved: (user: UserProfile, cart: CartSummary) => void;
  onOrderUsual?: (prompt: string) => void;
  onLogout: () => void;
}

interface SavedAddressItem {
  id: string;
  label: string;
  value: string;
}

const DIET_DESCRIPTIONS: Record<string, string> = {
  veg: 'No meat, poultry, fish, or egg dishes',
  jain: 'Strict veg — excludes onion, garlic, and root vegetables',
  eggetarian: 'Vegetarian dishes plus egg dishes allowed',
  nonveg: 'All dishes allowed (allergen rules still enforced)',
};

const BUDGET_PRESETS = [300, 500, 800, 1200, 2000];

const ADDRESS_PRESETS_BY_CITY: Record<string, SavedAddressItem[]> = {
  Bengaluru: [
    { id: 'blr-home', label: 'Home (Indiranagar)', value: '100 Feet Road, Indiranagar, Bengaluru 560038' },
    { id: 'blr-work', label: 'Office (Koramangala)', value: '4th Block, Koramangala, Bengaluru 560034' },
  ],
  Mumbai: [
    { id: 'mum-home', label: 'Home (Bandra)', value: 'Pali Hill, Bandra West, Mumbai 400050' },
    { id: 'mum-work', label: 'Office (Lower Parel)', value: 'Kamala Mills, Lower Parel, Mumbai 400013' },
  ],
  Delhi: [
    { id: 'del-home', label: 'Home (Hauz Khas)', value: 'Hauz Khas Enclave, New Delhi 110016' },
    { id: 'del-work', label: 'Office (CP)', value: 'Connaught Place, New Delhi 110001' },
  ],
  Hyderabad: [
    { id: 'hyd-home', label: 'Home (Jubilee Hills)', value: 'Road No. 36, Jubilee Hills, Hyderabad 500033' },
    { id: 'hyd-work', label: 'Office (HITEC City)', value: 'Cyber Towers, HITEC City, Hyderabad 500081' },
  ],
  Chennai: [
    { id: 'chn-home', label: 'Home (Adyar)', value: '2nd Main Road, Adyar, Chennai 600020' },
    { id: 'chn-work', label: 'Office (T. Nagar)', value: 'Pondy Bazaar, T. Nagar, Chennai 600017' },
  ],
  Pune: [
    { id: 'pun-home', label: 'Home (Koregaon Park)', value: 'Lane 7, Koregaon Park, Pune 411001' },
    { id: 'pun-work', label: 'Office (Baner)', value: 'Baner High Street, Pune 411045' },
  ],
};

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'U';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function ProfileView({
  user,
  preferences,
  onProfileSaved,
  onOrderUsual,
  onLogout,
}: ProfileViewProps) {
  const [name, setName] = useState(user.name);
  const [city, setCity] = useState(user.city);
  const [address, setAddress] = useState(user.address);
  const [diet, setDiet] = useState<string>(user.diet);
  const [allergens, setAllergens] = useState<string[]>(user.allergens);
  const [budget, setBudget] = useState(String(user.budget));
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Real catalog stats for selected city
  const [cityStats, setCityStats] = useState<{ open: number; safeDishes: number } | null>(null);

  // Custom saved address shortcuts (UI convenience only in localStorage)
  const storageKey = `twiggy_saved_addrs_${user.id}`;
  const [customAddresses, setCustomAddresses] = useState<SavedAddressItem[]>([]);
  const [newAddrLabel, setNewAddrLabel] = useState('');
  const [showAddAddr, setShowAddAddr] = useState(false);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(storageKey);
      if (raw) setCustomAddresses(JSON.parse(raw) as SavedAddressItem[]);
    } catch {
      // ignore
    }
  }, [storageKey]);

  const persistCustomAddresses = (items: SavedAddressItem[]) => {
    setCustomAddresses(items);
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(items));
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    setName(user.name);
    setCity(user.city);
    setAddress(user.address);
    setDiet(user.diet);
    setAllergens(user.allergens);
    setBudget(String(user.budget));
  }, [user]);

  useEffect(() => {
    let active = true;
    api
      .listRestaurants({ city, include_closed: false, limit: 40 })
      .then((res) => {
        if (!active) return;
        const safeDishes = res.restaurants.reduce((sum, r) => sum + r.matching_dish_count, 0);
        setCityStats({ open: res.restaurants.length, safeDishes });
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [city, user.diet, user.allergens]);

  const isDirty = useMemo(() => {
    const sortedCurr = [...allergens].sort().join(',');
    const sortedOrig = [...user.allergens].sort().join(',');
    return (
      name.trim() !== user.name ||
      city !== user.city ||
      address.trim() !== user.address ||
      diet !== user.diet ||
      sortedCurr !== sortedOrig ||
      (Number(budget) || 0) !== user.budget
    );
  }, [name, city, address, diet, allergens, budget, user]);

  const toggleAllergen = (id: string) => {
    setAllergens((prev) => (prev.includes(id) ? prev.filter((a) => a !== id) : [...prev, id]));
  };

  const resetForm = () => {
    setName(user.name);
    setCity(user.city);
    setAddress(user.address);
    setDiet(user.diet);
    setAllergens(user.allergens);
    setBudget(String(user.budget));
    setError(null);
    setSavedMsg(null);
  };

  const handleAddCustomAddress = () => {
    const label = newAddrLabel.trim();
    const val = address.trim();
    if (!label || !val) return;
    const next: SavedAddressItem[] = [
      ...customAddresses,
      { id: `addr_${Date.now()}`, label, value: val },
    ];
    persistCustomAddresses(next);
    setNewAddrLabel('');
    setShowAddAddr(false);
  };

  const handleRemoveCustomAddress = (id: string) => {
    persistCustomAddresses(customAddresses.filter((a) => a.id !== id));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSavedMsg(null);
    setError(null);
    try {
      const res = await api.updateProfile({
        name: name.trim(),
        city,
        address: address.trim(),
        diet: diet as UserProfile['diet'],
        allergens,
        budget: Math.max(50, Number(budget) || 500),
      });
      onProfileSaved(res.user, res.cart);
      setSavedMsg('Saved! Your updated safety rules now apply to Genie, Restaurants, and MCP.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save profile');
    } finally {
      setSaving(false);
    }
  };

  const cityPresets = ADDRESS_PRESETS_BY_CITY[city] ?? [];
  const budgetNumeric = Math.max(50, Number(budget) || 500);

  return (
    <div className="space-y-6">
      {/* Identity Header Card */}
      <div className="bg-white border border-stone-200 rounded-2xl p-4 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-4 min-w-0">
          <div className="w-14 h-14 rounded-2xl bg-stone-900 text-white font-display font-bold text-xl flex items-center justify-center shrink-0">
            {initialsOf(user.name)}
          </div>
          <div className="min-w-0">
            <h1 className="font-display text-2xl font-bold text-stone-900 tracking-tight truncate">
              {user.name}
            </h1>
            <p className="text-xs sm:text-sm text-stone-600 break-words leading-snug">
              {user.email} · {user.city} · <span className="capitalize">{user.diet}</span>
              {user.allergens.length > 0 ? ` · no ${user.allergens.join(', ')}` : ''}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onLogout}
          className="px-4 py-2 text-sm font-medium text-stone-700 border border-stone-300 hover:bg-stone-100 rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 self-start sm:self-auto"
        >
          <LogOut className="w-4 h-4" />
          <span>Sign Out</span>
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: editable preferences form */}
        <form
          onSubmit={handleSave}
          className="lg:col-span-7 bg-white border border-stone-200 rounded-2xl p-4 sm:p-6 space-y-6"
        >
          <div className="flex flex-wrap items-start sm:items-center justify-between gap-2 pb-3 border-b border-stone-100">
            <div>
              <h2 className="font-display font-semibold text-base text-stone-900">
                Preferences &amp; Delivery Settings
              </h2>
              <p className="text-xs text-stone-500 mt-0.5">
                Every setting here is enforced automatically whenever you order.
              </p>
            </div>
            {isDirty && (
              <span className="text-xs font-medium text-amber-800 shrink-0">Unsaved changes</span>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-stone-700 mb-1.5">Display Name</label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm bg-white border border-stone-300 rounded-lg focus:border-orange-700 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-stone-700 mb-1.5">City</label>
              <select
                value={city}
                onChange={(e) => setCity(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm bg-white border border-stone-300 rounded-lg focus:border-orange-700 focus:outline-none"
              >
                {ALL_CITIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Address + Saved Shortcuts */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-medium text-stone-700">
                Locked Delivery Address
              </label>
              <button
                type="button"
                onClick={() => setShowAddAddr((s) => !s)}
                className="text-xs font-medium text-orange-800 hover:text-orange-900 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Save current as shortcut</span>
              </button>
            </div>
            <input
              type="text"
              required
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              className="w-full px-3.5 py-2.5 text-sm bg-white border border-stone-300 rounded-lg focus:border-orange-700 focus:outline-none"
            />
            {showAddAddr && (
              <div className="flex flex-col sm:flex-row sm:items-center gap-2 pt-0.5">
                <input
                  type="text"
                  value={newAddrLabel}
                  onChange={(e) => setNewAddrLabel(e.target.value)}
                  placeholder='Label (e.g. "Home", "Hostel", "Gym")'
                  className="flex-1 px-3 py-1.5 text-xs bg-stone-50 border border-stone-300 rounded-lg focus:border-orange-700 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={handleAddCustomAddress}
                  className="px-3 py-1.5 text-xs font-medium text-white bg-stone-900 hover:bg-stone-800 rounded-lg cursor-pointer whitespace-nowrap"
                >
                  Save Shortcut
                </button>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
              {cityPresets.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setAddress(p.value)}
                  className={`px-2.5 py-1 text-[11px] rounded-md border inline-flex items-center gap-1 cursor-pointer ${
                    address === p.value
                      ? 'bg-stone-900 text-white border-stone-900'
                      : 'text-stone-600 bg-stone-50 hover:bg-stone-100 border-stone-200'
                  }`}
                >
                  <MapPin className="w-3 h-3" />
                  <span>{p.label}</span>
                </button>
              ))}
              {customAddresses.map((p) => (
                <span
                  key={p.id}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] rounded-md border ${
                    address === p.value
                      ? 'bg-orange-50 text-orange-900 border-orange-300'
                      : 'text-stone-700 bg-white border-stone-300'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setAddress(p.value)}
                    className="cursor-pointer inline-flex items-center gap-1"
                  >
                    <MapPin className="w-3 h-3" />
                    <span>{p.label}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRemoveCustomAddress(p.id)}
                    aria-label={`Remove ${p.label}`}
                    className="text-stone-400 hover:text-red-700 ml-0.5 cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </span>
              ))}
            </div>
          </div>

          {/* Diet Preference Selector Cards */}
          <div className="space-y-2">
            <label className="block text-xs font-medium text-stone-700">Diet Preference</label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {ALL_DIETS.map((d) => {
                const active = diet === d.id;
                return (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => setDiet(d.id)}
                    className={`text-left p-3.5 rounded-xl border transition-colors cursor-pointer ${
                      active
                        ? 'border-orange-700 bg-orange-50/60'
                        : 'border-stone-200 bg-white hover:border-stone-400'
                    }`}
                  >
                    <p
                      className={`text-sm font-semibold ${
                        active ? 'text-orange-900' : 'text-stone-900'
                      }`}
                    >
                      {d.label}
                    </p>
                    <p className="text-xs text-stone-500 mt-0.5 leading-snug">
                      {DIET_DESCRIPTIONS[d.id]}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Budget Slider + Quick Presets */}
          <div className="space-y-2.5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <label className="text-xs font-medium text-stone-700">Default Meal Budget (₹)</label>
                <p className="text-[11px] text-stone-500">
                  Genie highlights dishes inside this budget and warns you if your cart goes over.
                </p>
              </div>
              <input
                type="number"
                min={50}
                max={50000}
                value={budget}
                onChange={(e) => setBudget(e.target.value)}
                className="w-28 px-3 py-1.5 text-sm font-mono tabular-nums text-right bg-white border border-stone-300 rounded-lg focus:border-orange-700 focus:outline-none shrink-0"
              />
            </div>
            <input
              type="range"
              min={150}
              max={2500}
              step={50}
              value={Math.min(2500, Math.max(150, budgetNumeric))}
              onChange={(e) => setBudget(e.target.value)}
              className="w-full accent-orange-700 cursor-pointer"
            />
            <div className="flex flex-wrap items-center gap-1.5">
              {BUDGET_PRESETS.map((amt) => (
                <button
                  key={amt}
                  type="button"
                  onClick={() => setBudget(String(amt))}
                  className={`px-2.5 py-1 text-xs font-mono tabular-nums rounded border cursor-pointer ${
                    budgetNumeric === amt
                      ? 'bg-stone-900 text-white border-stone-900'
                      : 'bg-white text-stone-600 border-stone-200 hover:border-stone-400'
                  }`}
                >
                  ₹{amt}
                </button>
              ))}
            </div>
          </div>

          {/* Allergen toggles */}
          <div>
            <label className="block text-xs font-medium text-stone-700 mb-1">
              Allergens to Always Block
            </label>
            <p className="text-[11px] text-stone-500 mb-2.5">
              Any dish containing a selected ingredient is automatically blocked before it can enter your cart.
            </p>
            <div className="flex flex-wrap gap-2">
              {ALL_ALLERGENS.map((a) => {
                const active = allergens.includes(a.id);
                return (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => toggleAllergen(a.id)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer whitespace-nowrap ${
                      active
                        ? 'bg-orange-700 text-white border-orange-700'
                        : 'bg-white text-stone-700 border-stone-300 hover:border-stone-400'
                    }`}
                  >
                    {a.label}
                  </button>
                );
              })}
            </div>
          </div>

          {savedMsg && (
            <div className="p-3 rounded-lg bg-green-50 border border-green-200 text-xs text-green-900 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-green-700 shrink-0" />
              <span>{savedMsg}</span>
            </div>
          )}

          {error && (
            <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
              {error}
            </div>
          )}

          <div className="pt-3 border-t border-stone-100 flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs text-stone-500">
              Changing diet or allergens cancels any pending order confirmation code.
            </span>
            <div className="flex items-center gap-2">
              {isDirty && (
                <button
                  type="button"
                  onClick={resetForm}
                  className="px-3.5 py-2 text-xs font-medium text-stone-700 border border-stone-300 hover:bg-stone-50 rounded-lg inline-flex items-center gap-1 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reset</span>
                </button>
              )}
              <button
                type="submit"
                disabled={saving}
                className="px-5 py-2.5 text-sm font-medium text-white bg-stone-900 hover:bg-stone-800 rounded-lg transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap"
              >
                {saving ? 'Saving...' : 'Save Preferences'}
              </button>
            </div>
          </div>
        </form>

        {/* Right: live guardrail preview, security summary & order memory */}
        <div className="lg:col-span-5 space-y-6">
          <div className="bg-white border border-stone-200 rounded-2xl p-4 sm:p-6 space-y-4">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-green-700 shrink-0" />
              <h2 className="font-display font-semibold text-base text-stone-900">
                Active Safety Summary
              </h2>
            </div>

            <div className="space-y-2.5 text-xs">
              <div className="flex justify-between py-1.5 border-b border-stone-100 gap-4">
                <span className="text-stone-500 shrink-0">Diet rule</span>
                <span className="font-medium text-stone-900 text-right capitalize min-w-0 break-words">{diet}</span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-stone-100 gap-4">
                <span className="text-stone-500 shrink-0">Blocked allergens</span>
                <span className="font-medium text-stone-900 text-right min-w-0 break-words">
                  {allergens.length > 0 ? allergens.join(', ').replace(/_/g, ' ') : 'None'}
                </span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-stone-100 gap-4">
                <span className="text-stone-500 shrink-0">Budget warning above</span>
                <span className="font-mono font-medium text-stone-900 tabular-nums text-right">
                  ₹{budgetNumeric}
                </span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-stone-100 gap-4">
                <span className="text-stone-500 shrink-0">Extra confirmation above</span>
                <span className="font-mono font-medium text-stone-900 tabular-nums text-right">₹2,000</span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-stone-100 gap-4">
                <span className="text-stone-500 shrink-0">Available in {city}</span>
                <span className="font-mono font-medium text-stone-900 tabular-nums text-right min-w-0">
                  {cityStats
                    ? `${cityStats.open} spots · ${cityStats.safeDishes} safe dishes`
                    : 'Loading...'}
                </span>
              </div>
              <div className="flex justify-between py-1.5">
                <span className="text-stone-500">Hidden instruction shield</span>
                <span className="font-medium text-green-800">Always on</span>
              </div>
            </div>

            <div className="p-3 rounded-xl bg-stone-50 border border-stone-200 text-xs text-stone-600 flex items-start gap-2.5">
              <Lock className="w-4 h-4 text-stone-500 shrink-0 mt-0.5" />
              <p className="leading-relaxed">
                Your delivery address and dietary rules cannot be overridden by restaurant descriptions or outside prompts. Auth tokens stay strictly in memory.
              </p>
            </div>

            <div className="pt-1 text-[11px] text-stone-500 font-mono space-y-0.5">
              <p>Account ID: {user.id}</p>
              <p>Member since: {new Date(user.created_at).toLocaleDateString()}</p>
            </div>
          </div>

          <div className="bg-white border border-stone-200 rounded-2xl p-4 sm:p-6 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display font-semibold text-base text-stone-900 flex items-center gap-2">
                <Utensils className="w-4 h-4 text-stone-500" />
                <span>Order Memory</span>
              </h2>
              <span className="font-mono text-xs text-stone-500 tabular-nums">
                {preferences?.total_orders ?? 0} order{(preferences?.total_orders ?? 0) === 1 ? '' : 's'}
              </span>
            </div>

            {preferences && preferences.total_orders > 0 ? (
              <div className="space-y-4 text-xs">
                <div className="space-y-1.5">
                  <p className="text-stone-500 font-medium">Favourite Restaurants</p>
                  {preferences.top_restaurants.map((r) => (
                    <div
                      key={r.restaurant_id}
                      className="flex items-center justify-between gap-2 py-1 border-b border-stone-100 last:border-b-0"
                    >
                      <span className="text-stone-800 truncate">{r.restaurant_name}</span>
                      <span className="font-mono text-stone-500 tabular-nums shrink-0">
                        {r.count}x
                      </span>
                    </div>
                  ))}
                </div>

                <div className="space-y-1.5">
                  <p className="text-stone-500 font-medium">Frequent Dishes</p>
                  {preferences.top_dishes.map((d) => (
                    <div
                      key={d.dish_id}
                      className="flex items-center justify-between gap-2 py-1.5 border-b border-stone-100 last:border-b-0"
                    >
                      <div className="min-w-0">
                        <p className="text-stone-900 font-medium truncate">{d.dish_name}</p>
                        <p className="text-stone-500 truncate">
                          {d.restaurant_name} · {d.count}x
                        </p>
                      </div>
                      {onOrderUsual && (
                        <button
                          type="button"
                          onClick={() =>
                            onOrderUsual(`Order my usual: ${d.dish_name} from ${d.restaurant_name}`)
                          }
                          className="px-2.5 py-1 text-[11px] font-medium text-orange-800 bg-orange-50 border border-orange-200 hover:bg-orange-100 rounded-md cursor-pointer whitespace-nowrap shrink-0"
                        >
                          Order Again
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <p className="text-xs text-stone-500 leading-relaxed">
                Once you place an order, Genie learns your favourite spots and dishes so you can reorder your usual in one click.
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
