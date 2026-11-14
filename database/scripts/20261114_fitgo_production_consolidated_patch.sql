-- ==============================================================================
-- FitGO: Master Production Supabase Setup & Performance Consolidation
-- ==============================================================================
-- Fecha: 2026-11-14
-- Ámbito: App Móvil (Expo/React Native) + Plataforma Web (Next.js 16)
--
-- Objetivos y Mejoras de Alto Valor:
-- 1. Optimización de alto rendimiento para Rankings y Squads (Web & App):
--    - Elimina N+1 queries en /api/squads-ranking agregando member_count en una sola consulta.
--    - Agrega role e is_pro a get_squad_leaderboard para formato de insignias/colores.
--    - Índice parcial para ranking en vivo (users con league_points y current_streak).
-- 2. Blindaje de roles privilegiados (owner, master, maestro, super_admin, admin):
--    - Evita degradaciones accidentales en webhooks de Stripe y revocaciones.
-- 3. Mensajería Directa y Realtime (direct_messages + Supabase Realtime publication).
-- 4. Métricas de Salud Diarias y Sync Atómico (daily_metrics, upsert_daily_metrics).
-- 5. Bucket de Almacenamiento Seguro ('social') para fotos y multimedia.
--
-- INSTRUCCIONES:
-- 1. Ve a tu panel de Supabase: https://supabase.com/dashboard/project/_/sql
-- 2. Pega todo el contenido de este archivo en el Editor SQL y haz clic en RUN.
-- ==============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. TABLA Y POLÍTICAS DE USUARIOS (Users, Roles e Índices de Ranking)
-- -----------------------------------------------------------------------------

-- Asegurar restricción de roles soportados
DO $$
DECLARE
    r RECORD;
BEGIN
    FOR r IN (
        SELECT conname 
        FROM pg_constraint 
        WHERE conrelid = 'public.users'::regclass 
          AND (conname LIKE '%role%' OR pg_get_constraintdef(oid) LIKE '%role%')
    ) LOOP
        EXECUTE 'ALTER TABLE public.users DROP CONSTRAINT IF EXISTS ' || quote_ident(r.conname);
    END LOOP;
END $$;

ALTER TABLE public.users
ADD CONSTRAINT users_role_check 
CHECK (role IN ('user', 'pro_user', 'admin', 'super_admin', 'owner', 'master', 'maestro'));

-- Columnas de gamificación, color y notificaciones
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS premium_color TEXT;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS name_color TEXT;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS target_water_ml INTEGER DEFAULT 2500;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS expo_push_token TEXT;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS notification_preferences JSONB DEFAULT '{"push_enabled": true, "meal_reminders": true, "social": true}'::jsonb;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS squad_points INT DEFAULT 0;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS league_points INT DEFAULT 0;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS current_streak INT DEFAULT 0;

-- Índices de alto rendimiento para el Ranking de Usuarios (Web & App)
CREATE INDEX IF NOT EXISTS idx_users_ranking_live 
ON public.users (league_points DESC NULLS LAST, current_streak DESC) 
WHERE name IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_users_premium_color ON public.users(premium_color);
CREATE INDEX IF NOT EXISTS idx_users_role ON public.users(role);

-- Funciones auxiliares STABLE para RLS seguro sin bloqueos
CREATE OR REPLACE FUNCTION public.get_current_user_role()
RETURNS TEXT AS $$
  SELECT role FROM public.users WHERE id = auth.uid();
$$ LANGUAGE sql SECURITY DEFINER STABLE;

CREATE OR REPLACE FUNCTION public.get_current_user_is_pro()
RETURNS BOOLEAN AS $$
  SELECT is_pro FROM public.users WHERE id = auth.uid();
$$ LANGUAGE sql SECURITY DEFINER STABLE;

-- RLS en users para actualización propia respetando inmutabilidad de rol/pro por cliente
DROP POLICY IF EXISTS "users_update_own" ON public.users;
CREATE POLICY "users_update_own" ON public.users
  FOR UPDATE
  USING (auth.uid() = id)
  WITH CHECK (
    auth.uid() = id
    AND (role IS NOT DISTINCT FROM public.get_current_user_role())
    AND (is_pro IS NOT DISTINCT FROM public.get_current_user_is_pro())
  );

