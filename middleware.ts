import { withAuth } from "next-auth/middleware";
import { NextResponse } from "next/server";

export default withAuth(
  function middleware(req) {
    const path = req.nextUrl.pathname;
    const token = req.nextauth.token;

    // Clone response
    const response = NextResponse.next();

    // Security headers for CSRF and XSS protection
    response.headers.set(
      "X-Content-Type-Options",
      "nosniff"
    );
    response.headers.set(
      "X-Frame-Options",
      "DENY"
    );
    response.headers.set(
      "X-XSS-Protection",
      "1; mode=block"
    );
    response.headers.set(
      "Referrer-Policy",
      "strict-origin-when-cross-origin"
    );

    // API routes handle auth themselves — never redirect (breaks fetch JSON parsing)
    if (path.startsWith("/api/")) {
      return NextResponse.next();
    }

    const publicPaths = ["/login", "/signup"];
    if (publicPaths.some((p) => path.startsWith(p))) {
      if (token) return NextResponse.redirect(new URL("/onboarding", req.url));
      return NextResponse.next();
    }

    if (!token) {
      return NextResponse.redirect(new URL("/login", req.url));
    }

    if (path.startsWith("/onboarding")) {
      if (token.onboardingDone) {
        return NextResponse.redirect(new URL("/", req.url));
      }
      return NextResponse.next();
    }

    if (!token.orgId) {
      return NextResponse.redirect(new URL("/onboarding", req.url));
    }

    if (!token.onboardingDone) {
      return NextResponse.redirect(new URL("/onboarding", req.url));
    }

    return response;
  },
  { callbacks: { authorized: () => true } }
);

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|generated).*)"],
};
