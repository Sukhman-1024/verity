/**
 * Native-first smooth scrolling for explicit button-click navigation.
 * Leaves manual wheel/trackpad scrolling 100% native on the browser compositor
 * and immediately yields any in-flight glide on user input.
 */

export const DEFAULT_NAV_OFFSET = -96;

export function editorialEaseInOut(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

let fallbackRafId = null;
let cleanupFallbackListeners = null;

export function cancelSmoothScroll() {
  if (fallbackRafId !== null && typeof window !== 'undefined') {
    window.cancelAnimationFrame(fallbackRafId);
    fallbackRafId = null;
  }
  if (cleanupFallbackListeners) {
    cleanupFallbackListeners();
    cleanupFallbackListeners = null;
  }
}

export function computeGlideDuration(distancePx) {
  return Math.min(1.1, Math.max(0.45, Math.abs(distancePx) / 2400));
}

function resolveTarget(target) {
  if (typeof window === 'undefined' || target === null || target === undefined) {
    return { element: null, numericTop: null };
  }
  if (typeof target === 'number' && Number.isFinite(target)) {
    return { element: null, numericTop: target };
  }
  if (typeof target === 'string') {
    const el = document.querySelector(target);
    return { element: el, numericTop: el ? el.getBoundingClientRect().top + window.scrollY : null };
  }
  if (target && typeof target.getBoundingClientRect === 'function') {
    return {
      element: target,
      numericTop: target.getBoundingClientRect().top + window.scrollY,
    };
  }
  return { element: null, numericTop: null };
}

export function smoothScrollTo(target, options = {}) {
  if (typeof window === 'undefined') return 0;

  const {
    offset = DEFAULT_NAV_OFFSET,
    duration: durationOverride,
    onComplete,
  } = options;

  const { numericTop } = resolveTarget(target);
  if (numericTop === null) return 0;

  const maxScroll = Math.max(
    0,
    (document.documentElement?.scrollHeight || document.body?.scrollHeight || 0) -
      window.innerHeight
  );
  const effectiveOffset = numericTop <= 1 ? 0 : offset;
  const clampedTop = Math.max(0, Math.min(maxScroll, numericTop + effectiveOffset));
  const dist = Math.abs(clampedTop - window.scrollY);
  const duration =
    typeof durationOverride === 'number' && Number.isFinite(durationOverride)
      ? durationOverride
      : computeGlideDuration(dist);

  const reducedMotion = Boolean(
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  );

  cancelSmoothScroll();

  if (reducedMotion || dist < 1) {
    window.scrollTo(0, clampedTop);
    onComplete?.();
    return 0;
  }

  // Gentle rAF cubic-ease-in-out glide for explicit button clicks only; yields immediately on input
  const startY = window.scrollY;
  const deltaY = clampedTop - startY;
  const durationMs = duration * 1000;
  const startTime = performance.now();

  const abortOnInput = () => cancelSmoothScroll();
  window.addEventListener('wheel', abortOnInput, { passive: true, once: true });
  window.addEventListener('touchstart', abortOnInput, { passive: true, once: true });
  window.addEventListener('keydown', abortOnInput, { passive: true, once: true });
  cleanupFallbackListeners = () => {
    window.removeEventListener('wheel', abortOnInput);
    window.removeEventListener('touchstart', abortOnInput);
    window.removeEventListener('keydown', abortOnInput);
  };

  const step = (now) => {
    const progress = Math.min(1, Math.max(0, (now - startTime) / durationMs));
    const eased = editorialEaseInOut(progress);
    window.scrollTo(0, startY + deltaY * eased);
    if (progress < 1) {
      fallbackRafId = window.requestAnimationFrame(step);
    } else {
      cancelSmoothScroll();
      onComplete?.();
    }
  };

  fallbackRafId = window.requestAnimationFrame(step);
  return duration;
}
