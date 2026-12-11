import { api } from "./api";

export async function fetchPurchaseOrders(params) {
  const { data } = await api.get("/purchase-orders", { params });
  return data;
}

export async function fetchPurchaseOrder(purchaseOrderId) {
  const { data } = await api.get(`/purchase-orders/${purchaseOrderId}`);
  return data.purchaseOrder;
}

export async function savePurchaseOrder(
  purchaseOrderId,
  payload,
  idempotencyKey,
  sessionLifecycleEpoch
) {
  const requestConfig = {
    _requiredSessionLifecycleEpoch: sessionLifecycleEpoch,
  };
  const { data } = purchaseOrderId
    ? await api.patch(`/purchase-orders/${purchaseOrderId}`, payload, requestConfig)
    : await api.post(
      "/purchase-orders",
      { ...payload, idempotencyKey },
      requestConfig
    );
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
