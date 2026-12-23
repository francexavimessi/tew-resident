import { Lightbulb } from 'lucide-react';

const TIPS = [
  'ถ่ายตอนกลางวัน เปิดม่านและเปิดไฟทุกดวง',
  'ถือกล้องแนวนอน ยืนที่มุมห้องหรือประตู ให้เห็นห้องกว้างที่สุด',
  'เก็บของและจัดเตียงให้เรียบร้อยก่อนถ่าย',
  'ถ่ายให้ครบทั้งห้อง ห้องน้ำ วิวจากหน้าต่าง และส่วนกลาง',
  'เลือกรูปที่เห็นทั้งห้องเป็นรูปปก เพราะเป็นรูปแรกที่คนเห็น',
  'อย่าให้ติดคน เอกสาร หรือของส่วนตัวของผู้อาศัย',
];

/** How to take pictures that let a room (spec §7). Closed at first: it is read once. */
export function PhotoTips() {
  return (
    <details className="rounded-xl border border-tip-line bg-tip-bg px-3 text-sm text-tip-ink">
      <summary className="flex min-h-11 cursor-pointer items-center gap-2 font-semibold">
        <Lightbulb aria-hidden="true" className="size-4 shrink-0" />
        เคล็ดลับถ่ายรูปห้อง
      </summary>
      <ul className="list-disc space-y-1 pb-3 pl-9">
        {TIPS.map((tip) => (
          <li key={tip}>{tip}</li>
        ))}
      </ul>
    </details>
  );
}
