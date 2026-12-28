import 'dotenv/config';
import { createClient } from '@supabase/supabase-js';
import ws from 'ws';
import { fetchSeguro } from './security/ssrfGuard.js';

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY,
  { auth: { persistSession: false }, realtime: { transport: ws } }
);

async function revalidar() {
  const hace48h = new Date(Date.now() - 48 * 3600 * 1000).toISOString();
  const { data: notas } = await supabase
    .from('contenidos')
    .select('id, fuente_id, url_original')
    .eq('estado_origen', 'activo')
    .gte('publicado_en', hace48h)
    .limit(100);

  let bajas = 0;
  for (const nota of notas || []) {
    try {
      const res = await fetchSeguro(nota.url_original, { method: 'HEAD' });
      if (res.status === 404 || res.status === 410) {
        await supabase
          .from('contenidos')
          .update({ estado_origen: 'eliminado_en_origen' })
          .eq('id', nota.id);

        await supabase.rpc('priv_registrar_auditoria', {
          p_tipo_evento: 'baja_por_404_medio',
          p_fuente_id: nota.fuente_id,
          p_contenido_id: nota.id,
          p_detalle: { http_status: res.status, url: nota.url_original }
        });
        bajas++;
      }
    } catch {
      // Fallo temporal de red: no dar de baja prematuramente
    }
  }
  console.log(`[Revalidador 48h] Revisadas: ${(notas || []).length}, dadas de baja: ${bajas}`);
}

revalidar().catch(err => {
  console.error('[Revalidador fatal]:', err);
  process.exit(1);
});
