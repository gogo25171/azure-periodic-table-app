resource "aws_storagegateway_gateway" "main" {
  gateway_ip_address = "1.2.3.4"
  gateway_name       = "main"
  gateway_timezone   = "GMT"
  gateway_type       = "FILE_FSX_SMB"
  smb_active_directory_settings {
    domain_name = "corp.main.com"
    password    = "avoid-plaintext-passwords"
    username    = "Admin"
  }
}