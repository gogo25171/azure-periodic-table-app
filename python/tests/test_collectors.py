"""Unit tests of the collector helpers, offline.

Run from the `python/` directory: python3 -m unittest discover -s tests
"""

import importlib.util
import json
import os
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

import collector_common  # noqa: E402
from changelog_parser import build_resource_history, parse_changelog  # noqa: E402

spec = importlib.util.spec_from_file_location(
    'terraform_collector', os.path.join(os.path.dirname(HERE), 'terraform-collector.py')
)
terraform_collector = importlib.util.module_from_spec(spec)
spec.loader.exec_module(terraform_collector)

AZURERM = """
## 5.17.0 (Unreleased)

FEATURES:

* **New Resource**: `azurerm_future_thing` ([#1](https://github.com/x/y/issues/1))

## 5.16.0 (December 3, 2026)

FEATURES:

* **New Resource**: `azurerm_machine_learning_registry` ([#32613](https://github.com/x/y/issues/32613))
* **New Data Source**: `azurerm_storage_account_thing` ([#2](https://github.com/x/y/issues/2))

ENHANCEMENTS:

* `azurerm_public_ip_prefix` - add support for the `edge_zone` property ([#33272](https://github.com/x/y/issues/33272))
* Data Source: `azurerm_public_ip_prefix` - export `edge_zone` ([#3](https://github.com/x/y/issues/3))

BREAKING CHANGES:

* `azurerm_machine_learning_registry`, `azurerm_public_ip_prefix` - `sku` is now required
"""

AWS = """
## 6.75.0 (November 27, 2026)

ENHANCEMENTS:

* resource/aws_s3_bucket: Add `foo` argument ([#4](https://github.com/x/y/issues/4))
* data-source/aws_s3_bucket: Add `foo` attribute ([#5](https://github.com/x/y/issues/5))
"""

OVH = """
## 2.26.0 (November 25, 2026)

🎉 Features:

* __New Resource:__ `ovh_cloud_project_volume`
* __New Datasource:__ `ovh_cloud_project_volume`

🐜 Bug fixes:

* `r/ovh_cloud_project_volume`, `d/ovh_cloud_project_volume`: fix the `size` drift
"""


class ChangelogParserTest(unittest.TestCase):
    def test_skips_unreleased_sections_and_data_sources(self):
        entries = list(parse_changelog(AZURERM))
        types = {t for entry in entries for t in entry[3]}
        self.assertNotIn('azurerm_future_thing', types)
        self.assertNotIn('azurerm_storage_account_thing', types)
        self.assertTrue(all(entry[0] == '5.16.0' and entry[1] == '2026-12-03' for entry in entries))

    def test_builds_the_history_of_each_resource(self):
        history = build_resource_history(
            [AZURERM], {'azurerm_machine_learning_registry', 'azurerm_public_ip_prefix'}
        )
        registry = history['azurerm_machine_learning_registry']
        self.assertEqual(registry['since'], '5.16.0')
        self.assertEqual({change['kind'] for change in registry['changes']}, {'feature', 'breaking'})
        prefix = history['azurerm_public_ip_prefix']
        self.assertNotIn('since', prefix)
        self.assertEqual(prefix['firstSeen'], '5.16.0')
        # The data source line is not counted for the resource.
        self.assertEqual(prefix['total'], 2)
        self.assertIn('`edge_zone`', prefix['changes'][-1]['text'] + prefix['changes'][0]['text'])
        self.assertNotIn('](', json.dumps(prefix))

    def test_reads_the_aws_layout(self):
        history = build_resource_history([AWS], {'aws_s3_bucket'})
        self.assertEqual(history['aws_s3_bucket']['total'], 1)
        self.assertEqual(history['aws_s3_bucket']['changes'][0]['kind'], 'enhancement')

    def test_reads_the_ovh_layout(self):
        history = build_resource_history([OVH], {'ovh_cloud_project_volume'})
        volume = history['ovh_cloud_project_volume']
        self.assertEqual(volume['since'], '2.26.0')
        self.assertEqual([change['kind'] for change in volume['changes']], ['feature', 'bugfix'])

    def test_keeps_the_newest_changes_only(self):
        changelog = '\n'.join(
            f"## 1.{minor}.0 (January 1, 2026)\n\nBUG FIXES:\n\n* `x_thing` - fix {minor}\n"
            for minor in range(15)
        )
        thing = build_resource_history([changelog], {'x_thing'}, max_changes=3)['x_thing']
        self.assertEqual(thing['total'], 15)
        self.assertEqual([change['version'] for change in thing['changes']], ['1.14.0', '1.13.0', '1.12.0'])


