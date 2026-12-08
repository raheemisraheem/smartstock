import { api } from "./api";

export async function fetchSuppliers(params) {
  const { data } = await api.get("/suppliers", { params });
  return data;
}

export async function fetchSupplier(supplierId) {
  const { data } = await api.get(`/suppliers/${supplierId}`);
  return data.supplier;
}

export async function saveSupplier(supplierId, payload) {
  const { data } = supplierId
    ? await api.patch(`/suppliers/${supplierId}`, payload)
    : await api.post("/suppliers", payload);
  return data.supplier;
}

export async function archiveSupplier(supplierId) {
  const { data } = await api.delete(`/suppliers/${supplierId}`);
  return data.supplier;
}
