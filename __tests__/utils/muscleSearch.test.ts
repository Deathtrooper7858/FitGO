import {
  MUSCLE_SEARCH_ALIASES,
  EQUIPMENT_SEARCH_ALIASES,
  QUICK_EQUIPMENT_FILTERS,
} from '../../constants/exerciseSearch';

describe('Muscle Directory Search & Filter System', () => {
  it('should include comprehensive Spanish aliases for all major muscle groups', () => {
    const requiredGroups = ['chest', 'back', 'legs', 'shoulders', 'arms', 'core'];
    requiredGroups.forEach(group => {
      expect(MUSCLE_SEARCH_ALIASES[group]).toBeDefined();
      expect(MUSCLE_SEARCH_ALIASES[group].length).toBeGreaterThan(2);
    });

    expect(MUSCLE_SEARCH_ALIASES.chest).toContain('pecho');
    expect(MUSCLE_SEARCH_ALIASES.back).toContain('espalda');
    expect(MUSCLE_SEARCH_ALIASES.legs).toContain('pierna');
    expect(MUSCLE_SEARCH_ALIASES.arms).toContain('biceps');
    expect(MUSCLE_SEARCH_ALIASES.core).toContain('abdomen');
  });

  it('should include Spanish aliases for equipment matching', () => {
    expect(EQUIPMENT_SEARCH_ALIASES.dumbbell).toContain('mancuerna');
    expect(EQUIPMENT_SEARCH_ALIASES.barbell).toContain('barra');
    expect(EQUIPMENT_SEARCH_ALIASES.cable).toContain('polea');
    expect(EQUIPMENT_SEARCH_ALIASES.machine).toContain('maquina');
    expect(EQUIPMENT_SEARCH_ALIASES['body weight']).toContain('calistenia');
  });

  it('should have standard quick equipment filters configured', () => {
    const filterIds = QUICK_EQUIPMENT_FILTERS.map(f => f.id);
    expect(filterIds).toContain('all');
    expect(filterIds).toContain('dumbbell');
    expect(filterIds).toContain('barbell');
    expect(filterIds).toContain('machine');
    expect(filterIds).toContain('cable');
    expect(filterIds).toContain('body weight');
    expect(filterIds).toContain('band');
  });
});
