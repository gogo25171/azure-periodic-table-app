"""Shared helpers of the snippet collectors.

HTTP with retries, parsing of the TypeScript data files, snapshots of the
snippet directories and the sync metadata written to
`public/<provider>/code/sync.json`, which the admin dashboard and the resource
sheets read back (see src/lib/provider-sync.ts for the TypeScript side).

Every path is relative to the `python/` directory, where the collectors run.
"""

import datetime
import json
import os
import re
import time

import requests

HEADERS = {'User-Agent': 'cloud-periodic-table-collector'}

# Version of the sync.json layout, bumped on incompatible changes.
SYNC_SCHEMA = 1
# Runs kept in the `history` of each language section of sync.json.
HISTORY_LENGTH = 20

SNIPPET_EXTENSIONS = {'terraform': '.tf', 'bicep': '.bicep', 'arm': '.json'}


def now_iso():
    """Current UTC time, to the second, as `2026-12-07T10:00:00Z`."""
    now = datetime.datetime.now(datetime.timezone.utc).replace(microsecond=0)
    return now.isoformat().replace('+00:00', 'Z')


def http_get(url, headers=None, timeout=20, retries=4):
    """
    GET with retries on network errors, rate limits and server errors. A 404
    is an answer, not an error: it is returned at once. None when every
    attempt failed.
    """
    for attempt in range(retries + 1):
        try:
            response = requests.get(url, headers={**HEADERS, **(headers or {})}, timeout=timeout)
            if response.status_code < 500 and response.status_code not in (403, 429):
                return response
            print(f"  {url}: HTTP {response.status_code}, attempt {attempt + 1}")
        except requests.RequestException as error:
            print(f"  {url}: {error.__class__.__name__}, attempt {attempt + 1}")
        if attempt < retries:
            time.sleep(2 ** attempt)
    return None


def fetch_text(url, **kwargs):
    response = http_get(url, **kwargs)
    return response.text if response is not None and response.status_code == 200 else None


def fetch_json(url, **kwargs):
    response = http_get(url, **kwargs)
    if response is None or response.status_code != 200:
        return None
    try:
        return response.json()
    except ValueError:
        return None


ITEM_ID = re.compile(r"^\s*id:\s*'([^']*)'", re.MULTILINE)


def read_items(data_file, fields):
    """
    Returns `[{'id': ..., <field>: ...}]` for every resource of a data file.

    The file is cut at each `id:` line, so a field is only looked up inside its
    own resource: a single regex over the whole file used to borrow the field
    of the next resource when one was missing.
    """
    with open(data_file, 'r', encoding='utf-8') as handle:
        content = handle.read()
    starts = list(ITEM_ID.finditer(content))
    items = []
    for index, match in enumerate(starts):
        end = starts[index + 1].start() if index + 1 < len(starts) else len(content)
        block = content[match.end():end]
        item = {'id': match.group(1)}
        for field in fields:
            value = re.search(rf"\b{field}:\s*'((?:\\.|[^'\\])*)'", block)
            item[field] = value.group(1).replace("\\'", "'") if value else ''
        items.append(item)
    return items


def snippet_file_name(resource_id, language):
    return resource_id.replace(' ', '-').lower() + SNIPPET_EXTENSIONS[language]


def snapshot(directory, extension):
    """`{file name: content}` of the snippets of a directory (empty if missing)."""
    if not os.path.isdir(directory):
        return {}
    files = {}
    for name in os.listdir(directory):
        if name.endswith(extension):
            with open(os.path.join(directory, name), 'r', encoding='utf-8') as handle:
                files[name] = handle.read()
    return files


def write_if_changed(path, content):
    """Writes `content` unless the file already holds it. True when written."""
    if os.path.exists(path):
        with open(path, 'r', encoding='utf-8') as handle:
            if handle.read() == content:
                return False
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'w', encoding='utf-8', newline='\n') as handle:
        handle.write(content)
    return True


def sync_path(cloud):
    return f'../public/{cloud}/code/sync.json'


def load_json(path):
    if not os.path.exists(path):
        return {}
    try:
        with open(path, 'r', encoding='utf-8') as handle:
            return json.load(handle)
    except (OSError, ValueError) as error:
        print(f"Ignoring unreadable {path}: {error}")
        return {}


def save_json(path, data):
    """Writes `data` as indented JSON unless the file already holds it. True when written."""
    return write_if_changed(path, json.dumps(data, indent=2, ensure_ascii=False) + '\n')


