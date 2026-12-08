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
    restoreApiPath(req);
    next();
  });

  for (const testCase of queryCases) {
    app.get(
      testCase.path,
      validateQuery(testCase.schema),
      (req, res) => res.json(req.validatedQuery)
    );
  }

  for (const testCase of queryCases) {
    const rewrittenQuery = new URLSearchParams({
      __smartstock_api_path: testCase.path,
    });
    const incomingQuery = new URLSearchParams(testCase.query);
    for (const [key, value] of incomingQuery) {
      rewrittenQuery.append(key, value);
    }

    const response = await request(app)
      .get(`/api/index?${rewrittenQuery.toString()}`)
      .expect(200);
    assert.deepEqual(response.body, testCase.expected);
    assert.equal(
      Object.hasOwn(response.body, "__smartstock_api_path"),
      false
    );
  }

  const duplicatePage = new URLSearchParams({
    __smartstock_api_path: "/api/products",
    page: "1",
    limit: "10",
    search: "",
  });
  duplicatePage.append("page", "2");
  await request(app)
    .get(`/api/index?${duplicatePage.toString()}`)
    .expect(400);

  const unknownParameter = new URLSearchParams({
    __smartstock_api_path: "/api/products",
    page: "1",
    unexpected: "value",
  });
  await request(app)
    .get(`/api/index?${unknownParameter.toString()}`)
    .expect(400);
});

test("Vercel API path restoration rejects duplicate internal path parameters", () => {
  const req = {
    url: "/api/index?__smartstock_api_path=%2Fapi%2Fproducts&__smartstock_api_path=%2Fapi%2Finventory&page=1",
  };
  assert.equal(restoreApiPath(req), false);
  assert.equal(req.url.includes("__smartstock_api_path"), true);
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
