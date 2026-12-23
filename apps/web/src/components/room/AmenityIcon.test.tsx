import { render } from '@testing-library/react';
import { AMENITY_ICON_NAMES } from '@tew-resident/shared/amenity-icons';
import { describe, expect, it } from 'vitest';

import { AmenityIcon } from './AmenityIcon';

function iconOf(name: string) {
  const { container } = render(<AmenityIcon name={name} />);
  return container.querySelector('svg');
}

// lucide-react class for a PascalCase icon name: AirVent -> lucide-air-vent
const lucideClass = (name: string) =>
  `lucide-${name.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase()}`;

describe('AmenityIcon', () => {
  it('draws the lucide icon with that name', () => {
    expect(iconOf('Wifi')).toHaveClass('lucide-wifi');
    expect(iconOf('AirVent')).toHaveClass('lucide-air-vent');
  });

  it('has a component for every name on the allowlist', () => {
    for (const name of AMENITY_ICON_NAMES) expect(iconOf(name)).toHaveClass(lucideClass(name));
  });

  it.each(['Bomb', 'wifi', '', 'constructor'])('falls back to the check icon for %j', (name) => {
    expect(iconOf(name)).toHaveClass('lucide-check');
  });

  it('is decorative: the amenity name is written next to it', () => {
    expect(iconOf('Wifi')).toHaveAttribute('aria-hidden', 'true');
  });
});
