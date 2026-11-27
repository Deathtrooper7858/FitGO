import { recalculateStreak, memoRecalculateStreak } from '../../store/nutrition/utils';
import { getLocalDateString } from '../../utils/date';

describe('Streak calculation', () => {
  const daysAgo = (n: number) => {
    const d = new Date();
    d.setDate(d.getDate() - n);
    return getLocalDateString(d);
  };

  it('returns 0 when there are no active days', () => {
    expect(recalculateStreak({})).toBe(0);
  });

  it('counts consecutive days including today', () => {
    const active = {
      [daysAgo(0)]: true,
      [daysAgo(1)]: true,
      [daysAgo(2)]: true,
    };
    expect(recalculateStreak(active)).toBe(3);
    expect(memoRecalculateStreak(active)).toBe(3);
  });

  it('preserves streak when yesterday was active even before today is logged', () => {
    const active = {
      [daysAgo(1)]: true,
      [daysAgo(2)]: true,
      [daysAgo(3)]: true,
    };
    expect(recalculateStreak(active)).toBe(3);
  });

  it('resets streak when neither today nor yesterday is active', () => {
    const active = {
      [daysAgo(2)]: true,
      [daysAgo(3)]: true,
    };
    expect(recalculateStreak(active)).toBe(0);
  });
});
