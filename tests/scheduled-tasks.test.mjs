/* tests/scheduled-tasks.test.mjs
 *
 * The admin dashboard lists the cron workflows from a constant: these tests
 * keep it in step with .github/workflows and pin the cron arithmetic.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, loadTsModule } from '../scripts/lib/load-ts.mjs';

const {
  SCHEDULED_WORKFLOWS,
  parseCron,
  nextCronRun,
  weeklySchedule,
  parseWorkflowRuns,
  parsePullRequests,
  githubRepository,
  scheduledTaskReports,
} = loadTsModule(path.join(ROOT, 'src', 'lib', 'scheduled-tasks.ts'));

test('SCHEDULED_WORKFLOWS lists every cron workflow with its schedule', () => {
  const directory = path.join(ROOT, '.github', 'workflows');
  const declared = {};
  for (const file of fs.readdirSync(directory)) {
    const content = fs.readFileSync(path.join(directory, file), 'utf8');
    const crons = [...content.matchAll(/^\s*-\s*cron:\s*['"]([^'"]+)['"]/gm)].map((m) => m[1]);
    if (crons.length > 0) declared[file] = crons[0];
  }
  assert.deepEqual(
    Object.fromEntries(SCHEDULED_WORKFLOWS.map((workflow) => [workflow.file, workflow.cron])),
    declared
  );
});

test('nextCronRun finds the next weekly run in UTC', () => {
  // 2026-12-08 is a Tuesday.
  const from = new Date('2026-12-08T10:30:00Z');
  assert.equal(nextCronRun('0 0 * * 0', from).toISOString(), '2026-12-13T00:00:00.000Z');
  assert.equal(nextCronRun('0 6 * * 1', from).toISOString(), '2026-12-14T06:00:00.000Z');
  // Strictly after: a run due right now is next week's.
  assert.equal(
    nextCronRun('0 0 * * 0', new Date('2026-12-13T00:00:00Z')).toISOString(),
    '2026-12-20T00:00:00.000Z'
  );
});

test('nextCronRun handles steps, ranges, lists and day-of-month', () => {
  const from = new Date('2026-12-08T10:31:00Z');
  assert.equal(nextCronRun('*/15 * * * *', from).toISOString(), '2026-12-08T10:45:00.000Z');
  assert.equal(nextCronRun('0 9-17 * * 1-5', from).toISOString(), '2026-12-08T11:00:00.000Z');
  assert.equal(nextCronRun('30 2 1,15 * *', from).toISOString(), '2026-12-15T02:30:00.000Z');
  assert.equal(nextCronRun('0 0 * * 7', from).toISOString(), '2026-12-13T00:00:00.000Z');
});

test('parseCron rejects what it does not understand', () => {
  assert.equal(parseCron('@weekly'), undefined);
  assert.equal(parseCron('61 * * * *'), undefined);
  assert.equal(parseCron('0 0 * *'), undefined);
  assert.equal(nextCronRun('nonsense', new Date()), undefined);
});

test('weeklySchedule spells out only the plain weekly form', () => {
  assert.deepEqual(weeklySchedule('0 6 * * 1'), { minute: 0, hour: 6, weekday: 1 });
  assert.deepEqual(weeklySchedule('0 0 * * 7'), { minute: 0, hour: 0, weekday: 0 });
  assert.equal(weeklySchedule('0 6 * * 1-5'), undefined);
});

test('the GitHub answers are reduced to what the dashboard shows', () => {
  assert.deepEqual(
    parseWorkflowRuns({
      workflow_runs: [
        {
          id: 1,
          created_at: '2026-12-06T00:01:00Z',
          status: 'completed',
          conclusion: 'success',
          event: 'schedule',
          html_url: 'https://github.com/o/r/actions/runs/1',
          extra: 'dropped',
        },
      ],
    }),
    [
      {
        id: 1,
        createdAt: '2026-12-06T00:01:00Z',
        status: 'completed',
        conclusion: 'success',
        event: 'schedule',
        url: 'https://github.com/o/r/actions/runs/1',
      },
    ]
  );
  assert.deepEqual(parseWorkflowRuns({ message: 'Bad credentials' }), []);
  assert.deepEqual(
    parsePullRequests([
      { number: 7, title: 't', state: 'closed', merged_at: '2026-12-07T00:00:00Z', html_url: 'u', created_at: 'c' },
      { number: 8, title: 't', state: 'open', merged_at: null, html_url: 'u', created_at: 'c' },
    ]).map((pull) => pull.state),
    ['merged', 'open']
  );
});

test('githubRepository reads owner/repo from a GitHub URL', () => {
  assert.equal(githubRepository('https://github.com/gogo25171/azure-periodic-table-app'), 'gogo25171/azure-periodic-table-app');
  assert.equal(githubRepository('https://github.com/o/r.git'), 'o/r');
  assert.equal(githubRepository('https://github.com/o/r/'), 'o/r');
  assert.equal(githubRepository('https://example.com/o/r'), undefined);
  assert.equal(githubRepository(undefined), undefined);
});

test('scheduledTaskReports only computes the next runs without a token', async (t) => {
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => {
    throw new Error('GitHub must not be called without a token');
  });
  const reports = await scheduledTaskReports('o/r', undefined, new Date('2026-12-08T10:30:00Z'));
  assert.equal(fetchMock.mock.callCount(), 0);
  assert.deepEqual(
    reports.map((report) => [report.file, report.nextRun, report.runs]),
    [
      ['run-code-collector.yml', '2026-12-13T00:00:00.000Z', undefined],
      ['dependency-check.yml', '2026-12-14T06:00:00.000Z', undefined],
    ]
  );
  // A token without a repository is not enough either.
  assert.equal((await scheduledTaskReports(undefined, 'token'))[0].runs, undefined);
});

test('scheduledTaskReports reads the runs and pull requests with a token', async (t) => {
  const urls = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    urls.push(String(url));
    assert.equal(init.headers.Authorization, 'Bearer secret');
    if (String(url).includes('/pulls')) {
      return Response.json([
        { number: 3, title: 'Automated update', state: 'open', html_url: 'u', created_at: 'c' },
      ]);
    }
    if (String(url).includes('dependency-check')) {
      return new Response('rate limited', { status: 403 });
    }
    return Response.json({
      workflow_runs: [
        { id: 9, created_at: 'c', status: 'completed', conclusion: 'failure', event: 'schedule', html_url: 'u' },
      ],
    });
  });

  const [collector, dependencies] = await scheduledTaskReports('o/r', 'secret');
  assert.deepEqual(collector.runs.map((run) => run.conclusion), ['failure']);
  assert.deepEqual(collector.pullRequests.map((pull) => pull.number), [3]);
  assert.ok(urls.some((url) => url.includes('/repos/o/r/pulls?state=all&per_page=5&head=o:automated-code-snippet-update')));
  // A workflow GitHub refused is reported without runs rather than failing.
  assert.equal(dependencies.runs, undefined);
  assert.equal(dependencies.pullRequests, undefined);
});

test('scheduledTaskReports survives an unreachable GitHub', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => {
    throw new TypeError('fetch failed');
  });
  const reports = await scheduledTaskReports('o/r', 'secret', new Date('2026-12-08T10:30:00Z'));
  assert.equal(reports.length, 2);
  assert.ok(reports.every((report) => report.runs === undefined && report.nextRun));
});
