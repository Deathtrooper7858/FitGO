import { Platform } from 'react-native';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import { Reminder } from '../store/types';
import i18n from '../i18n';
import { EXPO_PUSH_URL } from '../constants/urls';
import { supabase } from './supabase';

// We use lazy loading for expo-notifications to avoid the "remote notifications removed" error
// that crashes Expo Go on Android even when only using local notifications.
let NotificationsModule: any = null;
let notificationHandlerSet = false;

// ── Canal definitions ─────────────────────────────────────────────────────────
// Each category gets its own Android channel with distinct importance/color/vibration
export const CHANNELS = {
  messages: {
    id: 'messages',
    get name() { return '💬 ' + i18n.t('notifications.channels.messages'); },
    get description() { return i18n.t('notifications.channels.messagesDesc'); },
    importance: 5, // IMPORTANCE_HIGH
    lightColor: '#7C5CFC',
    vibrationPattern: [0, 100, 50, 100],
  },
  social: {
    id: 'social',
    get name() { return '👥 ' + i18n.t('notifications.channels.social'); },
    get description() { return i18n.t('notifications.channels.socialDesc'); },
    importance: 4, // IMPORTANCE_DEFAULT
    lightColor: '#4FC3F7',
    vibrationPattern: [0, 200, 100, 200],
  },
  nutrition: {
    id: 'nutrition',
    get name() { return '🥗 ' + i18n.t('notifications.channels.nutrition'); },
    get description() { return i18n.t('notifications.channels.nutritionDesc'); },
    importance: 4, // IMPORTANCE_DEFAULT ensures audible sound & vibration
    lightColor: '#81C784',
    vibrationPattern: [0, 250, 150, 250],
  },
  fitness: {
    id: 'fitness',
    get name() { return '🏋️ ' + i18n.t('notifications.channels.fitness'); },
    get description() { return i18n.t('notifications.channels.fitnessDesc'); },
    importance: 4,
    lightColor: '#FFB74D',
    vibrationPattern: [0, 200, 100, 200],
  },
  achievements: {
    id: 'achievements',
    get name() { return '🏆 ' + i18n.t('notifications.channels.achievements'); },
    get description() { return i18n.t('notifications.channels.achievementsDesc'); },
    importance: 5,
    lightColor: '#FFD700',
    vibrationPattern: [0, 100, 80, 100, 80, 300],
  },
  reminders: {
    id: 'reminders',
    get name() { return '⏰ ' + i18n.t('notifications.channels.reminders'); },
    get description() { return i18n.t('notifications.channels.remindersDesc'); },
    importance: 4, // IMPORTANCE_DEFAULT ensures audible ring & vibration
    lightColor: '#CE93D8',
    vibrationPattern: [0, 250, 200, 250],
  },
  default: {
    id: 'default',
    name: 'FitGO',
    get description() { return i18n.t('notifications.channels.defaultDesc'); },
    importance: 4,
    lightColor: '#7C5CFC',
    vibrationPattern: [0, 250, 250, 250],
  },
} as const;

export type ChannelKey = keyof typeof CHANNELS;

function getNotifications() {
  if (NotificationsModule === null) {
    try {
      // Use require for lazy loading
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const notif = require('expo-notifications');
      
      // In some environments, it might be nested under .default
      NotificationsModule = notif.default || notif;

      if (NotificationsModule && !notificationHandlerSet && typeof NotificationsModule.setNotificationHandler === 'function') {
        NotificationsModule.setNotificationHandler({
          handleNotification: async () => ({
            shouldPlaySound: true,
            shouldSetBadge: false,
            shouldShowBanner: true,
            shouldShowList: true,
          }),
        });
        notificationHandlerSet = true;
      }
    } catch (e) {
      console.warn('[Notifications] Failed to load expo-notifications:', e);
      // Fallback to a mock to prevent crashes
      NotificationsModule = {
        _isMock: true,
        requestPermissionsAsync: async () => ({ status: 'denied' }),
        getPermissionsAsync: async () => ({ status: 'denied' }),
        setNotificationChannelAsync: async () => {},
        scheduleNotificationAsync: async () => 'mock-id',
        cancelScheduledNotificationAsync: async () => {},
        cancelAllScheduledNotificationsAsync: async () => {},
        getExpoPushTokenAsync: async () => ({ data: 'mock-token' }),
        AndroidImportance: { MAX: 5, HIGH: 4, DEFAULT: 3, LOW: 2, MIN: 1 }
      };
    }
  }
  return NotificationsModule;
}

