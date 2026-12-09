"""Offline tests of the network, file and end-to-end parts of the collectors.

Every request is replaced by a fake, so these tests never reach GitHub or the
Terraform registry. Run from the `python/` directory:
python3 -m unittest discover -s tests
"""

import importlib.util
import json
import os
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

import requests

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

import changelog_parser  # noqa: E402
import collector_common  # noqa: E402

spec = importlib.util.spec_from_file_location(
    'terraform_collector', os.path.join(os.path.dirname(HERE), 'terraform-collector.py')
)
terraform_collector = importlib.util.module_from_spec(spec)
spec.loader.exec_module(terraform_collector)


class FakeResponse:
    def __init__(self, status_code=200, text='', payload=None):
        self.status_code = status_code
        self.text = text
        self._payload = payload

    def json(self):
        if self._payload is None:
            raise ValueError('not JSON')
        return self._payload


@mock.patch('collector_common.time.sleep', lambda seconds: None)
class HttpTest(unittest.TestCase):
    def test_retries_rate_limits_and_server_errors(self):
        answers = [FakeResponse(429), FakeResponse(502), FakeResponse(200, 'ok')]
        with mock.patch('collector_common.requests.get', side_effect=answers) as get:
            self.assertEqual(collector_common.fetch_text('https://x'), 'ok')
        self.assertEqual(get.call_count, 3)
        self.assertEqual(get.call_args.kwargs['headers']['User-Agent'], collector_common.HEADERS['User-Agent'])

    def test_a_404_is_an_answer(self):
        with mock.patch('collector_common.requests.get', return_value=FakeResponse(404)) as get:
            self.assertIsNone(collector_common.fetch_text('https://x'))
        self.assertEqual(get.call_count, 1)

    def test_gives_up_after_the_retries(self):
        error = requests.ConnectionError('down')
        with mock.patch('collector_common.requests.get', side_effect=error) as get:
            self.assertIsNone(collector_common.http_get('https://x', retries=2))
        self.assertEqual(get.call_count, 3)

    def test_fetch_json_rejects_invalid_bodies(self):
        with mock.patch('collector_common.requests.get', return_value=FakeResponse(200, 'html')):
            self.assertIsNone(collector_common.fetch_json('https://x'))
        with mock.patch('collector_common.requests.get', return_value=FakeResponse(200, payload={'a': 1})):
            self.assertEqual(collector_common.fetch_json('https://x'), {'a': 1})


