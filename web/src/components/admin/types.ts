import type { Issue, IssueStatus } from '../../lib/api';

export type AdminIssue = Issue & {
  reviewStatus?: string;
  deletedAt?: number | null;
  openFlags?: number;
};

export type AdminUser = {
  id: string;
  nickname: string;
  role: 'user' | 'admin';
  verifiedRole?: string;
  verifiedOrg?: string;
  isGuest?: number;
  hasPassword: number;
  createdAt: number;
  issues: number;
};

export type AdminFlag = {
  id: string;
  issueId: string;
  reason: string;
  status: 'open' | 'resolved';
  createdAt: number;
  issueTitle: string;
  issueHidden: number;
  reporterName?: string;
};

export type IssueFilter = '' | IssueStatus | 'pending_review' | 'flagged';
