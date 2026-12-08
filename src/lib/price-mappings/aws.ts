/* src/lib/price-mappings/aws.ts
 *
 * AWS resources → AWS Price List Bulk API offer files
 * (https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/<offer>/current/<region>/index.csv,
 * public, no key, prices in US dollars). src/lib/price-sources/aws.ts streams
 * one offer file per service and region, keeps the on-demand rows any mapping
 * below can use, and caches them. Filters name the CSV columns as published.
 */

import type { BaseMeters } from '@/lib/price-catalog';

export type AwsPriceQuery = {
  /** Offer code of the Price List (AmazonEC2, AmazonS3, AWSLambda...). */
  offer: string;
  /** The service is priced in the "aws-other" file instead of per region. */
  global?: boolean;
  /** Column → accepted values (exact match). */
  where?: Record<string, string[]>;
  /** Only the rows whose PriceDescription contains one of these (case-insensitive). */
  descriptionIncludes?: string[];
  /** Drops the rows whose PriceDescription contains one of these (case-insensitive). */
  excludeDescriptions?: string[];
  /** Column shown under the product name (instance type, storage class...). */
  skuColumn?: string;
  /** Base meters, matched against the usage type without its region prefix. */
  startingAt?: BaseMeters;
};

/** A handful of current sizes, so an instance sheet stays readable. */
const COMMON_EC2_SIZES = [
  't3.micro',
  't3.small',
  't3.medium',
  't4g.small',
  't4g.medium',
  'm7i.large',
  'm7g.large',
  'c7i.large',
  'c7g.large',
  'r7i.large',
];

const ec2Linux: AwsPriceQuery = {
  offer: 'AmazonEC2',
  where: {
    'Product Family': ['Compute Instance'],
    'Instance Type': COMMON_EC2_SIZES,
    'Operating System': ['Linux'],
    Tenancy: ['Shared'],
    'Pre Installed S/W': ['NA'],
    CapacityStatus: ['Used'],
    'License Model': ['No License required'],
  },
  skuColumn: 'Instance Type',
  startingAt: 'all',
};

/** Not the price of running the resource: reservations left unused, extended support. */
const NOT_RUNNING = ['unused capacity reservation', 'unused reservation', 'ExtendedSupport'];

const RDS_SIZES = [
  'db.t4g.micro',
  'db.t4g.small',
  'db.t4g.medium',
  'db.m7g.large',
  'db.m7i.large',
  'db.r7g.large',
];

