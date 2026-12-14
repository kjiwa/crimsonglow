variable "account_id" {
  description = "AWS account ID that hosts the site; providers refuse to run against any other account."
  type        = string

  validation {
    condition     = can(regex("^[0-9]{12}$", var.account_id))
    error_message = "account_id must be a 12-digit AWS account ID."
  }
}

variable "domain" {
  description = "Apex domain of the site; also the name of the Route 53 zone."
  type        = string
}

variable "github_repository" {
  description = "GitHub repository (owner/name) whose main branch may assume the deploy role."
  type        = string

  validation {
    condition     = can(regex("^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$", var.github_repository))
    error_message = "github_repository must be owner/name, because the deploy role's trust policy matches it exactly and no repository could assume the role under any other form."
  }
}

variable "records" {
  description = "Route 53 records, keyed by <fqdn>-<TYPE>. Each has either values or alias (a key of the alias targets in locals.tf)."
  type = map(object({
    values = optional(list(string))
    alias  = optional(string)
    ttl    = optional(number, 300)
  }))

  validation {
    condition     = alltrue([for r in var.records : (r.values != null) != (r.alias != null)])
    error_message = "Each record must set exactly one of values or alias, because Route 53 rejects a record that has both or neither."
  }

  validation {
    condition     = alltrue([for k, r in var.records : can(regex("^.+-(A|AAAA|CAA|CNAME|MX|NS|SRV|TXT)$", k))])
    error_message = "Each record key must be <fqdn>-<TYPE> with a type of A, AAAA, CAA, CNAME, MX, NS, SRV or TXT, because locals.tf splits the key at its last dash."
  }

  validation {
    condition     = alltrue([for r in var.records : r.alias == null || contains(keys(local.alias_targets), r.alias)])
    error_message = "Each record alias must be a key of the alias targets in locals.tf, because the record has no target to point at otherwise."
  }
}

variable "default_tags" {
  description = "Tags applied to every resource via the provider default_tags."
  type        = map(string)
  default     = { ManagedBy = "terraform" }
}

variable "mailboxes" {
  description = "Migadu mailboxes backed up daily and screened for spam, keyed by address. Each password lives in SSM at /mail/<address with @ as _at_>/password, set by scripts/mail-password.sh."
  type        = map(object({}))
}

variable "alert_emails" {
  description = "The operator's own addresses elsewhere: subscribed to alarm notifications and never screened as spam; must not be hosted on this domain, because alerts about mail cannot depend on that mail."
  type        = list(string)

  validation {
    condition     = alltrue([for e in var.alert_emails : !endswith(e, "@${var.domain}")])
    error_message = "alert_emails must not use the site's own domain, because a mail outage would then silence the alert."
  }
}

variable "mail_screen_model" {
  description = "Bedrock inference profile that decides which new mail is spam; compare candidates with mail-screen/eval.mjs before changing it."
  type        = string
}
