# Unencrypted: the topic carries CloudWatch alarm text and delivers it as email.
#trivy:ignore:AWS-0095
resource "aws_sns_topic" "this" {
  name = "crimsonglow-alerts"
}

resource "aws_sns_topic_subscription" "email" {
  for_each = toset(var.alert_emails)

  topic_arn = aws_sns_topic.this.arn
  protocol  = "email"
  endpoint  = each.value
}
