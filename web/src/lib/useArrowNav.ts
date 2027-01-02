import { useCallback, useRef, type KeyboardEvent } from 'react';

export type ArrowNavOrientation = 'horizontal' | 'vertical' | 'both';

/** 纯函数：根据方向键与 Home/End 计算 roving tabIndex 控件的下一个索引；非导航键返回 null */
export function nextArrowNavIndex(
  key: string,
  currentIndex: number,
  count: number,
  orientation: ArrowNavOrientation = 'horizontal',
): number | null {
  if (count <= 0) return null;
  const safeCurrent = currentIndex >= 0 && currentIndex < count ? currentIndex : 0;
  const prevKeys = orientation === 'vertical' ? ['ArrowUp'] : orientation === 'both' ? ['ArrowLeft', 'ArrowUp'] : ['ArrowLeft'];
  const nextKeys = orientation === 'vertical' ? ['ArrowDown'] : orientation === 'both' ? ['ArrowRight', 'ArrowDown'] : ['ArrowRight'];

  if (nextKeys.includes(key)) return (safeCurrent + 1) % count;
  if (prevKeys.includes(key)) return (safeCurrent - 1 + count) % count;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  return null;
}

/**
 * 为 role="tablist" / role="radiogroup" 提供 WAI-ARIA 方向键导航（ArrowLeft/ArrowRight/Home/End）
 * 与 roving tabIndex（仅当前激活项 tabIndex=0，其余 tabIndex=-1）。
 */
export function useArrowNav<T>(
  items: readonly T[],
  activeValue: T,
  onSelect: (value: T) => void,
  options: { orientation?: ArrowNavOrientation; disabled?: boolean } = {},
) {
  const { orientation = 'horizontal', disabled = false } = options;
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const activeIndex = Math.max(0, items.indexOf(activeValue));

  const getItemProps = useCallback(
    (value: T, index: number) => {
      const hasActive = items.indexOf(activeValue) >= 0;
      const isSelected = value === activeValue || (!hasActive && index === 0);
      return {
        ref: (el: HTMLButtonElement | null) => {
          itemRefs.current[index] = el;
        },
        tabIndex: isSelected ? 0 : -1,
        onKeyDown: (e: KeyboardEvent<HTMLButtonElement>) => {
          if (disabled || e.altKey || e.ctrlKey || e.metaKey) return;
          const nextIdx = nextArrowNavIndex(e.key, index, items.length, orientation);
          if (nextIdx === null) return;
          const targetBtn = itemRefs.current[nextIdx];
          if (targetBtn?.disabled) return;
          e.preventDefault();
          const targetVal = items[nextIdx];
          if (targetVal !== undefined) {
            onSelect(targetVal);
            targetBtn?.focus();
          }
        },
      };
    },
    [items, activeValue, onSelect, orientation, disabled],
  );

  return { activeIndex, getItemProps };
}
