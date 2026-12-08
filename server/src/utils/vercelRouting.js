const internalApiPathParameter = "__smartstock_api_path";
const wildcardPathParameter = "path";
const apiPrefix = "/api/";

export function restoreApiPath(req) {
  let rewrittenUrl;
  try {
    rewrittenUrl = new URL(req.url || "/", "http://vercel.internal");
  } catch {
    return "invalid_metadata";
  }
  if (rewrittenUrl.origin !== "http://vercel.internal") {
    return "invalid_metadata";
  }

  const originalPaths = rewrittenUrl.searchParams.getAll(internalApiPathParameter);
  if (originalPaths.length === 0) {
    return "not_rewritten";
  }
  if (originalPaths.length !== 1) return "invalid_metadata";

  const originalPath = originalPaths[0];
  let parsedOriginalPath;
  try {
    parsedOriginalPath = new URL(originalPath, "http://vercel.internal");
  } catch {
    return "invalid_metadata";
  }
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
  if (currentPath !== originalPath) {
    return "invalid_metadata";
  }

  const wildcardPaths = rewrittenUrl.searchParams.getAll(wildcardPathParameter);
  const expectedWildcardPath =
    originalPath === "/api" ? "" : originalPath.slice(apiPrefix.length);
  if (
    originalPath === "/api"
      ? wildcardPaths.length !== 0
      : wildcardPaths.length !== 1 || wildcardPaths[0] !== expectedWildcardPath
  ) {
    return "invalid_metadata";
  }

  rewrittenUrl.searchParams.delete(internalApiPathParameter);
  if (originalPath !== "/api") {
    rewrittenUrl.searchParams.delete(wildcardPathParameter);
  }
  req.url = `${currentPath}${rewrittenUrl.search}`;
  return "restored";
}
