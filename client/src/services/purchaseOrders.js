import { api } from "./api";

export async function fetchPurchaseOrders(params) {
  const { data } = await api.get("/purchase-orders", { params });
  return data;
}

export async function fetchPurchaseOrder(purchaseOrderId) {
  const { data } = await api.get(`/purchase-orders/${purchaseOrderId}`);
  return data.purchaseOrder;
}

export async function savePurchaseOrder(purchaseOrderId, payload) {
  const { data } = purchaseOrderId
    ? await api.patch(`/purchase-orders/${purchaseOrderId}`, payload)
    : await api.post("/purchase-orders", payload);
  return data.purchaseOrder;
}

export async function markPurchaseOrderSent(purchaseOrderId) {
  const { data } = await api.post(`/purchase-orders/${purchaseOrderId}/send`);
  return data.purchaseOrder;
}

export async function cancelPurchaseOrder(purchaseOrderId) {
  const { data } = await api.post(`/purchase-orders/${purchaseOrderId}/cancel`);
  return data.purchaseOrder;
}

export async function receivePurchaseOrder(purchaseOrderId, payload) {
  const { data } = await api.post(
    `/purchase-orders/${purchaseOrderId}/receive`,
    payload
  );
  return data;
}
