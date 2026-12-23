import { describe, expect, it, vi } from 'vitest';

import RootLayout from './layout';

// next/font only works inside the Next compiler; record how the layout configures each font.
// (The fonts load when the module is imported, and Vitest clears vi.fn() calls before each test.)
const fontOptions = vi.hoisted(() => ({ plex: [] as unknown[], prompt: [] as unknown[] }));
vi.mock('next/font/google', () => ({
  IBM_Plex_Sans_Thai: (options: unknown) => {
    fontOptions.plex.push(options);
    return { className: 'plex', variable: 'plex-variable', style: {} };
  },
  Prompt: (options: unknown) => {
    fontOptions.prompt.push(options);
    return { className: 'prompt', variable: 'prompt-variable', style: {} };
  },
}));

describe('RootLayout', () => {
  it('renders <html lang="th"> around the page', () => {
    const page = <main>page</main>;
    const html = RootLayout({ children: page });

    expect(html.type).toBe('html');
    expect(html.props).toMatchObject({ lang: 'th' });
  });

  it('puts both font variables on <html> for globals.css', () => {
    const html = RootLayout({ children: null });
    const className = (html.props as { className: string }).className;
    expect(className.split(' ')).toEqual(
      expect.arrayContaining(['plex-variable', 'prompt-variable']),
    );
  });

  it('loads IBM Plex Sans Thai for text and Prompt for headings, Thai and Latin only', () => {
    expect(fontOptions.plex).toEqual([
      expect.objectContaining({
        subsets: ['thai', 'latin'],
        weight: ['400', '600'],
        display: 'swap',
        variable: '--font-plex-thai',
      }),
    ]);
    expect(fontOptions.prompt).toEqual([
      expect.objectContaining({
        subsets: ['thai', 'latin'],
        weight: ['600', '700'],
        display: 'swap',
        variable: '--font-prompt',
      }),
    ]);
  });
});
