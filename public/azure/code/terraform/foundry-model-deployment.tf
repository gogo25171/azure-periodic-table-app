resource "azurerm_cognitive_deployment" "main" {
  name                 = "deploy-${local.naming_suffix}"
  cognitive_account_id = azurerm_cognitive_account.main.id

  model {
    format  = "OpenAI"
    name    = "text-curie-001"
    version = "1"
  }

  sku {
    name = "Standard"
  }
}