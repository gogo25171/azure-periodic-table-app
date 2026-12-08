resource "scaleway_tem_domain" "main" {
  accept_tos = true
  name       = "tem-${local.naming_suffix}"
}