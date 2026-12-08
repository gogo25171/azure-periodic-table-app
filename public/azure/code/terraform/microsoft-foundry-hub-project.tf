resource "azurerm_ai_foundry_project" "main" {
  name               = "proj-${local.naming_suffix}"
  location           = azurerm_ai_foundry.main.location
  ai_services_hub_id = azurerm_ai_foundry.main.id

  identity {
    type = "SystemAssigned"
  }

  tags = var.tags
}
