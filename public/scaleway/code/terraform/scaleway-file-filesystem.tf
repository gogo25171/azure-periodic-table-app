resource "scaleway_file_filesystem" "file" {
  name       = "fs-${local.naming_suffix}"
  size_in_gb = 100
}