# Alps (Migadu's webmail) runs as a plain HTTP server behind the Lambda Web Adapter.
# CI replaces the code on every push to main, so Terraform owns only the placeholder.

resource "aws_lambda_function" "this" {
  function_name = "webmail"
  role          = aws_iam_role.webmail.arn
  runtime       = "provided.al2023"
  architectures = ["arm64"]
  handler       = "run.sh"
  memory_size   = 512
  timeout       = 29

  filename         = data.archive_file.webmail_placeholder.output_path
  source_code_hash = data.archive_file.webmail_placeholder.output_base64sha256

  layers = ["arn:aws:lambda:${data.aws_region.current.region}:753240598075:layer:LambdaAdapterLayerArm64:30"]

  environment {
    variables = {
      AWS_LAMBDA_EXEC_WRAPPER    = "/opt/bootstrap"
      AWS_LWA_PORT               = local.webmail_port
      AWS_LWA_ENABLE_COMPRESSION = "true"
      ALPS_CONFIG = templatefile("${path.module}/webmail/alps.toml.tftpl", {
        host      = local.webmail_host
        port      = local.webmail_port
        login_key = local.login_key
      })
    }
  }

  logging_config {
    log_format = "Text"
    log_group  = aws_cloudwatch_log_group.webmail.name
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }
}

resource "aws_lambda_permission" "webmail_api" {
  statement_id  = "AllowApiGateway"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.this.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.this.execution_arn}/*/*"
}

# Moves spam from INBOX to Junk. CI replaces the code, as for the webmail.

resource "aws_lambda_function" "mail_screen" {
  function_name = local.mail_screen_name
  role          = aws_iam_role.mail_screen.arn
  runtime       = "nodejs24.x"
  architectures = ["arm64"]
  handler       = "index.handler"
  memory_size   = 512
  # Room for a burst of mail, still inside the 5-minute schedule.
  timeout = 240

  filename         = data.archive_file.mail_screen_placeholder.output_path
  source_code_hash = data.archive_file.mail_screen_placeholder.output_base64sha256

  environment {
    variables = {
      MAILBOXES       = jsonencode(keys(var.mailboxes))
      OTHER_ADDRESSES = jsonencode(var.alert_emails)
      MODEL_ID        = var.mail_screen_model
    }
  }

  logging_config {
    log_format = "Text"
    log_group  = aws_cloudwatch_log_group.mail_screen.name
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }
}
