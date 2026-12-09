"""Collects the Terraform snippets of every provider from its documentation.

For each provider, the latest release is read from the Terraform registry and
the documentation is read from the matching Git tag (`v<version>`), so every
snippet is tied to a known release. The run is recorded in
`public/<provider>/code/sync.json` (release, docs commit, added / modified /
removed resources, history of the last runs) and the per resource history read
from the provider CHANGELOG files goes to `public/<provider>/code/changelog.json`.

Run from the `python/` directory: python3 terraform-collector.py [provider...]
"""

import os
import re
import subprocess
import sys

from changelog_parser import build_resource_history
from collector_common import (
    classify,
    fetch_json,
    fetch_text,
    load_json,
    now_iso,
    read_items,
    save_json,
    snapshot,
    sync_path,
    snippet_file_name,
    update_sync,
    write_if_changed,
)

# Constants
DEFAULT_NAMESPACE = "hashicorp"

# Where each provider publishes its resource documentation on GitHub. HashiCorp
# providers keep the legacy `website/docs/r` layout, the others moved to
# `docs/resources`. Without a release tag, the default branches are tried.
HASHICORP_DOCS_PATH = "website/docs/r/{resource}.html.markdown"
REGISTRY_DOCS_PATH = "docs/resources/{resource}.md"
BRANCHES = ["main", "master"]

# Snippets maintained by hand, per provider: `{"azure": {"<id>": "why"}}`. The
# collector records them in sync.json but never overwrites them, e.g. when
# several resources share one documentation page (`azurerm_cognitive_account`
# documents a Face account, not an OpenAI one).
MANUAL_SNIPPETS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "manual-snippets.json")

REGISTRY_URL = "https://registry.terraform.io/v1/providers/{namespace}/{name}"
# CHANGELOG entries kept per resource, newest first (the total is kept too).
# The resource sheet shows the newest ones and links to the full CHANGELOG, so
# a short list keeps changelog.json small enough for git (about 250 kB for azurerm).
MAX_CHANGES_PER_RESOURCE = 10

def substitute_values(content, slug, substitutions):
    """
    Substitute the top-level attributes of each block with specified values:
    `name = "..."` and `location = "..."` (a string), `tags = { ... }` (a map,
    possibly on several lines). Attributes of nested blocks are left alone, so
    `capabilities { name = "EnableMongo" }` keeps its value instead of
    receiving the naming prefix of the resource.
    """
    output = []
    depth = 0
    skip_map = 0  # depth of the `tags = {` map being replaced, 0 when none
    heredoc_marker = None
    for line in content.split('\n'):
        if heredoc_marker:
            output.append(line)
            heredoc_marker = None if line.strip() == heredoc_marker else heredoc_marker
            continue
        balance = brace_balance(line)
        depth += balance
        if skip_map:
            skip_map = 0 if depth < skip_map else skip_map
            continue
        replaced = substitute_line(line, substitutions) if depth - balance == 1 else None
        if replaced and balance > 0 and replaced.lstrip().startswith('tags'):
            skip_map = depth
        heredoc = HEREDOC_PATTERN.search(line)
        heredoc_marker = heredoc.group(1) if heredoc else None
        output.append(replaced or line)
    return '\n'.join(output)

def brace_balance(line):
    """Opened minus closed braces of a line, braces inside strings excluded."""
    code = re.sub(r'"(?:\\.|[^"\\])*"', '""', line)
    return code.count('{') - code.count('}')

def substitute_line(line, substitutions):
    """`line` with its attribute replaced when it is one of `substitutions`, else None."""
    for attribute, value in substitutions.items():
        if attribute == "tags":
            match = re.match(rf'^(\s*){attribute}\s*=\s*\{{', line)
        else:
            match = re.match(rf'^(\s*){attribute}\s*=\s*"(?:\\.|[^"\\])*"\s*(?:(?:#|//).*)?$', line)
        if match:
            return f"{match.group(1)}{attribute} = {value}"
    return None

HEREDOC_PATTERN = re.compile(r'<<-?\s*([A-Za-z_]\w*)\s*$')

def find_block_end(lines, start):
    """
    Index of the `}` in column 0 closing the block opened on `lines[start]`.
    Heredoc bodies are skipped, so a JSON document closing with `}` inside
    `<<EOF ... EOF` does not end the block early.
    """
    heredoc_marker = None
    for i in range(start + 1, len(lines)):
        line = lines[i]
        if heredoc_marker:
            if line.strip() == heredoc_marker:
                heredoc_marker = None
            continue
        heredoc = HEREDOC_PATTERN.search(line)
        if heredoc:
            heredoc_marker = heredoc.group(1)
        elif line.rstrip() == '}':
            return i
    return len(lines) - 1

