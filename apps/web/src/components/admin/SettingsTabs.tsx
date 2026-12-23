'use client';

import type {
  Amenity,
  MoveInFeeItem,
  NearbyPlace,
  RoomTag,
} from '@tew-resident/shared/schemas/catalog';
import type { RoomType } from '@tew-resident/shared/schemas/room-types';
import type { Settings } from '@tew-resident/shared/schemas/settings';
import type { AdminVisitSchedule } from '@tew-resident/shared/schemas/visits';
import { useSearchParams } from 'next/navigation';
import { type MouseEvent, type ReactNode, useEffect, useId, useRef } from 'react';

import { useRefreshOnReturn } from '@/lib/use-refresh-on-return';
import { cn } from '@/lib/utils';

import { AmenitiesEditor } from './AmenitiesEditor';
import { AntiSpamSettingsForm } from './AntiSpamSettingsForm';
import { BillingSettingsForm } from './BillingSettingsForm';
import { BookingSettingsForm } from './BookingSettingsForm';
import { DormProfileForm } from './DormProfileForm';
import { HeroImagesManager } from './HeroImagesManager';
import { MoveInFeesEditor } from './MoveInFeesEditor';
import { NearbyPlacesEditor } from './NearbyPlacesEditor';
import { NotificationSettingsForm } from './NotificationSettingsForm';
import { PaymentSettingsForm } from './PaymentSettingsForm';
import { SettingPicture } from './SettingPicture';
import { SettingsProvider, SettingsTabProvider } from './settings-state';
import { TagsEditor } from './TagsEditor';
import { VisitScheduleForm } from './VisitScheduleForm';

export interface SettingsTabsProps {
  settings: Settings;
  schedule: AdminVisitSchedule;
  places: readonly NearbyPlace[];
  fees: readonly MoveInFeeItem[];
  tags: readonly RoomTag[];
  amenities: readonly Amenity[];
  roomTypes: readonly RoomType[];
  /** The clock of the server when the page was made. */
  serverNow: number;
}

interface Tab {
  /** `?tab=` */
  id: string;
  label: string;
  intro: string;
  content: (props: SettingsTabsProps) => ReactNode;
}

export const SETTINGS_TABS: readonly [Tab, ...Tab[]] = [
  {
    id: 'dorm',
    label: 'ข้อมูลหอ',
    intro: 'ชื่อ ที่อยู่ ช่องทางติดต่อ และรูปที่คนทั่วไปเห็นบนเว็บ',
    content: () => (
      <>
        <DormProfileForm />
        <Part title="โลโก้">
          <SettingPicture kind="logo" />
        </Part>
        <Part title="รูปหอพัก">
          <HeroImagesManager />
        </Part>
      </>
    ),
  },
  {
    id: 'places',
    label: 'สถานที่ใกล้เคียง',
    intro: 'แสดงในหน้าแรกและหน้าห้อง เรียงจากบนลงล่าง',
    content: ({ places }) => <NearbyPlacesEditor places={places} />,
  },
  {
    id: 'fees',
    label: 'ค่าแรกเข้า',
    intro: 'เงินที่จ่ายครั้งเดียววันย้ายเข้า นอกจากเงินประกันและค่าเช่าเดือนแรก หน้าห้องรวมยอดให้เอง',
    content: ({ fees, roomTypes }) => <MoveInFeesEditor fees={fees} roomTypes={roomTypes} />,
  },
  {
    id: 'tags',
    label: 'จุดเด่น',
    intro: 'คำสั้น ๆ ที่เลือกให้แต่ละห้อง แสดงบนการ์ดห้อง',
    content: ({ tags }) => <TagsEditor tags={tags} />,
  },
  {
    id: 'amenities',
    label: 'สิ่งอำนวยความสะดวก',
    intro: 'รายการให้เลือกใส่ในประเภทห้องหรือในแต่ละห้อง',
    content: ({ amenities, roomTypes }) => (
      <AmenitiesEditor amenities={amenities} roomTypes={roomTypes} />
    ),
  },
  {
    id: 'booking',
    label: 'การจอง',
    intro: 'กันห้องไว้นานเท่าไร ต้องแนบสลิปหรือไม่ และป้องกันการจองเล่น',
    content: () => (
      <>
        <BookingSettingsForm />
        <Part title="กันจองเล่น">
          <AntiSpamSettingsForm />
        </Part>
      </>
    ),
  },
  {
    id: 'visits',
    label: 'ตารางรับนัด',
    intro: 'วันและเวลาที่ลูกค้านัดมาดูห้องได้',
    content: ({ schedule, serverNow }) => (
      <VisitScheduleForm schedule={schedule} serverNow={serverNow} />
    ),
  },
  {
    id: 'payment',
    label: 'การรับชำระ',
    intro: 'บัญชีที่ลูกค้าโอนเงินมา ตรวจให้ถูกทุกตัวก่อนบันทึก',
    content: () => (
      <>
        <PaymentSettingsForm />
        <Part title="รูป QR รับโอน">
          <SettingPicture kind="qr" />
        </Part>
      </>
    ),
  },
  {
    id: 'bills',
    label: 'บิล',
    intro: 'ราคาต่อหน่วยของน้ำและไฟ และวันของบิลแต่ละเดือน',
    content: () => <BillingSettingsForm />,
  },
  {
    id: 'notifications',
    label: 'การแจ้งเตือน',
    intro: 'อีเมลที่ระบบใช้บอกหอพักเมื่อมีเรื่องใหม่',
    content: () => <NotificationSettingsForm />,
  },
];

