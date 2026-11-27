import * as Crypto from 'expo-crypto';
import { FoodLog } from '../types';
import type { FoodItem } from '../../services/foodDatabase';
import { getLocalDateString, getLocalTimeString, getLocalDateTimeString, normalizeMealType } from '../../utils/date';
import { supabase } from '../../services/supabase';
import { useAuthStore } from '../authStore';
import { useToastStore } from '../toastStore';
import { useLeagueStore } from '../leagueStore';
import { useSyncStore } from '../syncStore';
import { useNetworkStore } from '../networkStore';
import { NotificationTriggers } from '../../utils/notificationTriggers';
import i18n from '../../i18n';
import { memoRecalculateStreak } from './utils';
import { selectDailyTotals } from './selectors';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isValidUUID = (v: string | null | undefined): boolean =>
  !!v && UUID_REGEX.test(v);

function mapSupabaseRowToFoodLog(d: any): FoodLog {
  let loggedAtStr = d.logged_at || getLocalDateString();
  if (typeof loggedAtStr === 'string' && !loggedAtStr.includes('T') && d.created_at) {
    try {
      const createdDate = new Date(d.created_at);
      if (!isNaN(createdDate.getTime())) {
        loggedAtStr = `${loggedAtStr}T${getLocalTimeString(createdDate)}`;
      }
    } catch {}
  }
  return {
    id: d.id,
    foodItem: {
      id: d.food_id ?? d.id, name: d.food_name,
      calories: d.grams > 0 ? Math.round((d.calories / d.grams) * 100) : d.calories,
      protein: d.grams > 0 ? Math.round((d.protein / d.grams) * 100) : d.protein,
      carbs: d.grams > 0 ? Math.round((d.carbs / d.grams) * 100) : d.carbs,
      fat: d.grams > 0 ? Math.round((d.fat / d.grams) * 100) : d.fat,
      // ?? 0 guards against undefined columns (new DB columns not yet populated)
      fiber: d.grams > 0 ? Math.round(((d.fiber ?? 0) / d.grams) * 100) : (d.fiber ?? 0),
      sugar: d.grams > 0 ? Math.round(((d.sugar ?? 0) / d.grams) * 100) : (d.sugar ?? 0),
      sodium: d.grams > 0 ? Math.round(((d.sodium ?? 0) / d.grams) * 100) : (d.sodium ?? 0),
      saturatedFat: d.grams > 0 ? Math.round(((d.saturated_fat ?? 0) / d.grams) * 100) : (d.saturated_fat ?? 0),
      transFat: d.grams > 0 ? Math.round(((d.trans_fat ?? 0) / d.grams) * 100) : (d.trans_fat ?? 0),
      cholesterol: d.grams > 0 ? Math.round(((d.cholesterol ?? 0) / d.grams) * 100) : (d.cholesterol ?? 0),
      iron: d.grams > 0 ? Math.round(((d.iron ?? 0) / d.grams) * 100) : (d.iron ?? 0),
      calcium: d.grams > 0 ? Math.round(((d.calcium ?? 0) / d.grams) * 100) : (d.calcium ?? 0),
      source: 'custom',
    },
    grams: d.grams, meal: normalizeMealType(d.meal), loggedAt: loggedAtStr,
    calories: d.calories, protein: d.protein, carbs: d.carbs, fat: d.fat,
    fiber: d.fiber ?? 0, sugar: d.sugar ?? 0, sodium: d.sodium ?? 0, iron: d.iron ?? 0, calcium: d.calcium ?? 0,
    saturatedFat: d.saturated_fat ?? 0, transFat: d.trans_fat ?? 0, cholesterol: d.cholesterol ?? 0,
    user_id: d.user_id, is_favorite: d.is_favorite,
  };
}

const _fetchLogsInProgress = new Set<string>();
const _fetchHistoryInProgress = new Set<string>();

