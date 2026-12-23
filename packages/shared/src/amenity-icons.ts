/**
 * lucide icon names an admin may pick for an amenity (`amenities.icon`, plan A3). The API
 * accepts only these, and apps/web maps each one to its lucide-react component.
 */
export const AMENITY_ICON_NAMES = [
  'Check',
  // In the room
  'AirVent',
  'Fan',
  'Wifi',
  'Router',
  'Tv',
  'Refrigerator',
  'Microwave',
  'ShowerHead',
  'Bath',
  'Heater',
  'Bed',
  'BedDouble',
  'BedSingle',
  'Sofa',
  'Armchair',
  'LampDesk',
  'Lamp',
  'Blinds',
  'Vault',
  'Plug',
  'Zap',
  'Droplets',
  'Sun',
  'Wind',
  // Building and services
  'WashingMachine',
  'Shirt',
  'CookingPot',
  'Utensils',
  'Coffee',
  'Store',
  'Package',
  'Printer',
  'ArrowUpDown',
  'Dumbbell',
  'Waves',
  'Trees',
  'PawPrint',
  'CigaretteOff',
  // Parking and security
  'Car',
  'SquareParking',
  'Motorbike',
  'Bike',
  'Cctv',
  'ShieldCheck',
  'KeyRound',
  'Fingerprint',
  'Lock',
  'DoorClosed',
] as const;

export type AmenityIconName = (typeof AMENITY_ICON_NAMES)[number];

/** Shown for an icon name that is not (or no longer) on the list. */
export const DEFAULT_AMENITY_ICON: AmenityIconName = 'Check';

const ALLOWED: ReadonlySet<string> = new Set(AMENITY_ICON_NAMES);

export function isAmenityIconName(value: unknown): value is AmenityIconName {
  return typeof value === 'string' && ALLOWED.has(value);
}
