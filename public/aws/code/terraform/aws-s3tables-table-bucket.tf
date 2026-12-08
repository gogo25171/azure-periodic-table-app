resource "aws_s3tables_table_bucket" "main" {
  name = "tb-${local.naming_suffix}"
}