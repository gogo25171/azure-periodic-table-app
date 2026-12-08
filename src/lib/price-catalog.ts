/* src/lib/price-catalog.ts
 *
 * What the price section of a resource sheet can ask for, shared by the
 * server (src/lib/pricing.ts, /api/pricing/[id]) and the client component
 * (src/components/price-section.tsx). It holds no server-only code.
 *
 * The only hand-written part of the feature is the mapping below: for each
 * catalogue resource, which service and products to query in the provider's
 * pricing API. A resource is listed only when the mapping is reliable, i.e.
 * the returned meters really are what that resource bills; every other
 * resource keeps showing the link to the provider's pricing page.
 * `yarn validate:data` reports the resources that have no mapping (info) and
 * the mapping keys that match no resource (error).
 */

/** One price of the provider's public catalogue. */
export type PriceRow = {
  product: string;
  sku: string;
  meter: string;
  /** Billing unit as published, e.g. "1 Hour", "1/Month", "10K", "1 GB/Month". */
  unit: string;
  /** Price of one unit, in the sheet currency. */
  price: number;
  /** The price applies from this usage onwards (tiered meters); 0 otherwise. */
  tierMinimumUnits: number;
};

/** What /api/pricing/[id] answers when the prices could be read. */
export type PriceSheet = {
  provider: string;
  resourceId: string;
  region: string;
  currency: string;
  /** Rows sorted by product, SKU, meter and tier, at most MAX_PRICE_ROWS. */
  rows: PriceRow[];
  /** Number of rows before the MAX_PRICE_ROWS cut. */
  totalRows: number;
  /** Cheapest row billed per hour, day or month, as a monthly amount. */
  startingAt?: { monthly: number; row: PriceRow };
  /** When the server read the prices from the API (ISO date). */
  fetchedAt: string;
  /** Official calculator to go further. */
  calculatorUrl: string;
};

export const MAX_PRICE_ROWS = 300;

/** Hours in a month, as used by the Azure and AWS calculators. */
export const HOURS_PER_MONTH = 730;

/**
 * Factor turning the price of one unit into a monthly amount, or undefined for
 * usage-based units (per GB, per 10K operations...) that have no monthly
 * meaning without a usage estimate.
 */
export function monthlyFactor(unit: string): number | undefined {
  const match = /^\s*(\d+(?:\.\d+)?)?\s*\/?\s*(hour|hours|day|days|month|months)\s*$/i.exec(
    unit
  );
  if (!match) return undefined;
  const quantity = match[1] ? Number(match[1]) : 1;
  if (!quantity) return undefined;
  const period = match[2].toLowerCase();
  const perMonth = period.startsWith('hour')
    ? HOURS_PER_MONTH
    : period.startsWith('day')
      ? 30
      : 1;
  return perMonth / quantity;
}

// ---------------------------------------------------------------------------
// Azure: Retail Prices API (https://prices.azure.com/api/retail/prices)
// ---------------------------------------------------------------------------

/**
 * How to query the Azure Retail Prices API for one resource. The server always
 * adds `priceType eq 'Consumption'` (pay-as-you-go, no reservation or savings
 * plan) and the region.
 */
export type AzurePriceQuery = {
  /** Exact `serviceName` of the API. */
  serviceName: string;
  /** Only these products (exact `productName`). */
  productNames?: string[];
  /** Only the products whose name contains this text. */
  productNameContains?: string;
  /** Drops the products whose name contains one of these words. */
  excludeProducts?: string[];
  /** Only these `armSkuName` values (VM sizes). */
  armSkuNames?: string[];
  /** Drops the meters or SKUs whose name contains one of these words. */
  excludeMeters?: string[];
  /** The service is not priced per region: its rows use armRegionName 'Global'. */
  global?: boolean;
};

/** A handful of common sizes, so a VM sheet stays readable. */
const COMMON_VM_SIZES = [
  'Standard_B1s',
  'Standard_B2s',
  'Standard_B2ms',
  'Standard_D2s_v5',
  'Standard_D4s_v5',
  'Standard_D8s_v5',
  'Standard_E2s_v5',
  'Standard_E4s_v5',
  'Standard_F2s_v2',
  'Standard_F4s_v2',
];

/** Spot and low priority capacity can be evicted: not the price to show. */
const EVICTABLE = ['Spot', 'Low Priority'];

