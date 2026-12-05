import { DefaultSession } from "next-auth";

declare module "next-auth" {
  interface Session {
    /** The tracked-session row backing this JWT; undefined for legacy (pre-tracking) tokens. */
    sessionId?: string;
    user: {
      id: string;
      githubLogin?: string;
    } & DefaultSession["user"];
  }
}

declare module "next-auth/jwt" {
  interface JWT {
    id?: string;
    githubLogin?: string;
    sessionId?: string;
    passwordChangedAt?: string;
  }
}
