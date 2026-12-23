import { LoadingState } from '@/components/states/LoadingState';

/** While a link inside the back office loads. The layout's guard comes first, so 403 stays a 403. */
export default function Loading() {
  return <LoadingState />;
}