class TerraformTypeTest(unittest.TestCase):
    def test_prefixes_the_page_name(self):
        self.assertEqual(terraform_collector.terraform_type('azurerm', 'storage_account'), 'azurerm_storage_account')

    def test_keeps_a_page_named_after_the_full_type(self):
        self.assertEqual(
            terraform_collector.terraform_type('google', 'google_service_account', ''), 'google_service_account'
        )

    def test_prefers_the_declared_type(self):
        self.assertEqual(
            terraform_collector.terraform_type('google', 'google_project_iam', 'google_project_iam_member'),
            'google_project_iam_member',
        )
        # Azure declares an ARM namespace there, not a Terraform type.
        self.assertEqual(
            terraform_collector.terraform_type('azurerm', 'redis_cache', 'microsoft.cache'), 'azurerm_redis_cache'
        )

    def test_reads_pinned_documentation_links(self):
        url = 'https://registry.terraform.io/providers/hashicorp/azurerm/2.99.0/docs/resources/data_lake_store'
        self.assertEqual(terraform_collector.extract_resource_from_terraform_url(url), ('data_lake_store', '2.99.0'))


class TransformSnippetTest(unittest.TestCase):
    PAGE = (
        "# google_project_iam\n\n"
        "```hcl\nresource \"google_project_iam_policy\" \"project\" {\n  project = \"x\"\n}\n```\n\n"
        "```hcl\nresource \"google_project_iam_member\" \"example\" {\n  project = \"x\"\n"
        "  member  = google_service_account.example.email\n}\n```\n"
    )

    def test_reads_past_examples_of_other_types(self):
        snippet = terraform_collector.transform_snippet(self.PAGE, 'iam-', 'google_project_iam_member')
        self.assertIn('resource "google_project_iam_member" "main"', snippet)
        self.assertIn('google_service_account.main.email', snippet)
        self.assertNotIn('google_project_iam_policy', snippet)

    def test_returns_none_without_a_matching_block(self):
        self.assertIsNone(terraform_collector.transform_snippet(self.PAGE, 'x-', 'google_storage_bucket'))


class SubstituteValuesTest(unittest.TestCase):
    SUBSTITUTIONS = {'name': '"db-${local.naming_suffix}"', 'location': 'var.location', 'tags': 'var.tags'}

    def test_only_replaces_the_top_level_attributes(self):
        code = (
            'resource "azurerm_cosmosdb_account" "example" {\n'
            '  name     = "example-cosmos"\n'
            '  location = "westeurope" # region\n'
            '  capabilities {\n'
            '    name = "EnableMongo"\n'
            '  }\n'
            '  tags = {\n'
            '    environment = "test"\n'
            '  }\n'
            '}\n'
        )
        result = terraform_collector.substitute_values(code, 'db-', self.SUBSTITUTIONS)
        self.assertIn('  name = "db-${local.naming_suffix}"', result)
        self.assertIn('  location = var.location', result)
        self.assertIn('    name = "EnableMongo"', result)
        self.assertIn('  tags = var.tags\n}', result)
        self.assertNotIn('environment', result)

    def test_ignores_braces_in_strings_and_heredocs(self):
        code = (
            'resource "x_policy" "example" {\n'
            '  policy = <<EOF\n'
            '{\n'
            '  "name": "inside"\n'
            '}\n'
            'EOF\n'
            '  pattern = "{"\n'
            '  name = "example"\n'
            '}\n'
        )
        result = terraform_collector.substitute_values(code, 'p-', self.SUBSTITUTIONS)
        self.assertIn('  "name": "inside"', result)
        self.assertIn('  name = "db-${local.naming_suffix}"', result)


class FindDeprecationTest(unittest.TestCase):
    def test_reads_the_notice_and_the_replacement(self):
        page = (
            "---\nsubcategory: Dedicated\n---\n\n# ovh_dedicated_server_update\n\n"
            "~> **WARNING** This resource is deprecated and will be removed in the next major version. "
            "Please use `ovh_dedicated_server` instead.\n\n## Example Usage\n"
        )
        notice = terraform_collector.find_deprecation(page, 'ovh_dedicated_server_update', 'ovh')
        self.assertEqual(notice['replacement'], 'ovh_dedicated_server')
        self.assertTrue(notice['text'].startswith('This resource is deprecated'))

    def test_reads_a_callout_about_a_deprecated_resource(self):
        page = (
            "# azurerm_frontdoor\n\n"
            "!> **Note:** This deploys an Azure Front Door (classic) resource which has been deprecated "
            "and will receive security updates only.\n\n"
            "!> **Note:** The `custom_https_provisioning_enabled` field has been deprecated.\n\n"
            "## Example Usage\n"
        )
        notice = terraform_collector.find_deprecation(page, 'azurerm_frontdoor', 'azurerm')
        self.assertTrue(notice['text'].startswith('This deploys an Azure Front Door (classic)'))
        self.assertNotIn('replacement', notice)

    def test_ignores_property_notices_and_later_sections(self):
        page = (
            "# azurerm_storage_account\n\n"
            "-> **Note:** The `azurerm_storage_account` argument `queue_properties` is deprecated.\n\n"
            "!> **Note:** Support for the CDN (classic) `sku` `Standard_Microsoft` will be deprecated, "
            "classic resources will no longer be available.\n\n"
            "## Arguments Reference\n\n* `foo` - (Deprecated) this resource field will be removed.\n"
        )
        self.assertIsNone(terraform_collector.find_deprecation(page, 'azurerm_storage_account', 'azurerm'))


