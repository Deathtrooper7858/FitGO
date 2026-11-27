import {
  estimateCaloriesFromSteps,
  calculateDynamicWaterRecommendation,
  ANTI_CHEAT_LIMITS,
} from '../../services/healthSync';

jest.mock('expo-sensors', () => ({
  Pedometer: {
    isAvailableAsync: jest.fn(async () => true),
    getPermissionsAsync: jest.fn(async () => ({ granted: true })),
    requestPermissionsAsync: jest.fn(async () => ({ granted: true })),
    getStepCountAsync: jest.fn(async () => ({ steps: 4200 })),
    watchStepCount: jest.fn(() => ({ remove: jest.fn() })),
  },
}));

jest.mock('../../services/supabase', () => ({
  supabase: {
    from: jest.fn(() => ({
      upsert: jest.fn(async () => ({ error: null })),
    })),
  },
}));

describe('healthSync utilities', () => {
  it('estimates calories from steps accurately with and without weight', () => {
    expect(estimateCaloriesFromSteps(0)).toBe(0);
    expect(estimateCaloriesFromSteps(-100)).toBe(0);
    expect(estimateCaloriesFromSteps(1000)).toBe(45);
    expect(estimateCaloriesFromSteps(10000, 80)).toBe(Math.round(10000 * 0.00057 * 80));
  });

  it('calculates dynamic water recommendations based on steps and activity', () => {
    expect(calculateDynamicWaterRecommendation(2500, 0, 1000)).toEqual({
      baseMl: 2500,
      extraMl: 0,
      totalMl: 2500,
    });
    expect(calculateDynamicWaterRecommendation(2500, 0, 6500)).toEqual({
      baseMl: 2500,
      extraMl: 300,
      totalMl: 2800,
    });
    expect(calculateDynamicWaterRecommendation(2500, 500, 12000)).toEqual({
      baseMl: 2500,
      extraMl: 600,
      totalMl: 3100,
    });
  });

  it('enforces sane anti-cheat bounds', () => {
    expect(ANTI_CHEAT_LIMITS.MAX_DAILY_STEPS).toBe(65000);
    expect(ANTI_CHEAT_LIMITS.MAX_DAILY_ACTIVE_CALORIES).toBe(4000);
  });
});
