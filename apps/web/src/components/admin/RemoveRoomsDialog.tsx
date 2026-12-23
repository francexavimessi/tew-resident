'use client';

import {
  adminFloorPlanSchema,
  type RemovalReport,
  removalReportSchema,
  ROOM_BLOCKER_TH,
} from '@tew-resident/shared/schemas/rooms';
import { Archive, Ban, type LucideIcon, Trash2 } from 'lucide-react';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';

import { FormError } from '@/components/forms/FormError';
import { LoadingState } from '@/components/states/LoadingState';
import { Button } from '@/components/ui/button';
import { apiRequest } from '@/lib/api/client';
import { ApiError, isNotFound, toApiError } from '@/lib/api/error';
import { isUnclear } from '@/lib/api/send-once';

import { AdminDialogTitle } from './AdminDialog';

/** Rooms, or floors with all their rooms. */
export interface RemovalTarget {
  kind: 'rooms' | 'floors';
  ids: readonly string[];
}

type Result = RemovalReport['rooms'][number]['result'];

const requestRemoval = ({ kind, ids }: RemovalTarget, dryRun: boolean) =>
  apiRequest('POST', `/api/admin/${kind}/remove`, {
    body: { [kind === 'rooms' ? 'roomIds' : 'floorIds']: ids, dryRun },
    schema: removalReportSchema,
  });

/**
 * What a removal would do now, or null when all of it is gone. What somebody else has removed is
 * left out: the API would answer 404 for a deleted room, and call an archived one "archived" again.
 */
async function look(target: RemovalTarget, isRetry = false): Promise<RemovalReport | null> {
  const plan = await apiRequest('GET', '/api/admin/floor-plan', { schema: adminFloorPlanSchema });
  const there = new Set(
    (target.kind === 'floors' ? plan.floors : plan.floors.flatMap(({ rooms }) => rooms)).map(
      ({ id }) => id,
    ),
  );
  const ids = target.ids.filter((id) => there.has(id));
  if (ids.length === 0) return null;
  try {
    return await requestRemoval({ ...target, ids }, true);
  } catch (error) {
    // Removed in the moment between.
    if (isNotFound(error) && !isRetry) return look(target, true);
    throw error;
  }
}

/** "ชั้น 6 กับ 12 ห้อง", "2 ห้อง", or "" for nothing. */
function amount({ floors, rooms }: RemovalReport, result: Result): string {
  const count = rooms.filter((room) => room.result === result).length;
  return [
    ...floors.filter((floor) => floor.result === result).map(({ label }) => label),
    ...(count > 0 ? [`${count} ห้อง`] : []),
  ].join(' กับ ');
}

/** "ลบถาวร 1 ห้อง และย้ายไปที่เก็บ 2 ห้อง" */
function summary(report: RemovalReport): string {
  const deleted = amount(report, 'DELETED');
  const archived = amount(report, 'ARCHIVED');
  return [deleted && `ลบถาวร ${deleted}`, archived && `ย้ายไปที่เก็บ ${archived}`]
    .filter(Boolean)
    .join(' และ');
}

const outcome = ({ floors, rooms }: RemovalReport) =>
  JSON.stringify([...floors, ...rooms].map(({ id, result }) => [id, result]));

type State =
  | { step: 'loading' }
  | { step: 'failed'; error: ApiError; hasSent: boolean }
  | { step: 'gone' }
  | { step: 'ready'; report: RemovalReport; notice?: string };

const CHANGED = 'ข้อมูลเปลี่ยนไประหว่างนี้ จึงยังไม่มีห้องใดถูกลบ กรุณาตรวจรายการใหม่ก่อนยืนยัน';
const UNSURE = new ApiError(
  0,
  'UNKNOWN_RESULT',
  'ไม่แน่ใจว่าลบแล้วหรือยัง เพราะเชื่อมต่อกับระบบไม่ได้ กรุณาตรวจสอบอีกครั้ง',
);

export interface RemoveRoomsDialogProps {
  target: RemovalTarget;
  onClose: () => void;
  /** With what became of the rooms, in words. */
  onRemoved: (message: string) => void;
}