// Debounce squad fetches to prevent N+1 Supabase queries when the user
// logs multiple foods in quick succession (each addLog previously triggered
// a full fetchMySquad with multiple DB round-trips).
let _squadFetchTimer: ReturnType<typeof setTimeout> | null = null;
function debouncedSquadFetch(userId: string, delayMs = 3000): void {
  if (_squadFetchTimer) clearTimeout(_squadFetchTimer);
  _squadFetchTimer = setTimeout(() => {
    _squadFetchTimer = null;
    useLeagueStore.getState().fetchMySquad(userId);
  }, delayMs);
}

export interface FoodLogSlice {
  todayLogs: FoodLog[];
  selectedDate: string;
  favoriteFoods: FoodItem[];
  addExtraSnack: () => Promise<void>;
  removeExtraSnack: () => Promise<void>;
  addLog: (log: FoodLog) => Promise<void>;
  removeLog: (id: string) => Promise<void>;
  updateLog: (id: string, updates: Partial<FoodLog>) => Promise<void>;
  setLogs: (logs: FoodLog[]) => void;
  addFavorite: (food: FoodItem) => void;
  removeFavorite: (id: string) => void;
  fetchLogs: (userId: string, date: string) => Promise<void>;
  fetchHistory: (userId: string) => Promise<void>;
  copyDayMeals: (sourceDate: string, targetDate: string) => Promise<void>;
}

export const initialFoodLogState = {
  todayLogs: [] as FoodLog[],
  selectedDate: getLocalDateString(),
  favoriteFoods: [] as FoodItem[],
};

