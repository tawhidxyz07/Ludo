import { useState } from "react";
import { SafeAreaTopScrim } from "./safe-area";
import { api, type ApiResponse } from "./api";
import { AuthScreen } from "./auth";
import { PlayerApp } from "./player";
import { AdminApp } from "./admin";

const TOKEN_KEY = "lc-player-token";
const ADMIN_KEY = "lc-admin-token";

type AuthResult = ApiResponse<typeof api, "login">;

// The admin panel is reachable ONLY by opening the /admin path directly
// (e.g. https://site/admin). There is no admin button or link anywhere in
// the player UI. An admin session token left in sessionStorage does NOT
// switch the app to admin mode on a normal ("/") visit.
function isAdminPath(): boolean {
  try {
    return window.location.pathname.startsWith("/admin");
  } catch {
    return false;
  }
}

export function App() {
  // The mode is fixed at load from the URL path and never changes
  // afterwards: /admin stays admin, everything else stays player.
  const [mode] = useState<"player" | "admin">(() =>
    isAdminPath() ? "admin" : "player",
  );
  const [token, setToken] = useState<string | null>(() => {
    try {
      return localStorage.getItem(TOKEN_KEY);
    } catch {
      return null;
    }
  });
  const [adminToken, setAdminToken] = useState<string | null>(() => {
    try {
      return sessionStorage.getItem(ADMIN_KEY);
    } catch {
      return null;
    }
  });

  const handleAuthed = (r: AuthResult) => {
    try {
      localStorage.setItem(TOKEN_KEY, r.token);
    } catch {
      /* storage unavailable — session still works in memory */
    }
    setToken(r.token);
  };

  const handleLogout = () => {
    if (token) {
      void api.logout({ token }).catch(() => undefined);
    }
    try {
      localStorage.removeItem(TOKEN_KEY);
    } catch {
      /* ignore */
    }
    setToken(null);
  };

  const handleAdminToken = (t: string | null) => {
    try {
      if (t) sessionStorage.setItem(ADMIN_KEY, t);
      else sessionStorage.removeItem(ADMIN_KEY);
    } catch {
      /* ignore */
    }
    setAdminToken(t);
  };

  // Leaving the admin view always goes back to the game root ("/") with a
  // full page load, so the URL no longer starts with /admin.
  const exitAdmin = () => {
    window.location.assign("/");
  };

  return (
    <div className="min-h-dvh bg-[var(--bg)] text-[var(--text)]">
      <SafeAreaTopScrim backgroundColor="var(--bg)" />
      {mode === "admin" ? (
        <AdminApp
          adminToken={adminToken}
          onSetToken={handleAdminToken}
          onExit={exitAdmin}
        />
      ) : token ? (
        <PlayerApp token={token} onLogout={handleLogout} />
      ) : (
        <AuthScreen onAuthed={handleAuthed} />
      )}
    </div>
  );
}
