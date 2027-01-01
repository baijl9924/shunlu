import { useEffect, useState } from 'react';
import { api, type PlaceItem } from './api';

/** 联想结果只属于发起它的关键词和地区。切换输入框或清空搜索时立即失效。 */
export function usePlaceSearch(keyword: string, region?: string) {
  const [result, setResult] = useState<{ query: string; items: PlaceItem[]; error: string } | null>(null);
  const params = new URLSearchParams({ q: keyword.trim() });
  if (region) params.set('region', region);
  const query = keyword.trim() ? params.toString() : '';

  useEffect(() => {
    setResult(null);
    if (!query) return;
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => {
      api<{ items: PlaceItem[]; unavailable?: boolean; message?: string }>(`/api/place-search?${query}`, { signal: ctrl.signal })
        .then(r => {
          if (!ctrl.signal.aborted) {
            setResult({
              query,
              items: r.items || [],
              error: r.unavailable ? r.message || '搜索暂时不可用，可以在地图上直接选点' : '',
            });
          }
        })
        .catch(e => {
          if (!ctrl.signal.aborted) setResult({ query, items: [], error: e.message || '地点查询失败' });
        });
    }, 280);
    return () => {
      ctrl.abort();
      window.clearTimeout(timer);
    };
  }, [query]);

  const current = result?.query === query ? result : null;
  return { items: current?.items ?? [], loading: !!query && !current, error: current?.error ?? '' };
}
