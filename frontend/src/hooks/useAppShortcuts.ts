import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";

export function useAppShortcuts() {
  const navigate = useNavigate();
  const [cmdOpen, setCmdOpen] = useState(false);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || (e.target as HTMLElement)?.isContentEditable) {
        if (e.key === "/" && !e.metaKey && !e.ctrlKey) {
          e.preventDefault();
          setCmdOpen(true);
        }
        return;
      }
      if (e.key === "/") {
        e.preventDefault();
        setCmdOpen(true);
        return;
      }
      if (e.key === "m" || e.key === "M") {
        navigate("/meeting");
        return;
      }
      if (e.key === "t" || e.key === "T") {
        navigate("/tasks");
        return;
      }
      if (e.key === "a" || e.key === "A") {
        navigate("/activity");
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [navigate]);

  return { cmdOpen, setCmdOpen };
}
