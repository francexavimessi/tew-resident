import { describe, expect, it } from 'vitest';

import { AMENITY_ICON_NAMES, DEFAULT_AMENITY_ICON, isAmenityIconName } from './amenity-icons';

describe('amenity icon allowlist', () => {
  it('accepts names on the list', () => {
    expect(isAmenityIconName('Wifi')).toBe(true);
    expect(isAmenityIconName('AirVent')).toBe(true);
  });

  it('rejects names that are not on the list, in any case', () => {
    expect(isAmenityIconName('Bomb')).toBe(false);
    expect(isAmenityIconName('wifi')).toBe(false);
    expect(isAmenityIconName('')).toBe(false);
    expect(isAmenityIconName(undefined)).toBe(false);
    expect(isAmenityIconName('toString')).toBe(false);
  });

  it('has no duplicates and includes the fallback icon', () => {
    expect(new Set(AMENITY_ICON_NAMES).size).toBe(AMENITY_ICON_NAMES.length);
    expect(AMENITY_ICON_NAMES).toContain(DEFAULT_AMENITY_ICON);
  });
});
