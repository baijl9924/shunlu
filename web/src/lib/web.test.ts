import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { distanceMeters, formatDistance, gcj02ToWgs84, wgs84ToGcj02 } from '../../../shared/geo';
import { calcHealth, parseSummary, ratePercent } from '../components/report/HealthCard';
import {
  formatElapsedZh,
  formatFreshnessLine,
  issueStatusColor,
  shouldShowPassPill,
  STATUS_COLOR,
  UNVERIFIED_FIXED_COLOR,
} from './api';
import { readPhotoGps } from './image';

/** 构造含 APP1 EXIF GPS IFD 的最小合法 JPEG 二进制数据（支持小端 II 与大端 MM） */
function buildExifGpsJpeg(opts: {
  littleEndian: boolean;
  latRef: 'N' | 'S';
  lngRef: 'E' | 'W';
  latDms: [[number, number], [number, number], [number, number]];
  lngDms: [[number, number], [number, number], [number, number]];
}): Blob {
  const le = opts.littleEndian;
  // TIFF 布局：
  // 0..7:   TIFF Header (II/MM, 42, IFD0 offset = 8)
  // 8..25:  IFD0 (count=1, GPS tag 0x8825 -> offset 26, nextIFD=0)
  // 26..79: GPS IFD (count=4: 0x0001 latRef, 0x0002 latDms@80, 0x0003 lngRef, 0x0004 lngDms@104, nextIFD=0)
  // 80..103: latDms 3x RATIONAL (24 bytes)
  // 104..127: lngDms 3x RATIONAL (24 bytes)
  const tiffLen = 128;
  const app1PayloadLen = 2 + 6 + tiffLen; // segLen(2) + "Exif\0\0"(6) + tiff
  const totalLen = 2 + 2 + app1PayloadLen + 2; // SOI(2) + APP1 marker(2) + payload + EOI(2)
  const buf = new ArrayBuffer(totalLen);
  const v = new DataView(buf);

  v.setUint16(0, 0xffd8, false); // SOI
  v.setUint16(2, 0xffe1, false); // APP1
  v.setUint16(4, app1PayloadLen, false);
  // "Exif\0\0"
  v.setUint8(6, 0x45);
  v.setUint8(7, 0x78);
  v.setUint8(8, 0x69);
  v.setUint8(9, 0x66);
  v.setUint16(10, 0x0000, false);

  const t = 12;
  v.setUint16(t, le ? 0x4949 : 0x4d4d, false);
  v.setUint16(t + 2, 42, le);
  v.setUint32(t + 4, 8, le);

  // IFD0 @ t + 8
  v.setUint16(t + 8, 1, le);
  v.setUint16(t + 10, 0x8825, le);
  v.setUint16(t + 12, 4, le); // LONG
  v.setUint32(t + 14, 1, le);
  v.setUint32(t + 18, 26, le); // GPS IFD offset

  // GPS IFD @ t + 26
  const g = t + 26;
  v.setUint16(g, 4, le);
  const writeEntry = (idx: number, tag: number, type: number, count: number, valOrOff: number, asciiChar?: string) => {
    const p = g + 2 + idx * 12;
    v.setUint16(p, tag, le);
    v.setUint16(p + 2, type, le);
    v.setUint32(p + 4, count, le);
    if (asciiChar) {
      v.setUint8(p + 8, asciiChar.charCodeAt(0));
    } else {
      v.setUint32(p + 8, valOrOff, le);
    }
  };
  writeEntry(0, 0x0001, 2, 2, 0, opts.latRef);
  writeEntry(1, 0x0002, 5, 3, 80);
  writeEntry(2, 0x0003, 2, 2, 0, opts.lngRef);
  writeEntry(3, 0x0004, 5, 3, 104);

  const writeRationals = (relOff: number, dms: [[number, number], [number, number], [number, number]]) => {
    for (let k = 0; k < 3; k++) {
      v.setUint32(t + relOff + k * 8, dms[k][0], le);
      v.setUint32(t + relOff + k * 8 + 4, dms[k][1], le);
    }
  };
  writeRationals(80, opts.latDms);
  writeRationals(104, opts.lngDms);

  v.setUint16(totalLen - 2, 0xffd9, false); // EOI
  return new Blob([buf], { type: 'image/jpeg' });
}

