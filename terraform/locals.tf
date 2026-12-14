locals {
  site_config = yamldecode(file("${path.module}/../site/_config.yml"))
  home        = local.site_config.home

  # CloudFront rejects a literal "~" in ResponsePagePath (InvalidArgument).
  error_page_path = "${replace(local.home, "~", "%7E")}/404.html"

  mail_backup_name = "mail-backup"
  mail_screen_name = "mail-screen"

  # Read access to the mailbox passwords that scripts/mail-password.sh stores.
  mail_password_statements = [
    {
      Effect   = "Allow"
      Action   = "ssm:GetParameter"
      Resource = "arn:aws:ssm:${data.aws_region.current.region}:${var.account_id}:parameter/mail/*"
    },
    {
      Effect   = "Allow"
      Action   = "kms:Decrypt"
      Resource = data.aws_kms_alias.ssm.target_key_arn
      Condition = {
        StringEquals = {
          "kms:ViaService" = "ssm.${data.aws_region.current.region}.amazonaws.com"
        }
      }
    }
  ]

  redirects = yamldecode(file("${path.module}/../site/_data/redirects.yml"))

  # Record keys are <fqdn>-<TYPE>; the fqdn may itself contain dashes.
  record_key_parts = { for k, r in var.records : k => split("-", k) }
  records = {
    for k, r in var.records : k => merge(r, {
      name = join("-", slice(local.record_key_parts[k], 0, length(local.record_key_parts[k]) - 1))
      type = element(local.record_key_parts[k], length(local.record_key_parts[k]) - 1)
    })
  }

  alias_targets = {
    site = {
      name    = aws_cloudfront_distribution.this.domain_name
      zone_id = aws_cloudfront_distribution.this.hosted_zone_id
    }
    webmail = {
      name    = aws_apigatewayv2_domain_name.this.domain_name_configuration[0].target_domain_name
      zone_id = aws_apigatewayv2_domain_name.this.domain_name_configuration[0].hosted_zone_id
    }
  }

  webmail_host = "mail.${var.domain}"
  webmail_port = 1323
  login_key    = replace(replace(random_bytes.login_key.base64, "+", "-"), "/", "_")
}
