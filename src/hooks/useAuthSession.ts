import { useCallback, useEffect, useState } from 'react';
import {
  clearRecipeConfig,
  hydrateRecipeConfig,
} from '../config';
import {
  getMe,
  logout,
  type AuthMeResponse,
} from '../api/client';
import { isSupabaseConfigured, supabase } from '../lib/supabase';

const STATUS_TOAST_MS = 5_000;
const UNDO_TOAST_MS = 8_000;

export type StatusMessage =
  | string
  | {
      text: string;
      undoFn?: () => void | Promise<void>;
      type?: 'success' | 'warning' | 'error' | 'info';
    };

const OAUTH_QUERY_KEYS = [
  'authError',
  'code',
  'state',
  'scope',
  'error',
  'error_description',
  'prompt',
  'authuser',
  'hd',
  'session_state',
] as const;

/** Read any OAuth error from the URL and clean query junk from the address bar. */
export function readAuthErrorFromUrl(): string | null {
  try {
    const params = new URLSearchParams(window.location.search);
    const raw = params.get('error_description') || params.get('error') || params.get('authError');
    const message = raw
      ? raw === 'denied' || raw === 'access_denied'
        ? 'Google sign-in was cancelled or denied.'
        : raw.length > 160
          ? 'Google sign-in failed. Please try again.'
          : raw
      : null;

    let dirty = false;
    for (const key of OAUTH_QUERY_KEYS) {
      if (params.has(key)) {
        params.delete(key);
        dirty = true;
      }
    }

    if (dirty) {
      const query = params.toString();
      window.history.replaceState(
        {},
        '',
        `${window.location.pathname}${query ? `?${query}` : ''}`
      );
    }

    return message;
  } catch {
    return null;
  }
}

export function useAuthSession() {
  const [authBooting, setAuthBooting] = useState(true);
  const [auth, setAuth] = useState<AuthMeResponse | null>(null);
  const [authError, setAuthError] = useState<string | null>(() =>
    readAuthErrorFromUrl()
  );
  const [statusMessage, setStatusMessage] = useState<StatusMessage | null>(null);

  const ready = Boolean(auth);

  useEffect(() => {
    if (!statusMessage) return;
    const hasUndo = typeof statusMessage === 'object' && statusMessage?.undoFn;
    const duration = hasUndo ? UNDO_TOAST_MS : STATUS_TOAST_MS;
    const timer = window.setTimeout(() => {
      setStatusMessage(null);
    }, duration);
    return () => window.clearTimeout(timer);
  }, [statusMessage]);

  const refreshAuth = useCallback(async () => {
    const me = await getMe();
    setAuth(me);
    if (me?.recipe) {
      hydrateRecipeConfig(me.recipe);
    }
    return me;
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function boot() {
      setAuthBooting(true);
      try {
        if (!isSupabaseConfigured) {
          setAuth(null);
          setAuthError(
            'Supabase is not configured. Set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY.'
          );
          return;
        }
        const me = await getMe();
        if (cancelled) return;
        setAuth(me);
        if (me?.recipe) {
          hydrateRecipeConfig(me.recipe);
        }
      } catch (err) {
        console.error('Auth bootstrap failed', err);
        if (!cancelled) {
          setAuth(null);
          setAuthError(
            err instanceof Error
              ? err.message
              : 'Could not check sign-in status.'
          );
        }
      } finally {
        if (!cancelled) setAuthBooting(false);
      }
    }

    void boot();

    if (!isSupabaseConfigured) {
      return () => {
        cancelled = true;
      };
    }

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (cancelled) return;
      if (event === 'SIGNED_OUT' || !session) {
        clearRecipeConfig();
        setAuth(null);
        return;
      }
      if (event === 'SIGNED_IN') {
        void (async () => {
          try {
            const me = await getMe();
            if (cancelled) return;
            setAuth(me);
            if (me?.recipe) {
              hydrateRecipeConfig(me.recipe);
            }
          } catch (err) {
            console.error('Failed to hydrate profile after sign-in', err);
          }
        })();
      }
    });

    return () => {
      cancelled = true;
      subscription.unsubscribe();
    };
  }, []);

  const handleLogout = useCallback(async () => {
    try {
      await logout();
    } catch (err) {
      console.warn('Logout request failed', err);
    }
    clearRecipeConfig();
    setAuth(null);
    setStatusMessage(null);
  }, []);

  return {
    authBooting,
    auth,
    setAuth,
    authError,
    ready,
    statusMessage,
    setStatusMessage,
    refreshAuth,
    handleLogout,
  };
}
