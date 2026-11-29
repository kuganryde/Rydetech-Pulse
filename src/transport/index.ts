import { LocalTransport } from './local';
import type { Transport } from './types';

let instance: Promise<Transport> | null = null;

/**
 * Chooses the transport from build-time env. Supabase is lazy-loaded so the
 * demo/artifact build never ships the Supabase SDK.
 * Only the *publishable* (anon) key belongs in the client; RLS does the rest.
 */
export function getTransport(): Promise<Transport> {
  instance ??= (async () => {
    const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
    const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
    if (import.meta.env.VITE_TRANSPORT === 'supabase' && url && key) {
      const [{ createClient }, { SupabaseTransport }] = await Promise.all([
        import('@supabase/supabase-js'),
        import('./supabase'),
      ]);
      return new SupabaseTransport(createClient(url, key, { auth: { persistSession: true } }));
    }
    return new LocalTransport();
  })();
  return instance;
}