-- RPC seguro para guardar color personalizado (disponible para Pro y Staff)
DROP FUNCTION IF EXISTS public.set_user_premium_color(text) CASCADE;
CREATE OR REPLACE FUNCTION public.set_user_premium_color(p_color TEXT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_user_id UUID := auth.uid();
    v_is_pro BOOLEAN;
    v_role TEXT;
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Not authenticated';
    END IF;

    SELECT is_pro, role INTO v_is_pro, v_role
    FROM public.users
    WHERE id = v_user_id;

    IF v_is_pro OR v_role IN ('owner', 'master', 'maestro', 'super_admin', 'admin', 'pro_user') THEN
        UPDATE public.users
        SET 
            premium_color = p_color,
            name_color = COALESCE(p_color, name_color),
            updated_at = NOW()
        WHERE id = v_user_id;
    ELSE
        UPDATE public.users
        SET 
            premium_color = NULL,
            updated_at = NOW()
        WHERE id = v_user_id;
    END IF;
END;
$$;
GRANT EXECUTE ON FUNCTION public.set_user_premium_color(TEXT) TO authenticated;

-- RPCs seguras de suscripción Pro con inmunidad de roles administrativos
DROP FUNCTION IF EXISTS public.upgrade_to_pro_user(uuid) CASCADE;
CREATE OR REPLACE FUNCTION public.upgrade_to_pro_user(target_user_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_role TEXT;
BEGIN
    SELECT role INTO v_role FROM public.users WHERE id = target_user_id;

    IF v_role IN ('owner', 'master', 'maestro', 'super_admin', 'admin') THEN
        UPDATE public.users
        SET is_pro = TRUE, updated_at = NOW()
        WHERE id = target_user_id;
    ELSE
        UPDATE public.users
        SET is_pro = TRUE, role = 'pro_user', updated_at = NOW()
        WHERE id = target_user_id;
    END IF;
END;
$$;

DROP FUNCTION IF EXISTS public.downgrade_from_pro(uuid) CASCADE;
CREATE OR REPLACE FUNCTION public.downgrade_from_pro(target_user_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_role TEXT;
BEGIN
    SELECT role INTO v_role FROM public.users WHERE id = target_user_id;

    -- Los roles staff y fundadores NUNCA son degradados a usuario regular
    IF v_role IN ('owner', 'master', 'maestro', 'super_admin', 'admin') THEN
        RETURN;
    END IF;

    UPDATE public.users
    SET 
        is_pro = FALSE,
        role = 'user',
        premium_color = NULL,
        name_color = NULL,
        pro_expires_at = NULL,
        pro_will_renew = FALSE,
        updated_at = NOW()
    WHERE id = target_user_id;
END;
$$;


-- -----------------------------------------------------------------------------
-- 2. SQUADS Y RANKING EN VIVO (Optimización de latencia y N+1)
-- -----------------------------------------------------------------------------

-- Drop previo para evitar error 42P13 al modificar tipo de retorno
DROP FUNCTION IF EXISTS public.get_top_squads_with_live_points(integer) CASCADE;
DROP FUNCTION IF EXISTS public.get_top_squads_with_live_points() CASCADE;

CREATE OR REPLACE FUNCTION public.get_top_squads_with_live_points(p_limit integer DEFAULT 50)
RETURNS TABLE (
    id            uuid,
    name          text,
    league_tier   text,
    invite_code   text,
    created_by    uuid,
    points        bigint,
    member_count  bigint
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    RETURN QUERY
    SELECT
        s.id,
        s.name,
        s.league_tier::text,
        s.invite_code,
        s.created_by,
        s.points::bigint AS points,
        COUNT(DISTINCT sm.user_id)::bigint AS member_count
    FROM public.squads s
    LEFT JOIN public.squad_members sm ON sm.squad_id = s.id
    GROUP BY s.id, s.name, s.league_tier, s.invite_code, s.created_by, s.points, s.created_at
    ORDER BY s.points DESC, s.created_at ASC
    LIMIT p_limit;
END;
$$;
GRANT EXECUTE ON FUNCTION public.get_top_squads_with_live_points(integer) TO anon, authenticated, service_role;

-- get_squad_leaderboard con rol e is_pro para renderizado consistente de avatares/colores
DROP FUNCTION IF EXISTS public.get_squad_leaderboard(uuid) CASCADE;

CREATE OR REPLACE FUNCTION public.get_squad_leaderboard(p_squad_id uuid)
RETURNS TABLE(
  user_id             uuid,
  name                text,
  avatar_url          text,
  league_points       integer,
  current_streak      integer,
  name_color          text,
  total_league_points integer,
  role                text,
  is_pro              boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RETURN QUERY
  SELECT 
    u.id AS user_id, 
    u.name, 
    u.avatar_url, 
    COALESCE(sm.contributed_points, 0) AS league_points, 
    COALESCE(u.current_streak, 0) AS current_streak,
    CASE 
      WHEN u.is_pro AND (u.name_color IS NULL OR u.name_color = '') THEN '#FFB800' 
      ELSE u.name_color 
    END as name_color,
    COALESCE(u.league_points, 0) as total_league_points,
    COALESCE(u.role, 'user') as role,
    COALESCE(u.is_pro, false) as is_pro
  FROM public.users u
  INNER JOIN public.squad_members sm ON sm.user_id = u.id
  WHERE sm.squad_id = p_squad_id
  ORDER BY sm.contributed_points DESC;
END;
$$;
GRANT EXECUTE ON FUNCTION public.get_squad_leaderboard(uuid) TO anon, authenticated, service_role;


-- -----------------------------------------------------------------------------
-- 3. MENSAJERÍA DIRECTA Y CHATS EN TIEMPO REAL
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.direct_messages (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    sender_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    receiver_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    content TEXT NOT NULL DEFAULT '',
    image_url TEXT,
    audio_url TEXT,
    is_read BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL
);

ALTER TABLE public.direct_messages ADD COLUMN IF NOT EXISTS content TEXT NOT NULL DEFAULT '';
ALTER TABLE public.direct_messages ADD COLUMN IF NOT EXISTS image_url TEXT;
ALTER TABLE public.direct_messages ADD COLUMN IF NOT EXISTS audio_url TEXT;
ALTER TABLE public.direct_messages ADD COLUMN IF NOT EXISTS is_read BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.direct_messages ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL;

CREATE INDEX IF NOT EXISTS idx_direct_messages_participants ON public.direct_messages(sender_id, receiver_id);
CREATE INDEX IF NOT EXISTS idx_direct_messages_receiver_read ON public.direct_messages(receiver_id, is_read);
CREATE INDEX IF NOT EXISTS idx_direct_messages_created_at ON public.direct_messages(created_at DESC);

ALTER TABLE public.direct_messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view their own direct messages" ON public.direct_messages;
CREATE POLICY "Users can view their own direct messages" 
ON public.direct_messages FOR SELECT 
USING (auth.uid() = sender_id OR auth.uid() = receiver_id);

DROP POLICY IF EXISTS "Users can send direct messages" ON public.direct_messages;
CREATE POLICY "Users can send direct messages" 
ON public.direct_messages FOR INSERT 
WITH CHECK (auth.uid() = sender_id);

DROP POLICY IF EXISTS "Users can mark received messages as read" ON public.direct_messages;
CREATE POLICY "Users can mark received messages as read" 
ON public.direct_messages FOR UPDATE 
USING (auth.uid() = receiver_id)
WITH CHECK (auth.uid() = receiver_id);

DROP POLICY IF EXISTS "Users can delete their own direct messages" ON public.direct_messages;
CREATE POLICY "Users can delete their own direct messages" 
ON public.direct_messages FOR DELETE 
USING (auth.uid() = sender_id OR auth.uid() = receiver_id);

ALTER TABLE public.direct_messages REPLICA IDENTITY FULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    CREATE PUBLICATION supabase_realtime;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables 
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'direct_messages'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.direct_messages;
  END IF;
END $$;


-- -----------------------------------------------------------------------------
-- 4. MÉTRICAS DIARIAS DE SALUD (daily_metrics) Y UPSERT ATÓMICO
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.daily_metrics (
  id              UUID       PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         UUID       NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  date            DATE       NOT NULL,
  water_ml        INTEGER    DEFAULT 0,
  steps           INTEGER    DEFAULT 0,
  sleep_hours     NUMERIC(4,1),
  neat_level      TEXT,
  exercise_level  TEXT,
  created_at      TIMESTAMPTZ DEFAULT NOW(),
  updated_at      TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE (user_id, date)
);

ALTER TABLE public.daily_metrics ADD COLUMN IF NOT EXISTS active_calories INTEGER DEFAULT 0;
ALTER TABLE public.daily_metrics ADD COLUMN IF NOT EXISTS suggested_water_ml INTEGER DEFAULT 2000;

CREATE INDEX IF NOT EXISTS idx_daily_metrics_user_date ON public.daily_metrics (user_id, date DESC);
CREATE INDEX IF NOT EXISTS idx_daily_metrics_active_cals ON public.daily_metrics (active_calories);

ALTER TABLE public.daily_metrics ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "daily_metrics_own" ON public.daily_metrics;
DROP POLICY IF EXISTS "daily_metrics_own_all" ON public.daily_metrics;
CREATE POLICY "daily_metrics_own_all" 
ON public.daily_metrics FOR ALL 
USING (auth.uid() = user_id)
WITH CHECK (auth.uid() = user_id);

CREATE OR REPLACE FUNCTION public.upsert_daily_metrics(
  p_date DATE,
  p_water_ml INTEGER DEFAULT 0,
  p_steps INTEGER DEFAULT 0,
  p_sleep_hours NUMERIC DEFAULT 0,
  p_neat_level TEXT DEFAULT NULL,
  p_exercise_level TEXT DEFAULT NULL,
  p_active_calories INTEGER DEFAULT 0,
  p_suggested_water_ml INTEGER DEFAULT 2500
)
RETURNS public.daily_metrics
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_result public.daily_metrics;
BEGIN
  INSERT INTO public.daily_metrics (
    user_id,
    date,
    water_ml,
    steps,
    sleep_hours,
    neat_level,
    exercise_level,
    active_calories,
    suggested_water_ml,
    updated_at
  )
  VALUES (
    auth.uid(),
    p_date,
    COALESCE(p_water_ml, 0),
    COALESCE(p_steps, 0),
    p_sleep_hours,
    p_neat_level,
    p_exercise_level,
    COALESCE(p_active_calories, 0),
    COALESCE(p_suggested_water_ml, 2500),
    NOW()
  )
  ON CONFLICT (user_id, date) DO UPDATE
  SET
    water_ml = EXCLUDED.water_ml,
    steps = EXCLUDED.steps,
    sleep_hours = EXCLUDED.sleep_hours,
    neat_level = EXCLUDED.neat_level,
    exercise_level = EXCLUDED.exercise_level,
    active_calories = EXCLUDED.active_calories,
    suggested_water_ml = EXCLUDED.suggested_water_ml,
    updated_at = NOW()
  RETURNING * INTO v_result;

  RETURN v_result;
END;
$$;
GRANT EXECUTE ON FUNCTION public.upsert_daily_metrics(DATE, INTEGER, INTEGER, NUMERIC, TEXT, TEXT, INTEGER, INTEGER) TO authenticated;


-- -----------------------------------------------------------------------------
-- 5. BUCKET DE ALMACENAMIENTO SEGURO 'social'
-- -----------------------------------------------------------------------------

INSERT INTO storage.buckets (id, name, public) 
VALUES ('social', 'social', true)
ON CONFLICT (id) DO UPDATE SET public = true;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'Social Bucket Public Select') THEN
    CREATE POLICY "Social Bucket Public Select" 
    ON storage.objects FOR SELECT 
    USING (bucket_id = 'social');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'Social Bucket Authenticated Insert') THEN
    CREATE POLICY "Social Bucket Authenticated Insert" 
    ON storage.objects FOR INSERT 
    WITH CHECK (bucket_id = 'social' AND auth.role() = 'authenticated');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'Social Bucket Authenticated Update') THEN
    CREATE POLICY "Social Bucket Authenticated Update" 
    ON storage.objects FOR UPDATE 
    USING (bucket_id = 'social' AND auth.uid() = owner);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'Social Bucket Authenticated Delete') THEN
    CREATE POLICY "Social Bucket Authenticated Delete" 
    ON storage.objects FOR DELETE 
    USING (bucket_id = 'social' AND auth.uid() = owner);
  END IF;
END $$;

COMMIT;
