import { isAdminPageReady } from '@/lib/admin-pages';

/** In place of the choices of a list that has nothing in it yet. The list is kept in /admin/settings (T33). */
export function EmptyCatalogNote({ legend, what }: { legend: string; what: string }) {
  return (
    <div className="text-sm">
      <p className="font-semibold text-ink">{legend}</p>
      <p className="text-ink-muted">
        ยังไม่มีรายการ{what}ให้เลือก ข้ามไปก่อนได้{' '}
        {isAdminPageReady('/admin/settings')
          ? 'เพิ่มรายการได้ที่หน้าตั้งค่า'
          : 'หน้าสำหรับเพิ่มรายการจะเปิดใช้เร็ว ๆ นี้ แล้วค่อยกลับมาเลือก'}
      </p>
    </div>
  );
}
