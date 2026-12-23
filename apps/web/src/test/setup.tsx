import '@testing-library/jest-dom/vitest';

import { cleanup } from '@testing-library/react';
import type * as NextImage from 'next/image';
import type { ImageProps } from 'next/image';
import { afterEach, vi } from 'vitest';

afterEach(() => {
  cleanup();
});

// A Next build bakes next.config's `images` options into next/image and swaps in the
// `images.loaderFile` loader. Vitest skips that build step, so render <Image> the way the server
// does, from the same options: Next's getImgProps with next.config's images and our loader, as a
// plain <img>. These are Next internals; if an upgrade moves them, this mock fails loudly.
vi.mock('next/image', async (importOriginal) => {
  const actual = await importOriginal<typeof NextImage>();
  const { getImgProps } = await import('next/dist/shared/lib/get-img-props');
  const { imageConfigDefault, prepareImageConfig } =
    await import('next/dist/shared/lib/image-config');
  const { default: nextConfig } = await import('../../next.config');
  const { default: mediaImageLoader } = await import('@/lib/image-loader');

  const imgConf = prepareImageConfig({ ...imageConfigDefault, ...nextConfig.images });

  function Image(props: ImageProps) {
    const { props: imgProps } = getImgProps(props, { defaultLoader: mediaImageLoader, imgConf });
    // eslint-disable-next-line @next/next/no-img-element -- stands in for next/image in tests
    return <img {...imgProps} alt={props.alt} />;
  }

  return { ...actual, default: Image };
});
