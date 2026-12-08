resource "azurerm_private_link_service" "main" {
  name                = "pl-${local.naming_suffix}"
  location            = var.location
  resource_group_name = azurerm_resource_group.main.name

  load_balancer_frontend_ip_configuration_ids = [azurerm_lb.main.frontend_ip_configuration[0].id]

  nat_ip_configuration {
    name      = "primary"
    subnet_id = azurerm_subnet.main.id
    primary   = true
  }

  tags = var.tags
}
