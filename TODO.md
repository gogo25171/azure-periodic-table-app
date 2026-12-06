# TODO

## En cours / à faire

### Prochaines demandes (2026-10-28)

- [ ] **Ressources manquantes** : passer les catalogues en revue et ajouter ce qui manque, en commençant par **Azure AI Foundry** (qui absorbe Azure OpenAI et AI Studio : `azurerm_ai_foundry`, `azurerm_ai_foundry_project`), puis les autres services récents de chaque provider. Pour les renommages, garder l'id existant et changer le nom.
- [x] **Icônes AWS et Google Cloud** — Les SVG sélectionnés dans theSVG sont versionnés dans le projet pour AWS (72/72) et Google Cloud (34/36). `yarn icons:sync --update` actualise la sélection sur demande.
- [ ] **Autres formats d'affichage** : en plus du tableau périodique, une vue **mindmap** (le provider au centre, une boîte par catégorie avec un sous-titre d'une ligne, ses ressources listées avec leur icône), comme le « AWS Cloud Mindmap » de LinkedIn. Même données, seul le rendu change : un sélecteur de vue dans la barre d'outils. La vue mindmap rend aussi l'export PNG plus lisible pour partager.
  > **Image de référence (2026-12-06)** : « AWS Cloud Mindmap — Know the box, find the service », photo retirée du dossier `IMAGE INTERESSANT A INTEGRER`. Dix boîtes avec un sous-titre chacune : Compute (*Run your code*), Storage (*Keep your files*), Networking (*Connect and deliver*), Databases (*Store structured data*), Integration and Messaging (*Pass messages between apps*), Data Analytics (*Process and query data*), AI and Machine Learning (*Build smart apps*), Security and Identity (*Control access*), Monitoring (*Watch and audit*), DevOps and IaC (*Build and deploy*). Les sous-titres sont à reprendre (traduits) pour toutes les catégories et tous les providers.
  > **Ressources AWS de l'image absentes du dataset** : Kinesis Data Firehose (`aws_kinesis_firehose_delivery_stream`), EMR (`aws_emr_cluster`), AWS Config (`aws_config_config_rule`), X-Ray (`aws_xray_group`), Systems Manager au-delà des paramètres (`aws_ssm_document`), CodeDeploy (`aws_codedeploy_app`), CloudFormation (`aws_cloudformation_stack`), CloudWatch Alarm (`aws_cloudwatch_metric_alarm`), Bedrock au-delà des guardrails (`aws_bedrockagent_agent`). Fargate (mode de lancement d'ECS) et Textract (API sans ressource Terraform) n'ont pas de ressource propre : les citer dans la description d'ECS et dans une note.
  > **Catégorie Security** : elle existe depuis l'import du catalogue Azure. Y déplacer aussi IAM Role, KMS Key, Cognito User Pool, Secrets Manager, WAF Web ACL et ACM Certificate (aujourd'hui dans Management ou Networking), puis leurs équivalents Google Cloud, OVHcloud et Scaleway.
- [ ] **Visite guidée annotée, dans l'app et dans la doc** : repères numérotés sur l'interface avec leur légende, façon notice d'appareil (Blaupunkt / fiche « Radio 86 »).
  > **Ordre décidé** : d'abord dans l'app, puis éventuellement des captures fixes dans la doc dans un second temps. À regarder de plus près avant de coder.
  > **Dans l'app** : un bouton « ? » dans la barre d'outils qui affiche des pastilles numérotées par-dessus l'interface réelle (tableau, barre d'outils, fiche ressource) et la légende à côté. Comme c'est posé sur la vraie interface, ça reste à jour tout seul. Une seule définition des repères (`src/lib/tour.ts` : sélecteur, numéro, clé i18n) pour les deux usages.
  > **Dans la doc** : une page « Interface tour » avec des captures annotées générées depuis ces mêmes définitions par un script Puppeteer (`puppeteer-core` + Chrome local, déjà testé hors dépôt), à relancer quand l'interface change (étape « Documentation » de la checklist).

### 🔴 Priorité 1 : espace admin (fraîcheur des données) et versions des ressources

> **Consigne** : c'est le prochain chantier. Quand je demande « qu'est-ce qu'il faut faire ? », on fait ce bloc dans l'ordre, puis on commit (un commit par étape, `yarn verify` vert à chaque fois).

- [x] **1. `/admin` actif seulement si `ADMIN_PASSWORD` est défini, sinon 404 (en dev comme en prod).**
  > Aujourd'hui la page s'affiche toujours et l'API répond 503 sans mot de passe. Cible : sans `ADMIN_PASSWORD`, `/admin` **et** `/api/admin/*` répondent 404, comme si la route n'existait pas.
  > **Implémentation** : `src/app/admin/page.tsx` est un composant client → le renommer en `admin-dashboard.tsx` et créer un `page.tsx` serveur qui appelle `notFound()` quand `process.env.ADMIN_PASSWORD` est vide, sinon rend le dashboard. Dans `api/admin/audit/route.ts`, remplacer les 503 par des 404 (GET et POST). Éviter un `middleware.ts` : il tourne sur le runtime edge, où la lecture des variables serveur au runtime est moins fiable en auto-hébergé (Docker). Mettre à jour `.env.example`, `docs/features/admin.md`, `docs/getting-started/3-configuration.md` et `docs/reference/environment-variables.md`.

