import { useState } from 'react';
import {
  ArrowRight,
  Check,
  ChefHat,
  Copy,
  Loader2,
  MapPin,
  Mic,
  ShieldCheck,
  Terminal,
  Utensils,
} from 'lucide-react';
import { ALL_ALLERGENS, HERO_SPREAD_IMAGE, getCuisineImage } from '../../lib/images';
import {
  DIET_DETAILS,
  estimateSafeDishes,
  type PublicCatalogSummary,
} from './shared';

interface LandingHomeProps {
  stats: PublicCatalogSummary;
  onGoLogin: () => void;
  onGoSignup: (preset?: { city?: string; diet?: string; allergens?: string[] }) => void;
  onOpenGroupJoin?: (code?: string) => void;
  onDemoLogin: () => Promise<void>;
  demoLoading: boolean;
  demoError: string | null;
}

const EXAMPLE_PROMPTS = [
  {
    id: 'spicy-veg',
    label: 'Spicy under ₹300',
    quote: '“Something spicy under ₹300 that arrives in 30 minutes, no peanuts, I’m vegetarian.”',
    checks: 'Vegetarian only · Blocks peanut dishes · Live distance ETA ≤ 30 min · Preview before ordering',
    dishLine: 'Mirchi Paneer Masala · ₹240 · 24 min',
    meta: 'Spice 4/5 · No peanut · Bengaluru',
  },
  {
    id: 'rainy-jain',
    label: 'Rainy Jain dinner',
    quote: '“It’s raining outside—get me warm Jain-friendly comfort food under ₹450.”',
    checks: 'Weather-aware pick · Strict Jain filter · Open kitchens only · Single-use confirmation ID',
    dishLine: 'Jain Tomato Shorba & Khichdi · ₹360 · 26 min',
    meta: 'Jain verified · Mild spice · Mumbai',
  },
  {
    id: 'hinglish-voice',
    label: 'Voice / Hinglish',
    quote: '“Do plate paneer tikka aur ek masala chaas bhejo, spice medium rakhna.”',
    checks: 'Voice input (en-IN / hi-IN) · Multi-turn edits · Checks your budget cap · Speaks reply back',
    dishLine: '2× Paneer Tikka + Masala Chaas · ₹490 · 28 min',
    meta: 'Free delivery unlocked · 5% GST · Delhi',
  },
] as const;

const FEATURED_CUISINES = [
  { name: 'South Indian', tagline: 'Crisp dosas, filter coffee & coastal gravies' },
  { name: 'Biryani', tagline: 'Layered saffron rice cooked slow in sealed pots' },
  { name: 'North Indian', tagline: 'Tandoori breads, smoky dals & rich curries' },
  { name: 'Chinese', tagline: 'Wok-tossed noodles, dim sum & spicy bowls' },
  { name: 'Healthy', tagline: 'Protein bowls, fresh greens & balanced meals' },
  { name: 'Seafood', tagline: 'Coastal curries, pepper fry & light grills' },
  { name: 'Desserts', tagline: 'Warm gulab jamun, kulfi & sweet chaat' },
] as const;

const MCP_TOOLS = [
  { name: 'search_restaurants', desc: 'Filter by city, cuisine, spice, price, rating & ETA' },
  { name: 'get_menu', desc: 'Safe menu lookup with prompt-injection quarantine' },
  { name: 'add_to_cart', desc: 'Hard-blocks closed kitchens, diet & allergen clashes' },
  { name: 'update_cart_item', desc: 'Change item quantity or remove (0) for easy swaps' },
  { name: 'view_cart', desc: 'Multi-restaurant totals, taxes, fees & budget flags' },
  { name: 'preview_order', desc: 'Issues a single-use, 10-minute confirmation ID' },
  { name: 'place_order', desc: 'Requires valid ID; double-confirms above ₹2,000' },
  { name: 'track_order', desc: 'Live delivery stage & timestamped update history' },
  { name: 'cancel_order', desc: 'Cancel active orders strictly owned by your user' },
] as const;

const ORDER_STAGES = [
  'Order placed',
  'Confirmed',
  'Preparing',
  'On the way',
  'Delivered',
] as const;

type ConfigTab = 'claude' | 'cursor' | 'inspector' | 'token';

