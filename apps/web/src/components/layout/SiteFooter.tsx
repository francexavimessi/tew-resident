import Link from 'next/link';

export interface SiteFooterProps {
  /** From the site profile */
  dormName: string;
  address?: string | null;
  phone?: string | null;
  lineUrl?: string | null;
}

function httpsOnly(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).protocol === 'https:' ? url : null;
  } catch {
    return null;
  }
}

const linkClass =
  'inline-flex min-h-11 items-center font-semibold text-primary underline-offset-4 hover:underline';

/** Public footer: dorm name, how to reach the dorm, the bookings of a guest and the privacy notice. */
export function SiteFooter({ dormName, address, phone, lineUrl }: SiteFooterProps) {
  const line = httpsOnly(lineUrl);
  const tel = phone?.replace(/[^\d+]/g, '');

  return (
    <footer className="mt-12 border-t border-line bg-surface">
      <div className="mx-auto w-full max-w-6xl px-4 py-8 text-sm text-ink-muted">
        <p className="font-heading text-base font-semibold text-ink">{dormName}</p>
        <address className="mt-2 not-italic">
          {address ? <p className="whitespace-pre-line">{address}</p> : null}
          {tel || line ? (
            <ul role="list" className="flex flex-wrap gap-x-6">
              {tel ? (
                <li>
                  <a href={`tel:${tel}`} className={linkClass}>
                    โทร {phone}
                  </a>
                </li>
              ) : null}
              {line ? (
                <li>
                  <a href={line} target="_blank" rel="noopener noreferrer" className={linkClass}>
                    LINE<span className="sr-only"> (เปิดในแท็บใหม่)</span>
                  </a>
                </li>
              ) : null}
            </ul>
          ) : null}
        </address>
        <ul role="list" className="mt-2 flex flex-wrap gap-x-6">
          <li>
            <Link href="/my/bookings" prefetch={false} className={linkClass}>
              การจองของฉัน
            </Link>
          </li>
          <li>
            <Link href="/privacy" prefetch={false} className={linkClass}>
              ประกาศความเป็นส่วนตัว
            </Link>
          </li>
        </ul>
      </div>
    </footer>
  );
}
