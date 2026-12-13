resource "azurerm_dashboard_grafana" "main" {
  name                              = "amg-${local.naming_suffix}"
  resource_group_name               = azurerm_resource_group.main.name
  location                          = var.location
  grafana_major_version             = 13
  api_key_enabled                   = true
  deterministic_outbound_ip_enabled = true
  public_network_access_enabled     = false
  sku                               = "Standard"
  sku_size                          = "X1"

  identity {
    type = "SystemAssigned"
  }

  tags = var.tags
}