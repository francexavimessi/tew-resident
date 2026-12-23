import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { makeRoomDetail } from '@/test/room-detail-fixtures';

import { GalleryLightbox } from './GalleryLightbox';
import { RoomGallery } from './RoomGallery';

const { gallery } = makeRoomDetail();

function Gallery() {
  return (
    <GalleryLightbox items={gallery}>
      <RoomGallery roomNumber="301" items={gallery} />
    </GalleryLightbox>
  );
}

function photoLink(index: number) {
  return screen.getAllByRole('link').find((a) => a.dataset.galleryIndex === String(index))!;
}

// jsdom cannot navigate: stop link clicks at the window, after the app has seen them.
let lastClickPrevented: boolean | undefined;
function recordClick(event: MouseEvent) {
  lastClickPrevented = event.defaultPrevented;
  event.preventDefault();
}
beforeEach(() => {
  lastClickPrevented = undefined;
  window.addEventListener('click', recordClick);
});
afterEach(() => {
  window.removeEventListener('click', recordClick);
});

describe('GalleryLightbox', () => {
  it('leaves the server HTML as plain links to the full-size pictures', () => {
    const html = renderToString(<Gallery />);
    expect(html).toContain(`href="${gallery[0]?.src}/w1600"`);
    expect(html).not.toContain('role="dialog"');
  });

  it('opens the tapped picture full screen instead of following the link', async () => {
    const user = userEvent.setup();
    render(<Gallery />);

    await user.click(photoLink(1));

    expect(lastClickPrevented).toBe(true);
    const viewer = screen.getByRole('dialog', { name: 'รูปที่ 2 จาก 5' });
    expect(within(viewer).getByRole('img', { name: gallery[1]?.alt })).toBeVisible();
    expect(viewer).toHaveTextContent('2 / 5');
  });

  it('moves with the arrow keys and the previous/next buttons, wrapping at the ends', async () => {
    const user = userEvent.setup();
    render(<Gallery />);
    await user.click(photoLink(4));
    expect(screen.getByRole('dialog', { name: 'รูปที่ 5 จาก 5' })).toBeVisible();

    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('dialog', { name: 'รูปที่ 1 จาก 5' })).toBeVisible();
    await user.keyboard('{ArrowLeft}');
    expect(screen.getByRole('dialog', { name: 'รูปที่ 5 จาก 5' })).toBeVisible();

    await user.click(screen.getByRole('button', { name: 'รูปก่อนหน้า' }));
    expect(screen.getByRole('dialog', { name: 'รูปที่ 4 จาก 5' })).toBeVisible();
    expect(screen.getByRole('img', { name: gallery[3]?.alt })).toBeVisible();
    expect(screen.getByRole('dialog')).toHaveTextContent('วิวสวน');
    await user.click(screen.getByRole('button', { name: 'รูปถัดไป' }));
    expect(screen.getByRole('dialog', { name: 'รูปที่ 5 จาก 5' })).toBeVisible();
  });

  it('closes with Escape and gives focus back to the picture that was tapped', async () => {
    const user = userEvent.setup();
    render(<Gallery />);
    const link = photoLink(2);

    await user.click(link);
    await user.keyboard('{ArrowRight}');
    await user.keyboard('{Escape}');

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(link).toHaveFocus();
  });

  it('keeps focus inside the viewer and closes with its close button', async () => {
    const user = userEvent.setup();
    render(<Gallery />);
    await user.click(photoLink(0));
    const viewer = screen.getByRole('dialog');

    for (let i = 0; i < 6; i += 1) {
      await user.tab();
      expect(viewer).toContainElement(document.activeElement as HTMLElement);
    }
    await user.click(within(viewer).getByRole('button', { name: 'ปิด' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(photoLink(0)).toHaveFocus();
  });

  it('lets a ctrl-click open the picture in a new tab as usual', () => {
    render(<Gallery />);
    fireEvent.click(photoLink(0), { ctrlKey: true });
    expect(lastClickPrevented).toBe(false);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('opens before a link handler of its own could navigate', async () => {
    let navigated = false;
    const user = userEvent.setup();
    render(
      <GalleryLightbox items={gallery}>
        <a
          href={`${gallery[0]?.src}/w1600`}
          data-gallery-index="0"
          onClick={(event) => {
            if (event.defaultPrevented) return;
            event.preventDefault();
            navigated = true;
          }}
        >
          รูป
        </a>
      </GalleryLightbox>,
    );
    await user.click(screen.getByRole('link', { name: 'รูป' }));
    expect(navigated).toBe(false);
    expect(screen.getByRole('dialog', { name: 'รูปที่ 1 จาก 5' })).toBeVisible();
  });
});
