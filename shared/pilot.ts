export type PilotZoneConfig = {
  id: string;
  name: string;
  shortName: string;
  city: string;
  district: string;
  lat: number;
  lng: number;
  radiusMeters: number;
  partners: string[];
  goal: string;
  description: string;
};

/** 校园/社区单点闭环示范试点配置：优先在单个真实区域完整跑通“发现->工单受理->照片初审->实际使用者实测” */
export const PILOT_ZONES: readonly PilotZoneConfig[] = [
  {
    id: 'jlu-qianwei',
    name: '吉林大学前卫南区 · 校园无障碍闭环试点',
    shortName: '吉大前卫南区试点',
    city: '长春市',
    district: '朝阳区',
    lat: 43.8226,
    lng: 125.2768,
    radiusMeters: 2200,
    partners: ['拟对接：校内后勤与场地维护', '拟对接：校园安全与通道管理', '拟协同：高校无障碍志愿体验', '拟联动：周边街道社区'],
    goal: '先在一个校园把 3–5 处高频路障从发现、提交工单、责任方跟进到轮椅/视障用户走通，形成可复制样板再向外扩展。',
    description: '覆盖教学楼、食堂、宿舍区及修正路/前进大街周边出入口，记录完整反映回执、受理责任单位与实际使用者实测验收结果。',
  },
];

export const DEFAULT_PILOT_ZONE = PILOT_ZONES[0];

export function getPilotZone(id?: string | null): PilotZoneConfig | null {
  if (!id) return null;
  return PILOT_ZONES.find((z) => z.id === id) || null;
}

export function normalizePilotZone(raw: unknown): string {
  const s = String(raw || '').trim();
  return PILOT_ZONES.some((z) => z.id === s) ? s : '';
}
