resource "aws_iam_openid_connect_provider" "github" {
  url            = "https://token.actions.githubusercontent.com"
  client_id_list = ["sts.amazonaws.com"]
}

resource "aws_iam_role" "github_deploy" {
  name = "github-deploy"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect    = "Allow"
        Principal = { Federated = aws_iam_openid_connect_provider.github.arn }
        Action    = "sts:AssumeRoleWithWebIdentity"
        Condition = {
          StringEquals = {
            "token.actions.githubusercontent.com:aud" = "sts.amazonaws.com"
            "token.actions.githubusercontent.com:sub" = "repo:${var.github_repository}:ref:refs/heads/main"
          }
        }
      }
    ]
  })
}

resource "aws_iam_role_policy" "github_deploy" {
  name = "deploy-site"
  role = aws_iam_role.github_deploy.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = "s3:ListBucket"
        Resource = aws_s3_bucket.this.arn
      },
      {
        Effect   = "Allow"
        Action   = ["s3:PutObject", "s3:DeleteObject"]
        Resource = "${aws_s3_bucket.this.arn}/*"
      },
      {
        Effect   = "Allow"
        Action   = "cloudfront:CreateInvalidation"
        Resource = aws_cloudfront_distribution.this.arn
      },
      {
        Effect   = "Allow"
        Action   = ["lambda:UpdateFunctionCode", "lambda:GetFunctionConfiguration"]
        Resource = [aws_lambda_function.this.arn, aws_lambda_function.mail_screen.arn]
      }
    ]
  })
}

# mail backup: CodeBuild writes the archive's migadu/ prefix; Scheduler starts the build.

data "aws_iam_policy_document" "mail_backup_trust" {
  statement {
    actions = ["sts:AssumeRole"]

    principals {
      type        = "Service"
      identifiers = ["codebuild.amazonaws.com"]
    }

    condition {
      test     = "StringEquals"
      variable = "aws:SourceAccount"
      values   = [var.account_id]
    }
  }
}

resource "aws_iam_role" "mail_backup" {
  name               = "mail-backup"
  assume_role_policy = data.aws_iam_policy_document.mail_backup_trust.json
}

# No s3:DeleteObjectVersion: `sync --delete` leaves delete markers, so history survives a bad run.
resource "aws_iam_role_policy" "mail_backup" {
  name = "backup-mail"
  role = aws_iam_role.mail_backup.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = concat([
      {
        Effect   = "Allow"
        Action   = "s3:ListBucket"
        Resource = aws_s3_bucket.archive.arn
      },
      {
        Effect   = "Allow"
        Action   = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"]
        Resource = "${aws_s3_bucket.archive.arn}/migadu/*"
      },
      {
        Effect   = "Allow"
        Action   = "s3:GetObject"
        Resource = "${aws_s3_bucket.archive.arn}/${aws_s3_object.mbsyncrc.key}"
      }
      ], local.mail_password_statements, [
      {
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "${aws_cloudwatch_log_group.mail_backup.arn}:*"
      }
    ])
  })
}

data "aws_iam_policy_document" "scheduler_trust" {
  statement {
    actions = ["sts:AssumeRole"]

    principals {
      type        = "Service"
      identifiers = ["scheduler.amazonaws.com"]
    }

    condition {
      test     = "StringEquals"
      variable = "aws:SourceAccount"
      values   = [var.account_id]
    }
  }
}

resource "aws_iam_role" "mail_backup_scheduler" {
  name               = "mail-backup-scheduler"
  assume_role_policy = data.aws_iam_policy_document.scheduler_trust.json
}

resource "aws_iam_role_policy" "mail_backup_scheduler" {
  name = "start-mail-backup"
  role = aws_iam_role.mail_backup_scheduler.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = "codebuild:StartBuild"
        Resource = aws_codebuild_project.this.arn
      }
    ]
  })
}

# webmail: the Lambda function writes only to its own log group.

data "aws_iam_policy_document" "lambda_trust" {
  statement {
    actions = ["sts:AssumeRole"]

    principals {
      type        = "Service"
      identifiers = ["lambda.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "webmail" {
  name               = "webmail"
  assume_role_policy = data.aws_iam_policy_document.lambda_trust.json
}

resource "aws_iam_role_policy" "webmail" {
  name = "log-webmail"
  role = aws_iam_role.webmail.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "${aws_cloudwatch_log_group.webmail.arn}:*"
      }
    ]
  })
}

# mail screen: reads the mailbox passwords and calls the one screening model.

resource "aws_iam_role" "mail_screen" {
  name               = local.mail_screen_name
  assume_role_policy = data.aws_iam_policy_document.lambda_trust.json
}

resource "aws_iam_role_policy" "mail_screen" {
  name = "screen-mail"
  role = aws_iam_role.mail_screen.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = concat(local.mail_password_statements, [
      {
        Effect = "Allow"
        Action = "bedrock:InvokeModel"
        Resource = concat(
          [data.aws_bedrock_inference_profile.mail_screen.inference_profile_arn],
          data.aws_bedrock_inference_profile.mail_screen.models[*].model_arn
        )
      },
      {
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "${aws_cloudwatch_log_group.mail_screen.arn}:*"
      }
    ])
  })
}

resource "aws_iam_role" "mail_screen_scheduler" {
  name               = "mail-screen-scheduler"
  assume_role_policy = data.aws_iam_policy_document.scheduler_trust.json
}

resource "aws_iam_role_policy" "mail_screen_scheduler" {
  name = "invoke-mail-screen"
  role = aws_iam_role.mail_screen_scheduler.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = "lambda:InvokeFunction"
        Resource = aws_lambda_function.mail_screen.arn
      }
    ]
  })
}
