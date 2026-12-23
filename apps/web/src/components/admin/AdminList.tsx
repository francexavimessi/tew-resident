'use client';

import Link from 'next/link';
import type { ComponentProps, ReactNode } from 'react';

import { EmptyState } from '@/components/states/EmptyState';
import { buttonVariants } from '@/components/ui/button';
import { listHref } from '@/lib/admin-list';
import { cn } from '@/lib/utils';

import { ListPager } from './ListPager';
import { ResultBar } from './ResultBar';
import type { useListResult } from './use-list-result';

export interface AdminListTab {
  /** Undefined: everything. */
  status: string | undefined;
  label: string;
  /** What to say when there is nothing, in full. */
  empty: string;
}

export interface AdminListProps<Item> {
  title: string;
  /** Of the list, e.g. "การจอง"; "สถานะ<name>" is that of the tabs. */
  name: string;
  /** `/admin/bookings`. The status and the page follow in the query. */
  path: string;
  tabs: readonly [AdminListTab, ...AdminListTab[]];
  /** The tab that is shown. */
  status: string | undefined;
  /** The tab of the plain path, without a status in the address. */
  usual: string | undefined;
  list: { items: readonly Item[]; page: number; pageSize: number; total: number };
  result: ReturnType<typeof useListResult>;
  /** Beside the title. */
  action?: ReactNode;
  /** An <li>. */
  renderItem: (item: Item) => ReactNode;
}

/** A list of the back office: tabs by status, one page of items and what the last action did. */
export function AdminList<Item>({
  title,
  name,
  path,
  tabs,
  status,
  usual,
  list,
  result,
  action,
  renderItem,
}: AdminListProps<Item>) {
  const hrefOf = (of: string | undefined, page?: number) =>
    listHref(path, { status: of === usual ? undefined : of, ...(page && { page }) });
  const current = tabs.find((tab) => tab.status === status) ?? tabs[0];
  return (
    <ListPage title={title} action={action} result={result}>
      <StatusTabs name={name} tabs={tabs} current={current} hrefOf={(tab) => hrefOf(tab.status)} />
      {list.items.length > 0 ? (
        <RowList aria-label={name}>{list.items.map(renderItem)}</RowList>
      ) : list.total > 0 ? (
        <EmptyState
          title="ไม่มีรายการในหน้านี้"
          action={
            <Link href={hrefOf(status)} className={buttonVariants({ variant: 'secondary' })}>
              ไปหน้าแรก
            </Link>
          }
        />
      ) : (
        <EmptyState title={current.empty} />
      )}
      {list.items.length > 0 ? (
        <ListPager list={list} hrefOf={(page) => hrefOf(status, page)} />
      ) : null}
    </ListPage>
  );
}

/** The frame of a list: its title, and at the bottom what the last action did. */
export function ListPage({
  title,
  action,
  result: { heading, notice, dismiss },
  children,
}: Pick<AdminListProps<unknown>, 'title' | 'action' | 'result'> & { children: ReactNode }) {
  return (
    <div className="max-w-5xl">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h1 ref={heading} tabIndex={-1} className="text-2xl font-semibold text-ink outline-none">
          {title}
        </h1>
        {action}
      </div>
      {children}
      <div className="sticky bottom-0 z-30 py-3">
        <ResultBar {...notice} onDismiss={dismiss} />
      </div>
    </div>
  );
}

/** Links to the same list by status. */
export function StatusTabs<Tab extends { label: string }>({
  name,
  tabs,
  current,
  hrefOf,
}: {
  /** Of the list; "สถานะ<name>" is that of the tabs. */
  name: string;
  tabs: readonly Tab[];
  current: Tab;
  hrefOf: (tab: Tab) => string;
}) {
  return (
    <nav aria-label={`สถานะ${name}`} className="mb-4">
      <ul role="list" className="flex flex-wrap gap-2">
        {tabs.map((tab) => (
          <li key={tab.label}>
            <Link
              href={hrefOf(tab)}
              prefetch={false}
              aria-current={tab === current ? 'page' : undefined}
              className={cn(
                'inline-flex min-h-11 items-center rounded-full border px-3.5 text-sm font-semibold',
                tab === current
                  ? 'border-primary bg-primary text-white'
                  : 'border-control-border bg-surface text-ink hover:bg-primary-tint',
              )}
            >
              {tab.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

export const RowList = (props: Omit<ComponentProps<'ul'>, 'className' | 'role'>) => (
  <ul
    role="list"
    className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface"
    {...props}
  />
);

/** The button of a row. All of the row can be pressed; its <li> must be `relative`. */
export function RowButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      onClick={onClick}
      className="max-w-full text-left font-semibold break-words text-ink outline-none after:absolute after:inset-0 focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-primary"
    >
      {children}
    </button>
  );
}