def extract_blocks(content, header_pattern):
    """
    Return the top-level blocks whose first line matches `header_pattern`.
    """
    header = re.compile(header_pattern)
    lines = content.split('\n')
    blocks = []
    i = 0
    while i < len(lines):
        if header.match(lines[i]):
            # A block closed on its own line, such as `data "ovh_me" "me" {}`,
            # would otherwise swallow everything up to the next `}`.
            one_line = lines[i].count('{') == lines[i].count('}')
            end = i if one_line else find_block_end(lines, i)
            blocks.append('\n'.join(lines[i:end + 1]))
            i = end
        i += 1
    return blocks

def extract_resources_and_data(content, resource_type, transform=lambda block: block):
    """
    Extract the block for a specific resource type from the Terraform content and
    retain blocks containing "data" or "locals" references. `transform` is
    applied to the resource blocks only, so data sources keep their own names.
    """
    locals_pattern = r'^locals\s*{'
    data_pattern = r'^data\s+".*?"\s+".*?"\s*{'
    resource_pattern = rf'^resource\s+"{resource_type}"\s+".*?"\s*{{'

    resource_blocks = [transform(block) for block in extract_blocks(content, resource_pattern)]
    # Dicts dedupe while keeping the documentation order: a set followed the
    # per-run string hash, so every run reshuffled the blocks of the snippets.
    data_blocks = {}
    locals_blocks = {}

    for resource_block in resource_blocks:
        if 'data.' in resource_block:
            data_blocks.update(dict.fromkeys(extract_blocks(content, data_pattern)))
        if 'local.' in resource_block:
            locals_blocks.update(dict.fromkeys(extract_blocks(content, locals_pattern)))

    combined_blocks = list(data_blocks) + list(locals_blocks) + resource_blocks
    return '\n\n'.join(combined_blocks)

def extract_terraform_code_blocks(markdown_content):
    """
    Extracts Terraform code blocks from the Markdown content.
    """
    # Providers fence their examples with ```hcl or ```terraform.
    code_blocks = re.findall(r'```(?:hcl|terraform)(.*?)```', markdown_content, re.DOTALL)
    return code_blocks

def supports_tags(markdown_content):
    """
    Checks if 'tags' are mentioned in the attributes section of the Markdown content.
    """
    return "tags -" in markdown_content

def append_tags_if_supported(markdown_content, terraform_code):
    """
    Appends 'tags = var.tags' to the Terraform code if tags are supported but not present.
    """
    if supports_tags(markdown_content) and 'tags =' not in terraform_code:
        terraform_code = re.sub(r'}\s*$', '\n  tags = var.tags\n}', terraform_code, flags=re.MULTILINE)
    return terraform_code

def format_terraform_code(code: str, indentation='  '):
    """
    Indent Terraform code so that it is formatted correctly.
    """
    lines = code.split('\n')
    indent_level = 0
    formatted_lines = []
    heredoc_marker = None

    for line in lines:
        # Heredoc bodies are kept verbatim: re-indenting them would move the
        # closing marker off column 0 and leave the string unterminated.
        if heredoc_marker:
            formatted_lines.append(line)
            if line.strip() == heredoc_marker:
                heredoc_marker = None
            continue

        stripped_line = line.strip()
        heredoc = HEREDOC_PATTERN.search(stripped_line)
        if heredoc:
            heredoc_marker = heredoc.group(1)
        if stripped_line.startswith('}'):
            indent_level -= 1
        formatted_line = (indentation * indent_level) + stripped_line
        formatted_lines.append(formatted_line)
        if stripped_line.endswith('{'):
            indent_level += 1

    return '\n'.join(formatted_lines)


def extract_resource_from_terraform_url(url):
    """
    Resource name and pinned release of a registry documentation URL:
    `.../hashicorp/azurerm/latest/docs/resources/storage_account` gives
    ('storage_account', None), `/2.99.0/` gives a pinned release.
    """
    match = re.search(r"registry\.terraform\.io/providers/[^/]+/[^/]+/([^/]+)/docs/resources/([^/?#]+)", url)
    if not match:
        return None, None
    version, resource = match.groups()
    return resource, (None if version == "latest" else version)

def terraform_type(provider, resource, declared=''):
    """
    Resource type documented at `.../docs/resources/<resource>`. The google
    provider names some pages after the full type (`google_service_account`),
    and a page can document several types (`google_project_iam` holds
    `google_project_iam_member`): the `resource` field of the data file, when it
    is a type of this provider, is the precise answer.
    """
    if declared.startswith(f"{provider}_"):
        return declared
    return resource if resource.startswith(f"{provider}_") else f"{provider}_{resource}"

