import './globals.css';

import type { Metadata } from 'next';
import { IBM_Plex_Sans_Thai, Prompt } from 'next/font/google';
import type { ReactNode } from 'react';

// next/font downloads the files at build time and serves them from this site, so browsers never
// call Google. Only the weights the UI uses are loaded.
const bodyFont = IBM_Plex_Sans_Thai({
  subsets: ['thai', 'latin'],
  weight: ['400', '600'],
  display: 'swap',
  variable: '--font-plex-thai',
});

const headingFont = Prompt({
  subsets: ['thai', 'latin'],
  weight: ['600', '700'],
  display: 'swap',
  variable: '--font-prompt',
  // Headings can swap in late; preloading body text only leaves bandwidth for the first picture.
  preload: false,
});

// Fallback title only. The public pages set their own metadata, and the (public) layout sets
// metadataBase per request from PUBLIC_SITE_URL, which this static export must not read: it is
// evaluated at build time, when the domain is not known.
export const metadata: Metadata = {
  title: 'tew-resident',
};

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="th" className={`${bodyFont.variable} ${headingFont.variable}`}>
      <body>{children}</body>
    </html>
  );
}
