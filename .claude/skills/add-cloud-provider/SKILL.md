---
name: add-cloud-provider
description: Use when adding a new cloud provider (a new dataset such as Hetzner, DigitalOcean or Oracle Cloud) to the periodic table, or when a provider is only partially wired (missing from the selector, the resource route, the audit, the add:resource prompts, yarn detect:resources or the snippet collector).
---

# Add a cloud provider

The integration points and the script options are in
[docs/contributing/adding-providers.md](../../../docs/contributing/adding-providers.md) and
encoded in `scripts/add-provider.mjs`. Never wire a provider by hand.

## 1. Gather the inputs

1. Terraform registry namespace: check it with
   `curl -s https://registry.terraform.io/v1/providers/<owner>/<name>`. Its `source` field is
   the GitHub repository: note whether the docs live in `docs/resources/*.md` or
   `website/docs/r/*.html.markdown`.
2. Id (lowercase, e.g. `hetzner`) and resource id prefix (e.g. `hcloud-`), unique among the
   existing prefixes.
3. Display name, Tailwind colour, documentation, console and pricing URLs.

## 2. Scaffold

```bash
yarn add:provider --id <id> --name "<Name>" --namespace <owner>/<name> --prefix <prefix> --dry-run
yarn add:provider --id <id> --name "<Name>" --namespace <owner>/<name> --prefix <prefix> \
  --color <tailwind-class> --docs <url> --console <url> --pricing <url>
```

Read the dry-run list first. The script writes into the repository: without Node.js, follow
the *yarn-workflow* skill to get the files back out of the container.

## 3. What the script cannot do

1. Replace the placeholder logo in `src/components/ui/icons.tsx` with the official one
   (inline `<svg>` using `currentColor`; check the brand licence).
2. Replace the starter resource with real ones:
   `yarn detect:resources --provider <id> --out detected.json`, then the
   *add-cloud-resource* skill.
3. Icon pack under `public/<id>/icons/<Category>/` if an open-source one exists (record its
   source and licence in the commit message).
4. Check the docs path the script wrote for the provider in `python/terraform-collector.py`
   (it assumes `docs/resources/{resource}.md`), then run the collector once to create
   `public/<id>/code/terraform/`.

## 4. Check and document

1. `yarn validate:data --provider <id> --verbose`, `yarn verify`, `yarn build`, then pick the
   provider in `yarn dev` and open a resource sheet.
2. Docs: a row in `docs/features/providers.md`, the counts in `docs/index.md`, the provider
   list of `AGENTS.md` (*Multi-provider data model*) and the namespace list of
   `docs/contributing/maintenance.md`. Follow the *docs-and-i18n* skill.