- [x] **2. Détecter les snippets orphelins (fichier sans ressource).**
  > Nouvelle règle `orphan-snippet` (warning) dans `src/lib/data-audit.ts` : tout fichier de `public/<provider>/code/{terraform,bicep,arm}/` dont le nom ne correspond à aucun `id` du dataset (ressource renommée ou supprimée). `data-audit.ts` reste pur : la liste des fichiers lui est injectée comme `iconExists` (nouvelle option `listSnippetFiles`), fournie par la route admin et par `scripts/validate-data.mjs`. Ajouter un test dans `tests/`.

- [ ] **3. Tracer la version du provider Terraform utilisée à chaque collecte.**
  > Aujourd'hui tous les `terraformUrl` pointent sur `/latest/` et le collecteur lit la branche `main` des docs GitHub : on ne sait pas sur quelle version reposent les snippets.
  > `python/terraform-collector.py` écrit un fichier `public/<provider>/code/sync.json` : namespace/nom du provider, **version** (dernier tag GitHub au moment de la collecte, ou mieux : collecter directement sur ce tag plutôt que sur `main`), date de collecte, SHA du commit des docs, et la liste des ressources ajoutées / modifiées / supprimées pendant ce run. Garder un **historique** (les N derniers runs) dans le même fichier, pour l'étape 5. Faire de même pour `arm-collector.py` et `bicep-collector.py` (version d'API Azure au lieu de version de provider).
  > Source de la dernière version publiée : `https://registry.terraform.io/v1/providers/<namespace>/<name>` → champ `version`.
`  > **Par ressource, depuis les CHANGELOG (demandé le 2026-10-28, à faire en premier)** : les CHANGELOG des providers ont un format stable, donc pas besoin d'IA pour l'essentiel. ``**New Resource:** `azurerm_x` `` donne la **version d'introduction**, et les lignes `` - `azurerm_x` - ... `` sous chaque titre de version donnent l'**historique propre à la ressource** (à afficher dans la fiche à la place du lien CHANGELOG global). Attention : azurerm découpe ses changelogs par version majeure (`CHANGELOG-v2.md`, `-v3.md`…), il faut tous les lire. Le collecteur écrit le résultat par ressource (`since`, `changes: [{version, date, kind, text}]`) à côté de `sync.json`.
  > **Avec une IA, en plus** : résumer l'historique d'une ressource, classer les changements (breaking / majeur / mineur), repérer les dépréciations et le remplaçant, et extraire d'autres infos utiles des notes de version. Garder l'IA hors du chemin critique : résultat mis en cache dans les fichiers générés, relu dans la PR hebdomadaire.

- [ ] **4. Signaler un provider en retard sur sa dernière version.**
  > Règle `provider-version-outdated` : compare la version de `sync.json` à celle du registre Terraform. Écart de version mineure → `info`, écart de version majeure → `warning` (jamais `error` : la CI ne doit pas casser parce que HashiCorp publie une release). Comme ça demande un appel réseau : dans la route admin avec un cache (1 h), et dans la CLI derrière un flag `yarn validate:data --online` (la CI reste hors-ligne).

- [ ] **5. Dans `/admin` : voir si les données sont à jour et l'historique des mises à jour automatiques.**
  > Nouvelle section « Synchronisation » en tête du dashboard, par provider : version collectée vs dernière publiée (badge à jour / en retard), date de la dernière collecte (« il y a 3 jours »), nombre de snippets / ressources sans snippet / orphelins.
  > Section « Tâches planifiées » : chaque workflow cron (`run-code-collector.yml` le dimanche à 00:00 UTC, `dependency-check.yml` le lundi à 06:00 UTC) avec sa planification lisible, la **prochaine exécution**, et ses derniers runs : date, statut (succès / échec), PR ouverte et **ce qui a changé** (ressources ajoutées / modifiées / supprimées, lues dans l'historique de `sync.json`).
  > Les statuts et liens des runs viennent de l'API GitHub (`GET /repos/{owner}/{repo}/actions/workflows/{file}/runs`) avec un `GITHUB_TOKEN` côté serveur, optionnel : sans token, n'afficher que ce que contient `sync.json`. À documenter dans `.env.example`.

  > **Fiche par provider Terraform (demandé le 2026-10-28)** : pour chaque cloud (ex. Azure), lister **tous les providers Terraform référencés** par ses ressources (`hashicorp/azurerm`, et demain `azure/azapi`…) avec, à titre d'information : date de création du provider, dernière version et date de publication, nombre de versions, lien CHANGELOG et dépôt GitHub, nombre de ressources du tableau qui l'utilisent, ressources figées sur une ancienne version. Sources : `GET https://registry.terraform.io/v1/providers/<ns>/<name>` (`published_at`, `versions`, `source`, `downloads`) et `GET /v2/providers?filter[namespace]=…` pour la date de création ; comptage depuis les `terraformUrl` (déjà parsés par `src/lib/snippet-versions.ts`). À afficher dans `/admin` et sur une page publique « Providers » (doc ou app).
  > **Description de chaque provider** (à quoi il sert, quand le choisir), rédigée à la main dans un petit fichier de métadonnées, car le registre ne la donne pas. Par exemple :
  > - `hashicorp/azurerm` : le provider de base, avec des ressources typées et validées pour la plupart des services, mais en retard de quelques semaines ou mois sur les nouveautés Azure ;
  > - `hashicorp/azuread` : Microsoft Entra ID (utilisateurs, groupes, applications, service principals), via Microsoft Graph et non ARM ;
  > - `azure/azapi` : accès direct à l'API REST ARM, avec tous les types et toutes les versions d'API, preview compris, dès leur sortie ; on écrit le corps JSON soi-même et la validation est moindre. Sert aussi à compléter azurerm (`azapi_update_resource`) ;
  > - autres candidats : `microsoft/azuredevops`, `microsoft/fabric` ; équivalents chez les autres clouds : `hashicorp/awscc` (AWS Cloud Control, « l'azapi d'AWS »), `hashicorp/google-beta`.
  >
  > **Plusieurs providers par ressource** : en plus du provider par défaut, proposer des variantes dans la fiche ressource, par exemple un Storage Account avec `azurerm_storage_account` (simple, par défaut) **et** avec `azapi_resource` (`type = "Microsoft.Storage/storageAccounts@<api>"`, plus verbeux mais à jour). Affichage : un sélecteur de provider dans l'onglet Terraform, avec une ligne qui explique quand préférer la variante. Données : `public/<provider>/code/terraform-<variante>/<id>.tf` (ex. `terraform-azapi/`), qui va dans le sens de la généralisation `snippets: { ... }` prévue dans « Ajouter d'autres langages d'IaC ». Les snippets azapi peuvent se générer depuis la version d'API déjà lue dans le snippet Bicep (même type, même version), donc sans nouvelle source.

