import { useCallback, useEffect, useState } from 'react';
import { api, type PlaceItem } from './api';
import { useApp, type UserGeo } from './store';

type Point = { lat: number; lng: number };
type Address = Pick<PlaceItem, 'address' | 'city' | 'district'>;
type Selection =
  | { source: 'live' | 'album_no_exif' }
  | { source: 'manual' | 'exif'; point: Point & Partial<Address> };
const emptyAddress = { address: '', city: '', district: '' };

/** 拍摄定位、照片位置和手动选点相互独立。迟到的定位不能覆盖已选坐标。 */
export function useCaptureLocation() {
  const { refreshGeo } = useApp();
  const [live, setLive] = useState<UserGeo | null>(null);
  const [selection, select] = useState<Selection>({ source: 'live' });
  const [locError, setLocError] = useState('');
  const [resolved, setResolved] = useState<{ point: Point; address: Address } | null>(null);
  const pos = 'point' in selection ? selection.point : selection.source === 'live' ? live : null;

  const refresh = useCallback(async (silent = true) => {
    setLive(null);
    setLocError('');
    const point = await refreshGeo(silent);
    setLive(point);
    if (!point) setLocError('定位失败，请检查定位权限，或在确认页搜索实际地点。');
    return point;
  }, [refreshGeo]);

  useEffect(() => {
    if (!pos || pos === live || pos.city) return;
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => {
      api<Address>(`/api/geocode?lat=${pos.lat}&lng=${pos.lng}`, { signal: ctrl.signal })
        .then(address => { if (!ctrl.signal.aborted) setResolved({ point: pos, address }); })
        .catch(() => {}); // 没有地址时仍显示坐标，提交时由后端重试。
    }, 350);
    return () => {
      ctrl.abort();
      window.clearTimeout(timer);
    };
  }, [pos, live]);

  const geo = resolved?.point === pos ? resolved.address : pos
    ? { address: pos.address || '', city: pos.city || '', district: pos.district || '' }
    : emptyAddress;
  async function selectLivePosition() {
    const point = await refresh(false);
    if (point) select(current => current === selection ? { source: 'live' } : current);
  }
  return { pos, geo, posSource: selection.source, selectLivePosition, select, refresh, locError };
}
