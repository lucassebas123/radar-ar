-- ============================================================================
-- 01_SCHEMA_PUBLICO.SQL — Radar Informativo Argentina (Retención Cero)
-- ============================================================================
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS unaccent;

-- 1. Geografía oficial Argentina (Códigos INDEC / Georef)
CREATE TABLE IF NOT EXISTS public.jurisdicciones (
    id VARCHAR(10) PRIMARY KEY,
    nombre VARCHAR(100) NOT NULL,
    region VARCHAR(40) NOT NULL
);

-- 2. Taxonomía unificada de secciones
CREATE TABLE IF NOT EXISTS public.categorias (
    id SERIAL PRIMARY KEY,
    slug VARCHAR(50) UNIQUE NOT NULL,
    nombre VARCHAR(80) NOT NULL
);

-- 3. Lista Blanca Curada de Fuentes (Allowlist Nivel A, B y C)
CREATE TABLE IF NOT EXISTS public.fuentes (
    id SERIAL PRIMARY KEY,
    nombre VARCHAR(150) NOT NULL,
    nivel_rigor CHAR(1) NOT NULL CHECK (nivel_rigor IN ('A', 'B', 'C')),
    tipo_fuente VARCHAR(30) NOT NULL CHECK (tipo_fuente IN (
        'organismo_oficial', 'diario_nacional', 'diario_provincial',
        'portal_local', 'revista', 'agencia', 'protagonista_verificado'
    )),
    grupo_empresarial VARCHAR(120),
    dominio VARCHAR(255) UNIQUE NOT NULL,
    jurisdiccion_sede_id VARCHAR(10) REFERENCES public.jurisdicciones(id),
    url_rss TEXT NOT NULL,
    requiere_suscripcion BOOLEAN DEFAULT FALSE,
    acepta_utm BOOLEAN DEFAULT TRUE,
    activa BOOLEAN DEFAULT TRUE,
    creado_en TIMESTAMPTZ DEFAULT NOW()
);