def docs_path(cloud, resource):
    namespace = cloud.get("namespace", DEFAULT_NAMESPACE)
    template = cloud.get(
        "docs_path",
        HASHICORP_DOCS_PATH if namespace == DEFAULT_NAMESPACE else REGISTRY_DOCS_PATH,
    )
    return template.format(resource=resource)

def latest_release(cloud):
    """Latest release published on the Terraform registry, or None when unreachable."""
    namespace = cloud.get("namespace", DEFAULT_NAMESPACE)
    info = fetch_json(REGISTRY_URL.format(namespace=namespace, name=cloud["provider"]))
    if not info or not isinstance(info.get("version"), str):
        return None
    return {
        "version": info["version"],
        "publishedAt": info.get("published_at"),
        "repository": info.get("source") or f"https://github.com/{namespace}/terraform-provider-{cloud['provider']}",
    }

def github_repo(repository):
    """`owner/repo` of a GitHub URL."""
    match = re.search(r"github\.com/([^/]+/[^/.]+)", repository)
    return match.group(1) if match else None

def tag_commit(repo, tag):
    """
    Commit SHA of a tag. `git ls-remote` is not rate limited, unlike the
    GitHub API, which is only the fallback when git is missing.
    """
    try:
        output = subprocess.run(
            ["git", "ls-remote", "--tags", f"https://github.com/{repo}.git", f"refs/tags/{tag}", f"refs/tags/{tag}^{{}}"],
            capture_output=True, text=True, timeout=60, check=True,
        ).stdout
        refs = {}
        for line in output.splitlines():
            sha, _, name = line.partition("\t")
            refs[name] = sha
        return refs.get(f"refs/tags/{tag}^{{}}") or refs.get(f"refs/tags/{tag}")
    except (FileNotFoundError, subprocess.SubprocessError) as error:
        print(f"git ls-remote failed ({error.__class__.__name__}), asking the GitHub API")
        commit = fetch_json(f"https://api.github.com/repos/{repo}/commits/{tag}")
        return commit.get("sha") if commit else None

DEPRECATION_WORDS = re.compile(r"deprecat|superseded|will be removed|retir", re.IGNORECASE)
PROPERTY_WORDS = re.compile(r"\b(?:propert(?:y|ies)|arguments?|fields?|attributes?|blocks?|skus?)\b", re.IGNORECASE)

def clean_markdown(text, limit=400):
    text = re.sub(r"^\s*[~!-]>\s*", "", text.strip())
    text = re.sub(r"\*\*(?:note|warning|important|deprecat\w*)\s*:?\*\*\s*:?\s*", "", text, flags=re.IGNORECASE)
    text = re.sub(r"\[([^\]]*)\]\([^)]*\)", r"\1", text)
    text = re.sub(r"\s+", " ", text).replace("**", "").strip()
    return text if len(text) <= limit else text[: limit - 1].rstrip() + "…"

def find_deprecation(markdown, resource_type, prefix):
    """
    Deprecation notice of the resource itself, read from the introduction of
    its documentation page (before the first `##` heading), with the
    replacement resource when the notice names one. Notices about a single
    property are ignored.
    """
    body = markdown
    if body.startswith("---"):
        parts = body.split("---", 2)
        body = parts[2] if len(parts) == 3 else body
    intro = re.split(r"\n##\s", body, maxsplit=1)[0]
    for paragraph in re.split(r"\n\s*\n", intro):
        if paragraph.lstrip().startswith("#") or not DEPRECATION_WORDS.search(paragraph):
            continue
        lower = paragraph.lower()
        # A callout (`!>`, `~>`, `->`) about a deprecated *resource* counts
        # too: "This deploys an Azure Front Door (classic) resource which has
        # been deprecated" names neither the type nor "this resource".
        callout = re.match(r"\s*[~!-]>", paragraph)
        names_resource = (
            "this resource" in lower
            or f"`{resource_type}`" in paragraph
            or bool(callout and re.search(r"\bresources?\b", lower))
        )
        if not names_resource or ("this resource" not in lower and PROPERTY_WORDS.search(paragraph)):
            continue
        notice = {"text": clean_markdown(paragraph)}
        candidates = re.findall(
            rf"(?:in favou?r of|superseded by|replaced by|instead|use|migrate to)[^`]{{0,40}}`({prefix}_[a-z0-9_]+)`",
            paragraph, flags=re.IGNORECASE,
        ) + re.findall(rf"`({prefix}_[a-z0-9_]+)`", paragraph)
        replacement = next((name for name in candidates if name != resource_type), None)
        if replacement:
            notice["replacement"] = replacement
        return notice
    return None