// ── Setup all channels at once ────────────────────────────────────────────────
async function ensureChannels(notif: any) {
  if (Platform.OS !== 'android') return;
  for (const channel of Object.values(CHANNELS)) {
    try {
      await notif.setNotificationChannelAsync(channel.id, {
        name: channel.name,
        description: channel.description,
        importance: channel.importance,
        sound: 'default',
        vibrationPattern: channel.vibrationPattern,
        lightColor: channel.lightColor || '#7C5CFC',
        enableVibrate: true,
        enableLights: true,
        showBadge: true,
        lockscreenVisibility: notif.AndroidNotificationVisibility?.PUBLIC ?? 1,
      });
    } catch {
      // Non-fatal
    }
  }
}

export async function requestNotificationPermissions() {
  const notif = getNotifications();
  if (notif._isMock) return null;

  try {
    if (Platform.OS === 'android') {
      await ensureChannels(notif);
    }

    const { status: existingStatus } = await notif.getPermissionsAsync();
    let finalStatus = existingStatus;
    if (existingStatus !== 'granted') {
      const { status } = await notif.requestPermissionsAsync();
      finalStatus = status;
    }
    
    return finalStatus === 'granted';
  } catch (e) {
    console.error('[Notifications] Permission error:', e);
    return null;
  }
}

export async function checkNotificationPermissions(): Promise<boolean> {
  const notif = getNotifications();
  if (notif._isMock) return false;
  try {
    const { status } = await notif.getPermissionsAsync();
    return status === 'granted';
  } catch {
    return false;
  }
}

export function getReminderChannelId(type?: string): string {
  switch (type) {
    case 'meal':
    case 'water':
      return CHANNELS.nutrition.id;
    case 'workout':
      return CHANNELS.fitness.id;
    case 'social':
      return CHANNELS.social.id;
    default:
      return CHANNELS.reminders.id;
  }
}

export async function scheduleReminder(reminder: Reminder): Promise<string | undefined> {
  if (!reminder.enabled) return undefined;
  const notif = getNotifications();
  if (notif._isMock) return undefined;

  try {
    const [hour, minute] = reminder.time.split(':').map(Number);
    const channelId = getReminderChannelId(reminder.type);

    // If no specific days or all 7 days are selected, trigger daily.
    if (!reminder.days || reminder.days.length === 0 || reminder.days.length === 7) {
      const trigger: any = {
        type: notif.SchedulableTriggerInputTypes?.DAILY ?? 'daily',
        hour,
        minute,
      };
      if (Platform.OS === 'android') trigger.channelId = channelId;

      const id = await notif.scheduleNotificationAsync({
        content: {
          title: reminder.title,
          body: reminder.body,
          sound: 'default',
          vibrate: CHANNELS[channelId as ChannelKey]?.vibrationPattern || [0, 250, 250, 250],
          ...(Platform.OS === 'android' ? { channelId, color: '#7C5CFC' } : {}),
          data: { type: reminder.type, reminderId: reminder.id },
        },
        trigger,
      });
      return id;
    }

    // Otherwise, schedule weekly triggers for each specific day
    const ids: string[] = [];
    for (const day of reminder.days) {
      // 0 (Sunday) -> 1, 6 (Saturday) -> 7 for expo-notifications
      const expoWeekday = day + 1;
      const trigger: any = {
        type: notif.SchedulableTriggerInputTypes?.WEEKLY ?? 'weekly',
        weekday: expoWeekday,
        hour,
        minute,
      };
      if (Platform.OS === 'android') trigger.channelId = channelId;

      const id = await notif.scheduleNotificationAsync({
        content: {
          title: reminder.title,
          body: reminder.body,
          sound: 'default',
          vibrate: CHANNELS[channelId as ChannelKey]?.vibrationPattern || [0, 250, 250, 250],
          ...(Platform.OS === 'android' ? { channelId, color: '#7C5CFC' } : {}),
          data: { type: reminder.type, reminderId: reminder.id },
        },
        trigger,
      });
      if (id) {
        ids.push(id);
      }
    }
    return ids.length > 0 ? ids.join(',') : undefined;
  } catch (e) {
    console.error('[Notifications] Schedule error:', e);
    return undefined;
  }
}

export async function cancelReminder(notificationId?: string | null) {
  if (notificationId) {
    const notif = getNotifications();
    if (notif._isMock) return;
    try {
      const ids = notificationId.split(',');
      for (const id of ids) {
        const trimmed = id.trim();
        if (trimmed) {
          await notif.cancelScheduledNotificationAsync(trimmed);
        }
      }
    } catch (e) {
      console.error('[Notifications] Cancel error:', e);
    }
  }
}

export async function cancelAllReminders() {
  const notif = getNotifications();
  if (notif._isMock) return;
  try {
    await notif.cancelAllScheduledNotificationsAsync();
  } catch (e) {
    console.error('[Notifications] Cancel all error:', e);
  }
}

