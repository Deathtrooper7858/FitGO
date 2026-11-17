export const EQUIPMENT_NAMES: Record<string, { es: string; en: string }> = {
  barbell: { es: 'Barra', en: 'Barbell' },
  dumbbell: { es: 'Mancuerna', en: 'Dumbbell' },
  'body weight': { es: 'Peso Corporal', en: 'Bodyweight' },
  bodyweight: { es: 'Peso Corporal', en: 'Bodyweight' },
  cable: { es: 'Polea / Cable', en: 'Cable' },
  machine: { es: 'Máquina', en: 'Machine' },
  band: { es: 'Banda Elástica', en: 'Band' },
  kettlebell: { es: 'Pesa Rusa', en: 'Kettlebell' },
  other: { es: 'General', en: 'General' },
  leverage: { es: 'Máquina de Palanca', en: 'Leverage' },
  rope: { es: 'Cuerda', en: 'Rope' },
  roller: { es: 'Rodillo', en: 'Roller' },
  wheel: { es: 'Rueda Abdominal', en: 'Ab Wheel' },
};

export const QUICK_EQUIPMENT_FILTERS = [
  { id: 'all', label: 'Todos', iconName: 'Sparkles' },
  { id: 'dumbbell', label: 'Mancuernas', iconName: 'Dumbbell' },
  { id: 'barbell', label: 'Barras', iconName: 'Dumbbell' },
  { id: 'machine', label: 'Máquinas', iconName: 'Activity' },
  { id: 'cable', label: 'Poleas', iconName: 'Activity' },
  { id: 'body weight', label: 'Peso Corporal', iconName: 'Flame' },
  { id: 'band', label: 'Bandas', iconName: 'Activity' },
];

export const MUSCLE_SEARCH_ALIASES: Record<string, string[]> = {
  chest: ['pecho', 'pectoral', 'pectorales', 'chest'],
  back: ['espalda', 'dorsal', 'dorsales', 'trapecio', 'lumbares', 'back', 'lats'],
  legs: ['pierna', 'piernas', 'cuadriceps', 'cuádriceps', 'isquios', 'femoral', 'gluteo', 'glúteo', 'gluteos', 'glúteos', 'gemelos', 'pantorrilla', 'calves', 'legs', 'hamstrings', 'quads'],
  shoulders: ['hombro', 'hombros', 'deltoides', 'shoulders', 'delts'],
  arms: ['brazo', 'brazos', 'biceps', 'bíceps', 'triceps', 'tríceps', 'antebrazo', 'antebrazos', 'arms'],
  core: ['abdomen', 'abdominales', 'abs', 'core', 'oblicuos', 'cintura'],
  stretching: ['estiramiento', 'estiramientos', 'flexibilidad', 'stretch', 'stretching'],
  yoga: ['yoga', 'movilidad', 'asanas'],
};

export const EQUIPMENT_SEARCH_ALIASES: Record<string, string[]> = {
  dumbbell: ['mancuerna', 'mancuernas', 'pesa', 'pesas', 'dumbbell', 'dumbbells'],
  barbell: ['barra', 'barras', 'barbell', 'barbells'],
  'body weight': ['peso corporal', 'corporal', 'calistenia', 'bodyweight', 'sin equipo', 'propio peso', 'libre'],
  bodyweight: ['peso corporal', 'corporal', 'calistenia', 'bodyweight', 'sin equipo', 'propio peso', 'libre'],
  cable: ['polea', 'poleas', 'cable', 'cables'],
  machine: ['maquina', 'máquina', 'maquinas', 'máquinas', 'machine', 'machines'],
  band: ['banda', 'bandas', 'liga', 'ligas', 'band', 'bands', 'elastic'],
  kettlebell: ['kettlebell', 'pesa rusa', 'pesas rusas'],
  wheel: ['rueda', 'rueda abdominal', 'ab wheel'],
  rope: ['cuerda', 'soga'],
};