function Part({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="space-y-3 border-t border-line pt-6">
      <h3 id={id} className="text-lg font-semibold text-ink">
        {title}
      </h3>
      {children}
    </section>
  );
}

/**
 * /admin/settings: one subject at a time, as `?tab=`. All of them stay on the page, so that what is
 * typed in one is still there after a look at another.
 */
export function SettingsTabs(props: SettingsTabsProps) {
  const wanted = useSearchParams().get('tab');
  const current = SETTINGS_TABS.find(({ id }) => id === wanted) ?? SETTINGS_TABS[0];
  const heading = useRef<HTMLHeadingElement>(null);
  const shown = useRef(current.id);
  useEffect(() => {
    if (shown.current === current.id) return;
    shown.current = current.id;
    heading.current?.focus();
  }, [current.id]);
  useRefreshOnReturn();

  function open(event: MouseEvent, href: string) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    // Next follows it without asking the server for the page again.
    if (window.location.pathname + window.location.search !== href) {
      window.history.pushState(null, '', href);
    }
  }

  return (
    <SettingsProvider settings={props.settings}>
      {(unsaved) => (
        <>
          <h1 className="mb-4 text-2xl font-semibold text-ink">ตั้งค่า</h1>
          <nav aria-label="หมวดการตั้งค่า" className="mb-6">
            <ul role="list" className="flex flex-wrap gap-2">
              {SETTINGS_TABS.map(({ id, label }) => {
                const href = `/admin/settings?tab=${id}`;
                return (
                  <li key={id}>
                    <a
                      href={href}
                      aria-current={id === current.id ? 'page' : undefined}
                      onClick={(event) => open(event, href)}
                      className={cn(
                        'inline-flex min-h-11 items-center rounded-full border px-3.5 text-sm font-semibold',
                        id === current.id
                          ? 'border-primary bg-primary text-white'
                          : 'border-control-border bg-surface text-ink hover:bg-primary-tint',
                      )}
                    >
                      {label}
                      {unsaved.has(id) ? (
                        <>
                          <span
                            aria-hidden="true"
                            className="ml-2 size-2.5 rounded-full border border-white bg-cta"
                          />
                          <span className="sr-only"> (ยังไม่ได้บันทึก)</span>
                        </>
                      ) : null}
                    </a>
                  </li>
                );
              })}
            </ul>
          </nav>
          {SETTINGS_TABS.map(({ id, label, intro, content }) => (
            <SettingsTabProvider key={id} value={id}>
              <section
                hidden={id !== current.id}
                aria-label={label}
                className="max-w-3xl space-y-6"
              >
                <div>
                  <h2
                    ref={id === current.id ? heading : undefined}
                    tabIndex={-1}
                    className="text-xl font-semibold text-ink outline-none"
                  >
                    {label}
                  </h2>
                  <p className="text-sm text-ink-muted">{intro}</p>
                </div>
                {content(props)}
              </section>
            </SettingsTabProvider>
          ))}
        </>
      )}
    </SettingsProvider>
  );
}
