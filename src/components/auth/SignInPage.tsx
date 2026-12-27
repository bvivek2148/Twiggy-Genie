import { useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Mail,
  ShieldCheck,
  Utensils,
} from 'lucide-react';
import { api } from '../../lib/api';
import { getCuisineImage } from '../../lib/images';
import type { UserProfile } from '../../shared/types';
import type { PublicCatalogSummary } from './shared';

interface SignInPageProps {
  stats: PublicCatalogSummary;
  onAuthenticated: (token: string, user: UserProfile) => void;
  onGoHome: () => void;
  onGoSignup: () => void;
  onDemoLogin: () => Promise<void>;
  demoLoading: boolean;
  demoError: string | null;
}

export function SignInPage({
  stats,
  onAuthenticated,
  onGoHome,
  onGoSignup,
  onDemoLogin,
  demoLoading,
  demoError,
}: SignInPageProps) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [imageFailed, setImageFailed] = useState(false);

  const busy = loading || demoLoading;
  const activeError = error ?? demoError;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!email.trim() || !password) {
      setError('Please enter both your email address and password.');
      return;
    }
    setLoading(true);
    try {
      const res = await api.login(email.trim(), password);
      onAuthenticated(res.token, res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not sign you in. Please check your credentials.');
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
            onClick={onGoSignup}
            className="px-4 py-2 text-sm font-medium text-stone-900 bg-white border border-stone-300 hover:border-stone-400 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Create Account
          </button>
        </div>
      </header>

      {/* Main split sign-in workspace */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 py-8 sm:py-10 lg:py-14 flex items-center">
        <div className="w-full grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-stretch">
          {/* Left editorial photo panel */}
          <div className="hidden lg:flex lg:col-span-6 relative rounded-2xl overflow-hidden border border-stone-200 bg-stone-100 min-h-[580px]">
            {!imageFailed ? (
              <img
                src={getCuisineImage('Biryani')}
                alt="Fresh saffron biryani served in an earthen pot with raita and herbs"
                referrerPolicy="no-referrer"
                onError={() => setImageFailed(true)}
                className="absolute inset-0 w-full h-full object-cover"
              />
            ) : (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-stone-500 p-10">
                <Utensils className="w-10 h-10 text-stone-400" />
                <p className="text-sm font-medium text-stone-700">Twiggy Genie · 6 Indian cities</p>
              </div>
            )}
            <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/35 to-black/15" />
            <div className="absolute inset-x-0 bottom-0 p-9 text-white space-y-6">
              <div className="space-y-2.5 max-w-md">
                <p className="text-xs font-medium text-orange-200 tracking-wide">
                  Personalised safety on every order
                </p>
                <h2 className="font-display text-3xl font-bold tracking-tight leading-tight">
                  Your diet, allergies, and past favourites waiting right where you left them.
                </h2>
                <p className="text-sm text-stone-200 leading-relaxed">
                  Sign back in to reorder from your history, talk to Genie with voice, or connect your account to Claude Desktop and Cursor over MCP.
                </p>
              </div>

              <div className="pt-5 border-t border-white/20 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-stone-200">
                <span className="font-mono tabular-nums">{stats.open_restaurants} open kitchens</span>
                <span aria-hidden="true" className="text-white/40">·</span>
                <span className="font-mono tabular-nums">{stats.total_dishes.toLocaleString()} tagged dishes</span>
                <span aria-hidden="true" className="text-white/40">·</span>
                <span>Live delivery updates</span>
              </div>
            </div>
          </div>

          {/* Right focused sign-in form */}
          <div className="lg:col-span-6 flex items-center justify-center">
            <div className="w-full max-w-md space-y-6 sm:space-y-7">
              <div className="space-y-3">
                <button
                  type="button"
                  onClick={onGoHome}
                  className="sm:hidden inline-flex items-center gap-1.5 text-sm font-medium text-stone-600 hover:text-stone-900 cursor-pointer"
                >
                  <ArrowLeft className="w-4 h-4" />
                  <span>Back to home</span>
                </button>

                {/* Tablet / Mobile editorial banner */}
                <div className="lg:hidden relative rounded-2xl overflow-hidden border border-stone-200 bg-stone-900 min-h-[156px] sm:min-h-[188px] flex flex-col justify-end">
                  {!imageFailed ? (
                    <img
                      src={getCuisineImage('Biryani')}
                      alt="Fresh saffron biryani served in an earthen pot with raita and herbs"
                      referrerPolicy="no-referrer"
                      onError={() => setImageFailed(true)}
                      className="absolute inset-0 w-full h-full object-cover"
                    />
                  ) : (
                    <div className="absolute inset-0 flex items-center justify-center bg-stone-100 text-stone-400">
                      <Utensils className="w-8 h-8" />
                    </div>
                  )}
                  <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/35 to-black/10" />
                  <div className="relative z-10 p-4 sm:p-5 text-white">
                    <p className="text-[11px] font-medium text-orange-200 tracking-wide">
                      {stats.open_restaurants} open kitchens · {stats.total_dishes.toLocaleString()} tagged dishes
                    </p>
                    <p className="font-display text-lg sm:text-xl font-bold leading-snug mt-1">
                      Safe ordering across {stats.cities.length} Indian cities.
                    </p>
                  </div>
                </div>

                <h1 className="font-display text-2xl sm:text-3xl md:text-4xl font-bold tracking-tight text-stone-900 pt-1 lg:pt-0">
                  Welcome back
                </h1>
                <p className="text-sm text-stone-600 leading-relaxed">
                  Sign in with your Twiggy Genie account to continue ordering.{' '}
                  <button
                    type="button"
                    onClick={onGoSignup}
                    className="font-medium text-orange-700 hover:text-orange-800 underline underline-offset-4 cursor-pointer"
                  >
                    New here? Create an account
                  </button>
                </p>
              </div>

              <form
                onSubmit={handleSubmit}
                className="bg-white border border-stone-200 rounded-2xl p-5 sm:p-8 space-y-5"
                noValidate
              >
                <div>
                  <label htmlFor="signin-email" className="block text-sm font-medium text-stone-800 mb-1.5">
                    Email address
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="signin-email"
                      type="email"
                      required
                      autoComplete="email"
                      value={email}
                      onChange={(e) => {
                        setEmail(e.target.value);
                        if (error) setError(null);
                      }}
                      placeholder="you@example.com"
                      className="w-full pl-10 pr-4 py-3 text-sm bg-white border border-stone-300 rounded-lg text-stone-900 placeholder:text-stone-400 focus:border-orange-700 focus:outline-none transition-colors"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="signin-password" className="block text-sm font-medium text-stone-800 mb-1.5">
                    Password
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="signin-password"
                      type={showPassword ? 'text' : 'password'}
                      required
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => {
                        setPassword(e.target.value);
                        if (error) setError(null);
                      }}
                      placeholder="Enter your password"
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
                </div>

                {activeError && (
                  <div
                    role="alert"
                    className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800 leading-snug"
                  >
                    {activeError}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={busy}
                  className="w-full py-3 px-5 text-sm font-medium text-white bg-orange-700 hover:bg-orange-800 rounded-lg transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                >
                  {loading ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Signing in...</span>
                    </>
                  ) : (
                    <>
                      <span>Sign In</span>
                      <ArrowRight className="w-4 h-4" />
                    </>
                  )}
                </button>
              </form>

              <div className="space-y-4">
                <div className="flex items-center gap-3 text-xs text-stone-400">
                  <div className="flex-1 h-px bg-stone-200" />
                  <span>or explore instantly</span>
                  <div className="flex-1 h-px bg-stone-200" />
                </div>

                <button
                  type="button"
                  onClick={onDemoLogin}
                  disabled={busy}
                  className="w-full text-left p-4 rounded-xl bg-white border border-stone-200 hover:border-orange-300 hover:bg-orange-50/40 transition-colors cursor-pointer disabled:opacity-60 flex items-center justify-between gap-4"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-stone-900">
                      {demoLoading ? 'Starting demo account...' : 'Continue as Demo Guest'}
                    </p>
                    <p className="text-xs text-stone-500 mt-0.5 truncate">
                      Aarav Rao · Vegetarian · No Peanut · Bengaluru · ₹500 budget
                    </p>
                  </div>
                  {demoLoading ? (
                    <Loader2 className="w-4 h-4 text-orange-700 animate-spin shrink-0" />
                  ) : (
                    <ArrowRight className="w-4 h-4 text-orange-700 shrink-0" />
                  )}
                </button>

                <div className="flex items-start gap-2.5 text-xs text-stone-500 pt-1">
                  <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                  <p className="leading-relaxed">
                    Your session token stays strictly in memory for security—never saved to browser storage. Every cart, order, and MCP confirmation belongs exclusively to your profile.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
