const INTERNAL_PATH_PARAMETER = "__smartstock_api_path";
const AFFECTED_QUERY_PATHS = new Set([
  "/api/products",
  "/api/inventory",
  "/api/locations",
  "/api/stock/movements",
]);
const QUERY_DEBUG_CONTEXT = Symbol.for("smartstock.queryDebugContext");
const MAX_NAMES = 30;
const MAX_ISSUES = 20;

function safeName(value) {
  return String(value)
    .replace(/[^a-zA-Z0-9_.-]/g, "_")
    .slice(0, 64) || "<empty>";
}

function safePathname(url) {
  try {
    return new URL(url || "/", "http://smartstock.internal")
      .pathname
      .replace(/[^a-zA-Z0-9_./:%-]/g, "_")
      .slice(0, 160);
  } catch {
    return "<unavailable>";
  }
}

function queryNames(url) {
  try {
    return Array.from(
      new URLSearchParams(new URL(url || "/", "http://smartstock.internal").search).keys()
    )
      .slice(0, MAX_NAMES)
      .map(safeName);
  } catch {
    return [];
  }
}

function typeName(value) {
  if (value === null) return "null";
  if (Array.isArray(value)) {
    const itemTypes = [...new Set(value.slice(0, 5).map(typeName))].sort();
    return `array<${itemTypes.join("|") || "unknown"}>`;
  }
  return typeof value;
}

function queryTypes(query) {
  try {
    if (!query || typeof query !== "object") return [];
    return Object.keys(query)
      .slice(0, MAX_NAMES)
      .map((key) => ({ name: safeName(key), type: typeName(query[key]) }));
  } catch {
    return [];
  }
}

function getInternalPathCount(url) {
  try {
    return new URLSearchParams(
      new URL(url || "/", "http://smartstock.internal").search
    ).getAll(INTERNAL_PATH_PARAMETER).length;
  } catch {
    return 0;
  }
}

export function captureQueryDebugSnapshot(req) {
  try {
    return {
      pathname: safePathname(req?.url),
      queryNames: queryNames(req?.url),
      internalPathParameterCount: getInternalPathCount(req?.url),
      reqQueryTypes: queryTypes(req?.query),
    };
  } catch {
    return {
      pathname: "<unavailable>",
      queryNames: [],
      internalPathParameterCount: 0,
      reqQueryTypes: [],
    };
  }
}

export function attachQueryDebugContext(req, context) {
  try {
    Object.defineProperty(req, QUERY_DEBUG_CONTEXT, {
      configurable: true,
      value: context,
    });
  } catch {
    // Diagnostics must never interfere with request handling.
  }
}

function safeParserInfo(req) {
  try {
    const setting = req.app.get("query parser");
    const parser = req.app.get("query parser fn");
    const recognizedSetting = setting === "simple" || setting === "extended";
    return {
      setting:
        recognizedSetting ? setting : setting === false ? "disabled" : "custom_or_unknown",
      functionConfigured: typeof parser === "function",
      configuredCorrectly: recognizedSetting && typeof parser === "function",
    };
  } catch {
    return {
      setting: "unavailable",
      functionConfigured: false,
      configuredCorrectly: false,
    };
  }
}

function allowedQueryNames(schema) {
  try {
    const shape = schema?.shape;
    return shape && typeof shape === "object" ? new Set(Object.keys(shape)) : new Set();
  } catch {
    return new Set();
  }
}

function sanitizedIssues(issues) {
  try {
    return issues.slice(0, MAX_ISSUES).map((issue) => ({
      code: safeName(issue.code).slice(0, 40),
      path: Array.isArray(issue.path)
        ? issue.path.slice(0, 8).map((segment) =>
            typeof segment === "number" ? segment : safeName(segment)
          )
        : [],
    }));
  } catch {
    return [];
  }
}

function logSafely(payload) {
  try {
    console.warn(
      "[SmartStock Query Debug]",
      JSON.stringify(payload)
    );
  } catch {
    // Logging failures must never affect API responses.
  }
}

export function logQueryValidationFailure(req, schema, parsedQuery, issues) {
  try {
    const context = req?.[QUERY_DEBUG_CONTEXT] || {};
    const snapshot = captureQueryDebugSnapshot(req);
    const routePath = context.after?.pathname ||
      safePathname(req?.originalUrl || req?.url);
    if (!AFFECTED_QUERY_PATHS.has(routePath)) return;

    const before = context.before || null;
    const after = context.after || { ...snapshot, pathname: routePath };
    const allowedNames = allowedQueryNames(schema);
    const unexpectedNames = new Set();
    for (const query of [req?.query, parsedQuery]) {
      if (!query || typeof query !== "object") continue;
      for (const name of Object.keys(query)) {
        if (!allowedNames.has(name)) unexpectedNames.add(safeName(name));
      }
    }
    for (const types of [before?.reqQueryTypes, after?.reqQueryTypes]) {
      for (const entry of types || []) {
        if (!allowedNames.has(entry.name)) unexpectedNames.add(entry.name);
      }
    }

    logSafely({
      pathnameBeforeRestore: before?.pathname || "<not-captured>",
      pathnameAfterRestore: after.pathname,
      queryNamesBeforeRestore: before?.queryNames || [],
      queryNamesAfterRestore: after.queryNames,
      restoreSucceeded:
        typeof context.restoreSucceeded === "boolean"
          ? context.restoreSucceeded
          : null,
      duplicateInternalRoutingParameterBefore:
        (before?.internalPathParameterCount || 0) > 1,
      duplicateInternalRoutingParameterAfter:
        after.internalPathParameterCount > 1,
      reqQueryNamesAndTypesBeforeRestore: before?.reqQueryTypes || [],
      reqQueryNamesAndTypesAfterRestore: after.reqQueryTypes,
      reqQueryNamesAndTypesAtValidation: queryTypes(req?.query),
      parsedUrlQueryNamesAndTypes: queryTypes(parsedQuery),
      expressQueryParser: safeParserInfo(req),
      zodIssues: sanitizedIssues(issues),
      unexpectedQueryParameterNames: [...unexpectedNames].slice(0, MAX_NAMES),
    });
  } catch {
    // Diagnostic collection must never affect request handling.
  }
}

export function logQueryRestoreFailure(before, after, routingResult) {
  try {
    if (!before || !before.pathname.startsWith("/api/")) return;
    logSafely({
      pathnameBeforeRestore: before.pathname,
      pathnameAfterRestore: after?.pathname || "<unavailable>",
      queryNamesBeforeRestore: before.queryNames,
      queryNamesAfterRestore: after?.queryNames || [],
      restoreSucceeded: false,
      routingResult: safeName(routingResult || "invalid_metadata"),
      duplicateInternalRoutingParameterBefore:
        before.internalPathParameterCount > 1,
      duplicateInternalRoutingParameterAfter:
        (after?.internalPathParameterCount || 0) > 1,
      reqQueryNamesAndTypesBeforeRestore: before.reqQueryTypes,
      reqQueryNamesAndTypesAfterRestore: after?.reqQueryTypes || [],
    });
  } catch {
    // Diagnostic collection must never affect request handling.
  }
}
