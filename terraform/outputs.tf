output "nameservers" {
  description = "Route 53 nameservers to set at the registrar."
  value       = aws_route53_zone.this.name_servers
}

output "site_bucket" {
  description = "Bucket the CI deploy job syncs the built site into."
  value       = aws_s3_bucket.this.id
}

output "distribution_id" {
  description = "CloudFront distribution ID, invalidated after each deploy."
  value       = aws_cloudfront_distribution.this.id
}

output "distribution_domain" {
  description = "CloudFront domain name; probe an origin directly with CHECK_CONNECT_TO."
  value       = aws_cloudfront_distribution.this.domain_name
}

output "deploy_role_arn" {
  description = "Role the GitHub deploy job assumes over OIDC."
  value       = aws_iam_role.github_deploy.arn
}

output "webmail_function" {
  description = "Lambda function the CI deploy job updates with the built webmail bundle."
  value       = aws_lambda_function.this.function_name
}

output "webmail_api_domain" {
  description = "API Gateway regional domain of the webmail; probe an origin directly with CHECK_CONNECT_TO."
  value       = aws_apigatewayv2_domain_name.this.domain_name_configuration[0].target_domain_name
}

output "mail_screen_function" {
  description = "Lambda function the CI deploy job updates with the built spam screen."
  value       = aws_lambda_function.mail_screen.function_name
}
