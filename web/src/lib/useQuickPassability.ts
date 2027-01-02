import { useCallback } from 'react';
import { api } from './api';
import { useApp } from './store';

export type PassabilitySubmitResult = {
  passStatus: 'passable' | 'blocked';
  passAt: number;
  passBy: string;
  passNearby: boolean;
  passIsGuest?: boolean;
  passDistance: number | null;
  passNote?: string;
  message?: string;
};

/** 复用「确保会话 -> 尝试获取新鲜定位（或复用调用方已获取的定位） -> POST /passability -> Toast 反馈」标准流程 */
export function useQuickPassability() {
  const { ensureSession, getFreshGeo, toast } = useApp();

  return useCallback(
    async (
      issueId: string,
      status: 'passable' | 'blocked',
      note?: string,
      prefetchedGeo?: { lat: number; lng: number } | null,
    ): Promise<PassabilitySubmitResult | null> => {
      if (!(await ensureSession())) return null;
      try {
        const geo = prefetchedGeo ?? (await getFreshGeo());
        const trimmed = note?.trim();
        const r = await api<PassabilitySubmitResult>(`/api/issues/${issueId}/passability`, {
          method: 'POST',
          json: {
            status,
            ...(trimmed ? { note: trimmed } : {}),
            ...(geo ? { lat: geo.lat, lng: geo.lng } : {}),
          },
        });
        toast(r.message || (status === 'passable' ? '已顺手确认：现在可以走了' : '已确认：目前仍挡道'));
        return r;
      } catch (e) {
        toast((e as Error).message);
        return null;
      }
    },
    [ensureSession, getFreshGeo, toast],
  );
}
