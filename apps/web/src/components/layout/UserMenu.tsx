'use client';

import { meSchema } from '@tew-resident/shared/schemas/auth';
import { ChevronDown } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useId, useRef, useState } from 'react';

import { LogoutButton } from '@/components/auth/LogoutButton';
import { accountLinks, type Person } from '@/lib/account-menu';
import { apiRequest } from '@/lib/api/client';
import { isUnauthenticated } from '@/lib/api/error';
import { forgetSignIn, mayBeSignedIn, rememberSignIn } from '@/lib/session-hint';
import { useDisclosure } from '@/lib/use-disclosure';
import { cn } from '@/lib/utils';

const itemClass =
  'flex h-11 w-full items-center justify-center rounded-lg text-sm font-semibold text-primary hover:text-primary-hover';

export interface UserMenuProps {
  /** On pages that know who is signed in. Left out on public pages. */
  person?: Person | undefined;
}

/**
 * The login link, or the menu of the signed-in person, in one box of a fixed size.
 *
 * The HTML of a public page is the same for everybody: a login link. In a browser where somebody
 * has signed in (lib/session-hint.ts), this asks the API afterwards who it is and changes the link
 * into the menu; other visitors cause no request.
 */
export function UserMenu({ person: known }: UserMenuProps) {
  const [found, setFound] = useState<Person | null>(null);
  const isKnown = known !== undefined;

  useEffect(() => {
    if (isKnown) {
      rememberSignIn();
      return;
    }
    if (!mayBeSignedIn()) return;
    let isGone = false;
    apiRequest('GET', '/api/auth/me', { schema: meSchema }).then(
      (me) => {
        if (!isGone) setFound(me);
      },
      (error: unknown) => {
        if (isUnauthenticated(error)) forgetSignIn();
      },
    );
    return () => {
      isGone = true;
    };
  }, [isKnown]);

  const person = known ?? found;
  return (
    <div data-slot="user-menu" className="relative w-[5.5rem] shrink-0 sm:w-28">
      {person ? (
        <Menu person={person} />
      ) : (
        <Link href="/login" prefetch={false} className={itemClass}>
          เข้าสู่ระบบ
        </Link>
      )}
    </div>
  );
}

function Menu({ person }: { person: Person }) {
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const { isOpen, setOpen, rootProps } = useDisclosure(root, button);
  const panelId = useId();

  return (
    <div ref={root} {...rootProps}>
      <button
        ref={button}
        type="button"
        aria-expanded={isOpen}
        aria-controls={panelId}
        onClick={() => setOpen(!isOpen)}
        className={cn(itemClass, 'gap-1')}
      >
        บัญชี
        <ChevronDown
          aria-hidden="true"
          className={cn('size-4 transition-transform', isOpen && 'rotate-180')}
        />
      </button>
      <div
        id={panelId}
        hidden={!isOpen}
        className="absolute top-full right-0 z-40 mt-1 w-60 rounded-xl border border-line bg-surface p-2 shadow-[0_6px_24px_rgb(23_37_61/0.14)]"
      >
        <p className="truncate px-3 py-2 text-sm text-ink-muted">{person.fullName}</p>
        <ul role="list">
          {accountLinks(person).map(({ href, label }) => (
            <li key={href}>
              <Link
                href={href}
                prefetch={false}
                onClick={() => setOpen(false)}
                className="flex h-11 items-center rounded-lg px-3 text-[15px] font-semibold text-ink hover:bg-primary-tint"
              >
                {label}
              </Link>
            </li>
          ))}
        </ul>
        <LogoutButton
          variant="ghost"
          className="w-full justify-start px-3"
          onAsked={() => {
            setOpen(false);
            button.current?.focus();
          }}
        />
      </div>
    </div>
  );
}
