import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '@/lib/api/error';

import { saveSection } from './save-section';

interface Saved {
  name: string;
  phone: string | null;
  hours: { from: string }[];
}
const BASE: Saved = { name: 'เดิม', phone: '1', hours: [{ from: '10:00' }] };

const read = vi.fn<() => Promise<Saved>>();
const write = vi.fn<(changes: Partial<Saved>) => Promise<Saved>>();
const save = (values: Partial<Saved>) =>
  saveSection<Partial<Saved>, Saved>({ values, base: BASE, read, write });
const lost = () => new ApiError(0, 'NETWORK', 'x');

beforeEach(() => {
  read.mockReset().mockResolvedValue(BASE);
  write.mockReset().mockImplementation((changes) => Promise.resolve({ ...BASE, ...changes }));
});

describe('saveSection', () => {
  it('sends only what was changed, so that nothing else is overwritten', async () => {
    expect(await save({ name: 'ใหม่', phone: '1' })).toEqual({
      kind: 'saved',
      saved: { ...BASE, name: 'ใหม่' },
    });
    expect(write).toHaveBeenCalledExactlyOnceWith({ name: 'ใหม่' });
  });

  it('sends nothing when nothing was changed', async () => {
    expect(await save({ ...BASE, hours: [{ from: '10:00' }] })).toEqual({ kind: 'unchanged' });
    expect(read).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
  });

  it('stops when somebody else has changed the same field meanwhile', async () => {
    const now = { ...BASE, name: 'ของอีกคน' };
    read.mockResolvedValue(now);
    expect(await save({ name: 'ใหม่' })).toEqual({ kind: 'conflict', now, names: ['name'] });
    expect(write).not.toHaveBeenCalled();
  });

  it('notices a list that somebody else has changed', async () => {
    read.mockResolvedValue({ ...BASE, hours: [{ from: '09:00' }] });
    expect(await save({ hours: [{ from: '11:00' }] })).toMatchObject({
      kind: 'conflict',
      names: ['hours'],
    });
  });

  it('does not mind a change of another field', async () => {
    read.mockResolvedValue({ ...BASE, phone: '2' });
    expect(await save({ name: 'ใหม่', phone: '1' })).toMatchObject({ kind: 'saved' });
    expect(write).toHaveBeenCalledExactlyOnceWith({ name: 'ใหม่' });
  });

  it('is done when somebody else has saved the very same', async () => {
    const now = { ...BASE, name: 'ใหม่' };
    read.mockResolvedValue(now);
    expect(await save({ name: 'ใหม่' })).toEqual({ kind: 'saved', saved: now });
    expect(write).not.toHaveBeenCalled();
  });

  it('without an answer reads again, and never sends twice', async () => {
    write.mockRejectedValue(lost());
    read.mockResolvedValueOnce(BASE).mockResolvedValueOnce({ ...BASE, name: 'ใหม่' });
    expect(await save({ name: 'ใหม่' })).toMatchObject({ kind: 'saved' });
    expect(write).toHaveBeenCalledOnce();
  });

  it('says that it was not saved when it is not there', async () => {
    write.mockRejectedValue(lost());
    await expect(save({ name: 'ใหม่' })).rejects.toThrow('ยังไม่ได้บันทึก');
    expect(write).toHaveBeenCalledOnce();
  });
});
