import type { VoiceScrollAction } from '../types/pos';

function isElementVisible(el: HTMLElement): boolean {
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) {
    return false;
  }
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

function isVerticallyScrollable(el: HTMLElement): boolean {
  const style = window.getComputedStyle(el);
  const oy = style.overflowY;
  if (oy !== 'auto' && oy !== 'scroll' && oy !== 'overlay') return false;
  return el.scrollHeight > el.clientHeight + 8;
}

function canScrollInDirection(el: HTMLElement, direction: VoiceScrollAction['direction']): boolean {
  const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
  if (maxScroll <= 8) return false;
  if (direction === 'down' || direction === 'bottom') {
    return el.scrollTop < maxScroll - 4;
  }
  return el.scrollTop > 4;
}

function getPageScroller(): HTMLElement | null {
  const scroller = document.scrollingElement as HTMLElement | null;
  if (scroller && scroller.scrollHeight > scroller.clientHeight + 8) {
    return scroller;
  }
  return scroller;
}

function findTopmostOverlayScroller(direction: VoiceScrollAction['direction']): HTMLElement | null {
  const all = Array.from(document.querySelectorAll<HTMLElement>('div, section, main, article'));
  let best: { el: HTMLElement; z: number; area: number } | null = null;

  for (const el of all) {
    // Skip the compact floating voice popover unless explicitly targeted
    if (el.closest('[data-voice-popover="true"]')) continue;
    if (el.closest('[data-voice-fullscreen="true"]')) continue;
    if (!isElementVisible(el)) continue;

    const style = window.getComputedStyle(el);
    if (style.position !== 'fixed') continue;
    const z = Number.parseInt(style.zIndex, 10) || 0;
    if (z < 30) continue;

    // Candidate overlay root: either itself is scrollable, or contains a large scrollable child
    const candidates: HTMLElement[] = [];
    if (isVerticallyScrollable(el)) {
      candidates.push(el);
    }
    const inner = Array.from(el.querySelectorAll<HTMLElement>('*'));
    for (const child of inner) {
      if (isElementVisible(child) && isVerticallyScrollable(child)) {
        candidates.push(child);
      }
    }
    if (candidates.length === 0) continue;

    // Prefer a candidate that still has room to scroll in the requested direction;
    // otherwise take the largest scrollable container in that topmost overlay.
    const withRoom = candidates.filter((c) => canScrollInDirection(c, direction));
    const pool = withRoom.length > 0 ? withRoom : candidates;
    pool.sort((a, b) => {
      const ra = a.getBoundingClientRect();
      const rb = b.getBoundingClientRect();
      return rb.width * rb.height - ra.width * ra.height;
    });

    const chosen = pool[0];
    const rect = chosen.getBoundingClientRect();
    const area = rect.width * rect.height;
    if (!best || z > best.z || (z === best.z && area > best.area)) {
      best = { el: chosen, z, area };
    }
  }

  return best ? best.el : null;
}

function findLargestVisibleFallbackScroller(
  direction: VoiceScrollAction['direction']
): HTMLElement | null {
  const candidates = Array.from(
    document.querySelectorAll<HTMLElement>(
      '[data-voice-scroll], div, section, main, ul, ol, article'
    )
  ).filter(
    (el) =>
      !el.closest('[data-voice-popover="true"]') &&
      isElementVisible(el) &&
      canScrollInDirection(el, direction)
  );

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => {
    const ra = a.getBoundingClientRect();
    const rb = b.getBoundingClientRect();
    return rb.width * rb.height - ra.width * ra.height;
  });
  return candidates[0];
}

function performScroll(
  el: HTMLElement | Window,
  direction: VoiceScrollAction['direction'],
  amount: VoiceScrollAction['amount'] = 'normal'
): boolean {
  const fraction = amount === 'small' ? 0.35 : amount === 'large' ? 0.95 : 0.72;

  if (el === window) {
    const doc = (document.scrollingElement as HTMLElement | null) || document.documentElement;
    const vh = window.innerHeight || doc.clientHeight || 600;
    const maxTop = Math.max(0, doc.scrollHeight - vh);
    if (maxTop <= 4) return false;

    if (direction === 'top') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return true;
    }
    if (direction === 'bottom') {
      window.scrollTo({ top: maxTop, behavior: 'smooth' });
      return true;
    }
    const delta = Math.max(180, Math.round(vh * fraction));
    const nextTop =
      direction === 'down'
        ? Math.min(maxTop, window.scrollY + delta)
        : Math.max(0, window.scrollY - delta);
    window.scrollTo({ top: nextTop, behavior: 'smooth' });
    return true;
  }

  const target = el as HTMLElement;
  const maxTop = Math.max(0, target.scrollHeight - target.clientHeight);
  if (maxTop <= 4) return false;

  if (direction === 'top') {
    target.scrollTo({ top: 0, behavior: 'smooth' });
    return true;
  }
  if (direction === 'bottom') {
    target.scrollTo({ top: maxTop, behavior: 'smooth' });
    return true;
  }
  const delta = Math.max(140, Math.round(target.clientHeight * fraction));
  const nextTop =
    direction === 'down'
      ? Math.min(maxTop, target.scrollTop + delta)
      : Math.max(0, target.scrollTop - delta);
  target.scrollTo({ top: nextTop, behavior: 'smooth' });
  return true;
}

