export const MENU_HOVER_CLOSE_DELAY_MS = 350;

export interface ContainsTarget {
  contains(node: unknown): boolean;
}

export interface OutsidePointerRefs {
  menu: ContainsTarget | null | undefined;
  toggleButton: ContainsTarget | null | undefined;
  backdrop: ContainsTarget | null | undefined;
}

export interface HoverCloseTimers {
  setTimeout: typeof setTimeout;
  clearTimeout: typeof clearTimeout;
}

export interface HoverCloseController {
  schedule: () => void;
  cancel: () => void;
  isPending: () => boolean;
}

export function isTargetWithin(
  target: unknown,
  containers: ReadonlyArray<ContainsTarget | null | undefined>,
): boolean {
  if (!target) return false;
  return containers.some((container) => Boolean(container?.contains(target)));
}

/**
 * Only schedule hover-leave auto-close for mouse pointers when the pointer
 * actually exits all safe navigation containers (TopBar + MegaMenu).
 * Touch and pen pointers never trigger hover-leave auto-close so mobile
 * interactions stay predictable.
 */
export function shouldScheduleHoverClose(
  pointerType: string | undefined,
  relatedTarget: unknown,
  safeContainers: ReadonlyArray<ContainsTarget | null | undefined>,
): boolean {
  if (pointerType !== 'mouse') return false;
  if (isTargetWithin(relatedTarget, safeContainers)) return false;
  return true;
}

/**
 * Determine whether a document pointerdown event should immediately close the
 * menu. Backdrop hits return false so the backdrop's own click handler closes
 * the menu cleanly without click-through onto page content beneath it.
 */
export function shouldCloseOnOutsidePointerDown(
  target: unknown,
  refs: OutsidePointerRefs,
): boolean {
  if (!target) return false;
  if (refs.backdrop?.contains(target)) return false;
  if (refs.menu?.contains(target)) return false;
  if (refs.toggleButton?.contains(target)) return false;
  return true;
}

/**
 * Close the menu when keyboard focus moves outside all safe navigation
 * containers (TopBar + MegaMenu).
 */
export function shouldCloseOnFocusIn(
  target: unknown,
  safeContainers: ReadonlyArray<ContainsTarget | null | undefined>,
): boolean {
  if (!target) return false;
  return !isTargetWithin(target, safeContainers);
}

export function createHoverCloseController(
  onClose: () => void,
  delayMs: number = MENU_HOVER_CLOSE_DELAY_MS,
  timers: HoverCloseTimers = {
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
  },
): HoverCloseController {
  let timerId: ReturnType<typeof setTimeout> | null = null;

  const cancel = () => {
    if (timerId !== null) {
      timers.clearTimeout(timerId);
      timerId = null;
    }
  };

  const schedule = () => {
    cancel();
    timerId = timers.setTimeout(() => {
      timerId = null;
      onClose();
    }, delayMs);
  };

  const isPending = () => timerId !== null;

  return { schedule, cancel, isPending };
}