- [ ] **6. Fiche ressource : informer l'utilisateur sur les versions et la compatibilité.**
  > Nouvelle section « Compatibilité » dans la sidebar de `/resource/[id]`, alimentée par les métadonnées écrites par les collecteurs (un `public/<provider>/code/meta/<id>.json` ou un champ par ressource dans `sync.json`), lues côté serveur dans `resource/[id]/page.tsx` comme les snippets :
  > - **version du provider** sur laquelle repose le snippet (« basé sur azurerm 4.12.0 ») et date de mise à jour ;
  > - **version minimale** de Terraform et du provider pour utiliser la ressource (bloc `required_providers` / version d'apparition de la ressource, à extraire du CHANGELOG du provider) ;
  > - **ressource dépréciée** : badge bien visible et ressource de remplacement si la doc l'indique (les docs contiennent des mentions « deprecated » / « superseded by ») ;
  > - pour Bicep/ARM : la **version d'API** utilisée (`Microsoft.X/y@2024-01-01`) ;
  > - lien vers le CHANGELOG du provider.
  > Libellés dans les deux dictionnaires (`en` / `fr`). Ne rien afficher quand l'information manque (les providers sans snippets aujourd'hui).
  > **Commencé** : chaque onglet de la carte Code affiche déjà ce qui se lit sans les collecteurs (`src/lib/snippet-versions.ts`, `src/components/snippet-version-info.tsx`) : provider et type de ressource Terraform (depuis `terraformUrl`), dernière version publiée et sa date (registre Terraform, cache 1 h, `src/lib/terraform-registry.ts`), lien CHANGELOG, avertissement quand `terraformUrl` est figé sur une ancienne version ; pour Bicep/ARM, type Azure, version d'API, badge préversion et date de l'API. **Reste** (après l'étape 3) : version sur laquelle repose le snippet, date de collecte, version minimale / d'apparition, dépréciation et remplaçant.
  > **Patch notes complètes par version** : les CHANGELOG.md sont parsables (`BREAKING CHANGES` / `FEATURES` / `ENHANCEMENTS` / `BUG FIXES`), mais **mon avis** reste que c'est hors sujet ici. Ça mérite son propre projet (un « changelog explorer » multi-providers) ; ici on se limite à ce qui concerne la ressource affichée.

### Reprises du dépôt de l'auteur (jsoconno/azure-periodic-table-app, commit `a275273`)

> Le catalogue Azure (200 ressources) a été importé le 2026-12-06, voir `docs/features/providers.md`. Ne **pas** reprendre la marque Infracodebase : `infracodebaseUrl` dans `src/config.ts`, les logos `public/infracodebase-*`, le bouton « Start building with Infracodebase » et les titres « by Infracodebase ». Ne pas reprendre non plus son `package.json` (React 18.3.1) : ajouter seulement les paquets listés ci-dessous.

- [ ] **Serveur MCP** : permettre à un agent de code (Claude Code, Codex…) d'interroger le catalogue.
  > **Chez lui** : `src/server/catalog-mcp.ts` (outils `search_resources` et `get_resource` : recherche par nom, abréviation, catégorie ou type ARM, puis fiche complète avec règles de nommage, cycle de vie, points de terminaison privés et exemple Terraform/Bicep/ARM), `src/server/catalog-example.ts` (lecture des extraits), `src/app/api/mcp/route.ts` (point d'entrée HTTP `POST /api/mcp`, transport Streamable HTTP sans session, corps limité à 64 Ko, origine vérifiée) et `src/components/connect-agent.tsx` (bouton « Connect to the MCP server » et fenêtre avec la commande à copier pour Codex et Claude Code).
  > **Paquets** : `@modelcontextprotocol/sdk` (^1) et `zod` (^4, importé en `zod/v4`) ; `@radix-ui/react-tooltip` et `Icons.Mcp` pour le bouton.
  > **Adaptations** : son catalogue ne lit que `azure` → couvrir les cinq fournisseurs ; remplacer l'URL `https://www.azureperiodictable.com` des fiches et de `productionEndpoint` par la mienne ; il lit les DNS dans `private-endpoint-dns.json` via `getPrivateEndpoints`, moi dans `dnsConfiguration` → adapter `get_resource` ; retirer les appels `track` si le suivi d'usage n'est pas repris ; documenter la connexion dans la doc MkDocs.

- [ ] **Quotas de l'assistant IA** : limiter le nombre de questions par visiteur avant de réactiver le chat (`ENABLE_CHAT`).
  > **Chez lui** : `src/server/chat-quota.ts`, appelé au début de `src/pages/api/generate.ts` (chez moi `generate.tsx`). 5 questions par minute et 20 par jour et par visiteur ; l'adresse IP est hachée en SHA-256 ; les compteurs sont dans Upstash Redis (`UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`, script Lua atomique) avec un repli en mémoire quand l'appli tourne en local ; au-delà, réponse 429 avec le délai d'attente.
  > **Adaptations** : il lit l'IP dans l'en-tête `x-vercel-forwarded-for` (Vercel) → en Docker, lire l'en-tête du reverse proxy de confiance, ou la connexion directe ; prévoir un stockage sans Upstash (Redis dans `docker/compose.yml` ou mémoire) ; ajouter les variables à `.env.example` et à `docs/reference/environment-variables.md`. À faire avec la tâche « Pouvoir brancher d'autres IA que OpenAI ».

- [ ] **Suivi d'usage** : savoir combien de visites, d'ouvertures de la fenêtre MCP et d'appels MCP.
  > **Chez lui** : `@vercel/analytics` : `<Analytics />` dans `src/app/layout.tsx`, `track('MCP setup opened')` dans `connect-agent.tsx`, et côté serveur `track('MCP lookup', { tool })` et `track('MCP connected')` dans `api/mcp/route.ts`, envoyés après la réponse avec `after()`.
  > **Adaptations** : Vercel Analytics ne fonctionne que sur Vercel → pour Docker, choisir un outil auto-hébergeable (Umami ou Plausible) derrière une variable d'environnement, désactivé par défaut. Remplacer ou supprimer au passage Google Analytics dans `layout.tsx` (l'ID `GA_TRACKING_ID` est injecté sans guillemets dans `gtag('config', …)`).

- [ ] **Suite de l'import du catalogue Azure**
  > - Afficher dans le panneau latéral les nouveaux champs importés mais pas encore affichés : `lifecycle` (service retiré ou en préversion, 17 ressources) et `namingSource` / `namingKey` (source de la règle de nommage).
  > - 13 longueurs gardées chez moi, car il les a remplacées par du texte (VM Windows/Linux, zones DNS, définitions de Policy…) : vérifier au cas par cas.
  > - Préfixes en double (avertissements de `yarn validate:data`) : `cosmos-` (compte et base Cosmos DB) et `egst-` (abonnement et topic système Event Grid) ; ils sont aussi en double chez lui.
  > - 19 extraits modifiés des deux côtés gardés dans ma version, et 70 fichiers Bicep/ARM pas repris car ils lisent seulement une ressource existante sans déclarer de version d'API : comparer avec `git diff upstream/main -- public/azure/code`.
  > - Automatiser les prochains imports avec les mêmes règles (script `scripts/import-upstream-azure.mjs`).

- [ ] **Fiche ressource : vue simple et vue détaillée imprimable** (demandé le 2026-12-06).
  > **Décision** : garder l'interface actuelle du tableau et le panneau latéral, ne **pas** reprendre le nouveau design de l'auteur.
  > **Vue simple** = le panneau latéral actuel, qui laisse le tableau visible. Y ajouter un bouton « Ouvrir en pleine page ».
  > **Vue détaillée** = une vraie page `/resource/<id>` pré-générée pour les cinq providers (`generateStaticParams`), avec titre et description propres (partage, référencement, `sitemap.ts`). S'inspirer des sections de son `src/components/service-page.tsx` sans la marque Infracodebase : présentation (catégorie, description, cycle de vie, type ARM), règles de nommage (abréviation, longueur, caractères autorisés, portée d'unicité, source AVM), exemples Terraform / Bicep / ARM avec leur doc, points de terminaison privés par cloud, liens utiles, sommaire qui suit le défilement.
  > **Impression** : bouton « Imprimer » (`window.print()`) et feuille `@media print` : masquer l'en-tête, les boutons et le chat, déplier tous les onglets de code, afficher l'URL après chaque lien, éviter les coupures au milieu d'un bloc de code (`break-inside: avoid`), une fiche tient sur une ou deux pages A4. L'export PDF vient avec (« Enregistrer en PDF » du navigateur).

