/* src/lib/scheduled-tasks.ts
 *
 * The cron workflows of .github/workflows, as the admin dashboard shows them:
 * schedule, next run, and the latest runs read from the GitHub API when a
 * server-side GITHUB_TOKEN is set. The list is declared here rather than read
 * from .github/ at runtime, which a deployment does not necessarily ship;
 * tests/scheduled-tasks.test.mjs checks it against the workflow files.
 */

import { logger } from '@/lib/logger';

export type ScheduledWorkflow = {
  /** File name under .github/workflows/. */
  file: string;
  name: string;
  /** UTC cron expression, as in the workflow `schedule`. */
  cron: string;
  /** Branch of the pull request the workflow opens, if any. */
  pullRequestBranch?: string;
  /** True when its runs are recorded in the `history` of sync.json. */
  recordsSync?: boolean;
};

export const SCHEDULED_WORKFLOWS: ScheduledWorkflow[] = [
  {
    file: 'run-code-collector.yml',
    name: 'Update Code Snippets',
    cron: '0 0 * * 0',
    pullRequestBranch: 'automated-code-snippet-update',
    recordsSync: true,
  },
  {
    file: 'detect-new-resources.yml',
    name: 'Detect new resources',
    cron: '0 5 * * 1',
  },
  {
    file: 'dependency-check.yml',
    name: 'Dependency check',
    cron: '0 6 * * 1',
  },
];

type Field = Set<number>;

function parseField(field: string, min: number, max: number): Field | undefined {
  const values = new Set<number>();
  for (const part of field.split(',')) {
    const match = part.match(/^(\*|\d+(?:-\d+)?)(?:\/(\d+))?$/);
    if (!match) return undefined;
    const step = match[2] ? Number(match[2]) : 1;
    let start = min;
    let end = max;
    if (match[1] !== '*') {
      const [low, high] = match[1].split('-').map(Number);
      start = low;
      end = high ?? (match[2] ? max : low);
    }
    if (start < min || end > max || start > end || step < 1) return undefined;
    for (let value = start; value <= end; value += step) values.add(value);
  }
  return values;
}

export type ParsedCron = {
  minutes: Field;
  hours: Field;
  days: Field;
  months: Field;
  weekdays: Field;
  /** Cron semantics: when both day fields are restricted, either may match. */
  dayOr: boolean;
};

/** Parses a 5-field cron expression (numbers, `*`, lists, ranges, steps). */
export function parseCron(expression: string): ParsedCron | undefined {
  const fields = expression.trim().split(/\s+/);
  if (fields.length !== 5) return undefined;
  const minutes = parseField(fields[0], 0, 59);
  const hours = parseField(fields[1], 0, 23);
  const days = parseField(fields[2], 1, 31);
  const months = parseField(fields[3], 1, 12);
  const weekdays = parseField(fields[4].replace(/\b7\b/g, '0'), 0, 6);
  if (!minutes || !hours || !days || !months || !weekdays) return undefined;
  return {
    minutes,
    hours,
    days,
    months,
    weekdays,
    dayOr: fields[2] !== '*' && fields[4] !== '*',
  };
}

/** First UTC time strictly after `from` matching the cron expression. */
export function nextCronRun(expression: string, from: Date): Date | undefined {
  const cron = parseCron(expression);
  if (!cron) return undefined;
  const date = new Date(from.getTime());
  date.setUTCSeconds(0, 0);
  date.setUTCMinutes(date.getUTCMinutes() + 1);
  // Each step moves by a minute, an hour or a day: enough to reach a leap day
  // years away, and a bound for a date that never exists (`0 0 31 4 *`).
  for (let step = 0; step < 366 * 24 * 60; step += 1) {
    const dayMatches = cron.dayOr
      ? cron.days.has(date.getUTCDate()) || cron.weekdays.has(date.getUTCDay())
      : cron.days.has(date.getUTCDate()) && cron.weekdays.has(date.getUTCDay());
    if (!cron.months.has(date.getUTCMonth() + 1) || !dayMatches) {
      date.setUTCHours(24, 0, 0, 0);
    } else if (!cron.hours.has(date.getUTCHours())) {
      date.setUTCHours(date.getUTCHours() + 1, 0, 0, 0);
    } else if (!cron.minutes.has(date.getUTCMinutes())) {
      date.setUTCMinutes(date.getUTCMinutes() + 1, 0, 0);
    } else {
      return date;
    }
  }
  return undefined;
}

