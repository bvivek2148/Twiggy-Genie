import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import type { UserProfile } from '../shared/types';
import { CreateAccountPage } from './auth/CreateAccountPage';
import { LandingHome } from './auth/LandingHome';
import { SignInPage } from './auth/SignInPage';
import { FALLBACK_STATS, type AuthViewMode, type PublicCatalogSummary } from './auth/shared';

interface AuthLandingProps {
  onAuthenticated: (token: string, user: UserProfile) => void;
  onOpenGroupJoin?: (code?: string) => void;
}

function getInitialView(): AuthViewMode {
  if (typeof window === 'undefined') return 'home';
  const hash = window.location.hash.toLowerCase();
  if (hash === '#login' || hash === '#signin') return 'login';
  if (hash === '#signup' || hash === '#create') return 'signup';
  return 'home';
}

export function AuthLanding({ onAuthenticated, onOpenGroupJoin }: AuthLandingProps) {
  const [view, setView] = useState<AuthViewMode>(getInitialView);
  const [stats, setStats] = useState<PublicCatalogSummary>(FALLBACK_STATS);
  const [signupPreset, setSignupPreset] = useState<{ city?: string; diet?: string; allergens?: string[] }>({});
  const [demoLoading, setDemoLoading] = useState(false);
  const [demoError, setDemoError] = useState<string | null>(null);

  // Pull real catalog counts from the public stats endpoint so Home, Sign In,
  // and Create Account display live numbers without requiring authentication.
  useEffect(() => {
    let active = true;
    fetch('/api/dataset/stats')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !data || typeof data.total_restaurants !== 'number') return;
        setStats(data);
      })
      .catch(() => {
        // Keep verified fallback counts if offline.
      });
    return () => {
      active = false;
    };
  }, []);

  // Sync browser Back/Forward with hash navigation across Home / Sign In / Create Account.
  useEffect(() => {
    const onHashChange = () => setView(getInitialView());
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const navigate = (next: AuthViewMode, preset?: { city?: string; diet?: string; allergens?: string[] }) => {
    setDemoError(null);
    if (next === 'signup') {
      setSignupPreset(preset ?? {});
    }
    setView(next);
    if (typeof window !== 'undefined') {
      const targetHash = next === 'home' ? '' : `#${next}`;
      if (window.location.hash !== targetHash) {
        window.history.pushState(null, '', targetHash || window.location.pathname + window.location.search);
      }
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
  };

  const handleDemoLogin = async () => {
    setDemoError(null);
    setDemoLoading(true);
    try {
      const res = await api.demoLogin();
      onAuthenticated(res.token, res.user);
    } catch (err) {
      setDemoError(err instanceof Error ? err.message : 'Could not start demo session.');
    } finally {
      setDemoLoading(false);
    }
  };

  if (view === 'login') {
    return (
      <SignInPage
        stats={stats}
        onAuthenticated={onAuthenticated}
        onGoHome={() => navigate('home')}
        onGoSignup={() => navigate('signup')}
        onDemoLogin={handleDemoLogin}
        demoLoading={demoLoading}
        demoError={demoError}
      />
    );
  }

  if (view === 'signup') {
    return (
      <CreateAccountPage
        stats={stats}
        initialCity={signupPreset.city ?? 'Bengaluru'}
        initialDiet={signupPreset.diet ?? 'veg'}
        initialAllergens={signupPreset.allergens}
        onAuthenticated={onAuthenticated}
        onGoHome={() => navigate('home')}
        onGoLogin={() => navigate('login')}
        onDemoLogin={handleDemoLogin}
        demoLoading={demoLoading}
        demoError={demoError}
      />
    );
  }

  return (
    <LandingHome
      stats={stats}
      onGoLogin={() => navigate('login')}
      onGoSignup={(preset) => navigate('signup', preset)}
      onOpenGroupJoin={onOpenGroupJoin}
      onDemoLogin={handleDemoLogin}
      demoLoading={demoLoading}
      demoError={demoError}
    />
  );
}
