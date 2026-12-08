resource "azurerm_container_registry" "acr" {
  name                = "cr${local.naming_suffix}"
  resource_group_name = azurerm_resource_group.main.name
  location            = azurerm_resource_group.main.location
  sku                 = "Premium"
  admin_enabled       = false
  georeplications {
    location                        = "East US"
    global_endpoint_routing_enabled = true
    zone_redundancy_enabled         = true
    tags                            = {}
  }
  georeplications {
    location                        = "North Europe"
    global_endpoint_routing_enabled = true
    zone_redundancy_enabled         = true
    tags                            = {}
  }
}