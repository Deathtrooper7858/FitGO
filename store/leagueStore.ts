import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '../services/supabase';
import { NotificationTriggers } from '../utils/notificationTriggers';
import { getLocalDateString } from '../utils/date';
import i18n from '../i18n';
import { reportError } from '../utils/errorReporter';
import { useAuthStore } from './authStore';

// AsyncStorage adapter — SecureStore has a hard 2KB/key limit on Android which
// causes silent persist failures when leagueStore data grows (members list etc.)

// ─── Types ────────────────────────────────────────────────────────────────────

export type LeagueTier = 'bronce' | 'plata' | 'oro' | 'platino' | 'esmeralda' | 'diamante' | 'maestro' | 'leyenda' | 'titan' | 'celestial';

export interface SquadMember {
  user_id: string;
  name: string;
  avatar_url?: string;
  league_points: number;
  current_streak: number;
  name_color?: string;
  total_league_points?: number;
}

export interface Squad {
  id: string;
  name: string;
  league_tier: LeagueTier;
  points: number;
  invite_code: string;
  created_by: string;
}

export interface PointLogEntry {
  id: string;
  points: number;
  reason: string;
  created_at: string;
}

interface LeagueStore {
  // State
  squad: Squad | null;
  members: SquadMember[];
  myPoints: number;
  mySquadPoints: number;
  myStreak: number;
  todayPointsEarned: number;
  lastPointsDate: string;
  rewardVisible: boolean;
  rewardPoints: number;
  loading: boolean;
  error: string | null;
  topSquads: Squad[];

  // Actions
  fetchMySquad: (userId: string) => Promise<void>;
  createSquad: (name: string, userId: string) => Promise<Squad | null>;
  joinSquadByCode: (code: string, userId: string) => Promise<boolean>;
  leaveSquad: (userId: string) => Promise<void>;
  awardPoints: (userId: string, points: number, reason: string) => Promise<void>;
  checkAndAwardMacroPoints: (
    userId: string,
    consumed: { calories: number; protein: number; carbs: number; fat: number },
    target: { calories: number; protein: number; carbs: number; fat: number }
  ) => Promise<void>;
  fetchTopSquads: () => Promise<void>;
  fetchSquadMembers: (squadId: string) => Promise<SquadMember[]>;
  removeMember: (squadId: string, userId: string) => Promise<boolean>;
  deleteSquad: (squadId: string) => Promise<boolean>;
  transferLeadership: (squadId: string, newOwnerId: string) => Promise<boolean>;
  subscribeToSquadRealtime: (squadId: string, userId: string) => () => void;
  showReward: (points: number) => void;
  hideReward: () => void;
  reset: () => void;
}

let activeSquadChannel: any = null;

// ─── Helpers ─────────────────────────────────────────────────────────────────

// ── Anti-Cheating Rules & Throttles ──────────────────────────────────────────
const ANTI_CHEAT = {
  MAX_DAILY_POINTS: 1500,
  MAX_SINGLE_AWARD: 500,
  MIN_AWARD_INTERVAL_MS: 1200,
  VALID_REASONS: new Set([
    'meal_log',
    'macro_perfect',
    'workout',
    'hydration',
    'squad_created',
    'challenge_completed',
    'streak_milestone',
    'social_post',
    'general',
    'step_goal',
    'fasting_completed',
  ]),
};

let lastAwardCallTime = 0;
let lastAwardCallReason = '';

export const LEAGUE_POINTS = {
  MEAL_LOG: 10,
  MACRO_PERFECT: 100,
} as const;

function getStreakMultiplier(streak: number): number {
  if (streak >= 15) return 2.0;
  if (streak >= 8)  return 1.5;
  if (streak >= 3)  return 1.2;
  return 1.0;
}

function isWithinMargin(consumed: number, target: number, marginPct = 0.05): boolean {
  if (target === 0) return true;
  const ratio = consumed / target;
  return ratio >= (1 - marginPct) && ratio <= (1 + marginPct);
}

