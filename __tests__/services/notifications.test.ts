import { CHANNELS, getReminderChannelId } from '../../services/notifications';

describe('Notifications Configuration', () => {
  it('should ensure all notification channels have sufficient importance for sound and vibration', () => {
    Object.values(CHANNELS).forEach(channel => {
      expect(channel.importance).toBeGreaterThanOrEqual(4);
      expect(channel.vibrationPattern).toBeDefined();
      expect(Array.isArray(channel.vibrationPattern)).toBe(true);
      expect(channel.vibrationPattern.length).toBeGreaterThan(0);
    });
  });

  it('should map meal and water reminders to nutrition channel', () => {
    expect(getReminderChannelId('meal')).toBe('nutrition');
    expect(getReminderChannelId('water')).toBe('nutrition');
  });

  it('should map workout reminders to fitness channel', () => {
    expect(getReminderChannelId('workout')).toBe('fitness');
  });

  it('should map social reminders to social channel', () => {
    expect(getReminderChannelId('social')).toBe('social');
  });

  it('should map unknown reminder types to reminders channel', () => {
    expect(getReminderChannelId('custom')).toBe('reminders');
    expect(getReminderChannelId(undefined)).toBe('reminders');
  });
});
