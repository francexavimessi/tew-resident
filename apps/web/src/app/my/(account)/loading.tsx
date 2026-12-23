import { LoadingState } from '@/components/states/LoadingState';

/** While a link inside these pages loads. The layout's guard comes first, so 403 stays a 403. */
export default function Loading() {
  return <LoadingState className="mx-auto w-full max-w-xl px-4 py-8" />;
}