/**
 * The weekly form `m h * * d` (one minute, hour and weekday), which the
 * dashboard spells out; anything else is shown as the raw expression.
 */
export function weeklySchedule(
  expression: string
): { weekday: number; hour: number; minute: number } | undefined {
  const match = expression.trim().match(/^(\d+)\s+(\d+)\s+\*\s+\*\s+(\d)$/);
  if (!match) return undefined;
  const cron = parseCron(expression);
  if (!cron) return undefined;
  return { minute: Number(match[1]), hour: Number(match[2]), weekday: Number(match[3]) % 7 };
}

export type WorkflowRun = {
  id: number;
  createdAt: string;
  /** `queued`, `in_progress`, `completed`... */
  status: string;
  /** `success`, `failure`, `cancelled`... once completed. */
  conclusion: string | null;
  event: string;
  url: string;
};

export type PullRequestLink = {
  number: number;
  title: string;
  state: 'open' | 'closed' | 'merged';
  url: string;
  createdAt: string;
};

export type ScheduledTaskReport = ScheduledWorkflow & {
  nextRun?: string;
  /** Undefined when GitHub was not asked (no token) or did not answer. */
  runs?: WorkflowRun[];
  pullRequests?: PullRequestLink[];
};

/** Keeps the fields the dashboard shows from `GET .../actions/workflows/{file}/runs`. */
export function parseWorkflowRuns(body: unknown): WorkflowRun[] {
  const runs = (body as { workflow_runs?: unknown[] })?.workflow_runs;
  if (!Array.isArray(runs)) return [];
  return runs.map((run) => {
    const value = run as Record<string, unknown>;
    return {
      id: Number(value.id),
      createdAt: String(value.created_at ?? ''),
      status: String(value.status ?? ''),
      conclusion: typeof value.conclusion === 'string' ? value.conclusion : null,
      event: String(value.event ?? ''),
      url: String(value.html_url ?? ''),
    };
  });
}

/** Keeps the fields the dashboard shows from `GET .../pulls`. */
export function parsePullRequests(body: unknown): PullRequestLink[] {
  if (!Array.isArray(body)) return [];
  return body.map((pull) => {
    const value = pull as Record<string, unknown>;
    return {
      number: Number(value.number),
      title: String(value.title ?? ''),
      state: value.merged_at ? 'merged' : value.state === 'open' ? 'open' : 'closed',
      url: String(value.html_url ?? ''),
      createdAt: String(value.created_at ?? ''),
    };
  });
}

/** `owner/repo` of a GitHub URL, e.g. NEXT_PUBLIC_GITHUB_URL. */
export function githubRepository(url: string | undefined): string | undefined {
  return url?.match(/github\.com\/([^/\s]+\/[^/\s#?]+?)(?:\.git)?\/?(?:[#?].*)?$/)?.[1];
}

async function github(url: string, token: string): Promise<unknown> {
  try {
    const response = await fetch(url, {
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'X-GitHub-Api-Version': '2022-11-28',
      },
      // Statuses change by the minute while a run is going: a short cache only.
      next: { revalidate: 300 },
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) {
      logger.warn('github', `${url}: GitHub answered ${response.status}`);
      return undefined;
    }
    return await response.json();
  } catch (error) {
    logger.warn('github', `${url}: GitHub is unreachable`, error);
    return undefined;
  }
}

/**
 * Every scheduled workflow with its next run, plus its latest runs and pull
 * requests when a token and a repository are known.
 */
export async function scheduledTaskReports(
  repository: string | undefined,
  token: string | undefined,
  now = new Date()
): Promise<ScheduledTaskReport[]> {
  return Promise.all(
    SCHEDULED_WORKFLOWS.map(async (workflow) => {
      const report: ScheduledTaskReport = {
        ...workflow,
        nextRun: nextCronRun(workflow.cron, now)?.toISOString(),
      };
      if (!token || !repository) return report;
      const api = `https://api.github.com/repos/${repository}`;
      const [runs, pulls] = await Promise.all([
        github(`${api}/actions/workflows/${workflow.file}/runs?per_page=5`, token),
        workflow.pullRequestBranch
          ? github(
              `${api}/pulls?state=all&per_page=5&head=${repository.split('/')[0]}:${workflow.pullRequestBranch}`,
              token
            )
          : undefined,
      ]);
      if (runs !== undefined) report.runs = parseWorkflowRuns(runs);
      if (pulls !== undefined) report.pullRequests = parsePullRequests(pulls);
      return report;
    })
  );
}
