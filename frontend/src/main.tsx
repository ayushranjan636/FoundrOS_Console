import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { AuthProvider } from "./auth/AuthContext";
import App from "./App";
import { ToastProvider } from "./components/Toast";
import { installAudioUnlockListeners, ensureSpeechElementMounted } from "./lib/audioUnlock";
import "./styles/tokens.css";
import "./styles/globals.css";
import "./styles/liquid-glass.css";
import "./styles/motion.css";
import "./styles/responsive.css";

ensureSpeechElementMounted();
installAudioUnlockListeners();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <AuthProvider>
        <ToastProvider>
          <App />
        </ToastProvider>
      </AuthProvider>
    </BrowserRouter>
  </StrictMode>
);
