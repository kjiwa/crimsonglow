resource "aws_scheduler_schedule" "this" {
  name                = local.mail_backup_name
  schedule_expression = "rate(1 day)"

  flexible_time_window {
    mode = "OFF"
  }

  target {
    arn      = "arn:aws:scheduler:::aws-sdk:codebuild:startBuild"
    role_arn = aws_iam_role.mail_backup_scheduler.arn
    input    = jsonencode({ ProjectName = aws_codebuild_project.this.name })
  }
}

resource "aws_scheduler_schedule" "mail_screen" {
  name                = local.mail_screen_name
  schedule_expression = "rate(5 minutes)"

  flexible_time_window {
    mode = "OFF"
  }

  target {
    arn      = aws_lambda_function.mail_screen.arn
    role_arn = aws_iam_role.mail_screen_scheduler.arn
    # A literal, because jsonencode escapes the angle brackets Scheduler substitutes.
    input = "{\"scheduled_time\": \"<aws.scheduler.scheduled-time>\"}"

    retry_policy {
      maximum_event_age_in_seconds = 300
      maximum_retry_attempts       = 2
    }
  }
}
