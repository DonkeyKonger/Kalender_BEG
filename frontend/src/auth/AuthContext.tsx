import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

import { api, ApiError } from "../lib/api";
import { projectThumbnailCache } from "../lib/projectThumbnailCache";
import { projectPdfOcrCache } from "../lib/projectPdfOcrCache";
import { canUsePushNotifications, initializePushNotifications, readPushNotificationPreference, stopPushNotifications } from "../lib/pushNotifications";
import type { CurrentUser } from "../types/auth";

type AuthStatus = "loading" | "authenticated" | "anonymous";

type AuthContextValue = {
  user: CurrentUser | null;
  status: AuthStatus;
  login: (username: string, password: string) => Promise<CurrentUser>;
  changePassword: (newPassword: string) => Promise<CurrentUser>;
  logout: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [status, setStatus] = useState<AuthStatus>("loading");

  const loadCurrentUser = useCallback(async () => {
    if (!localStorage.getItem("kb_access_token")) {
      projectPdfOcrCache.clear();
      setStatus("anonymous");
      return;
    }

    try {
      const currentUser = await api.me();
      setUser(currentUser);
      setStatus("authenticated");
    } catch (error) {
      localStorage.removeItem("kb_access_token");
      projectThumbnailCache.clear();
      projectPdfOcrCache.clear();
      setUser(null);
      setStatus("anonymous");
      if (!(error instanceof ApiError && error.status === 401)) {
        console.error(error);
      }
    }
  }, []);

  useEffect(() => {
    void loadCurrentUser();
  }, [loadCurrentUser]);

  useEffect(() => {
    if (status !== "authenticated" || !user || user.role === "warehouse" || !canUsePushNotifications()) {
      return;
    }
    if (!readPushNotificationPreference()) {
      void stopPushNotifications().catch((error) => console.warn("Push registration cleanup failed", error));
      return;
    }
    void initializePushNotifications(user).catch((pushError) => {
      console.warn("Push notification initialization after auth failed", pushError);
    });
  }, [status, user]);

  const login = useCallback(async (username: string, password: string) => {
    const token = await api.login(username, password);
    projectPdfOcrCache.clear();
    localStorage.setItem("kb_access_token", token.access_token);
    const currentUser = await api.me();
    setUser(currentUser);
    setStatus("authenticated");
    return currentUser;
  }, []);

  const changePassword = useCallback(async (newPassword: string) => {
    const currentUser = await api.changePassword(newPassword);
    setUser(currentUser);
    setStatus("authenticated");
    return currentUser;
  }, []);

  const logout = useCallback(async () => {
    try {
      await stopPushNotifications().catch((error) => console.warn("Push registration cleanup failed", error));
      await api.logout();
    } finally {
      localStorage.removeItem("kb_access_token");
      projectThumbnailCache.clear();
      projectPdfOcrCache.clear();
      setUser(null);
      setStatus("anonymous");
    }
  }, []);

  const value = useMemo(
    () => ({ user, status, login, changePassword, logout }),
    [user, status, login, changePassword, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth muss innerhalb von AuthProvider verwendet werden.");
  }
  return context;
}
