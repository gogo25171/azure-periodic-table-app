/* src/lib/price-mappings/google.ts
 *
 * Google Cloud resources → Cloud Billing Catalog API
 * (https://cloudbilling.googleapis.com/v1/services/<id>/skus). The API needs a
 * free API key (GOOGLE_CLOUD_PRICING_API_KEY, server side): without it the
 * Google sheets show the link to the pricing page only. Services are named by
 * their display name and resolved to their id at runtime, so no opaque service
 * id is hard-coded here; when Google renamed a service, both names are listed.
 */

import type { BaseMeters } from '@/lib/price-catalog';

export type GooglePriceQuery = {
  /** Service display names; the SKUs of every one that exists are read. */
  services: string[];
  /** Only the SKUs whose description contains one of these (case-insensitive). */
  descriptionIncludes?: string[];
  /** Drops the SKUs whose description contains one of these (case-insensitive). */
  excludeDescriptions?: string[];
  startingAt?: BaseMeters;
};

/**
 * Compute Engine bills a VM per vCPU and per GB of memory: the sheet lists
 * those unit prices for the common families, without a "from" amount.
 */
const computeEngine: GooglePriceQuery = {
  services: ['Compute Engine'],
  descriptionIncludes: [
    'E2 Instance',
    'N2 Instance',
    'N2D Instance',
    'N4 Instance',
    'C3 Instance',
    'C4 Instance',
    'T2D Instance',
  ],
  excludeDescriptions: ['Sole Tenancy', 'Custom', 'Commitment', 'Spot', 'Preemptible', 'Extended'],
};

/** Catalogue id (src/app/data/google.ts) → Cloud Billing Catalog filter. */
export const GOOGLE_PRICE_QUERIES: Record<string, GooglePriceQuery> = {
  // Compute
  'gcp-compute-engine': computeEngine,
  'gcp-instance-group-manager': computeEngine,
  'gcp-gke-node-pool': computeEngine,
  'gcp-gke': { services: ['Kubernetes Engine'] },
  'gcp-cloud-run': { services: ['Cloud Run'] },
  'gcp-cloud-functions': { services: ['Cloud Run Functions', 'Cloud Functions'] },
  'gcp-app-engine': { services: ['App Engine'] },
  'gcp-workstations-cluster': { services: ['Cloud Workstations'] },
  'gcp-artifact-registry': { services: ['Artifact Registry'] },

  // Storage and databases
  'gcp-cloud-storage': {
    services: ['Cloud Storage'],
    descriptionIncludes: ['Standard Storage', 'Nearline Storage', 'Coldline Storage', 'Archive Storage', 'Operations'],
  },
  'gcp-persistent-disk': {
    services: ['Compute Engine'],
    descriptionIncludes: ['PD Capacity', 'Hyperdisk'],
    excludeDescriptions: ['Commitment'],
  },
  'gcp-filestore': { services: ['Cloud Filestore', 'Filestore'] },
  'gcp-cloud-sql': {
    services: ['Cloud SQL'],
    descriptionIncludes: ['Cloud SQL for MySQL: Zonal', 'Cloud SQL for PostgreSQL: Zonal'],
    excludeDescriptions: ['Commitment'],
  },
  'gcp-alloydb-cluster': { services: ['AlloyDB'], excludeDescriptions: ['Commitment'] },
  'gcp-firestore': { services: ['Cloud Firestore', 'Firestore'] },
  'gcp-bigtable-instance': { services: ['Cloud Bigtable', 'Bigtable'] },
  'gcp-spanner-instance': { services: ['Cloud Spanner', 'Spanner'], excludeDescriptions: ['Commitment'] },
  'gcp-memorystore-redis': { services: ['Cloud Memorystore for Redis'] },

  // Networking
  'gcp-cloud-load-balancing': {
    services: ['Networking', 'Compute Engine'],
    descriptionIncludes: ['Forwarding Rule'],
  },
  'gcp-cloud-dns': { services: ['Cloud DNS'] },
  'gcp-cloud-nat': {
    services: ['Networking', 'Compute Engine'],
    descriptionIncludes: ['NAT Gateway'],
  },

  // Analytics, integration and operations
  'gcp-bigquery': { services: ['BigQuery'] },
  'gcp-pubsub-topic': { services: ['Cloud Pub/Sub'] },
  'gcp-dataflow-job': { services: ['Cloud Dataflow', 'Dataflow'] },
  'gcp-dataproc-cluster': { services: ['Cloud Dataproc', 'Dataproc'] },
  'gcp-cloud-build-trigger': { services: ['Cloud Build'] },
  'gcp-kms-crypto-key': { services: ['Cloud Key Management Service (KMS)'] },
  'gcp-secret-manager-secret': { services: ['Secret Manager'] },
  'gcp-logging-sink': { services: ['Cloud Logging'] },
  'gcp-monitoring-alert-policy': { services: ['Cloud Monitoring'], descriptionIncludes: ['Alert'] },
};

export const GOOGLE_REGIONS: Record<string, string> = {
  'europe-west1': 'Belgium (europe-west1)',
  'europe-west9': 'Paris (europe-west9)',
  'europe-west4': 'Netherlands (europe-west4)',
  'europe-west3': 'Frankfurt (europe-west3)',
  'europe-west2': 'London (europe-west2)',
  'europe-north1': 'Finland (europe-north1)',
  'us-central1': 'Iowa (us-central1)',
  'us-east1': 'South Carolina (us-east1)',
  'us-west1': 'Oregon (us-west1)',
  'northamerica-northeast1': 'Montréal (northamerica-northeast1)',
  'southamerica-east1': 'São Paulo (southamerica-east1)',
  'asia-southeast1': 'Singapore (asia-southeast1)',
  'asia-northeast1': 'Tokyo (asia-northeast1)',
  'australia-southeast1': 'Sydney (australia-southeast1)',
};

export const DEFAULT_GOOGLE_REGION = 'europe-west1';
