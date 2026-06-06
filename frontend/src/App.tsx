import { lazy, Suspense } from "react";
import { Routes, Route, Navigate } from "react-router-dom";
import AppShell from "./components/AppShell";
import LoadingScreen from "./components/LoadingScreen";

const ActivityPage = lazy(() => import("./pages/ActivityPage"));
const LoginPage = lazy(() => import("./pages/LoginPage"));
const SignupPage = lazy(() => import("./pages/SignupPage"));
const OnboardingPage = lazy(() => import("./pages/OnboardingPage"));
const OfficePage = lazy(() => import("./pages/OfficePage"));
const MeetingPage = lazy(() => import("./pages/MeetingPage"));
const ExternalMeetingPage = lazy(() => import("./pages/ExternalMeetingPage"));
const ChatPage = lazy(() => import("./pages/ChatPage"));
const CallPage = lazy(() => import("./pages/CallPage"));
const SettingsPage = lazy(() => import("./pages/SettingsPage"));
const TasksPage = lazy(() => import("./pages/TasksPage"));
const DraftsPage = lazy(() => import("./pages/DraftsPage"));
const AnalyticsPage = lazy(() => import("./pages/AnalyticsPage"));
const BillingPage = lazy(() => import("./pages/BillingPage"));
const FoundersOfficePage = lazy(() => import("./pages/FoundersOfficePage"));
const CommunityPage = lazy(() => import("./pages/CommunityPage"));
const MemberChatPage = lazy(() => import("./pages/MemberChatPage"));
const MemberCallPage = lazy(() => import("./pages/MemberCallPage"));
const AuthGoogleCallbackPage = lazy(() => import("./pages/AuthGoogleCallbackPage"));
const NotificationsPage = lazy(() => import("./pages/NotificationsPage"));

function Page({ children }: { children: React.ReactNode }) {
  return <Suspense fallback={<LoadingScreen />}>{children}</Suspense>;
}

export default function App() {
  return (
    <AppShell>
      <Routes>
        <Route path="/login" element={<Page><LoginPage /></Page>} />
        <Route path="/signup" element={<Page><SignupPage /></Page>} />
        <Route path="/auth/google/callback" element={<Page><AuthGoogleCallbackPage /></Page>} />
        <Route path="/onboarding" element={<Page><OnboardingPage /></Page>} />
        <Route path="/" element={<Page><OfficePage /></Page>} />
        <Route path="/community" element={<Page><CommunityPage /></Page>} />
        <Route path="/chat/u/:userId" element={<Page><MemberChatPage /></Page>} />
        <Route path="/call/u/:userId" element={<Page><MemberCallPage /></Page>} />
        <Route path="/meeting" element={<Page><MeetingPage /></Page>} />
        <Route path="/meeting/external" element={<Page><ExternalMeetingPage /></Page>} />
        <Route path="/chat/:id" element={<Page><ChatPage /></Page>} />
        <Route path="/call/:id" element={<Page><CallPage /></Page>} />
        <Route path="/founders" element={<Page><FoundersOfficePage /></Page>} />
        <Route path="/settings" element={<Page><SettingsPage /></Page>} />
        <Route path="/activity" element={<Page><ActivityPage /></Page>} />
        <Route path="/tasks" element={<Page><TasksPage /></Page>} />
        <Route path="/notifications" element={<Page><NotificationsPage /></Page>} />
        <Route path="/inbox" element={<Page><NotificationsPage /></Page>} />
        <Route path="/drafts" element={<Page><DraftsPage /></Page>} />
        <Route path="/analytics" element={<Page><AnalyticsPage /></Page>} />
        <Route path="/billing" element={<Page><BillingPage /></Page>} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </AppShell>
  );
}
