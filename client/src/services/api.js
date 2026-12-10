import axios from "axios";

const configuredApiBaseUrl = import.meta.env.VITE_API_BASE_URL?.trim();
if (!configuredApiBaseUrl) {
  throw new Error("VITE_API_BASE_URL must be configured before starting the client");
}
const apiBaseUrl = configuredApiBaseUrl.replace(/\/+$/, "");

export const api = axios.create({
  baseURL: apiBaseUrl,
  withCredentials: true,
  headers: { "Content-Type": "application/json" },
});

let accessToken = null;
let accessTokenGeneration = 0;
let sessionLifecycleEpoch = 0;
let refreshRequest = null;
let refreshRequestEpoch = null;
let tenantTransitionRequested = false;
let tenantTransitionEpoch = null;

export function setAccessToken(token) {
  accessToken = token;
  accessTokenGeneration += 1;
}

export function getSessionLifecycleEpoch() {
  return sessionLifecycleEpoch;
}

export function advanceSessionLifecycleEpoch() {
  sessionLifecycleEpoch += 1;
  return sessionLifecycleEpoch;
}

export function assertSessionLifecycle(epoch) {
  if (epoch !== sessionLifecycleEpoch) {
    const error = new Error("Session changed while the request was in progress");
    error.code = "STALE_SESSION_LIFECYCLE";
    throw error;
  }
}

export async function waitForPendingRefresh() {
  if (refreshRequest) {
    try {
      await refreshRequest;
    } catch {
      // Session transitions must wait for refresh side effects, not inherit their result.
    }
  }
}

export async function beginTenantTransition(epoch = sessionLifecycleEpoch) {
  tenantTransitionRequested = true;
  tenantTransitionEpoch = epoch;
  await waitForPendingRefresh();
  assertSessionLifecycle(epoch);
}

export function endTenantTransition(epoch) {
  if (epoch !== undefined && tenantTransitionEpoch !== epoch) return;
  tenantTransitionRequested = false;
  tenantTransitionEpoch = null;
}

function isAuthEndpoint(url = "") {
  return [
    "/auth/login",
    "/auth/register",
    "/auth/refresh",
    "/auth/logout",
    "/auth/switch-org",
  ].some((endpoint) => url.includes(endpoint));
}

function isAllowedDuringTenantTransition(url = "") {
  return (
    url.includes("/auth/switch-org")
    || url.includes("/auth/me")
    || url.includes("/auth/logout")
  );
}

async function refreshAccessToken(expectedLifecycleEpoch = sessionLifecycleEpoch) {
  assertSessionLifecycle(expectedLifecycleEpoch);
  const lifecycleEpoch = expectedLifecycleEpoch;
  if (refreshRequest) {
    if (refreshRequestEpoch === lifecycleEpoch) return refreshRequest;
    const previousRequest = refreshRequest;
    await previousRequest.catch(() => {});
    assertSessionLifecycle(lifecycleEpoch);
    return refreshAccessToken();
  }

  let pendingRequest;
  pendingRequest = axios
      .post(`${apiBaseUrl}/auth/refresh`, null, { withCredentials: true })
      .then(({ data }) => {
        assertSessionLifecycle(lifecycleEpoch);
        setAccessToken(data.accessToken);
        return data.accessToken;
      })
      .catch((error) => {
        if (lifecycleEpoch !== sessionLifecycleEpoch) {
          assertSessionLifecycle(lifecycleEpoch);
        }
        if (!tenantTransitionRequested) {
          setAccessToken(null);
          if (typeof window !== "undefined") {
            window.dispatchEvent(new Event("smartstock:session-expired"));
          }
        }
        throw error;
      })
      .finally(() => {
        if (refreshRequest === pendingRequest) {
          refreshRequest = null;
          refreshRequestEpoch = null;
        }
      });
  refreshRequest = pendingRequest;
  refreshRequestEpoch = lifecycleEpoch;
  return pendingRequest;
}

export function refreshSession(expectedLifecycleEpoch = sessionLifecycleEpoch) {
  return refreshAccessToken(expectedLifecycleEpoch);
}

api.interceptors.request.use((config) => {
  const lifecycleEpoch = config._requiredSessionLifecycleEpoch ?? sessionLifecycleEpoch;
  assertSessionLifecycle(lifecycleEpoch);
  if (
    tenantTransitionRequested
    && !isAllowedDuringTenantTransition(config.url)
  ) {
    const error = new Error("Organization switch is in progress");
    error.code = "TENANT_TRANSITION_IN_PROGRESS";
    return Promise.reject(error);
  }
  config._accessTokenGeneration = accessTokenGeneration;
  config._sessionLifecycleEpoch = lifecycleEpoch;
  if (accessToken) {
    config.headers.Authorization = `Bearer ${accessToken}`;
  }
  return config;
});

api.interceptors.response.use(
  (response) => {
    assertSessionLifecycle(response.config._sessionLifecycleEpoch);
    return response;
  },
  async (error) => {
    const request = error.config;
    if (
      error.response?.status !== 401 ||
      !request ||
      request._retry ||
      request._sessionLifecycleEpoch !== sessionLifecycleEpoch ||
      isAuthEndpoint(request.url)
      || (
        tenantTransitionRequested
        && !isAllowedDuringTenantTransition(request.url)
      )
    ) {
      return Promise.reject(error);
    }

    request._retry = true;
    try {
      const requestEpoch = request._sessionLifecycleEpoch;
      const token = request._accessTokenGeneration !== accessTokenGeneration && accessToken
        ? accessToken
        : await refreshAccessToken();
      assertSessionLifecycle(requestEpoch);
      request._requiredSessionLifecycleEpoch = requestEpoch;
      request.headers.Authorization = `Bearer ${token}`;
      return api(request);
    } catch {
      return Promise.reject(error);
    }
  }
);
