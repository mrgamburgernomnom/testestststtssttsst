export type PropKind = 'cone' | 'tire' | 'barrel' | 'crate' | 'dummy' | 'barrier' | 'concrete' | 'steel';
export type PropSpawnMode = 'single' | 'row' | 'pyramid';

export interface PropCatalogItem {
  kind: PropKind;
  name: string;
  hint: string;
  defaultMass: number; // kg
  shape: 'box' | 'cylinder' | 'cone';
  rollsOnSide: boolean;
  halfX: number;
  halfY: number;
  halfZ: number;
  radius: number; // horizontal collision radius for broad/radial checks
  restitution: number;
  friction: number;
  spacingX: number; // horizontal spacing when spawning a row or pyramid
  supportsPyramid: boolean;
}

export const PROP_CATALOG: Record<PropKind, PropCatalogItem> = {
  cone: {
    kind: 'cone',
    name: 'Дорожный конус',
    hint: 'Лёгкий пластик',
    defaultMass: 4,
    shape: 'cone',
    rollsOnSide: false,
    halfX: 0.24,
    halfY: 0.31,
    halfZ: 0.24,
    radius: 0.28,
    restitution: 0.24,
    friction: 0.65,
    spacingX: 0.85,
    supportsPyramid: false,
  },
  tire: {
    kind: 'tire',
    name: 'Покрышка',
    hint: 'Прыгучая резина',
    defaultMass: 14,
    shape: 'cylinder',
    rollsOnSide: true,
    halfX: 0.38,
    halfY: 0.14,
    halfZ: 0.38,
    radius: 0.38,
    restitution: 0.52,
    friction: 0.68,
    spacingX: 0.92,
    supportsPyramid: true,
  },
  barrel: {
    kind: 'barrel',
    name: 'Бочка с маслом',
    hint: 'Катится на боку',
    defaultMass: 38,
    shape: 'cylinder',
    rollsOnSide: true,
    halfX: 0.32,
    halfY: 0.46,
    halfZ: 0.32,
    radius: 0.34,
    restitution: 0.32,
    friction: 0.56,
    spacingX: 0.78,
    supportsPyramid: true,
  },
  crate: {
    kind: 'crate',
    name: 'Деревянный ящик',
    hint: 'Штабелируется',
    defaultMass: 55,
    shape: 'box',
    rollsOnSide: false,
    halfX: 0.475,
    halfY: 0.475,
    halfZ: 0.475,
    radius: 0.52,
    restitution: 0.14,
    friction: 0.72,
    spacingX: 1.02,
    supportsPyramid: true,
  },
  dummy: {
    kind: 'dummy',
    name: 'Манекен',
    hint: 'Краш-тест фигура',
    defaultMass: 78,
    shape: 'box',
    rollsOnSide: false,
    halfX: 0.25,
    halfY: 0.88,
    halfZ: 0.17,
    radius: 0.30,
    restitution: 0.24,
    friction: 0.62,
    spacingX: 0.92,
    supportsPyramid: false,
  },
  barrier: {
    kind: 'barrier',
    name: 'Дорожный барьер',
    hint: 'Гасит скорость',
    defaultMass: 220,
    shape: 'box',
    rollsOnSide: false,
    halfX: 0.88,
    halfY: 0.42,
    halfZ: 0.28,
    radius: 0.68,
    restitution: 0.10,
    friction: 0.80,
    spacingX: 1.90,
    supportsPyramid: false,
  },
  concrete: {
    kind: 'concrete',
    name: 'Бетонный блок',
    hint: 'Тяжёлый удар',
    defaultMass: 780,
    shape: 'box',
    rollsOnSide: false,
    halfX: 0.54,
    halfY: 0.52,
    halfZ: 0.54,
    radius: 0.58,
    restitution: 0.06,
    friction: 0.88,
    spacingX: 1.18,
    supportsPyramid: true,
  },
  steel: {
    kind: 'steel',
    name: 'Стальной куб',
    hint: 'Мнёт кузов',
    defaultMass: 1800,
    shape: 'box',
    rollsOnSide: false,
    halfX: 0.56,
    halfY: 0.56,
    halfZ: 0.56,
    radius: 0.61,
    restitution: 0.08,
    friction: 0.86,
    spacingX: 1.24,
    supportsPyramid: true,
  },
};

export const PROP_ORDER: PropKind[] = [
  'dummy',
  'cone',
  'tire',
  'barrel',
  'crate',
  'barrier',
  'concrete',
  'steel',
];

export const DEFAULT_PROP_MASSES: Record<PropKind, number> = {
  cone: PROP_CATALOG.cone.defaultMass,
  tire: PROP_CATALOG.tire.defaultMass,
  barrel: PROP_CATALOG.barrel.defaultMass,
  crate: PROP_CATALOG.crate.defaultMass,
  dummy: PROP_CATALOG.dummy.defaultMass,
  barrier: PROP_CATALOG.barrier.defaultMass,
  concrete: PROP_CATALOG.concrete.defaultMass,
  steel: PROP_CATALOG.steel.defaultMass,
};