/**
 * Removes rooms or floors (AC-39), inside an AdminDialog. It first asks the server what would become
 * of each and shows that in three groups; then it removes exactly what it has shown. It asks once
 * more right before the removal, and after any failure, and shows the new state instead of going on
 * when something has changed.
 */
export function RemoveRoomsDialog({ target: asked, onClose, onRemoved }: RemoveRoomsDialogProps) {
  const [target, setTarget] = useState(asked);
  const [state, setState] = useState<State>({ step: 'loading' });
  const [isBusy, setBusy] = useState(false);
  const isRunning = useRef(false);

  useEffect(() => {
    let isLeft = false;
    look(asked).then(
      (report) => {
        if (!isLeft) setState(report ? { step: 'ready', report } : { step: 'gone' });
      },
      (error: unknown) => {
        if (!isLeft) setState({ step: 'failed', error: toApiError(error), hasSent: false });
      },
    );
    return () => {
      isLeft = true;
    };
  }, [asked]);

  async function lookAgain(next: RemovalTarget) {
    setTarget(next);
    setState({ step: 'loading' });
    try {
      const report = await look(next);
      setState(report ? { step: 'ready', report } : { step: 'gone' });
    } catch (error) {
      setState({ step: 'failed', error: toApiError(error), hasSent: false });
    }
  }

  async function remove(shown: RemovalReport) {
    const now = await look(target).catch(toApiError);
    if (now instanceof ApiError) {
      setState({ step: 'failed', error: now, hasSent: false });
      return;
    }
    if (now === null) {
      setState({ step: 'gone' });
      return;
    }
    if (outcome(now) !== outcome(shown)) {
      setState({ step: 'ready', report: now, notice: CHANGED });
      return;
    }
    const items = target.kind === 'rooms' ? now.rooms : now.floors;
    try {
      const done = await requestRemoval({ ...target, ids: items.map(({ id }) => id) }, false);
      onRemoved(`${summary(done)}แล้ว`);
    } catch (failure) {
      const error = toApiError(failure);
      const after = await look(target).catch(() => undefined);
      if (after === undefined) {
        const unknown = isUnclear(error);
        setState({ step: 'failed', error: unknown ? UNSURE : error, hasSent: unknown });
      } else if (after === null) {
        onRemoved(`${summary(shown)}แล้ว`);
      } else {
        const isSame = outcome(after) === outcome(shown);
        setState({
          step: 'ready',
          report: after,
          notice: isSame ? `ยังไม่มีห้องใดถูกลบ: ${error.message}` : CHANGED,
        });
      }
    }
  }

  function confirm(shown: RemovalReport) {
    if (isRunning.current) return;
    isRunning.current = true;
    setBusy(true);
    void remove(shown).finally(() => {
      isRunning.current = false;
      setBusy(false);
    });
  }

  const title = asked.kind === 'floors' ? 'ลบชั้น' : 'ลบห้อง';
  const cancel = (
    <Button type="button" variant="secondary" onClick={onClose}>
      {state.step === 'gone' ? 'ปิด' : 'ยกเลิก'}
    </Button>
  );
  return (
    <div className="space-y-4">
      <AdminDialogTitle>{title}</AdminDialogTitle>
      {state.step === 'loading' ? (
        <>
          <LoadingState label="กำลังตรวจว่าลบได้หรือไม่" />
          {cancel}
        </>
      ) : null}
      {state.step === 'gone' ? (
        <>
          <p role="status">รายการที่เลือกถูกลบไปแล้ว</p>
          {cancel}
        </>
      ) : null}
      {state.step === 'failed' ? (
        <>
          <FormError error={state.error} />
          <div className="flex flex-wrap gap-2">
            {cancel}
            <Button type="button" onClick={() => void lookAgain(target)}>
              {state.hasSent ? 'ตรวจสอบอีกครั้ง' : 'ลองใหม่'}
            </Button>
          </div>
        </>
      ) : null}
      {state.step === 'ready' ? (
        <>
          <Notice text={state.notice} />
          <Report report={state.report} />
          <div className="flex flex-wrap gap-2">
            {cancel}
            {target.kind === 'rooms' &&
            state.report.rooms.some(({ result }) => result !== 'BLOCKED') &&
            !state.report.canRemove ? (
              <Button
                type="button"
                variant="secondary"
                onClick={() =>
                  void lookAgain({
                    kind: 'rooms',
                    ids: state.report.rooms
                      .filter(({ result }) => result !== 'BLOCKED')
                      .map(({ id }) => id),
                  })
                }
              >
                เอาห้องที่ลบไม่ได้ออกจากรายการ
              </Button>
            ) : null}
            <Button
              type="button"
              variant="cta"
              disabled={!state.report.canRemove}
              aria-disabled={isBusy || undefined}
              className="h-auto min-h-11 py-2 whitespace-normal aria-disabled:opacity-60"
              onClick={() => confirm(state.report)}
            >
              {isBusy ? 'กำลังลบ…' : summary(state.report) || title}
            </Button>
          </div>
        </>
      ) : null}
    </div>
  );
}

