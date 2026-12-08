resource "azurerm_network_security_perimeter" "main" {
  name                = "nsp-${local.naming_suffix}"
  location            = var.location
  resource_group_name = azurerm_resource_group.main.name

  tags = var.tags
}
