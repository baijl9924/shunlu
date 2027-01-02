import { distanceMeters, formatDistance, gcj02ToWgs84, wgs84ToGcj02 } from '../../../shared/geo';

export { distanceMeters, formatDistance, gcj02ToWgs84, wgs84ToGcj02 };

/** 获取当前位置（已转换为 GCJ-02；高精度 GPS 在室内或国产无 GMS 机型 3.5s 超时时自动降级基站/Wi-Fi 4s 兜底） */
export function locate(timeout = 7500): Promise<{ lat: number; lng: number; accuracy: number }> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error('当前浏览器不支持定位'));
    const onOk = (p: GeolocationPosition) =>
      resolve({ ...wgs84ToGcj02(p.coords.latitude, p.coords.longitude), accuracy: p.coords.accuracy });
    const failMsg = (code: number) =>
      new Error(code === 1 ? '定位权限被拒绝，请在浏览器或系统设置中允许定位' : '定位失败，请稍后重试或手动选择位置');
    const primaryTimeout = Math.min(timeout, 3500);
    const fallbackTimeout = Math.min(4000, Math.max(2000, timeout - primaryTimeout));
    navigator.geolocation.getCurrentPosition(
      onOk,
      (e) => {
        if (e.code === 1) {
          reject(failMsg(e.code));
          return;
        }
        navigator.geolocation.getCurrentPosition(onOk, (e2) => reject(failMsg(e2.code)), {
          enableHighAccuracy: false,
          timeout: fallbackTimeout,
          maximumAge: 60000,
        });
      },
      { enableHighAccuracy: true, timeout: primaryTimeout, maximumAge: 30000 },
    );
  });
}

export const DEFAULT_CENTER = { lat: 39.9087, lng: 116.3975 }; // 天安门