export function createFoodLogSlice(set: any, get: any): FoodLogSlice {
  return {
    ...initialFoodLogState,

    addExtraSnack: async () => {
      const { profile, setProfile } = useAuthStore.getState();
      if (!profile) return;
      const newCount = (profile.extraSnacks || 0) + 1;
      setProfile({ ...profile, extraSnacks: newCount });
      if (profile.id) {
        try { await supabase.from('users').update({ extra_snacks: newCount }).eq('id', profile.id); }
        catch (err) { console.error('[NutritionStore] addExtraSnack sync error:', err); }
      }
    },

    removeExtraSnack: async () => {
      const { profile, setProfile } = useAuthStore.getState();
      if (!profile) return;
      const newCount = Math.max(0, (profile.extraSnacks || 0) - 1);
      setProfile({ ...profile, extraSnacks: newCount });
      if (profile.id) {
        try { await supabase.from('users').update({ extra_snacks: newCount }).eq('id', profile.id); }
        catch (err) { console.error('[NutritionStore] removeExtraSnack sync error:', err); }
      }
    },

    addLog: async (log) => {
      const rawId = isValidUUID(log.id) ? log.id : Crypto.randomUUID();
      const normalizedMeal = normalizeMealType(log.meal);

      // Guard against UTC ISO strings shifting the date across timezone boundaries
      let resolvedLoggedAt = log.loggedAt;
      if (!resolvedLoggedAt) {
        resolvedLoggedAt = getLocalDateTimeString();
      } else if (resolvedLoggedAt.endsWith('Z')) {
        const parsed = new Date(resolvedLoggedAt);
        if (!isNaN(parsed.getTime())) {
          resolvedLoggedAt = getLocalDateTimeString(parsed);
        }
      }

      const foodItem = log.foodItem || {
        id: rawId,
        name: (log as any).name || (log as any).food_name || 'Comida',
        calories: log.calories || 0,
        protein: log.protein || 0,
        carbs: log.carbs || 0,
        fat: log.fat || 0,
        source: 'custom' as const,
      };

      const safeLog: FoodLog = {
        ...log,
        id: rawId,
        meal: normalizedMeal,
        loggedAt: resolvedLoggedAt,
        foodItem,
      };

      set((s: any) => ({ todayLogs: [...s.todayLogs, safeLog] }));
      get().updateActivity(safeLog.loggedAt.split('T')[0]);

      const mealNames: Record<string, string> = { breakfast: i18n.t('tracker.breakfast','Breakfast'), lunch: i18n.t('tracker.lunch','Lunch'), dinner: i18n.t('tracker.dinner','Dinner'), snack: i18n.t('tracker.snack','Snack') };
      const mealLabel = mealNames[safeLog.meal.toLowerCase()] || i18n.t('tracker.meal','Meal');
      useToastStore.getState().addNotification({
        title: `${mealLabel} ${i18n.t('tracker.registered','Registered')}`,
        description: i18n.t('tracker.kcalAdded','{{calories}} kcal have been added to your day.').replace('{{calories}}', String(safeLog.calories)),
        icon: '🍽️', iconType: 'emoji', tier: 'success', isAchievement: false,
      });

      const { profile } = useAuthStore.getState();
      if (profile?.id) {
        const payload = {
          id: safeLog.id, user_id: profile.id, food_name: safeLog.foodItem?.name || (safeLog as any).name || 'Comida',
          calories: safeLog.calories, protein: safeLog.protein, carbs: safeLog.carbs, fat: safeLog.fat,
          sugar: safeLog.sugar || 0, fiber: safeLog.fiber || 0, sodium: safeLog.sodium || 0,
          iron: safeLog.iron || 0, calcium: safeLog.calcium || 0,
          saturated_fat: safeLog.saturatedFat || 0, trans_fat: safeLog.transFat || 0,
          grams: safeLog.grams, meal: safeLog.meal,
          logged_at: safeLog.loggedAt.split('T')[0],
        };

        try {
          const { error } = await supabase.from('food_logs').insert(payload);
          if (error) {
            if (error.code === '23505') { console.log('[NutritionStore] Duplicate log prevented (23505).'); }
            else { console.warn('[NutritionStore] addLog Supabase error:', error); throw error; }
          }

          if (profile?.targetCalories) {
            const dateStr = safeLog.loggedAt.split('T')[0];
            const logsForDay = get().todayLogs.filter((l: FoodLog) => l.loggedAt.startsWith(dateStr));
            const totalCals = logsForDay.reduce((acc: number, l: FoodLog) => acc + l.calories, 0);
            const prevCals = totalCals - safeLog.calories;
            if (totalCals >= profile.targetCalories && prevCals < profile.targetCalories) NotificationTriggers.nutrition.calorieGoalReached();
            else if (totalCals >= profile.targetCalories * 0.9 && totalCals < profile.targetCalories && prevCals < profile.targetCalories * 0.9) NotificationTriggers.nutrition.calorieWarning();
          }

          void (async () => {
            try {
              const ls = useLeagueStore.getState();
              await ls.awardPoints(profile.id, 10, 'meal_log');
              const totals = selectDailyTotals(get());
              if (profile.targetCalories && profile.macros) {
                await ls.checkAndAwardMacroPoints(profile.id,
                  { calories: totals.calories, protein: totals.protein, carbs: totals.carbs, fat: totals.fat },
                  { calories: profile.targetCalories, protein: profile.macros.protein, carbs: profile.macros.carbs, fat: profile.macros.fat }
                );
              }
              // Debounced to avoid N+1 queries when multiple foods are logged quickly
              debouncedSquadFetch(profile.id);
            } catch (e) { __DEV__ && console.warn('[NutritionStore] Gamification error:', e); }
          })();
        } catch (err: any) {
          console.warn('[NutritionStore] addLog network/sync error, queuing in SyncStore:', err);
          useSyncStore.getState().enqueueTask({
            table: 'food_logs',
            method: 'INSERT',
            payload,
          });
        }
      }
    },

    removeLog: async (id) => {
      const prevLogs = get().todayLogs;
      set((s: any) => ({ todayLogs: s.todayLogs.filter((l: FoodLog) => l.id !== id) }));
      try {
        const { error } = await supabase.from('food_logs').delete().eq('id', id);
        if (error) { console.error('[NutritionStore] removeLog Supabase error:', error); throw error; }
      } catch (err: any) {
        const isNetworkErr = !useNetworkStore.getState().isInternetReachable ||
          err?.name === 'AbortError' ||
          err?.message?.includes('Network') ||
          err?.message?.includes('fetch');

        if (isNetworkErr) {
          console.log('[NutritionStore] Network offline: queuing removeLog in SyncStore');
          useSyncStore.getState().enqueueTask({
            table: 'food_logs',
            method: 'DELETE',
            payload: {},
            matchCriteria: { id },
          });
        } else {
          // Revert optimistic delete on error
          set({ todayLogs: prevLogs });
          console.error('[NutritionStore] removeLog sync error:', err);
          throw err;
        }
      }
    },

    updateLog: async (id, updates) => {
      const prevLogs = get().todayLogs;
      set((s: any) => ({
        todayLogs: s.todayLogs.map((l: FoodLog) => (l.id === id ? { ...l, ...updates, foodItem: updates.foodItem ? { ...l.foodItem, ...updates.foodItem } : l.foodItem } : l)),
      }));
      try {
        const dbUpdates: any = {};
        if (updates.meal) dbUpdates.meal = updates.meal;
        if (updates.grams !== undefined) dbUpdates.grams = updates.grams;
        if (updates.calories !== undefined) dbUpdates.calories = updates.calories;
        if (updates.protein !== undefined) dbUpdates.protein = updates.protein;
        if (updates.carbs !== undefined) dbUpdates.carbs = updates.carbs;
        if (updates.fat !== undefined) dbUpdates.fat = updates.fat;
        if (updates.foodItem?.name) dbUpdates.food_name = updates.foodItem.name;
        if (Object.keys(dbUpdates).length > 0) {
          const { error } = await supabase.from('food_logs').update(dbUpdates).eq('id', id);
          if (error) throw error;
        }
      } catch (err: any) {
        const isNetworkErr = !useNetworkStore.getState().isInternetReachable ||
          err?.name === 'AbortError' ||
          err?.message?.includes('Network') ||
          err?.message?.includes('fetch');

        if (isNetworkErr) {
          console.log('[NutritionStore] Network offline: queuing updateLog in SyncStore');
          const dbUpdates: any = {};
          if (updates.meal) dbUpdates.meal = updates.meal;
          if (updates.grams !== undefined) dbUpdates.grams = updates.grams;
          if (updates.calories !== undefined) dbUpdates.calories = updates.calories;
          if (updates.protein !== undefined) dbUpdates.protein = updates.protein;
          if (updates.carbs !== undefined) dbUpdates.carbs = updates.carbs;
          if (updates.fat !== undefined) dbUpdates.fat = updates.fat;
          if (updates.foodItem?.name) dbUpdates.food_name = updates.foodItem.name;

          useSyncStore.getState().enqueueTask({
            table: 'food_logs',
            method: 'UPDATE',
            payload: dbUpdates,
            matchCriteria: { id },
          });
        } else {
          // Revert optimistic update
          set({ todayLogs: prevLogs });
          console.error('[NutritionStore] updateLog sync error:', err);
          throw err;
        }
      }
    },

    setLogs: (logs) => set({ todayLogs: logs }),

    addFavorite: (food) => set((s: any) => ({
      favoriteFoods: s.favoriteFoods.find((f: FoodItem) => f.id === food.id) ? s.favoriteFoods : [...s.favoriteFoods, food],
    })),

    removeFavorite: (id) => set((s: any) => ({
      favoriteFoods: s.favoriteFoods.filter((f: FoodItem) => f.id !== id),
    })),

    fetchLogs: async (userId, date) => {
      const lockKey = `${userId}:${date}`;
      if (_fetchLogsInProgress.has(lockKey)) return;
      _fetchLogsInProgress.add(lockKey);

      try {
        const [foodResult, metricsResult, actResult] = await Promise.all([
          supabase.from('food_logs').select('*').eq('user_id', userId).eq('logged_at', date),
          supabase.from('daily_metrics').select('*').eq('user_id', userId).eq('date', date).maybeSingle(),
          supabase.from('activity_logs').select('*').eq('user_id', userId).eq('logged_at', date),
        ]);

        const { data, error } = foodResult;
        if (error) throw error;
        const metricsData = metricsResult.data;
        const actData = actResult.data;
        let hasActivityThisDay = false;

        if (metricsData) {
          if ((metricsData.water_ml ?? 0) > 0 || (metricsData.steps ?? 0) > 0 || (metricsData.sleep_hours ?? 0) > 0) hasActivityThisDay = true;
          set((s: any) => {
            const newWater = { ...s.dailyWater }; const newSteps = { ...s.dailySteps }; const newSleep = { ...s.dailySleep };
            const newNeat = { ...s.dailyNeat }; const newEx = { ...s.dailyExercise };
            if (metricsData.water_ml !== null) newWater[date] = metricsData.water_ml;
            if (metricsData.steps !== null) newSteps[date] = metricsData.steps;
            if (metricsData.sleep_hours !== null) newSleep[date] = Number(metricsData.sleep_hours);
            if (metricsData.neat_level) newNeat[date] = metricsData.neat_level;
            if (metricsData.exercise_level) newEx[date] = metricsData.exercise_level;
            return { dailyWater: newWater, dailySteps: newSteps, dailySleep: newSleep, dailyNeat: newNeat, dailyExercise: newEx };
          });
        }

        if (actData && actData.length > 0) {
          hasActivityThisDay = true;
          const formattedActs = actData.map((a: any) => ({ id: a.id, name: a.name, icon: a.icon, calories: a.calories, duration: a.duration, loggedAt: a.logged_at }));
          set((s: any) => {
            const otherActs = s.activityLogs.filter((act: any) => !act.loggedAt.startsWith(date));
            const mergedActs = new Map();
            s.activityLogs.filter((act: any) => act.loggedAt.startsWith(date)).forEach((a: any) => mergedActs.set(a.id, a));
            formattedActs.forEach((a: any) => mergedActs.set(a.id, a));
            return { activityLogs: [...otherActs, ...Array.from(mergedActs.values())] };
          });
        }

        if (data && data.length > 0) {
          hasActivityThisDay = true;
          const formattedLogs = data.map(mapSupabaseRowToFoodLog);
          set((s: any) => {
            const otherLogs = s.todayLogs.filter((log: FoodLog) => !log.loggedAt.startsWith(date));
            const mergedMap = new Map();
            s.todayLogs.filter((log: FoodLog) => log.loggedAt.startsWith(date)).forEach((l: FoodLog) => mergedMap.set(l.id, l));
            formattedLogs.forEach((l: any) => mergedMap.set(l.id, l));
            return { todayLogs: [...otherLogs, ...Array.from(mergedMap.values())] };
          });
        } else if (data && data.length === 0) {
          set((s: any) => {
            const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
            const otherLogs = s.todayLogs.filter((log: FoodLog) => !log.loggedAt.startsWith(date));
            const pendingLocal = s.todayLogs.filter((log: FoodLog) => log.loggedAt.startsWith(date) && UUID_RE.test(log.id));
            return { todayLogs: [...otherLogs, ...pendingLocal] };
          });
        }

        if (hasActivityThisDay) {
          const currentActiveDays = get().activeDays;
          if (!currentActiveDays[date]) {
            const rawDays = { ...currentActiveDays, [date]: true };
            const cutoff = new Date(); cutoff.setDate(cutoff.getDate() - 90);
            const cutoffStr = getLocalDateString(cutoff);
            const newActiveDays = Object.fromEntries(Object.entries(rawDays).filter(([d]) => d >= cutoffStr)) as Record<string, boolean>;
            set({ activeDays: newActiveDays, plannedDays: Object.keys(newActiveDays).length, streakDays: memoRecalculateStreak(newActiveDays) });
          }
        }

        const { activeDays } = get();
        const streak = memoRecalculateStreak(activeDays);
        if (get().streakDays !== streak) {
          set({ streakDays: streak });
          const { profile } = useAuthStore.getState();
          if (profile?.id) {
            void supabase.from('users').update({ current_streak: streak }).eq('id', profile.id);
            useLeagueStore.setState({ myStreak: streak });
          }
        }
      } catch (err: any) {
        if (err?.name === 'AbortError' || err?.message?.includes('AbortError')) return;
        console.error('[NutritionStore] fetchLogs error:', err); throw err;
      } finally { _fetchLogsInProgress.delete(lockKey); }
    },

    fetchHistory: async (userId) => {
      if (_fetchHistoryInProgress.has(userId)) return;
      _fetchHistoryInProgress.add(userId);
      try {
        const thirtyDaysAgo = new Date(); thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
        const startDate = getLocalDateString(thirtyDaysAgo);
        
        const [foodRes, actRes, metricsRes] = await Promise.all([
          supabase.from('food_logs').select('*').eq('user_id', userId).gte('logged_at', startDate),
          supabase.from('activity_logs').select('*').eq('user_id', userId).gte('logged_at', startDate),
          supabase.from('daily_metrics').select('date, steps, water_ml').eq('user_id', userId).gte('date', startDate)
        ]);
        
        if (foodRes.error) throw foodRes.error;
        if (actRes.error) throw actRes.error;

        const data = foodRes.data || [];
        const actData = actRes.data || [];
        const metricsData = metricsRes.data || [];

        if (data || actData || metricsData) {
          const formattedLogs = data.map(mapSupabaseRowToFoodLog);
          set((s: any) => {
            const remoteMap = new Map(formattedLogs.map((l: any) => [l.id, l]));
            const merged = new Map(s.todayLogs.map((l: FoodLog) => [l.id, l]));
            remoteMap.forEach((v, k) => merged.set(k, v));
            return { todayLogs: Array.from(merged.values()) };
          });
          const historyActiveDays: Record<string, boolean> = {};
          data.forEach((log: any) => {
            const d = log.logged_at ? getLocalDateString(new Date(log.logged_at)) : null;
            if (d) historyActiveDays[d] = true;
          });
          actData.forEach((log: any) => {
            const d = log.logged_at ? getLocalDateString(new Date(log.logged_at)) : null;
            if (d) historyActiveDays[d] = true;
          });
          metricsData.forEach((m: any) => {
            if (m.date && ((m.steps || 0) > 0 || (m.water_ml || 0) > 0)) {
              historyActiveDays[m.date] = true;
            }
          });
          let computedStreak = 0;
          set((s: any) => {
            const mergedDays = { ...s.activeDays, ...historyActiveDays };
            computedStreak = memoRecalculateStreak(mergedDays);
            return { activeDays: mergedDays, plannedDays: Object.keys(mergedDays).length, streakDays: computedStreak };
          });
          useLeagueStore.setState({ myStreak: computedStreak });
          void supabase.from('users').update({ current_streak: computedStreak }).eq('id', userId);
        }
      } catch (err) { console.error('[NutritionStore] fetchHistory error:', err); }
      finally { _fetchHistoryInProgress.delete(userId); }
    },

    copyDayMeals: async (sourceDate: string, targetDate: string) => {
      const { todayLogs } = get();
      const user = useAuthStore.getState().profile;
      const sourceLogs = todayLogs.filter((l: FoodLog) => l.loggedAt && l.loggedAt.startsWith(sourceDate));
      if (sourceLogs.length === 0) return;

      const newLogs: FoodLog[] = sourceLogs.map((l: FoodLog) => {
        const timePart = l.loggedAt.includes('T') ? l.loggedAt.split('T')[1] : '12:00:00.000Z';
        const newId = Crypto.randomUUID();
        return {
          ...l,
          id: newId,
          loggedAt: `${targetDate}T${timePart}`,
        };
      });

      set((s: any) => ({
        todayLogs: [...s.todayLogs, ...newLogs],
      }));

      if (user?.id) {
        try {
          const rows = newLogs.map((l: FoodLog) => ({
            id: l.id,
            user_id: user.id,
            food_name: l.foodItem?.name || 'Comida',
            grams: l.grams,
            meal: l.meal,
            calories: l.calories,
            protein: l.protein,
            carbs: l.carbs,
            fat: l.fat,
            fiber: l.fiber ?? 0,
            sugar: l.sugar ?? 0,
            sodium: l.sodium ?? 0,
            saturated_fat: l.saturatedFat ?? 0,
            trans_fat: l.transFat ?? 0,
            iron: l.iron ?? 0,
            calcium: l.calcium ?? 0,
            logged_at: l.loggedAt.split('T')[0],
          }));
          await supabase.from('food_logs').insert(rows);
        } catch (err) {
          console.error('[NutritionStore] copyDayMeals supabase error:', err);
        }
      }
    },
  };
}
