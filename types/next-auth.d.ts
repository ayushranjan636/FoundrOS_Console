import NextAuth from "next-auth";

declare module "next-auth" {
  interface Session {
    orgId?: string;
    orgCode?: string;
    orgRole?: string;
    onboardingDone?: boolean;
    user: { id?: string; name?: string | null; email?: string | null; image?: string | null };
  }
}

declare module "next-auth/jwt" {
  interface JWT {
    id?: string;
    orgId?: string;
    orgCode?: string;
    orgRole?: string;
    onboardingDone?: boolean;
  }
}

export {};