def collect_changelog(repo, ref, major, wanted_types):
    """
    Per resource history from every CHANGELOG of the provider: CHANGELOG.md,
    the per major files (`CHANGELOG-v3.md` for azurerm, `CHANGELOG_v7.md` for
    google) and the files of older majors linked from it (`release/5.x` branch
    for aws).
    """
    raw = f"https://raw.githubusercontent.com/{repo}"
    main = fetch_text(f"{raw}/{ref}/CHANGELOG.md")
    if main is None:
        print(f"No CHANGELOG.md in {repo}@{ref}")
        return None
    sources = {f"{ref}/CHANGELOG.md": main}
    candidates = [f"{ref}/CHANGELOG{sep}v{n}.md" for n in range(major + 1) for sep in ("-", "_")]
    candidates += [
        f"{linked_ref}/{name}"
        for linked_ref, name in re.findall(rf"github\.com/{re.escape(repo)}/blob/(\S+?)/(CHANGELOG[\w.-]*\.md)", main)
    ]
    for candidate in candidates:
        if candidate in sources:
            continue
        text = fetch_text(f"{raw}/{candidate}")
        if text:
            sources[candidate] = text
    print(f"Read {len(sources)} CHANGELOG file(s) of {repo}: {', '.join(sources)}")
    return {
        "files": [f"https://github.com/{repo}/blob/{path}" for path in sources],
        "resources": build_resource_history(sources.values(), wanted_types, MAX_CHANGES_PER_RESOURCE),
    }

def transform_snippet(markdown_content, slug, resource_type):
    """
    The resource block of the first example of a page that declares
    `resource_type`, ready to save, or None. The first example is not always
    the right one: a page documenting several types (`google_project_iam`
    opens with `google_project_iam_policy`) is read past its first block.
    """
    # The raw Markdown is already plain HCL: decoding escape sequences here
    # turned "\\d" into an invalid "\d" and unquoted the \" of embedded JSON,
    # breaking the snippet.
    substitutions = {
        "name": f'"{slug}${{local.naming_suffix}}"',
        "location": "var.location",
        "tags": "var.tags",
    }
    for block in extract_terraform_code_blocks(markdown_content):
        content = append_tags_if_supported(markdown_content, block)
        # Only the resource blocks get the name, location and tags: data
        # sources keep their own names.
        content = extract_resources_and_data(
            content,
            resource_type,
            lambda resource: substitute_values(resource, slug, substitutions),
        )
        if not content:
            continue
        # Replace all instances of "example" and .example
        content = content.replace('"example"', '"main"').replace('.example', '.main')
        formatted = format_terraform_code(content)
        if formatted:
            return formatted
    return None

def skip_reason(release, commit, previous):
    """
    Why the provider must not be collected this time, or None.

    Without a registry answer the release is unknown; without the tag of a
    provider whose previous run recorded a release, the lookup failed (GitHub
    down, rate limit) rather than the provider tagging otherwise. Reading the
    default branch then would record a run without a release, drop the one
    recorded and open a pull request for nothing: the previous files are kept
    and the next run tries again.
    """
    if release is None:
        return "the Terraform registry did not answer"
    if not commit and (previous or {}).get("version"):
        return f"the tag v{release['version']} could not be resolved (the previous run recorded {previous['version']})"
    return None