-- 4. Contenidos indexados (LEY 11.723: SIN columna cuerpo_limpio ni fotos de prensa)
CREATE TABLE IF NOT EXISTS public.contenidos (
    id BIGSERIAL PRIMARY KEY,
    fuente_id INT NOT NULL REFERENCES public.fuentes(id) ON DELETE CASCADE,
    url_original TEXT UNIQUE NOT NULL,
    hash_contenido CHAR(64) NOT NULL,
    tipo_pieza VARCHAR(30) NOT NULL CHECK (tipo_pieza IN (
        'noticia', 'opinion', 'investigacion', 'comunicado_oficial', 'publirreportaje'
    )),
    titular TEXT NOT NULL,
    extracto_publico VARCHAR(260),
    categoria_id INT REFERENCES public.categorias(id),
    jurisdiccion_hecho_id VARCHAR(10) REFERENCES public.jurisdicciones(id),
    es_nacional BOOLEAN DEFAULT FALSE,
    es_patrocinado BOOLEAN DEFAULT FALSE,
    entidades_extraidas JSONB DEFAULT '[]'::jsonb,
    shingles_hashes JSONB DEFAULT '[]'::jsonb,
    embedding VECTOR(768),
    estado_origen VARCHAR(25) DEFAULT 'activo' CHECK (estado_origen IN (
        'activo', 'rectificado', 'eliminado_en_origen'
    )),
    publicado_en TIMESTAMPTZ NOT NULL,
    ingestado_en TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_contenidos_filtros
    ON public.contenidos (categoria_id, jurisdiccion_hecho_id, publicado_en DESC);
CREATE INDEX IF NOT EXISTS idx_contenidos_fuente_fecha
    ON public.contenidos (fuente_id, publicado_en DESC);

-- 5. Historias agrupadas con semáforo de verificación
CREATE TABLE IF NOT EXISTS public.historias (
    id BIGSERIAL PRIMARY KEY,
    titulo_neutral TEXT NOT NULL,
    categoria_principal_id INT REFERENCES public.categorias(id),
    jurisdiccion_principal_id VARCHAR(10) REFERENCES public.jurisdicciones(id),
    nivel_verificacion VARCHAR(20) NOT NULL DEFAULT 'fuente_unica' CHECK (
        nivel_verificacion IN ('fuente_unica', 'contrastado', 'documentado')
    ),
    cantidad_medios INT DEFAULT 1,
    fuentes_independientes_n INT DEFAULT 1,
    es_gacetilla_masiva BOOLEAN DEFAULT FALSE,
    es_encuesta_electoral BOOLEAN DEFAULT FALSE,
    primera_publicacion TIMESTAMPTZ NOT NULL,
    ultima_actualizacion TIMESTAMPTZ NOT NULL,
    estado VARCHAR(20) DEFAULT 'activa' CHECK (estado IN ('activa', 'archivada', 'dada_de_baja'))
);

CREATE INDEX IF NOT EXISTS idx_historias_portada
    ON public.historias (estado, ultima_actualizacion DESC);

CREATE TABLE IF NOT EXISTS public.historia_contenidos (
    historia_id BIGINT REFERENCES public.historias(id) ON DELETE CASCADE,
    contenido_id BIGINT REFERENCES public.contenidos(id) ON DELETE CASCADE,
    similitud DECIMAL(4,3) NOT NULL DEFAULT 1.000,
    es_replica BOOLEAN DEFAULT FALSE,
    PRIMARY KEY (historia_id, contenido_id)
);

-- 6. Análisis comparativo blindado (solo existe si fuentes_independientes_n >= 2)
CREATE TABLE IF NOT EXISTS public.analisis_comparativos (
    historia_id BIGINT PRIMARY KEY REFERENCES public.historias(id) ON DELETE CASCADE,
    es_causa_penal_sin_condena BOOLEAN DEFAULT FALSE,
    consenso_factico JSONB NOT NULL DEFAULT '[]'::jsonb,
    diferencias_enfoque JSONB NOT NULL DEFAULT '[]'::jsonb,
    datos_exclusivos_o_discrepancias JSONB NOT NULL DEFAULT '[]'::jsonb,
    generado_en TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================================================
-- SEGURIDAD RLS: Lectura pública controlada; escritura exclusiva service_role
-- ============================================================================
ALTER TABLE public.jurisdicciones ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.categorias ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fuentes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.contenidos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.historias ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.historia_contenidos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.analisis_comparativos ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "lectura_publica_jurisdicciones" ON public.jurisdicciones;
CREATE POLICY "lectura_publica_jurisdicciones" ON public.jurisdicciones FOR SELECT USING (true);

DROP POLICY IF EXISTS "lectura_publica_categorias" ON public.categorias;
CREATE POLICY "lectura_publica_categorias" ON public.categorias FOR SELECT USING (true);

DROP POLICY IF EXISTS "lectura_publica_fuentes" ON public.fuentes;
CREATE POLICY "lectura_publica_fuentes" ON public.fuentes FOR SELECT USING (activa = true);

DROP POLICY IF EXISTS "lectura_publica_contenidos" ON public.contenidos;
CREATE POLICY "lectura_publica_contenidos" ON public.contenidos FOR SELECT USING (estado_origen <> 'eliminado_en_origen');

DROP POLICY IF EXISTS "lectura_publica_historias" ON public.historias;
CREATE POLICY "lectura_publica_historias" ON public.historias FOR SELECT USING (estado = 'activa');

DROP POLICY IF EXISTS "lectura_publica_historia_contenidos" ON public.historia_contenidos;
CREATE POLICY "lectura_publica_historia_contenidos" ON public.historia_contenidos FOR SELECT USING (true);

DROP POLICY IF EXISTS "lectura_publica_analisis" ON public.analisis_comparativos;
CREATE POLICY "lectura_publica_analisis" ON public.analisis_comparativos FOR SELECT USING (true);
