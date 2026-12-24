'use client';

import { USER_ROLES, type UserRole } from '@tew-resident/shared/schemas/auth';
import type { User, UsersPage } from '@tew-resident/shared/schemas/users';
import { KeyRound, Pencil, Search, UserCheck, UserPlus, UserX } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';

import { EmptyState } from '@/components/states/EmptyState';
import { Button, buttonVariants } from '@/components/ui/button';
import { TipBox } from '@/components/ui/TipBox';
import { changePasswordHref } from '@/lib/safe-next';
import { useRefreshOnReturn } from '@/lib/use-refresh-on-return';

import { AdminDialog, AdminDialogTitle } from './AdminDialog';
import { ListPage, RowButton, RowList, StatusTabs } from './AdminList';
import { CreateAdminDialog } from './CreateAdminDialog';
import { EditUserDialog } from './EditUserDialog';
import { ConfirmAction } from './ItemDialogParts';
import { ListPager } from './ListPager';
import { ResetPasswordDialog } from './ResetPasswordDialog';
import { useListResult } from './use-list-result';
import { changeUser, USER_ROLE_TH, usersHref } from './user-api';

const PATH = '/admin/users';
const TABS = [
  { role: undefined, label: 'ทั้งหมด' },
  ...USER_ROLES.map((role) => ({ role, label: USER_ROLE_TH[role] })),
];

type Open =
  | { step: 'new' }
  /** With the account as it was then: the list behind the dialog may change. */
  | { step: 'view' | 'edit' | 'reset' | 'close' | 'reopen'; user: User };

export interface UserSearchProps {
  /** GET /api/admin/users for `q` and `role`. */
  list: UsersPage;
  q: string;
  role: UserRole | undefined;
  /** Of the admin who is looking. */
  ownId: string;
}

/** /admin/users: finds accounts and manages them (AC-33). */
export function UserSearch({ list, q, role, ownId }: UserSearchProps) {
  const router = useRouter();
  const result = useListResult(list);
  const [open, setOpen] = useState<Open | null>(null);
  useRefreshOnReturn();
  const tab = TABS.find((other) => other.role === role) ?? TABS[0]!;

  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const typed = new FormData(event.currentTarget).get('q');
    router.push(usersHref(PATH, { q: typeof typed === 'string' ? typed.trim() : '', role }));
  }
  function done(message: string) {
    setOpen(null);
    result.show({ message });
  }

  return (
    <>
      <ListPage
        title="ผู้ใช้"
        result={result}
        action={
          <Button type="button" onClick={() => setOpen({ step: 'new' })}>
            <UserPlus aria-hidden="true" />
            เพิ่มผู้ดูแล
          </Button>
        }
      >
        <form
          role="search"
          method="get"
          action={PATH}
          onSubmit={search}
          className="mb-4 flex gap-2"
        >
          <input
            // Another address, such as after Back: what was searched there.
            key={q}
            type="search"
            name="q"
            defaultValue={q}
            maxLength={100}
            aria-label="ค้นหาจากชื่อ อีเมล หรือเบอร์โทร"
            placeholder="ชื่อ อีเมล หรือเบอร์โทร"
            autoComplete="off"
            className="h-11 min-w-0 flex-1 rounded-xl border border-control-border bg-surface px-3 text-base text-ink placeholder:text-ink-muted sm:max-w-sm"
          />
          {role ? <input type="hidden" name="role" value={role} /> : null}
          <Button type="submit" variant="secondary">
            <Search aria-hidden="true" />
            ค้นหา
          </Button>
        </form>
        <StatusTabs
          name="ผู้ใช้"
          tabs={TABS}
          current={tab}
          hrefOf={(to) => usersHref(PATH, { q, role: to.role })}
        />
        {list.items.length > 0 ? (
          <>
            <RowList aria-label="ผู้ใช้">
              {list.items.map((user) => (
                <Row
                  key={user.id}
                  user={user}
                  isOwn={user.id === ownId}
                  onOpen={() => setOpen({ step: 'view', user })}
                />
              ))}
            </RowList>
            <ListPager
              list={list}
              hrefOf={(page) => usersHref(PATH, { q, role, page })}
              labels={['ก่อนหน้า', 'ถัดไป']}
            />
          </>
        ) : (
          <EmptyState
            title={
              q ? `ไม่พบบัญชีที่ตรงกับ “${q}”` : list.total > 0 ? 'ไม่มีรายการในหน้านี้' : 'ยังไม่มีบัญชีในหมวดนี้'
            }
            {...(q || list.total > 0
              ? {
                  action: (
                    <Link
                      href={usersHref(PATH, { role })}
                      className={buttonVariants({ variant: 'secondary' })}
                    >
                      {q ? 'ล้างคำค้นหา' : 'ไปหน้าแรก'}
                    </Link>
                  ),
                }
              : {})}
          />
        )}
      </ListPage>

      <AdminDialog isOpen={open !== null} onClose={() => setOpen(null)}>
        {open ? (
          <Step
            open={open}
            isOwn={open.step !== 'new' && open.user.id === ownId}
            goTo={setOpen}
            onDone={done}
            onStale={() => result.show(null)}
          />
        ) : null}
      </AdminDialog>
    </>
  );
}

