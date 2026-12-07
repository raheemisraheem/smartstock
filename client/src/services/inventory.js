import { api } from "./api";

export async function fetchProducts(params) {
  const { data } = await api.get("/products", { params });
  return data;
}

export async function fetchProduct(id) {
  const { data } = await api.get(`/products/${id}`);
  return data;
}

export async function saveProduct(productId, payload) {
  const { data } = productId
    ? await api.patch(`/products/${productId}`, payload)
    : await api.post("/products", payload);
  return data.product;
}

export async function archiveProduct(productId) {
  const { data } = await api.delete(`/products/${productId}`);
  return data.product;
}

export async function fetchCategories() {
  const { data } = await api.get("/categories");
  return data.categories;
}

export async function saveCategory(categoryId, payload) {
  const { data } = categoryId
    ? await api.patch(`/categories/${categoryId}`, payload)
    : await api.post("/categories", payload);
  return data.category;
}

export async function archiveCategory(categoryId) {
  const { data } = await api.delete(`/categories/${categoryId}`);
  return data.category;
}

export async function fetchVariants(productId) {
  const { data } = await api.get(`/products/${productId}/variants`);
  return data.variants;
}

export async function saveVariant(productId, variantId, payload) {
  const { data } = variantId
    ? await api.patch(`/products/${productId}/variants/${variantId}`, payload)
    : await api.post(`/products/${productId}/variants`, payload);
  return data.variant;
}

export async function archiveVariant(productId, variantId) {
  const { data } = await api.delete(`/products/${productId}/variants/${variantId}`);
  return data.variant;
}

export async function fetchLocations(includeInactive = false) {
  const { data } = await api.get("/locations", {
    params: includeInactive ? { includeInactive: "true" } : undefined,
  });
  return data;
}

export async function saveLocation(locationId, payload) {
  const { data } = locationId
    ? await api.patch(`/locations/${locationId}`, payload)
    : await api.post("/locations", payload);
  return data;
}

export async function fetchInventory(params) {
  const { data } = await api.get("/inventory", { params });
  return data;
}

export async function fetchDashboardSummary() {
  const { data } = await api.get("/dashboard/summary");
  return data.summary;
}

export async function fetchStockMovements(params) {
  const { data } = await api.get("/stock/movements", { params });
  return data;
}

export async function createStockMovement(operation, payload) {
  const { data } = await api.post(`/stock/${operation}`, payload);
  return data;
}

export function formatRupees(paise) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format(paise / 100);
}

export function rupeesToPaise(value) {
  const normalized = String(value).trim();
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(normalized);
  if (!match) throw new Error("Enter a valid rupee amount with up to 2 decimal places");
  const paise = BigInt(match[1]) * 100n + BigInt((match[2] || "").padEnd(2, "0") || "0");
  if (paise > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error("Amount is too large");
  }
  return Number(paise);
}

export function getInventoryError(error, fallback) {
  return error.response?.data?.error?.message || fallback;
}
