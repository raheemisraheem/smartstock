import {
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";
import { api, refreshSession, setAccessToken } from "../services/api";
import { AuthContext } from "./auth-context";

function getActiveMembership(profile) {
  return (
    profile.organizations?.find(
      (organization) =>
        organization.id === profile.activeOrganizationId &&
        organization.status === "active"
    ) || null
  );
}

export function AuthProvider({ children }) {
  const [session, setSession] = useState({
    status: "loading",
    user: null,
    organizations: [],
    activeOrganizationId: null,
    role: null,
  });

  const applyProfile = useCallback((profile) => {
    const organizations = (profile.organizations || []).filter(
      (organization) => organization.status === "active"
    );
    const activeMembership = getActiveMembership({
      ...profile,
      organizations,
    });
    setSession({
      status: "authenticated",
      user: profile.user,
      organizations,
      activeOrganizationId: profile.activeOrganizationId,
      role: activeMembership?.role || null,
    });
  }, []);

  const loadProfile = useCallback(async () => {
    const { data } = await api.get("/auth/me");
    applyProfile(data);
    return data;
  }, [applyProfile]);

  const clearSession = useCallback(() => {
    setAccessToken(null);
    window.dispatchEvent(new Event("smartstock:clear-query-cache"));
    setSession({
      status: "unauthenticated",
      user: null,
      organizations: [],
      activeOrganizationId: null,
      role: null,
    });
  }, []);

  useEffect(() => {
    let active = true;
    const restoreSession = async () => {
      try {
        await refreshSession();
        const { data: profile } = await api.get("/auth/me");
        if (active) applyProfile(profile);
      } catch {
        setAccessToken(null);
        if (active) {
          setSession({
            status: "unauthenticated",
            user: null,
            organizations: [],
            activeOrganizationId: null,
            role: null,
          });
        }
      }
    };

    const onSessionExpired = () => clearSession();
    window.addEventListener("smartstock:session-expired", onSessionExpired);
    restoreSession();
    return () => {
      active = false;
      window.removeEventListener("smartstock:session-expired", onSessionExpired);
    };
  }, [applyProfile, clearSession]);

  const login = useCallback(
    async (credentials) => {
      try {
        const { data } = await api.post("/auth/login", credentials);
        setAccessToken(data.accessToken);
        await loadProfile();
        return { success: true };
      } catch (error) {
        const selection =
          error.response?.status === 409 &&
          error.response?.data?.error?.code === "ORGANIZATION_SELECTION_REQUIRED"
            ? error.response.data.error.details?.organizations
            : null;
        if (selection?.length) {
          return { requiresOrganizationSelection: true, organizations: selection };
        }
        throw error;
      }
    },
    [loadProfile]
  );

  const register = useCallback(
    async (details) => {
      const { data } = await api.post("/auth/register", details);
      setAccessToken(data.accessToken);
      await loadProfile();
    },
    [loadProfile]
  );

  const switchOrganization = useCallback(
    async (orgId) => {
      const { data } = await api.post("/auth/switch-org", { orgId });
      setAccessToken(data.accessToken);
      await loadProfile();
    },
    [loadProfile]
  );

  const logout = useCallback(async () => {
    try {
      await api.post("/auth/logout");
    } finally {
      clearSession();
    }
  }, [clearSession]);

  const value = useMemo(
    () => ({
      ...session,
      login,
      register,
      switchOrganization,
      logout,
      reloadProfile: loadProfile,
    }),
    [session, login, register, switchOrganization, logout, loadProfile]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
