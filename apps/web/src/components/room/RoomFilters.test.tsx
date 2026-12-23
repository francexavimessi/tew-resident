import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { type ReactNode, use, useEffect, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { PRICE_DEBOUNCE_MS, RoomFilters } from './RoomFilters';

const replace = vi.hoisted(() => vi.fn());

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace, push: vi.fn(), refresh: vi.fn() }),
}));

const TYPES = [
  { code: 'fan', name: 'พัดลม' },
  { code: 'air', name: 'แอร์' },
];

afterEach(() => {
  replace.mockReset();
  vi.useRealTimers();
});

let holdTransition: (settled: Promise<void>) => void = () => undefined;

function Navigation() {
  const [settled, setSettled] = useState<Promise<void> | null>(null);
  useEffect(() => {
    holdTransition = setSettled;
  }, []);
  if (settled) use(settled);
  return null;
}

/** One step while a navigation is pending: React then needs every act() to be awaited. */
const step = (run: () => void) =>
  act(async () => {
    run();
    await Promise.resolve();
  });

/**
 * Makes `replace` start a navigation that stays pending, as Next's does, until `settle()`. Render
 * inside `wrapper` and do each thing in a `step()`; a re-render stands for a URL that arrives.
 */
function slowNavigation() {
  let resolve: () => void = () => undefined;
  replace.mockImplementation(() => {
    const { promise, resolve: done } = Promise.withResolvers<void>();
    resolve = done;
    holdTransition(promise);
  });
  return {
    wrapper: ({ children }: { children: ReactNode }) => (
      <>
        <Navigation />
        {children}
      </>
    ),
    settle: () =>
      act(async () => {
        resolve();
        await Promise.resolve();
      }),
  };
}

describe('RoomFilters without JavaScript', () => {
  it('is a GET form to /rooms, so it works before (or without) JavaScript (AC-2, AC-34)', () => {
    render(<RoomFilters types={TYPES} filters={{}} view={null} />);
    const form = screen.getByRole('search', { name: 'ตัวกรองห้อง' });
    expect(form).toHaveAttribute('method', 'get');
    expect(form).toHaveAttribute('action', '/rooms');

    expect(screen.getByRole('combobox', { name: 'ประเภทห้อง' })).toHaveAttribute('name', 'type');
    expect(screen.getByRole('spinbutton', { name: 'ราคาต่ำสุด (บาท)' })).toHaveAttribute(
      'name',
      'min',
    );
    expect(screen.getByRole('spinbutton', { name: 'ราคาสูงสุด (บาท)' })).toHaveAttribute(
      'name',
      'max',
    );
    const available = screen.getByRole('checkbox', { name: 'เฉพาะห้องว่าง' });
    expect(available).toHaveAttribute('name', 'available');
    expect(available).toHaveAttribute('value', '1');
    expect(screen.getByRole('button', { name: 'ค้นหา' })).toHaveAttribute('type', 'submit');
  });

  it('offers every room type and "all types" first', () => {
    render(<RoomFilters types={TYPES} filters={{}} view={null} />);
    const options = screen.getAllByRole('option');
    expect(options.map((o) => [o.getAttribute('value'), o.textContent])).toEqual([
      ['', 'ทุกประเภท'],
      ['fan', 'พัดลม'],
      ['air', 'แอร์'],
    ]);
  });

  it('keeps the view and the floor chip as hidden fields', () => {
    const { container } = render(
      <RoomFilters types={TYPES} filters={{ floor: '3' }} view="plan" />,
    );
    expect(container.querySelector('input[type="hidden"][name="view"]')).toHaveValue('plan');
    expect(container.querySelector('input[type="hidden"][name="floor"]')).toHaveValue('3');
  });

  it('sends no view or floor when the URL has none', () => {
    const { container } = render(<RoomFilters types={TYPES} filters={{}} view={null} />);
    expect(container.querySelector('input[type="hidden"]')).toBeNull();
  });

  it('shows the filters of the URL', () => {
    render(
      <RoomFilters
        types={TYPES}
        filters={{ type: 'air', min: '3000', max: '5000', available: '1' }}
        view={null}
      />,
    );
    expect(screen.getByRole('combobox', { name: 'ประเภทห้อง' })).toHaveValue('air');
    expect(screen.getByRole('spinbutton', { name: 'ราคาต่ำสุด (บาท)' })).toHaveValue(3000);
    expect(screen.getByRole('spinbutton', { name: 'ราคาสูงสุด (บาท)' })).toHaveValue(5000);
    expect(screen.getByRole('checkbox', { name: 'เฉพาะห้องว่าง' })).toBeChecked();
  });
});

