/* src/lib/private-endpoint-types.ts */

/**
 * Types and constants of the private endpoint card, kept apart from
 * `private-endpoints.ts` so that the client component does not bundle the
 * DNS snapshot: the resolver runs on the server only.
 */

export const PRIVATE_ENDPOINT_DNS_URL =
  'https://learn.microsoft.com/en-us/azure/private-link/private-endpoint-dns';

export type PrivateEndpointCloud = 'commercial' | 'government' | 'china';

export const PRIVATE_ENDPOINT_CLOUDS: PrivateEndpointCloud[] = ['commercial', 'government', 'china'];

/** One row of the Microsoft table: group IDs and the DNS zones they need. */
export type PrivateEndpointRecord = {
  groups: string[];
  zones: string[];
  forwarders: string[];
};

export type Guidance = { text: string; url: string };

export type PrivateEndpointInfo = {
  /** ARM type the private endpoint is created on, when DNS records are known. */
  target?: string;
  /** True when that target is another resource than the one shown. */
  related: boolean;
  /** Records per cloud; a cloud without records is absent. */
  clouds: Partial<Record<PrivateEndpointCloud, PrivateEndpointRecord[]>>;
  /** Advice for resources with a caveat or no DNS record of their own. */
  note?: Guidance;
  /** `microsoft` for the snapshot of the Microsoft page, `catalog` for `dnsConfiguration`. */
  source: 'microsoft' | 'catalog';
};
