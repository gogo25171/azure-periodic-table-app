resource symbolicname 'Microsoft.Compute/proximityPlacementGroups@2026-04-01' = {
  location: 'string'
  name: 'string'
  properties: {
    colocationStatus: {
      code: 'string'
      displayStatus: 'string'
      level: 'string'
      message: 'string'
      time: 'string'
    }
    intent: {
      vmSizes: [
        'string'
      ]
    }
    proximityPlacementGroupType: 'string'
  }
  tags: {
    {customized property}: 'string'
  }
  zones: [
    'string'
  ]
}
