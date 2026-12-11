import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { AdminShell } from "../App";
import { createHarnessApi } from "./mockApi";
import "../index.css";

// The real admin shell (layout, navigation, screens) on a synthetic in-memory API, for the
// Playwright layout checks in e2e/admin-ui-kit.spec.ts. No Clerk and no network.
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AdminShell
      isLoaded={true}
      isSignedIn={true}
      // `?email=`: who Clerk says is signed in (the sign-in screens show it).
      userEmail={new URLSearchParams(window.location.search).get("email") ?? "owner@example.test"}
      api={createHarnessApi()}
      onSignOut={() => {}}
    />
  </StrictMode>,
);