export function executeVoiceScroll(
  action: VoiceScrollAction,
  options?: { isVoiceFullscreen?: boolean }
): { scrolled: boolean; targetUsed: string } {
  const direction = action.direction || 'down';
  const amount = action.amount || 'normal';
  const target = action.target || 'auto';
  const isVoiceFullscreen = Boolean(options?.isVoiceFullscreen);

  const tryNamed = (name: string): HTMLElement | null => {
    const matches = Array.from(
      document.querySelectorAll<HTMLElement>(`[data-voice-scroll="${name}"]`)
    ).filter((el) => isElementVisible(el) && isVerticallyScrollable(el));
    if (matches.length === 0) return null;
    const withRoom = matches.filter((el) => canScrollInDirection(el, direction));
    return (withRoom.length > 0 ? withRoom : matches)[0];
  };

  if (target === 'report') {
    const el = tryNamed('report');
    if (el) return { scrolled: performScroll(el, direction, amount), targetUsed: 'report' };
  }

  if (target === 'chat') {
    const el = tryNamed('chat');
    if (el) return { scrolled: performScroll(el, direction, amount), targetUsed: 'chat' };
  }

  if (target === 'bill') {
    const el = tryNamed('bill');
    if (el) return { scrolled: performScroll(el, direction, amount), targetUsed: 'bill' };
    // Scroll window to the bill section if the bill box itself has no inner overflow
    const rawBill = document.querySelector<HTMLElement>('[data-voice-scroll="bill"]');
    if (rawBill) {
      rawBill.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return { scrolled: true, targetUsed: 'bill' };
    }
  }

  if (target === 'modal') {
    const modalEl = findTopmostOverlayScroller(direction);
    if (modalEl) {
      return { scrolled: performScroll(modalEl, direction, amount), targetUsed: 'modal' };
    }
  }

  if (target === 'page') {
    const page = getPageScroller();
    if (page && page.scrollHeight > page.clientHeight + 8) {
      return { scrolled: performScroll(window, direction, amount), targetUsed: 'page' };
    }
  }

  // Smart auto detection
  if (isVoiceFullscreen) {
    const reportEl = tryNamed('report');
    if (reportEl && canScrollInDirection(reportEl, direction)) {
      return { scrolled: performScroll(reportEl, direction, amount), targetUsed: 'report' };
    }
    const chatEl = tryNamed('chat');
    if (chatEl && canScrollInDirection(chatEl, direction)) {
      return { scrolled: performScroll(chatEl, direction, amount), targetUsed: 'chat' };
    }
    if (reportEl) {
      return { scrolled: performScroll(reportEl, direction, amount), targetUsed: 'report' };
    }
    if (chatEl) {
      return { scrolled: performScroll(chatEl, direction, amount), targetUsed: 'chat' };
    }
  }

  const overlay = findTopmostOverlayScroller(direction);
  if (overlay && (canScrollInDirection(overlay, direction) || !getPageScroller())) {
    return { scrolled: performScroll(overlay, direction, amount), targetUsed: 'modal' };
  }

  const page = getPageScroller();
  if (page && canScrollInDirection(page, direction)) {
    return { scrolled: performScroll(window, direction, amount), targetUsed: 'page' };
  }

  // Graceful fallback: scroll the largest visible overflowing list/section (e.g. active bill)
  const fallback = findLargestVisibleFallbackScroller(direction);
  if (fallback) {
    return { scrolled: performScroll(fallback, direction, amount), targetUsed: 'fallback' };
  }

  // Final check: try window even if already near boundary so caller gets accurate feedback
  if (page && page.scrollHeight > page.clientHeight + 8) {
    return { scrolled: false, targetUsed: 'page' };
  }

  return { scrolled: false, targetUsed: 'none' };
}
