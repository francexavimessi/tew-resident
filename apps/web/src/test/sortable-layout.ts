import { vi } from 'vitest';

/**
 * jsdom has no layout: gives the items of every list a place, one below the other, so that
 * @dnd-kit can tell which is above which. Undone by vi.restoreAllMocks().
 */
export function layOutLists(): void {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const item = this.closest('li');
    const index = item?.parentElement ? [...item.parentElement.children].indexOf(item) : 0;
    return new DOMRect(0, index * 100, 300, 90);
  });
}