/** Takes the focus when it appears: the button that was pressed may be disabled now. */
function Notice({ text }: { text: string | undefined }) {
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (text) ref.current?.focus();
  }, [text]);
  return text ? (
    <p
      ref={ref}
      role="alert"
      tabIndex={-1}
      className="rounded-xl border-2 border-cta px-3 py-2.5 text-sm font-semibold text-ink"
    >
      {text}
    </p>
  ) : null;
}

function Report({ report }: { report: RemovalReport }) {
  const roomsOf = (wanted: Result) => report.rooms.filter(({ result }) => result === wanted);
  const numbers = (wanted: Result) =>
    [
      ...report.floors.filter(({ result }) => result === wanted).map(({ label }) => label),
      ...roomsOf(wanted).map(({ number }) => `ห้อง ${number}`),
    ].join(', ');
  return (
    <>
      <Group
        icon={Trash2}
        title={`ลบถาวร ${amount(report, 'DELETED')}`}
        isShown={amount(report, 'DELETED') !== ''}
        className="border-2 border-cta"
      >
        <p>{numbers('DELETED')}</p>
        <p className="mt-1 text-sm">ไม่เคยมีการจองหรือผู้อาศัย ข้อมูลและรูปจะหายไปเลย และกู้คืนไม่ได้</p>
      </Group>
      <Group
        icon={Archive}
        title={`ย้ายไปที่เก็บ ${amount(report, 'ARCHIVED')}`}
        isShown={amount(report, 'ARCHIVED') !== ''}
      >
        <p>{numbers('ARCHIVED')}</p>
        <p className="mt-1 text-sm">มีประวัติอยู่ จึงซ่อนจากเว็บแต่เก็บประวัติไว้ครบ และกู้คืนได้จากที่เก็บห้อง</p>
      </Group>
      <Group
        icon={Ban}
        title={`ลบไม่ได้ ${amount(report, 'BLOCKED')}`}
        isShown={amount(report, 'BLOCKED') !== ''}
      >
        <ul role="list">
          {roomsOf('BLOCKED').map(({ id, number, blocker }) => (
            <li key={id}>
              ห้อง {number}: {blocker ? ROOM_BLOCKER_TH[blocker] : 'ยังใช้งานอยู่'}
            </li>
          ))}
        </ul>
        <p className="mt-1 text-sm">ตราบใดที่ยังมีห้องเหล่านี้ในรายการ จะไม่มีห้องใดถูกลบ</p>
      </Group>
    </>
  );
}

function Group({
  icon: Icon,
  title,
  isShown,
  className = 'border border-line',
  children,
}: {
  icon: LucideIcon;
  title: string;
  isShown: boolean;
  className?: string;
  children: ReactNode;
}) {
  const id = useId();
  if (!isShown) return null;
  return (
    <section aria-labelledby={id} className={`rounded-xl px-3 py-2.5 text-ink ${className}`}>
      <h3 id={id} className="flex items-center gap-1.5 font-semibold">
        <Icon aria-hidden="true" className="size-4 shrink-0" />
        {title}
      </h3>
      <div className="mt-1 break-words">{children}</div>
    </section>
  );
}