const linuxVm: AzurePriceQuery = {
  serviceName: 'Virtual Machines',
  armSkuNames: COMMON_VM_SIZES,
  excludeProducts: ['Windows'],
  excludeMeters: EVICTABLE,
};

const windowsVm: AzurePriceQuery = {
  serviceName: 'Virtual Machines',
  armSkuNames: COMMON_VM_SIZES,
  productNameContains: 'Windows',
  excludeMeters: EVICTABLE,
};

const managedDisks: AzurePriceQuery = {
  serviceName: 'Storage',
  productNameContains: 'Managed Disks',
};

const containerApps: AzurePriceQuery = { serviceName: 'Azure Container Apps' };
const vpnGateway: AzurePriceQuery = { serviceName: 'VPN Gateway' };
const loadBalancer: AzurePriceQuery = { serviceName: 'Load Balancer', global: true };
const eventGrid: AzurePriceQuery = { serviceName: 'Event Grid' };

/** Catalogue id (src/app/data/azure.ts) → Retail Prices API query. */
export const AZURE_PRICE_QUERIES: Record<string, AzurePriceQuery> = {
  // Networking
  'application-gateway': {
    serviceName: 'Application Gateway',
    productNames: [
      'Application Gateway Basic v2',
      'Application Gateway Standard v2',
      'Application Gateway WAF v2',
    ],
  },
  bastion: { serviceName: 'Azure Bastion' },
  firewall: { serviceName: 'Azure Firewall' },
  'load-balancer-external': loadBalancer,
  'load-balancer-internal': loadBalancer,
  'private-endpoint': {
    serviceName: 'Virtual Network',
    productNames: ['Virtual Network Private Link'],
    global: true,
  },
  'public-ip-address': { serviceName: 'Virtual Network', productNames: ['IP Addresses'] },
  'virtual-network-gateway': vpnGateway,
  'vpn-gateway': vpnGateway,

  // Compute and web
  'app-service-plan': { serviceName: 'Azure App Service', productNameContains: 'Plan' },
  'function-app': { serviceName: 'Functions' },
  'managed-disk-data': managedDisks,
  'managed-disk-os': managedDisks,
  'virtual-machine-linux': linuxVm,
  'virtual-machine-scale-set-linux': linuxVm,
  'virtual-machine-windows': windowsVm,
  'virtual-machine-scale-set-windows': windowsVm,

  // Containers
  'container-app': containerApps,
  'container-app-environment': containerApps,
  'container-apps-job': containerApps,
  'container-instance': { serviceName: 'Container Instances', productNames: ['Container Instances'] },
  'container-kubernetes-service': {
    serviceName: 'Azure Kubernetes Service',
    productNames: ['Azure Kubernetes Service'],
  },
  'container-registry': { serviceName: 'Container Registry' },

  // Databases
  'azure-managed-redis': { serviceName: 'Redis Cache', productNameContains: 'Azure Managed Redis' },
  'cache-for-redis': { serviceName: 'Redis Cache', productNameContains: 'Azure Redis Cache' },
  'cosmos-db-account': {
    serviceName: 'Azure Cosmos DB',
    productNames: ['Azure Cosmos DB', 'Azure Cosmos DB autoscale'],
  },
  'mysql-flexible-server': {
    serviceName: 'Azure Database for MySQL',
    productNameContains: 'Flexible Server',
  },
  'postgresql-flexible-server': {
    serviceName: 'Azure Database for PostgreSQL',
    productNameContains: 'Flexible Server',
  },
  'sql-database': { serviceName: 'SQL Database', productNameContains: 'SQL Database Single' },

  // Storage
  'storage-account': { serviceName: 'Storage', productNames: ['General Block Blob v2'] },
  'blob-container': { serviceName: 'Storage', productNames: ['General Block Blob v2'] },
  'azure-files-share': { serviceName: 'Storage', productNames: ['Files v2'] },
  'storage-queue': { serviceName: 'Storage', productNames: ['Queues v2'] },
  'storage-table': { serviceName: 'Storage', productNames: ['Tables'] },

  // AI and analytics
  'search-service': { serviceName: 'Azure Cognitive Search' },
  'data-factory': { serviceName: 'Azure Data Factory v2', productNames: ['Azure Data Factory v2'] },
  'databricks-workspace': { serviceName: 'Azure Databricks' },
  'digital-twins-instance': { serviceName: 'Digital Twins' },
  'event-grid-namespace': eventGrid,
  'event-grid-topic': eventGrid,
  'event-hub-namespace': { serviceName: 'Event Hubs' },
  'iot-device-provisioning-services': {
    serviceName: 'IoT Hub',
    productNames: ['IoT Hub Device Provisioning'],
  },
  'iot-hub': { serviceName: 'IoT Hub', productNames: ['IoT Hub'] },
  'microsoft-fabric': { serviceName: 'Microsoft Fabric', productNames: ['Fabric Capacity'] },
  'stream-analytics': { serviceName: 'Stream Analytics', productNames: ['Stream Analytics'] },
  'synapse-analytics-sql-dedicated-pool': {
    serviceName: 'Azure Synapse Analytics',
    productNames: ['Azure Synapse Analytics Dedicated SQL Pool'],
  },

  // Integration
  'api-management': { serviceName: 'API Management' },
  'app-configuration-store': { serviceName: 'App Configuration' },
  'azure-web-pubsub': { serviceName: 'Web PubSub' },
  'integration-account': {
    serviceName: 'Logic Apps',
    productNames: ['Logic Apps Integration Account'],
  },
  'logic-apps': { serviceName: 'Logic Apps', productNames: ['Logic Apps'] },
  'maps-account': { serviceName: 'Azure Maps' },
  'notification-hubs-namespace': { serviceName: 'Notification Hubs' },
  'service-bus-namespace': { serviceName: 'Service Bus' },
  signalr: { serviceName: 'SignalR' },

  // Security and management
  'app-insights': { serviceName: 'Application Insights' },
  'automation-account': { serviceName: 'Automation' },
  'key-vault': { serviceName: 'Key Vault', productNames: ['Key Vault'] },
  'key-vault-managed-hsm': { serviceName: 'Key Vault', productNames: ['Key Vault HSM Pool'] },
  'log-analytics-workspace': { serviceName: 'Log Analytics' },
  'recovery-services-vault': { serviceName: 'Backup' },
};

