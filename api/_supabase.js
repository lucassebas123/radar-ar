import { createClient } from '@supabase/supabase-js';
import { WebSocket as UndiciWebSocket } from 'undici';

export function getSupabaseAdmin() {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error('Faltan variables SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY');
  }
  return createClient(
    process.env.SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY,
    {
      auth: { persistSession: false },
      realtime: { transport: globalThis.WebSocket ?? UndiciWebSocket }
    }
  );
}
