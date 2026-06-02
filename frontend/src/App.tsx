import { Routes, Route, Navigate } from "react-router-dom";
import AppShell from "./components/AppShell";
import LoginPage from "./pages/LoginPage";
import SignupPage from "./pages/SignupPage";
import OnboardingPage from "./pages/OnboardingPage";
import OfficePage from "./pages/OfficePage";
import MeetingPage from "./pages/MeetingPage";
import ChatPage from "./pages/ChatPage";
import CallPage from "./pages/CallPage";
import SettingsPage from "./pages/SettingsPage";
import TasksPage from "./pages/TasksPage";
import DraftsPage from "./pages/DraftsPage";
import AnalyticsPage from "./pages/AnalyticsPage";
import BillingPage from "./pages/BillingPage";
import FoundersOfficePage from "./pages/FoundersOfficePage";
import CommunityPage from "./pages/CommunityPage";
import AuthGoogleCallbackPage from "./pages/AuthGoogleCallbackPage";
import InboxPage from "./pages/InboxPage";

export default function App() {
  return (
    <AppShell>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/signup" element={<SignupPage />} />
        <Route path="/auth/google/callback" element={<AuthGoogleCallbackPage />} />
        <Route path="/onboarding" element={<OnboardingPage />} />
        <Route path="/" element={<OfficePage />} />
        <Route path="/community" element={<CommunityPage />} />
        <Route path="/meeting" element={<MeetingPage />} />
        <Route path="/chat/:id" element={<ChatPage />} />
        <Route path="/call/:id" element={<CallPage />} />
        <Route path="/founders" element={<FoundersOfficePage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="/tasks" element={<TasksPage />} />
        <Route path="/inbox" element={<InboxPage />} />
        <Route path="/drafts" element={<DraftsPage />} />
        <Route path="/analytics" element={<AnalyticsPage />} />
        <Route path="/billing" element={<BillingPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </AppShell>
  );
}
