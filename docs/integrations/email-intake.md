# Email intake

Let people email a request straight into triage. Verk does not run a mail server; a provider does, and posts each message to Verk as JSON (Postmark, Resend, SendGrid and Mailgun inbound webhooks all can).

## Setup

1. Set `EMAIL_INTAKE_TOKEN`. Until it is set the route answers 404.
2. Point the provider's inbound webhook at `POST {AUTH_URL}/api/teams/{teamId}/email` with header `Authorization: Bearer $EMAIL_INTAKE_TOKEN`.
3. A message becomes a backlog issue (so it shows in Triage): the subject is the title (`Re:`/`Fwd:` removed), the body is the description with quoted replies and signatures cut, and the sender is noted at the top. If the sender's company domain matches a customer's domain, the request is recorded against that customer; a new customer is created otherwise. Free webmail domains (gmail.com and similar) never match.

## What is dropped

Auto-replies, bounces, no-reply senders and mailing-list traffic are dropped (the route answers 200 so the provider does not retry), so two robots cannot loop. A provider retry of the same message id returns the same issue instead of a second one. Limited to 60 requests per minute per IP.

## Limits

The email body is stored as plain text and shown through the Markdown renderer, which does not run HTML. Attachments are not imported.

## Rotating the token

`EMAIL_INTAKE_TOKEN` is compared directly — change it on both sides together; see [runbooks/secret-rotation.md](../runbooks/secret-rotation.md).
