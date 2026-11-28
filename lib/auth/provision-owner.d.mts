import type { SupabaseClient } from '@supabase/supabase-js';
export function ensureOwner(admin: SupabaseClient, configuredEmail: string | undefined): Promise<void>;