- [ ] **Nouveautés du service dans la fiche** (demandé le 2026-12-06) : savoir si le service lui-même (Compte de stockage, AI Foundry…) a eu des mises à jour récentes, et quand.
  > À ne pas confondre avec les tâches 3 et 6 de la priorité 1, qui suivent le **provider Terraform**. Ici, ce sont les annonces du **service** : préversions, disponibilité générale, retraits.
  > **Sources** : Azure Updates (`https://azure.microsoft.com/updates`, flux RSS `https://www.microsoft.com/releasecommunications/api/v2/azure/rss`, et le serveur MCP « Microsoft Release Communications » mentionné sur cette page) ; les pages « What's new » de Microsoft Learn par service (ex. AI Foundry) ; pour les autres providers, le flux AWS « What's New », les release notes par produit de Google Cloud, les changelogs OVHcloud et Scaleway.
  > **Affichage** : un badge « Dernière annonce il y a 3 jours / 8 mois » (vert, orange, gris selon l'ancienneté), les 3 à 5 dernières annonces avec leur type (préversion, GA, retrait) et le lien. Un retrait annoncé alimente le champ `lifecycle`.
  > **Mise en œuvre** : rattacher chaque ressource à un ou plusieurs mots-clés produit (le flux Azure a des catégories par service), collecte hebdomadaire dans un fichier généré (`public/<provider>/updates.json`) par le même workflow que les snippets, pas d'appel réseau au chargement de la page.

- [ ] **Liens directs vers la ressource, pas seulement la doc générale** (demandé le 2026-12-06).
  > **Constat** : `portalUrl` ouvre la liste des ressources du type pour 157 ressources Azure, et 23 liens Microsoft Learn sont partagés par 53 ressources (ex. la même page pour le load balancer interne, externe et ses règles).
  > **À ajouter** : (1) un lien « Créer dans le portail » (`https://portal.azure.com/#create/<offre>`) quand l'offre existe ; (2) un petit formulaire facultatif (abonnement, groupe de ressources, nom) qui construit le lien vers **sa** ressource : `https://portal.azure.com/#@/resource/subscriptions/<sub>/resourceGroups/<rg>/providers/<resource>/<entity>/<nom>/overview`, valeurs gardées dans le navigateur seulement ; (3) des pages Learn propres à chaque ressource à la place des 23 liens partagés ; (4) l'équivalent pour les autres providers (liens de console AWS par région, Google Cloud par projet).

### Autres chantiers

- [ ] **Thème « Système » en plus de clair et sombre** : un troisième choix qui suit le réglage de l'ordinateur (et change tout seul si l'OS passe en sombre le soir).
  > **État actuel** : `layout.tsx` configure déjà `ThemeProvider` avec `defaultTheme="system"` et `enableSystem`, donc une première visite suit l'OS. Mais le bouton de `src/components/header.tsx` (version mobile et version bureau) ne fait que basculer entre `themes.LIGHT` et `themes.DARK` : dès qu'on clique, le mode système est perdu sans moyen d'y revenir. Autre défaut : le bouton compare `theme` au lieu de `resolvedTheme`, il affiche donc le soleil et « mode clair » quand le thème vaut `system`, même si l'OS est en sombre.
  > **Implémentation** : ajouter `SYSTEM: 'system'` à `themes` dans `src/lib/utils`, remplacer la bascule par un menu à trois choix (le `dropdown-menu` de shadcn/ui existe déjà) ou un cycle clair → sombre → système, avec une icône écran pour le mode système ; afficher l'icône d'après `theme` et les couleurs d'après `resolvedTheme` ; ajouter la clé `header.systemMode` en français et en anglais ; mettre à jour `docs/features/` si le thème y est décrit.

