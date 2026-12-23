import { MapPin, TriangleAlert } from 'lucide-react';
import type { Metadata } from 'next';
import type { ReactNode } from 'react';

import { ContactButtons } from '@/components/contact/ContactButtons';
import { TipBox } from '@/components/ui/TipBox';
import { getSite } from '@/lib/api/server';
import { formatAddress, lineUrl } from '@/lib/contact';
import { privacyMetadata } from '@/lib/seo/metadata';

export async function generateMetadata(): Promise<Metadata> {
  return privacyMetadata(await getSite().catch(() => null));
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="space-y-3">
      <h2 id={id} className="text-xl font-semibold text-ink">
        {title}
      </h2>
      {children}
    </section>
  );
}

function List({ children }: { children: ReactNode }) {
  return (
    <ul role="list" className="list-disc space-y-1.5 pl-6 marker:text-ink-muted">
      {children}
    </ul>
  );
}

/**
 * /privacy, the PDPA notice (spec §6). DRAFT: the wording, the retention periods and the
 * processors are open question Q9 and must be confirmed before go-live (T34), so the page says it
 * is a draft before anything else. The dorm's name and contacts come from the settings (AC-31).
 */
export default async function PrivacyPage() {
  const site = await getSite().catch(() => null);
  const name = site?.name || 'หอพัก';
  const address = site ? formatAddress(site.address) : null;
  const line = lineUrl(site?.lineId);
  const hasContact = Boolean(site?.phone || line || address);

  return (
    <article className="mx-auto w-full max-w-3xl space-y-8 px-4 py-8 text-ink">
      <header className="space-y-4">
        <h1 className="text-2xl font-semibold md:text-[28px]">
          ประกาศความเป็นส่วนตัว
          <span className="mt-1 block text-lg font-normal text-ink-muted">{name}</span>
        </h1>
        <div role="note">
          <TipBox title="ร่าง — รอยืนยันข้อความ" icon={TriangleAlert} className="text-base">
            <p>
              ข้อความในหน้านี้เป็นฉบับร่าง ยังไม่ใช่ประกาศความเป็นส่วนตัวฉบับจริง หอพักจะยืนยันข้อความก่อนเปิดใช้งานจริง
            </p>
          </TipBox>
        </div>
        <p>
          {name} ให้ความสำคัญกับข้อมูลส่วนบุคคลของผู้เข้าชมเว็บไซต์ ผู้จอง และผู้เช่า ตามพระราชบัญญัติคุ้มครองข้อมูลส่วนบุคคล
          พ.ศ. 2562 (PDPA) หน้านี้อธิบายว่าเราเก็บข้อมูลอะไร เก็บเพื่ออะไร เก็บนานเท่าไร และติดต่อเราได้อย่างไร
        </p>
      </header>

      <Section id="privacy-collected" title="ข้อมูลที่เราเก็บ">
        <p>
          เราเก็บข้อมูลที่คุณกรอกเมื่อจองห้องหรือค้นหาการจอง และไม่ใช้คุกกี้เพื่อโฆษณาหรือติดตามการใช้งาน
          เซิร์ฟเวอร์บันทึกข้อมูลทางเทคนิคของการเข้าใช้งาน เช่น หมายเลข IP เวลา และหน้าที่เปิด
        </p>
        <p>
          ระหว่างกรอกแบบฟอร์ม เบราว์เซอร์ของคุณจำข้อมูลที่กรอกไว้ในเครื่องไม่เกิน 2 ชั่วโมง
          เพื่อให้ทำต่อได้ถ้าหน้าถูกโหลดใหม่ และลบเมื่อจองเสร็จ
        </p>
        <p>ข้อมูลที่กรอกในแบบฟอร์ม ได้แก่</p>
        <List>
          <li>ชื่อ-นามสกุล</li>
          <li>เบอร์โทรศัพท์</li>
          <li>อีเมล</li>
          <li>สลิปการโอนเงินมัดจำ (ถ้าแนบ)</li>
          <li>ห้องที่สนใจ วันที่ต้องการเข้าอยู่ หรือวันเวลานัดดูห้อง</li>
        </List>
      </Section>

      <Section id="privacy-purpose" title="เหตุผลที่เก็บข้อมูล">
        <List>
          <li>ยืนยันการจองและการนัดดูห้อง และติดต่อกลับเรื่องห้องที่คุณขอ</li>
          <li>ยืนยันอีเมลของผู้จอง และส่งรหัสหรือลิงก์สำหรับตรวจสอบการจอง</li>
          <li>ตรวจสอบการโอนเงินมัดจำจากสลิป</li>
          <li>ป้องกันการจองเล่นและการใช้งานที่ผิดปกติ</li>
          <li>ทำสัญญาเช่าและดูแลผู้เช่าเมื่อเข้าพัก</li>
          <li>ดูแลความปลอดภัยและแก้ไขปัญหาของระบบ (ข้อมูลทางเทคนิค)</li>
        </List>
      </Section>

      <Section id="privacy-retention" title="ระยะเวลาที่เก็บข้อมูล">
        <p>
          ระยะเวลาเก็บข้อมูลแต่ละประเภท เช่น ข้อมูลการจองและนัดดูห้อง สลิปการโอนเงิน และข้อมูลผู้เช่าเก่า
          จะกำหนดก่อนเปิดใช้งานจริง
        </p>
      </Section>

      <Section id="privacy-sharing" title="การเปิดเผยข้อมูล">
        <List>
          <li>หน้าเว็บที่ทุกคนเปิดได้ไม่แสดงชื่อ เบอร์โทรศัพท์ อีเมล หรือสลิปของผู้จองและผู้เช่า</li>
          <li>เราไม่ขายข้อมูลส่วนบุคคล และไม่ให้ผู้อื่นนำไปใช้ทางการตลาด</li>
          <li>
            เมื่อเปิดจองออนไลน์ ผู้ให้บริการส่งอีเมล และ Cloudflare Turnstile (ระบบตรวจว่าไม่ใช่บอท)
            จะประมวลผลข้อมูลบางส่วนแทนเรา ชื่อผู้ให้บริการจะระบุไว้ก่อนเปิดใช้งานจริง
          </li>
        </List>
      </Section>

      <Section id="privacy-contact" title="สิทธิของคุณและช่องทางติดต่อ">
        <p>
          คุณขอดู ขอสำเนา ขอแก้ไข ขอลบ หรือคัดค้านการใช้ข้อมูลส่วนบุคคลของคุณได้
          {hasContact ? ` โดยติดต่อ${name}ทางช่องทางด้านล่าง` : ' โดยติดต่อหอพักโดยตรงที่สำนักงานหอพัก'}
        </p>
        {address ? (
          <p className="flex items-start gap-2">
            <MapPin aria-hidden="true" className="mt-1 size-4 shrink-0 text-primary" />
            <span>{address}</span>
          </p>
        ) : null}
        <ContactButtons phone={site?.phone ?? null} lineUrl={line} lineId={site?.lineId} />
      </Section>
    </article>
  );
}
