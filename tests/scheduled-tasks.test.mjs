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
      ['detect-new-resources.yml', '2026-12-14T05:00:00.000Z', undefined],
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

  const [collector, detection, dependencies] = await scheduledTaskReports('o/r', 'secret');
  assert.deepEqual(collector.runs.map((run) => run.conclusion), ['failure']);
  assert.deepEqual(collector.pullRequests.map((pull) => pull.number), [3]);
  assert.ok(urls.some((url) => url.includes('/repos/o/r/pulls?state=all&per_page=5&head=o:automated-code-snippet-update')));
  // A workflow without a pull request branch never asks for pull requests.
  assert.deepEqual(detection.runs.map((run) => run.id), [9]);
  assert.equal(detection.pullRequests, undefined);
  // A workflow GitHub refused is reported without runs rather than failing.
  assert.equal(dependencies.runs, undefined);
  assert.equal(dependencies.pullRequests, undefined);
});

test('scheduledTaskReports survives an unreachable GitHub', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => {
    throw new TypeError('fetch failed');
  });
  const reports = await scheduledTaskReports('o/r', 'secret', new Date('2026-12-08T10:30:00Z'));
  assert.equal(reports.length, SCHEDULED_WORKFLOWS.length);
  assert.ok(reports.every((report) => report.runs === undefined && report.nextRun));
});

test('parseCron expands lists, ranges and steps', () => {
  const cron = parseCron('0,30 */6 1-3 1,7 1-5/2');
  assert.deepEqual([...cron.minutes], [0, 30]);
  assert.deepEqual([...cron.hours], [0, 6, 12, 18]);
  assert.deepEqual([...cron.days], [1, 2, 3]);
  assert.deepEqual([...cron.months], [1, 7]);
  assert.deepEqual([...cron.weekdays], [1, 3, 5]);
  assert.equal(cron.dayOr, true);
  // A start with a step runs to the end of the field.
  assert.deepEqual([...parseCron('5/20 * * * *').minutes], [5, 25, 45]);
  // Sunday is 0 or 7.
  assert.deepEqual([...parseCron('0 0 * * 7').weekdays], [0]);
  assert.equal(parseCron('0 0 * * *').dayOr, false);
  assert.equal(parseCron('0 0 1 * *').dayOr, false);
});

test('parseCron rejects out of range and malformed fields', () => {
  for (const expression of [
    '* 24 * * *',
    '* * 0 * *',
    '* * 32 * *',
    '* * * 13 *',
    '* * * * 8',
    '5-1 * * * *',
    '*/0 * * * *',
    'a * * * *',
    '1,,2 * * * *',
    '0 0 * * * *',
    '',
  ]) {
    assert.equal(parseCron(expression), undefined, expression);
  }
  // Extra spaces are tolerated.
  assert.ok(parseCron('  0   6 * *  1 '));
});

test('nextCronRun follows the cron rule when both day fields are set', () => {
  // The 15th of the month OR any Monday: from Tuesday the 8th, Monday the 14th comes first.
  const from = new Date('2026-12-08T10:30:00Z');
  assert.equal(nextCronRun('0 0 15 * 1', from).toISOString(), '2026-12-14T00:00:00.000Z');
  // Day of month only.
  assert.equal(nextCronRun('0 0 15 * *', from).toISOString(), '2026-12-15T00:00:00.000Z');
});

test('nextCronRun crosses months and years', () => {
  assert.equal(
    nextCronRun('0 0 1 * *', new Date('2026-12-08T10:30:00Z')).toISOString(),
    '2027-01-01T00:00:00.000Z'
  );
  // A leap day is more than a year away, but it comes.
  assert.equal(
    nextCronRun('0 12 29 2 *', new Date('2026-12-08T00:00:00Z')).toISOString(),
    '2028-02-29T12:00:00.000Z'
  );
  // A date that never exists ends the search instead of looping forever.
  assert.equal(nextCronRun('0 0 31 4 *', new Date('2026-01-01T00:00:00Z')), undefined);
});

test('nextCronRun ignores the seconds of the start date', () => {
  assert.equal(
    nextCronRun('* * * * *', new Date('2026-12-08T10:30:59.999Z')).toISOString(),
    '2026-12-08T10:31:00.000Z'
  );
});

test('weeklySchedule rejects everything but one minute, hour and weekday', () => {
  assert.deepEqual(weeklySchedule(' 15 23 * * 6 '), { minute: 15, hour: 23, weekday: 6 });
  for (const expression of ['0 0 * * *', '0 0 1 * 1', '0 0 * 1 1', '0,30 0 * * 1', '0 25 * * 1', '0 0 * * 8']) {
    assert.equal(weeklySchedule(expression), undefined, expression);
  }
});

test('parseWorkflowRuns and parsePullRequests tolerate partial answers', () => {
  assert.deepEqual(parseWorkflowRuns(null), []);
  assert.deepEqual(parseWorkflowRuns({ workflow_runs: 'x' }), []);
  assert.deepEqual(parseWorkflowRuns({ workflow_runs: [{ id: 3 }] }), [
    { id: 3, createdAt: '', status: '', conclusion: null, event: '', url: '' },
  ]);
  assert.deepEqual(parsePullRequests({ message: 'Not Found' }), []);
  assert.deepEqual(parsePullRequests([{ number: 1 }]), [
    { number: 1, title: '', state: 'closed', url: '', createdAt: '' },
  ]);
});

test('githubRepository ignores the fragments and the query', () => {
  assert.equal(githubRepository('https://github.com/o/r#readme'), 'o/r');
  assert.equal(githubRepository('https://github.com/o/r?tab=1'), 'o/r');
  assert.equal(githubRepository('git@github.com:o/r.git'), undefined);
  assert.equal(githubRepository('https://github.com/o'), undefined);
  assert.equal(githubRepository(''), undefined);
});

test('only the snippet workflow records its runs in sync.json and opens pull requests', () => {
  const collector = SCHEDULED_WORKFLOWS.find((workflow) => workflow.file === 'run-code-collector.yml');
  assert.equal(collector.recordsSync, true);
  assert.equal(collector.pullRequestBranch, 'automated-code-snippet-update');
  const workflow = fs.readFileSync(path.join(ROOT, '.github', 'workflows', collector.file), 'utf8');
  assert.match(workflow, new RegExp(`checkout -b ${collector.pullRequestBranch}`));
  assert.ok(
    SCHEDULED_WORKFLOWS.filter((item) => item !== collector).every(
      (item) => !item.recordsSync && !item.pullRequestBranch
    )
  );
  for (const item of SCHEDULED_WORKFLOWS) assert.ok(parseCron(item.cron), item.file);
});
