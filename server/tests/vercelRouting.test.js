import assert from "node:assert/strict";
import { test } from "node:test";
import express from "express";
import request from "supertest";
import {
  inventoryListQuerySchema,
  locationListQuerySchema,
  productListQuerySchema,
  stockMovementListQuerySchema,
} from "../src/validators/inventoryValidators.js";
import { validateQuery } from "../src/validators/validate.js";
import { restoreApiPath } from "../src/utils/vercelRouting.js";

const queryCases = [
  {
    path: "/api/products",
    query: "page=1&limit=10&search=",
    schema: productListQuerySchema,
    expected: {
      page: 1,
      limit: 10,
      order: "asc",
      search: "",
      sort: "name",
    },
  },
  {
    path: "/api/inventory",
    query: "page=1&limit=15&search=",
    schema: inventoryListQuerySchema,
    expected: {
      page: 1,
      limit: 15,
      order: "asc",
      search: "",
      sort: "name",
    },
  },
  {
    path: "/api/locations",
    query: "includeInactive=true",
    schema: locationListQuerySchema,
    expected: { includeInactive: "true" },
  },
  {
    path: "/api/stock/movements",
    query: "page=1&limit=5",
    schema: stockMovementListQuerySchema,
    expected: { page: 1, limit: 5, search: "" },
  },
];

function addVercelRewriteMetadata(path, query) {
  const parameters = new URLSearchParams({
    __smartstock_api_path: path,
    path: path === "/api" ? "" : path.slice("/api/".length),
  });
  for (const [name, value] of new URLSearchParams(query)) {
    parameters.append(name, value);
  }
  return parameters.toString();
}

function handleRewrite(req, res, next) {
  const result = restoreApiPath(req);
  if (result === "invalid_metadata") {
    return res.status(400).json({ error: "INVALID_ROUTING_METADATA" });
  }
  return next();
}

test("Vercel rewrites restore API paths and validate preserved query parameters", async () => {
  const app = express();
  app.use((req, res, next) => {
    const rewrittenUrl = new URL(req.url, "http://vercel.internal");
    const internalPath = rewrittenUrl.searchParams.get("__smartstock_api_path");
    Object.defineProperty(req, "query", {
      configurable: true,
      value: {
        __smartstock_api_path: internalPath,
        ...Object.fromEntries(rewrittenUrl.searchParams),
      },
    });
    next();
  });
  app.use(handleRewrite);

  for (const testCase of queryCases) {
    app.get(
      testCase.path,
      validateQuery(testCase.schema),
      (req, res) => res.json(req.validatedQuery)
    );
  }

  for (const testCase of queryCases) {
    const response = await request(app)
      .get(`${testCase.path}?${addVercelRewriteMetadata(testCase.path, testCase.query)}`)
      .expect(200);
    assert.deepEqual(response.body, testCase.expected);
    assert.equal(
      Object.hasOwn(response.body, "__smartstock_api_path"),
      false
    );
    assert.equal(Object.hasOwn(response.body, "path"), false);
  }

  const duplicatePage = new URLSearchParams(
    addVercelRewriteMetadata("/api/products", "page=1&limit=10&search=")
  );
  duplicatePage.append("page", "2");
  await request(app)
    .get(`/api/products?${duplicatePage.toString()}`)
    .expect(400);

  const unknownParameter = new URLSearchParams({
    __smartstock_api_path: "/api/products",
    path: "products",
    page: "1",
    unexpected: "value",
  });
  await request(app)
    .get(`/api/products?${unknownParameter.toString()}`)
    .expect(400);
});

test("Vercel API path restoration rejects duplicate internal path parameters", () => {
  const req = {
    url: "/api/index?__smartstock_api_path=%2Fapi%2Fproducts&__smartstock_api_path=%2Fapi%2Finventory&page=1",
  };
  assert.equal(restoreApiPath(req), "invalid_metadata");
  assert.equal(req.url.includes("__smartstock_api_path"), true);
});

test("nested Vercel routes restore only consistent routing metadata", async () => {
  const app = express();
  app.use(handleRewrite);
  app.get("/api/products/:id/variants", (req, res) => {
    res.json({ route: req.path, id: req.params.id });
  });
  app.get("/api/stock/movements/:id", (req, res) => {
    res.json({ route: req.path, id: req.params.id });
  });

  const cases = [
    { path: "/api/products/0123456789abcdef01234567/variants", id: "0123456789abcdef01234567" },
    { path: "/api/stock/movements/abcdef0123456789abcdef01", id: "abcdef0123456789abcdef01" },
  ];
  for (const testCase of cases) {
    const response = await request(app)
      .get(`${testCase.path}?${addVercelRewriteMetadata(testCase.path, "")}`)
      .expect(200);
    assert.equal(response.body.route, testCase.path);
    assert.equal(response.body.id, testCase.id);
  }
});

test("conflicting routing metadata is rejected without changing the route", async () => {
  const conflictingRequests = [
    "/api/products?__smartstock_api_path=%2Fapi%2Finventory&path=inventory",
    "/api/products?__smartstock_api_path=%2Fapi%2Fproducts&path=inventory",
    "/api/products?__smartstock_api_path=%2Fapi%2Fproducts&path=products&path=products",
    "/api/products?__smartstock_api_path=%2Fapi%2Fproducts&__smartstock_api_path=%2Fapi%2Fproducts&path=products",
  ];
  const app = express();
  app.use(handleRewrite);
  app.get("/api/products", (req, res) => res.status(200).end());

  for (const url of conflictingRequests) {
    const routingRequest = { url };
    assert.equal(restoreApiPath(routingRequest), "invalid_metadata");
    assert.equal(routingRequest.url, url);
    await request(app).get(url).expect(400, { error: "INVALID_ROUTING_METADATA" });
  }
});

test("ordinary path query parameters are not treated as Vercel metadata", async () => {
  const app = express();
  app.use(handleRewrite);
  app.get("/api/products", validateQuery(productListQuerySchema), (req, res) => {
    res.json(req.validatedQuery);
  });

  const req = { url: "/api/products?page=1&path=customer-value" };
  assert.equal(restoreApiPath(req), "not_rewritten");
  assert.equal(req.url, "/api/products?page=1&path=customer-value");
  await request(app)
    .get(req.url)
    .expect(400);
});

test("query validation diagnostics report field metadata without logging values", async () => {
  const app = express();
  const router = express.Router();
  router.get("/products", validateQuery(productListQuerySchema), (req, res) => {
    res.json(req.validatedQuery);
  });
  app.use("/api", router);
  app.use((error, req, res, next) => {
    res.status(error.status || 500).json({ error: error.code });
  });

  const sensitiveValue = "must-never-appear-in-logs";
  const originalWarn = console.warn;
  const logArguments = [];
  console.warn = (...args) => logArguments.push(args.join(" "));

  try {
    await request(app)
      .get(`/api/products?page=invalid&privateField=${sensitiveValue}`)
      .expect(400);
  } finally {
    console.warn = originalWarn;
  }

  const output = logArguments.join("\n");
  assert.match(output, /\[SmartStock Query Debug\]/);
  assert.match(output, /privateField/);
  assert.match(output, /invalid_type|invalid_value|unrecognized_keys/);
  assert.doesNotMatch(output, new RegExp(sensitiveValue));
});
