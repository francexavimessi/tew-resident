import type { ReactNode } from 'react';

/** The card of a login or password page. */
export function AuthCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-md px-4 py-8">
      <h1 className="text-2xl font-semibold text-ink">{title}</h1>
      <div className="mt-4 rounded-2xl bg-surface p-5">{children}</div>
    </div>
  );
}
