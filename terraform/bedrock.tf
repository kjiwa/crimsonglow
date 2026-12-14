data "aws_bedrock_inference_profile" "mail_screen" {
  inference_profile_id = var.mail_screen_model
}
