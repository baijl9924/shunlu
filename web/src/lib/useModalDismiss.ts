import { useEffect, useRef, type RefObject } from 'react';

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

function isElementVisible(el: HTMLElement): boolean {
  if (el.offsetParent !== null) return true;
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden') return false;
  const rect = el.getBoundingClientRect();
  return rect.width > 0 || rect.height > 0;
}

function getFocusableElements(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) => !el.hasAttribute('disabled') && el.getAttribute('aria-hidden') !== 'true' && isElementVisible(el),
  );
}

/** 统一管理弹窗/抽屉的 Escape 键、安卓返回键（shunlu:back）关闭，以及无障碍焦点移入、Tab 焦点陷阱与关闭后归还焦点 */
export function useModalDismiss(
  open: boolean,
  onClose: () => void,
  opts: { captureBack?: boolean; handleBack?: boolean; trapFocus?: boolean; containerRef?: RefObject<HTMLElement | null> } = {},
): void {
  const { captureBack = true, handleBack = true, trapFocus = true, containerRef } = opts;
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const prevFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;

    let rafId = 0;
    if (containerRef) {
      rafId = window.requestAnimationFrame(() => {
        const container = containerRef.current;
        if (!container) return;
        const active = document.activeElement;
        if (active && container.contains(active)) return;
        const focusables = getFocusableElements(container);
        (focusables[0] || container).focus();
      });
    }

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (e.defaultPrevented) return;
        e.preventDefault();
        closeRef.current();
        return;
      }
      if (e.key === 'Tab' && trapFocus && containerRef?.current) {
        const container = containerRef.current;
        const focusables = getFocusableElements(container);
        if (focusables.length === 0) {
          e.preventDefault();
          container.focus();
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement as HTMLElement | null;
        if (e.shiftKey) {
          if (!active || active === first || !container.contains(active)) {
            e.preventDefault();
            last.focus();
          }
        } else if (!active || active === last || !container.contains(active)) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    const onBack = (e: Event) => {
      if (e.defaultPrevented) return;
      e.preventDefault();
      if (captureBack) e.stopImmediatePropagation();
      closeRef.current();
    };
    window.addEventListener('keydown', onKey);
    if (handleBack) window.addEventListener('shunlu:back', onBack, { capture: captureBack });
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener('keydown', onKey);
      if (handleBack) window.removeEventListener('shunlu:back', onBack, { capture: captureBack });
      if (prevFocus && prevFocus.isConnected) {
        prevFocus.focus();
      }
    };
  }, [open, captureBack, handleBack, trapFocus, containerRef]);
}
