import { MapPin } from 'lucide-react';

import { ContactButtons } from '@/components/contact/ContactButtons';
import type { PublicSite } from '@/lib/api/public-types';
import { formatAddress, httpsUrl, lineUrl } from '@/lib/contact';

export interface ContactCardProps {
  site: PublicSite;
}

/** Where the dorm is and how to reach it: address, map, phone and LINE (only what is set). */
export function ContactCard({ site }: ContactCardProps) {
  const address = formatAddress(site.address);
  const map = httpsUrl(site.mapUrl);
  const line = lineUrl(site.lineId);

  return (
    <section aria-labelledby="contact-heading" className="rounded-2xl bg-surface p-4 md:p-6">
      <h2 id="contact-heading" className="text-xl font-semibold text-ink">
        ที่ตั้งและติดต่อ
      </h2>
      {address ? (
        <p className="mt-3 flex items-start gap-2 text-ink">
          <MapPin aria-hidden="true" className="mt-1 size-4 shrink-0 text-primary" />
          <span>{address}</span>
        </p>
      ) : null}
      {map ? (
        <a
          href={map}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-1 inline-flex min-h-11 items-center pl-6 font-semibold text-primary underline-offset-4 hover:underline"
        >
          ดูแผนที่<span className="sr-only"> (เปิดในแท็บใหม่)</span>
        </a>
      ) : null}
      <ContactButtons phone={site.phone} lineUrl={line} lineId={site.lineId} className="mt-4" />
    </section>
  );
}
