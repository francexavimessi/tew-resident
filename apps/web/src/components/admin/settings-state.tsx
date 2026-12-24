'use client';

import type { Settings } from '@tew-resident/shared/schemas/settings';
import { settingsSchema } from '@tew-resident/shared/schemas/settings';
import { useRouter } from 'next/navigation';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';

import { apiRequest } from '@/lib/api/client';
import { useRefreshOnReturn } from '@/lib/use-refresh-on-return';

import { LeaveGuard } from './LeaveGuard';
import { NO_NOTICE, type Notice, ResultBar } from './ResultBar';

export const readSettings = (): Promise<Settings> =>
  apiRequest('GET', '/api/admin/settings', { schema: settingsSchema });

interface SettingsState {
  /** As they are saved, as far as this page knows. */
  settings: Settings;
  /** The answer of a change: every part of the page shows it at once. */
  onSettings: (settings: Settings) => void;
  /** Something else than `settings` was changed: reads the page again. */
  onChanged: () => void;
  /** What the last action did, at the bottom of the page. */
  say: (notice: Notice) => void;
  report: (id: string, isUnsaved: boolean) => void;
}

const SettingsContext = createContext<SettingsState | null>(null);

export function useSettings(): SettingsState {
  const state = useContext(SettingsContext);
  if (!state) throw new Error('useSettings needs a SettingsProvider');
  return state;
}

/** The tab that something is in: `tab/part` is the id of what is unsaved there. */
const TabContext = createContext('');
export const SettingsTabProvider = TabContext.Provider;

/** Tells the page that something here would be lost: the tab is marked, and leaving asks first. */
export function useUnsaved(part: string, isUnsaved: boolean): void {
  const { report } = useSettings();
  const id = `${useContext(TabContext)}/${part}`;
  useEffect(() => {
    report(id, isUnsaved);
    return () => report(id, false);
  }, [report, id, isUnsaved]);
}

export interface SettingsProviderProps {
  /** Of the page. When it is read again, they replace what is here. */
  settings: Settings;
  children: ReactNode | ((unsavedTabs: ReadonlySet<string>) => ReactNode);
}

/** What the tabs of /admin/settings share. */
export function SettingsProvider({ settings: fromPage, children }: SettingsProviderProps) {
  const router = useRouter();
  const [lastPage, setLastPage] = useState(fromPage);
  const [settings, setSettings] = useState(fromPage);
  if (lastPage !== fromPage) {
    setLastPage(fromPage);
    setSettings(fromPage);
  }
  const [notice, say] = useState<Notice>(NO_NOTICE);
  const [unsaved, setUnsaved] = useState<ReadonlySet<string>>(new Set());

  useRefreshOnReturn(unsaved.size === 0);

  const report = useCallback((id: string, isUnsaved: boolean) => {
    setUnsaved((before) => {
      if (before.has(id) === isUnsaved) return before;
      const after = new Set(before);
      if (isUnsaved) after.add(id);
      else after.delete(id);
      return after;
    });
  }, []);
  const state = useMemo(
    (): SettingsState => ({
      settings,
      onSettings: (next) => {
        setSettings(next);
        // The name in the frame around this page, for one.
        router.refresh();
      },
      onChanged: () => router.refresh(),
      say,
      report,
    }),
    [settings, router, report],
  );
  const tabs = useMemo(
    () => new Set([...unsaved].map((id) => id.slice(0, id.indexOf('/')))),
    [unsaved],
  );

  return (
    <SettingsContext value={state}>
      {typeof children === 'function' ? children(tabs) : children}
      <div className="sticky bottom-0 z-30 max-w-3xl py-3">
        <ResultBar {...notice} onDismiss={() => say(NO_NOTICE)} />
      </div>
      <LeaveGuard isActive={unsaved.size > 0} />
    </SettingsContext>
  );
}
