-- ============================================================================
-- 05_FIX_SEARCH_PATH_Y_FILTROS.SQL — Migración idempotente (ejecutar en SQL Editor)
-- Corrige búsqueda con unaccent, agrega filtros de nivel/orden, total con offset
-- más allá del último página e inmutabilidad TRUNCATE de la bitácora legal.
-- ============================================================================

ALTER TABLE public.contenidos
    ADD COLUMN IF NOT EXISTS es_encuesta_electoral BOOLEAN NOT NULL DEFAULT FALSE;

CREATE INDEX IF NOT EXISTS idx_contenidos_encuesta
    ON public.contenidos (es_encuesta_electoral) WHERE es_encuesta_electoral = TRUE;

-- 1. Inmutabilidad real (append-only) para analytics_privado.auditoria_legal
CREATE OR REPLACE FUNCTION analytics_privado.bloquear_mutacion_auditoria()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    RAISE EXCEPTION 'analytics_privado.auditoria_legal es inmutable (operación % prohibida)', TG_OP;
END;
$$;

DROP TRIGGER IF EXISTS trg_auditoria_legal_inmutable ON analytics_privado.auditoria_legal;
CREATE TRIGGER trg_auditoria_legal_inmutable
    BEFORE UPDATE OR DELETE ON analytics_privado.auditoria_legal
    FOR EACH ROW
    EXECUTE FUNCTION analytics_privado.bloquear_mutacion_auditoria();

CREATE OR REPLACE FUNCTION analytics_privado.bloquear_truncate_auditoria()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    RAISE EXCEPTION 'analytics_privado.auditoria_legal es inmutable (TRUNCATE prohibido)';
END;
$$;

DROP TRIGGER IF EXISTS trg_auditoria_legal_no_truncate ON analytics_privado.auditoria_legal;
CREATE TRIGGER trg_auditoria_legal_no_truncate
    BEFORE TRUNCATE ON analytics_privado.auditoria_legal
    FOR EACH STATEMENT
    EXECUTE FUNCTION analytics_privado.bloquear_truncate_auditoria();

-- 2. Cerrar RLS en tablas relacionadas
DROP POLICY IF EXISTS "lectura_publica_historia_contenidos" ON public.historia_contenidos;
CREATE POLICY "lectura_publica_historia_contenidos"
    ON public.historia_contenidos
    FOR SELECT
    USING (
        EXISTS (
            SELECT 1 FROM public.historias h
            WHERE h.id = historia_contenidos.historia_id AND h.estado = 'activa'
        )
        AND EXISTS (
            SELECT 1 FROM public.contenidos c
            WHERE c.id = historia_contenidos.contenido_id AND c.estado_origen <> 'eliminado_en_origen'
        )
    );

DROP POLICY IF EXISTS "lectura_publica_analisis" ON public.analisis_comparativos;
CREATE POLICY "lectura_publica_analisis"
    ON public.analisis_comparativos
    FOR SELECT
    USING (
        EXISTS (
            SELECT 1 FROM public.historias h
            WHERE h.id = analisis_comparativos.historia_id AND h.estado = 'activa'
        )
    );

-- 3. Función SQL con filtros reales, paginación, nivel/orden y unaccent
CREATE OR REPLACE FUNCTION public.filtrar_historias_ids(
    p_historia_id BIGINT DEFAULT NULL,
    p_provincia VARCHAR DEFAULT NULL,
    p_categoria_slug VARCHAR DEFAULT NULL,
    p_nivel VARCHAR DEFAULT NULL,
    p_rigor CHAR(1) DEFAULT NULL,
    p_medio_id INT DEFAULT NULL,
    p_acceso_libre BOOLEAN DEFAULT FALSE,
    p_desde TIMESTAMPTZ DEFAULT NULL,
    p_hasta TIMESTAMPTZ DEFAULT NULL,
    p_solo_contrastadas BOOLEAN DEFAULT FALSE,
    p_ocultar_gacetillas BOOLEAN DEFAULT FALSE,
    p_modo_veda BOOLEAN DEFAULT FALSE,
    p_query_escapada TEXT DEFAULT NULL,
    p_orden VARCHAR DEFAULT 'cobertura',
    p_limit INT DEFAULT 25,
    p_offset INT DEFAULT 0
)
RETURNS TABLE (historia_id BIGINT, total_encontradas BIGINT)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, extensions
AS $$
    WITH candidatas AS (
        SELECT h.id, h.cantidad_medios, h.fuentes_independientes_n, h.ultima_actualizacion
        FROM public.historias h
        LEFT JOIN public.categorias cat ON cat.id = h.categoria_principal_id
        WHERE h.estado = 'activa'
          AND (p_historia_id IS NULL OR h.id = p_historia_id)
          AND (p_provincia IS NULL OR h.jurisdiccion_principal_id = p_provincia)
          AND (p_categoria_slug IS NULL OR cat.slug = p_categoria_slug)
          AND (p_nivel IS NULL OR h.nivel_verificacion = p_nivel)
          AND (p_desde IS NULL OR h.ultima_actualizacion >= p_desde)
          AND (p_hasta IS NULL OR h.ultima_actualizacion <= p_hasta)
          AND (NOT p_solo_contrastadas OR h.fuentes_independientes_n >= 2)
          AND (NOT p_ocultar_gacetillas OR h.es_gacetilla_masiva = FALSE)
          AND (NOT p_modo_veda OR h.es_encuesta_electoral = FALSE)
          AND (
              p_query_escapada IS NULL
              OR unaccent(h.titulo_neutral) ILIKE unaccent('%' || p_query_escapada || '%') ESCAPE '\'
          )
          AND EXISTS (
              SELECT 1
              FROM public.historia_contenidos hc
              JOIN public.contenidos c ON c.id = hc.contenido_id
              JOIN public.fuentes f ON f.id = c.fuente_id
              WHERE hc.historia_id = h.id
                AND c.estado_origen <> 'eliminado_en_origen'
                AND f.activa = TRUE
                AND (p_rigor IS NULL OR f.nivel_rigor = p_rigor)
                AND (p_medio_id IS NULL OR f.id = p_medio_id)
                AND (NOT p_acceso_libre OR f.requiere_suscripcion = FALSE)
          )
    ),
    total AS (
        SELECT COUNT(*)::BIGINT AS n FROM candidatas
    ),
    pagina AS (
        SELECT c.id
        FROM candidatas c
        ORDER BY
            CASE WHEN p_orden = 'recientes' THEN c.ultima_actualizacion END DESC NULLS LAST,
            CASE WHEN p_orden = 'medios' THEN c.cantidad_medios END DESC NULLS LAST,
            CASE WHEN COALESCE(p_orden, 'cobertura') = 'cobertura' THEN c.fuentes_independientes_n END DESC NULLS LAST,
            CASE WHEN p_orden = 'recientes' THEN c.fuentes_independientes_n END DESC NULLS LAST,
            c.ultima_actualizacion DESC,
            c.id DESC
        LIMIT LEAST(GREATEST(p_limit, 1), 60)
        OFFSET GREATEST(p_offset, 0)
    )
    -- LEFT JOIN mantiene una fila con el total aunque el offset supere el último página
    SELECT p.id AS historia_id, t.n AS total_encontradas
    FROM total t
    LEFT JOIN pagina p ON TRUE;
$$;

REVOKE ALL ON FUNCTION public.filtrar_historias_ids FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.filtrar_historias_ids TO service_role;
