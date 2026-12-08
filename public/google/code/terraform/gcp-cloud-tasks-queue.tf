resource "google_cloud_tasks_queue" "default" {
  name     = "queue-${local.naming_suffix}"
  location = var.location
}