resource "aws_codedeploy_app" "main" {
  compute_platform = "ECS"
  name             = "cd-${local.naming_suffix}"
}