describe('Frontend EXIF GPS parser (readPhotoGps)', () => {
  it('parses both little-endian and big-endian EXIF GPS and converts WGS84 to GCJ-02', async () => {
    const expected = wgs84ToGcj02(43.8225, 125.275); // 43°49'21"N, 125°16'30"E
    for (const littleEndian of [true, false]) {
      const jpeg = buildExifGpsJpeg({
        littleEndian,
        latRef: 'N',
        lngRef: 'E',
        latDms: [
          [43, 1],
          [49, 1],
          [21, 1],
        ],
        lngDms: [
          [125, 1],
          [16, 1],
          [30, 1],
        ],
      });
      const res = await readPhotoGps(jpeg);
      assert.ok(res, `EXIF parse failed for littleEndian=${littleEndian}`);
      assert.ok(Math.abs(res.lat - expected.lat) < 1e-6);
      assert.ok(Math.abs(res.lng - expected.lng) < 1e-6);
    }
  });

  it('handles S/W hemispheres and safely rejects (0,0), zero denominators, and non-JPEGs', async () => {
    const sw = await readPhotoGps(
      buildExifGpsJpeg({
        littleEndian: true,
        latRef: 'S',
        lngRef: 'W',
        latDms: [
          [33, 1],
          [51, 1],
          [36, 1],
        ],
        lngDms: [
          [70, 1],
          [39, 1],
          [0, 1],
        ],
      }),
    );
    assert.ok(sw && sw.lat < -33 && sw.lng < -70);

    const nullIsland = await readPhotoGps(
      buildExifGpsJpeg({
        littleEndian: true,
        latRef: 'N',
        lngRef: 'E',
        latDms: [
          [0, 1],
          [0, 1],
          [0, 1],
        ],
        lngDms: [
          [0, 1],
          [0, 1],
          [0, 1],
        ],
      }),
    );
    assert.equal(nullIsland, null);

    const zeroDen = await readPhotoGps(
      buildExifGpsJpeg({
        littleEndian: false,
        latRef: 'N',
        lngRef: 'E',
        latDms: [
          [39, 0],
          [54, 1],
          [0, 1],
        ],
        lngDms: [
          [116, 1],
          [23, 1],
          [0, 1],
        ],
      }),
    );
    assert.equal(zeroDen, null);

    assert.equal(await readPhotoGps(new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])])), null);
  });
});

describe('Shared geo & report parsing utilities', () => {
  it('round-trips China coordinates within 1m and keeps distanceMeters NaN-safe', () => {
    const raw = { lat: 39.9087, lng: 116.3975 };
    const gcj = wgs84ToGcj02(raw.lat, raw.lng);
    const back = gcj02ToWgs84(gcj.lat, gcj.lng);
    assert.ok(distanceMeters(raw, back) < 1);
    assert.equal(distanceMeters(raw, raw), 0);
    assert.ok(Number.isFinite(distanceMeters({ lat: 90, lng: 0 }, { lat: -90, lng: 180 })));
    assert.equal(formatDistance(3), '10m');
    assert.equal(formatDistance(1450), '1.4km');
  });

  it('parses AI city report summary into overview and numbered suggestions cleanly', () => {
    const parsed = parseSummary(
      '长春市朝阳区共记录 18 处问题，已整改 9 处。\n1. 优先清理修正路共享单车占压盲道。\n2. 对前进大街过陡坡口开展降坡改造。\n3、建立校园后勤 48 小时巡检响应机制。',
    );
    assert.match(parsed.overview, /共记录 18 处问题/);
    assert.equal(parsed.suggestions.length, 3);
    assert.match(parsed.suggestions[2], /48 小时巡检/);
    assert.equal(ratePercent(0, 0), 0);
    assert.equal(ratePercent(3, 4), 75);
    assert.ok(calcHealth({ n: 10, fixed: 8, reported: 2, severe: 0, users: 5 }).score >= 85);
  });
});

describe('Frontend passability trust & walkthrough TTL visual rules', () => {
  it('reserves green color strictly for valid walkthroughs and flags expired 7d elevator walkthroughs as stale', () => {
    const nowTs = Date.now();
    const validElev = {
      createdAt: nowTs - 3 * 86400_000,
      status: 'fixed' as const,
      category: '无障碍电梯故障',
      severity: 3,
      userVerifiedAt: nowTs - 2 * 86400_000,
      userVerifiedProfile: 'wheelchair',
      userVerifiedNearby: true,
    };
    assert.equal(issueStatusColor(validElev), STATUS_COLOR.fixed);
    assert.equal(formatFreshnessLine(validElev).tone, 'verified');

    const expiredElev = {
      ...validElev,
      userVerifiedAt: nowTs - 9 * 86400_000,
    };
    assert.equal(issueStatusColor(expiredElev), UNVERIFIED_FIXED_COLOR);
    const expiredFreshness = formatFreshnessLine(expiredElev);
    assert.equal(expiredFreshness.tone, 'stale');
    assert.match(expiredFreshness.text, /已超 7 天/);

    // 未定位访客对结构性高危隐患点「能走」绝不展示绿色「现在能走」胶囊
    assert.equal(
      shouldShowPassPill({
        status: 'pending',
        category: '缺少坡道或坡道损坏',
        severity: 3,
        passStatus: 'passable',
        passAt: nowTs - 60_000,
        passNearby: false,
        passIsGuest: true,
      }),
      false,
    );
    assert.equal(formatElapsedZh(90 * 60_000), '2 小时');
  });
});
