/** Give the page's <main> this id (and tabIndex={-1}) so the skip link can move focus to it. */
export const MAIN_CONTENT_ID = 'main-content';

/** First focusable element of a layout: lets keyboard users jump past the header. */
export function SkipLink() {
  return (
    <a
      href={`#${MAIN_CONTENT_ID}`}
      className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-lg focus:bg-primary focus:px-4 focus:py-2 focus:font-semibold focus:text-white"
    >
      ข้ามไปยังเนื้อหาหลัก
    </a>
  );
}
