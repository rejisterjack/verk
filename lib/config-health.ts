/** Without these the app cannot start in production. */
export const REQUIRED_ENV = [
  "DATABASE_URL",
  "AUTH_SECRET",
  "AUTH_URL",
] as const;

export type IntegrationStatus = {
  key: string;
  label: string;
  configured: boolean;
};

/**
 * Every variable a capability needs before it turns itself on. Values are never read.
 * `requires` is all-of; `anyOf` offers alternatives, each also all-of.
 */
const INTEGRATIONS: {
  key: string;
  label: string;
  requires: string[];
  anyOf?: string[][];
}[] = [
  {
    key: "githubSignIn",
    label: "GitHub sign-in",
    requires: ["AUTH_GITHUB_ID", "AUTH_GITHUB_SECRET"],
  },
  {
    key: "googleSignIn",
    label: "Google sign-in",
    requires: ["AUTH_GOOGLE_ID", "AUTH_GOOGLE_SECRET"],
  },
  {
    key: "oidc",
    label: "OpenID Connect",
    requires: [
      "AUTH_OIDC_ISSUER",
      "AUTH_OIDC_CLIENT_ID",
      "AUTH_OIDC_CLIENT_SECRET",
    ],
  },
  {
    key: "saml",
    label: "SAML",
    requires: ["SAML_IDP_SSO_URL", "SAML_IDP_CERT"],
  },
  { key: "scim", label: "SCIM provisioning", requires: ["SCIM_TOKEN"] },
  { key: "github", label: "GitHub integration", requires: ["GITHUB_TOKEN"] },
  {
    key: "gitlab",
    label: "GitLab integration",
    requires: ["GITLAB_WEBHOOK_SECRET"],
  },
  { key: "slack", label: "Slack", requires: ["SLACK_BOT_TOKEN"] },
  {
    key: "sentry",
    label: "Sentry intake",
    requires: ["SENTRY_WEBHOOK_SECRET"],
  },
  {
    key: "errorTracking",
    label: "Sentry error tracking",
    requires: ["SENTRY_DSN", "NEXT_PUBLIC_SENTRY_DSN"],
  },
  {
    key: "emailIntake",
    label: "Email intake",
    requires: ["EMAIL_INTAKE_TOKEN"],
  },
  {
    key: "emailDelivery",
    label: "Outbound email",
    requires: ["RESEND_API_KEY"],
  },
  {
    key: "attachments",
    label: "File attachments and document assets",
    requires: [],
    // Either driver: Vercel Blob, or an S3-compatible store (RustFS, MinIO).
    anyOf: [
      ["BLOB_READ_WRITE_TOKEN"],
      ["S3_ENDPOINT", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"],
    ],
  },
  { key: "ai", label: "AI suggestions", requires: ["AI_API_KEY"] },
  {
    key: "semanticSearch",
    label: "Semantic search",
    requires: ["AI_API_KEY"],
  },
  {
    key: "credentialVault",
    label: "Encrypted integration credentials",
    requires: ["CREDENTIAL_ENCRYPTION_KEY"],
  },
  { key: "cron", label: "Cron endpoints", requires: ["CRON_SECRET"] },
];

/**
 * Which required variables are missing and which optional capabilities are switched on.
 * The result holds names and booleans only, so it is safe to show an admin.
 */
export function deploymentHealth(env: NodeJS.ProcessEnv = process.env) {
  return {
    nodeEnv: env.NODE_ENV ?? "development",
    demoMode: env.DEMO_MODE === "true",
    missingRequired: REQUIRED_ENV.filter((name) => !env[name]),
    integrations: INTEGRATIONS.map(({ key, label, requires, anyOf }) => ({
      key,
      label,
      configured:
        (requires.length > 0 && requires.every((name) => Boolean(env[name]))) ||
        (anyOf ?? []).some((group) =>
          group.every((name) => Boolean(env[name])),
        ),
    })),
  };
}

export type DeploymentHealth = ReturnType<typeof deploymentHealth>;
