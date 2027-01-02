import type { Issue } from '../../lib/api';

export type MeData = {
  id: string;
  seq: number;
  nickname: string;
  role: 'user' | 'admin';
  hasPassword: boolean;
  isGuest: boolean;
  guestQuota: { dailyIssueLimit: number; todayIssues: number; analyzeHourlyLimit: number } | null;
  stats: {
    points: number;
    issues: number;
    fixed: number;
    confirmed: number;
    helped: number;
    helpTrips?: number;
    rechecks: number;
    handled?: number;
    cities: number;
  };
  level: { name: string; index: number; next: { name: string; need: number } | null };
  badges: { id: string; name: string; desc: string; got: boolean }[];
  issues: Issue[];
  handledIssues?: Issue[];
};
