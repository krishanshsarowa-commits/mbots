import { lazy, type ComponentType, type LazyExoticComponent } from 'react';
import type { ModelPickerPopoverProps } from '../components/ModelPickerPopover';

export type PopoverModule = { default: ComponentType<ModelPickerPopoverProps> };
export type PopoverLoader = () => Promise<PopoverModule>;

const defaultPopoverLoader: PopoverLoader = () =>
  import('../components/ModelPickerPopover').then((m) => ({
    default: m.ModelPickerPopover,
  }));

let activePopoverLoader: PopoverLoader = defaultPopoverLoader;
let cachedLazyPopover: LazyExoticComponent<ComponentType<ModelPickerPopoverProps>> | null = null;
let cachedForRetryKey = -1;

export function getLazyModelPickerPopover(
  retryKey: number,
): LazyExoticComponent<ComponentType<ModelPickerPopoverProps>> {
  if (!cachedLazyPopover || cachedForRetryKey !== retryKey) {
    const loader = activePopoverLoader;
    cachedLazyPopover = lazy(() => loader());
    cachedForRetryKey = retryKey;
  }
  return cachedLazyPopover;
}

export function resetLazyModelPickerPopover(): void {
  cachedLazyPopover = null;
  cachedForRetryKey = -1;
}

/** Test-only helper to exercise lazy-load failures and fresh retry loaders. */
export function setModelPickerLoaderForTest(loader: PopoverLoader | null): void {
  activePopoverLoader = loader ?? defaultPopoverLoader;
  cachedLazyPopover = null;
  cachedForRetryKey = -1;
}
