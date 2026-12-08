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
  /**
   * Meters (exact `meterName`) that price running the resource itself, from
   * which the "from X / month" headline is computed; 'all' when every
   * hourly, daily or monthly row qualifies (VM sizes). Without it the sheet
   * shows the table only: the cheapest meter of a service is often an add-on
   * (a capacity unit, a disk mount, a relay hour) and would mislead.
   */
  startingAt?: 'all' | string[];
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
  startingAt: 'all',
};

const windowsVm: AzurePriceQuery = {
  serviceName: 'Virtual Machines',
  armSkuNames: COMMON_VM_SIZES,
  productNameContains: 'Windows',
  excludeMeters: EVICTABLE,
  startingAt: 'all',
};

const managedDisks: AzurePriceQuery = {
  serviceName: 'Storage',
  productNameContains: 'Managed Disks',
};

const blockBlob: AzurePriceQuery = { serviceName: 'Storage', productNames: ['General Block Blob v2'] };
const containerApps: AzurePriceQuery = { serviceName: 'Azure Container Apps' };
const vpnGateway: AzurePriceQuery = {
  serviceName: 'VPN Gateway',
  startingAt: ['Basic Gateway', 'VpnGw1', 'VpnGw1AZ'],
};
const loadBalancer: AzurePriceQuery = {
  serviceName: 'Load Balancer',
  global: true,
  startingAt: ['Standard Included LB Rules and Outbound Rules'],
};
const flexibleServer = (serviceName: string): AzurePriceQuery => ({
  serviceName,
  productNameContains: 'Flexible Server',
  startingAt: ['B1MS'],
});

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
    startingAt: ['Basic Fixed Cost', 'Standard Fixed Cost'],
  },
  bastion: {
    serviceName: 'Azure Bastion',
    startingAt: ['Basic Gateway', 'Standard Gateway', 'Premium Gateway'],
  },
  firewall: {
    serviceName: 'Azure Firewall',
    startingAt: ['Basic Deployment', 'Standard Deployment', 'Premium Deployment'],
  },
  'load-balancer-external': loadBalancer,
  'load-balancer-internal': loadBalancer,
  'private-endpoint': {
    serviceName: 'Virtual Network',
    productNames: ['Virtual Network Private Link'],
    global: true,
    startingAt: ['Standard Private Endpoint'],
  },
  'public-ip-address': {
    serviceName: 'Virtual Network',
    productNames: ['IP Addresses'],
    startingAt: ['Standard IPv4 Static Public IP'],
  },
  'virtual-network-gateway': vpnGateway,
  'vpn-gateway': vpnGateway,

  // Compute and web
  'app-service-plan': {
    serviceName: 'Azure App Service',
    productNameContains: 'Plan',
    startingAt: ['B1', 'B1 App'],
  },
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
  'container-instance': {
    serviceName: 'Container Instances',
    productNames: ['Container Instances'],
    excludeMeters: EVICTABLE,
  },
  'container-kubernetes-service': {
    serviceName: 'Azure Kubernetes Service',
    productNames: ['Azure Kubernetes Service'],
  },
  'container-registry': {
    serviceName: 'Container Registry',
    startingAt: ['Basic Registry Unit', 'Standard Registry Unit', 'Premium Registry Unit'],
  },

  // Databases
  'azure-managed-redis': {
    serviceName: 'Redis Cache',
    productNameContains: 'Azure Managed Redis',
    startingAt: 'all',
  },
  'cache-for-redis': {
    serviceName: 'Redis Cache',
    productNameContains: 'Azure Redis Cache',
    startingAt: ['C0 Cache'],
  },
  'cosmos-db-account': {
    serviceName: 'Azure Cosmos DB',
    productNames: ['Azure Cosmos DB', 'Azure Cosmos DB autoscale'],
  },
  'mysql-flexible-server': flexibleServer('Azure Database for MySQL'),
  'postgresql-flexible-server': flexibleServer('Azure Database for PostgreSQL'),
  'sql-database': {
    serviceName: 'SQL Database',
    productNameContains: 'SQL Database Single',
    startingAt: ['B DTU'],
  },

  // Storage
  'storage-account': blockBlob,
  'blob-container': blockBlob,
  'azure-files-share': { serviceName: 'Storage', productNames: ['Files v2'] },
  'storage-queue': { serviceName: 'Storage', productNames: ['Queues v2'] },
  'storage-table': { serviceName: 'Storage', productNames: ['Tables'] },

  // AI and analytics
  'search-service': {
    serviceName: 'Azure Cognitive Search',
    startingAt: ['Basic Unit', 'Standard S1 Unit'],
  },
  'data-factory': { serviceName: 'Azure Data Factory v2', productNames: ['Azure Data Factory v2'] },
  'databricks-workspace': { serviceName: 'Azure Databricks' },
  'digital-twins-instance': { serviceName: 'Digital Twins' },
  'event-grid-namespace': { serviceName: 'Event Grid', startingAt: ['Standard Throughput Unit'] },
  'event-grid-topic': { serviceName: 'Event Grid' },
  'event-hub-namespace': {
    serviceName: 'Event Hubs',
    startingAt: ['Basic Throughput Unit', 'Standard Throughput Unit', 'Premium Processing Unit'],
  },
  'iot-device-provisioning-services': {
    serviceName: 'IoT Hub',
    productNames: ['IoT Hub Device Provisioning'],
  },
  'iot-hub': { serviceName: 'IoT Hub', productNames: ['IoT Hub'], startingAt: 'all' },
  'microsoft-fabric': { serviceName: 'Microsoft Fabric', productNames: ['Fabric Capacity'] },
  'stream-analytics': {
    serviceName: 'Stream Analytics',
    productNames: ['Stream Analytics'],
    startingAt: ['Standard Streaming Unit'],
  },
  'synapse-analytics-sql-dedicated-pool': {
    serviceName: 'Azure Synapse Analytics',
    productNames: ['Azure Synapse Analytics Dedicated SQL Pool'],
    startingAt: 'all',
  },

  // Integration
  'api-management': {
    serviceName: 'API Management',
    startingAt: [
      'Developer Unit',
      'Basic Unit',
      'Basic v2 Unit',
      'Standard Unit',
      'Standard v2 Unit',
      'Premium Unit',
      'Premium v2 Unit',
    ],
  },
  'app-configuration-store': {
    serviceName: 'App Configuration',
    startingAt: ['Developer Instance', 'Standard Instance', 'Premium Instance'],
  },
  'azure-web-pubsub': { serviceName: 'Web PubSub', startingAt: ['Standard Unit', 'Premium Unit'] },
  'integration-account': {
    serviceName: 'Logic Apps',
    productNames: ['Logic Apps Integration Account'],
    startingAt: 'all',
  },
  'logic-apps': { serviceName: 'Logic Apps', productNames: ['Logic Apps'] },
  'maps-account': { serviceName: 'Azure Maps' },
  'notification-hubs-namespace': {
    serviceName: 'Notification Hubs',
    startingAt: ['Basic Unit', 'Standard Unit'],
  },
  'service-bus-namespace': {
    serviceName: 'Service Bus',
    startingAt: ['Standard Base Unit', 'Premium Messaging Unit'],
  },
  signalr: { serviceName: 'SignalR', startingAt: ['Standard Unit', 'Premium Unit'] },

  // Security and management
  'app-insights': { serviceName: 'Application Insights' },
  'automation-account': { serviceName: 'Automation' },
  'key-vault': { serviceName: 'Key Vault', productNames: ['Key Vault'] },
  'key-vault-managed-hsm': {
    serviceName: 'Key Vault',
    productNames: ['Key Vault HSM Pool'],
    startingAt: 'all',
  },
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
