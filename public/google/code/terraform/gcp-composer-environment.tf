resource "google_composer_environment" "test" {
  name   = "composer-${local.naming_suffix}"
  region = "us-central1"
  config {
    software_config {
      image_version = "composer-3-airflow-2"
    }
  }
}