const internalApiPathParameter = "__smartstock_api_path";
const wildcardPathParameter = "path";
const rewrittenFunctionPath = "/api/index";
const apiPrefix = "/api/";

export function restoreApiPath(req) {
  const rewrittenUrl = new URL(req.url || "/", "http://vercel.internal");
  const originalPaths = rewrittenUrl.searchParams.getAll(internalApiPathParameter);
  if (originalPaths.length === 0) {
    return "not_rewritten";
  }
  if (originalPaths.length !== 1) return "invalid_metadata";

  const originalPath = originalPaths[0];
  const parsedOriginalPath = new URL(originalPath, "http://vercel.internal");
  if (
    parsedOriginalPath.origin !== "http://vercel.internal" ||
    parsedOriginalPath.pathname !== originalPath ||
    parsedOriginalPath.search ||
    parsedOriginalPath.hash ||
    (originalPath !== "/api" && !originalPath.startsWith(apiPrefix))
  ) {
    return "invalid_metadata";
  }

  const currentPath = rewrittenUrl.pathname;
  if (currentPath !== originalPath && currentPath !== rewrittenFunctionPath) {
    return "invalid_metadata";
  }

  const wildcardPaths = rewrittenUrl.searchParams.getAll(wildcardPathParameter);
  const expectedWildcardPath =
    originalPath === "/api" ? "" : originalPath.slice(apiPrefix.length);
  if (
    wildcardPaths.length > 1 ||
    (wildcardPaths.length === 1 && wildcardPaths[0] !== expectedWildcardPath)
  ) {
    return "invalid_metadata";
  }

  rewrittenUrl.searchParams.delete(internalApiPathParameter);
  if (wildcardPaths.length === 1) {
    rewrittenUrl.searchParams.delete(wildcardPathParameter);
  }
  req.url = `${currentPath === rewrittenFunctionPath ? originalPath : currentPath}${rewrittenUrl.search}`;
  return "restored";
}
