-- ============================================================================
-- 02_SCHEMA_PRIVADO.SQL — Métricas Privadas de Tráfico + Auditoría Legal
-- NO se expone en PostgREST. Solo accesible vía RPC con rol service_role.
-- ============================================================================
CREATE SCHEMA IF NOT EXISTS analytics_privado;

REVOKE ALL ON SCHEMA analytics_privado FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA analytics_privado TO service_role;

-- 1. Registro privado de tráfico derivado (Ley 25.326: sin IPs crudas)
CREATE TABLE IF NOT EXISTS analytics_privado.clics_salientes (
    id BIGSERIAL PRIMARY KEY,
    contenido_id BIGINT NOT NULL REFERENCES public.contenidos(id) ON DELETE CASCADE,
    fuente_id INT NOT NULL REFERENCES public.fuentes(id) ON DELETE CASCADE,
    historia_id BIGINT REFERENCES public.historias(id) ON DELETE SET NULL,
    origen_pantalla VARCHAR(30) NOT NULL,
    posicion_en_lista SMALLINT,
    region_aprox VARCHAR(60),
    hash_visitante_diario CHAR(64) NOT NULL,
    es_primera_vez_en_medio BOOLEAN DEFAULT FALSE,
    creado_en TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_priv_clics_fuente_fecha
    ON analytics_privado.clics_salientes (fuente_id, creado_en DESC);
CREATE INDEX IF NOT EXISTS idx_priv_clics_dedup
    ON analytics_privado.clics_salientes (hash_visitante_diario, contenido_id, creado_en DESC);

-- 2. Bitácora inmutable de respaldo legal (robots.txt, bajas 404, rectificaciones)
CREATE TABLE IF NOT EXISTS analytics_privado.auditoria_legal (
    id BIGSERIAL PRIMARY KEY,
    tipo_evento VARCHAR(40) NOT NULL CHECK (tipo_evento IN (
        'verificacion_robots_txt', 'rectificacion_automatica_48h',
        'baja_por_404_medio', 'solicitud_rectificacion_externa', 'cambio_modo_veda'
    )),
    fuente_id INT REFERENCES public.fuentes(id),
    contenido_id BIGINT REFERENCES public.contenidos(id),
    detalle JSONB NOT NULL DEFAULT '{}'::jsonb,
    registrado_en TIMESTAMPTZ DEFAULT NOW()
);

GRANT ALL ON ALL TABLES IN SCHEMA analytics_privado TO service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA analytics_privado TO service_role;

-- ============================================================================
-- FUNCIONES RPC EXCLUSIVAS PARA SERVICE_ROLE (Invisible para el público)
-- ============================================================================

-- A) Registrar clic saliente con deduplicación anti-spam (10 minutos)
CREATE OR REPLACE FUNCTION public.priv_registrar_clic(
    p_contenido_id BIGINT,
    p_historia_id BIGINT,
    p_origen_pantalla VARCHAR,
    p_posicion SMALLINT,
    p_region_aprox VARCHAR,
    p_hash_visitante CHAR(64)
) RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, analytics_privado
AS $$
DECLARE
    v_fuente_id INT;
    v_duplicado BOOLEAN;
    v_es_nuevo BOOLEAN;
BEGIN
    SELECT fuente_id INTO v_fuente_id FROM public.contenidos WHERE id = p_contenido_id;
    IF v_fuente_id IS NULL THEN
        RETURN FALSE;
    END IF;

    SELECT EXISTS (
        SELECT 1 FROM analytics_privado.clics_salientes
        WHERE hash_visitante_diario = p_hash_visitante
          AND contenido_id = p_contenido_id
          AND creado_en > NOW() - INTERVAL '10 minutes'
    ) INTO v_duplicado;

    IF v_duplicado THEN
        RETURN FALSE;
    END IF;

    SELECT NOT EXISTS (
        SELECT 1 FROM analytics_privado.clics_salientes
        WHERE hash_visitante_diario = p_hash_visitante
          AND fuente_id = v_fuente_id
          AND creado_en >= date_trunc('day', NOW())
    ) INTO v_es_nuevo;

    INSERT INTO analytics_privado.clics_salientes (
        contenido_id, fuente_id, historia_id, origen_pantalla,
        posicion_en_lista, region_aprox, hash_visitante_diario, es_primera_vez_en_medio
    ) VALUES (
        p_contenido_id, v_fuente_id, p_historia_id, LEFT(p_origen_pantalla, 30),
        p_posicion, LEFT(p_region_aprox, 60), p_hash_visitante, v_es_nuevo
    );

    RETURN TRUE;
END;
$$;

-- B) Registrar evento en auditoría legal
CREATE OR REPLACE FUNCTION public.priv_registrar_auditoria(
    p_tipo_evento VARCHAR,
    p_fuente_id INT,
    p_contenido_id BIGINT,
    p_detalle JSONB
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, analytics_privado
AS $$
BEGIN
    INSERT INTO analytics_privado.auditoria_legal (tipo_evento, fuente_id, contenido_id, detalle)
    VALUES (p_tipo_evento, p_fuente_id, p_contenido_id, COALESCE(p_detalle, '{}'::jsonb));
END;
$$;

-- C) Reporte privado de visitas derivadas por medio (últimos N días)
CREATE OR REPLACE FUNCTION public.priv_reporte_trafico_medios(p_dias INT DEFAULT 30)
RETURNS TABLE (
    fuente_id INT,
    nombre_medio VARCHAR,
    dominio VARCHAR,
    clics_totales BIGINT,
    visitantes_unicos_diarios BIGINT,
    visitas_descubrimiento BIGINT,
    clics_desde_comparador BIGINT,
    clics_desde_kiosco BIGINT
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, analytics_privado
AS $$
    SELECT
        f.id AS fuente_id,
        f.nombre AS nombre_medio,
        f.dominio,
        COUNT(c.id) AS clics_totales,
        COUNT(DISTINCT (c.hash_visitante_diario || ':' || date_trunc('day', c.creado_en)::text)) AS visitantes_unicos_diarios,
        COUNT(c.id) FILTER (WHERE c.es_primera_vez_en_medio) AS visitas_descubrimiento,
        COUNT(c.id) FILTER (WHERE c.origen_pantalla = 'comparador') AS clics_desde_comparador,
        COUNT(c.id) FILTER (WHERE c.origen_pantalla = 'kiosco') AS clics_desde_kiosco
    FROM public.fuentes f
    LEFT JOIN analytics_privado.clics_salientes c
        ON c.fuente_id = f.id
       AND c.creado_en >= NOW() - make_interval(days => GREATEST(1, LEAST(p_dias, 365)))
    GROUP BY f.id, f.nombre, f.dominio
    ORDER BY clics_totales DESC, f.nombre ASC;
$$;

-- Bloquear ejecución para público y usuarios anónimos; solo service_role
REVOKE ALL ON FUNCTION public.priv_registrar_clic(BIGINT, BIGINT, VARCHAR, SMALLINT, VARCHAR, CHAR) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.priv_registrar_auditoria(VARCHAR, INT, BIGINT, JSONB) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.priv_reporte_trafico_medios(INT) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.priv_registrar_clic(BIGINT, BIGINT, VARCHAR, SMALLINT, VARCHAR, CHAR) TO service_role;
GRANT EXECUTE ON FUNCTION public.priv_registrar_auditoria(VARCHAR, INT, BIGINT, JSONB) TO service_role;
GRANT EXECUTE ON FUNCTION public.priv_reporte_trafico_medios(INT) TO service_role;
