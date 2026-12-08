resource "azurerm_dashboard_grafana" "main" {
  name                  = "amg-${local.naming_suffix}"
  location              = var.location
  resource_group_name   = azurerm_resource_group.main.name
  grafana_major_version = 12

  identity {
    type = "SystemAssigned"
  }

  tags = var.tags
}
