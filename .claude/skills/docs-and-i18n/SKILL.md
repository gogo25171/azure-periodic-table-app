---
name: docs-and-i18n
description: Use when writing or editing the MkDocs documentation under docs/ or mkdocs.yml, translating a doc page into French, or adding, renaming or translating a UI string in src/i18n/dictionaries.ts (any user-visible text in a component).
---

# Documentation and translations

How both language systems work: [docs/features/languages.md](../../../docs/features/languages.md).
Conventions (English source, French TODO): [AGENTS.md](../../../AGENTS.md) (*Conventions*).

## UI strings

1. Never hard-code visible text in a component: add a key to the `en` dictionary of
   `src/i18n/dictionaries.ts`, then the same key to `fr`. `Dictionary` is typed from `en`, so
   a missing French key fails `yarn typecheck`.
2. Read it with `useTranslation()` (or `useLanguage()` for the language itself).
3. Keep `{placeholders}` identical in both languages; `tests/i18n.test.mjs` checks parity,
   empty strings and placeholders.
4. A new category: its label goes through the computed `category.${Categories.X}` key, so add
   both dictionary entries and the colour in `categoryData` (see AGENTS.md, *Categories and
   colors*).
5. Run `yarn typecheck && yarn test i18n`.

## Documentation pages

1. Write the page **once, in English**, under the right section of `docs/`.
2. Add it to `nav:` in `mkdocs.yml`, and its label to `nav_translations` of the `fr` locale
   in the same file.
3. Only translate when asked: create a sibling `<page>.fr.md`. Without it the French site
   serves the English page (fallback).
4. Do not add *Last updated* / *Dernière mise à jour* footers: the git-revision-date plugin
   writes them.
5. Link between pages with relative `.md` paths (`../features/admin.md`); strict mode turns a
   broken link into a build failure.
6. A new manual maintenance step goes into `docs/contributing/maintenance.md`; a new script or
   workflow goes into `docs/contributing/tooling.md`; a new environment variable goes into
   `.env.example` and `docs/reference/environment-variables.md`.

## Build the docs

```bash
pip install -r docs/requirements.txt && mkdocs build --strict
```

Without Python on the host:

```bash
MSYS_NO_PATHCONV=1 docker run --rm -e MKDOCS_GIT_DATES=false -v "$PWD:/repo" -w /repo python:3.12 \
  sh -c "pip install -q -r docs/requirements.txt && mkdocs build --strict"
```

On a checkout Docker cannot mount (Google Drive), use the `docs` service of
`docker/compose.yml` from a local copy, or let the `docs.yml` workflow build it on push.
Delete the generated `site/` folder afterwards if it appeared (it is git-ignored).
