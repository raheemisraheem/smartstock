const internalApiPathParameter = "__smartstock_api_path";

export function restoreApiPath(req) {
  const rewrittenUrl = new URL(req.url || "/", "http://vercel.internal");
  const originalPaths = rewrittenUrl.searchParams.getAll(internalApiPathParameter);
  if (originalPaths.length !== 1) {
    return false;
  }

  const originalPath = originalPaths[0];
  if (originalPath !== "/api" && !originalPath.startsWith("/api/")) {
    return false;
  }

  rewrittenUrl.searchParams.delete(internalApiPathParameter);
  req.url = `${originalPath}${rewrittenUrl.search}`;
  return true;
}