/** `armRegionName` values offered in the region picker, with their display name. */
export const AZURE_REGIONS: Record<string, string> = {
  westeurope: 'West Europe',
  northeurope: 'North Europe',
  francecentral: 'France Central',
  germanywestcentral: 'Germany West Central',
  swedencentral: 'Sweden Central',
  switzerlandnorth: 'Switzerland North',
  uksouth: 'UK South',
  eastus: 'East US',
  eastus2: 'East US 2',
  centralus: 'Central US',
  westus2: 'West US 2',
  canadacentral: 'Canada Central',
  brazilsouth: 'Brazil South',
  southeastasia: 'Southeast Asia',
  japaneast: 'Japan East',
  australiaeast: 'Australia East',
  centralindia: 'Central India',
};

export const DEFAULT_AZURE_REGION = 'westeurope';

export const AZURE_CALCULATOR_URL = 'https://azure.microsoft.com/pricing/calculator/';

// ---------------------------------------------------------------------------
// Shared
// ---------------------------------------------------------------------------

/** Currencies offered in the picker (supported by every implemented source). */
export const PRICE_CURRENCIES = ['USD', 'EUR', 'GBP', 'CHF'] as const;

export type PriceCurrency = (typeof PRICE_CURRENCIES)[number];

export function isPriceCurrency(value: unknown): value is PriceCurrency {
  return typeof value === 'string' && (PRICE_CURRENCIES as readonly string[]).includes(value);
}

/** Region pickers of the providers that have a price source. */
export const PRICE_REGIONS: Record<string, { regions: Record<string, string>; default: string }> =
  {
    azure: { regions: AZURE_REGIONS, default: DEFAULT_AZURE_REGION },
  };

/** True when /api/pricing/[id] can answer for this resource. */
export function hasPriceSource(provider: string, resourceId: string): boolean {
  if (provider === 'azure') return Object.prototype.hasOwnProperty.call(AZURE_PRICE_QUERIES, resourceId);
  return false;
}

/** Resource ids with a price mapping, per provider (used by the data audit). */
export const PRICE_MAPPED_IDS: Record<string, string[]> = {
  azure: Object.keys(AZURE_PRICE_QUERIES),
};