class FilesTest(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.root = self.directory.name

    def tearDown(self):
        self.directory.cleanup()

    def test_write_if_changed_and_snapshot(self):
        path = os.path.join(self.root, 'sub', 'a.tf')
        self.assertTrue(collector_common.write_if_changed(path, 'x\n'))
        self.assertFalse(collector_common.write_if_changed(path, 'x\n'))
        self.assertTrue(collector_common.write_if_changed(path, 'y\n'))
        collector_common.write_if_changed(os.path.join(self.root, 'sub', 'b.json'), '{}')
        self.assertEqual(collector_common.snapshot(os.path.join(self.root, 'sub'), '.tf'), {'a.tf': 'y\n'})
        self.assertEqual(collector_common.snapshot(os.path.join(self.root, 'missing'), '.tf'), {})

    def test_load_json_ignores_missing_and_broken_files(self):
        broken = os.path.join(self.root, 'broken.json')
        with open(broken, 'w', encoding='utf-8') as handle:
            handle.write('{ nope')
        self.assertEqual(collector_common.load_json(broken), {})
        self.assertEqual(collector_common.load_json(os.path.join(self.root, 'missing.json')), {})

    def test_snippet_file_name(self):
        self.assertEqual(collector_common.snippet_file_name('My Id', 'terraform'), 'my-id.tf')
        self.assertEqual(collector_common.snippet_file_name('x', 'arm'), 'x.json')

    def test_now_iso(self):
        self.assertRegex(collector_common.now_iso(), r'^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$')


class ClassifyTest(unittest.TestCase):
    def test_compares_the_snippets_before_and_after_the_run(self):
        results = {
            'new': {'file': 'new.tf', 'status': None},
            'changed': {'file': 'changed.tf', 'status': None},
            'same': {'file': 'same.tf', 'status': None},
            'never-written': {'file': 'never.tf', 'status': None},
            'manual': {'file': 'manual.tf', 'status': 'manual'},
            'gone': {'file': 'gone.tf', 'status': 'not-found'},
        }
        before = {'changed.tf': 'a', 'same.tf': 'a', 'manual.tf': 'a'}
        after = {'new.tf': 'a', 'changed.tf': 'b', 'same.tf': 'a', 'manual.tf': 'reformatted'}
        statuses = {k: v['status'] for k, v in collector_common.classify(results, before, after).items()}
        self.assertEqual(statuses, {
            'new': 'added', 'changed': 'modified', 'same': 'unchanged',
            'never-written': 'no-example', 'manual': 'manual', 'gone': 'not-found',
        })


class UpdateSyncEdgeTest(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.path = os.path.join(self.directory.name, 'sync.json')
        patcher = mock.patch.object(collector_common, 'sync_path', lambda cloud: self.path)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.addCleanup(self.directory.cleanup)

    def run_sync(self, version, collected_at, statuses):
        section = {'provider': {'source': 'ovh/ovh'}, 'collectedAt': collected_at, 'version': version}
        results = {i: {'type': f'ovh_{i}', 'status': s} for i, s in statuses.items()}
        return collector_common.update_sync('ovh', 'terraform', section, results)

    def test_starts_over_on_an_unknown_schema(self):
        with open(self.path, 'w', encoding='utf-8') as handle:
            json.dump({'schema': 0, 'terraform': {'history': [{'collectedAt': 'old'}]}}, handle)
        self.run_sync('1.0.0', '2026-01-01T00:00:00Z', {'a': 'added'})
        with open(self.path, encoding='utf-8') as handle:
            data = json.load(handle)
        self.assertEqual(data['schema'], collector_common.SYNC_SCHEMA)
        self.assertEqual([run['collectedAt'] for run in data['terraform']['history']], ['2026-01-01T00:00:00Z'])

    def test_keeps_a_bounded_history(self):
        for week in range(collector_common.HISTORY_LENGTH + 5):
            self.run_sync(f'1.{week}.0', f'2026-01-{week + 1:02d}T00:00:00Z', {'a': 'modified'})
        with open(self.path, encoding='utf-8') as handle:
            history = json.load(handle)['terraform']['history']
        self.assertEqual(len(history), collector_common.HISTORY_LENGTH)
        self.assertEqual(history[0]['version'], f'1.{collector_common.HISTORY_LENGTH + 4}.0')

    def test_a_run_without_release_records_no_version(self):
        run = self.run_sync(None, '2026-01-01T00:00:00Z', {'a': 'added'})
        self.assertNotIn('version', run)
        with open(self.path, encoding='utf-8') as handle:
            resource = json.load(handle)['terraform']['resources']['a']
        self.assertNotIn('changedIn', resource)
        self.assertEqual(resource['changedAt'], '2026-01-01T00:00:00Z')


class ChangelogParserEdgeTest(unittest.TestCase):
    def test_parse_date(self):
        self.assertEqual(changelog_parser.parse_date('December 3, 2026'), '2026-12-03')
        self.assertEqual(changelog_parser.parse_date('Dec 3, 2026'), '2026-12-03')
        self.assertEqual(changelog_parser.parse_date('2026-12-03'), '2026-12-03')
        self.assertIsNone(changelog_parser.parse_date('Unreleased'))
        self.assertIsNone(changelog_parser.parse_date(None))

    def test_version_key_orders_releases_and_tolerates_garbage(self):
        versions = ['1.10.0', '1.9.0', '1.10.0-beta1', '2.0.0']
        self.assertEqual(sorted(versions, key=changelog_parser.version_key), ['1.9.0', '1.10.0-beta1', '1.10.0', '2.0.0'])
        self.assertEqual(changelog_parser.version_key('main'), (0, 0, 0, 1))

    def test_section_kind(self):
        kinds = {
            'BREAKING CHANGES:': 'breaking', 'NOTES:': 'note', 'FEATURES:': 'feature',
            'ENHANCEMENTS:': 'enhancement', 'BUG FIXES:': 'bugfix', 'DEPRECATIONS:': 'deprecation',
            '🎉 Features:': 'feature', '🐜 Bug fixes:': 'bugfix', 'Misc:': 'other',
        }
        for title, kind in kinds.items():
            self.assertEqual(changelog_parser.section_kind(title), kind, title)

    def test_clean_text_drops_links_and_truncates(self):
        text = changelog_parser.clean_text('**fix** `x` ([#12](https://github.com/o/r/issues/12))')
        self.assertEqual(text, 'fix `x`')
        self.assertTrue(changelog_parser.clean_text('a' * 400).endswith('…'))

    def test_reads_the_google_layout_and_several_new_resources(self):
        changelog = (
            '## 8.12.0 (December 2, 2026)\n\n'
            'FEATURES:\n\n'
            '* **New Resource:** `google_a`, `google_b`\n\n'
            'ENHANCEMENTS:\n\n'
            '* compute: added `foo` field to `google_compute_instance` resource ([#1](u))\n'
            '* compute: added `bar` field to `google_compute_instance` data source ([#2](u))\n'
        )
        history = changelog_parser.build_resource_history(
            [changelog], {'google_a', 'google_b', 'google_compute_instance'}
        )
        self.assertEqual(history['google_a']['since'], '8.12.0')
        self.assertEqual(history['google_b']['since'], '8.12.0')
        self.assertEqual(history['google_compute_instance']['total'], 1)

    def test_merges_several_files_without_duplicates(self):
        old = '## 3.0.0 (January 1, 2022)\n\nFEATURES:\n\n* **New Resource:** `x_thing`\n'
        new = '## 4.0.0 (January 1, 2024)\n\nBUG FIXES:\n\n* `x_thing` - fix\n'
        history = changelog_parser.build_resource_history([new, old, new], {'x_thing'})['x_thing']
        self.assertEqual(history['since'], '3.0.0')
        self.assertEqual(history['total'], 2)
        self.assertEqual(history['changes'][0]['version'], '4.0.0')

    def test_an_empty_or_foreign_changelog_yields_nothing(self):
        self.assertEqual(changelog_parser.build_resource_history([''], {'x_thing'}), {})
        self.assertEqual(changelog_parser.build_resource_history(['# Notes\n\n* text'], {'x_thing'}), {})


class CollectorHelpersTest(unittest.TestCase):
    def test_docs_path(self):
        self.assertEqual(
            terraform_collector.docs_path({'provider': 'azurerm'}, 'storage_account'),
            'website/docs/r/storage_account.html.markdown',
        )
        self.assertEqual(
            terraform_collector.docs_path({'provider': 'ovh', 'namespace': 'ovh'}, 'x'), 'docs/resources/x.md'
        )

    def test_github_repo(self):
        self.assertEqual(terraform_collector.github_repo('https://github.com/ovh/terraform-provider-ovh'), 'ovh/terraform-provider-ovh')
        self.assertIsNone(terraform_collector.github_repo('https://example.com/x'))

    def test_extract_resource_from_terraform_url_ignores_foreign_links(self):
        self.assertEqual(terraform_collector.extract_resource_from_terraform_url(''), (None, None))
        self.assertEqual(terraform_collector.extract_resource_from_terraform_url('https://example.com'), (None, None))

    def test_latest_release(self):
        with mock.patch.object(terraform_collector, 'fetch_json', return_value={'version': '2.26.0', 'published_at': 'p', 'source': 'https://github.com/ovh/terraform-provider-ovh'}):
            release = terraform_collector.latest_release({'provider': 'ovh', 'namespace': 'ovh'})
        self.assertEqual(release, {'version': '2.26.0', 'publishedAt': 'p', 'repository': 'https://github.com/ovh/terraform-provider-ovh'})
        with mock.patch.object(terraform_collector, 'fetch_json', return_value={'errors': ['Not Found']}):
            self.assertIsNone(terraform_collector.latest_release({'provider': 'nope'}))

    def test_tag_commit_prefers_the_peeled_commit(self):
        output = 'aaa\trefs/tags/v1.0.0\nbbb\trefs/tags/v1.0.0^{}\n'
        done = subprocess.CompletedProcess([], 0, stdout=output)
        with mock.patch.object(terraform_collector.subprocess, 'run', return_value=done):
            self.assertEqual(terraform_collector.tag_commit('o/r', 'v1.0.0'), 'bbb')
        with mock.patch.object(terraform_collector.subprocess, 'run', return_value=subprocess.CompletedProcess([], 0, stdout='')):
            self.assertIsNone(terraform_collector.tag_commit('o/r', 'v9.9.9'))

    def test_tag_commit_falls_back_to_the_github_api(self):
        with mock.patch.object(terraform_collector.subprocess, 'run', side_effect=FileNotFoundError), \
                mock.patch.object(terraform_collector, 'fetch_json', return_value={'sha': 'ccc'}) as fetch:
            self.assertEqual(terraform_collector.tag_commit('o/r', 'v1.0.0'), 'ccc')
        self.assertIn('/repos/o/r/commits/v1.0.0', fetch.call_args.args[0])

    def test_extract_blocks_skips_heredocs(self):
        content = (
            'resource "aws_iam_policy" "example" {\n'
            '  policy = <<EOF\n{\n  "a": 1\n}\nEOF\n'
            '}\n\nresource "aws_other" "x" {\n}\n'
        )
        blocks = terraform_collector.extract_blocks(content, r'^resource\s+"aws_iam_policy"')
        self.assertEqual(len(blocks), 1)
        self.assertTrue(blocks[0].endswith('EOF\n}'))

    def test_keeps_the_data_and_locals_blocks_the_resource_uses(self):
        content = (
            'data "x_zone" "example" {\n}\n\n'
            'locals {\n  a = 1\n}\n\n'
            'resource "x_thing" "example" {\n  zone = data.x_zone.example.id\n  a = local.a\n}\n'
        )
        result = terraform_collector.extract_resources_and_data(content, 'x_thing')
        self.assertTrue(result.startswith('data "x_zone"'))
        self.assertIn('locals {', result)

    def test_format_terraform_code_keeps_heredocs_verbatim(self):
        code = 'resource "x" "y" {\npolicy = <<EOF\n  keep\nEOF\nblock {\na = 1\n}\n}'
        self.assertEqual(
            terraform_collector.format_terraform_code(code),
            'resource "x" "y" {\n  policy = <<EOF\n  keep\nEOF\n  block {\n    a = 1\n  }\n}',
        )

    def test_appends_tags_when_the_page_documents_them(self):
        code = 'resource "x" "y" {\n  name = "a"\n}'
        self.assertIn('tags = var.tags', terraform_collector.append_tags_if_supported('* `tags` - (Optional)\n tags - x', code))
        self.assertNotIn('tags', terraform_collector.append_tags_if_supported('no tags here', code))


class CollectChangelogTest(unittest.TestCase):
    def test_reads_the_major_files_and_the_linked_branches(self):
        pages = {
            'https://raw.githubusercontent.com/o/r/v4.1.0/CHANGELOG.md': (
                '## 4.1.0 (January 1, 2026)\n\nBUG FIXES:\n\n* `x_thing` - fix\n\n'
                'Older releases: https://github.com/o/r/blob/release/3.x/CHANGELOG.md\n'
            ),
            'https://raw.githubusercontent.com/o/r/v4.1.0/CHANGELOG-v2.md': (
                '## 2.0.0 (January 1, 2020)\n\nFEATURES:\n\n* **New Resource:** `x_thing`\n'
            ),
            'https://raw.githubusercontent.com/o/r/release/3.x/CHANGELOG.md': (
                '## 3.0.0 (January 1, 2022)\n\nENHANCEMENTS:\n\n* `x_thing` - add `y`\n'
            ),
        }
        with mock.patch.object(terraform_collector, 'fetch_text', side_effect=pages.get):
            changelog = terraform_collector.collect_changelog('o/r', 'v4.1.0', 4, {'x_thing'})
        self.assertEqual(len(changelog['files']), 3)
        thing = changelog['resources']['x_thing']
        self.assertEqual(thing['since'], '2.0.0')
        self.assertEqual([change['version'] for change in thing['changes']], ['4.1.0', '3.0.0', '2.0.0'])

    def test_a_provider_without_changelog_has_none(self):
        with mock.patch.object(terraform_collector, 'fetch_text', return_value=None):
            self.assertIsNone(terraform_collector.collect_changelog('o/r', 'v1.0.0', 1, {'x_thing'}))


DATA_FILE = """export const columns = [{ items: [
  {
    id: 'demo-thing',
    slug: 'thing-',
    terraformUrl: 'https://registry.terraform.io/providers/demo/demo/latest/docs/resources/thing',
  },
  {
    id: 'demo-hand',
    slug: 'hand-',
    terraformUrl: 'https://registry.terraform.io/providers/demo/demo/latest/docs/resources/hand',
  },
  {
    id: 'demo-gone',
    slug: 'gone-',
    terraformUrl: 'https://registry.terraform.io/providers/demo/demo/latest/docs/resources/gone',
  },
  {
    id: 'demo-no-url',
    slug: 'nourl-',
  },
] }];
"""

THING_PAGE = """# demo_thing

```hcl
resource "demo_thing" "example" {
  name = "example"
  tags = {
    a = "b"
  }
}
```
"""

HAND_PAGE = """# demo_hand

~> **Note:** This resource is deprecated, use `demo_thing` instead.

```hcl
resource "demo_hand" "example" {
  name = "example"
}
```
"""


class CollectCloudTest(unittest.TestCase):
    """One provider collected end to end in a temporary copy of the layout."""

    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        root = self.directory.name
        os.makedirs(os.path.join(root, 'python'))
        os.makedirs(os.path.join(root, 'src', 'app', 'data'))
        with open(os.path.join(root, 'src', 'app', 'data', 'demo.ts'), 'w', encoding='utf-8') as handle:
            handle.write(DATA_FILE)
        hand = os.path.join(root, 'public', 'demo', 'code', 'terraform', 'demo-hand.tf')
        os.makedirs(os.path.dirname(hand))
        with open(hand, 'w', encoding='utf-8') as handle:
            handle.write('# written by hand\n')
        manual = os.path.join(root, 'manual-snippets.json')
        with open(manual, 'w', encoding='utf-8') as handle:
            json.dump({'demo': {'demo-hand': 'kept'}}, handle)

        previous = os.getcwd()
        os.chdir(os.path.join(root, 'python'))
        self.addCleanup(os.chdir, previous)
        self.public = os.path.join(root, 'public', 'demo', 'code')

        pages = {
            'https://raw.githubusercontent.com/demo/terraform-provider-demo/v1.2.0/docs/resources/thing.md': THING_PAGE,
            'https://raw.githubusercontent.com/demo/terraform-provider-demo/v1.2.0/docs/resources/hand.md': HAND_PAGE,
            'https://raw.githubusercontent.com/demo/terraform-provider-demo/v1.2.0/CHANGELOG.md': (
                '## 1.2.0 (December 1, 2026)\n\nFEATURES:\n\n* **New Resource:** `demo_thing`\n'
            ),
        }
        release = {'version': '1.2.0', 'publishedAt': 'p', 'repository': 'https://github.com/demo/terraform-provider-demo'}
        for target, value in (
            ('MANUAL_SNIPPETS', manual),
            ('latest_release', mock.Mock(return_value=release)),
            ('tag_commit', mock.Mock(return_value='abc123')),
            ('fetch_text', mock.Mock(side_effect=pages.get)),
        ):
            patcher = mock.patch.object(terraform_collector, target, value)
            patcher.start()
            self.addCleanup(patcher.stop)
        no_terraform = mock.patch.object(terraform_collector.subprocess, 'run', side_effect=FileNotFoundError)
        no_terraform.start()
        self.addCleanup(no_terraform.stop)

    def read(self, name):
        with open(os.path.join(self.public, name), encoding='utf-8') as handle:
            return handle.read()

    def test_collects_the_snippets_and_records_the_run(self):
        cloud = {'name': 'demo', 'provider': 'demo', 'namespace': 'demo'}
        terraform_collector.collect_cloud(cloud)

        self.assertEqual(
            self.read('terraform/demo-thing.tf'),
            'resource "demo_thing" "main" {\n  name = "thing-${local.naming_suffix}"\n  tags = var.tags\n}',
        )
        self.assertEqual(self.read('terraform/demo-hand.tf'), '# written by hand\n')

        sync = json.loads(self.read('sync.json'))['terraform']
        self.assertEqual((sync['version'], sync['ref'], sync['commit']), ('1.2.0', 'v1.2.0', 'abc123'))
        self.assertEqual(sync['provider']['source'], 'demo/demo')
        self.assertEqual(sync['resources']['demo-thing'], {
            'type': 'demo_thing', 'changedIn': '1.2.0', 'changedAt': sync['collectedAt'],
        })
        self.assertTrue(sync['resources']['demo-hand']['manual'])
        self.assertEqual(sync['resources']['demo-hand']['deprecated']['replacement'], 'demo_thing')
        self.assertEqual(sync['resources']['demo-gone']['error'], 'not-found')
        self.assertNotIn('demo-no-url', sync['resources'])
        self.assertEqual(sync['history'][0]['added'], ['demo-thing'])
        self.assertEqual(sync['history'][0]['failed'], ['demo-gone'])

        changelog = json.loads(self.read('changelog.json'))
        self.assertEqual(changelog['ref'], 'v1.2.0')
        self.assertEqual(changelog['resources']['demo_thing']['since'], '1.2.0')

        # The same run again changes nothing and rewrites nothing.
        before = self.read('sync.json')
        terraform_collector.collect_cloud(cloud)
        self.assertEqual(self.read('sync.json'), before)

    def test_without_a_release_tag_no_version_is_claimed(self):
        terraform_collector.tag_commit.return_value = None
        terraform_collector.fetch_text.side_effect = lambda url: (
            THING_PAGE if url.endswith('/main/docs/resources/thing.md') else None
        )
        terraform_collector.collect_cloud({'name': 'demo', 'provider': 'demo', 'namespace': 'demo'})
        sync = json.loads(self.read('sync.json'))['terraform']
        self.assertNotIn('version', sync)
        self.assertNotIn('ref', sync)
        self.assertIsNone(sync['changelog'])
        self.assertFalse(os.path.exists(os.path.join(self.public, 'changelog.json')))
        self.assertIn('demo-thing', sync['history'][0]['added'])

    def test_skips_the_provider_when_the_registry_does_not_answer(self):
        cloud = {'name': 'demo', 'provider': 'demo', 'namespace': 'demo'}
        terraform_collector.latest_release.return_value = None
        self.assertIsNone(terraform_collector.collect_cloud(cloud))
        self.assertFalse(os.path.exists(os.path.join(self.public, 'sync.json')))
        self.assertFalse(os.path.exists(os.path.join(self.public, 'terraform', 'demo-thing.tf')))
        terraform_collector.fetch_text.assert_not_called()

    def test_keeps_the_recorded_release_when_the_tag_lookup_fails(self):
        cloud = {'name': 'demo', 'provider': 'demo', 'namespace': 'demo'}
        run = terraform_collector.collect_cloud(cloud)
        self.assertEqual(run['version'], '1.2.0')
        before = self.read('sync.json')

        # A newer release whose tag cannot be resolved (GitHub down): the
        # default branch is not read and the recorded run stays.
        terraform_collector.latest_release.return_value = {
            'version': '1.3.0', 'publishedAt': 'p', 'repository': 'https://github.com/demo/terraform-provider-demo',
        }
        terraform_collector.tag_commit.return_value = None
        self.assertIsNone(terraform_collector.collect_cloud(cloud))
        self.assertEqual(self.read('sync.json'), before)


class SkipReasonTest(unittest.TestCase):
    release = {'version': '2.0.0', 'publishedAt': None, 'repository': 'https://github.com/a/terraform-provider-b'}

    def test_collects_when_the_tag_is_resolved(self):
        self.assertIsNone(terraform_collector.skip_reason(self.release, 'abc', {'version': '1.0.0'}))
        self.assertIsNone(terraform_collector.skip_reason(self.release, 'abc', None))

    def test_skips_without_a_registry_answer(self):
        self.assertIn('registry', terraform_collector.skip_reason(None, None, None))
        self.assertIn('registry', terraform_collector.skip_reason(None, None, {'version': '1.0.0'}))

    def test_skips_a_missing_tag_only_when_a_release_was_recorded(self):
        reason = terraform_collector.skip_reason(self.release, None, {'version': '1.0.0'})
        self.assertIn('v2.0.0', reason)
        self.assertIn('1.0.0', reason)
        # Never collected, or always read on the default branch: the provider
        # may tag otherwise, the default branch is read.
        self.assertIsNone(terraform_collector.skip_reason(self.release, None, None))
        self.assertIsNone(terraform_collector.skip_reason(self.release, None, {'collectedAt': 'x'}))


if __name__ == '__main__':
    unittest.main()
