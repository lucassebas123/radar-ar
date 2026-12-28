-- ============================================================================
-- 03_SEED_ARGENTINA.SQL — 24 Jurisdicciones INDEC, Categorías y Fuentes Piloto
-- ============================================================================

INSERT INTO public.jurisdicciones (id, nombre, region) VALUES
('02', 'Ciudad Autónoma de Buenos Aires', 'AMBA'),
('06', 'Buenos Aires', 'Centro'),
('10', 'Catamarca', 'NOA'),
('14', 'Córdoba', 'Centro'),
('18', 'Corrientes', 'NEA'),
('22', 'Chaco', 'NEA'),
('26', 'Chubut', 'Patagonia'),
('30', 'Entre Ríos', 'Centro'),
('34', 'Formosa', 'NEA'),
('38', 'Jujuy', 'NOA'),
('42', 'La Pampa', 'Patagonia'),
('46', 'La Rioja', 'NOA'),
('50', 'Mendoza', 'Cuyo'),
('54', 'Misiones', 'NEA'),
('58', 'Neuquén', 'Patagonia'),
('62', 'Río Negro', 'Patagonia'),
('66', 'Salta', 'NOA'),
('70', 'San Juan', 'Cuyo'),
('74', 'San Luis', 'Cuyo'),
('78', 'Santa Cruz', 'Patagonia'),
('82', 'Santa Fe', 'Centro'),
('86', 'Santiago del Estero', 'NOA'),
('90', 'Tucumán', 'NOA'),
('94', 'Tierra del Fuego', 'Patagonia')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.categorias (slug, nombre) VALUES
('politica', 'Política'),
('economia', 'Economía y Finanzas'),
('policiales', 'Policiales'),
('judiciales', 'Judiciales'),
('sociedad', 'Sociedad'),
('campo', 'Agro y Campo'),
('salud', 'Salud'),
('educacion', 'Educación'),
('tecnologia', 'Ciencia y Tecnología'),
('deportes', 'Deportes'),
('general', 'Interés General')
ON CONFLICT (slug) DO NOTHING;

-- Fuentes piloto iniciales (Nivel A: Organismos, Nivel B: Diarios Nacionales y Provinciales)
-- Podés activar/desactivar o sumar más diarios desde Supabase Table Editor
INSERT INTO public.fuentes
(nombre, nivel_rigor, tipo_fuente, grupo_empresarial, dominio, jurisdiccion_sede_id, url_rss, requiere_suscripcion, acepta_utm)
VALUES
('La Nación', 'B', 'diario_nacional', 'MN La Nación', 'lanacion.com.ar', '02', 'https://www.lanacion.com.ar/arc/outboundfeeds/rss/?outputType=xml', true, true),
('Clarín', 'B', 'diario_nacional', 'Grupo Clarín', 'clarin.com', '02', 'https://www.clarin.com/rss/lo-ultimo/', true, true),
('Infobae', 'B', 'diario_nacional', 'Infobae', 'infobae.com', '02', 'https://www.infobae.com/arc/outboundfeeds/rss/', false, true),
('Página/12', 'B', 'diario_nacional', 'Grupo Octubre', 'pagina12.com.ar', '02', 'https://www.pagina12.com.ar/rss/portada', false, true),
('Perfil', 'B', 'diario_nacional', 'Editorial Perfil', 'perfil.com', '02', 'https://www.perfil.com/feed', false, true),
('Ámbito Financiero', 'B', 'revista', 'Grupo Indalo', 'ambito.com', '02', 'https://www.ambito.com/rss/pages/home.xml', false, true),
('El Cronista', 'B', 'revista', 'Grupo América', 'cronista.com', '02', 'https://www.cronista.com/files/rss/news.xml', true, true),
('La Voz del Interior', 'B', 'diario_provincial', 'Grupo Clarín', 'lavoz.com.ar', '14', 'https://www.lavoz.com.ar/arc/outboundfeeds/rss/?outputType=xml', true, true),
('La Capital (Rosario)', 'B', 'diario_provincial', 'Grupo América', 'lacapital.com.ar', '82', 'https://www.lacapital.com.ar/rss/home.xml', false, true),
('Los Andes', 'B', 'diario_provincial', 'Grupo Clarín', 'losandes.com.ar', '50', 'https://www.losandes.com.ar/arc/outboundfeeds/rss/?outputType=xml', true, true),
('El Litoral (Corrientes)', 'B', 'diario_provincial', 'El Litoral Ctes', 'ellitoral.com.ar', '18', 'https://www.ellitoral.com.ar/corrientes/rss/', false, true),
('Diario Época', 'B', 'diario_provincial', 'Diario Época', 'diarioepoca.com', '18', 'https://www.diarioepoca.com/rss/', false, true),
('Diario Norte', 'B', 'diario_provincial', 'Editorial Chaco', 'diarionorte.com', '22', 'https://www.diarionorte.com/rss/ultimas-noticias.xml', false, true),
('La Gaceta (Tucumán)', 'B', 'diario_provincial', 'La Gaceta', 'lagaceta.com.ar', '90', 'https://www.lagaceta.com.ar/rss/ultimas-noticias', true, true),
('Río Negro', 'B', 'diario_provincial', 'Editorial Río Negro', 'rionegro.com.ar', '62', 'https://www.rionegro.com.ar/feed/', false, true),
('El Tribuno (Salta)', 'B', 'diario_provincial', 'Horizontes SA', 'eltribuno.com', '66', 'https://www.eltribuno.com/salta/rss', false, true),
('Argentina.gob.ar Noticias', 'A', 'organismo_oficial', 'Estado Nacional', 'argentina.gob.ar', '02', 'https://www.argentina.gob.ar/noticias/rss', false, false)
ON CONFLICT (dominio) DO NOTHING;
