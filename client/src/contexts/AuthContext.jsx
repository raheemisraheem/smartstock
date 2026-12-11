import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  api,
  advanceSessionLifecycleEpoch,
  assertSessionLifecycle,
  beginTenantTransition,
  endTenantTransition,
  getSessionLifecycleEpoch,
  refreshSession,
  setAccessToken,
  waitForPendingRefresh,
} from "../services/api";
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
  const queryClient = useQueryClient();
  const organizationSwitchLock = useRef(false);
  const organizationSwitchPromise = useRef(null);
  const logoutPromise = useRef(null);
  const [session, setSession] = useState({
    status: "loading",
    user: null,
    organizations: [],
    activeOrganizationId: null,
    role: null,
    isSwitchingOrganization: false,
  });
  const [purchaseOrderReceiptAttempts, setPurchaseOrderReceiptAttempts] = useState({});
  const [purchaseOrderCreateAttempts, setPurchaseOrderCreateAttempts] = useState({});

  const applyProfile = useCallback((profile, lifecycleEpoch = getSessionLifecycleEpoch()) => {
    assertSessionLifecycle(lifecycleEpoch);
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
      isSwitchingOrganization: false,
    });
  }, []);

  const loadProfile = useCallback(async (lifecycleEpoch = getSessionLifecycleEpoch()) => {
    const { data } = await api.get("/auth/me", {
      _requiredSessionLifecycleEpoch: lifecycleEpoch,
    });
    assertSessionLifecycle(lifecycleEpoch);
    applyProfile(data, lifecycleEpoch);
    return data;
  }, [applyProfile]);

  const clearSession = useCallback(() => {
    advanceSessionLifecycleEpoch();
    endTenantTransition();
    setAccessToken(null);
    setPurchaseOrderReceiptAttempts({});
    setPurchaseOrderCreateAttempts({});
    window.dispatchEvent(new Event("smartstock:clear-query-cache"));
    setSession({
      status: "unauthenticated",
      user: null,
      organizations: [],
      activeOrganizationId: null,
      role: null,
      isSwitchingOrganization: false,
    });
  }, []);

  useEffect(() => {
    let active = true;
    const lifecycleEpoch = getSessionLifecycleEpoch();
    const restoreSession = async () => {
      try {
        await refreshSession(lifecycleEpoch);
        assertSessionLifecycle(lifecycleEpoch);
        const { data: profile } = await api.get("/auth/me", {
          _requiredSessionLifecycleEpoch: lifecycleEpoch,
        });
        assertSessionLifecycle(lifecycleEpoch);
        if (active) applyProfile(profile, lifecycleEpoch);
      } catch {
        if (active && lifecycleEpoch === getSessionLifecycleEpoch()) clearSession();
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
      if (logoutPromise.current) await logoutPromise.current.catch(() => {});
      if (organizationSwitchPromise.current) {
        await organizationSwitchPromise.current.catch(() => {});
      }
      const lifecycleEpoch = advanceSessionLifecycleEpoch();
      setAccessToken(null);
      let tokenUpdated = false;
      try {
        await waitForPendingRefresh();
        assertSessionLifecycle(lifecycleEpoch);
        const { data } = await api.post("/auth/login", credentials, {
          _requiredSessionLifecycleEpoch: lifecycleEpoch,
        });
        assertSessionLifecycle(lifecycleEpoch);
        setAccessToken(data.accessToken);
        tokenUpdated = true;
        await loadProfile(lifecycleEpoch);
        return { success: true };
      } catch (error) {
        if (
          tokenUpdated
          && lifecycleEpoch === getSessionLifecycleEpoch()
        ) {
          clearSession();
        }
        if (lifecycleEpoch !== getSessionLifecycleEpoch()) throw error;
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
    [clearSession, loadProfile]
  );

  const register = useCallback(
    async (details) => {
      if (logoutPromise.current) await logoutPromise.current.catch(() => {});
      if (organizationSwitchPromise.current) {
        await organizationSwitchPromise.current.catch(() => {});
      }
      const lifecycleEpoch = advanceSessionLifecycleEpoch();
      setAccessToken(null);
      let tokenUpdated = false;
      try {
        await waitForPendingRefresh();
        assertSessionLifecycle(lifecycleEpoch);
        const { data } = await api.post("/auth/register", details, {
          _requiredSessionLifecycleEpoch: lifecycleEpoch,
        });
        assertSessionLifecycle(lifecycleEpoch);
        setAccessToken(data.accessToken);
        tokenUpdated = true;
        await loadProfile(lifecycleEpoch);
      } catch (error) {
        if (
          tokenUpdated
          && lifecycleEpoch === getSessionLifecycleEpoch()
        ) {
          clearSession();
        }
        throw error;
      }
    },
    [clearSession, loadProfile]
  );

  const activeOrganizationId = session.activeOrganizationId;
  const activeUserId = session.user?.id;
  const switchOrganization = useCallback(
    (orgId) => {
      if (
        organizationSwitchLock.current
        || logoutPromise.current
        || orgId === activeOrganizationId
      ) return Promise.resolve();
      organizationSwitchLock.current = true;
      const operation = (async () => {
        const lifecycleEpoch = advanceSessionLifecycleEpoch();
        setSession((current) => ({ ...current, isSwitchingOrganization: true }));
        try {
          const transitionStarted = beginTenantTransition(lifecycleEpoch);
          await queryClient.cancelQueries();
          queryClient.clear();
          await transitionStarted;

          await refreshSession(lifecycleEpoch);
          assertSessionLifecycle(lifecycleEpoch);
          const { data: currentProfile } = await api.get("/auth/me", {
            _requiredSessionLifecycleEpoch: lifecycleEpoch,
          });
          assertSessionLifecycle(lifecycleEpoch);
          if (
            currentProfile.user?.id !== activeUserId
            || currentProfile.activeOrganizationId !== activeOrganizationId
            || !getActiveMembership(currentProfile)
          ) {
            throw new Error("Could not verify the current organization session");
          }

          const { data } = await api.post("/auth/switch-org", { orgId }, {
            _requiredSessionLifecycleEpoch: lifecycleEpoch,
          });
          assertSessionLifecycle(lifecycleEpoch);
          setAccessToken(data.accessToken);
          const { data: profile } = await api.get("/auth/me", {
            _requiredSessionLifecycleEpoch: lifecycleEpoch,
          });
          assertSessionLifecycle(lifecycleEpoch);
          if (
            profile.user?.id !== activeUserId
            || profile.activeOrganizationId !== orgId
            || !getActiveMembership(profile)
          ) {
            throw new Error("Could not verify the switched organization session");
          }

          queryClient.clear();
          endTenantTransition(lifecycleEpoch);
          applyProfile(profile, lifecycleEpoch);
        } catch (error) {
          if (lifecycleEpoch !== getSessionLifecycleEpoch()) throw error;
          queryClient.clear();
          try {
            await refreshSession(lifecycleEpoch);
            assertSessionLifecycle(lifecycleEpoch);
            const { data: profile } = await api.get("/auth/me", {
              _requiredSessionLifecycleEpoch: lifecycleEpoch,
            });
            assertSessionLifecycle(lifecycleEpoch);
            if (
              profile.user?.id !== activeUserId
              || !getActiveMembership(profile)
            ) {
              throw new Error("Could not verify the organization session", {
                cause: error,
              });
            }
            queryClient.clear();
            endTenantTransition(lifecycleEpoch);
            applyProfile(profile, lifecycleEpoch);
            if (profile.activeOrganizationId === orgId) return;
          } catch {
            if (lifecycleEpoch === getSessionLifecycleEpoch()) clearSession();
          }
          throw error;
        } finally {
          endTenantTransition(lifecycleEpoch);
        }
      })();
      const trackedOperation = operation.finally(() => {
        organizationSwitchLock.current = false;
        organizationSwitchPromise.current = null;
      });
      organizationSwitchPromise.current = trackedOperation;
      return trackedOperation;
    },
    [activeOrganizationId, activeUserId, applyProfile, clearSession, queryClient]
  );

  const logout = useCallback(() => {
    if (logoutPromise.current) return logoutPromise.current;
    const operation = (async () => {
      if (organizationSwitchPromise.current) {
        await organizationSwitchPromise.current.catch(() => {});
      }
      const lifecycleEpoch = advanceSessionLifecycleEpoch();
      setAccessToken(null);
      setPurchaseOrderReceiptAttempts({});
      setSession((current) => ({
        ...current,
        status: "loading",
        isSwitchingOrganization: true,
      }));
      try {
        const transitionStarted = beginTenantTransition(lifecycleEpoch);
        await queryClient.cancelQueries();
        queryClient.clear();
        await transitionStarted;
        await api.post("/auth/logout", null, {
          _requiredSessionLifecycleEpoch: lifecycleEpoch,
        });
      } finally {
        if (lifecycleEpoch === getSessionLifecycleEpoch()) clearSession();
        endTenantTransition(lifecycleEpoch);
      }
    })();
    const trackedOperation = operation.finally(() => {
      logoutPromise.current = null;
    });
    logoutPromise.current = trackedOperation;
    return trackedOperation;
  }, [clearSession, queryClient]);

  const value = useMemo(
    () => ({
      ...session,
      login,
      register,
      switchOrganization,
      logout,
      reloadProfile: loadProfile,
      purchaseOrderReceiptAttempts,
      setPurchaseOrderReceiptAttempts,
      purchaseOrderCreateAttempts,
      setPurchaseOrderCreateAttempts,
    }),
    [
      session,
      login,
      register,
      switchOrganization,
      logout,
      loadProfile,
      purchaseOrderReceiptAttempts,
      purchaseOrderCreateAttempts,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
