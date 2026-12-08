/* tests/resource-code.test.mjs
 *
 * The snippet files written by the collectors under public/<provider>/code/
 * win over the inline strings of the data files, on the side panel and on the
 * detailed page alike.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT, loadTsModule } from '../scripts/lib/load-ts.mjs';

const { readCodeSnippets } = loadTsModule(path.join(ROOT, 'src', 'lib', 'resource-code.ts'));

function fixtureRoot(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'resource-code-'));
  for (const [relative, content] of Object.entries(files)) {
    const file = path.join(root, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }
  return root;
}

test('a snippet file wins over the inline string, per language', (t) => {
  const root = fixtureRoot({
    'public/azure/code/terraform/demo.tf': 'resource "from_file" "x" {}',
    'public/azure/code/arm/demo.json': '{ "from": "file" }',
  });
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const snippets = readCodeSnippets(
    'azure',
    { id: 'demo', terraformCode: 'inline tf', bicepCode: 'inline bicep', armCode: 'inline arm' },
    root
  );
  assert.deepEqual(snippets, {
    terraformCode: 'resource "from_file" "x" {}',
    bicepCode: 'inline bicep',
    armCode: '{ "from": "file" }',
  });
});

test('missing files and missing inline strings give empty snippets', (t) => {
  const root = fixtureRoot({});
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  assert.deepEqual(readCodeSnippets('aws', { id: 'aws-demo', terraformCode: '' }, root), {
    terraformCode: '',
    bicepCode: '',
    armCode: '',
  });
});

test('the files of another provider are not read', (t) => {
  const root = fixtureRoot({ 'public/aws/code/terraform/demo.tf': 'aws file' });
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  assert.equal(readCodeSnippets('azure', { id: 'demo', terraformCode: 'inline' }, root).terraformCode, 'inline');
});

test('the real Azure snippets are read from public/', () => {
  const expected = fs.readFileSync(
    path.join(ROOT, 'public', 'azure', 'code', 'terraform', 'storage-account.tf'),
    'utf8'
  );
  const snippets = readCodeSnippets('azure', { id: 'storage-account', terraformCode: '' }, ROOT);
  assert.equal(snippets.terraformCode, expected);
  assert.ok(snippets.armCode.trim().startsWith('{'));
});
