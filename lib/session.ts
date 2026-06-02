import { getServerSession } from "next-auth";
import { authOptions } from "./auth-options";
import { prisma } from "./db";

export async function getSession() {
  return getServerSession(authOptions);
}

export async function requireUser() {
  const session = await getSession();
  if (!session?.user || !(session.user as any).id) {
    throw new Error("UNAUTHORIZED");
  }
  return {
    session,
    userId: (session.user as any).id as string,
    name: session.user.name || "User",
    email: session.user.email || "",
  };
}

export async function requireOrg() {
  const { session, userId, name, email } = await requireUser();
  const orgId = (session as any).orgId as string | undefined;
  if (!orgId) throw new Error("NO_ORG");
  const membership = await prisma.orgMember.findUnique({
    where: { orgId_userId: { orgId, userId } },
    include: { org: true },
  });
  if (!membership) throw new Error("NO_ORG");
  return {
    userId,
    name,
    email,
    orgId,
    org: membership.org,
    role: membership.role,
    onboardingDone: membership.org.onboardingDone,
  };
}
