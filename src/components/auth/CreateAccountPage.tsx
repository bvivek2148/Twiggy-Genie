import { useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Mail,
  MapPin,
  ShieldCheck,
  User,
  Utensils,
} from 'lucide-react';
import { api } from '../../lib/api';
import { ALL_ALLERGENS, ALL_CITIES, getCuisineImage } from '../../lib/images';
import type { UserProfile } from '../../shared/types';
import {
  BUDGET_PRESETS,
  CITY_DEFAULT_ADDRESS,
  DIET_DETAILS,
  estimateSafeDishes,
  getDietInfo,
  getPasswordStrength,
  type PublicCatalogSummary,
} from './shared';

interface CreateAccountPageProps {
  stats: PublicCatalogSummary;
  initialCity?: string;
  initialDiet?: string;
  initialAllergens?: string[];
  onAuthenticated: (token: string, user: UserProfile) => void;
  onGoHome: () => void;
  onGoLogin: () => void;
  onDemoLogin: () => Promise<void>;
  demoLoading: boolean;
  demoError: string | null;
}

export function CreateAccountPage({
  stats,
  initialCity = 'Bengaluru',
  initialDiet = 'veg',
  initialAllergens,
  onAuthenticated,
  onGoHome,
  onGoLogin,
  onDemoLogin,
  demoLoading,
  demoError,
}: CreateAccountPageProps) {
  const [step, setStep] = useState<1 | 2>(1);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [city, setCity] = useState(initialCity);
  const [address, setAddress] = useState('');
  const [diet, setDiet] = useState(initialDiet);
  const [allergens, setAllergens] = useState<string[]>(initialAllergens ?? ['peanut']);
  const [budget, setBudget] = useState(500);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [imageFailed, setImageFailed] = useState(false);

  const busy = loading || demoLoading;
  const activeError = error ?? demoError;
  const strength = getPasswordStrength(password);
  const dietInfo = getDietInfo(diet);
  const cityStats = stats.cities.find((c) => c.city === city) ?? stats.cities[0];
  const estimatedSafe = estimateSafeDishes(stats, diet, allergens);

  const toggleAllergen = (id: string) => {
    setAllergens((prev) => (prev.includes(id) ? prev.filter((a) => a !== id) : [...prev, id]));
  };

  const handleNextStep = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!name.trim()) {
      setError('Please enter your full name.');
      return;
    }
    if (!email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setError('Please enter a valid email address.');
      return;
    }
    if (password.length < 6) {
      setError('Please choose a password with at least 6 characters.');
      return;
    }
    setStep(2);
  };

  const handleCreateAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await api.signup({
        name: name.trim(),
        email: email.trim(),
        password,
        city,
        address: address.trim() || CITY_DEFAULT_ADDRESS[city],
        diet,
        allergens,
        budget: Math.max(100, Math.min(50000, Number(budget) || 500)),
      });
      onAuthenticated(res.token, res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create your account. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#FAFAF9] flex flex-col">
      {/* Clean single-row header */}
      <header className="bg-[#FAFAF9] border-b border-stone-200">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-4 sm:gap-8">
          <button
            type="button"
            onClick={onGoHome}
            className="font-display text-xl font-bold tracking-tight text-stone-900 whitespace-nowrap shrink-0 cursor-pointer hover:text-orange-700 transition-colors"
          >
            Twiggy Genie
          </button>

          <button
            type="button"
            onClick={onGoHome}
            className="hidden sm:inline-flex items-center gap-1.5 text-sm font-medium text-stone-600 hover:text-stone-900 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to home</span>
          </button>

          <button
            type="button"
            onClick={onGoLogin}
            className="px-4 py-2 text-sm font-medium text-stone-900 bg-white border border-stone-300 hover:border-stone-400 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Sign In
          </button>
        </div>
      </header>

      {/* Main 2-column onboarding workspace */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 py-6 sm:py-10 lg:py-12">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-start">
          {/* Left live profile preview & editorial context (moves below form on mobile/tablet) */}
          <div className="order-2 lg:order-1 lg:col-span-5 space-y-6 lg:sticky lg:top-8">
            <div className="hidden lg:block space-y-3">
              <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-stone-900 leading-tight">
                Create your safe food profile.
              </h1>
              <p className="text-sm text-stone-600 leading-relaxed max-w-md">
                Set your diet, allergies, and city once. Genie and every connected MCP assistant enforce them automatically on every menu search and cart addition.
              </p>
            </div>

            {/* Live profile preview card */}
            <div className="bg-white border border-stone-200 rounded-2xl overflow-hidden">
              <div className="relative h-40 bg-stone-100">
                {!imageFailed ? (
                  <img
                    src={getCuisineImage('North Indian')}
                    alt="Warm Indian meal with dal, flatbread, and fresh garnishes"
                    referrerPolicy="no-referrer"
                    onError={() => setImageFailed(true)}
                    className="absolute inset-0 w-full h-full object-cover"
                  />
                ) : (
                  <div className="absolute inset-0 flex items-center justify-center text-stone-400">
                    <Utensils className="w-8 h-8" />
                  </div>
                )}
                <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/30 to-transparent" />
                <div className="absolute inset-x-0 bottom-0 p-4 sm:p-5 text-white">
                  <p className="text-xs text-stone-200">Your live ordering profile</p>
                  <p className="font-display text-xl font-bold tracking-tight truncate">
                    {name.trim() || 'Your Name'}
                  </p>
                </div>
              </div>

              <div className="p-4 sm:p-6 space-y-4">
                <div className="grid grid-cols-2 gap-4 pb-4 border-b border-stone-200">
                  <div>
                    <p className="text-xs text-stone-500">City</p>
                    <p className="text-sm font-semibold text-stone-900 mt-0.5">{city}</p>
                    <p className="text-xs text-stone-500 mt-0.5 font-mono tabular-nums">
                      {cityStats.open} of {cityStats.restaurants} open
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-stone-500">Default budget</p>
                    <p className="text-sm font-semibold text-stone-900 mt-0.5 font-mono tabular-nums">
                      ₹{budget.toLocaleString()}
                    </p>
                    <p className="text-xs text-stone-500 mt-0.5">Soft warning above cap</p>
                  </div>
                </div>

                <div className="space-y-3 pb-4 border-b border-stone-200">
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <p className="text-xs text-stone-500">Diet rule</p>
                      <p className="text-sm font-semibold text-stone-900 mt-0.5">{dietInfo.label}</p>
                      <p className="text-xs text-stone-500 mt-0.5">{dietInfo.description}</p>
                    </div>
                  </div>
                  <div>
                    <p className="text-xs text-stone-500">Allergens blocked</p>
                    <p className="text-sm font-medium text-stone-900 mt-0.5">
                      {allergens.length > 0
                        ? allergens
                            .map((id) => ALL_ALLERGENS.find((a) => a.id === id)?.label ?? id)
                            .join(' · ')
                        : 'None selected'}
                    </p>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-4">
                  <div className="flex items-center gap-2 text-xs text-stone-600">
                    <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
                    <span>Estimated safe dishes across catalog</span>
                  </div>
                  <span className="font-mono text-lg font-semibold text-stone-900 tabular-nums">
                    ~{estimatedSafe.toLocaleString()}
                  </span>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={onDemoLogin}
              disabled={busy}
              className="w-full text-left p-4 rounded-xl bg-white border border-stone-200 hover:border-orange-300 hover:bg-orange-50/40 transition-colors cursor-pointer disabled:opacity-60 flex items-center justify-between gap-4"
            >
              <div>
                <p className="text-sm font-semibold text-stone-900">
                  {demoLoading ? 'Starting demo account...' : 'Want to look around first? Try Demo Guest'}
                </p>
                <p className="text-xs text-stone-500 mt-0.5">
                  Instant access · Aarav Rao · Veg · No Peanut · Bengaluru
                </p>
              </div>
              {demoLoading ? (
                <Loader2 className="w-4 h-4 text-orange-700 animate-spin shrink-0" />
              ) : (
                <ArrowRight className="w-4 h-4 text-orange-700 shrink-0" />
              )}
            </button>
          </div>

          {/* Right 2-step guided form (first on mobile/tablet) */}
          <div className="order-1 lg:order-2 lg:col-span-7 space-y-4">
            <div className="lg:hidden space-y-2">
              <button
                type="button"
                onClick={onGoHome}
                className="sm:hidden inline-flex items-center gap-1.5 text-sm font-medium text-stone-600 hover:text-stone-900 cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Back to home</span>
              </button>
              <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-stone-900 leading-tight">
                Create your safe food profile.
              </h1>
              <p className="text-sm text-stone-600 leading-relaxed">
                Set your diet, allergies, and city once—enforced across Genie and every MCP client.
              </p>
            </div>

            <div className="bg-white border border-stone-200 rounded-2xl p-4 sm:p-8 lg:p-9 space-y-6 sm:space-y-7">
              {/* Step progress bar */}
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-medium text-orange-700 tabular-nums">
                    Step {step} of 2 · {step === 1 ? 'Account details' : 'Food safety profile'}
                  </p>
                  <button
                    type="button"
                    onClick={onGoLogin}
                    className="text-xs font-medium text-stone-600 hover:text-stone-900 underline underline-offset-4 cursor-pointer whitespace-nowrap"
                  >
                    Already have an account? Sign in
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      setError(null);
                      setStep(1);
                    }}
                    className={`flex items-center gap-2.5 pb-3 border-b-2 text-left transition-colors cursor-pointer ${
                      step === 1 ? 'border-orange-700 text-stone-900' : 'border-emerald-600 text-stone-700'
                    }`}
                  >
                    <span
                      className={`w-6 h-6 rounded-full text-xs font-semibold flex items-center justify-center shrink-0 tabular-nums ${
                        step === 1 ? 'bg-orange-700 text-white' : 'bg-emerald-600 text-white'
                      }`}
                    >
                      {step > 1 ? <Check className="w-3.5 h-3.5" /> : '1'}
                    </span>
                    <span className="text-xs sm:text-sm font-medium whitespace-nowrap">Your account</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      if (name.trim() && email.trim() && password.length >= 6) {
                        setError(null);
                        setStep(2);
                      }
                    }}
                    className={`flex items-center gap-2 sm:gap-2.5 pb-3 border-b-2 text-left transition-colors ${
                      step === 2 ? 'border-orange-700 text-stone-900' : 'border-stone-200 text-stone-400'
                    } ${name.trim() && email.trim() && password.length >= 6 ? 'cursor-pointer' : 'cursor-default'}`}
                  >
                    <span
                      className={`w-6 h-6 rounded-full text-xs font-semibold flex items-center justify-center shrink-0 tabular-nums ${
                        step === 2 ? 'bg-orange-700 text-white' : 'bg-stone-100 text-stone-500'
                      }`}
                    >
                      2
                    </span>
                    <span className="text-xs sm:text-sm font-medium whitespace-nowrap">Diet &amp; delivery</span>
                  </button>
                </div>
              </div>

              {step === 1 ? (
                <form onSubmit={handleNextStep} className="space-y-5" noValidate>
                  <div>
                    <label htmlFor="signup-name" className="block text-sm font-medium text-stone-800 mb-1.5">
                      Full name
                    </label>
                    <div className="relative">
                      <User className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="signup-name"
                        type="text"
                        required
                        autoComplete="name"
                        value={name}
                        onChange={(e) => {
                          setName(e.target.value);
                          if (error) setError(null);
                        }}
                        placeholder="Priya Nair"
                        className="w-full pl-10 pr-4 py-3 text-sm bg-white border border-stone-300 rounded-lg text-stone-900 placeholder:text-stone-400 focus:border-orange-700 focus:outline-none transition-colors"
                      />
                    </div>
                  </div>

                  <div>
                    <label htmlFor="signup-email" className="block text-sm font-medium text-stone-800 mb-1.5">
                      Email address
                    </label>
                    <div className="relative">
                      <Mail className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="signup-email"
                        type="email"
                        required
                        autoComplete="email"
                        value={email}
                        onChange={(e) => {
                          setEmail(e.target.value);
                          if (error) setError(null);
                        }}
                        placeholder="priya@example.com"
                        className="w-full pl-10 pr-4 py-3 text-sm bg-white border border-stone-300 rounded-lg text-stone-900 placeholder:text-stone-400 focus:border-orange-700 focus:outline-none transition-colors"
                      />
                    </div>
                  </div>

                  <div>
                    <label htmlFor="signup-password" className="block text-sm font-medium text-stone-800 mb-1.5">
                      Create password
                    </label>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="signup-password"
                        type={showPassword ? 'text' : 'password'}
                        required
                        minLength={6}
                        autoComplete="new-password"
                        value={password}
                        onChange={(e) => {
                          setPassword(e.target.value);
                          if (error) setError(null);
                        }}
                        placeholder="At least 6 characters"
                        className="w-full pl-10 pr-11 py-3 text-sm bg-white border border-stone-300 rounded-lg text-stone-900 placeholder:text-stone-400 focus:border-orange-700 focus:outline-none transition-colors"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        className="w-9 h-9 flex items-center justify-center text-stone-400 hover:text-stone-700 rounded-md absolute right-1.5 top-1/2 -translate-y-1/2 cursor-pointer transition-colors"
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>

                    {/* Password strength bar */}
                    <div className="mt-2.5 space-y-1.5">
                      <div className="grid grid-cols-4 gap-1.5">
                        {[1, 2, 3, 4].map((seg) => (
                          <div
                            key={seg}
                            className={`h-1 rounded-full transition-colors ${
                              strength.score >= seg ? strength.barClass : 'bg-stone-200'
                            }`}
                          />
                        ))}
                      </div>
                      <p className={`text-xs ${strength.textClass}`}>{strength.label}</p>
                    </div>
                  </div>

                  {activeError && (
                    <div
                      role="alert"
                      className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800 leading-snug"
                    >
                      {activeError}
                    </div>
                  )}

                  <div className="pt-2">
                    <button
                      type="submit"
                      className="w-full py-3 px-5 text-sm font-medium text-white bg-orange-700 hover:bg-orange-800 rounded-lg transition-colors flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <span>Continue to Diet &amp; Delivery</span>
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  </div>
                </form>
              ) : (
                <form onSubmit={handleCreateAccount} className="space-y-6" noValidate>
                  {/* City selection */}
                  <div>
                    <label className="block text-sm font-medium text-stone-800 mb-2">
                      Delivery city
                    </label>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                      {ALL_CITIES.map((c) => {
                        const active = city === c;
                        const cStat = stats.cities.find((x) => x.city === c);
                        return (
                          <button
                            key={c}
                            type="button"
                            onClick={() => setCity(c)}
                            className={`px-3.5 py-2.5 rounded-lg border text-left transition-colors cursor-pointer ${
                              active
                                ? 'bg-orange-50 border-orange-700 text-stone-900'
                                : 'bg-white border-stone-200 text-stone-700 hover:border-stone-400'
                            }`}
                          >
                            <p className="text-sm font-medium">{c}</p>
                            {cStat && (
                              <p className="text-xs text-stone-500 mt-0.5 font-mono tabular-nums">
                                {cStat.open} open
                              </p>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Optional delivery address */}
                  <div>
                    <label htmlFor="signup-address" className="block text-sm font-medium text-stone-800 mb-1.5">
                      Delivery address <span className="font-normal text-stone-500">(optional)</span>
                    </label>
                    <div className="relative">
                      <MapPin className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="signup-address"
                        type="text"
                        value={address}
                        onChange={(e) => setAddress(e.target.value)}
                        placeholder={CITY_DEFAULT_ADDRESS[city] ?? 'Your street and landmark'}
                        className="w-full pl-10 pr-4 py-2.5 text-sm bg-white border border-stone-300 rounded-lg text-stone-900 placeholder:text-stone-400 focus:border-orange-700 focus:outline-none transition-colors"
                      />
                    </div>
                    <p className="text-xs text-stone-500 mt-1">
                      Leave blank to use a default central address in {city}.
                    </p>
                  </div>

                  {/* Diet selection cards */}
                  <div>
                    <label className="block text-sm font-medium text-stone-800 mb-2">
                      Dietary preference
                    </label>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {DIET_DETAILS.map((option) => {
                        const active = diet === option.id;
                        return (
                          <button
                            key={option.id}
                            type="button"
                            onClick={() => setDiet(option.id)}
                            className={`p-3.5 rounded-xl border text-left transition-colors cursor-pointer ${
                              active
                                ? 'bg-orange-50 border-orange-700 text-stone-900'
                                : 'bg-white border-stone-200 text-stone-700 hover:border-stone-400'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-sm font-semibold">{option.label}</span>
                              {active && <Check className="w-4 h-4 text-orange-700 shrink-0" />}
                            </div>
                            <p className="text-xs text-stone-500 mt-1 leading-snug">{option.description}</p>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Allergens */}
                  <div>
                    <div className="flex items-baseline justify-between gap-3 mb-2">
                      <label className="block text-sm font-medium text-stone-800">
                        Allergens to strictly block
                      </label>
                      {allergens.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setAllergens([])}
                          className="text-xs text-stone-500 hover:text-stone-900 underline underline-offset-2 cursor-pointer"
                        >
                          Clear all
                        </button>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {ALL_ALLERGENS.map((a) => {
                        const active = allergens.includes(a.id);
                        return (
                          <button
                            key={a.id}
                            type="button"
                            onClick={() => toggleAllergen(a.id)}
                            className={`px-3.5 py-2 text-xs font-medium rounded-lg border transition-colors cursor-pointer whitespace-nowrap inline-flex items-center gap-1.5 ${
                              active
                                ? 'bg-stone-900 text-white border-stone-900'
                                : 'bg-white text-stone-700 border-stone-300 hover:border-stone-400'
                            }`}
                          >
                            {active && <Check className="w-3.5 h-3.5" />}
                            <span>{a.label}</span>
                          </button>
                        );
                      })}
                    </div>
                    <p className="text-xs text-stone-500 mt-1.5">
                      Dishes containing selected allergens are blocked on the server and cannot be added to your cart.
                    </p>
                  </div>

                  {/* Default budget */}
                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-3 mb-2">
                      <label htmlFor="signup-budget" className="text-sm font-medium text-stone-800">
                        Default meal budget
                      </label>
                      <div className="flex items-center gap-1.5">
                        <span className="text-sm text-stone-500">₹</span>
                        <input
                          id="signup-budget"
                          type="number"
                          min={100}
                          max={50000}
                          step={50}
                          value={budget}
                          onChange={(e) => setBudget(Math.max(100, Number(e.target.value) || 500))}
                          className="w-24 px-2.5 py-1.5 text-sm font-mono tabular-nums text-right bg-white border border-stone-300 rounded-lg focus:border-orange-700 focus:outline-none"
                        />
                      </div>
                    </div>
                    <input
                      type="range"
                      min={150}
                      max={2500}
                      step={50}
                      value={Math.min(2500, Math.max(150, budget))}
                      onChange={(e) => setBudget(Number(e.target.value))}
                      aria-label="Default meal budget slider"
                      className="w-full accent-orange-700 cursor-pointer"
                    />
                    <div className="flex flex-wrap gap-1.5 mt-2">
                      {BUDGET_PRESETS.map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => setBudget(preset)}
                          className={`px-3 py-1 text-xs font-mono tabular-nums rounded-md border transition-colors cursor-pointer ${
                            budget === preset
                              ? 'bg-orange-700 text-white border-orange-700'
                              : 'bg-stone-50 text-stone-600 border-stone-200 hover:border-stone-400'
                          }`}
                        >
                          ₹{preset.toLocaleString()}
                        </button>
                      ))}
                    </div>
                  </div>

                  {activeError && (
                    <div
                      role="alert"
                      className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800 leading-snug"
                    >
                      {activeError}
                    </div>
                  )}

                  <div className="pt-2 flex flex-col-reverse sm:flex-row items-stretch sm:items-center gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        setError(null);
                        setStep(1);
                      }}
                      disabled={busy}
                      className="py-3 px-5 text-sm font-medium text-stone-700 bg-white border border-stone-300 hover:border-stone-400 rounded-lg transition-colors inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      <ArrowLeft className="w-4 h-4" />
                      <span>Back</span>
                    </button>
                    <button
                      type="submit"
                      disabled={busy}
                      className="flex-1 py-3 px-5 text-sm font-medium text-white bg-orange-700 hover:bg-orange-800 rounded-lg transition-colors inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                    >
                      {loading ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          <span>Creating your profile...</span>
                        </>
                      ) : (
                        <>
                          <span>Create Profile &amp; Start Ordering</span>
                          <ArrowRight className="w-4 h-4" />
                        </>
                      )}
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
