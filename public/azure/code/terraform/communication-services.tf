resource "azurerm_communication_service" "main" {
  name                = "acs-${local.naming_suffix}"
  resource_group_name = azurerm_resource_group.main.name
  data_location       = "Europe"

  tags = var.tags
}
