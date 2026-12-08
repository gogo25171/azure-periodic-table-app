# Resource pages

Every resource has two views.

| View | Route | Rendered | Use |
| --- | --- | --- | --- |
| Side panel | `/resource/<id>` | on request, over the table | quick look, the table stays visible |
| Detailed page | `/resource/<id>/details` | at build time, on its own | reading, sharing, printing |

The side panel has an **Open the full page** link to the detailed page, and the
detailed page has a **Back to the table** button that reopens the side panel
with the right provider selected.

## Detailed page

`src/app/resource/[id]/details/page.tsx` is pre-generated for the resources of
all five providers (`generateStaticParams`); any other id is a 404
(`dynamicParams = false`). Each page has its own title, description and
canonical URL built from `NEXT_PUBLIC_SITE_URL`, and is listed in
`/sitemap.xml` (`src/app/sitemap.ts`).

It is a **standalone route**: the layout always mounts `TableWrapper`, which
renders only the page for the paths matched by `isStandalonePath`
(`src/lib/routes.ts`), as it does for `/admin`.

Sections, with an outline that follows the scrolling:

- **Overview**: description, lifecycle notice, category and, for Azure, the
  resource type (`Microsoft.Storage/storageAccounts`);
- **Naming rules**: abbreviation, length, valid characters, uniqueness scope,
  source of the rule (AVM naming utility) and the provider's official pages;
- **Code examples**: every available snippet (Terraform, Bicep, ARM) at once,
  each with its reference documentation, provider or API version;
- **Private endpoints**: sub-resources and DNS zones per cloud, when known;
- **Useful links**: documentation, pricing, console, Terraform Registry, shell
  and pricing calculator, then the direct link form described below.

The snippets come from the same place as in the side panel: the files under
`public/<provider>/code/` win over the inline strings of the data file
(`src/lib/resource-code.ts`). Because the detailed pages are generated at build
time, a new snippet file reaches them with the next build; the side panel reads
it on the next request.

## Printing

The **Print** button calls `window.print()`; the browser's *Save as PDF* gives
the PDF export. The print stylesheet (`@media print` in `src/app/globals.css`):

- hides the toolbar, the outline and the forms;
- prints on the light palette, whatever the screen theme, and the code in black
  when the dark syntax theme is active;
- writes the address after every external link;
- wraps the code instead of cutting it, and avoids breaking a block that fits
  on one page;
- uses A4 pages and ends with the address of the page.

## Direct link to your own resource

The console links of the datasets open the list of every resource of a type.
Under **Useful links**, a small form builds the link to *your* resource:

| Provider | Fields | Link |
| --- | --- | --- |
| Azure | subscription ID, resource group, name | `https://portal.azure.com/#@/resource/subscriptions/<sub>/resourceGroups/<rg>/providers/<type>/<name>/overview` |
| AWS | region | the service console with `?region=<region>` |
| Google Cloud | project ID | the product console with `?project=<project>` |

The link appears once every field is valid. The subscription, resource group,
region and project are kept in the browser's `localStorage`
(`periodic-table.console-target`) and never sent anywhere; the resource name is
not kept. The form is not offered for nested Azure types (a subnet needs the
name of its virtual network), for resources outside a resource group
(management groups, policies), nor for OVHcloud and Scaleway, whose console
URLs carry no project. The rules live in `src/lib/provider-links.ts` and are
covered by `tests/provider-links.test.mjs`.