- [ ] Ajouter une section prix qui viens du projet "terracost" (que je modifie) ou autres
  > **Précision (2026-10-28)** : afficher le **prix détaillé** dans la fiche ressource (par SKU / région / unité de facturation), pas seulement le lien vers le calculateur.

- [ ] **Séance d'optimisation** : poids des pages et du bundle (`next build` + analyse), rendu des 150 cellules, chargement des icônes, temps de réponse de `/resource/[id]` (lectures disque + appel au registre), temps de build Docker.

- [ ] Corriger que quand on télécharge l'image, les icônes par défaut (quand il ne trouve pas l'icône inscrit dans le JSON de la ressource) ne s'affichent pas toujours.
  > **Note (partiellement traité)** : deux corrections ont été faites : (1) les cellules sans icône affichent désormais `default-icon.svg` au lieu de rien (`src/components/column.tsx`), (2) `download.tsx` attend que **toutes** les images soient chargées avant de lancer html2canvas. S'il reste des trous dans l'export, la cause suivante est `next/image` qui sert du WebP via l'`imgix` loader de `next.config.js` : html2canvas ne peut pas rasteriser une image cross-origin non taintée. Piste : inliner `default-icon.svg` en `data:` URI, ou passer les cellules en `<img>` simple pendant l'export.

