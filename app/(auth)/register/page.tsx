import type { Metadata } from "next";

import { redirect } from "next/navigation";

import { RegisterForm } from "@/components/auth-form";
import { isPrivateHost } from "@/lib/auth-allowlist";

export const metadata: Metadata = { title: "Register" };

export default function RegisterPage() {
  if (isPrivateHost()) {
    redirect("/login");
  }

  return (
    <RegisterForm
      githubEnabled={Boolean(
        process.env.AUTH_GITHUB_ID && process.env.AUTH_GITHUB_SECRET,
      )}
    />
  );
}
