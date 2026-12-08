resource "ovh_cloud_project_file_storage_share" "share" {
  service_name = "xxxxxxxxxx"
  region_name  = "GRA11"
  name         = "fs-${local.naming_suffix}"
  description  = "My file storage share"
  size         = 150
  type         = "standard-1az"
  network_id   = "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
  subnet_id    = "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
}