export async function testReminderNotification(reminder: Reminder) {
  const notif = getNotifications();
  if (notif._isMock) {
    console.warn('[Notifications] Testing not available in mock mode');
    return;
  }

  try {
    if (Platform.OS === 'android') {
      await ensureChannels(notif);
    }
    const channelId = getReminderChannelId(reminder.type);
    let targetRoute = '/(tabs)/tracker';
    if (reminder.type === 'workout') targetRoute = '/(tabs)/planner';
    else if (reminder.type === 'social') targetRoute = '/(tabs)/social';

    await notif.scheduleNotificationAsync({
      content: {
        title: `🔔 ${reminder.title}`,
        subtitle: 'FitGO Recordatorio',
        body: reminder.body,
        sound: true,
        channelId,
        color: '#7C5CFC',
        data: { route: targetRoute, reminderId: reminder.id, type: reminder.type },
      },
      trigger: null,
    });
  } catch (e) {
    console.error('[Notifications] Test reminder notification error:', e);
  }
}

export async function sendTestNotification() {
  const notif = getNotifications();
  if (notif._isMock) {
    console.warn('[Notifications] Testing not available in this environment');
    return;
  }
  
  try {
    if (Platform.OS === 'android') {
      await ensureChannels(notif);
    }
    await notif.scheduleNotificationAsync({
      content: {
        title: 'FitGO ✨',
        subtitle: 'Notificaciones Activas',
        body: '¡El sistema de notificaciones está funcionando perfectamente con tu logo corporativo!',
        sound: true,
        channelId: CHANNELS.default.id,
        color: '#7C5CFC',
        data: { route: '/(tabs)/tracker', type: 'system_test' },
      },
      trigger: null,
    });
  } catch (e) {
    console.error('[Notifications] Test notification error:', e);
  }
}


/**
 * Initializes smart retention and engagement notifications.
 * Sets up morning motivation, hydration, evening log review, and weekly weigh-in.
 * Safe to call repeatedly; uses unique identifiers to avoid duplicate triggers.
 */
export async function initRetentionAndEngagementNotifications(): Promise<void> {
  const notif = getNotifications();
  if (notif._isMock) return;

  try {
    const hasPerm = await checkNotificationPermissions();
    if (!hasPerm) return;

    if (Platform.OS === 'android') {
      await ensureChannels(notif);
    }

    // 1. Morning Motivation (08:00 Daily)
    await notif.scheduleNotificationAsync({
      identifier: 'retention_morning_motivation',
      content: {
        title: '☀️ ' + i18n.t('notifTriggers.aiMorningTitle', { defaultValue: '¡Buenos días campeón!' }),
        body: i18n.t('notifTriggers.aiMorningBody', { defaultValue: 'Tu constancia de hoy construye tus metas. ¡Vamos por ello!' }),
        sound: true,
        channelId: CHANNELS.fitness.id,
        color: CHANNELS.fitness.lightColor,
      },
      trigger: {
        type: 'daily',
        hour: 8,
        minute: 0,
        channelId: CHANNELS.fitness.id,
      },
    });

    // 2. Afternoon Hydration & Posture (14:30 Daily)
    await notif.scheduleNotificationAsync({
      identifier: 'retention_afternoon_hydration',
      content: {
        title: '💧 ' + i18n.t('notifTriggers.hydrationPMTTitle', { defaultValue: 'Hora de hidratarte' }),
        body: i18n.t('notifTriggers.hydrationPMTBody', { defaultValue: 'Bebe un vaso de agua y mantén tu energía al máximo.' }),
        sound: true,
        channelId: CHANNELS.nutrition.id,
        color: CHANNELS.nutrition.lightColor,
      },
      trigger: {
        type: 'daily',
        hour: 14,
        minute: 30,
        channelId: CHANNELS.nutrition.id,
      },
    });

    // 3. Evening Habits & Meal Review (20:30 Daily)
    await notif.scheduleNotificationAsync({
      identifier: 'retention_evening_review',
      content: {
        title: '🥗 ' + i18n.t('notifTriggers.aiNightlyTitle', { defaultValue: 'Revisión nocturna' }),
        body: i18n.t('notifTriggers.aiNightlyBody', { defaultValue: 'Cierra tu día registrando tus comidas y hábitos en FitGO.' }),
        sound: true,
        channelId: CHANNELS.nutrition.id,
        color: CHANNELS.nutrition.lightColor,
      },
      trigger: {
        type: 'daily',
        hour: 20,
        minute: 30,
        channelId: CHANNELS.nutrition.id,
      },
    });

    // 4. Weekly Progress & Weigh-In (Sundays at 09:00)
    await notif.scheduleNotificationAsync({
      identifier: 'retention_sunday_weighin',
      content: {
        title: '⚖️ ' + i18n.t('notifTriggers.weighInTitle', { defaultValue: 'Registro semanal de peso' }),
        body: i18n.t('notifTriggers.weighInBody', { defaultValue: 'Es domingo: tómate 1 minuto para registrar tu peso y ver tu evolución.' }),
        sound: true,
        channelId: CHANNELS.reminders.id,
        color: CHANNELS.reminders.lightColor,
      },
      trigger: {
        type: 'weekly',
        weekday: 1, // Sunday
        hour: 9,
        minute: 0,
        channelId: CHANNELS.reminders.id,
      },
    });
  } catch (err) {
    console.warn('[Notifications] initRetentionAndEngagementNotifications warning:', err);
  }
}

