import { render } from '@testing-library/react';
import type { Thing, WithContext } from 'schema-dts';
import { describe, expect, it } from 'vitest';

import { JsonLd } from './JsonLd';

describe('JsonLd', () => {
  it('renders the data as an application/ld+json script that parses back to the same object', () => {
    const data: WithContext<Thing> = {
      '@context': 'https://schema.org',
      '@type': 'Thing',
      name: 'หอพัก',
      description: 'ห้องสวย</script><script>alert(1)</script>',
    };
    const { container } = render(<JsonLd data={data} />);

    const scripts = container.querySelectorAll('script');
    expect(scripts).toHaveLength(1);
    const script = scripts[0];
    expect(script).toHaveAttribute('type', 'application/ld+json');
    expect(script?.innerHTML).not.toContain('</script>');
    expect(JSON.parse(script?.textContent ?? '')).toEqual(data);
  });
});
