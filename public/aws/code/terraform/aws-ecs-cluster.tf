resource "aws_ecs_cluster" "foo" {
  name = "ecs-${local.naming_suffix}"

  setting {
    name  = "containerInsights"
    value = "enabled"
  }
}