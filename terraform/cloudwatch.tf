resource "aws_cloudwatch_log_group" "mail_backup" {
  name              = "/aws/codebuild/${local.mail_backup_name}"
  retention_in_days = 30
}

# Missing data breaches, so a job that stopped running alarms the same as one that fails.
resource "aws_cloudwatch_metric_alarm" "mail_backup" {
  alarm_name          = local.mail_backup_name
  alarm_description   = "No successful mail backup build in a day, two days running."
  namespace           = "AWS/CodeBuild"
  metric_name         = "SucceededBuilds"
  dimensions          = { ProjectName = aws_codebuild_project.this.name }
  statistic           = "Sum"
  period              = 86400
  evaluation_periods  = 2
  datapoints_to_alarm = 2
  threshold           = 1
  comparison_operator = "LessThanThreshold"
  treat_missing_data  = "breaching"
  alarm_actions       = [aws_sns_topic.this.arn]
  ok_actions          = [aws_sns_topic.this.arn]
}

resource "aws_cloudwatch_log_group" "webmail" {
  name              = "/aws/lambda/webmail"
  retention_in_days = 30
}

resource "aws_cloudwatch_log_group" "mail_screen" {
  name              = "/aws/lambda/${local.mail_screen_name}"
  retention_in_days = 30
}

# Dropped means every retry failed, so a transient error stays quiet.
resource "aws_cloudwatch_metric_alarm" "mail_screen" {
  alarm_name          = local.mail_screen_name
  alarm_description   = "A spam screen run failed all its retries, so new mail is reaching INBOX unscreened."
  namespace           = "AWS/Lambda"
  metric_name         = "AsyncEventsDropped"
  dimensions          = { FunctionName = aws_lambda_function.mail_screen.function_name }
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 0
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.this.arn]
  ok_actions          = [aws_sns_topic.this.arn]
}

# Catches a schedule that stopped reaching the function, which drops nothing.
resource "aws_cloudwatch_metric_alarm" "mail_screen_idle" {
  alarm_name          = "${local.mail_screen_name}-idle"
  alarm_description   = "The spam screen has not run for 15 minutes, so new mail is reaching INBOX unscreened."
  namespace           = "AWS/Lambda"
  metric_name         = "Invocations"
  dimensions          = { FunctionName = aws_lambda_function.mail_screen.function_name }
  statistic           = "Sum"
  period              = 900
  evaluation_periods  = 1
  threshold           = 1
  comparison_operator = "LessThanThreshold"
  treat_missing_data  = "breaching"
  alarm_actions       = [aws_sns_topic.this.arn]
  ok_actions          = [aws_sns_topic.this.arn]
}
