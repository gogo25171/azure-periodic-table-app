---
name: add-cloud-resource
description: Use when adding, importing or completing one or more cloud resources (cells of the periodic table) in a provider dataset src/app/data/<provider>.ts, including bulk imports from yarn detect:resources output, or when asked which Terraform resources are still missing from the table.
---

# Add a cloud resource

Field reference and the JSON payload format: [docs/contributing/adding-resources.md](../../../docs/contributing/adding-resources.md).
Data model and id rules: [AGENTS.md](../../../AGENTS.md) (*Multi-provider data model*).
How to run yarn without Node.js: the *yarn-workflow* skill.

## 1. Find what is missing (optional)

```bash
yarn detect:resources --provider aws --out detected.json
```

It diffs the Terraform registry with the dataset and writes a payload array with the
registry fields pre-filled (`name`, `id`, `terraformUrl`, `resource`, suggested `category`).
Keep only the entries that deserve a cell: a whole service, not a sub-resource such as a
policy, an attachment or an association (`_detection.parent` names the parent resource).
The weekly *Detect new resources* workflow posts the same diff as one issue per provider.
`_detection` is triage help only; `yarn add:resource` ignores it.

## 2. Fill the payload

For every entry, in a JSON file (one object, or an array of objects):

1. `id`: provider prefix (`aws-`, `gcp-`, `ovh-`, `scaleway-`, none for Azure), lowercase,
   hyphens. It is the URL of the sheet, so never reuse or rename an existing one.
2. `terraformUrl`: open it (or fetch `https://registry.terraform.io/v1/providers/<ns>/<name>`
   and look for the slug) before writing it. Use `/latest/`, never a pinned version, and the
   provider's own namespace (`hashicorp/azurerm`, `hashicorp/aws`, `hashicorp/google`,
   `ovh/ovh`, `scaleway/scaleway`).
3. `slug`, `length`, `restrictions`: from the provider's naming documentation (Azure: *Naming
   rules and restrictions for Azure resources* and the CAF abbreviations). Terraform does not
   expose them; never invent them. If unknown, say so in the report rather than guessing.
4. `description`: one or two sentences, in English, without another provider's name (the
   audit flags foreign keywords).
5. `category`: an enum key of `src/app/constants.ts`. Check the suggested one: the registry
   subcategory is only a hint.
6. `learnUrl`, `pricingReferenceUrl`, `portalUrl`: official pages, `https://` only.
7. `icon`: an existing file under `public/<provider>/icons/<Category>/`, or `''` for the
   default icon. For AWS and Google Cloud, map a theSVG slug in `scripts/icon-map.json` and
   run `yarn icons:sync`.
8. `terraformCode`: may stay empty, the weekly collector writes
   `public/<provider>/code/terraform/<id>.tf` from `terraformUrl`. For Azure, Bicep and ARM
   snippets also live under `public/azure/code/`, not in `azure.ts`.
9. `column`: a 1-based column index or `"new"`; omitted means the last column. Prefer the
   column that already holds the same category.

## 3. Insert

```bash
yarn add:resource --file resource.json
```

The script checks every entry first (provider, category, id not taken, column), inserts them
in order, then runs `yarn validate:data` for each provider touched.

Without Node.js on a checkout Docker cannot mount (Google Drive): run it in a named
container and copy the data file back.

```bash
docker compose -f docker/compose.yml -f docker/compose.dev.yml run --build --no-deps -T --name add-res app \
  sh -c 'cat > /tmp/r.json && yarn add:resource --file /tmp/r.json' < resource.json
docker cp add-res:/usr/src/app/src/app/data/aws.ts src/app/data/aws.ts
docker rm add-res
```

## 4. Check and commit

1. `yarn validate:data --provider <provider> --verbose`: no error, and no new warning you
   cannot explain (an empty `slug` is an error, an empty `length` or `restrictions` a warning).
2. `yarn verify`, then look at the cell in `yarn dev` (pick the provider, click the cell).
3. One commit per provider or per coherent batch, e.g. `feat(data): add 4 AWS analytics services`.
4. If the resource count of a provider changed noticeably, update `docs/index.md` and
   `docs/features/providers.md`.
