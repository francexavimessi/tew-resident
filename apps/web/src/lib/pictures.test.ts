import { MAX_UPLOAD_BYTES } from '@tew-resident/shared/upload-limits';
import { describe, expect, it, vi } from 'vitest';

import { makePicture } from '@/test/admin-fixtures';

import { pictureProblem, slipProblem } from './pictures';

const text = (value: string) => [...new TextEncoder().encode(value)];
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13];
const WEBP = [...text('RIFF'), 1, 2, 3, 4, ...text('WEBP')];
const ftyp = (brand: string) => [0, 0, 0, 24, ...text(`ftyp${brand}`)];

function sized(bytes: number): File {
  const file = makePicture();
  Object.defineProperty(file, 'size', { value: bytes });
  return file;
}

describe('pictureProblem', () => {
  it.each([
    ['a JPEG', makePicture()],
    ['a PNG', makePicture('a.png', PNG)],
    ['a WebP', makePicture('a.webp', WEBP)],
    ['a JPEG with a wrong name', makePicture('a.heic')],
    ['a file of exactly the limit', sized(MAX_UPLOAD_BYTES)],
  ])('accepts %s', async (_, file) => {
    expect(await pictureProblem(file)).toBeNull();
  });

  it('says how large a file that is too large is, and what to do', async () => {
    const problem = await pictureProblem(sized(MAX_UPLOAD_BYTES + 1));
    expect(problem).toMatch(/5\.1 MB/);
    expect(problem).toMatch(/ไม่เกิน 5 MB/);
    expect(problem).toMatch(/ย่อรูป/);
  });

  it.each(['heic', 'heix', 'mif1', 'hevc'])(
    'knows a picture of an iPhone (%s) by its content, whatever it is called',
    async (brand) => {
      const problem = await pictureProblem(makePicture('a.jpg', ftyp(brand)));
      expect(problem).toMatch(/HEIC/);
      expect(problem).toMatch(/JPG/);
    },
  );

  it.each([
    ['a GIF', text('GIF89a......')],
    ['a PDF', text('%PDF-1.7....')],
    ['an SVG', text('<svg xmlns=".')],
    ['an AVIF', ftyp('avif')],
  ])('refuses %s', async (_, bytes) => {
    expect(await pictureProblem(makePicture('a.jpg', bytes))).toMatch(/JPG, PNG หรือ WebP/);
  });

  it('refuses a file that is empty or cannot be read', async () => {
    expect(await pictureProblem(makePicture('a.jpg', []))).toMatch(/เปิดไฟล์/);
    const gone = makePicture();
    vi.spyOn(gone, 'slice').mockImplementation(() => {
      throw new DOMException('gone', 'NotReadableError');
    });
    expect(await pictureProblem(gone)).toMatch(/เปิดไฟล์/);
  });
});

describe('slipProblem', () => {
  const PDF = makePicture('slip.pdf', text('%PDF-1.7 abc'));

  it('accepts a PDF, which a picture field does not', async () => {
    expect(await slipProblem(PDF)).toBeNull();
    expect(await pictureProblem(PDF)).toMatch(/ใช้ได้เฉพาะรูป/);
  });

  it('accepts pictures, by their content', async () => {
    expect(await slipProblem(makePicture())).toBeNull();
    expect(await slipProblem(makePicture('a.pdf', text('GIF89a......')))).toMatch(/หรือไฟล์ PDF/);
  });

  it('has the same limit of 5 MB', async () => {
    expect(await slipProblem(sized(MAX_UPLOAD_BYTES))).toBeNull();
    expect(await slipProblem(sized(MAX_UPLOAD_BYTES + 1))).toMatch(/5\.1 MB/);
  });
});