def collect_cloud(cloud):
    cloud_name = cloud['name']
    cloud_provider = cloud['provider']
    namespace = cloud.get("namespace", DEFAULT_NAMESPACE)
    collected_at = now_iso()

    items = read_items(f'../src/app/data/{cloud_name}.ts', ['slug', 'terraformUrl', 'resource'])
    output_directory = f"../public/{cloud_name}/code/terraform"
    os.makedirs(output_directory, exist_ok=True)
    before = snapshot(output_directory, '.tf')
    manual = load_json(MANUAL_SNIPPETS).get(cloud_name, {})

    release = latest_release(cloud)
    repository = release["repository"] if release else f"https://github.com/{namespace}/terraform-provider-{cloud_provider}"
    repo = github_repo(repository)
    version = release["version"] if release else None
    tag = f"v{version}" if version else None
    commit = tag_commit(repo, tag) if tag else None
    reason = skip_reason(release, commit, load_json(sync_path(cloud_name)).get('terraform'))
    if reason:
        print(f"\n== {cloud_name}: skipped, {reason}; the previous snippets and sync.json are kept")
        return None
    if not commit:
        # No release tag to read: fall back to the default branch.
        print(f"No tag found for {cloud_name}, reading the default branch")
        tag = None
    print(f"\n== {cloud_name}: {namespace}/{cloud_provider} {version or '?'} ({tag or 'default branch'}, {commit or 'no commit'})")

    results = {}
    tag_commits = {}
    for item in items:
        resource, pinned = extract_resource_from_terraform_url(item['terraformUrl'])
        if not resource:
            continue
        resource_type = terraform_type(cloud_provider, resource, item['resource'])
        facts = {'type': resource_type, 'file': snippet_file_name(item['id'], 'terraform'), 'status': None}
        results[item['id']] = facts

        # A documentation link pinned to an older release is read at that release.
        if pinned:
            facts['pinned'] = pinned
            pinned_tag = f"v{pinned}"
            if pinned_tag not in tag_commits:
                tag_commits[pinned_tag] = tag_commit(repo, pinned_tag)
            refs = [pinned_tag] if tag_commits[pinned_tag] else []
        else:
            refs = [tag] if tag else BRANCHES

        markdown_content = None
        for ref in refs:
            markdown_content = fetch_text(f"https://raw.githubusercontent.com/{repo}/{ref}/{docs_path(cloud, resource)}")
            if markdown_content:
                break
        if not markdown_content:
            print(f"{item['id']}: no documentation page for {resource_type}")
            facts['status'] = 'not-found'
            continue

        deprecation = find_deprecation(markdown_content, resource_type, cloud_provider)
        if deprecation:
            facts['deprecated'] = deprecation
            print(f"{item['id']}: deprecation notice: {deprecation['text'][:120]}")

        if item["id"] in manual:
            # Written by hand (manual-snippets.json): the page is still read for
            # its deprecation notice, the file is left alone.
            facts["status"] = "manual"
            continue

        content = transform_snippet(markdown_content, item['slug'], resource_type)
        if not content:
            print(f"{item['id']}: no example with a {resource_type} block")
            facts['status'] = 'no-example'
            continue
        if write_if_changed(os.path.join(output_directory, facts['file']), content):
            print(f"{item['id']}: snippet written")

    # Run terraform fmt on all written files
    try:
        print("Running terraform fmt...")
        subprocess.run(["terraform", "fmt", "."], cwd=output_directory, check=True)
        print("Terraform fmt completed successfully!")
    except FileNotFoundError:
        print("terraform is not installed, skipping terraform fmt!")
    except subprocess.CalledProcessError:
        print("Error running terraform fmt!")

    classify(results, before, snapshot(output_directory, '.tf'))
    for facts in results.values():
        facts.pop('file')

    changelog = None
    if tag:
        major = int(version.split('.')[0]) if version and version.split('.')[0].isdigit() else 0
        changelog = collect_changelog(repo, tag, major, {facts['type'] for facts in results.values()})
    if changelog:
        save_json(f"../public/{cloud_name}/code/changelog.json", {
            "source": f"{namespace}/{cloud_provider}",
            "ref": tag,
            **changelog,
        })

    section = {
        'provider': {
            'source': f"{namespace}/{cloud_provider}",
            'namespace': namespace,
            'name': cloud_provider,
            'repository': repository,
        },
        'collectedAt': collected_at,
    }
    # Without its tag the docs come from the default branch: recording the
    # registry release would claim snippets that were not read from it.
    if tag:
        section['version'] = version
        section['publishedAt'] = release.get("publishedAt")
        section['ref'] = tag
        section['commit'] = commit
    section['changelog'] = (
        {'files': changelog['files'], 'resources': len(changelog['resources'])} if changelog else None
    )
    return update_sync(cloud_name, 'terraform', section, results)

cloud_platforms = [
    {
        'name': 'azure',
        'provider': 'azurerm',
        'namespace': 'hashicorp',
    },
    {
        'name': 'aws',
        'provider': 'aws',
        'namespace': 'hashicorp',
    },
    {
        'name': 'google',
        'provider': 'google',
        'namespace': 'hashicorp',
    },
    {
        'name': 'ovh',
        'provider': 'ovh',
        'namespace': 'ovh',
        'docs_path': 'docs/resources/{resource}.md',
    },
    {
        'name': 'scaleway',
        'provider': 'scaleway',
        'namespace': 'scaleway',
        'docs_path': 'docs/resources/{resource}.md',
    },
]

if __name__ == "__main__":
    wanted = set(sys.argv[1:])
    for cloud in cloud_platforms:
        if not wanted or cloud['name'] in wanted:
            collect_cloud(cloud)
