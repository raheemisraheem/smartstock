import { Navigate, Outlet } from "react-router-dom";
import { useAuth } from "../contexts/useAuth";
import { LoadingScreen } from "../components/ui";

export function ProtectedRoute() {
  const { status } = useAuth();
  if (status === "loading") return <LoadingScreen label="Restoring your session" />;
  if (status !== "authenticated") return <Navigate to="/login" replace />;
  return <Outlet />;
}

export function PublicOnlyRoute() {
  const { status } = useAuth();
  if (status === "loading") return <LoadingScreen label="Checking your session" />;
  if (status === "authenticated") return <Navigate to="/" replace />;
  return <Outlet />;
}