function Row({ user, isOwn, onOpen }: { user: User; isOwn: boolean; onOpen: () => void }) {
  const { fullName, email, phone, role, roomNumber } = user;
  return (
    <li className="relative grid gap-x-4 gap-y-1 px-4 py-3 text-sm text-ink hover:bg-primary-tint md:grid-cols-[minmax(0,1.3fr)_minmax(0,1.5fr)_minmax(0,1fr)]">
      <div className="min-w-0 text-base">
        <RowButton onClick={onOpen}>{fullName}</RowButton>
        {isOwn ? <span className="ml-1.5 text-sm text-ink-muted">(คุณ)</span> : null}
      </div>
      <div className="min-w-0 break-words">
        <p>{email}</p>
        <p className="text-ink-muted">{phone ?? 'ไม่มีเบอร์โทร'}</p>
      </div>
      <div>
        <p>
          {USER_ROLE_TH[role]}
          {roomNumber ? ` · ห้อง ${roomNumber}` : ''}
        </p>
        <StateText user={user} />
      </div>
    </li>
  );
}

/** What is out of the ordinary. Nothing for an account that simply works. */
function StateText({ user: { isActive, hasPassword, mustChangePassword } }: { user: User }) {
  const text = !isActive
    ? 'ปิดบัญชีแล้ว'
    : !hasPassword
      ? 'ยังไม่ได้ตั้งรหัสผ่าน'
      : mustChangePassword
        ? 'รอตั้งรหัสผ่านใหม่'
        : null;
  return text ? <p className="font-semibold text-ink">{text}</p> : null;
}

function Step({
  open,
  isOwn,
  goTo,
  onDone,
  onStale,
}: {
  open: Open;
  isOwn: boolean;
  goTo: (next: Open) => void;
  onDone: (message: string) => void;
  onStale: () => void;
}) {
  if (open.step === 'new') {
    return (
      <CreateAdminDialog
        onCreated={({ fullName, email }) => onDone(`สร้างบัญชีผู้ดูแลของ ${fullName} (${email}) แล้ว`)}
      />
    );
  }
  const { user } = open;
  const { fullName } = user;
  const back = () => goTo({ step: 'view', user });
  switch (open.step) {
    case 'view':
      return <UserView user={user} isOwn={isOwn} goTo={(step) => goTo({ step, user })} />;
    case 'edit':
      return (
        <EditUserDialog
          user={user}
          isOwn={isOwn}
          onSaved={(saved) => onDone(`บันทึกบัญชีของ ${saved.fullName} แล้ว`)}
          onBack={back}
        />
      );
    case 'reset':
      return (
        <ResetPasswordDialog
          user={user}
          onReset={onStale}
          onDone={() => onDone(`รีเซ็ตรหัสผ่านของ ${fullName} แล้ว`)}
          onBack={back}
        />
      );
    case 'close':
      return (
        <ConfirmAction
          title={`ปิดบัญชีของ ${fullName}`}
          confirmLabel="ปิดบัญชี"
          closeLabel="กลับ"
          onClose={back}
          onConfirm={async () => {
            await changeUser(user, { isActive: false });
            onDone(`ปิดบัญชีของ ${fullName} แล้ว`);
          }}
        >
          <p>เจ้าของบัญชีจะเข้าสู่ระบบไม่ได้ และทุกอุปกรณ์จะออกจากระบบทันที</p>
          <p>ข้อมูลเดิมยังอยู่ครบ และเปิดบัญชีอีกครั้งได้ทุกเมื่อ</p>
        </ConfirmAction>
      );
    case 'reopen':
      return (
        <ConfirmAction
          title={`เปิดบัญชีของ ${fullName}`}
          confirmLabel="เปิดบัญชี"
          closeLabel="กลับ"
          onClose={back}
          onConfirm={async () => {
            await changeUser(user, { isActive: true });
            onDone(`เปิดบัญชีของ ${fullName} แล้ว`);
          }}
        >
          <p>เจ้าของบัญชีจะเข้าสู่ระบบด้วยรหัสผ่านเดิมได้อีกครั้ง ถ้าลืมรหัสผ่าน ให้รีเซ็ตหลังเปิดบัญชี</p>
        </ConfirmAction>
      );
  }
}

