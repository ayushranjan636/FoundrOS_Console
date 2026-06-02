import type { NextAuthOptions } from "next-auth";
import CredentialsProvider from "next-auth/providers/credentials";
import bcrypt from "bcryptjs";
import { prisma } from "./db";

export const authOptions: NextAuthOptions = {
  session: { strategy: "jwt" },
  pages: {
    signIn: "/login",
  },
  providers: [
    CredentialsProvider({
      name: "credentials",
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
      },
      async authorize(credentials) {
        if (!credentials?.email || !credentials?.password) return null;
        const user = await prisma.user.findUnique({
          where: { email: credentials.email.toLowerCase().trim() },
        });
        if (!user) return null;
        const ok = await bcrypt.compare(credentials.password, user.passwordHash);
        if (!ok) return null;
        return { id: user.id, email: user.email, name: user.name };
      },
    }),
  ],
  callbacks: {
    async jwt({ token, user, trigger, session }) {
      if (user) {
        token.id = user.id;
      }
      if (trigger === "update" && session) {
        if (session.orgId) token.orgId = session.orgId as string;
        if (session.orgCode) token.orgCode = session.orgCode as string;
        if (session.orgRole) token.orgRole = session.orgRole as string;
        if (typeof session.onboardingDone === "boolean") {
          token.onboardingDone = session.onboardingDone;
        }
      }
      if (token.id && !token.orgId) {
        const membership = await prisma.orgMember.findFirst({
          where: { userId: token.id as string },
          include: { org: true },
          orderBy: { joinedAt: "asc" },
        });
        if (membership) {
          token.orgId = membership.orgId;
          token.orgCode = membership.org.orgCode;
          token.orgRole = membership.role;
          token.onboardingDone = membership.org.onboardingDone;
        }
      }
      return token;
    },
    async session({ session, token }) {
      if (session.user) {
        (session.user as any).id = token.id;
      }
      (session as any).orgId = token.orgId;
      (session as any).orgCode = token.orgCode;
      (session as any).orgRole = token.orgRole;
      (session as any).onboardingDone = token.onboardingDone;
      return session;
    },
  },
  secret: process.env.NEXTAUTH_SECRET,
};
