resource "aws_config_config_rule" "r" {
  name = "cfgr-${local.naming_suffix}"

  source {
    owner             = "AWS"
    source_identifier = "S3_BUCKET_VERSIONING_ENABLED"
  }

  depends_on = [aws_config_configuration_recorder.foo]
}