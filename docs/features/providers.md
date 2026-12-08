# Cloud providers

Five datasets ship with the application. The provider is picked from the
header; the selection lives in memory only (`CloudProviderContext`) and resets
to Azure on reload.

| Provider | Id | Resources | Id prefix | Terraform provider |
| --- | --- | --- | --- | --- |
| Microsoft Azure | `azure` | 209 | *(none, historical ids)* | `hashicorp/azurerm` |
| AWS | `aws` | 84 | `aws-` | `hashicorp/aws` |
| Google Cloud | `google` | 42 | `gcp-` | `hashicorp/google` |
| OVHcloud | `ovh` | 25 | `ovh-` | `ovh/ovh` |
| Scaleway | `scaleway` | 30 | `scaleway-` | `scaleway/scaleway` |

## Why ids are prefixed

`/resource/<id>` looks the id up in **every** dataset, in order, and renders the
first match. Two providers sharing an id therefore hide one of the two
resources. The prefix keeps ids unique, and the rule is enforced by
`yarn validate:data`.

Azure keeps its bare ids for backwards compatibility with existing links.

## Services without a Terraform resource

A cell is one Terraform resource, so a service that is only an API or a mode of
another service has no cell of its own:

- **AWS Fargate** is a launch type of ECS (and EKS): it is set on the ECS
  service or task definition and is mentioned in the *ECS Cluster* description.
- **Amazon Textract** (document text extraction) is called through its API with
  no resource to provision, like Comprehend's real-time analysis or Rekognition
  image detection.

## Microsoft Foundry

Microsoft Foundry (formerly Azure AI Foundry, which absorbed Azure AI Studio
and Azure OpenAI) appears as several cells, one per resource to deploy:

| Cell | Resource | Terraform |
| --- | --- | --- |
| Microsoft Foundry account | `Microsoft.CognitiveServices/accounts`, kind `AIServices` | `azapi_resource` |
| Microsoft Foundry project | `Microsoft.CognitiveServices/accounts/projects` | `azapi_resource` |
| Foundry model deployment | `Microsoft.CognitiveServices/accounts/deployments` | `azurerm_cognitive_deployment` |
| Azure OpenAI in Foundry Models | `Microsoft.CognitiveServices/accounts`, kind `OpenAI` | `azurerm_cognitive_account` |
| Microsoft Foundry hub (classic) | `Microsoft.MachineLearningServices/workspaces`, kind `Hub` | `azurerm_ai_foundry` |
| Microsoft Foundry hub project (classic) | `Microsoft.MachineLearningServices/workspaces`, kind `Project` | `azurerm_ai_foundry_project` |

The hub-based resources are the former Azure AI Studio hubs. Microsoft
recommends a Foundry account and project for new work, and hub projects do not
work with the new Foundry portal. The Azure OpenAI cell kept its `openai-service`
id when it was renamed.

## Categories

Categories are shared across providers and declared in `src/app/constants.ts`:
General, Networking, Compute & Web, Containers, Databases, Storage, AI & ML,
Analytics & IoT, Virtual Desktop, Dev Tools, Integration, Migration, Security
and Management.

Each one is mapped to a colour in `categoryData`
(`src/components/periodic-table.tsx`) and translated in
`src/i18n/dictionaries.ts`. A category added to the enum without a colour
renders its cells with no background.

## Azure catalog imported from upstream

On 2026-12-06 the Azure dataset took in the catalog review published upstream
([jsoconno/azure-periodic-table-app](https://github.com/jsoconno/azure-periodic-table-app),
commit `a275273`, December 4, 2026): 47 new resources, corrected names,
descriptions, links, restrictions and lifecycle notices, the naming source of
each entry (`namingSource`, `namingKey`) and the refreshed Terraform, Bicep and
ARM files. The fork kept its own ids, prefixes, icons, private endpoint DNS,
`hashicorp/azurerm` registry links and short name lengths (`1-63`), its column
layout, and its own snippets wherever both sides had changed them or the upstream
file has no API version. Bicep and ARM files that only read an existing resource
were not imported.

## Icons

Icons are resolved from `public/<provider>/icons/<Category>/<file>` through the
`icon` field of each resource. A resource without an icon falls back to
`public/default-icon.svg`.

| Provider | Source |
| --- | --- |
| Azure | Microsoft Azure architecture icons, bundled in `public/azure/icons/` |
| AWS, Google Cloud | Selected [theSVG](https://github.com/glincker/thesvg) files in `public/aws/icons/` and `public/google/icons/` |
| OVHcloud, Scaleway | none yet: no open source product icon set was found |

For new AWS and Google Cloud entries, look in theSVG first. Choose the
provider's original service artwork, check its licence and verify that it is
recognisable at tile size in both themes. A subnet can share its VPC icon.
Record the resource id and upstream slug in `scripts/icon-map.json`.
The app serves the checked-in SVG files during development and in production.

```bash
yarn icons:sync                   # fetch missing mapped SVGs at the pinned commit and set icon paths
yarn icons:sync --update --dry-run # preview changes from the current theSVG default branch
yarn icons:sync --update          # refresh the selection and record the commit
```

Run these commands with Node 22.15 or later when maintaining icons. Inspect the SVG diff and
commit the selected files together with the mapping. Keep provider attribution
in the [credits](../about/credits.md) and `public/<provider>/icons/NOTICE.md`.

## Code snippets

The resource route reads
`public/<provider>/code/{terraform,bicep,arm}/<id>.{tf,bicep,json}` at request
time and, when the file exists, it **overrides** the snippet stored in the
dataset. All five providers have Terraform files. Azure also has Bicep and
ARM files. The weekly `Update Code Snippets` workflow refreshes examples.