export async function triggerInstantNotification(
  title: string,
  body: string,
  data?: any,
  channelKey: ChannelKey = 'default'
) {
  const notif = getNotifications();
  if (notif._isMock) return;
  const channel = CHANNELS[channelKey] || CHANNELS.default;
  try {
    if (Platform.OS === 'android') {
      await ensureChannels(notif);
    }
    await notif.scheduleNotificationAsync({
      content: {
        title,
        subtitle: 'FitGO',
        body,
        sound: true,
        channelId: channel.id,
        color: channel.lightColor || '#7C5CFC',
        data,
      },
      trigger: null,
    });
  } catch (e) {
    console.error('[Notifications] Instant notification error:', e);
  }
}

export async function syncPushTokenToSupabase(token: string) {
  try {
    const { data: { session } } = await supabase.auth.getSession();
    if (session?.user?.id) {
      await supabase
        .from('users')
        .update({ expo_push_token: token })
        .eq('id', session.user.id);
      console.log('[Notifications] expo_push_token synced to Supabase for user:', session.user.id);
    }
  } catch (err) {
    console.warn('[Notifications] Error syncing push token to Supabase:', err);
  }
}

export async function registerForPushNotificationsAsync(): Promise<string | undefined> {
  const notif = getNotifications();
  if (notif._isMock) return undefined;

  let token;

  if (Platform.OS === 'android') {
    await ensureChannels(notif);
  }

  if (Device.isDevice) {
    const { status: existingStatus } = await notif.getPermissionsAsync();
    let finalStatus = existingStatus;
    if (existingStatus !== 'granted') {
      const { status } = await notif.requestPermissionsAsync();
      finalStatus = status;
    }
    if (finalStatus !== 'granted') {
      console.warn('Failed to get push token for push notification!');
      return undefined;
    }
    try {
      const projectId =
        Constants?.expoConfig?.extra?.eas?.projectId ?? Constants?.easConfig?.projectId;
      if (!projectId) {
        console.warn('[Notifications] Project ID not found for push notifications');
      }
      token = (await notif.getExpoPushTokenAsync({
        projectId,
      })).data;
      if (token) {
        await syncPushTokenToSupabase(token);
      }
    } catch (e: any) {
      // Firebase / FCM not configured in development builds — non-fatal
      const msg = e?.message || String(e);
      if (msg.includes('FirebaseApp') || msg.includes('Firebase')) {
        console.warn('[Notifications] Firebase not configured in this build — push tokens unavailable. This is expected in dev builds without google-services.json.');
      } else {
        console.warn('[Notifications] Error fetching push token:', msg);
      }
      // Return undefined gracefully — app continues to work without push tokens
    }
  } else {
    console.warn('[Notifications] Must use physical device for Push Notifications');
  }

  return token;
}

export function setupNotificationListeners(onNavigate: (route: string) => void): () => void {
  const notif = getNotifications();
  if (notif._isMock || typeof notif.addNotificationResponseReceivedListener !== 'function') {
    return () => {};
  }

  try {
    const responseSub = notif.addNotificationResponseReceivedListener((response: any) => {
      const data = response?.notification?.request?.content?.data;
      if (data?.route) {
        onNavigate(data.route);
      } else if (data?.type === 'meal' || data?.type === 'water') {
        onNavigate('/(tabs)/tracker');
      } else if (data?.type === 'workout') {
        onNavigate('/(tabs)/planner');
      } else if (data?.type === 'social') {
        onNavigate('/(tabs)/social');
      } else if (data?.type === 'coach') {
        onNavigate('/(tabs)/coach');
      }
    });

    return () => {
      try {
        responseSub?.remove?.();
      } catch {}
    };
  } catch (e) {
    console.warn('[Notifications] setupNotificationListeners error:', e);
    return () => {};
  }
}

export async function sendRemotePushNotification(expoPushToken: string, title: string, body: string, data: any = {}) {
  const message = {
    to: expoPushToken,
    sound: 'default',
    title,
    body,
    data,
    channelId: CHANNELS.social.id,
    color: CHANNELS.social.lightColor,
  };

  try {
    await fetch(EXPO_PUSH_URL, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Accept-encoding': 'gzip, deflate',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(message),
    });
  } catch (e) {
    console.error('Error sending remote push notification:', e);
  }
}