const actionClass = 'w-full justify-start';

function UserView({
  user,
  isOwn,
  goTo,
}: {
  user: User;
  isOwn: boolean;
  goTo: (step: 'edit' | 'reset' | 'close' | 'reopen') => void;
}) {
  const { fullName, email, phone, role, roomNumber, isActive } = user;
  const facts = [
    ['อีเมล', email],
    ['เบอร์โทร', phone ?? 'ไม่มี'],
    ['ประเภท', USER_ROLE_TH[role]],
    ...(role === 'RESIDENT' ? [['ห้อง', roomNumber ?? 'ไม่มีห้องตอนนี้']] : []),
  ];
  return (
    <div className="space-y-4">
      <AdminDialogTitle>{fullName}</AdminDialogTitle>
      <div className="-mt-3">
        <StateText user={user} />
      </div>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-sm">
        {facts.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-ink-muted">{label}</dt>
            <dd className="break-words text-ink">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="space-y-2">
        <Button
          type="button"
          variant="secondary"
          className={actionClass}
          onClick={() => goTo('edit')}
        >
          <Pencil aria-hidden="true" />
          แก้ไขข้อมูล
        </Button>
        {isOwn ? null : isActive ? (
          <>
            <Button
              type="button"
              variant="secondary"
              className={actionClass}
              onClick={() => goTo('reset')}
            >
              <KeyRound aria-hidden="true" />
              รีเซ็ตรหัสผ่าน
            </Button>
            {roomNumber ? null : (
              <Button
                type="button"
                variant="ghost"
                className={actionClass}
                onClick={() => goTo('close')}
              >
                <UserX aria-hidden="true" />
                ปิดบัญชี
              </Button>
            )}
          </>
        ) : (
          <Button
            type="button"
            variant="secondary"
            className={actionClass}
            onClick={() => goTo('reopen')}
          >
            <UserCheck aria-hidden="true" />
            เปิดบัญชีอีกครั้ง
          </Button>
        )}
      </div>
      {isOwn ? (
        <TipBox title="บัญชีของคุณเอง">
          <p>
            ปิดหรือรีเซ็ตบัญชีตัวเองไม่ได้ เพื่อไม่ให้เข้าหลังบ้านไม่ได้{' '}
            <Link
              href={changePasswordHref(PATH)}
              prefetch={false}
              className="font-semibold underline"
            >
              เปลี่ยนรหัสผ่านของคุณ
            </Link>
          </p>
        </TipBox>
      ) : null}
      {roomNumber && isActive && !isOwn ? (
        <p className="text-sm text-ink-muted">
          ปิดบัญชีไม่ได้ขณะที่ยังอยู่ห้อง {roomNumber} ให้เช็กเอาต์ที่หน้า{' '}
          <Link href="/admin/residents" prefetch={false} className="font-semibold underline">
            ผู้อาศัย
          </Link>{' '}
          ก่อน
        </p>
      ) : null}
    </div>
  );
}