describe('RoomFilters with JavaScript', () => {
  it('updates the URL as soon as the type changes, keeping view and floor (AC-2)', async () => {
    const user = userEvent.setup();
    render(<RoomFilters types={TYPES} filters={{ floor: '3' }} view="plan" />);

    await user.selectOptions(screen.getByRole('combobox', { name: 'ประเภทห้อง' }), 'fan');

    expect(replace).toHaveBeenLastCalledWith('/rooms?view=plan&floor=3&type=fan', {
      scroll: false,
    });
  });

  it('turns "available only" on and off with available=1', async () => {
    const user = userEvent.setup();
    render(<RoomFilters types={TYPES} filters={{ type: 'air' }} view={null} />);
    const available = screen.getByRole('checkbox', { name: 'เฉพาะห้องว่าง' });

    await user.click(available);
    expect(replace).toHaveBeenLastCalledWith('/rooms?type=air&available=1', { scroll: false });

    await user.click(available);
    expect(replace).toHaveBeenLastCalledWith('/rooms?type=air', { scroll: false });
  });

  describe('typing a price', () => {
    beforeEach(() => {
      // Only the timers of the debounce: React schedules its work with setImmediate.
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    });

    it('waits until the visitor stops typing', () => {
      // fireEvent, not user-event: Testing Library's async wrapper waits on a real setTimeout.
      render(<RoomFilters types={TYPES} filters={{}} view={null} />);
      const min = screen.getByRole('spinbutton', { name: 'ราคาต่ำสุด (บาท)' });

      fireEvent.change(min, { target: { value: '40' } });
      act(() => {
        vi.advanceTimersByTime(PRICE_DEBOUNCE_MS - 100);
      });
      fireEvent.change(min, { target: { value: '4000' } });
      act(() => {
        vi.advanceTimersByTime(PRICE_DEBOUNCE_MS - 100);
      });
      expect(replace).not.toHaveBeenCalled();

      act(() => {
        vi.advanceTimersByTime(100);
      });
      expect(replace).toHaveBeenCalledTimes(1);
      expect(replace).toHaveBeenLastCalledWith('/rooms?min=4000', { scroll: false });
    });
  });

  it('applies at once on submit, without a page load', () => {
    render(<RoomFilters types={TYPES} filters={{ max: '5000' }} view="photos" />);
    const form = screen.getByRole('search', { name: 'ตัวกรองห้อง' });

    const submitted = fireEvent.submit(form);

    expect(submitted).toBe(false); // default prevented
    expect(replace).toHaveBeenLastCalledWith('/rooms?view=photos&max=5000', { scroll: false });
  });
});