// ─── Store ────────────────────────────────────────────────────────────────────

export const useLeagueStore = create<LeagueStore>()(
  persist(
    (set, get) => ({
      squad: null,
      members: [],
      myPoints: 0,
      mySquadPoints: 0,
      myStreak: 0,
      todayPointsEarned: 0,
      lastPointsDate: getLocalDateString(),
      rewardVisible: false,
      rewardPoints: 0,
      loading: false,
      error: null,
      topSquads: [],

  // ── Fetch the squad for the current user ────────────────────────────
  fetchMySquad: async (userId: string) => {
    set({ loading: true, error: null });
    try {
      // Fetch user stats and squad membership IN PARALLEL (~2x faster than sequential)
      const [statsResult, memberResult] = await Promise.all([
        supabase
          .from('users')
          .select('league_points, current_streak, squad_members(contributed_points)')
          .eq('id', userId)
          .limit(1)
          .maybeSingle(),
        supabase
          .from('squad_members')
          .select('squad_id')
          .eq('user_id', userId)
          .limit(1)
          .maybeSingle(),
      ]);

      const { data: myStats, error: statsErr } = statsResult;
      const { data: membership, error: memberErr } = memberResult;

      if (statsErr && statsErr?.message !== 'AbortError: Aborted' && statsErr?.name !== 'AbortError') {
        console.warn('[League] fetchMySquad stats error, keeping cache:', statsErr.message);
        set({ loading: false });
        return;
      }

      const realPoints  = myStats?.league_points   ?? 0;
      const realStreak  = myStats?.current_streak  ?? 0;
      const contributedPoints = Array.isArray(myStats?.squad_members)
        ? (myStats.squad_members[0]?.contributed_points ?? 0)
        : ((myStats?.squad_members as any)?.contributed_points ?? 0);

      // Network error: update points but keep squad cached
      if (memberErr) {
        if (memberErr?.message !== 'AbortError: Aborted' && memberErr?.name !== 'AbortError') {
          console.warn('[League] fetchMySquad membership error, keeping cache:', memberErr.message);
        }
        // Still update the real points even if squad fetch failed
        set({ myPoints: realPoints, myStreak: realStreak, loading: false });
        return;
      }

      if (!membership) {
        // User has no squad — clear squad data but KEEP their real points
        set({
          squad: null,
          members: [],
          myPoints: realPoints,
          mySquadPoints: 0,
          myStreak: realStreak,
          loading: false,
        });
        return;
      }

      // Get squad info
      const { data: squadData, error: squadErr } = await supabase
        .from('squads')
        .select('*')
        .eq('id', membership.squad_id)
        .limit(1)
        .maybeSingle();

      if (squadErr) {
        if (squadErr?.message !== 'AbortError: Aborted' && squadErr?.name !== 'AbortError') {
          console.warn('[League] Squad fetch error, keeping cache:', squadErr.message);
        }
        set({ myPoints: realPoints, myStreak: realStreak, loading: false });
        return;
      }

      // Get leaderboard
      const { data: leaderboard, error: lbErr } = await supabase
        .rpc('get_squad_leaderboard', { p_squad_id: membership.squad_id });

      if (lbErr && lbErr.message !== 'AbortError: Aborted' && lbErr.name !== 'AbortError') {
        console.warn('[League] Leaderboard error:', lbErr.message);
      }

      set({
        squad: squadData as Squad,
        members: (leaderboard ?? []) as SquadMember[],
        myPoints: realPoints,
        mySquadPoints: contributedPoints,
        myStreak: realStreak,
        loading: false,
      });
    } catch (err: any) {
      // Never wipe squad on unknown error - keep cache
      if (err?.message !== 'AbortError: Aborted' && err?.name !== 'AbortError') {
        console.warn('[League] fetchMySquad unexpected error, keeping cache:', err.message);
      }
      set({ loading: false });
    }
  },

  // ── Fetch Top Squads via SECURITY DEFINER RPC (bypasses RLS) ────────────────
  fetchTopSquads: async () => {
    try {
      const { data, error } = await supabase
        .rpc('get_top_squads_with_live_points', { p_limit: 10 });

      if (error) {
        // Fallback: direct table query with stored points
        if (error?.message !== 'AbortError: Aborted' && error?.name !== 'AbortError') {
          console.warn('[League] fetchTopSquads RPC failed, falling back:', error.message);
        }
        const { data: fallback, error: fbErr } = await supabase
          .from('squads')
          .select('*')
          .order('points', { ascending: false })
          .limit(10);
        if (!fbErr) set({ topSquads: (fallback ?? []) as Squad[] });
        return;
      }

      set({ topSquads: (data ?? []) as Squad[] });
    } catch (err: any) {
      if (err?.message !== 'AbortError: Aborted' && err?.name !== 'AbortError') {
        console.warn('[League] fetchTopSquads unexpected error:', err);
      }
    }
  },

  // ── Fetch arbitrary squad members ─────────────────────────────────────────
  fetchSquadMembers: async (squadId: string) => {
    try {
      const { data, error } = await supabase
        .rpc('get_squad_leaderboard', { p_squad_id: squadId });
      if (error) {
        console.warn('[League] fetchSquadMembers error:', error.message);
        return [];
      }
      return (data || []).map((m: any) => {
        let color = m.name_color?.trim() || null;
        if (color?.toLowerCase() === '#4c1d95') color = '#8B5CF6';
        const hasPremium = !!(m.is_pro || ['owner', 'master', 'maestro', 'admin', 'super_admin', 'pro_user'].includes(m.role || ''));
        if (hasPremium && (!color || color === '')) {
          color = '#FFB800';
        }
        return {
          ...m,
          name_color: color,
        };
      }) as SquadMember[];
    } catch (err: any) {
      console.warn('[League] fetchSquadMembers unexpected error:', err.message);
      return [];
    }
  },

  // ── Create a new squad ────────────────────────────────────────────────────
  createSquad: async (name: string, userId: string) => {
    set({ loading: true, error: null });
    try {
      // Use atomic RPC — creates squad + adds creator in a single transaction
      const { data, error } = await supabase.rpc('create_squad_atomic', {
        p_name: name,
        p_user_id: userId,
      });

      if (error) throw error;
      if (!data) throw new Error('Failed to create squad');

      // Reset only squad contribution points, not total league_points
      set({ mySquadPoints: 0, todayPointsEarned: 0 });
      
      await get().fetchMySquad(userId);
      await get().awardPoints(userId, 50, 'squad_created');
      
      return data as Squad;
    } catch (err: any) {
      reportError(err, { module: 'LeagueStore', action: 'createSquad' });
      set({ error: err.message, loading: false });
      return null;
    }
  },

  // ── Join a squad with an invite code ──────────────────────────────────────
  joinSquadByCode: async (code: string, userId: string) => {
    set({ loading: true, error: null });
    try {
      const { data: squadData, error: findErr } = await supabase
        .from('squads')
        .select('*')
        .eq('invite_code', code.trim().toLowerCase())
        .limit(1)
        .maybeSingle();

      if (findErr || !squadData) {
        set({ error: i18n.t('competitive.squads.invalidCode'), loading: false });
        return false;
      }

      const { error: joinErr } = await supabase
        .from('squad_members')
        .insert({ squad_id: squadData.id, user_id: userId });

      if (joinErr) {
        if (joinErr.message.includes('more than 5')) {
          set({ error: i18n.t('competitive.squads.full'), loading: false });
        } else {
          set({ error: joinErr.message, loading: false });
        }
        return false;
      }

      // Reset only squad contribution points, total league_points stay intact
      await supabase.from('users').update({ squad_points: 0 }).eq('id', userId);
      set({ mySquadPoints: 0, todayPointsEarned: 0 });

      // Fetch existing members' push tokens to notify them
      const { data: membersInfo } = await supabase
        .from('squad_members')
        .select('users(expo_push_token)')
        .eq('squad_id', squadData.id);
      
      if (membersInfo) {
        const tokens = membersInfo.map(m => (m.users as any)?.expo_push_token).filter(Boolean);
        const { profile } = useAuthStore.getState();
        if (tokens.length > 0 && profile) {
          NotificationTriggers.social.memberJoined(tokens, profile.name || 'Alguien', squadData.name);
        }
      }

      await get().fetchMySquad(userId);
      return true;
    } catch (err: any) {
      set({ error: err.message, loading: false });
      return false;
    }
  },

  // ── Leave current squad ───────────────────────────────────────────────────
  leaveSquad: async (userId: string) => {
    const { squad } = get();
    if (!squad) return;
    
    set({ loading: true, error: null });
    try {
      const { error } = await supabase
        .from('squad_members')
        .delete()
        .match({ squad_id: squad.id, user_id: userId });
      
      if (error) throw error;
      
      // Reset only squad contribution points, league_points stay intact
      await supabase.from('users').update({ squad_points: 0 }).eq('id', userId);
      
      await supabase.rpc('recalculate_league_tier', { p_squad_id: squad.id });

      // Fetch real points from DB after leaving
      const { data: freshStats } = await supabase
        .from('users')
        .select('league_points, current_streak')
        .eq('id', userId)
        .limit(1)
        .maybeSingle();
      
      set({ squad: null, members: [], mySquadPoints: 0, todayPointsEarned: 0,
            myPoints: freshStats?.league_points ?? get().myPoints,
            myStreak: freshStats?.current_streak ?? get().myStreak });
    } catch (err: any) {
      reportError(err, { module: 'LeagueStore', action: 'leaveSquad' });
      set({ error: err.message });
    } finally {
      set({ loading: false });
    }
  },

  // ── Remove a member (leader only) ─────────────────────────────────────────
  removeMember: async (squadId: string, memberId: string) => {
    const { profile } = useAuthStore.getState();
    const { squad } = get();
    if (squad?.id !== squadId || squad?.created_by !== profile?.id) return false;

    set({ loading: true, error: null });
    try {
      const { error } = await supabase
        .from('squad_members')
        .delete()
        .match({ squad_id: squadId, user_id: memberId });
      
      if (error) throw error;

      await supabase.rpc('recalculate_league_tier', { p_squad_id: squadId });
      await get().fetchMySquad(profile!.id);

      // Notify kicked member
      const { data: memberData } = await supabase.from('users').select('expo_push_token').eq('id', memberId).limit(1).maybeSingle();
      if (memberData?.expo_push_token) {
        NotificationTriggers.social.memberKicked(memberData.expo_push_token, squad?.name || 'el squad');
      }
      
      return true;
    } catch (err: any) {
      reportError(err, { module: 'LeagueStore', action: 'removeMember', extra: { squadId, memberId } });
      set({ error: err.message, loading: false });
      return false;
    }
  },

  // ── Delete squad ──────────────────────────────────────────────────────────
  deleteSquad: async (squadId: string) => {
    const { profile } = useAuthStore.getState();
    const { members, squad } = get();
    set({ loading: true, error: null });
    try {
      const { error } = await supabase
        .from('squads')
        .delete()
        .match({ id: squadId, created_by: profile?.id });
      if (error) throw error;

      // Reset only squad contribution points for all members, NOT league_points
      if (members.length > 0) {
        const memberIds = members.map(m => m.user_id);
        // Parallel batch operations instead of sequential
        const [, tokenResult] = await Promise.all([
          supabase.from('users').update({ squad_points: 0 }).in('id', memberIds),
          supabase.from('users').select('expo_push_token').in('id', memberIds),
        ]);
        
        if (tokenResult.data) {
          const tokens = tokenResult.data.map(m => m.expo_push_token).filter(Boolean);
          if (tokens.length > 0) {
            NotificationTriggers.social.squadDeleted(tokens as string[], squad?.name || 'Squad');
          }
        }
      }

      set({ squad: null, members: [], mySquadPoints: 0, todayPointsEarned: 0, loading: false });
      return true;
    } catch (err: any) {
      reportError(err, { module: 'LeagueStore', action: 'deleteSquad', extra: { squadId } });
      set({ error: err.message, loading: false });
      return false;
    }
  },

  // ── Transfer leadership ───────────────────────────────────────────────────
  transferLeadership: async (squadId: string, newOwnerId: string) => {
    set({ loading: true, error: null });
    try {
      const { error } = await supabase.rpc('transfer_squad_leadership', {
        p_squad_id: squadId,
        p_new_owner_id: newOwnerId,
      });
      if (error) throw error;
      const { profile } = useAuthStore.getState();
      if (profile?.id) await get().fetchMySquad(profile.id);
      return true;
    } catch (err: any) {
      reportError(err, { module: 'LeagueStore', action: 'transferLeadership', extra: { squadId, newOwnerId } });
      set({ error: err.message, loading: false });
      return false;
    }
  },

  // ── Award generic points via RPC with Anti-Cheating validation ───────────
  awardPoints: async (userId: string, points: number, reason: string) => {
    // 1. Anti-Cheat: Validate Reason
    const sanitizedReason = reason?.toLowerCase()?.trim() || 'general';
    if (!ANTI_CHEAT.VALID_REASONS.has(sanitizedReason)) {
      console.warn(`[AntiCheat] Blocked suspicious point award reason: "${reason}"`);
      return;
    }

    // 2. Anti-Cheat: Rapid burst / spam throttle (same reason within interval)
    const now = Date.now();
    if (sanitizedReason === lastAwardCallReason && now - lastAwardCallTime < ANTI_CHEAT.MIN_AWARD_INTERVAL_MS) {
      console.warn(`[AntiCheat] Blocked rapid burst point award (${sanitizedReason})`);
      return;
    }
    lastAwardCallTime = now;
    lastAwardCallReason = sanitizedReason;

    // 3. Reset daily counter if date changed
    const today = getLocalDateString();
    if (get().lastPointsDate !== today) {
      set({ todayPointsEarned: 0, lastPointsDate: today });
    }

    // 4. Anti-Cheat: Cap single award & daily ceiling
    const sanitizedBasePoints = Math.max(0, Math.min(ANTI_CHEAT.MAX_SINGLE_AWARD, Math.round(points)));
    if (sanitizedBasePoints <= 0) return;

    const currentToday = get().todayPointsEarned;
    if (currentToday >= ANTI_CHEAT.MAX_DAILY_POINTS) {
      console.warn(`[AntiCheat] Daily points cap (${ANTI_CHEAT.MAX_DAILY_POINTS}) reached for user.`);
      return;
    }

    const { myStreak } = get();
    const multiplier = Math.min(2.0, Math.max(1.0, getStreakMultiplier(myStreak)));
    let finalPoints = Math.round(sanitizedBasePoints * multiplier);

    // Clamp so daily total doesn't overshoot
    if (currentToday + finalPoints > ANTI_CHEAT.MAX_DAILY_POINTS) {
      finalPoints = ANTI_CHEAT.MAX_DAILY_POINTS - currentToday;
    }
    if (finalPoints <= 0) return;

    __DEV__ && console.log(`[LeagueStore] ⭐ Awarding ${finalPoints} pts (base: ${sanitizedBasePoints}, streak: ${myStreak}, multiplier: ${multiplier}x, reason: ${sanitizedReason})`);

    // Update local state immediately — UI reflects intent without waiting for network
    set(state => ({
      myPoints: state.myPoints + finalPoints,
      mySquadPoints: state.mySquadPoints + finalPoints,
      todayPointsEarned: state.todayPointsEarned + finalPoints,
    }));

    // Persist to DB in background — never blocks the caller.
    void (async () => {
      try {
        const { error: rpcErr } = await supabase.rpc('award_league_points', {
          p_user_id: userId,
          p_points: sanitizedBasePoints,
          p_reason: sanitizedReason,
        });
        if (rpcErr) {
          console.warn('[LeagueStore] award_league_points RPC error:', rpcErr.message);
        }
      } catch (err: any) {
        console.warn('[LeagueStore] awardPoints background error:', err.message);
      }

      // Tier recalculation — non-blocking
      const currentSquad = get().squad;
      if (currentSquad?.id) {
        try {
          await supabase.rpc('recalculate_league_tier', { p_squad_id: currentSquad.id });
        } catch (err) {
          console.warn('[LeagueStore] recalculate_league_tier error:', err);
        }
      }

      // Refresh leaderboard & global ranking so members and rankings are up-to-date
      await get().fetchMySquad(userId);
      await get().fetchTopSquads();
      try {
        // Lazy require to avoid circular import between leagueStore and socialStore
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { useSocialStore } = require('./socialStore');
        void useSocialStore.getState().fetchGlobalRanking(true);
      } catch {}
    })();
  },

  // ── Award points after checking if macros are within 5% margin ───────────
  checkAndAwardMacroPoints: async (userId, consumed, target) => {
    const proteinOk  = isWithinMargin(consumed.protein,  target.protein);
    const carbsOk    = isWithinMargin(consumed.carbs,    target.carbs);
    const fatOk      = isWithinMargin(consumed.fat,      target.fat);
    const caloriesOk = isWithinMargin(consumed.calories, target.calories);

    if (proteinOk && carbsOk && fatOk && caloriesOk) {
      await get().awardPoints(userId, LEAGUE_POINTS.MACRO_PERFECT, 'macro_perfect');
      get().showReward(LEAGUE_POINTS.MACRO_PERFECT);
    }
  },



  // ── Squad Realtime WebSocket Subscription ──────────────────────────────────
  subscribeToSquadRealtime: (squadId: string, userId: string) => {
    if (!squadId) return () => {};
    if (activeSquadChannel) {
      supabase.removeChannel(activeSquadChannel);
      activeSquadChannel = null;
    }

    const uniqueSuffix = Math.random().toString(36).substring(7);
    activeSquadChannel = supabase.channel(`squad_realtime_${squadId}_${uniqueSuffix}`)
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'squads', filter: `id=eq.${squadId}` },
        (payload: any) => {
          if (payload.new) {
            set(state => ({
              squad: state.squad ? { ...state.squad, ...payload.new } : null,
            }));
          }
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'squad_members', filter: `squad_id=eq.${squadId}` },
        () => {
          get().fetchMySquad(userId);
        }
      )
      .subscribe();

    return () => {
      if (activeSquadChannel) {
        supabase.removeChannel(activeSquadChannel);
        activeSquadChannel = null;
      }
    };
  },

  // ── UI Reward animation control ────────────────────────────────────────────
  showReward: (points: number) => set({ rewardVisible: true, rewardPoints: points }),
  hideReward: () => set({ rewardVisible: false, rewardPoints: 0 }),

  reset: () => set({
    squad: null, members: [], myPoints: 0, mySquadPoints: 0, myStreak: 0,
    todayPointsEarned: 0, lastPointsDate: getLocalDateString(),
    rewardVisible: false, rewardPoints: 0,
    loading: false, error: null,
  }),
    }),
    {
      name: 'ff-league-store-v2', // bumped to clear old SecureStore key
      storage: createJSONStorage(() => AsyncStorage),
      partialize: (state) => ({
        squad: state.squad,
        members: state.members,
        myPoints: state.myPoints,
        mySquadPoints: state.mySquadPoints,
        myStreak: state.myStreak,
      }),
    }
  )
);

export { getStreakMultiplier };
