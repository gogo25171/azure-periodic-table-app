resource "azurerm_data_lake_analytics_account" "main" {
  name                = "dla${local.naming_suffix}"
  resource_group_name = azurerm_resource_group.main.name
  location            = var.location

  default_store_account_name = azurerm_data_lake_store.main.name
}