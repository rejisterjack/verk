import type { Metadata } from "next";

import { SetPasswordForm } from "@/components/password-reset-form";

export const metadata: Metadata = { title: "Reset password" };

export default async function ResetPasswordPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;

  return <SetPasswordForm token={token} />;
}
