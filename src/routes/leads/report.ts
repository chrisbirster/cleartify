export const statuses = {
  verified: 'Verified',
  pending: 'Pending',
  missing: 'Unconfirmed',
  unassigned: 'No owner',
  misrouted: 'Wrong owner',
  ambiguous: 'Multiple matches',
  unavailable: 'Check unavailable',
} as const;

type Status = keyof typeof statuses;
export type Filter = Status | 'all' | 'review';
export type Lead = {
  reference: string;
  form_id: string;
  site: string;
  submitted_at: string;
  status: Status;
  owner_id?: string;
  expected_owner?: string;
  checked_at?: string;
  attempts: number;
  detail: string;
};

type Summary = {
  date: string;
  generated_at: string;
  counts: Record<string, number>;
  brief: { headline: string; actions: string[]; ai?: string; source: string };
};

export type Report = Summary & {
  organization: string;
  workspace: string;
  role: 'operator' | 'viewer';
  demo: boolean;
  apps: string[];
  rows: Lead[];
  page: number;
  truncated: boolean;
  archive?: Summary;
};

export function totalFor(counts: Report['counts'], filter: Filter) {
  if (filter === 'all') return counts.total;
  if (filter === 'review') return counts.total - (counts.pending ?? 0) - (counts.verified ?? 0);
  return counts[filter] ?? 0;
}

export function matches(row: Lead, filter: Filter, search: string) {
  if (filter === 'review' && ['verified', 'pending'].includes(row.status)) return false;
  if (filter !== 'review' && filter !== 'all' && row.status !== filter) return false;
  return [row.site, row.reference, row.form_id].some(value => value.toLowerCase().includes(search.trim().toLowerCase()));
}

export function day(utcDate = new Date(), shift = 0) {
  return new Date(utcDate.getTime() + shift * 86_400_000).toISOString().slice(0, 10);
}

export function time(value?: string) {
  return value ? value.slice(11, 16) : '—';
}

export class ReportError extends Error {
  constructor(status: number) {
    const messages: Record<number, string> = {
      400: 'Check the selected date and try again.',
      401: 'That workspace key was not recognized. Check your key and try again.',
      403: 'This key does not allow that action. Ask your workspace operator for access.',
      404: 'Lead monitoring is unavailable. Check that the Leads app is enabled.',
      429: 'The CRM check is busy. Wait a minute and try again.',
    };
    super(messages[status] ?? 'Could not load the latest data. Please try again.');
    this.status = status;
  }
  readonly status: number;
}

export async function loadReport(key: string, date: string, signal: AbortSignal, recheck?: string, page = 1): Promise<Report> {
  const options: RequestInit = {
    headers: { Authorization: 'Bearer ' + key },
    cache: 'no-store',
    credentials: 'omit',
    redirect: 'error',
    signal,
  };
  if (recheck) {
    const result = await fetch('/api/leads/recheck', {
      ...options,
      method: 'POST',
      headers: { ...options.headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ reference: recheck }),
    });
    if (!result.ok) throw new ReportError(result.status);
  }
  const response = await fetch('/api/leads/report?date=' + encodeURIComponent(date) + (page === 1 ? '' : '&page=' + page), options);
  if (!response.ok) throw new ReportError(response.status);
  if (!response.headers.get('content-type')?.includes('application/json')) throw new ReportError(404);
  const data = (await response.json()) as Report;
  if (data?.date !== date || !data.counts || !data.brief || !Array.isArray(data.apps) || !Array.isArray(data.rows)) throw new ReportError(502);
  return data;
}
