'use client';

import { Menu, X } from 'lucide-react';
import Link from 'next/link';
import { useId, useRef } from 'react';

import { useDisclosure } from '@/lib/use-disclosure';
import { cn } from '@/lib/utils';

const LINKS = [
  { href: '/rooms', label: 'ห้องว่าง' },
  // For everybody, as the page itself asks who it is: the HTML must not depend on the visitor.
  { href: '/my/bookings', label: 'การจองของฉัน' },
];

/**
 * The links of the header: in a row, or behind a button on a phone, where the name of the dorm
 * needs the room. Without JavaScript a phone finds the same pages in the footer and on the home page.
 */
export function SiteNav() {
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const { isOpen, setOpen, rootProps } = useDisclosure(root, button);
  const listId = useId();
  const Icon = isOpen ? X : Menu;
  return (
    <div ref={root} {...rootProps} className="relative">
      <button
        ref={button}
        type="button"
        aria-expanded={isOpen}
        aria-controls={listId}
        onClick={() => setOpen(!isOpen)}
        className="flex size-11 items-center justify-center rounded-lg text-primary hover:text-primary-hover sm:hidden"
      >
        <Icon aria-hidden="true" className="size-5" />
        <span className="sr-only">เมนู</span>
      </button>
      <ul
        id={listId}
        role="list"
        className={cn(
          'max-sm:absolute max-sm:top-full max-sm:right-0 max-sm:z-40 max-sm:mt-1 max-sm:w-48 max-sm:rounded-xl max-sm:border max-sm:border-line max-sm:bg-surface max-sm:p-2 max-sm:shadow-[0_6px_24px_rgb(23_37_61/0.14)] sm:flex',
          !isOpen && 'max-sm:hidden',
        )}
      >
        {LINKS.map(({ href, label }) => (
          <li key={href}>
            <Link
              href={href}
              prefetch={href === '/rooms' ? undefined : false}
              onClick={() => setOpen(false)}
              className="flex min-h-11 items-center rounded-lg text-[15px] font-semibold text-ink max-sm:px-3 max-sm:hover:bg-primary-tint sm:px-2 sm:text-sm sm:text-primary sm:hover:text-primary-hover"
            >
              {label}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
