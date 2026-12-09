resource "azurerm_postgresql_flexible_server_database" "main" {
  name      = "psqldb-${local.naming_suffix}"
  server_id = azurerm_postgresql_flexible_server.main.id
  collation = "en_US.utf8"
  charset   = "UTF8"

  # prevent the possibility of accidental data loss
  lifecycle {
    prevent_destroy = true
  }
}