def classify(results, before, after):
    """
    Final status of each collected resource, from the snippet files before and
    after the run (after `terraform fmt`, so a reformatted file is not counted
    as modified): added, modified, unchanged, or the status set by the
    collector (manual, or a failure: not-found, no-example).

    `results` maps an id to `{'file': name, 'status': None | preset status}`.
    """
    for result in results.values():
        if result.get('status'):
            continue
        name = result['file']
        if name not in after:
            result['status'] = 'no-example'
        elif name not in before:
            result['status'] = 'added'
        elif before[name] != after[name]:
            result['status'] = 'modified'
        else:
            result['status'] = 'unchanged'
    return results


# 'manual': written by hand (python/manual-snippets.json), never overwritten.
SNIPPET_OK = ('added', 'modified', 'unchanged', 'manual')


def _resource_entry(facts, old, section, previous):
    """sync.json entry of one resource, see SyncResource in src/lib/provider-sync.ts."""
    status = facts['status']
    entry = {'type': facts['type']}
    if facts.get('pinned'):
        entry['pinned'] = facts['pinned']
    if status == 'manual':
        entry['manual'] = True
    checked_in = facts.get('pinned') or section.get('version')

    if status in ('added', 'modified'):
        if checked_in:
            entry['changedIn'] = checked_in
        entry['changedAt'] = section['collectedAt']
    else:
        for key in ('changedIn', 'changedAt'):
            if key in old:
                entry[key] = old[key]

    if status not in SNIPPET_OK:
        # The snippet on disk, if any, comes from an earlier run: keep the
        # release it was last read from, so the sheet does not claim the
        # current one.
        entry['error'] = status
        if old and 'error' not in old:
            last_in = old.get('pinned') or previous.get('version')
            last_at = previous.get('collectedAt')
        else:
            last_in, last_at = old.get('lastCheckedIn'), old.get('lastCheckedAt')
        if last_in:
            entry['lastCheckedIn'] = last_in
        if last_at:
            entry['lastCheckedAt'] = last_at

    if facts.get('deprecated'):
        entry['deprecated'] = facts['deprecated']
    return entry


def update_sync(cloud, language, section, results):
    """
    Writes the `language` section of public/<cloud>/code/sync.json.

    `section` holds the run-level facts (version, commit, collectedAt...) and
    `results` maps each collected id to `{type, status, pinned?, deprecated?}`,
    `status` coming from `classify`.

    A run that changes nothing (same release, same snippets, same facts) is not
    written, so the weekly workflow only opens a pull request when there is
    something to review: `collectedAt` is the date of the last run that changed
    something. Such runs are prepended to `history`.
    Returns the run (dict), or None when nothing was written.
    """
    path = sync_path(cloud)
    data = load_json(path)
    if data.get('schema') != SYNC_SCHEMA:
        data = {}
    previous = data.get(language, {})
    previous_resources = previous.get('resources', {})

    resources = {
        resource_id: _resource_entry(facts, previous_resources.get(resource_id, {}), section, previous)
        for resource_id, facts in sorted(results.items())
    }

    def ids(status):
        return sorted(i for i, facts in results.items() if facts['status'] == status)

    failed = sorted(i for i, entry in resources.items() if 'error' in entry)
    run = {
        'collectedAt': section['collectedAt'],
        **{key: section[key] for key in ('version', 'commit') if section.get(key)},
        'added': ids('added'),
        'modified': ids('modified'),
        'removed': sorted(set(previous_resources) - set(resources)),
        'failed': failed,
    }
    new_section = {
        **section,
        'summary': {'resources': len(resources), 'failed': len(failed)},
        'resources': resources,
    }

    def comparable(value):
        return {k: v for k, v in value.items() if k not in ('collectedAt', 'history')}

    if previous and not run['added'] and not run['modified'] and comparable(new_section) == comparable(previous):
        print(f"{path} [{language}]: nothing changed since {previous.get('collectedAt')}, not rewritten")
        return None

    data['schema'] = SYNC_SCHEMA
    data[language] = {
        **new_section,
        'history': ([run] + previous.get('history', []))[:HISTORY_LENGTH],
    }
    save_json(path, data)
    print(
        f"{path} [{language}]: {len(run['added'])} added, {len(run['modified'])} modified, "
        f"{len(run['removed'])} removed, {len(failed)} failed"
    )
    return run