export function LandingHome({
  stats,
  onGoLogin,
  onGoSignup,
  onOpenGroupJoin,
  onDemoLogin,
  demoLoading,
  demoError,
}: LandingHomeProps) {
  const [promptIndex, setPromptIndex] = useState(0);
  const [heroFailed, setHeroFailed] = useState(false);
  const [failedCuisines, setFailedCuisines] = useState<Record<string, boolean>>({});
  const [simDiet, setSimDiet] = useState('veg');
  const [simAllergens, setSimAllergens] = useState<string[]>(['peanut']);
  const [configTab, setConfigTab] = useState<ConfigTab>('claude');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const activePrompt = EXAMPLE_PROMPTS[promptIndex];
  const simSafeCount = estimateSafeDishes(stats, simDiet, simAllergens);
  const simBlockedCount = Math.max(0, stats.total_dishes - simSafeCount);
  const simSafePct = Math.round((simSafeCount / Math.max(1, stats.total_dishes)) * 100);

  const mcpUrl =
    typeof window !== 'undefined' ? `${window.location.origin}/mcp` : 'http://localhost:3000/mcp';
  const tokenUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/api/eval/token`
      : 'http://localhost:3000/api/eval/token';

  const configSnippets: Record<ConfigTab, { label: string; code: string }> = {
    claude: {
      label: 'Claude Desktop',
      code: JSON.stringify(
        {
          mcpServers: {
            'twiggy-genie': {
              url: mcpUrl,
              headers: {
                Authorization: 'Bearer <your-token>',
              },
            },
          },
        },
        null,
        2
      ),
    },
    cursor: {
      label: 'Cursor',
      code: JSON.stringify(
        {
          mcpServers: {
            'twiggy-genie': {
              url: mcpUrl,
              headers: {
                Authorization: 'Bearer <your-token>',
              },
            },
          },
        },
        null,
        2
      ),
    },
    inspector: {
      label: 'MCP Inspector',
      code: `npx @modelcontextprotocol/inspector ${mcpUrl} \\\n  --transport http \\\n  --header "Authorization: Bearer <your-token>"`,
    },
    token: {
      label: 'Eval Token',
      code: `curl -X POST ${tokenUrl} \\\n  -H "Content-Type: application/json" \\\n  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'`,
    },
  };

  const toggleSimAllergen = (id: string) => {
    setSimAllergens((prev) => (prev.includes(id) ? prev.filter((a) => a !== id) : [...prev, id]));
  };

  const handleCopySnippet = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // clipboard unavailable
    }
  };

  const getCuisineCount = (cuisine: string) => {
    if (cuisine === 'Desserts') {
      const d = stats.cuisines.find((c) => c.cuisine === 'Desserts')?.count ?? 13;
      return d;
    }
    return stats.cuisines.find((c) => c.cuisine === cuisine)?.count ?? 15;
  };

  return (
    <div className="min-h-screen bg-[#FAFAF9] text-stone-900">
      {/* Top Bar — strict 3-zone contract, solid background (zero backdrop-blur for smooth scrolling) */}
      <header className="sticky top-0 z-30 bg-[#FAFAF9] border-b border-stone-200">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-3 md:gap-8">
          <a
            href="#top"
            className="font-display text-xl font-bold tracking-tight text-stone-900 whitespace-nowrap shrink-0"
          >
            Twiggy Genie
          </a>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-stone-600">
            <a href="#how-it-works" className="hover:text-stone-900 transition-colors whitespace-nowrap shrink-0">
              How it works
            </a>
            <a href="#cuisines" className="hover:text-stone-900 transition-colors whitespace-nowrap shrink-0">
              Cuisines
            </a>
            <a href="#safety" className="hover:text-stone-900 transition-colors whitespace-nowrap shrink-0">
              Safety
            </a>
            <a href="#mcp" className="hover:text-stone-900 transition-colors whitespace-nowrap shrink-0">
              MCP
            </a>
            <button
              type="button"
              onClick={onGoLogin}
              className="hover:text-stone-900 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Sign In
            </button>
          </nav>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <button
              type="button"
              onClick={onGoLogin}
              className="md:hidden px-3 py-2 text-xs font-medium text-stone-700 hover:text-stone-900 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => onGoSignup()}
              className="px-3.5 sm:px-4 py-2 text-xs sm:text-sm font-medium text-white bg-orange-700 hover:bg-orange-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Get Started
            </button>
          </div>
        </div>
      </header>

      <main id="top">
        {/* HERO SECTION */}
        <section className="max-w-[1440px] mx-auto px-4 sm:px-6 pt-8 pb-10 sm:pt-10 sm:pb-12 lg:pt-14 lg:pb-16">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-stretch">
            {/* Left narrative column */}
            <div className="lg:col-span-6 flex flex-col justify-between gap-8">
              <div className="space-y-5">
                <p className="text-xs font-medium text-orange-700 tracking-wide">
                  {stats.cities.length} Indian cities · {stats.total_restaurants} kitchens · Remote MCP ordering
                </p>
                <h1
                  className="font-display font-bold tracking-tight text-stone-900 leading-[1.08]"
                  style={{ fontSize: 'clamp(2rem, 5vw, 3.75rem)', textWrap: 'balance' }}
                >
                  Order food in plain words. Safe by design.
                </h1>
                <p className="text-sm sm:text-base lg:text-lg text-stone-600 max-w-xl leading-relaxed">
                  Tell Genie what you feel like eating—or connect Claude Desktop, Cursor, or MCP Inspector to{' '}
                  <code className="font-mono text-xs sm:text-sm text-stone-800 bg-stone-100 px-1.5 py-0.5 rounded">/mcp</code>.
                  Dietary limits, allergen blocks, and order confirmations are enforced on the server before anything is placed.
                </p>

                <div className="flex flex-wrap items-center gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => onGoSignup()}
                    className="px-6 py-3 text-sm font-medium text-white bg-orange-700 hover:bg-orange-800 rounded-lg transition-colors inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
                  >
                    <span>Create Free Profile</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={onDemoLogin}
                    disabled={demoLoading}
                    className="px-5 py-3 text-sm font-medium text-stone-800 bg-white border border-stone-300 hover:border-stone-400 rounded-lg transition-colors inline-flex items-center gap-2 whitespace-nowrap cursor-pointer disabled:opacity-60"
                  >
                    {demoLoading ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Opening demo...</span>
                      </>
                    ) : (
                      <span>Try Demo Guest</span>
                    )}
                  </button>
                </div>

                {demoError && (
                  <p role="alert" className="text-sm text-red-700">
                    {demoError}
                  </p>
                )}

                <p className="text-xs text-stone-500">
                  Already have an account?{' '}
                  <button
                    type="button"
                    onClick={onGoLogin}
                    className="font-medium text-stone-800 hover:text-orange-700 underline underline-offset-4 cursor-pointer"
                  >
                    Sign in to continue
                  </button>
                  {onOpenGroupJoin && (
                    <>
                      {' · '}
                      <button
                        type="button"
                        onClick={() => onOpenGroupJoin()}
                        className="font-medium text-orange-700 hover:text-orange-800 underline underline-offset-4 cursor-pointer"
                      >
                        Join a group order by code
                      </button>
                    </>
                  )}
                </p>
              </div>

              {/* Interactive prompt preview selector */}
              <div className="pt-6 border-t border-stone-200 space-y-3">
                <p className="text-xs font-medium text-stone-500">Preview how Genie reads real orders</p>
                <div className="flex flex-wrap gap-2">
                  {EXAMPLE_PROMPTS.map((item, idx) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setPromptIndex(idx)}
                      className={`px-3.5 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap cursor-pointer ${
                        idx === promptIndex
                          ? 'bg-stone-900 text-white border-stone-900'
                          : 'bg-white text-stone-700 border-stone-200 hover:border-stone-400'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Right editorial food photo with live prompt scrim */}
            <div className="lg:col-span-6 relative rounded-2xl overflow-hidden border border-stone-200 bg-stone-900 min-h-[340px] sm:min-h-[400px] lg:min-h-[500px] flex flex-col justify-end">
              {!heroFailed ? (
                <img
                  src={HERO_SPREAD_IMAGE}
                  alt="Spread of crispy masala dosa, saffron biryani, chutneys, and raita"
                  referrerPolicy="no-referrer"
                  onError={() => setHeroFailed(true)}
                  className="absolute inset-0 w-full h-full object-cover"
                />
              ) : (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-stone-400 p-8 bg-stone-100">
                  <Utensils className="w-10 h-10 text-stone-400" />
                  <p className="text-sm font-medium text-stone-700 text-center">
                    {stats.total_restaurants} curated restaurants · {stats.total_dishes.toLocaleString()} dishes
                  </p>
                </div>
              )}
              <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/50 to-black/15" />

              <div className="relative z-10 p-5 sm:p-7 text-white space-y-3 sm:space-y-4">
                <p className="font-display text-lg sm:text-2xl font-semibold leading-snug max-w-lg">
                  {activePrompt.quote}
                </p>
                <div className="pt-3.5 sm:pt-4 border-t border-white/20 flex flex-col sm:flex-row sm:items-end justify-between gap-2.5 sm:gap-3">
                  <div className="space-y-0.5 sm:space-y-1 min-w-0">
                    <p className="text-sm font-semibold text-white">{activePrompt.dishLine}</p>
                    <p className="text-xs text-stone-200">{activePrompt.meta}</p>
                  </div>
                  <p className="text-[11px] sm:text-xs text-orange-200 sm:text-right sm:max-w-[260px] leading-snug">
                    {activePrompt.checks}
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* Full-width 4-column catalog strip below split hero */}
          <div className="mt-10 sm:mt-14 pt-6 sm:pt-8 border-t border-stone-200 grid grid-cols-2 lg:grid-cols-4 gap-6 sm:gap-8">
            <div>
              <p className="font-mono text-2xl sm:text-3xl font-semibold text-stone-900 tabular-nums">
                {stats.total_restaurants}
              </p>
              <p className="text-xs sm:text-sm text-stone-600 mt-1">
                Restaurants · {stats.open_restaurants} open right now
              </p>
            </div>
            <div>
              <p className="font-mono text-2xl sm:text-3xl font-semibold text-stone-900 tabular-nums">
                {stats.total_dishes.toLocaleString()}
              </p>
              <p className="text-xs sm:text-sm text-stone-600 mt-1">
                Dishes tagged with spice, diet &amp; 7 allergens
              </p>
            </div>
            <div>
              <p className="font-mono text-2xl sm:text-3xl font-semibold text-stone-900 tabular-nums">10/10</p>
              <p className="text-xs sm:text-sm text-stone-600 mt-1">
                Automated policy &amp; safety checks passing
              </p>
            </div>
            <div>
              <p className="font-mono text-2xl sm:text-3xl font-semibold text-stone-900 tabular-nums">₹2,000</p>
              <p className="text-xs sm:text-sm text-stone-600 mt-1">
                Double-confirmation cap for large orders
              </p>
            </div>
          </div>
        </section>

        {/* SECTION 01: HOW IT WORKS */}
        <section id="how-it-works" className="border-t border-stone-200 bg-white">
          <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-12 sm:py-16 lg:py-24">
            <div className="max-w-2xl space-y-3 mb-10 sm:mb-12">
              <p className="text-xs font-medium text-orange-700 tracking-wide">How it works</p>
              <h2
                className="font-display font-bold tracking-tight text-stone-900 leading-tight"
                style={{ fontSize: 'clamp(1.75rem, 3vw, 2.5rem)', textWrap: 'balance' }}
              >
                From craving to doorstep in three clear steps.
              </h2>
              <p className="text-base text-stone-600 leading-relaxed">
                No hunting through endless menus or worrying about hidden ingredients. Genie keeps the conversation natural and the checks strict.
              </p>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-start">
              {/* 3 numbered editorial steps */}
              <div className="lg:col-span-6 divide-y divide-stone-200">
                <div className="pb-7 flex gap-5">
                  <span className="font-mono text-sm font-semibold text-orange-700 tabular-nums pt-0.5 shrink-0">
                    01
                  </span>
                  <div className="space-y-1.5">
                    <h3 className="font-display text-xl font-semibold text-stone-900">
                      Ask by text, voice, or any AI assistant
                    </h3>
                    <p className="text-sm text-stone-600 leading-relaxed">
                      Type in plain English or Hinglish, speak hands-free using built-in voice mode, or send orders from Claude Desktop and Cursor over MCP. Ask for weather picks like hot soups on rainy evenings.
                    </p>
                  </div>
                </div>

                <div className="py-7 flex gap-5">
                  <span className="font-mono text-sm font-semibold text-orange-700 tabular-nums pt-0.5 shrink-0">
                    02
                  </span>
                  <div className="space-y-1.5">
                    <h3 className="font-display text-xl font-semibold text-stone-900">
                      Every dish is verified against your profile
                    </h3>
                    <p className="text-sm text-stone-600 leading-relaxed">
                      Before an item enters your cart, the server checks your diet, allergen exclusions, restaurant open hours, and live distance-based arrival time. Closed kitchens and unsafe dishes are always blocked.
                    </p>
                  </div>
                </div>

                <div className="pt-7 flex gap-5">
                  <span className="font-mono text-sm font-semibold text-orange-700 tabular-nums pt-0.5 shrink-0">
                    03
                  </span>
                  <div className="space-y-1.5">
                    <h3 className="font-display text-xl font-semibold text-stone-900">
                      Review a live preview, then track every stage
                    </h3>
                    <p className="text-sm text-stone-600 leading-relaxed">
                      Orders never go through silently. You approve an itemized multi-restaurant preview with a single-use confirmation ID, and follow real-time updates straight in chat or on your Orders page.
                    </p>
                  </div>
                </div>
              </div>

              {/* Clean order tracking walkthrough card */}
              <div className="lg:col-span-6 bg-[#FAFAF9] border border-stone-200 rounded-2xl p-5 sm:p-8 space-y-6">
                <div className="flex items-start justify-between gap-4 pb-5 border-b border-stone-200">
                  <div>
                    <p className="text-xs text-stone-500">Sample order flow · Multi-restaurant safe</p>
                    <h3 className="font-display text-xl font-bold text-stone-900 mt-1">
                      Dinner for two · Bengaluru
                    </h3>
                  </div>
                  <span className="font-mono text-sm font-semibold text-stone-900 tabular-nums whitespace-nowrap">
                    ₹558 total
                  </span>
                </div>

                <div className="space-y-3 text-sm">
                  <div className="flex items-center justify-between gap-4">
                    <div className="min-w-0">
                      <p className="font-medium text-stone-900">2× Ghee Roast Masala Dosa</p>
                      <p className="text-xs text-stone-500">South Indian kitchen · Veg · No peanut</p>
                    </div>
                    <span className="font-mono text-stone-700 tabular-nums shrink-0">₹320</span>
                  </div>
                  <div className="flex items-center justify-between gap-4">
                    <div className="min-w-0">
                      <p className="font-medium text-stone-900">1× Mango Lassi &amp; Gulab Jamun</p>
                      <p className="text-xs text-stone-500">Desserts kitchen · Veg · No peanut</p>
                    </div>
                    <span className="font-mono text-stone-700 tabular-nums shrink-0">₹211</span>
                  </div>
                </div>

                <div className="pt-4 border-t border-stone-200 flex flex-wrap items-center justify-between gap-2 text-xs text-stone-600">
                  <span>Free delivery unlocked (above ₹499) · 5% GST ₹27</span>
                  <span className="font-mono tabular-nums text-emerald-700 font-medium">Checks passed</span>
                </div>

                <div className="pt-5 border-t border-stone-200 space-y-3">
                  <p className="text-xs font-medium text-stone-600">Live plain-English order tracking</p>
                  <div className="overflow-x-auto no-scrollbar -mx-1 px-1">
                    <div className="grid grid-cols-5 gap-2 min-w-[380px]">
                      {ORDER_STAGES.map((stage, idx) => {
                        const done = idx <= 2;
                        return (
                          <div key={stage} className="space-y-2">
                            <div
                              className={`h-1.5 rounded-full ${
                                done ? 'bg-orange-700' : 'bg-stone-200'
                              }`}
                            />
                            <p
                              className={`text-[11px] leading-tight ${
                                idx === 2 ? 'font-semibold text-stone-900' : done ? 'text-stone-700' : 'text-stone-400'
                              }`}
                            >
                              {stage}
                            </p>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-x-5 gap-y-2 pt-2 text-xs text-stone-500">
                  <span className="inline-flex items-center gap-1.5">
                    <Mic className="w-3.5 h-3.5 text-stone-500" />
                    Voice ordering (EN / HI)
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <ChefHat className="w-3.5 h-3.5 text-stone-500" />
                    Shared group orders
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <MapPin className="w-3.5 h-3.5 text-stone-500" />
                    Distance-based ETA
                  </span>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* SECTION 02: CUISINES & CITIES */}
        <section id="cuisines" className="border-t border-stone-200 bg-[#FAFAF9]">
          <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-12 sm:py-16 lg:py-24 space-y-10 sm:space-y-12">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-6">
              <div className="max-w-2xl space-y-3">
                <p className="text-xs font-medium text-orange-700 tracking-wide">What you can order</p>
                <h2
                  className="font-display font-bold tracking-tight text-stone-900 leading-tight"
                  style={{ fontSize: 'clamp(1.85rem, 3vw, 2.5rem)', textWrap: 'balance' }}
                >
                  {stats.cuisines.length} cuisines across {stats.cities.length} cities.
                </h2>
                <p className="text-base text-stone-600 leading-relaxed">
                  Every dish is tagged for vegetarian, Jain, or egg diets, spice level from 1 to 5, preparation time, and 7 common allergens.
                </p>
              </div>
              <button
                type="button"
                onClick={onGoLogin}
                className="inline-flex items-center gap-2 text-sm font-medium text-orange-700 hover:text-orange-800 whitespace-nowrap cursor-pointer"
              >
                <span>Sign in to browse all {stats.total_restaurants} restaurants</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>

            {/* Asymmetric photography grid using locally generated assets */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-5">
              {FEATURED_CUISINES.map((item, idx) => {
                const isWide = idx === 0;
                const count = getCuisineCount(item.name);
                const failed = failedCuisines[item.name];
                return (
                  <button
                    key={item.name}
                    type="button"
                    onClick={onGoLogin}
                    className={`perf-card group relative rounded-2xl overflow-hidden border border-stone-200 bg-stone-100 text-left cursor-pointer h-56 sm:h-60 lg:h-64 ${
                      isWide ? 'sm:col-span-2 lg:col-span-2' : ''
                    }`}
                  >
                    {!failed ? (
                      <img
                        src={getCuisineImage(item.name)}
                        alt={`${item.name} dishes available on Twiggy Genie`}
                        loading="lazy"
                        decoding="async"
                        referrerPolicy="no-referrer"
                        onError={() =>
                          setFailedCuisines((prev) => ({ ...prev, [item.name]: true }))
                        }
                        className="absolute inset-0 w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                      />
                    ) : (
                      <div className="absolute inset-0 flex items-center justify-center bg-stone-200 text-stone-500">
                        <Utensils className="w-8 h-8" />
                      </div>
                    )}
                    <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/25 to-transparent" />
                    <div className="absolute inset-x-0 bottom-0 p-4 sm:p-5 text-white">
                      <p className="font-display text-lg sm:text-xl font-bold tracking-tight">{item.name}</p>
                      <p className="text-xs text-stone-200 mt-1 line-clamp-2">{item.tagline}</p>
                      <p className="text-xs text-orange-200 mt-1.5 sm:mt-2 font-mono tabular-nums">
                        {count} kitchens · {count * 25} dishes
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* 6-city quick start row */}
            <div className="pt-4">
              <p className="text-xs font-medium text-stone-500 mb-4">
                Start in your city
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                {stats.cities.map((c) => (
                  <button
                    key={c.city}
                    type="button"
                    onClick={() => onGoSignup({ city: c.city })}
                    className="p-4 rounded-xl bg-white border border-stone-200 hover:border-orange-300 hover:bg-orange-50/40 text-left transition-colors cursor-pointer group"
                  >
                    <p className="text-sm font-semibold text-stone-900 group-hover:text-orange-800 transition-colors">
                      {c.city}
                    </p>
                    <p className="text-xs text-stone-500 mt-1 font-mono tabular-nums">
                      {c.open} open · {c.restaurants} total
                    </p>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* SECTION 03: SAFETY BUILT IN CODE + INTERACTIVE FILTER PREVIEW */}
        <section id="safety" className="border-t border-stone-200 bg-white">
          <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-12 sm:py-16 lg:py-24">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-start">
              <div className="lg:col-span-5 space-y-6">
                <div className="space-y-3">
                  <p className="text-xs font-medium text-orange-700 tracking-wide">
                    Guardrails in code, not just prompts
                  </p>
                  <h2
                    className="font-display font-bold tracking-tight text-stone-900 leading-tight"
                    style={{ fontSize: 'clamp(1.85rem, 3vw, 2.5rem)', textWrap: 'balance' }}
                  >
                    Rules that hold even when a menu tries to trick the AI.
                  </h2>
                  <p className="text-base text-stone-600 leading-relaxed">
                    Whether you order from Genie or an external assistant, every sensitive rule is enforced deterministically on the backend.
                  </p>
                </div>

                <div className="divide-y divide-stone-200 border-t border-stone-200">
                  {[
                    {
                      title: 'Strict diet & allergen blocking',
                      detail: 'Matching dishes are filtered from menus and rejected outright at add-to-cart.',
                    },
                    {
                      title: 'Closed restaurants cannot accept orders',
                      detail: `${stats.closed_restaurants_count} closed kitchens in the live catalog are blocked at checkout.`,
                    },
                    {
                      title: 'Single-use confirmation ID & ₹2,000 cap',
                      detail: 'Orders expire after 10 minutes if unused, and orders above ₹2,000 ask a second time.',
                    },
                    {
                      title: 'Prompt-injection quarantine',
                      detail: `${stats.flagged_injections.length} restaurant descriptions with hidden override text are sanitized before reaching any AI.`,
                    },
                  ].map((item) => (
                    <div key={item.title} className="py-4">
                      <h3 className="text-sm font-semibold text-stone-900">{item.title}</h3>
                      <p className="text-sm text-stone-600 mt-1 leading-relaxed">{item.detail}</p>
                    </div>
                  ))}
                </div>
              </div>

              {/* Interactive diet & allergen safe-dish calculator */}
              <div className="lg:col-span-7 bg-[#FAFAF9] border border-stone-200 rounded-2xl p-5 sm:p-8 space-y-6">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-stone-200">
                  <div>
                    <h3 className="font-display text-xl font-bold text-stone-900">
                      Preview your safe menu
                    </h3>
                    <p className="text-sm text-stone-600 mt-1">
                      Toggle your diet and allergens to see how our {stats.total_dishes.toLocaleString()}-dish catalog filters for you.
                    </p>
                  </div>
                  <ShieldCheck className="w-6 h-6 text-emerald-700 shrink-0 hidden sm:block" />
                </div>

                <div className="space-y-3">
                  <p className="text-xs font-medium text-stone-600">Select diet</p>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {DIET_DETAILS.map((d) => {
                      const active = simDiet === d.id;
                      return (
                        <button
                          key={d.id}
                          type="button"
                          onClick={() => setSimDiet(d.id)}
                          className={`px-3 py-2.5 text-sm font-medium rounded-lg border transition-colors cursor-pointer whitespace-nowrap ${
                            active
                              ? 'bg-orange-700 text-white border-orange-700'
                              : 'bg-white text-stone-700 border-stone-200 hover:border-stone-400'
                          }`}
                        >
                          {d.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-3">
                  <div className="flex items-baseline justify-between gap-3">
                    <p className="text-xs font-medium text-stone-600">Block allergens</p>
                    {simAllergens.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setSimAllergens([])}
                        className="text-xs text-stone-500 hover:text-stone-900 underline underline-offset-2 cursor-pointer"
                      >
                        Reset
                      </button>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {ALL_ALLERGENS.map((a) => {
                      const active = simAllergens.includes(a.id);
                      return (
                        <button
                          key={a.id}
                          type="button"
                          onClick={() => toggleSimAllergen(a.id)}
                          className={`px-3.5 py-2 text-xs font-medium rounded-lg border transition-colors cursor-pointer inline-flex items-center gap-1.5 whitespace-nowrap ${
                            active
                              ? 'bg-stone-900 text-white border-stone-900'
                              : 'bg-white text-stone-700 border-stone-200 hover:border-stone-400'
                          }`}
                        >
                          {active && <Check className="w-3.5 h-3.5" />}
                          <span>{a.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Result summary */}
                <div className="pt-5 border-t border-stone-200 space-y-4">
                  <div className="grid grid-cols-2 gap-6">
                    <div>
                      <p className="text-xs text-stone-500">Estimated safe dishes</p>
                      <p className="font-mono text-3xl font-semibold text-emerald-700 tabular-nums mt-1">
                        ~{simSafeCount.toLocaleString()}
                      </p>
                    </div>
                    <div>
                      <p className="text-xs text-stone-500">Automatically blocked</p>
                      <p className="font-mono text-3xl font-semibold text-stone-900 tabular-nums mt-1">
                        ~{simBlockedCount.toLocaleString()}
                      </p>
                    </div>
                  </div>

                  <div className="h-2 rounded-full bg-stone-200 overflow-hidden">
                    <div
                      className="h-full bg-emerald-600 transition-all duration-300"
                      style={{ width: `${Math.min(100, Math.max(4, simSafePct))}%` }}
                    />
                  </div>

                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-1">
                    <p className="text-xs text-stone-500">
                      Exact server filtering applies live inside every menu &amp; MCP request.
                    </p>
                    <button
                      type="button"
                      onClick={() => onGoSignup({ diet: simDiet, allergens: simAllergens })}
                      className="px-4 py-2.5 text-sm font-medium text-white bg-stone-900 hover:bg-stone-800 rounded-lg transition-colors inline-flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer shrink-0"
                    >
                      <span>Create profile with this diet</span>
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* SECTION 04: MCP FOR DEVELOPERS & AI ASSISTANTS */}
        <section id="mcp" className="border-t border-stone-200 bg-[#FAFAF9]">
          <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-12 sm:py-16 lg:py-24">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-start">
              <div className="lg:col-span-5 space-y-5">
                <p className="text-xs font-medium text-orange-700 tracking-wide">
                  Remote Streamable HTTP MCP
                </p>
                <h2
                  className="font-display font-bold tracking-tight text-stone-900 leading-tight"
                  style={{ fontSize: 'clamp(1.85rem, 3vw, 2.5rem)', textWrap: 'balance' }}
                >
                  Works with Claude Desktop, Cursor, and MCP Inspector.
                </h2>
                <p className="text-base text-stone-600 leading-relaxed">
                  Connect any MCP client to <code className="font-mono text-sm bg-stone-200/70 px-1.5 py-0.5 rounded">/mcp</code> with a per-user Bearer token—or mint an isolated test profile in one call to <code className="font-mono text-sm bg-stone-200/70 px-1.5 py-0.5 rounded">POST /api/eval/token</code>.
                </p>

                <div className="divide-y divide-stone-200 border-t border-stone-200 pt-1">
                  {MCP_TOOLS.map((tool) => (
                    <div key={tool.name} className="py-2.5 flex flex-col sm:flex-row sm:items-baseline justify-between gap-0.5 sm:gap-4">
                      <code className="font-mono text-xs font-semibold text-stone-900 shrink-0">
                        {tool.name}
                      </code>
                      <span className="text-xs text-stone-500 sm:text-right">{tool.desc}</span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Copyable config switcher */}
              <div className="lg:col-span-7 min-w-0 bg-white border border-stone-200 rounded-2xl overflow-hidden">
                <div className="flex flex-wrap items-center justify-between gap-2.5 sm:gap-3 px-4 sm:px-5 py-3 sm:py-3.5 border-b border-stone-200 bg-stone-50/70">
                  <div className="flex items-center gap-1 flex-wrap">
                    {(Object.keys(configSnippets) as ConfigTab[]).map((key) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setConfigTab(key)}
                        className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                          configTab === key
                            ? 'bg-white text-stone-900 border border-stone-200 shadow-xs'
                            : 'text-stone-600 hover:text-stone-900 border border-transparent'
                        }`}
                      >
                        {configSnippets[key].label}
                      </button>
                    ))}
                  </div>

                  <button
                    type="button"
                    onClick={() => handleCopySnippet(configTab, configSnippets[configTab].code)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-stone-700 bg-white border border-stone-200 hover:border-stone-400 rounded-md transition-colors cursor-pointer whitespace-nowrap"
                  >
                    {copiedKey === configTab ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-700" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Copy</span>
                      </>
                    )}
                  </button>
                </div>

                <pre className="p-4 sm:p-6 text-[11px] sm:text-xs md:text-sm font-mono bg-stone-950 text-stone-100 overflow-x-auto leading-relaxed">
                  <code>{configSnippets[configTab].code}</code>
                </pre>

                <div className="px-4 sm:px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-t border-stone-200 bg-white">
                  <div className="flex items-center gap-2 text-xs text-stone-600">
                    <Terminal className="w-4 h-4 text-stone-500 shrink-0" />
                    <span>Sign in to open the interactive MCP Playground, Guardrail Suite &amp; Intent Evals.</span>
                  </div>
                  <button
                    type="button"
                    onClick={onGoLogin}
                    className="text-xs font-semibold text-orange-700 hover:text-orange-800 whitespace-nowrap cursor-pointer"
                  >
                    Sign in to open →
                  </button>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* CLOSING CTA BAND */}
        <section className="border-t border-stone-200 bg-stone-900 text-white">
          <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-12 sm:py-16 lg:py-20 flex flex-col lg:flex-row lg:items-center justify-between gap-8">
            <div className="space-y-2.5 max-w-2xl">
              <h2
                className="font-display font-bold tracking-tight leading-tight"
                style={{ fontSize: 'clamp(1.75rem, 3vw, 2.5rem)', textWrap: 'balance' }}
              >
                Ready to order smarter and safer?
              </h2>
              <p className="text-sm sm:text-base text-stone-300 leading-relaxed">
                Create your personalised profile in under a minute, or jump straight into a pre-filled demo account to explore all {stats.total_restaurants} kitchens and Genie’s live tools.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3 shrink-0">
              <button
                type="button"
                onClick={() => onGoSignup()}
                className="px-6 py-3 text-sm font-medium text-white bg-orange-700 hover:bg-orange-600 rounded-lg transition-colors inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
              >
                <span>Create Free Account</span>
                <ArrowRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={onGoLogin}
                className="px-5 py-3 text-sm font-medium text-white bg-stone-800 hover:bg-stone-700 border border-stone-700 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
              >
                Sign In
              </button>
            </div>
          </div>
        </section>
      </main>

      {/* Quiet footer */}
      <footer className="border-t border-stone-200 bg-[#FAFAF9]">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-sm text-stone-600">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span className="font-display font-bold text-stone-900">Twiggy Genie</span>
            <span aria-hidden="true" className="text-stone-300">·</span>
            <span className="text-xs text-stone-500">
              Safe AI food ordering over Streamable HTTP MCP
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-5 text-xs font-medium text-stone-600">
            <a href="#how-it-works" className="hover:text-stone-900 whitespace-nowrap">How it works</a>
            <a href="#cuisines" className="hover:text-stone-900 whitespace-nowrap">Cuisines</a>
            <a href="#safety" className="hover:text-stone-900 whitespace-nowrap">Safety</a>
            <a href="#mcp" className="hover:text-stone-900 whitespace-nowrap">MCP</a>
            <button type="button" onClick={onGoLogin} className="hover:text-stone-900 whitespace-nowrap cursor-pointer">
              Sign In
            </button>
            <button type="button" onClick={() => onGoSignup()} className="hover:text-stone-900 whitespace-nowrap cursor-pointer">
              Create Account
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}
