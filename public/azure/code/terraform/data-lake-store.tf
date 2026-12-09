resource "azurerm_data_lake_store" "main" {
  name                = "dls${local.naming_suffix}"
  resource_group_name = azurerm_resource_group.main.name
  location            = azurerm_resource_group.main.location
  encryption_state    = "Enabled"
  encryption_type     = "ServiceManaged"
}