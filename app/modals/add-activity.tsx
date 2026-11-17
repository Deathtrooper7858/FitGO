import React, { useState, useRef, useMemo } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, ScrollView,
  TextInput, ActivityIndicator, Alert, Animated,
  KeyboardAvoidingView, Platform
} from 'react-native';
import * as Crypto from 'expo-crypto';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import {
  useAudioRecorder, RecordingPresets,
  requestRecordingPermissionsAsync, setAudioModeAsync
} from 'expo-audio';
import { LinearGradient } from 'expo-linear-gradient';
import * as Haptics from 'expo-haptics';
import {
  X, Search, Mic, Square, Flame, Clock, Sparkles, Plus, Minus, Check, ArrowLeft, Lock, ChevronRight
} from 'lucide-react-native';
import { useTheme } from '../../hooks/useTheme';
import { useNutritionStore, useSettingsStore, useAuthStore } from '../../store';
import { useIsPro } from '../../hooks/useIsPro';

import { transcribeAudio, estimateActivityCalories } from '../../services/groq';
import { CustomAlert } from '../../components/CustomAlert';
import { getLocalDateTimeString } from '../../utils/date';

/** Preset exercise list with fixed kcal-per-30-min values and category mapping. */
const EXERCISES = [
  { id: '1',      name: 'activities.weightlifting', icon: '🏋️', kcalPer30m: 179, category: 'strength' },
  { id: '2',      name: 'activities.hiit',          icon: '❤️', kcalPer30m: 348, category: 'cardio' },
  { id: '3',      name: 'activities.dancing',       icon: '📻', kcalPer30m: 223, category: 'cardio' },
  { id: '4',      name: 'activities.yoga',          icon: '🧘', kcalPer30m: 91,  category: 'strength' },
  { id: '5',      name: 'activities.swimming',      icon: '🏊', kcalPer30m: 220, category: 'cardio' },
  { id: '6',      name: 'activities.soccer',        icon: '⚽', kcalPer30m: 256, category: 'sports' },
  { id: '7',      name: 'activities.basketball',    icon: '🏀', kcalPer30m: 238, category: 'sports' },
  { id: '8',      name: 'activities.tennis',        icon: '🎾', kcalPer30m: 267, category: 'sports' },
  { id: '9',      name: 'activities.boxing',        icon: '🥊', kcalPer30m: 201, category: 'sports' },
  { id: '10',     name: 'activities.running',       icon: '🏃', kcalPer30m: 330, category: 'cardio' },
  { id: '11',     name: 'activities.cycling',       icon: '🚴', kcalPer30m: 240, category: 'cardio' },
  { id: '12',     name: 'activities.walking',       icon: '🚶', kcalPer30m: 115, category: 'cardio' },
  { id: '13',     name: 'activities.hiking',        icon: '🥾', kcalPer30m: 210, category: 'cardio' },
  { id: '14',     name: 'activities.crossfit',      icon: '🔥', kcalPer30m: 360, category: 'strength' },
  { id: '15',     name: 'activities.calisthenics',  icon: '💪', kcalPer30m: 195, category: 'strength' },
  { id: '16',     name: 'activities.pilates',       icon: '🤸', kcalPer30m: 105, category: 'strength' },
  { id: '17',     name: 'activities.padel',         icon: '🏸', kcalPer30m: 250, category: 'sports' },
  { id: '18',     name: 'activities.volleyball',    icon: '🏐', kcalPer30m: 155, category: 'sports' },
  { id: '19',     name: 'activities.golf',          icon: '🏌️', kcalPer30m: 130, category: 'sports' },
  { id: '20',     name: 'activities.martial_arts',  icon: '🥋', kcalPer30m: 280, category: 'sports' },
  { id: '21',     name: 'activities.elliptical',    icon: '⛷️', kcalPer30m: 270, category: 'cardio' },
  { id: '22',     name: 'activities.rowing',        icon: '🚣', kcalPer30m: 260, category: 'cardio' },
  { id: '23',     name: 'activities.jump_rope',     icon: '🪢', kcalPer30m: 375, category: 'cardio' },
  { id: '24',     name: 'activities.stairs',        icon: '🪜', kcalPer30m: 220, category: 'cardio' },
  { id: '25',     name: 'activities.zumba',         icon: '💃', kcalPer30m: 250, category: 'cardio' },
  { id: '26',     name: 'activities.powerlifting',  icon: '🦍', kcalPer30m: 210, category: 'strength' },
  { id: '27',     name: 'activities.stretching',    icon: '🧘‍♂️', kcalPer30m: 75,  category: 'strength' },
  { id: '28',     name: 'activities.gymnastics',    icon: '🤸‍♀️', kcalPer30m: 160, category: 'strength' },
  { id: '29',     name: 'activities.baseball',      icon: '⚾', kcalPer30m: 150, category: 'sports' },
  { id: '30',     name: 'activities.surfing',       icon: '🏄', kcalPer30m: 150, category: 'sports' },
  { id: 'custom', name: 'activities.custom',        icon: '✨', kcalPer30m: 0,   category: 'custom' },
];

const CATEGORIES = [
  { id: 'all',      name: 'activities.all',      label: 'Todos',      icon: '⚡' },
  { id: 'cardio',   name: 'activities.cardio',   label: 'Cardio',     icon: '🏃' },
  { id: 'strength', name: 'activities.strength', label: 'Fuerza',     icon: '💪' },
  { id: 'sports',   name: 'activities.sports',   label: 'Deportes',   icon: '⚽' },
];

