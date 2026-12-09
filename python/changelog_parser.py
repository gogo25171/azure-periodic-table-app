"""Per resource history read from the CHANGELOG files of a Terraform provider.

The providers keep a stable Markdown layout, so no AI is needed:

    ## 5.16.0 (December 3, 2026)

    FEATURES:

    * **New Resource**: `azurerm_machine_learning_registry` ([#32613](...))

    ENHANCEMENTS:

    * `azurerm_public_ip_prefix` - add support for the `edge_zone` property ([#33272](...))

The flavours handled: azurerm (`` `azurerm_x` - text ``), aws
(`resource/aws_x: text`), google (`compute: added ... to `google_x` resource`)
and ovh (`` `r/ovh_x`, `d/ovh_x`: text `` under emoji section titles). Data
sources, list resources, ephemeral resources and actions are skipped.
"""

import datetime
import re

VERSION_HEADING = re.compile(r'^##\s+\[?v?(\d+\.\d+\.\d+[0-9A-Za-z.+-]*)\]?\s*(?:\((.*?)\))?\s*$')
ENTRY = re.compile(r'^\s*[*-]\s+(.*\S)\s*$')
TOKEN = re.compile(r'(?:\b(resource|r|d|data-source|datasource)/)?\b([a-z][a-z0-9]*_[a-z0-9_]+)\b')
BACKTICKED = re.compile(r'`(?:(r|d)/)?([a-z][a-z0-9]*_[a-z0-9_]+)`')
# Emphasis is `**New Resource:**` (HashiCorp) or `__New Resource:__` (ovh).
NEW_RESOURCE = re.compile(r'^[*_\s]*new\s+resources?[*_\s]*:?[*_\s]*(.*)$', re.IGNORECASE)
NOT_A_RESOURCE = re.compile(
    r'^[*_\s]*(?:new\s+)?(?:data[ _-]?sources?|list[ _-]resources?|ephemeral|actions?|functions?)\b',
    re.IGNORECASE,
)
MAX_TEXT = 280


def section_kind(title):
    """Normalised kind of a section title such as `BUG FIXES:` or `🎉 Features:`."""
    upper = title.upper()
    if 'BREAKING' in upper or 'INCOMPATIB' in upper:
        return 'breaking'
    if 'DEPRECAT' in upper:
        return 'deprecation'
    if 'DELETION' in upper or 'REMOVAL' in upper:
        return 'removal'
    if 'FEATURE' in upper:
        return 'feature'
    if 'ENHANCEMENT' in upper or 'IMPROVEMENT' in upper:
        return 'enhancement'
    if 'BUG' in upper:
        return 'bugfix'
    if 'NOTE' in upper:
        return 'note'
    if 'DOC' in upper:
        return 'docs'
    return 'other'


def parse_date(text):
    """`December 3, 2026` -> `2026-12-03`; None when the date is not recognised."""
    if not text:
        return None
    cleaned = re.sub(r'\s+', ' ', text.strip())
    for pattern in ('%B %d, %Y', '%b %d, %Y', '%Y-%m-%d', '%d %B %Y', '%B %d %Y'):
        try:
            return datetime.datetime.strptime(cleaned, pattern).date().isoformat()
        except ValueError:
            continue
    return None


def version_key(version):
    """Sort key of `1.2.3` style versions (pre-release suffixes sort first)."""
    core = re.match(r'(\d+)\.(\d+)\.(\d+)', version)
    numbers = tuple(int(part) for part in core.groups()) if core else (0, 0, 0)
    return numbers + (0 if re.search(r'[-+]', version) else 1,)


def clean_text(text):
    """Drops the issue links and the Markdown noise of an entry."""
    text = re.sub(r'\[\[#?(\d+)\]\([^)]*\)\]\([^)]*\)', r'#\1', text)
    text = re.sub(r'\[([^\]]*)\]\([^)]*\)', r'\1', text)
    text = re.sub(r'\s*\((?:\s*,?\s*#\d+)+\s*\)', '', text)
    text = re.sub(r'\*\*|(?<![\w`])__|__(?![\w`])', '', text)
    text = re.sub(r'\s+', ' ', text).strip()
    return text if len(text) <= MAX_TEXT else text[: MAX_TEXT - 1].rstrip() + '…'


