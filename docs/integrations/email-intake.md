# Email intake

Let people email a request straight into triage. Verk does not run a mail server; a provider does, and posts each message to Verk as JSON (Postmark, Resend, SendGrid and Mailgun inbound webhooks all can).

## Setup

1. Set `EMAIL_INTAKE_TOKEN` for the local service. For existing deployments, the service also checks `EMAIL_INTAKE_SECRET` and the stored email integration credential, in that order. With no credential the route returns 404.
2. Deliver normalized JSON to `POST /api/teams/{teamId}/email` with `Authorization: Bearer $EMAIL_INTAKE_TOKEN`. The desktop service only listens on loopback. A remote mail provider cannot call it directly. Use a trusted local delivery process that authenticates the provider and maps its message into the fields below. Keep the desktop API private.
3. A message becomes a backlog issue (so it shows in Triage): the subject is the title (`Re:`/`Fwd:` removed), the body is the description with quoted replies and signatures cut, and the sender is noted at the top. If the sender's company domain matches a customer's domain, the request is recorded against that customer; a new customer is created otherwise. Free webmail domains (gmail.com and similar) never match.

## What is dropped

Auto-replies, bounces, no-reply senders and mailing-list traffic return 200 without creating an issue. A retry of the same message ID returns 200 with the original `issueId` and `deduplicated: true`. A new issue returns 201. The single loopback peer shares a limit of 60 requests per minute across teams.

## Local delivery format

Include the provider's stable message ID on every retry. Without it, only identical request bodies are deduplicated. Webmail senders can match their own exact contact address. Their shared domain alone cannot associate them with another customer.

```json
{
  "from": "Pat <pat@example.org>",
  "subject": "Re: Report export",
  "messageId": "ticket-102@example.org",
  "text": "The export did not finish.",
  "headers": { "Auto-Submitted": "no" }
}
```

## Limits

The email body is stored as plain text and shown through the Markdown renderer, which does not run HTML. Attachments are not imported.

## Rotating the token

`EMAIL_INTAKE_TOKEN` is compared directly — change it on both sides together; see [runbooks/secret-rotation.md](../runbooks/secret-rotation.md).