describe('RoomFilters when the URL changes', () => {
  const min = () => screen.getByRole('spinbutton', { name: 'ราคาต่ำสุด (บาท)' });
  const max = () => screen.getByRole('spinbutton', { name: 'ราคาสูงสุด (บาท)' });
  const type = () => screen.getByRole('combobox', { name: 'ประเภทห้อง' });
  const available = () => screen.getByRole('checkbox', { name: 'เฉพาะห้องว่าง' });
  const ALL = { type: 'air', min: '3000', max: '5000', available: '1' };

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  });

  function wait(ms: number) {
    act(() => {
      vi.advanceTimersByTime(ms);
    });
  }

  it('empties the inputs when a link clears the filters, and fills them again on Back', () => {
    const { rerender } = render(<RoomFilters types={TYPES} filters={ALL} view={null} />);

    rerender(<RoomFilters types={TYPES} filters={{}} view={null} />);
    expect(type()).toHaveValue('');
    expect(min()).toHaveValue(null);
    expect(max()).toHaveValue(null);
    expect(available()).not.toBeChecked();

    // The next change does not bring an old filter back.
    fireEvent.click(available());
    expect(replace).toHaveBeenLastCalledWith('/rooms?available=1', { scroll: false });

    rerender(<RoomFilters types={TYPES} filters={ALL} view={null} />);
    expect(type()).toHaveValue('air');
    expect(min()).toHaveValue(3000);
    expect(max()).toHaveValue(5000);
    expect(available()).toBeChecked();
  });

  it('empties inputs the visitor filled in, not only the ones from the URL', () => {
    const { rerender } = render(<RoomFilters types={TYPES} filters={{}} view={null} />);
    fireEvent.change(min(), { target: { value: '3000' } });
    wait(PRICE_DEBOUNCE_MS);
    rerender(<RoomFilters types={TYPES} filters={{ min: '3000' }} view={null} />);

    rerender(<RoomFilters types={TYPES} filters={{}} view={null} />);
    expect(min()).toHaveValue(null);
  });

  it("keeps focus and newer text when the form's own URL update arrives while typing", async () => {
    const { wrapper } = slowNavigation();
    const { rerender } = render(<RoomFilters types={TYPES} filters={{}} view={null} />, {
      wrapper,
    });
    const input = min();
    act(() => input.focus());
    fireEvent.change(input, { target: { value: '40' } });
    await step(() => {
      wait(PRICE_DEBOUNCE_MS);
    });
    fireEvent.change(input, { target: { value: '4000' } });

    await step(() => {
      rerender(<RoomFilters types={TYPES} filters={{ min: '40' }} view={null} />);
    });
    expect(min()).toBe(input);
    expect(input).toHaveFocus();
    expect(input).toHaveValue(4000);

    // The newer text is still sent.
    await step(() => {
      wait(PRICE_DEBOUNCE_MS);
    });
    expect(replace).toHaveBeenLastCalledWith('/rooms?min=4000', { scroll: false });
  });

  it('keeps the text when an earlier update of its own arrives after a later one was sent', async () => {
    const { wrapper } = slowNavigation();
    const { rerender } = render(<RoomFilters types={TYPES} filters={{}} view={null} />, {
      wrapper,
    });
    for (const value of ['40', '4000']) {
      fireEvent.change(min(), { target: { value } });
      await step(() => {
        wait(PRICE_DEBOUNCE_MS);
      });
    }
    await step(() => {
      rerender(<RoomFilters types={TYPES} filters={{ min: '40' }} view={null} />);
    });
    expect(min()).toHaveValue(4000);
    await step(() => {
      rerender(<RoomFilters types={TYPES} filters={{ min: '4000' }} view={null} />);
    });
    expect(min()).toHaveValue(4000);
  });

  it('forgets updates that never arrive, so Back to such a URL fills the inputs again', async () => {
    const { wrapper, settle } = slowNavigation();
    const { rerender } = render(
      <RoomFilters types={TYPES} filters={{ available: '1' }} view={null} />,
      { wrapper },
    );
    // Off and on again before the first answer: the URL ends where it was.
    await step(() => {
      fireEvent.click(available());
    });
    await step(() => {
      fireEvent.click(available());
    });
    expect(replace.mock.calls.map(([href]) => href as string)).toEqual([
      '/rooms',
      '/rooms?available=1',
    ]);
    expect(screen.getByRole('status')).toHaveTextContent('กำลังอัปเดต…');
    await settle();
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
    expect(available()).toBeChecked();

    await step(() => {
      rerender(<RoomFilters types={TYPES} filters={{}} view={null} />);
    });
    expect(available()).not.toBeChecked();
  });

  it('forgets an update that a later one overtook, even while another is on its way', async () => {
    const { wrapper } = slowNavigation();
    const { rerender } = render(<RoomFilters types={TYPES} filters={{}} view={null} />, {
      wrapper,
    });
    for (const value of ['40', '4000', '4500']) {
      fireEvent.change(min(), { target: { value } });
      await step(() => {
        wait(PRICE_DEBOUNCE_MS);
      });
    }
    await step(() => {
      rerender(<RoomFilters types={TYPES} filters={{ min: '4000' }} view={null} />);
    });
    expect(min()).toHaveValue(4500);

    await step(() => {
      rerender(<RoomFilters types={TYPES} filters={{ min: '40' }} view={null} />);
    });
    expect(min()).toHaveValue(40);
  });

  it('does not send a typed price after a click on a link to other filters', () => {
    render(
      <>
        <RoomFilters types={TYPES} filters={{ min: '3000' }} view={null} />
        <a href="/rooms" onClick={(event) => event.preventDefault()}>
          ล้างตัวกรอง
        </a>
      </>,
    );
    fireEvent.change(min(), { target: { value: '4000' } });
    fireEvent.click(screen.getByRole('link', { name: 'ล้างตัวกรอง' }));
    wait(PRICE_DEBOUNCE_MS);
    expect(replace).not.toHaveBeenCalled();
  });

  it.each([
    ['opens a new tab', '/rooms', { ctrlKey: true }],
    ['opens the summary of a room', '/rooms/301', {}],
    ['goes to the URL already shown', '/rooms?min=3000', {}],
  ])('still sends a typed price after a click that %s', (_, href, init) => {
    render(
      <>
        <RoomFilters types={TYPES} filters={{ min: '3000' }} view={null} />
        <a href={href} onClick={(event) => event.preventDefault()}>
          ลิงก์
        </a>
      </>,
    );
    fireEvent.change(min(), { target: { value: '4000' } });
    fireEvent.click(screen.getByRole('link', { name: 'ลิงก์' }), init);
    wait(PRICE_DEBOUNCE_MS);
    expect(replace).toHaveBeenLastCalledWith('/rooms?min=4000', { scroll: false });
  });

  it('drops a price that was not sent yet when a link changes the URL', () => {
    const { rerender } = render(
      <RoomFilters types={TYPES} filters={{ min: '3000' }} view={null} />,
    );
    fireEvent.change(min(), { target: { value: '4000' } });
    rerender(<RoomFilters types={TYPES} filters={{}} view={null} />);
    wait(PRICE_DEBOUNCE_MS);
    expect(min()).toHaveValue(null);
    expect(replace).not.toHaveBeenCalled();
  });
});

describe('RoomFilters errors', () => {
  it("shows the API's Thai message next to its field and links them", () => {
    render(
      <RoomFilters
        types={TYPES}
        filters={{ min: 'abc' }}
        view={null}
        errors={{ min: 'ราคาต้องเป็นจำนวนเต็มบาท ไม่เกิน 21,474,836 บาท' }}
      />,
    );
    const min = screen.getByRole('spinbutton', { name: 'ราคาต่ำสุด (บาท)' });
    expect(min).toHaveAttribute('aria-invalid', 'true');
    expect(min).toHaveAccessibleDescription('ราคาต้องเป็นจำนวนเต็มบาท ไม่เกิน 21,474,836 บาท');
    expect(screen.getByRole('spinbutton', { name: 'ราคาสูงสุด (บาท)' })).not.toHaveAttribute(
      'aria-invalid',
    );
  });

  it('shows an error that has no field of its own, such as a bad floor', () => {
    render(
      <RoomFilters
        types={TYPES}
        filters={{ floor: 'x' }}
        view={null}
        errors={{ floor: 'ชั้นต้องเป็นตัวเลข' }}
      />,
    );
    expect(screen.getByText('ชั้นต้องเป็นตัวเลข')).toBeVisible();
  });
});
