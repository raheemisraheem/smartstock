export const INVENTORY_PLANS = Object.freeze({
  free: Object.freeze({ products: 50, locations: 1, suppliers: 5, purchaseOrders: false }),
  pro: Object.freeze({ products: 1000, locations: 1, suppliers: null, purchaseOrders: true }),
  business: Object.freeze({ products: 10000, locations: 5, suppliers: null, purchaseOrders: true }),
});

export function getInventoryLimits(plan) {
  return INVENTORY_PLANS[plan] || INVENTORY_PLANS.free;
}
