/* tests/provider-links.test.mjs
 *
 * Links of the detailed resource page: the direct console link to the user's
 * own resource is built from typed-in values, so the validation and the URL
 * shapes are pinned here, then swept over the real datasets.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { ROOT, loadTsModule } from '../scripts/lib/load-ts.mjs';

const {
  PROVIDER_LINKS,
  PROVIDER_NAMES,
  azureResourceType,
  azureTemplateReferenceUrl,
  isValidConsoleValue,
  resourceConsoleFields,
  resourceConsoleUrl,
} = loadTsModule(path.join(ROOT, 'src', 'lib', 'provider-links.ts'));
const { allResources } = loadTsModule(path.join(ROOT, 'src', 'lib', 'resource-catalog.ts'));

const SUBSCRIPTION = '0b1f6471-1bf0-4dda-aec3-111122223333';
const storageAccount = {
  id: 'storage-account',
  resource: 'Microsoft.Storage',
  entity: 'storageAccounts',
  portalUrl:
    'https://portal.azure.com/#view/HubsExtension/BrowseResource/resourceType/Microsoft.Storage%2FStorageAccounts',
};

test('every provider has a name and its provider-wide links', () => {
  for (const provider of ['azure', 'aws', 'google', 'ovh', 'scaleway']) {
    assert.ok(PROVIDER_NAMES[provider], provider);
    assert.match(PROVIDER_LINKS[provider].calculator.url, /^https:\/\//, provider);
  }
});

test('the Azure resource type and template references are Azure only', () => {
  assert.equal(azureResourceType('azure', storageAccount), 'Microsoft.Storage/storageAccounts');
  assert.equal(
    azureTemplateReferenceUrl('azure', storageAccount, 'bicep'),
    'https://learn.microsoft.com/en-us/azure/templates/Microsoft.Storage/storageAccounts?pivots=deployment-language-bicep'
  );
  // The other providers keep the Terraform type in `resource`.
  const ec2 = { id: 'aws-ec2-instance', resource: 'aws_instance', entity: 'instances' };
  assert.equal(azureResourceType('aws', ec2), undefined);
  assert.equal(azureTemplateReferenceUrl('aws', ec2, 'arm-template'), undefined);
});

test('an Azure resource links to its portal page once every field is valid', () => {
  assert.deepEqual(resourceConsoleFields('azure', storageAccount), [
    'subscriptionId',
    'resourceGroup',
    'name',
  ]);
  const target = { subscriptionId: SUBSCRIPTION, resourceGroup: 'rg-app-prod', name: 'stappprod' };
  assert.equal(
    resourceConsoleUrl('azure', storageAccount, target),
    `https://portal.azure.com/#@/resource/subscriptions/${SUBSCRIPTION}/resourceGroups/rg-app-prod/providers/Microsoft.Storage/storageAccounts/stappprod/overview`
  );
  assert.equal(resourceConsoleUrl('azure', storageAccount, { ...target, name: '' }), undefined);
  assert.equal(
    resourceConsoleUrl('azure', storageAccount, { ...target, subscriptionId: 'my-sub' }),
    undefined
  );
  // Values are trimmed and encoded, so a stray character cannot change the path.
  assert.match(
    resourceConsoleUrl('azure', storageAccount, { ...target, resourceGroup: ' rg (prod) ' }),
    /resourceGroups\/rg%20\(prod\)\/providers/
  );
  assert.equal(
    resourceConsoleUrl('azure', storageAccount, { ...target, name: 'st/../other' }),
    undefined
  );
});

test('a resource group links to itself, without a parent group', () => {
  const resourceGroup = { id: 'resource-group', resource: 'Microsoft.Resources', entity: 'resourcegroups' };
  assert.deepEqual(resourceConsoleFields('azure', resourceGroup), ['subscriptionId', 'name']);
  assert.equal(
    resourceConsoleUrl('azure', resourceGroup, { subscriptionId: SUBSCRIPTION, name: 'rg-app' }),
    `https://portal.azure.com/#@/resource/subscriptions/${SUBSCRIPTION}/resourceGroups/rg-app/overview`
  );
});

test('nested and non resource-group Azure types get no direct link', () => {
  const subnet = { id: 'subnet', resource: 'Microsoft.Network', entity: 'virtualnetworks/subnets' };
  const managementGroup = {
    id: 'management-group',
    resource: 'Microsoft.Management',
    entity: 'managementGroups',
  };
  assert.deepEqual(resourceConsoleFields('azure', subnet), []);
  assert.deepEqual(resourceConsoleFields('azure', managementGroup), []);
  assert.equal(resourceConsoleUrl('azure', subnet, { subscriptionId: SUBSCRIPTION }), undefined);
});

test('AWS and Google Cloud consoles open in the chosen region or project', () => {
  const volumes = { id: 'aws-ebs-volume', portalUrl: 'https://console.aws.amazon.com/ec2/#Volumes' };
  assert.deepEqual(resourceConsoleFields('aws', volumes), ['region']);
  assert.equal(
    resourceConsoleUrl('aws', volumes, { region: 'eu-west-3' }),
    'https://console.aws.amazon.com/ec2/?region=eu-west-3#Volumes'
  );
  assert.equal(resourceConsoleUrl('aws', volumes, { region: 'Paris' }), undefined);
  // Lightsail has its own console, which ignores the parameter.
  assert.deepEqual(resourceConsoleFields('aws', { portalUrl: 'https://lightsail.aws.amazon.com/' }), []);

  const run = { id: 'gcp-cloud-run', portalUrl: 'https://console.cloud.google.com/run' };
  assert.deepEqual(resourceConsoleFields('google', run), ['project']);
  assert.equal(
    resourceConsoleUrl('google', run, { project: 'my-project-123456' }),
    'https://console.cloud.google.com/run?project=my-project-123456'
  );
  assert.equal(resourceConsoleUrl('google', run, { project: 'My Project' }), undefined);
});

test('OVHcloud and Scaleway get no direct link', () => {
  const item = { id: 'ovh-x', portalUrl: 'https://www.ovh.com/manager/public-cloud/' };
  assert.deepEqual(resourceConsoleFields('ovh', item), []);
  assert.deepEqual(resourceConsoleFields('scaleway', { id: 'scaleway-x' }), []);
});

test('isValidConsoleValue checks each field', () => {
  assert.equal(isValidConsoleValue('subscriptionId', SUBSCRIPTION.toUpperCase()), true);
  assert.equal(isValidConsoleValue('subscriptionId', '1234'), false);
  assert.equal(isValidConsoleValue('region', 'us-gov-west-1'), true);
  assert.equal(isValidConsoleValue('project', 'abc'), false);
  assert.equal(isValidConsoleValue('name', '   '), false);
  assert.equal(isValidConsoleValue('name', 'a#b'), false);
});

test('every resource offering a direct link gets a valid URL from valid values', () => {
  const target = {
    subscriptionId: SUBSCRIPTION,
    resourceGroup: 'rg-test',
    name: 'test-name',
    region: 'eu-west-3',
    project: 'my-project-123456',
  };
  let linked = 0;
  for (const { provider, item } of allResources()) {
    if (resourceConsoleFields(provider, item).length === 0) continue;
    const url = resourceConsoleUrl(provider, item, target);
    assert.ok(url, `${item.id} has no URL`);
    assert.doesNotThrow(() => new URL(url), item.id);
    linked += 1;
  }
  // Most Azure resources and the AWS / Google consoles qualify.
  assert.ok(linked > 150, `only ${linked} resources get a direct link`);
});
