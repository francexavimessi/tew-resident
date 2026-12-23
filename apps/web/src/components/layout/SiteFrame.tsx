import type { ReactNode } from 'react';

import type { Person } from '@/lib/account-menu';
import type { PublicSite } from '@/lib/api/public-types';
import { formatAddress, lineUrl } from '@/lib/contact';

import { SiteFooter } from './SiteFooter';
import { SiteHeader } from './SiteHeader';
import { MAIN_CONTENT_ID, SkipLink } from './SkipLink';

/** Shown in the header when the dorm profile cannot be loaded. */
const FALLBACK_NAME = 'หอพัก';

export interface SiteFrameProps {
  /** Null when the API cannot be reached: the frame still renders, with a plain name. */
  site: PublicSite | null;
  /** The signed-in person, on pages that know them. Never on a public page (UserMenu). */
  person?: Person | undefined;
  children: ReactNode;
}

/** Frame of every page outside /admin: skip link, header, <main> and footer. */
export function SiteFrame({ site, person, children }: SiteFrameProps) {
  const name = site?.name || FALLBACK_NAME;
  return (
    <>
      <SkipLink />
      <SiteHeader dormName={name} logo={site?.logo ?? null} person={person} />
      <main id={MAIN_CONTENT_ID} tabIndex={-1} className="outline-none">
        {children}
      </main>
      <SiteFooter
        dormName={name}
        address={site ? formatAddress(site.address) : null}
        phone={site?.phone ?? null}
        lineUrl={lineUrl(site?.lineId)}
      />
    </>
  );
}
