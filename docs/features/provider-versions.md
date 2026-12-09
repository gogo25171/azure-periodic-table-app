# Provider versions and changelogs

The Terraform snippets come from the documentation of each Terraform provider.
To tell which release a snippet was read from, and what changed for a resource
over time, the collector records two files next to the snippets of each
provider:

| File | Content |
| --- | --- |
| `public/<provider>/code/sync.json` | Release the snippets were collected from, docs commit, per resource status, history of the runs. |
| `public/<provider>/code/changelog.json` | Per resource history read from the provider `CHANGELOG` files. |

Both are written by `python/terraform-collector.py` (with the helpers of
`python/collector_common.py` and `python/changelog_parser.py`) and committed by
the weekly workflow, like the snippets. Nothing calls the network when a
resource sheet opens: the app only reads these files.

## How the collector picks the release

For each provider, the collector:

1. reads the latest release from the Terraform registry
   (`https://registry.terraform.io/v1/providers/<namespace>/<name>`);
2. resolves the matching Git tag (`v<version>`) with `git ls-remote` (the
   GitHub API is the fallback when `git` is missing);
3. reads every documentation page **at that tag**, not on `main`, so a snippet
   always matches a published release. A resource whose `terraformUrl` is
   pinned to an older release (`/2.99.0/` instead of `/latest/`) is read at
   that release;
4. keeps the resource block of the first example that declares the resource
   type, plus the `data` and `locals` blocks it references;
5. looks for a deprecation notice in the introduction of the page (*This
   resource is deprecated...*, *superseded by*), with the replacement resource
   when the notice names one;
6. reads `CHANGELOG.md` and the per major files (`CHANGELOG-v3.md` for
   azurerm, `CHANGELOG_v7.md` for google, the `release/5.x` branch linked from
   the aws changelog) at the same tag.

When something cannot be reached, the collector never records a wrong
release:

- the registry does not answer: the provider is **skipped**, its snippets,
  `sync.json` and `changelog.json` are kept as they are;
- the tag cannot be resolved while the previous run recorded a release (GitHub
  down, rate limit): skipped too, the next run tries again;
- the tag cannot be resolved and no release was ever recorded (a repository
  that does not tag `v<version>`): the docs are read on the default branch and
  the run is recorded **without** a release.

Run it locally from the `python/` directory, for every provider or only some:

```bash
cd python
pip install -r requirements.txt
python3 terraform-collector.py            # every provider
python3 terraform-collector.py azure ovh  # only these
python -m unittest discover -s tests      # offline tests of the helpers
```

`terraform fmt` is applied to the snippets when Terraform is installed, as in
the workflow.

## `sync.json`

```json
{
  "schema": 1,
  "terraform": {
    "provider": { "source": "ovh/ovh", "namespace": "ovh", "name": "ovh", "repository": "https://github.com/ovh/terraform-provider-ovh" },
    "collectedAt": "2026-12-08T11:06:06Z",
    "version": "2.26.0",
    "publishedAt": "2026-11-25T10:00:00Z",
    "ref": "v2.26.0",
    "commit": "be57686...",
    "changelog": { "files": ["https://github.com/ovh/terraform-provider-ovh/blob/v2.26.0/CHANGELOG.md"], "resources": 18 },
    "summary": { "resources": 20, "failed": 0 },
    "resources": {
      "ovh-dedicated-server": {
        "type": "ovh_dedicated_server_update",
        "changedIn": "2.26.0",
        "changedAt": "2026-12-08T11:06:06Z",
        "deprecated": { "text": "This resource is deprecated...", "replacement": "ovh_dedicated_server" }
      }
    },
    "history": [
      { "collectedAt": "2026-12-08T11:06:06Z", "version": "2.26.0", "added": [], "modified": ["ovh-dedicated-server"], "removed": [], "failed": [] }
    ]
  }
}
```

Per resource:

- `changedIn` / `changedAt`: release and date of the run that last changed the
  snippet. Absent for a snippet that has not changed since the first recorded
  run;
- `pinned`: release the documentation link is pinned to;
- `error`: why the last run could not refresh the snippet (`not-found`: no
  documentation page at that release; `no-example`: no example declares the
  resource). The file on disk then comes from an earlier run, recorded in
  `lastCheckedIn` / `lastCheckedAt`;
- `deprecated`: the notice of the documentation, and the replacement.

A run that changes nothing (same release, same snippets, same facts) does not
rewrite the file, so the weekly workflow only opens a pull request when there
is something to review. `collectedAt` is therefore the date of the **last run
that changed something**, and `history` keeps the last 20 such runs, newest
first. The TypeScript side of the format is `src/lib/provider-sync.ts`; bump
`SYNC_SCHEMA` in both files on an incompatible change.

## `changelog.json`

Keyed by resource type, each entry has `since` (release of the
`New Resource` entry, absent when the resource predates the changelog),
`firstSeen` (oldest release mentioning the resource), `total` and the 10 newest
`changes` (`version`, `date`, `kind`, `text`). `kind` is the section of the
changelog: `breaking`, `deprecation`, `removal`, `feature`, `enhancement`,
`bugfix`, `note`, `docs` or `other`.

The parser understands the layouts of azurerm (`` `azurerm_x` - text ``), aws
(`resource/aws_x: text`), google (`` `google_x` `` mentioned in the text) and
ovh (`` `r/ovh_x`: text `` under emoji titles). Data sources, ephemeral
resources, list resources and actions are skipped. Scaleway publishes its notes
as GitHub releases, not in a `CHANGELOG.md`, so it has no `changelog.json`.

## Where it is shown

- **Resource sheet**, Terraform tab: a *Compatibility* box with the release
  the snippet is based on and its collection date, the release that last
  changed it, the minimum provider version (`since`), a deprecation badge with
  the replacement, and the newest changelog entries of the resource with a
  link to the full changelog. The box is hidden when the collector never saw
  the resource.
- **[Admin dashboard](admin.md)**: the *Synchronisation* and *Scheduled tasks*
  sections, and the `provider-version-outdated`, `deprecated-resource` and
  `snippet-not-collected` rules.

## Not covered yet

- The Bicep and ARM collectors do not write a `sync.json` section (they would
  record Azure API versions rather than a provider release).
- One Terraform provider per cloud: `azure/azapi`, `hashicorp/azuread` or
  `hashicorp/google-beta` variants are not collected.
