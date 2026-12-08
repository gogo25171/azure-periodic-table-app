data "azurerm_subscription" "current" {}

resource "azurerm_network_manager" "main" {
  name                = "vnm-${local.naming_suffix}"
  location            = var.location
  resource_group_name = azurerm_resource_group.main.name

  scope {
    subscription_ids = [data.azurerm_subscription.current.id]
  }

  scope_accesses = ["Connectivity", "SecurityAdmin"]

  tags = var.tags
}
