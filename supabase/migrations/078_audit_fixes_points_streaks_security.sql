-- ==============================================================================
-- Migration 078: Audit Fixes — Ranking Points, Squad Sync, Security & Indexes
-- ==============================================================================
BEGIN;

-- 1. CRITICAL FIX: Remove broken materialized view trigger on users.league_points
-- PostgreSQL forbids `REFRESH MATERIALIZED VIEW CONCURRENTLY` inside a trigger/function,
-- which caused every UPDATE to users.league_points (and point-awarding triggers) to fail.
DROP TRIGGER IF EXISTS trg_refresh_ranking_on_point_change ON public.users;
DROP FUNCTION IF EXISTS public.refresh_global_ranking() CASCADE;
REVOKE ALL ON MATERIALIZED VIEW IF EXISTS public.mv_global_ranking FROM anon, authenticated;
DROP MATERIALIZED VIEW IF EXISTS public.mv_global_ranking CASCADE;

-- 2. Ensure social point triggers also propagate to squad_members & squads
CREATE OR REPLACE FUNCTION public.trg_award_points_on_post()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_streak integer;
  v_mult   numeric;
  v_pts    integer;
  v_squad  uuid;
BEGIN
  SELECT COALESCE(current_streak, 0) INTO v_streak FROM public.users WHERE id = NEW.user_id;
  v_mult := public.get_streak_multiplier(v_streak);
  v_pts  := GREATEST(ROUND(15 * v_mult), 1);

  UPDATE public.users
  SET league_points = COALESCE(league_points, 0) + v_pts,
      squad_points  = COALESCE(squad_points, 0) + v_pts
  WHERE id = NEW.user_id;

  SELECT squad_id INTO v_squad FROM public.squad_members WHERE user_id = NEW.user_id LIMIT 1;
  IF v_squad IS NOT NULL THEN
    UPDATE public.squad_members
    SET contributed_points = COALESCE(contributed_points, 0) + v_pts
    WHERE squad_id = v_squad AND user_id = NEW.user_id;
    PERFORM public.recalculate_league_tier(v_squad);
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.trg_award_points_on_comment()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_streak integer;
  v_mult   numeric;
  v_pts    integer;
  v_squad  uuid;
BEGIN
  SELECT COALESCE(current_streak, 0) INTO v_streak FROM public.users WHERE id = NEW.user_id;
  v_mult := public.get_streak_multiplier(v_streak);
  v_pts  := GREATEST(ROUND(5 * v_mult), 1);

  UPDATE public.users
  SET league_points = COALESCE(league_points, 0) + v_pts,
      squad_points  = COALESCE(squad_points, 0) + v_pts
  WHERE id = NEW.user_id;

  SELECT squad_id INTO v_squad FROM public.squad_members WHERE user_id = NEW.user_id LIMIT 1;
  IF v_squad IS NOT NULL THEN
    UPDATE public.squad_members
    SET contributed_points = COALESCE(contributed_points, 0) + v_pts
    WHERE squad_id = v_squad AND user_id = NEW.user_id;
    PERFORM public.recalculate_league_tier(v_squad);
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.trg_award_points_on_like()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_streak integer;
  v_mult   numeric;
  v_pts    integer;
  v_squad  uuid;
BEGIN
  SELECT COALESCE(current_streak, 0) INTO v_streak FROM public.users WHERE id = NEW.user_id;
  v_mult := public.get_streak_multiplier(v_streak);
  v_pts  := GREATEST(ROUND(2 * v_mult), 1);

  UPDATE public.users
  SET league_points = COALESCE(league_points, 0) + v_pts,
      squad_points  = COALESCE(squad_points, 0) + v_pts
  WHERE id = NEW.user_id;

  SELECT squad_id INTO v_squad FROM public.squad_members WHERE user_id = NEW.user_id LIMIT 1;
  IF v_squad IS NOT NULL THEN
    UPDATE public.squad_members
    SET contributed_points = COALESCE(contributed_points, 0) + v_pts
    WHERE squad_id = v_squad AND user_id = NEW.user_id;
    PERFORM public.recalculate_league_tier(v_squad);
  END IF;
  RETURN NEW;
END;
$$;

-- 3. Security: Lock down privileged SECURITY DEFINER functions from anon/public
DO $$
DECLARE
  fn text;
  admin_fns text[] := ARRAY[
    'public.grant_owner_access(uuid)',
    'public.upgrade_to_pro_user(uuid)',
    'public.downgrade_from_pro(uuid)',
    'public.cancel_pro_subscription(uuid)',
    'public.start_trial(uuid)',
    'public.verify_and_update_pro_status(uuid)',
    'public.revoke_expired_subscriptions()',
    'public.revoke_expired_trials()'
  ];
  auth_only_fns text[] := ARRAY[
    'public.award_league_points(uuid, integer, text)',
    'public.award_league_points_atomic(uuid, integer, text)',
    'public.complete_challenge_atomic(uuid, uuid)',
    'public.create_squad_atomic(text, uuid)',
    'public.delete_user()',
    'public.delete_user_account()',
    'public.set_user_premium_color(text)',
    'public.start_free_trial()',
    'public.transfer_squad_leadership(uuid, uuid)',
    'public.upsert_daily_metrics(date, integer, integer, numeric, text, text, integer, integer)',
    'public.search_users_by_email_or_id(text)',
    'public.recalculate_league_tier(uuid)'
  ];
BEGIN
  FOREACH fn IN ARRAY admin_fns LOOP
    IF to_regprocedure(fn) IS NOT NULL THEN
      EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn);
    END IF;
  END LOOP;

  FOREACH fn IN ARRAY auth_only_fns LOOP
    IF to_regprocedure(fn) IS NOT NULL THEN
      EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon', fn);
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', fn);
    END IF;
  END LOOP;
END $$;

-- 4. Performance: Add missing foreign key indexes flagged by Supabase Advisor
CREATE INDEX IF NOT EXISTS idx_challenge_participants_user_id ON public.challenge_participants(user_id);
CREATE INDEX IF NOT EXISTS idx_challenges_creator_id ON public.challenges(creator_id);
CREATE INDEX IF NOT EXISTS idx_post_comments_user_id ON public.post_comments(user_id);
CREATE INDEX IF NOT EXISTS idx_post_likes_user_id ON public.post_likes(user_id);
CREATE INDEX IF NOT EXISTS idx_squads_created_by ON public.squads(created_by);
CREATE INDEX IF NOT EXISTS idx_recipes_user_id ON public.recipes(user_id);
CREATE INDEX IF NOT EXISTS idx_users_league_points_desc ON public.users(league_points DESC NULLS LAST) WHERE name IS NOT NULL;

COMMIT;