def subject_types(body):
    """
    Resource types an entry starts with (`` `x` - ``, `resource/x:`,
    `` `r/x`, `d/y`: ``), or None when the entry has no such subject. An empty
    list means the subject only names data sources.
    """
    match = re.match(r'^(.{1,400}?)(?:\s+-\s+|:\s+|\s+-$)', body)
    if not match:
        return None
    subject = match.group(1)
    leftover = re.sub(r'[`\s,/&]|\band\b', '', TOKEN.sub('', subject))
    if leftover:
        return None
    return [name for prefix, name in TOKEN.findall(subject) if prefix in ('', 'resource', 'r')]


def mentioned_types(body):
    """Every backticked resource type of an entry, minus the data sources."""
    types = []
    for match in BACKTICKED.finditer(body):
        if match.group(1) == 'd':
            continue
        if re.match(r'\s*data[ _-]?sources?\b', body[match.end():], re.IGNORECASE):
            continue
        types.append(match.group(2))
    return types


def parse_changelog(markdown):
    """
    Yields `(version, date, kind, types, text, is_new_resource)` for every
    entry of a CHANGELOG that concerns resources. Unreleased sections are
    skipped.
    """
    version = None
    date = None
    kind = 'other'
    for line in markdown.splitlines():
        heading = VERSION_HEADING.match(line)
        if heading:
            label = heading.group(2) or ''
            version = None if 'unreleased' in label.lower() else heading.group(1)
            date = parse_date(label)
            kind = 'other'
            continue
        if line.startswith('#'):
            continue
        if version is None:
            continue
        stripped = line.strip()
        entry = ENTRY.match(line)
        if not entry:
            if stripped.endswith(':') and len(stripped) < 60:
                kind = section_kind(stripped)
            continue
        body = entry.group(1)

        new = NEW_RESOURCE.match(body)
        if new:
            lead = re.match(r'((?:`[^`]+`\s*(?:,|/|&|and)?\s*)+)', new.group(1))
            types = [name for _, name in BACKTICKED.findall(lead.group(1))] if lead else []
            if types:
                yield version, date, 'feature', types, 'New resource', True
            continue
        if NOT_A_RESOURCE.match(body):
            continue

        types = subject_types(body)
        if types is None:
            types = mentioned_types(body)
        if types:
            yield version, date, kind, types, clean_text(body), False


def build_resource_history(changelogs, wanted_types, max_changes=100):
    """
    Merges the entries of several CHANGELOG files (one per major version for
    azurerm) into `{type: {since, firstSeen, total, changes}}`, restricted to
    `wanted_types`. `since` is the release of the `New Resource` entry, absent
    when the resource predates the changelog; `firstSeen` is the oldest release
    mentioning the resource at all. Changes are newest first, at most
    `max_changes` per resource.
    """
    wanted = set(wanted_types)
    history = {}
    seen = set()
    for markdown in changelogs:
        for version, date, kind, types, text, is_new in parse_changelog(markdown):
            for resource_type in types:
                if resource_type not in wanted:
                    continue
                key = (resource_type, version, text)
                if key in seen:
                    continue
                seen.add(key)
                facts = history.setdefault(resource_type, {'changes': []})
                if is_new and (
                    'since' not in facts or version_key(version) < version_key(facts['since'])
                ):
                    facts['since'] = version
                facts['changes'].append(
                    {'version': version, 'date': date, 'kind': kind, 'text': text}
                )

    result = {}
    for resource_type in sorted(history):
        facts = history[resource_type]
        changes = sorted(
            facts['changes'], key=lambda change: version_key(change['version']), reverse=True
        )
        entry = {}
        if 'since' in facts:
            entry['since'] = facts['since']
        entry['firstSeen'] = changes[-1]['version']
        entry['total'] = len(changes)
        entry['changes'] = changes[:max_changes]
        result[resource_type] = entry
    return result
