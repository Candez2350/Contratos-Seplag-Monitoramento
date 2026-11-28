import { createClient } from "@supabase/supabase-js";

/**
 * Cliente opcional @supabase/supabase-js apontando estritamente para o schema 'contratos'.
 * Útil caso chaves NEXT_PUBLIC_SUPABASE_ANON_KEY / SUPABASE_SERVICE_ROLE_KEY sejam fornecidas.
 */
export function createContratosSupabaseClient() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseKey =
    process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!supabaseUrl || !supabaseKey) {
    return null;
  }

  return createClient(supabaseUrl, supabaseKey, {
    db: {
      schema: "contratos",
    },
    auth: {
      persistSession: false,
    },
  });
}
