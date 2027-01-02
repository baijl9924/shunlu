// WGS-84（浏览器/EXIF 定位） <-> GCJ-02（腾讯位置服务）坐标转换与球面距离工具（前后端共用单一真相源）
const PI = Math.PI;
const EARTH_A = 6378245.0;
const EARTH_EE = 0.00669342162296594323;
const EARTH_R = 6371000;

export type GeoPoint = { lat: number; lng: number };

function tLat(x: number, y: number): number {
  let r = -100 + 2 * x + 3 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x));
  r += ((20 * Math.sin(6 * x * PI) + 20 * Math.sin(2 * x * PI)) * 2) / 3;
  r += ((20 * Math.sin(y * PI) + 40 * Math.sin((y / 3) * PI)) * 2) / 3;
  r += ((160 * Math.sin((y / 12) * PI) + 320 * Math.sin((y * PI) / 30)) * 2) / 3;
  return r;
}

function tLng(x: number, y: number): number {
  let r = 300 + x + 2 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x));
  r += ((20 * Math.sin(6 * x * PI) + 20 * Math.sin(2 * x * PI)) * 2) / 3;
  r += ((20 * Math.sin(x * PI) + 40 * Math.sin((x / 3) * PI)) * 2) / 3;
  r += ((150 * Math.sin((x / 12) * PI) + 300 * Math.sin((x / 30) * PI)) * 2) / 3;
  return r;
}

function gcjOffset(lat: number, lng: number): { dLat: number; dLng: number } | null {
  if (lng < 72.004 || lng > 137.8347 || lat < 0.8293 || lat > 55.8271) return null;
  let dLat = tLat(lng - 105, lat - 35);
  let dLng = tLng(lng - 105, lat - 35);
  const radLat = (lat / 180) * PI;
  let magic = Math.sin(radLat);
  magic = 1 - EARTH_EE * magic * magic;
  const sqrtMagic = Math.sqrt(magic);
  dLat = (dLat * 180) / (((EARTH_A * (1 - EARTH_EE)) / (magic * sqrtMagic)) * PI);
  dLng = (dLng * 180) / ((EARTH_A / sqrtMagic) * Math.cos(radLat) * PI);
  return { dLat, dLng };
}

export function gcj02ToWgs84(lat: number, lng: number): GeoPoint {
  const off = gcjOffset(lat, lng);
  return off ? { lat: lat - off.dLat, lng: lng - off.dLng } : { lat, lng };
}

export function wgs84ToGcj02(lat: number, lng: number): GeoPoint {
  const off = gcjOffset(lat, lng);
  return off ? { lat: lat + off.dLat, lng: lng + off.dLng } : { lat, lng };
}

/** 两点球面距离（米），带浮点误差截断保护防止对跖点 Math.sqrt(1 - s) 产生 NaN */
export function distanceMeters(a: GeoPoint, b: GeoPoint): number {
  const toRad = (d: number) => (d * PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return EARTH_R * 2 * Math.atan2(Math.sqrt(Math.min(1, s)), Math.sqrt(Math.max(0, 1 - s)));
}

export function formatDistance(m: number): string {
  if (m < 1000) return `${Math.max(10, Math.round(m / 10) * 10)}m`;
  if (m < 100000) return `${(m / 1000).toFixed(1)}km`;
  return `${Math.round(m / 1000)}km`;
}
