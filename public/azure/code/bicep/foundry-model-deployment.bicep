resource symbolicname 'Microsoft.CognitiveServices/accounts/deployments@2026-11-15-preview' = {
  parent: resourceSymbolicName
  name: 'string'
  properties: {
    capacitySettings: {
      designatedCapacity: int
      priority: int
    }
    contextCacheContainerId: 'string'
    currentCapacity: int
    deploymentState: 'string'
    model: {
      format: 'string'
      name: 'string'
      publisher: 'string'
      source: 'string'
      sourceAccount: 'string'
      version: 'string'
    }
    parentDeploymentName: 'string'
    raiPolicyName: 'string'
    routing: {
      mode: 'string'
      models: [
        {
          format: 'string'
          name: 'string'
          publisher: 'string'
          source: 'string'
          sourceAccount: 'string'
          version: 'string'
        }
      ]
    }
    scaleSettings: {
      capacity: int
      scaleType: 'string'
    }
    serviceTier: 'string'
    speculativeDecoding: {
      draftModel: {
        format: 'string'
        name: 'string'
        publisher: 'string'
        source: 'string'
        sourceAccount: 'string'
        version: 'string'
      }
      draftTokenCount: int
    }
    spilloverDeploymentName: 'string'
    versionUpgradeOption: 'string'
  }
  sku: {
    capacity: int
    family: 'string'
    name: 'string'
    size: 'string'
    tier: 'string'
  }
  tags: {
    {customized property}: 'string'
  }
}