/** Catalogue id (src/app/data/aws.ts) → offer file filter. */
export const AWS_PRICE_QUERIES: Record<string, AwsPriceQuery> = {
  // Compute
  'aws-ec2-instance': ec2Linux,
  'aws-auto-scaling-group': ec2Linux,
  'aws-eks-node-group': ec2Linux,
  'aws-lambda-function': {
    offer: 'AWSLambda',
    excludeDescriptions: ['Managed-Instances', 'Managed Instances'],
  },
  'aws-ecs-service': { offer: 'AmazonECS', descriptionIncludes: ['Fargate'] },
  'aws-eks-cluster': {
    offer: 'AmazonEKS',
    descriptionIncludes: ['EKS cluster usage', 'EKS extended support', 'Provisioned Tier'],
    startingAt: ['Amazon EKS cluster usage*'],
  },
  'aws-ecr-repository': { offer: 'AmazonECR' },
  'aws-app-runner-service': { offer: 'AWSAppRunner' },
  'aws-lightsail-instance': {
    offer: 'AmazonLightsail',
    where: { 'Product Family': ['Lightsail Instance'] },
    excludeDescriptions: ['Windows'],
    startingAt: 'all',
  },

  // Storage
  'aws-s3-bucket': {
    offer: 'AmazonS3',
    where: { 'Product Family': ['Storage', 'API Request'] },
    skuColumn: 'Storage Class',
  },
  'aws-ebs-volume': {
    offer: 'AmazonEC2',
    where: {
      'Product Family': ['Storage', 'System Operation', 'Provisioned Throughput'],
      'Volume API Name': ['gp3', 'gp2', 'io2', 'io1', 'st1', 'sc1'],
    },
    skuColumn: 'Volume API Name',
  },
  'aws-efs-file-system': { offer: 'AmazonEFS', skuColumn: 'Storage Class' },
  'aws-fsx-lustre-file-system': { offer: 'AmazonFSx', descriptionIncludes: ['Lustre'] },
  'aws-glacier-vault': { offer: 'AmazonGlacier' },

  // Databases
  'aws-rds-instance': {
    offer: 'AmazonRDS',
    where: {
      'Product Family': ['Database Instance'],
      'Database Engine': ['MySQL', 'PostgreSQL'],
      'Deployment Option': ['Single-AZ'],
      'Instance Type': RDS_SIZES,
    },
    excludeDescriptions: NOT_RUNNING,
    skuColumn: 'Instance Type',
    startingAt: ['InstanceUsage:*'],
  },
  'aws-aurora-cluster': {
    offer: 'AmazonRDS',
    where: {
      'Product Family': ['Database Instance'],
      'Database Engine': ['Aurora MySQL', 'Aurora PostgreSQL'],
      'Instance Type': ['db.t4g.medium', 'db.r7g.large', 'db.r6g.large', 'db.serverless'],
    },
    excludeDescriptions: NOT_RUNNING,
    skuColumn: 'Instance Type',
    startingAt: ['InstanceUsage:*'],
  },
  'aws-dynamodb-table': { offer: 'AmazonDynamoDB' },
  'aws-elasticache-cluster': {
    offer: 'AmazonElastiCache',
    where: {
      'Product Family': ['Cache Instance'],
      'Instance Type': [
        'cache.t4g.micro',
        'cache.t4g.small',
        'cache.t4g.medium',
        'cache.m7g.large',
        'cache.r7g.large',
      ],
    },
    excludeDescriptions: NOT_RUNNING,
    skuColumn: 'Instance Type',
    startingAt: ['NodeUsage:*'],
  },
  'aws-memorydb-cluster': {
    offer: 'AmazonMemoryDB',
    excludeDescriptions: NOT_RUNNING,
    startingAt: 'all',
  },
  'aws-documentdb-cluster': {
    offer: 'AmazonDocDB',
    where: { 'Product Family': ['Database Instance', 'Database Storage', 'System Operation'] },
    skuColumn: 'Instance Type',
  },
  'aws-neptune-cluster': {
    offer: 'AmazonNeptune',
    where: { 'Product Family': ['Database Instance', 'Database Storage', 'Serverless'] },
    skuColumn: 'Instance Type',
  },
  'aws-redshift-cluster': {
    offer: 'AmazonRedshift',
    where: { 'Product Family': ['Compute Instance', 'Redshift Managed Storage', 'Serverless'] },
    skuColumn: 'Instance Type',
  },
  'aws-dms-replication-instance': {
    offer: 'AWSDatabaseMigrationSvc',
    where: { 'Product Family': ['Replication Server', 'Replication Storage'] },
    skuColumn: 'Instance Type',
  },

  // Networking
  'aws-load-balancer': { offer: 'AWSELB', skuColumn: 'Group' },
  'aws-nat-gateway': {
    offer: 'AmazonEC2',
    where: { 'Product Family': ['NAT Gateway'] },
    startingAt: ['NatGateway-Hours'],
  },
  'aws-transit-gateway': { offer: 'AmazonVPC', descriptionIncludes: ['Transit Gateway'] },
  'aws-route53-zone': {
    offer: 'AmazonRoute53',
    global: true,
    descriptionIncludes: ['hosted zone', 'queries'],
  },
  'aws-api-gateway': { offer: 'AmazonApiGateway' },
  'aws-cloud-map-namespace': { offer: 'AWSCloudMap' },

  // Integration and analytics
  'aws-sqs-queue': { offer: 'AWSQueueService' },
  'aws-sns-topic': { offer: 'AmazonSNS' },
  'aws-step-functions-state-machine': { offer: 'AmazonStates' },
  'aws-eventbridge-bus': { offer: 'AWSEvents' },
  'aws-kinesis-stream': { offer: 'AmazonKinesis' },
  'aws-msk-cluster': { offer: 'AmazonMSK' },
  'aws-athena-workgroup': { offer: 'AmazonAthena' },
  'aws-opensearch-domain': {
    offer: 'AmazonES',
    where: {
      'Instance Type': [
        't3.small.search',
        't3.medium.search',
        'm7g.large.search',
        'r7g.large.search',
        'or2.medium.search',
      ],
    },
    excludeDescriptions: NOT_RUNNING,
    skuColumn: 'Instance Type',
    startingAt: ['ESInstance:*'],
  },

  // Security, management and developer tools
  'aws-kms-key': { offer: 'awskms' },
  'aws-secrets-manager-secret': { offer: 'AWSSecretsManager' },
  'aws-cloudwatch-log-group': { offer: 'AmazonCloudWatch', descriptionIncludes: ['log'] },
  'aws-cloudtrail-trail': { offer: 'AWSCloudTrail' },
  'aws-ssm-parameter': { offer: 'AWSSystemsManager', descriptionIncludes: ['Parameter'] },
  'aws-codebuild-project': { offer: 'CodeBuild' },
  'aws-codepipeline': { offer: 'AWSCodePipeline' },
  'aws-wafv2-web-acl': { offer: 'awswaf' },
  'aws-cognito-user-pool': { offer: 'AmazonCognito' },
};

/** Regions offered in the picker, with the prefix of their usage types. */
export const AWS_REGIONS: Record<string, string> = {
  'eu-west-3': 'Europe (Paris)',
  'eu-west-1': 'Europe (Ireland)',
  'eu-central-1': 'Europe (Frankfurt)',
  'eu-west-2': 'Europe (London)',
  'eu-north-1': 'Europe (Stockholm)',
  'us-east-1': 'US East (N. Virginia)',
  'us-east-2': 'US East (Ohio)',
  'us-west-2': 'US West (Oregon)',
  'ca-central-1': 'Canada (Central)',
  'sa-east-1': 'South America (São Paulo)',
  'ap-southeast-1': 'Asia Pacific (Singapore)',
  'ap-northeast-1': 'Asia Pacific (Tokyo)',
  'ap-south-1': 'Asia Pacific (Mumbai)',
  'ap-southeast-2': 'Asia Pacific (Sydney)',
};

/** Prefix of the usage types of each region ("EUW3-BoxUsage:t3.micro"). */
export const AWS_USAGE_PREFIXES: Record<string, string> = {
  'eu-west-3': 'EUW3-',
  'eu-west-1': 'EU-',
  'eu-central-1': 'EUC1-',
  'eu-west-2': 'EUW2-',
  'eu-north-1': 'EUN1-',
  'us-east-1': 'USE1-',
  'us-east-2': 'USE2-',
  'us-west-2': 'USW2-',
  'ca-central-1': 'CAN1-',
  'sa-east-1': 'SAE1-',
  'ap-southeast-1': 'APS1-',
  'ap-northeast-1': 'APN1-',
  'ap-south-1': 'APS3-',
  'ap-southeast-2': 'APS2-',
};

export const DEFAULT_AWS_REGION = 'eu-west-3';
