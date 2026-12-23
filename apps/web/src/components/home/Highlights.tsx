import { formatBaht } from '@tew-resident/shared/money';
import { Banknote, DoorOpen, Droplets, type LucideIcon } from 'lucide-react';

import type { PublicSite } from '@/lib/api/public-types';

export interface HighlightsProps {
  site: PublicSite;
}

function rentRange({ minRentSatang, maxRentSatang }: NonNullable<PublicSite['priceRange']>) {
  if (minRentSatang === maxRentSatang) return `${formatBaht(minRentSatang)}/เดือน`;
  return `${formatBaht(minRentSatang).replace(/ บาท$/, '')}–${formatBaht(maxRentSatang)}/เดือน`;
}

/** The dorm's description and the facts a room hunter compares: rent, free rooms, utilities. */
export function Highlights({ site }: HighlightsProps) {
  const facts: { icon: LucideIcon; label: string; value: string }[] = [];
  if (site.priceRange) {
    facts.push({ icon: Banknote, label: 'ค่าเช่า', value: rentRange(site.priceRange) });
  }
  facts.push({
    icon: DoorOpen,
    label: 'ห้องว่างตอนนี้',
    value: `${site.rooms.availableCount} จาก ${site.rooms.totalCount} ห้อง`,
  });
  facts.push({
    icon: Droplets,
    label: 'ค่าน้ำ ค่าไฟ',
    value: `น้ำ ${formatBaht(site.rates.waterSatangPerUnit)}/หน่วย · ไฟ ${formatBaht(site.rates.electricSatangPerUnit)}/หน่วย`,
  });

  return (
    <section aria-labelledby="highlights-heading">
      <h2 id="highlights-heading" className="text-xl font-semibold text-ink">
        จุดเด่น
      </h2>
      {site.description ? (
        <p className="mt-2 whitespace-pre-line text-ink">{site.description}</p>
      ) : null}
      <ul role="list" aria-label="จุดเด่นของหอพัก" className="mt-4 grid gap-3 sm:grid-cols-3">
        {facts.map(({ icon: Icon, label, value }) => (
          <li key={label} className="flex items-start gap-3 rounded-2xl bg-surface p-4">
            <Icon aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-primary" />
            <div className="min-w-0">
              <p className="text-sm text-ink-muted">{label}</p>
              <p className="font-semibold text-ink">{value}</p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