export default function AddActivityModal() {
  const { t }        = useTranslation();
  const colors       = useTheme();
  const { language } = useSettingsStore();
  const { id }       = useLocalSearchParams<{ id: string }>();
  const addActivityLog = useNutritionStore(s => s.addActivityLog);
  const updateActivityLog = useNutritionStore(s => s.updateActivityLog);
  const activityLogs = useNutritionStore(s => s.activityLogs);
  const selectedDate = useNutritionStore(s => s.selectedDate);
  const profile = useAuthStore(s => s.profile);
  const isProActually = useIsPro();

  // Compute user weight in kg for gold-standard MET calorie precision
  const userWeightKg = useMemo(() => {
    if (!profile?.weight) return 70;
    const w = Number(profile.weight);
    return isNaN(w) || w <= 0 ? 70 : w;
  }, [profile?.weight]);

  // If an `id` param was passed, we are editing an existing log entry
  const editingAct = id ? activityLogs.find(a => a.id === id) : null;

  const [selected, setSelected] = useState<typeof EXERCISES[0] | null>(
    editingAct
      ? (EXERCISES.find(e => t(e.name) === editingAct.name) || EXERCISES.find(e => e.id === 'custom') || null)
      : null
  );
  const [duration, setDuration] = useState(editingAct ? editingAct.duration.toString() : '30');
  const [unit, setUnit]         = useState<'minutes' | 'hours'>(
    editingAct && editingAct.duration >= 60 ? 'hours' : 'minutes'
  );
  const [customName, setCustomName]   = useState(
    editingAct && !EXERCISES.find(e => t(e.name) === editingAct.name) ? editingAct.name : ''
  );
  const [isEstimating, setIsEstimating] = useState(false);
  const [isRecording, setIsRecording]   = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [aiKcal, setAiKcal]             = useState<number | null>(
    editingAct && !EXERCISES.find(e => t(e.name) === editingAct.name) ? editingAct.calories : null
  );

  const [activeCategory, setActiveCategory] = useState<'all' | 'cardio' | 'strength' | 'sports'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [isSearchFocused, setIsSearchFocused] = useState(false);

  // Premium alert state
  const [premiumAlert, setPremiumAlert] = useState(false);
  const showPremiumAlert = () => setPremiumAlert(true);

  // Animated value for the pulsing mic ring while recording
  const pulseAnim = useRef(new Animated.Value(1)).current;

  // expo-audio recorder instance using high-quality preset
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);

  /** Returns the estimated calorie burn for the current selection/duration. */
  const calculateKcal = () => {
    if (!selected) return 0;
    if (selected.id === 'custom') return aiKcal || 0;
    let mins = parseFloat(duration) || 0;
    if (unit === 'hours') mins *= 60;
    return Math.round((selected.kcalPer30m / 30) * mins);
  };

  // ─── Pulsing animation helpers ────────────────────────────────────────────────
  const startPulse = () => {
    Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, { toValue: 1.3, duration: 800, useNativeDriver: true }),
        Animated.timing(pulseAnim, { toValue: 1,    duration: 800, useNativeDriver: true }),
      ])
    ).start();
  };
  const stopPulse = () => {
    pulseAnim.stopAnimation();
    pulseAnim.setValue(1);
  };

  // ─── Voice recording ─────────────────────────────────────────────────────────
  const startRecording = async () => {
    if (isRecording || isTranscribing) return; // guard against double-tap

    try {
      const { status } = await requestRecordingPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert(
          t('common.error'),
          t('scan.noPermission', 'Se requiere permiso de micrófono.')
        );
        return;
      }

      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await recorder.prepareToRecordAsync();
      recorder.record();

      setIsRecording(true);
      startPulse();
    } catch (err) {
      console.error('[AddActivity] Failed to start recording:', err);
      Alert.alert(t('common.error'), t('scan.audioFileError', 'Error al iniciar la grabación.'));
      setIsRecording(false);
      stopPulse();
    }
  };

  const stopRecording = async () => {
    if (!isRecording) return;

    setIsRecording(false);
    stopPulse();

    try {
      await recorder.stop();
      const uri = recorder.uri;

      if (!uri) {
        Alert.alert(t('common.error'), t('scan.noVoiceDetected', 'No se detectó voz.'));
        return;
      }

      setIsTranscribing(true);
      const text = await transcribeAudio(uri);

      if (!text?.trim()) {
        Alert.alert(t('common.error'), t('scan.noVoiceDetected', 'No se detectó voz.'));
        return;
      }

      setCustomName(text);

      const mins = unit === 'hours'
        ? (parseFloat(duration) || 0) * 60
        : (parseFloat(duration) || 0);

      const est = await estimateActivityCalories(text, mins, language, {
        weightKg: userWeightKg,
        sex: profile?.sex,
      });
      if (est > 0) {
        setAiKcal(est);
      } else {
        Alert.alert(
          t('common.error'),
          t('activities.estimateFailed', 'No pudimos calcular las calorías. Intenta ser más específico.')
        );
      }
    } catch (err) {
      console.error('[AddActivity] Recording/transcription error:', err);
      Alert.alert(t('common.error'), t('scan.audioProcessError', 'Error al procesar el audio.'));
    } finally {
      setIsTranscribing(false);
      await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: false }).catch(() => {});
    }
  };

  const toggleRecording = () => {
    if (!isProActually) {
      showPremiumAlert();
      return;
    }
    if (isRecording) {
      stopRecording();
    } else {
      startRecording();
    }
  };

  const handleEstimate = async () => {
    if (!customName || isEstimating) return;
    setIsEstimating(true);
    setAiKcal(null); // clear previous result to show fresh loading
    try {
      const mins = unit === 'hours'
        ? (parseFloat(duration) || 0) * 60
        : (parseFloat(duration) || 0);
      const est = await estimateActivityCalories(customName, mins, language, {
        weightKg: userWeightKg,
        sex: profile?.sex,
      });
      if (est > 0) {
        setAiKcal(est);
      } else {
        Alert.alert(
          t('common.error'),
          t('activities.estimateFailed', 'No pudimos calcular las calorías. Intenta ser más específico.')
        );
      }
    } catch (err: any) {
      console.error('[AddActivity] Estimate error:', err);
      const isOffline = err?.message?.includes('Sin conexión') || err?.message?.includes('Network Error');
      Alert.alert(
        t('common.error'),
        isOffline
          ? t('activities.noInternet', 'Sin conexión a internet. La estimación de IA requiere conexión.')
          : t('activities.estimateError', 'Error al conectar con la IA.')
      );
    } finally {
      setIsEstimating(false);
    }
  };

  const adjustDuration = (amount: number) => {
    let current = parseFloat(duration) || 0;
    let next = current + amount;
    if (unit === 'minutes') {
      next = Math.max(5, Math.round(next));
    } else {
      next = Math.max(0.1, +(next).toFixed(1));
    }
    setDuration(next.toString());
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  };

  const getBadgeBg = (category: string) => {
    switch (category) {
      case 'strength':
        return 'rgba(16, 185, 129, 0.15)';
      case 'cardio':
        return 'rgba(244, 63, 94, 0.15)';
      case 'sports':
        return 'rgba(6, 182, 212, 0.15)';
      default:
        return 'rgba(139, 92, 246, 0.15)';
    }
  };

  const getCategoryStyles = (category: string) => {
    switch (category) {
      case 'strength':
        return {
          bg: 'rgba(16, 185, 129, 0.15)',
          border: 'rgba(16, 185, 129, 0.3)',
          color: '#34D399',
          label: t('activities.strength', 'Fuerza'),
        };
      case 'cardio':
        return {
          bg: 'rgba(244, 63, 94, 0.15)',
          border: 'rgba(244, 63, 94, 0.3)',
          color: '#FB7185',
          label: t('activities.cardio', 'Cardio'),
        };
      case 'sports':
        return {
          bg: 'rgba(6, 182, 212, 0.15)',
          border: 'rgba(6, 182, 212, 0.3)',
          color: '#38BDF8',
          label: t('activities.sports', 'Deporte'),
        };
      default:
        return {
          bg: 'rgba(139, 92, 246, 0.15)',
          border: 'rgba(139, 92, 246, 0.3)',
          color: '#A78BFA',
          label: 'Fitness',
        };
    }
  };

  // Filter exercises by category and search query (excluding custom entry)
  const filteredExercises = useMemo(() => {
    return EXERCISES.filter(ex => {
      if (ex.id === 'custom') return false;
      const translatedName = t(ex.name).toLowerCase();
      const matchesSearch = translatedName.includes(searchQuery.toLowerCase());
      const matchesCategory = activeCategory === 'all' || ex.category === activeCategory;
      return matchesSearch && matchesCategory;
    });
  }, [searchQuery, activeCategory, t]);

  const quickMinutes = [15, 30, 45, 60, 90];
  const quickHours = [0.5, 1.0, 1.5, 2.0, 3.0];
  const quickValues = unit === 'minutes' ? quickMinutes : quickHours;

  // ─── DETAIL VIEW (After exercise selection) ──────────────────────────────────
  if (selected) {
    const badgeBg = getBadgeBg(selected.category);
    const isCustom = selected.id === 'custom';

    return (
      <View style={{ flex: 1, backgroundColor: colors.background }}>
        <LinearGradient
          colors={[colors.primary + '15', colors.background, colors.background]}
          style={StyleSheet.absoluteFill}
        />
        <SafeAreaView style={s.safe}>
        {/* Detail Header */}
        <View style={s.detailHeader}>
          <TouchableOpacity
            onPress={() => setSelected(null)}
            style={[s.backBtnCircle, { backgroundColor: colors.surface, borderColor: colors.border }]}
            activeOpacity={0.7}
          >
            <ArrowLeft size={18} color={colors.textPrimary} />
          </TouchableOpacity>
          <Text style={[s.detailHeaderTitle, { color: colors.textPrimary }]} numberOfLines={1}>
            {isCustom ? t('activities.custom', 'Actividad con IA') : t(selected.name)}
          </Text>
          <TouchableOpacity
            onPress={() => setSelected(null)}
            style={[s.closeBtnCircle, { backgroundColor: colors.surface, borderColor: colors.border }]}
            activeOpacity={0.7}
          >
            <X size={18} color={colors.textPrimary} />
          </TouchableOpacity>
        </View>

        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <ScrollView contentContainerStyle={s.detailScroll} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          {/* Main Hero Icon Card */}
          <View style={[s.detailHeroCard, { backgroundColor: colors.surface, borderColor: colors.border, overflow: 'hidden' }]}>
            <LinearGradient
              colors={[colors.primary + '15', colors.surface, colors.surface]}
              style={StyleSheet.absoluteFill}
            />
            <View style={[s.detailHeroIconBadge, { backgroundColor: badgeBg }]}>
              <Text style={{ fontSize: 36 }}>{selected.icon}</Text>
            </View>
            <Text style={[s.detailHeroName, { color: colors.textPrimary }]}>
              {isCustom ? t('activities.custom', 'Actividad Personalizada') : t(selected.name)}
            </Text>
            {editingAct && (
              <View style={[s.editBadge, { backgroundColor: colors.primary + '15' }]}>
                <Text style={[s.editBadgeText, { color: colors.primary }]}>
                  {t('common.tapToEdit', 'Editando registro')}
                </Text>
              </View>
            )}
          </View>

          {/* Duration Card */}
          <View style={[s.sectionCard, { backgroundColor: colors.surface, borderColor: colors.border, overflow: 'hidden' }]}>
            <LinearGradient
              colors={[colors.primary + '08', colors.surface, colors.surface]}
              style={StyleSheet.absoluteFill}
            />
            <View style={s.sectionHeader}>
              <Clock size={16} color={colors.primary} />
              <Text style={[s.sectionLabel, { color: colors.textSecondary }]}>
                {t('activities.duration').toUpperCase()}
              </Text>
            </View>

            {/* Stepper controls */}
            <View style={s.stepperRow}>
              <TouchableOpacity
                onPress={() => adjustDuration(unit === 'minutes' ? -5 : -0.1)}
                style={[s.stepperBtn, { backgroundColor: colors.surfaceAlt, borderColor: colors.border }]}
                activeOpacity={0.7}
              >
                <Minus size={20} color={colors.textPrimary} />
              </TouchableOpacity>

              <View style={s.durationInputWrapper}>
                <TextInput
                  style={[s.durationInputText, { color: colors.textPrimary }]}
                  value={duration}
                  onChangeText={setDuration}
                  keyboardType="numeric"
                  maxLength={5}
                />
              </View>

              <TouchableOpacity
                onPress={() => adjustDuration(unit === 'minutes' ? 5 : 0.1)}
                style={[s.stepperBtn, { backgroundColor: colors.surfaceAlt, borderColor: colors.border }]}
                activeOpacity={0.7}
              >
                <Plus size={20} color={colors.textPrimary} />
              </TouchableOpacity>
            </View>

            {/* Pill Slider Unit Switcher */}
            <View style={[s.unitPillContainer, { backgroundColor: colors.surfaceAlt }]}>
              <TouchableOpacity
                onPress={() => {
                  if (unit === 'hours') {
                    setUnit('minutes');
                    let val = parseFloat(duration) || 0;
                    setDuration(Math.round(val * 60).toString());
                    Haptics.selectionAsync();
                  }
                }}
                activeOpacity={0.9}
                style={[
                  s.unitPillTab,
                  unit === 'minutes' && [s.unitPillTabActive, { backgroundColor: colors.primary }]
                ]}
              >
                <Text style={[
                  s.unitPillText,
                  { color: unit === 'minutes' ? '#FFF' : colors.textSecondary, fontWeight: unit === 'minutes' ? '700' : '500' }
                ]}>
                  {t('activities.minutes')}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                onPress={() => {
                  if (unit === 'minutes') {
                    setUnit('hours');
                    let val = parseFloat(duration) || 0;
                    setDuration((val / 60).toFixed(1));
                    Haptics.selectionAsync();
                  }
                }}
                activeOpacity={0.9}
                style={[
                  s.unitPillTab,
                  unit === 'hours' && [s.unitPillTabActive, { backgroundColor: colors.primary }]
                ]}
              >
                <Text style={[
                  s.unitPillText,
                  { color: unit === 'hours' ? '#FFF' : colors.textSecondary, fontWeight: unit === 'hours' ? '700' : '500' }
                ]}>
                  {t('activities.hours')}
                </Text>
              </TouchableOpacity>
            </View>

            {/* Quick time selection chips */}
            <View style={s.quickChipsRow}>
              {quickValues.map((val) => {
                const isSelected = parseFloat(duration) === val;
                return (
                  <TouchableOpacity
                    key={val}
                    onPress={() => {
                      setDuration(val.toString());
                      Haptics.selectionAsync();
                    }}
                    activeOpacity={0.8}
                    style={[
                      s.quickChip,
                      { backgroundColor: colors.surfaceAlt, borderColor: colors.border },
                      isSelected && { backgroundColor: colors.primary + '20', borderColor: colors.primary }
                    ]}
                  >
                    <Text style={[
                      s.quickChipText,
                      { color: colors.textSecondary },
                      isSelected && { color: colors.primary, fontWeight: '700' }
                    ]}>
                      {val}{unit === 'minutes' ? 'm' : 'h'}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>

          {/* AI Custom Activity Card Content */}
          {isCustom && (
            <View style={[s.sectionCard, { backgroundColor: colors.surface, borderColor: colors.border, overflow: 'hidden' }]}>
              <LinearGradient
                colors={[colors.primary + '08', colors.surface, colors.surface]}
                style={StyleSheet.absoluteFill}
              />
              <View style={s.sectionHeader}>
                <Sparkles size={16} color={colors.primary} />
                <Text style={[s.sectionLabel, { color: colors.textSecondary }]}>
                  {t('activities.whatDidYouDo', 'What activity did you do?').toUpperCase()}
                </Text>
              </View>

              <Text style={[s.instructionsText, { color: colors.textMuted }]}>
                {t('activities.aiInstructions', 'Tap the microphone to dictate with your voice (e.g. "Let\'s jog 40 minutes in the park") or describe it in the text field.')}
              </Text>

              {/* Voice mic record visual feedback */}
              <View style={s.micContainer}>
                {isRecording && (
                  <View style={s.ringsOverlay}>
                    <Animated.View
                      style={[
                        s.pulseRing,
                        {
                          transform: [{ scale: pulseAnim }],
                          opacity: pulseAnim.interpolate({
                            inputRange: [1, 1.3],
                            outputRange: [0.5, 0],
                          }),
                          backgroundColor: colors.error || '#EF4444',
                        },
                      ]}
                    />
                    <Animated.View
                      style={[
                        s.pulseRing,
                        {
                          transform: [{ scale: pulseAnim.interpolate({ inputRange: [1, 1.3], outputRange: [1, 1.6] }) }],
                          opacity: pulseAnim.interpolate({
                            inputRange: [1, 1.3],
                            outputRange: [0.35, 0],
                          }),
                          backgroundColor: colors.error || '#EF4444',
                        },
                      ]}
                    />
                  </View>
                )}

                <View style={{ position: 'relative' }}>
                  <TouchableOpacity
                    onPress={toggleRecording}
                    disabled={isTranscribing}
                    activeOpacity={0.85}
                    style={[
                      s.micBtn,
                      {
                        backgroundColor: !isProActually ? 'rgba(124,92,252,0.08)' : isRecording ? colors.error : colors.primary + '15',
                        borderColor: !isProActually ? colors.primary + '30' : isRecording ? colors.error : colors.primary + '40',
                        borderWidth: isRecording ? 0 : 2,
                        opacity: !isProActually ? 0.7 : 1,
                      }
                    ]}
                  >
                    {isTranscribing ? (
                      <ActivityIndicator color={colors.primary} size="large" />
                    ) : isRecording ? (
                      <Square size={24} color="#FFF" fill="#FFF" />
                    ) : (
                      <Mic size={30} color={!isProActually ? colors.textMuted : colors.primary} />
                    )}
                  </TouchableOpacity>

                  {/* Lock badge for non-premium */}
                  {!isProActually && (
                    <TouchableOpacity
                      onPress={showPremiumAlert}
                      activeOpacity={0.9}
                      style={{
                        position: 'absolute',
                        bottom: -4,
                        right: -4,
                        width: 26,
                        height: 26,
                        borderRadius: 13,
                        backgroundColor: '#F59E0B',
                        justifyContent: 'center',
                        alignItems: 'center',
                        borderWidth: 2,
                        borderColor: colors.surface,
                        shadowColor: '#000',
                        shadowOffset: { width: 0, height: 2 },
                        shadowOpacity: 0.3,
                        shadowRadius: 4,
                        elevation: 5,
                      }}
                    >
                      <Lock size={13} color="#fff" strokeWidth={3} />
                    </TouchableOpacity>
                  )}
                </View>

                <Text style={[
                  s.statusText,
                  { color: isRecording ? colors.error : isTranscribing ? colors.primary : colors.textSecondary }
                ]}>
                  {isRecording
                    ? `🔴 ${t('scan.recording', 'Recording... tap to stop')}`
                    : isTranscribing
                    ? `⏳ ${t('scan.transcribing', 'Transcribing audio...')}`
                    : t('scan.tapToRecord', 'Tap the microphone to dictate by voice')}
                </Text>
              </View>

              {/* Text Field representation */}
              <View style={[s.inputRowCustom, { borderColor: colors.border, backgroundColor: colors.surfaceAlt }]}>
                <TextInput
                  style={[s.inputCustomField, { color: colors.textPrimary }]}
                  placeholder={t('activities.customPlaceholder', 'Ej: Boxeo intensivo, Caminata rápida...')}
                  placeholderTextColor={colors.textMuted}
                  value={customName}
                  onChangeText={setCustomName}
                  editable={!isTranscribing}
                />
              </View>

              {/* AI Calorie Estimation Button */}
              <TouchableOpacity
                onPress={handleEstimate}
                disabled={!customName.trim() || isEstimating}
                activeOpacity={0.85}
                style={s.estimateBtnWrapper}
              >
                <LinearGradient
                  colors={(!customName.trim() || isEstimating) ? ['#475569', '#334155'] : [colors.primary, colors.primary + 'CC']}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 0 }}
                  style={[s.estimateBtnGrad, { opacity: (!customName.trim() || isEstimating) ? 0.6 : 1 }]}
                >
                  {isEstimating ? (
                    <ActivityIndicator color="#FFF" />
                  ) : (
                    <>
                      <Sparkles size={16} color="#FFF" fill="rgba(255,255,255,0.2)" />
                      <Text style={s.estimateBtnText}>
                        {t('activities.estimate', 'Calcular calorías con IA')}
                      </Text>
                    </>
                  )}
                </LinearGradient>
              </TouchableOpacity>
            </View>
          )}

          {/* Calorie Output metric box */}
          <View style={[s.kcalCardWrapper]}>
            <LinearGradient
              colors={[colors.primary + '15', colors.primary + '05']}
              style={[s.kcalCard, { borderColor: colors.primary + '22' }]}
            >
              <View style={[s.kcalCardIconBadge, { backgroundColor: colors.primary + '15' }]}>
                <Flame size={24} color={colors.primary} fill={colors.primary + '33'} />
              </View>
              <View style={s.kcalCardInfo}>
                <Text style={[s.kcalCardLabel, { color: colors.textSecondary }]}>
                  {t('activities.burnedIn')} {duration} {t(`activities.${unit}`)}
                </Text>
                <Text style={[s.kcalCardValue, { color: colors.textPrimary }]}>
                  {calculateKcal()} <Text style={{ fontSize: 18, fontWeight: '700', color: colors.textMuted }}>KCAL</Text>
                </Text>
              </View>
            </LinearGradient>
          </View>

          {/* Action buttons */}
          <View style={s.actionsWrapper}>
            <TouchableOpacity
              onPress={async () => {
                const cals = calculateKcal();
                const dur  = unit === 'hours'
                  ? (parseFloat(duration) || 0) * 60
                  : (parseFloat(duration) || 0);
                try {
                  if (editingAct) {
                    await updateActivityLog(editingAct.id, { calories: cals, duration: dur });
                  } else {
                    await addActivityLog({
                      id:       Crypto.randomUUID(),
                      name:     selected.id === 'custom' ? customName : t(selected.name),
                      icon:     selected.icon,
                      calories: cals,
                      duration: dur,
                      loggedAt: getLocalDateTimeString(new Date(), selectedDate),
                    });
                  }
                } catch (err) {
                  console.error('[AddActivity] Save error:', err);
                } finally {
                  // Always navigate back — the activity is saved locally even if Supabase sync fails
                  router.back();
                }
              }}
              activeOpacity={0.85}
              style={s.saveBtnWrapper}
            >
              <LinearGradient
                colors={[colors.primary, colors.primary + 'CC']}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 0 }}
                style={s.saveBtnGrad}
              >
                <Check size={18} color="#FFF" />
                <Text style={s.saveBtnText}>
                  {editingAct ? t('common.save', 'Actualizar Registro') : t('common.save', 'Guardar Actividad')}
                </Text>
              </LinearGradient>
            </TouchableOpacity>

            <TouchableOpacity
              onPress={() => setSelected(null)}
              activeOpacity={0.7}
              style={[s.cancelBtn, { borderColor: colors.border }]}
            >
              <Text style={[s.cancelBtnText, { color: colors.textSecondary }]}>
                {t('common.cancel', 'Cancelar')}
              </Text>
            </TouchableOpacity>
          </View>
        </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
      </View>
    );
  }

  // ─── GENERAL LIST VIEW (Active activity select) ─────────────────────────────
  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <LinearGradient
        colors={[colors.primary + '15', colors.background, colors.background]}
        style={StyleSheet.absoluteFill}
      />
      <SafeAreaView style={s.safe}>
      <CustomAlert
        visible={premiumAlert}
        type="confirm"
        title={`👑 ${t('paywall.premiumFeature', 'Función Premium')}`}
        message={t('paywall.premiumRequired', 'Esta función es exclusiva para usuarios Premium. ¡Actualiza tu plan para usar el dictado por voz y la estimación con IA!')}
        confirmText={t('paywall.upgrade', 'Ver Planes')}
        cancelText={t('common.close', 'Cerrar')}
        onConfirm={() => { setPremiumAlert(false); router.push('/modals/paywall'); }}
        onCancel={() => setPremiumAlert(false)}
      />
      {/* Header */}
      <View style={s.header}>
        <View style={s.headerLeft}>
          <Text style={[s.title, { color: colors.textPrimary }]}>
            {t('activities.addActivity')}
          </Text>
          <Text style={[s.subtitle, { color: colors.textSecondary }]}>
            {t('activities.selectDescription', 'Selecciona o describe un ejercicio para registrar tu progreso')}
          </Text>
        </View>
        <TouchableOpacity
          onPress={() => router.back()}
          style={[s.closeBtnCircle, { backgroundColor: colors.surface, borderColor: colors.border }]}
          activeOpacity={0.75}
        >
          <X size={18} color={colors.textPrimary} />
        </TouchableOpacity>
      </View>

      {/* Glassmorphic Search Bar */}
      <View style={s.searchContainer}>
        <View
          style={[
            s.searchBox,
            {
              backgroundColor: colors.surface,
              borderColor: isSearchFocused ? (colors.primary || '#8B5CF6') : colors.border,
              shadowColor: isSearchFocused ? colors.primary : 'transparent',
              shadowOpacity: isSearchFocused ? 0.25 : 0,
              shadowRadius: 8,
            },
          ]}
        >
          <Search size={18} color={isSearchFocused ? (colors.primary || '#8B5CF6') : colors.textMuted} />
          <TextInput
            style={[s.searchInput, { color: colors.textPrimary }]}
            placeholder={t('activities.search', 'Buscar actividad...')}
            placeholderTextColor={colors.textMuted}
            value={searchQuery}
            onChangeText={setSearchQuery}
            onFocus={() => setIsSearchFocused(true)}
            onBlur={() => setIsSearchFocused(false)}
          />
          {searchQuery.length > 0 && (
            <TouchableOpacity
              onPress={() => {
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                setSearchQuery('');
              }}
              style={s.clearBtn}
            >
              <X size={16} color={colors.textSecondary} />
            </TouchableOpacity>
          )}
        </View>
      </View>

      {/* Horizontal Category Selector Chips */}
      <View style={s.tabsWrapper}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={s.tabsScroll}
        >
          {CATEGORIES.map(cat => {
            const isActive = activeCategory === cat.id;
            return (
              <TouchableOpacity
                key={cat.id}
                onPress={() => {
                  Haptics.selectionAsync();
                  setActiveCategory(cat.id as any);
                }}
                activeOpacity={0.8}
                style={s.tabWrapper}
              >
                {isActive ? (
                  <LinearGradient
                    colors={[colors.primary, colors.secondary || '#A855F7']}
                    start={{ x: 0, y: 0 }}
                    end={{ x: 1, y: 0 }}
                    style={s.activeTabGrad}
                  >
                    <Text style={s.activeTabEmoji}>{cat.icon}</Text>
                    <Text style={[s.tabText, { color: '#FFF', fontWeight: '800' }]}>
                      {t(cat.name, cat.label)}
                    </Text>
                  </LinearGradient>
                ) : (
                  <View style={[s.inactiveTab, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                    <Text style={s.tabEmoji}>{cat.icon}</Text>
                    <Text style={[s.tabText, { color: colors.textSecondary }]}>
                      {t(cat.name, cat.label)}
                    </Text>
                  </View>
                )}
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      </View>

      {/* Exercises Scroll area */}
      <ScrollView contentContainerStyle={s.scrollContent} showsVerticalScrollIndicator={false}>
        {/* Custom AI Card (Hero banner card at the very top of lists) */}
        {(activeCategory === 'all') && !searchQuery && (
          <TouchableOpacity
            activeOpacity={0.85}
            onPress={() => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
              setSelected(EXERCISES.find(e => e.id === 'custom') || null);
            }}
            style={s.heroCardWrapper}
          >
            <LinearGradient
              colors={[colors.primary + '30', colors.secondary ? colors.secondary + '18' : '#38BDF818', colors.surface]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={[s.heroCard, { borderColor: colors.primary + '50' }]}
            >
              <View style={s.heroContent}>
                <View style={[s.heroIconBadge, { backgroundColor: colors.primary }]}>
                  <Sparkles size={22} color="#FFF" />
                </View>
                <View style={s.heroInfo}>
                  <View style={s.heroTitleRow}>
                    <Text style={[s.heroTitle, { color: colors.textPrimary }]}>
                      {t('activities.custom', 'Actividad Personalizada')}
                    </Text>
                    <View style={[s.heroIaBadge, { backgroundColor: colors.primary + '30', borderColor: colors.primary + '70' }]}>
                      <Text style={[s.heroIaText, { color: colors.primaryLight || '#C4B5FD' }]}>✨ IA</Text>
                    </View>
                  </View>
                  <Text style={[s.heroSubtitle, { color: colors.textSecondary }]}>
                    {t('activities.customDesc', 'Describe tu ejercicio por voz o texto y calcula calorías automáticamente')}
                  </Text>
                </View>
                <ChevronRight size={18} color={colors.textMuted} />
              </View>
            </LinearGradient>
          </TouchableOpacity>
        )}

        {/* List Title and Counter */}
        {filteredExercises.length > 0 && (
          <View style={s.sectionHeaderRow}>
            <View style={s.sectionTitleRow}>
              <Flame size={14} color={colors.accent} fill={colors.accent + '33'} />
              <Text style={[s.sectionTitle, { color: colors.textSecondary }]}>
                {searchQuery ? t('activities.searchResults', 'Resultados de búsqueda') : t('activities.popular', 'Populares')}
              </Text>
            </View>
            <Text style={[s.sectionCount, { color: colors.textMuted }]}>
              {filteredExercises.length} {t('activities.activities', 'actividades')}
            </Text>
          </View>
        )}

        {/* 2-Column Responsive Grid */}
        <View style={s.grid}>
          {filteredExercises.map(ex => {
            const catStyle = getCategoryStyles(ex.category);
            return (
              <TouchableOpacity
                key={ex.id}
                activeOpacity={0.78}
                style={[
                  s.card, 
                  { 
                    backgroundColor: colors.surface, 
                    borderColor: colors.border,
                    shadowColor: colors.primary,
                    shadowOffset: { width: 0, height: 4 },
                    shadowOpacity: 0.12,
                    shadowRadius: 10,
                    elevation: 3
                  }
                ]}
                onPress={() => {
                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  setSelected(ex);
                }}
              >
                <LinearGradient
                  colors={[colors.surface, colors.primary + '08']}
                  style={[StyleSheet.absoluteFill, { borderRadius: 20 }]}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 0, y: 1 }}
                />
                <View style={s.cardTopRow}>
                  <View style={[s.cardBadge, { backgroundColor: catStyle.bg, borderColor: catStyle.border }]}>
                    <Text style={{ fontSize: 24 }}>{ex.icon}</Text>
                  </View>
                  <View style={[s.miniCatBadge, { backgroundColor: catStyle.bg }]}>
                    <Text style={[s.miniCatText, { color: catStyle.color }]}>
                      {catStyle.label}
                    </Text>
                  </View>
                </View>

                <Text style={[s.cardName, { color: colors.textPrimary }]} numberOfLines={2}>
                  {t(ex.name)}
                </Text>

                <View style={[s.cardMeta, { borderTopColor: colors.border + '60' }]}>
                  <View style={[s.metaKcalPill, { backgroundColor: colors.accent + '15' }]}>
                    <Flame size={12} color={colors.accent} fill={colors.accent} />
                    <Text style={[s.metaKcalText, { color: colors.accent }]}>
                      {ex.kcalPer30m} kcal
                    </Text>
                  </View>
                  <View style={s.metaTimePill}>
                    <Clock size={11} color={colors.textMuted} />
                    <Text style={[s.metaMinText, { color: colors.textMuted }]}>
                      30 min
                    </Text>
                  </View>
                </View>
              </TouchableOpacity>
            );
          })}
        </View>

        {/* Empty Search representation */}
        {filteredExercises.length === 0 && (
          <View style={s.emptyState}>
            <Text style={{ fontSize: 40, marginBottom: 12 }}>🔍</Text>
            <Text style={[s.emptyText, { color: colors.textSecondary }]}>
              {t('activities.noExercises', 'No encontramos actividades que coincidan.')}
            </Text>
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
    </View>
  );
}

const s = StyleSheet.create({
  safe: {
    flex: 1
  },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 12
  },
  headerLeft: {
    flex: 1,
    paddingRight: 14
  },
  title: {
    fontSize: 26,
    fontWeight: '800',
    letterSpacing: -0.5,
    marginBottom: 4
  },
  subtitle: {
    fontSize: 13,
    lineHeight: 18
  },
  closeBtnCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center'
  },
  backBtnCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center'
  },
  searchContainer: {
    paddingHorizontal: 20,
    marginBottom: 14
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 48,
    borderRadius: 24,
    borderWidth: 1.5,
    paddingHorizontal: 16,
    gap: 10
  },
  searchInput: {
    flex: 1,
    height: '100%',
    fontSize: 15,
    paddingVertical: 0,
    fontWeight: '500'
  },
  clearBtn: {
    padding: 4
  },
  tabsWrapper: {
    marginBottom: 16
  },
  tabsScroll: {
    paddingHorizontal: 20,
    gap: 8
  },
  tabWrapper: {
    borderRadius: 20,
    overflow: 'hidden'
  },
  activeTabGrad: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 20,
    gap: 6
  },
  activeTabEmoji: {
    fontSize: 15
  },
  inactiveTab: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 15,
    paddingVertical: 8,
    borderRadius: 20,
    borderWidth: 1,
    gap: 6
  },
  tabEmoji: {
    fontSize: 15
  },
  tabText: {
    fontSize: 13,
    fontWeight: '600'
  },
  scrollContent: {
    paddingHorizontal: 20,
    paddingBottom: 40
  },
  heroCardWrapper: {
    marginBottom: 18,
    borderRadius: 22,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.15,
    shadowRadius: 8,
    elevation: 4
  },
  heroCard: {
    padding: 16,
    borderRadius: 22,
    borderWidth: 1.5
  },
  heroContent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12
  },
  heroIconBadge: {
    width: 44,
    height: 44,
    borderRadius: 22,
    justifyContent: 'center',
    alignItems: 'center'
  },
  heroInfo: {
    flex: 1
  },
  heroTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 3
  },
  heroTitle: {
    fontSize: 15,
    fontWeight: '800'
  },
  heroSubtitle: {
    fontSize: 11,
    lineHeight: 15
  },
  heroIaBadge: {
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 8,
    borderWidth: 1
  },
  heroIaText: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.3
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
    paddingHorizontal: 2
  },
  sectionTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6
  },
  sectionTitle: {
    fontSize: 12,
    fontWeight: '800',
    textTransform: 'uppercase',
    letterSpacing: 0.8
  },
  sectionCount: {
    fontSize: 11,
    fontWeight: '700'
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    rowGap: 12
  },
  card: {
    width: '48%',
    borderRadius: 20,
    borderWidth: 1,
    padding: 14,
    minHeight: 146,
    overflow: 'hidden',
    justifyContent: 'space-between'
  },
  cardTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8
  },
  cardBadge: {
    width: 42,
    height: 42,
    borderRadius: 14,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center'
  },
  miniCatBadge: {
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 8
  },
  miniCatText: {
    fontSize: 10,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.3
  },
  cardName: {
    fontSize: 13,
    fontWeight: '700',
    lineHeight: 18,
    minHeight: 36,
    marginBottom: 6
  },
  cardMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 4,
    paddingTop: 6,
    borderTopWidth: 1
  },
  metaKcalPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 10
  },
  metaKcalText: {
    fontSize: 11,
    fontWeight: '700'
  },
  metaTimePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3
  },
  metaMinText: {
    fontSize: 10,
    fontWeight: '500'
  },
  emptyState: {
    alignItems: 'center',
    paddingVertical: 40
  },
  emptyText: {
    fontSize: 13,
    textAlign: 'center'
  },

  // ─── DETAIL VIEW STYLES ────────────────────────────────────────────────────
  detailHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 24,
    paddingVertical: 14
  },
  detailHeaderTitle: {
    fontSize: 17,
    fontWeight: '700',
    flex: 1,
    textAlign: 'center',
    marginHorizontal: 12
  },
  detailScroll: {
    paddingHorizontal: 24,
    paddingBottom: 40,
    gap: 20
  },
  detailHeroCard: {
    alignItems: 'center',
    padding: 24,
    borderRadius: 24,
    borderWidth: 1,
    gap: 8
  },
  detailHeroIconBadge: {
    width: 80,
    height: 80,
    borderRadius: 40,
    justifyContent: 'center',
    alignItems: 'center'
  },
  detailHeroName: {
    fontSize: 19,
    fontWeight: '800',
    textAlign: 'center'
  },
  editBadge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12
  },
  editBadgeText: {
    fontSize: 10,
    fontWeight: '600'
  },
  sectionCard: {
    padding: 20,
    borderRadius: 24,
    borderWidth: 1,
    gap: 14
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8
  },
  sectionLabel: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.8
  },
  stepperRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 16,
    marginVertical: 6
  },
  stepperBtn: {
    width: 48,
    height: 48,
    borderRadius: 24,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center'
  },
  durationInputWrapper: {
    width: 100,
    height: 50,
    justifyContent: 'center',
    alignItems: 'center'
  },
  durationInputText: {
    fontSize: 40,
    fontWeight: '900',
    textAlign: 'center',
    padding: 0,
    width: '100%'
  },
  unitPillContainer: {
    flexDirection: 'row',
    height: 38,
    borderRadius: 19,
    padding: 3,
    gap: 2
  },
  unitPillTab: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: 16
  },
  unitPillTabActive: {},
  unitPillText: {
    fontSize: 12
  },
  quickChipsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 4
  },
  quickChip: {
    flex: 1,
    height: 32,
    borderRadius: 16,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
    marginHorizontal: 2
  },
  quickChipText: {
    fontSize: 11,
    fontWeight: '600'
  },
  instructionsText: {
    fontSize: 12,
    lineHeight: 18
  },
  micContainer: {
    justifyContent: 'center',
    alignItems: 'center',
    marginVertical: 14,
    height: 130,
    position: 'relative'
  },
  ringsOverlay: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'center',
    alignItems: 'center'
  },
  pulseRing: {
    position: 'absolute',
    width: 76,
    height: 76,
    borderRadius: 38
  },
  micBtn: {
    width: 76,
    height: 76,
    borderRadius: 38,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.2,
    shadowRadius: 6,
    elevation: 4
  },
  statusText: {
    fontSize: 12,
    fontWeight: '600',
    marginTop: 12,
    textAlign: 'center'
  },
  inputRowCustom: {
    height: 48,
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 16,
    justifyContent: 'center'
  },
  inputCustomField: {
    fontSize: 14,
    width: '100%'
  },
  estimateBtnWrapper: {
    borderRadius: 24,
    overflow: 'hidden',
    marginTop: 6
  },
  estimateBtnGrad: {
    height: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8
  },
  estimateBtnText: {
    color: '#FFF',
    fontSize: 14,
    fontWeight: '700'
  },
  kcalCardWrapper: {
    borderRadius: 24,
    overflow: 'hidden'
  },
  kcalCard: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 20,
    borderRadius: 24,
    borderWidth: 1,
    gap: 14
  },
  kcalCardIconBadge: {
    width: 50,
    height: 50,
    borderRadius: 25,
    justifyContent: 'center',
    alignItems: 'center'
  },
  kcalCardInfo: {
    flex: 1
  },
  kcalCardLabel: {
    fontSize: 11,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: 2
  },
  kcalCardValue: {
    fontSize: 32,
    fontWeight: '900'
  },
  actionsWrapper: {
    gap: 12
  },
  saveBtnWrapper: {
    borderRadius: 27,
    overflow: 'hidden'
  },
  saveBtnGrad: {
    height: 54,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8
  },
  saveBtnText: {
    color: '#FFF',
    fontSize: 16,
    fontWeight: '700'
  },
  cancelBtn: {
    height: 54,
    borderRadius: 27,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center'
  },
  cancelBtnText: {
    fontSize: 15,
    fontWeight: '600'
  }
});