class ReadItemsTest(unittest.TestCase):
    def test_does_not_borrow_a_field_from_the_next_resource(self):
        with tempfile.NamedTemporaryFile('w', suffix='.ts', delete=False, encoding='utf-8') as handle:
            handle.write(
                "export const columns = [{ items: [\n"
                "  {\n    id: 'a',\n    slug: 'a-',\n  },\n"
                "  {\n    id: 'b',\n    slug: 'b-',\n    terraformUrl:\n      'https://x/y',\n  },\n"
                "] }];\n"
            )
        try:
            items = collector_common.read_items(handle.name, ['slug', 'terraformUrl'])
        finally:
            os.unlink(handle.name)
        self.assertEqual(items, [
            {'id': 'a', 'slug': 'a-', 'terraformUrl': ''},
            {'id': 'b', 'slug': 'b-', 'terraformUrl': 'https://x/y'},
        ])


class UpdateSyncTest(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.path = os.path.join(self.directory.name, 'sync.json')
        self.original = collector_common.sync_path
        collector_common.sync_path = lambda cloud: self.path

    def tearDown(self):
        collector_common.sync_path = self.original
        self.directory.cleanup()

    def run_sync(self, version, collected_at, statuses):
        section = {'provider': {'source': 'hashicorp/azurerm'}, 'collectedAt': collected_at, 'version': version}
        results = {
            resource_id: {'type': f'azurerm_{resource_id}', 'status': status}
            for resource_id, status in statuses.items()
        }
        return collector_common.update_sync('azure', 'terraform', section, results)

    def read(self):
        with open(self.path, encoding='utf-8') as handle:
            return json.load(handle)['terraform']

    def test_records_the_runs_and_the_last_change_of_each_snippet(self):
        self.run_sync('1.0.0', '2026-01-01T00:00:00Z', {'a': 'added', 'b': 'added'})
        self.run_sync('1.1.0', '2026-01-08T00:00:00Z', {'a': 'modified', 'b': 'unchanged', 'c': 'added'})
        section = self.read()
        self.assertEqual(section['version'], '1.1.0')
        self.assertEqual(section['resources']['a']['changedIn'], '1.1.0')
        self.assertEqual(section['resources']['b']['changedIn'], '1.0.0')
        self.assertEqual(section['history'][0]['modified'], ['a'])
        self.assertEqual(section['history'][0]['added'], ['c'])
        self.assertEqual(len(section['history']), 2)

    def test_does_not_rewrite_a_run_that_changed_nothing(self):
        self.run_sync('1.0.0', '2026-01-01T00:00:00Z', {'a': 'added'})
        self.assertIsNone(self.run_sync('1.0.0', '2026-01-08T00:00:00Z', {'a': 'unchanged'}))
        self.assertEqual(self.read()['collectedAt'], '2026-01-01T00:00:00Z')
        # A new release is worth a run even when no snippet changed.
        self.assertIsNotNone(self.run_sync('1.0.1', '2026-01-15T00:00:00Z', {'a': 'unchanged'}))
        self.assertEqual(len(self.read()['history']), 2)

    def test_records_hand_written_snippets_without_claiming_a_release(self):
        self.run_sync('1.0.0', '2026-01-01T00:00:00Z', {'a': 'manual', 'b': 'added'})
        section = self.read()
        self.assertEqual(section['resources']['a'], {'type': 'azurerm_a', 'manual': True})
        self.assertEqual(section['history'][0]['added'], ['b'])
        self.assertEqual(section['history'][0]['failed'], [])

    def test_keeps_the_last_release_read_when_a_snippet_fails(self):
        self.run_sync('1.0.0', '2026-01-01T00:00:00Z', {'a': 'added', 'b': 'added'})
        self.run_sync('1.1.0', '2026-01-08T00:00:00Z', {'a': 'not-found'})
        self.run_sync('1.2.0', '2026-01-15T00:00:00Z', {'a': 'not-found'})
        section = self.read()
        a = section['resources']['a']
        self.assertEqual(a['error'], 'not-found')
        self.assertEqual((a['lastCheckedIn'], a['lastCheckedAt']), ('1.0.0', '2026-01-01T00:00:00Z'))
        self.assertEqual(section['history'][1]['removed'], ['b'])
        self.assertEqual(section['summary'], {'resources': 1, 'failed': 1})


if __name__ == '__main__':
    unittest.main()