- [ ] Voir si les catégories sont assez généralistes, s'il faut en rajouter ou en supprimer et autres ajustements par rapport aux autres providers + voir si je fais des catégories spécifiques par provider.
  > **Note / avis** : après avoir rempli AWS (60), GCP (36), OVH (20) et Scaleway (25), les 13 catégories tiennent la route sauf **deux trous nets** :
  > - **Sécurité & Identité** : IAM, KMS, Secrets Manager, WAF, ACM, Cognito, les policies Scaleway… sont aujourd'hui rangés dans `Management` (ou `Networking` pour WAF/ACM), ce qui rend la colonne Management fourre-tout. C'est l'ajout le plus rentable.
  > - **Supervision / Observabilité** : CloudWatch, Cloud Logging/Monitoring, Cockpit, les alertes OVH sont aussi dans `Management`.
  > À l'inverse `Virtual Desktop` est très Azure-centré (seulement WorkSpaces et Cloud Workstations ailleurs) et `Migration` ne concerne qu'Azure/AWS : je les garderais quand même, une catégorie peu peuplée ne coûte rien visuellement.
  > **Contre les catégories spécifiques par provider** : la taxonomie commune est justement ce qui permet de comparer deux clouds côte à côte, et la légende + les couleurs sont globales (`categoryData`). Si un provider a un service inclassable, un champ `tags?: string[]` sur `Item` serait préférable à une catégorie dédiée.
  > **Coût de l'ajout** : enum `Categories` + une couleur dans `categoryData` + les deux dictionnaires i18n + reclasser une trentaine de ressources. ~1h. Décision à prendre avant d'ajouter d'autres providers, pour ne pas reclasser deux fois.
  > **Source externe qui va dans le même sens** : le « AWS Cloud Mindmap » vu sur LinkedIn découpe le catalogue en 11 boîtes : Compute, Storage, Networking, Databases, Integration & Messaging, Data Analytics, AI & ML, **Security & Identity**, **Monitoring**, **DevOps & IaC** (+ le centre). On retrouve exactement nos deux trous, plus DevOps/IaC (CodePipeline, CloudFormation…) qu'on range aujourd'hui dans `Dev Tools`. Chaque boîte a aussi un sous-titre d'une ligne (« Run your code », « Keep your files ») : bonne idée pour la légende et les infobulles de catégorie.
  >
  > **À trancher : proposer deux modes de catégorisation dans l'interface ?**
  > - *Mode « unifié »* (actuel) : nos 13 catégories, identiques pour tous les providers → permet de comparer deux clouds côte à côte, une seule légende, une seule palette.
  > - *Mode « natif »* : les catégories du provider lui-même (celles du registre Terraform / de son site : « Compute », « Networking », « Machine Learning », « Developer Tools »…) → plus familier pour quelqu'un qui vient de la doc AWS ou GCP, mais la légende et les couleurs changent à chaque provider, et la comparaison inter-cloud disparaît.
  > Ce sont effectivement des taxonomies très proches (à ~80 %), les écarts portent surtout sur la sécurité/identité et l'observabilité — d'où l'intérêt de comparer les deux avant de figer nos catégories.
  > **Implémentation envisagée** : ajouter un champ optionnel `nativeCategory?: string` sur `Item` (rempli automatiquement, c'est la section indiquée par le registre Terraform), puis un sélecteur « Catégories : unifiées / natives » dans la barre d'outils qui change simplement la clé de regroupement et la légende. Ça évite de dupliquer les données et reste réversible. À faire **après** la décision sur Sécurité & Supervision, pas avant.

- [ ] Ajouter plus de logs dans l'application pour mieux comprendre ce qu'il se passe.
  > **Note / avis** : la base est posée (`src/lib/logger.ts`, niveau piloté par `NEXT_PUBLIC_LOG_LEVEL`, actif dans i18n, recherche, export et route admin). Ce qu'il reste à instrumenter, par ordre d'utilité : changement de provider, ouverture d'une fiche ressource (id + provider), échec de chargement d'icône (aujourd'hui silencieux via `onError`), lecture des snippets côté serveur dans `resource/[id]/page.tsx`, et l'API `/api/generate`. Attention à deux choses : ne rien logger côté client qui ressemble à une donnée personnelle, et garder `warn` par défaut en production (un `console.log` par cellule = 150 lignes au rendu).
  > Pour du vrai suivi d'erreurs en production, un logger maison ne suffira pas : Sentry (ou Vercel Log Drains) donnerait les stack traces côté client, ce que `console.*` ne remonte nulle part.

- [ ] Voir comment je peux automatiser la récupération et l'ajout des nouvelles ressources avec leurs données pour chaque provider (via Terraform, les sites officiels de chaque provider, etc.).
  > **Note / avis** : à séparer en deux problèmes, parce qu'ils n'ont pas la même solution.
  > **1. La liste des ressources → automatisable à 100 %.** La doc des providers Terraform est sur GitHub dans un format stable (`docs/resources/*.md` pour ovh/scaleway, `website/docs/r/*.html.markdown` pour hashicorp/*). Un script peut lister tous les fichiers d'un provider, en retirer ceux déjà présents dans notre dataset, et sortir un JSON directement consommable par `yarn add:resource --file`. C'est l'extension naturelle de `python/terraform-collector.py` (déjà multi-namespace depuis les derniers changements). Un workflow hebdomadaire pourrait ouvrir une issue « 12 nouvelles ressources AWS détectées ».
  > **2. Les conventions de nommage (`slug`, `length`, `restrictions`) → pas automatisable de façon fiable.** Terraform ne les expose pas. Azure a une table officielle scrapable (« Naming rules and restrictions for Azure resources » + les abréviations CAF), AWS et GCP documentent ça service par service, en prose. Réalistement : génération assistée (LLM sur la page de doc du service) puis relecture humaine, avec `yarn validate:data` comme garde-fou.
  > **Ordre conseillé** : (a) script de diff registre ↔ dataset, (b) issue automatique hebdomadaire, (c) pré-remplissage assisté des champs de nommage. Ne pas commiter automatiquement : une ressource mal classée est plus coûteuse qu'une ressource manquante.

- [ ] Ajouter d'autres langages d'IaC par provider (l'équivalent de Bicep/ARM pour Azure).
  > **Note** : la structure est déjà là (`bicepCode` / `armCode` sur `Item`, onglets conditionnés à `provider === 'azure'` dans `sidebar.tsx`). Candidats par provider : **AWS** → CloudFormation (YAML) et CDK (TypeScript) ; **GCP** → Config Connector (YAML k8s) ou gcloud CLI, Deployment Manager étant en fin de vie ; **OVH/Scaleway** → la CLI officielle (`ovhcloud` / `scw`), il n'existe pas de langage déclaratif maison ; **transverse** → Pulumi, OpenTofu (compatible Terraform), Crossplane, Ansible.
  > Deux décisions à prendre avant de coder : (1) généraliser `Item` en `snippets: { terraform?: string; bicep?: string; cloudformation?: string; ... }` plutôt que d'ajouter un champ par langage, (2) généraliser la lecture fichier de `resource/[id]/page.tsx` (aujourd'hui trois chemins en dur) pour balayer `public/<provider>/code/<langage>/<id>.<ext>`. Les onglets de la sidebar suivraient alors les langages réellement disponibles, sans `if` par provider.

- [ ] Ajouter des données pour d'autres providers.
  > **Note / suggestions par ordre d'intérêt** :
  > - **Européens / souverains** (cohérent avec OVH + Scaleway déjà présents) : Hetzner Cloud (provider TF `hetznercloud/hcloud`), Exoscale (`exoscale/exoscale`), Infomaniak, Clever Cloud, Outscale (`outscale/outscale`), IONOS.
  > - **Gros manquants du marché** : Oracle Cloud (`oracle/oci`), IBM Cloud (`IBM-Cloud/ibm`), Alibaba Cloud (`aliyun/alicloud`), Tencent Cloud.
  > - **Développeur / edge** : DigitalOcean (`digitalocean/digitalocean`), Vultr (`vultr/vultr`), Linode/Akamai (`linode/linode`), Cloudflare (`cloudflare/cloudflare`), Fly.io, Render.
  > - **Kubernetes / PaaS transverses** : Kubernetes lui-même, Nomad, Proxmox pour l'on-premise.
  > Tous ceux entre parenthèses ont un provider Terraform officiel, donc `yarn add:provider` + le collecteur de snippets fonctionnent directement. Commencer par Hetzner et DigitalOcean : petits catalogues (~20 ressources) et doc très propre.

- [ ] Chercher des icônes de service pour OVHcloud et Scaleway. Consulter theSVG et les catalogues officiels, vérifier les licences puis intégrer uniquement les SVG utilisés.

- [ ] Publier le TODO dans la documentation MkDocs, mais avec de vrais visuels.
  > **Note** : une liste de cases à cocher brute n'apporte rien de plus que le fichier `TODO.md` du dépôt. Ce qui vaudrait le coup : une page « Roadmap » avec (a) un diagramme Mermaid `gantt` ou `timeline` des chantiers (Mermaid est déjà activé dans MkDocs via `pymdownx.superfences`), (b) des cartes Material (`grid cards`) par chantier avec statut et effort estimé, (c) des badges d'état, et (d) éventuellement les compteurs réels (ressources par provider, erreurs de données) générés automatiquement depuis `yarn validate:data --json` au moment du build.
  > **Attention** : le TODO est en français alors que la doc est en anglais → soit on le traduit (page `roadmap.md` en anglais + `roadmap.fr.md` pour la version française), soit on l'assume comme page francophone. Et il faudra choisir une source unique : soit `TODO.md` est généré depuis la page de doc, soit l'inverse, sinon les deux vont diverger.

- [ ] Pouvoir brancher d'autres IA que OpenAI sur le chat des fiches ressources.
  > **Note** : la route `src/pages/api/generate.tsx` appelle l'API OpenAI en dur (URL, en-tête `Authorization`, format de stream) et le composant `chatbox.tsx` lit du SSE. Pour ouvrir à d'autres fournisseurs, il faut d'abord isoler un petit adaptateur (`src/lib/ai/<provider>.ts`) exposant `stream(prompt, messages)`, puis choisir l'implémentation via une variable `AI_PROVIDER`.
  > **Candidats** :
  > - **Anthropic (Claude)** : `https://api.anthropic.com/v1/messages`, en-têtes `x-api-key` + `anthropic-version`, stream SSE — le plus proche d'OpenAI en effort.
  > - **Google Gemini** : `generativelanguage.googleapis.com`, format de messages différent (`contents`/`parts`).
  > - **Mistral** : API compatible OpenAI, donc quasi gratuit à ajouter (juste l'URL de base et la clé) — bon argument « souveraineté » cohérent avec OVH/Scaleway dans le tableau.
  > - **Azure OpenAI** : même format qu'OpenAI mais URL par déploiement + en-tête `api-key`.
  > - **Ollama / LM Studio (local)** : `http://localhost:11434/api/chat`, aucune clé, utile pour développer sans coût ni fuite de données.
  > - **OpenRouter** : un seul point d'entrée compatible OpenAI pour des dizaines de modèles — la solution la plus rentable si l'objectif est « beaucoup de modèles » plutôt que « une intégration native par éditeur ».
  > **Variables à prévoir** : `AI_PROVIDER`, `AI_MODEL`, `AI_BASE_URL` (pour les APIs compatibles OpenAI et le local), et la clé propre à chaque fournisseur. Toutes **sans** préfixe `NEXT_PUBLIC_`.
  > **Attention** : le chat est désactivé par défaut (`ENABLE_CHAT = false`) et la route n'a ni quota ni limite de débit. Avant d'ouvrir ça en production, prévoir un rate limit, sinon la clé API est utilisable par n'importe quel visiteur.

- [ ] Écrire les bonnes pratiques du projet sous forme de *skills* Claude Code (`.claude/skills/`).
  > **Note** : aujourd'hui les conventions sont dans `CLAUDE.md` (chargé à chaque session) et dans `docs/contributing/`. Une skill est plus adaptée pour ce qui est *procédural* et pas nécessaire à chaque échange : elle n'est chargée que lorsque la tâche correspond, ce qui garde `CLAUDE.md` court.
  > **Candidats** :
  > - `yarn-workflow` : yarn uniquement (jamais `npm install`, qui créerait un `package-lock.json` divergent — il en reste d'ailleurs un commité dans le dépôt, à supprimer), `--frozen-lockfile` en CI, ce que fait `yarn check` avant de pousser, comment lire `yarn check:deps`, la règle des montées de version par paliers.
  > - `add-cloud-resource` : le parcours complet ajout d'une ressource (script, champs obligatoires, vérification des URLs Terraform sur GitHub avant de les écrire, `yarn validate:data`).
  > - `add-cloud-provider` : les 10 points d'intégration + les étapes manuelles restantes (icône, pack d'icônes, doc).
  > - `docs-and-i18n` : source unique en anglais, `*.fr.md` pour traduire, `mkdocs build --strict`, ne pas remettre de pied de page « Dernière mise à jour ».
  > **Attention** : une skill qui répète `CLAUDE.md` est du bruit. Le bon découpage est : `CLAUDE.md` = ce qui est vrai tout le temps (architecture, conventions), skills = les procédures pas-à-pas déclenchées par une tâche précise.

- [ ] Planifier la montée de version des dépendances (voir `yarn check:deps`) : Next 15 → 16, Tailwind 3 → 4, ESLint 8 → 9 (flat config). Paliers faits : Next 13 → 14.2.35 → 15.5.28 et React 18 → 19 (plus aucune vulnérabilité critique). Les 5 hautes restantes viennent de `braces`, sans correctif, et ne servent qu'au build et au lint (Tailwind, ESLint).

- [ ] Vérifier si `jspdf`, `@tiptap/*`, `axios`, `shiki`, `react-markdown` sont encore utilisés : plusieurs semblent être des reliquats. Les retirer supprimerait une bonne partie des alertes de sécurité.

## Fait

- [x] Ajouter la possibilité de changer la langue (français/anglais) dans l'application et dans la documentation.
  > App : `src/i18n/` + sélecteur dans le header, choix mémorisé dans le navigateur. Doc : plugin `mkdocs-static-i18n` (source unique en anglais, version FR servie sous `/fr/`, traduction page par page possible via `*.fr.md`).
- [x] Faire une interface admin pour voir s'il y a des bugs dans les données des providers (accessible via un mot de passe dans les variables d'environnement).
  > `/admin` + `ADMIN_PASSWORD`, règles partagées avec la CLI (`src/lib/data-audit.ts`, `yarn validate:data`).
- [x] Faire un script pour ajouter facilement de nouvelles ressources ou un nouveau provider.
  > `yarn add:resource` (interactif ou `--file`), `yarn add:provider` (10 fichiers modifiés d'un coup, `--dry-run` disponible).
