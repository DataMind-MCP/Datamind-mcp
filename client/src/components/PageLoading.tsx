import { LoadingState } from './states/StateViews';

/** Shown while a route module loads. */
export function PageLoading() {
  return <LoadingState label="Loading page" />;
}
