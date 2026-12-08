"""Refresh the private endpoint DNS snapshot from Microsoft Learn.

Reads the "Azure Private Endpoint private DNS zone values" page and writes one
entry per ARM resource type (lowercase) to
src/app/data/private-endpoint-dns.json:

    { "<resource type>": { "Commercial" | "Government" | "China":
        [ { "groups": [...], "zones": [...], "forwarders": [...] } ] } }

`src/lib/private-endpoints.ts` resolves each catalog resource against it. The
run fails rather than silently dropping data: a table with an unexpected
shape, a missing storage table, or a group ID that disappeared since the last
snapshot all stop the script so that a human reviews the page.

Ported from the upstream catalog (jsoconno/azure-periodic-table-app).
"""

import json
import re
from pathlib import Path

import requests
from bs4 import BeautifulSoup

SOURCE = "https://learn.microsoft.com/en-us/azure/private-link/private-endpoint-dns"
DESTINATION = Path(__file__).resolve().parents[1] / "src/app/data/private-endpoint-dns.json"
CLOUDS = {"Commercial", "Government", "China"}


TYPE_PATTERN = re.compile(r"Microsoft\.[A-Za-z0-9]+(?:/[A-Za-z0-9]+)*", re.IGNORECASE)


def resource_types(label):
    """ARM types named in the parentheses of a table label, lowercase.

    The Government and China tables are less regular than the Commercial one:
    a label can name two types ("(Microsoft.DesktopVirtualization/workspaces
    and Microsoft.DesktopVirtualization/hostpools)") or only the namespace
    ("(Microsoft.HDInsight)").
    """
    match = re.search(r"\((Microsoft\.[^()]+)\)", label, re.IGNORECASE)
    if not match:
        raise ValueError(f"Missing resource type for {label}")
    return [found.lower() for found in TYPE_PATTERN.findall(match.group(1))]


def add_record(mappings, resource_type, cloud, record):
    records = mappings.setdefault(resource_type, {}).setdefault(cloud, [])
    if record not in records:
        records.append(record)


def extract(html):
    document = BeautifulSoup(html, "html.parser")
    # Footnote markers would otherwise stick to the zone names.
    for marker in document.select("sup"):
        marker.decompose()
    mappings = {}
    namespace_only = []
    for table in document.select("main table"):
        heading = table.find_previous("h2")
        if not heading or heading.get_text(strip=True) not in CLOUDS:
            continue
        cloud = heading.get_text(strip=True)
        for row in table.select("tr"):
            cells = row.find_all("td", recursive=False)
            if not cells:
                continue
            if len(cells) != 4:
                raise ValueError(f"Unexpected DNS table columns in {cloud}: {row.get_text(strip=True)}")
            label = cells[0].get_text(" ", strip=True)
            for resource_type in resource_types(label):
                record = {
                    field: list(cell.stripped_strings)
                    for field, cell in zip(("groups", "zones", "forwarders"), cells[1:])
                }
                # Azure Managed Redis and Redis Enterprise share one ARM type but
                # not their DNS suffix: keep the product name to tell them apart.
                if resource_type == "microsoft.cache/redisenterprise":
                    record["product"] = label.split(" (")[0]
                if "/" in resource_type:
                    add_record(mappings, resource_type, cloud, record)
                else:
                    namespace_only.append((resource_type, cloud, record, label))
    # A namespace alone stands for the single type of that namespace listed
    # elsewhere on the page (Microsoft.HDInsight -> Microsoft.HDInsight/clusters).
    for namespace, cloud, record, label in namespace_only:
        candidates = sorted({key for key in mappings if key.startswith(namespace + "/")})
        if len(candidates) != 1:
            raise ValueError(f"Cannot tell which {namespace} type {label} ({cloud}) refers to: {candidates}")
        add_record(mappings, candidates[0], cloud, record)
    if set(mappings.get("microsoft.storage/storageaccounts", {})) != CLOUDS:
        raise ValueError("The reference is missing storage DNS tables for one or more clouds.")
    return mappings


def check_removed_groups(previous, mappings):
    """Fails when a group ID of the previous snapshot is gone from the page."""
    for resource, clouds in previous.items():
        # Keys of older snapshots that were not one ARM type (a bare namespace,
        # two types in one label) are now split into proper types.
        if not TYPE_PATTERN.fullmatch(resource) or "/" not in resource:
            continue
        for cloud, old_rows in clouds.items():
            new_rows = mappings.get(resource, {}).get(cloud, [])
            groups = {group for row in new_rows for group in row["groups"]}
            if not all(set(row["groups"]) <= groups for row in old_rows):
                raise ValueError(f"Review removed private endpoint groups for {resource} in {cloud}")


if __name__ == "__main__":
    response = requests.get(SOURCE, timeout=30)
    response.raise_for_status()
    mappings = extract(response.content)
    if DESTINATION.exists():
        check_removed_groups(json.loads(DESTINATION.read_text(encoding="utf-8")), mappings)
    DESTINATION.write_text(json.dumps(mappings, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"{len(mappings)} resource types written to {DESTINATION}")
