import { useEffect, useRef, useState } from "react";
import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ClipboardList,
  Eye,
  Minus,
  Plus,
  Send,
  ShoppingCart,
  Undo2,
} from "lucide-react";
import {
  Button,
  ConfirmationDialog,
  DataTable,
  EmptyState,
  ErrorState,
  Modal,
  PageHeader,
  SelectInput,
  Skeleton,
  StatusBadge,
  TextInput,
} from "../components/ui";
import { useAuth } from "../contexts/useAuth";
import { useToast } from "../contexts/useToast";
import {
  fetchLocations,
  fetchProduct,
  fetchProducts,
  fetchVariants,
  formatRupees,
  getInventoryError,
  rupeesToPaise,
} from "../services/inventory";
import { fetchSuppliers } from "../services/suppliers";
import {
  cancelPurchaseOrder,
  fetchPurchaseOrder,
  fetchPurchaseOrders,
  markPurchaseOrderSent,
  receivePurchaseOrder,
  savePurchaseOrder,
} from "../services/purchaseOrders";
import {
  assertSessionLifecycle,
  getSessionLifecycleEpoch,
} from "../services/api";

const pageSize = 10;
const safeIntegerMaximum = BigInt(Number.MAX_SAFE_INTEGER);
const statusLabels = {
  draft: "Draft",
  sent: "Sent",
  partially_received: "Partially received",
  received: "Received",
  cancelled: "Cancelled",
};
const statusTones = {
  draft: "neutral",
  sent: "warning",
  partially_received: "warning",
  received: "success",
  cancelled: "error",
};
const statusOptions = [
  { value: "", label: "All statuses" },
  ...Object.entries(statusLabels).map(([value, label]) => ({ value, label })),
];
const dateFormat = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium" });
const definitiveCreateRejectionCodes = new Set([
  "INVALID_JSON",
  "VALIDATION_ERROR",
  "VARIANT_REQUIRED",
  "VARIANT_NOT_ALLOWED",
  "PURCHASE_ORDER_TOTAL_TOO_LARGE",
]);

function createUuid() {
  if (!globalThis.crypto?.randomUUID) {
    throw new Error("Secure UUID generation is not available in this browser");
  }
  return globalThis.crypto.randomUUID();
}

function newDraftLine() {
  return {
    key: createUuid(),
    productId: "",
    productSearch: "",
    variantId: "",
    qtyOrdered: "1",
    unitCost: "",
  };
}

function newDraftForm() {
  return {
    supplierId: "",
    locationId: "",
    items: [newDraftLine()],
  };
}

function draftFormFromPayload(payload) {
  return {
    supplierId: payload.supplierId,
    locationId: payload.locationId,
    items: payload.items.map((item) => ({
      ...newDraftLine(),
      productId: item.productId,
      variantId: item.variantId || "",
      qtyOrdered: String(item.qtyOrdered),
      unitCost: priceInput(item.unitCost),
    })),
  };
}

function priceInput(paise) {
  if (paise == null) return "";
  const amount = BigInt(paise);
  return `${amount / 100n}.${String(amount % 100n).padStart(2, "0")}`;
}

function draftTotal(items) {
  try {
    let total = 0n;
    for (const item of items) {
      const quantity = Number(item.qtyOrdered);
      if (
        !item.productId ||
        !item.qtyOrdered.trim() ||
        !Number.isSafeInteger(quantity) ||
        quantity < 1 ||
        !item.unitCost.trim()
      ) {
        return null;
      }
      total += BigInt(quantity) * BigInt(rupeesToPaise(item.unitCost));
    }
    return total <= safeIntegerMaximum ? Number(total) : null;
  } catch {
    return null;
  }
}

function variantDescription(variant) {
  if (!variant) return "Standard product";
  const attributes = Object.entries(variant.attributes || {})
    .map(([key, value]) => `${key}: ${value}`)
    .join(" · ");
  return attributes || variant.sku || "Variant";
}

function remainingQuantity(item) {
  return item.qtyOrdered - item.qtyReceived;
}

function orderSupplierName(purchaseOrder, supplierById) {
  return supplierById.get(purchaseOrder.supplierId)?.name
    || `Supplier ${purchaseOrder.supplierId.slice(0, 8)}`;
}

function orderLocationName(purchaseOrder, locationById) {
  return locationById.get(purchaseOrder.locationId)?.name
    || `Location ${purchaseOrder.locationId.slice(0, 8)}`;
}

function isDefinitiveCreateRejection(error) {
  const status = error.response?.status;
  const code = error.response?.data?.error?.code;
  return (
    (status === 400 && definitiveCreateRejectionCodes.has(code))
    || (status === 404 && code === "NOT_FOUND")
  );
}

export function PurchaseOrdersPage() {
  const {
    activeOrganizationId,
    isSwitchingOrganization,
    organizations,
    purchaseOrderCreateAttempts: createAttempts,
    setPurchaseOrderCreateAttempts: setCreateAttempts,
    purchaseOrderReceiptAttempts: receiptAttempts,
    role,
    setPurchaseOrderReceiptAttempts: setReceiptAttempts,
    user,
  } = useAuth();
  const { notify } = useToast();
  const queryClient = useQueryClient();
  const activeOrganization = organizations.find(
    (organization) => organization.id === activeOrganizationId
  );
  const canManage = role === "owner" || role === "manager";
  const canViewCosts = canManage && !isSwitchingOrganization;
  const canWrite = canManage
    && !isSwitchingOrganization
    && ["pro", "business"].includes(activeOrganization?.plan);
  const [filters, setFilters] = useState({ search: "", status: "", page: 1 });
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingPurchaseOrderId, setEditingPurchaseOrderId] = useState(null);
  const [draftForm, setDraftForm] = useState(newDraftForm);
  const [detailId, setDetailId] = useState(null);
  const [confirmAction, setConfirmAction] = useState(null);
  const [receiveOrder, setReceiveOrder] = useState(null);
  const [receiveQuantities, setReceiveQuantities] = useState({});
  const [receiveValidationError, setReceiveValidationError] = useState("");
  const [confirmAbandonCreate, setConfirmAbandonCreate] = useState(false);
  const saveLock = useRef(false);
  const receiveLock = useRef(false);

  const purchaseOrdersQuery = useQuery({
    queryKey: ["purchase-orders", activeOrganizationId, user?.id, role, filters],
    queryFn: () => fetchPurchaseOrders({
      page: filters.page,
      limit: pageSize,
      search: filters.search.trim(),
      ...(filters.status ? { status: filters.status } : {}),
    }),
    enabled: Boolean(activeOrganizationId && !isSwitchingOrganization),
  });
  const suppliersQuery = useQuery({
    queryKey: ["purchase-order-suppliers", activeOrganizationId],
    queryFn: () => fetchSuppliers({ page: 1, limit: 100 }),
    enabled: Boolean(activeOrganizationId && !isSwitchingOrganization),
  });
  const locationsQuery = useQuery({
    queryKey: ["purchase-order-locations", activeOrganizationId],
    queryFn: () => fetchLocations(),
    enabled: Boolean(activeOrganizationId && !isSwitchingOrganization),
  });
  const detailQuery = useQuery({
    queryKey: ["purchase-order", activeOrganizationId, user?.id, role, detailId],
    queryFn: () => fetchPurchaseOrder(detailId),
    enabled: Boolean(activeOrganizationId && detailId && !isSwitchingOrganization),
  });
  const detailItems = detailQuery.data?.items || [];
  const detailProductsQueries = useQueries({
    queries: detailItems.map((item) => ({
      queryKey: ["product", activeOrganizationId, user?.id, role, item.productId],
      queryFn: () => fetchProduct(item.productId),
      enabled: Boolean(activeOrganizationId && detailId && !isSwitchingOrganization),
    })),
  });

  const productSearchQueries = useQueries({
    queries: draftForm.items.map((item) => ({
      queryKey: ["purchase-order-product-search", activeOrganizationId, item.productSearch],
      queryFn: () => fetchProducts({
        page: 1,
        limit: 100,
        search: item.productSearch.trim(),
      }),
      enabled: Boolean(activeOrganizationId && editorOpen && !isSwitchingOrganization),
    })),
  });
  const selectedProductQueries = useQueries({
    queries: draftForm.items.map((item) => ({
      queryKey: ["product", activeOrganizationId, user?.id, role, item.productId],
      queryFn: () => fetchProduct(item.productId),
      enabled: Boolean(
        activeOrganizationId && editorOpen && item.productId && !isSwitchingOrganization
      ),
    })),
  });
  const variantQueries = useQueries({
    queries: draftForm.items.map((item, index) => ({
      queryKey: ["variants", activeOrganizationId, user?.id, role, item.productId],
      queryFn: () => fetchVariants(item.productId),
      enabled: Boolean(
        editorOpen
        && activeOrganizationId
        && !isSwitchingOrganization
        && item.productId
        && selectedProductQueries[index]?.data?.product?.hasVariants
      ),
    })),
  });

  const invalidateAffectedData = (organizationId = activeOrganizationId) => {
    queryClient.invalidateQueries({ queryKey: ["purchase-orders", organizationId] });
    queryClient.invalidateQueries({ queryKey: ["purchase-order", organizationId] });
    queryClient.invalidateQueries({ queryKey: ["inventory", organizationId] });
    queryClient.invalidateQueries({ queryKey: ["dashboard-summary", organizationId] });
    queryClient.invalidateQueries({ queryKey: ["dashboard-low-stock", organizationId] });
    queryClient.invalidateQueries({ queryKey: ["stock-movements", organizationId] });
  };

  const saveMutation = useMutation({
    mutationFn: async (variables) => {
      assertSessionLifecycle(variables.sessionLifecycleEpoch);
      if (variables.idempotencyKey) {
        setCreateAttempts((current) => {
          const currentAttempt = current[variables.organizationId];
          if (currentAttempt?.idempotencyKey !== variables.idempotencyKey) return current;
          return {
            ...current,
            [variables.organizationId]: {
              ...currentAttempt,
              hasUncertainSubmission: true,
              planBlocked: false,
            },
          };
        });
      }
      const purchaseOrder = await savePurchaseOrder(
        variables.id,
        variables.payload,
        variables.idempotencyKey,
        variables.sessionLifecycleEpoch
      );
      if (!purchaseOrder?.id) {
        const error = new Error("Purchase order response could not be confirmed");
        error.code = "UNCERTAIN_PURCHASE_ORDER_RESPONSE";
        throw error;
      }
      return purchaseOrder;
    },
    onSuccess: (_, variables) => {
      if (!isCurrentSaveMutation(variables)) return;
      notify(variables.id ? "Purchase order updated" : "Purchase order created");
      if (variables.idempotencyKey) {
        setCreateAttempts((current) => {
          const currentAttempt = current[variables.organizationId];
          if (currentAttempt?.idempotencyKey !== variables.idempotencyKey) return current;
          const next = { ...current };
          delete next[variables.organizationId];
          return next;
        });
      }
      setEditorOpen(false);
      setEditingPurchaseOrderId(null);
      setDraftForm(newDraftForm());
      invalidateAffectedData(variables.organizationId);
    },
    onError: (error, variables) => {
      if (!isCurrentSaveMutation(variables)) return;
      const code = error.response?.data?.error?.code;
      if (variables.idempotencyKey && code === "IDEMPOTENCY_KEY_REUSED") {
        updateCreateAttempt(variables, {
          keyConflict: true,
          canEditAfterRejection: false,
          hasUncertainSubmission: variables.hasPriorUncertainSubmission,
        });
        notify(
          "This key is already associated with a different purchase order. The saved request is unchanged; abandon it only to start a new order.",
          "error"
        );
        return;
      }
      if (variables.idempotencyKey && code === "PLAN_FEATURE_RESTRICTED") {
        updateCreateAttempt(variables, {
          planBlocked: true,
          canEditAfterRejection: false,
          hasUncertainSubmission: variables.hasPriorUncertainSubmission,
        });
      } else if (variables.idempotencyKey && isDefinitiveCreateRejection(error)) {
        const canCorrect = !variables.hasPriorUncertainSubmission;
        updateCreateAttempt(variables, {
          canEditAfterRejection: canCorrect,
          keyConflict: false,
          planBlocked: false,
          hasUncertainSubmission: variables.hasPriorUncertainSubmission,
        });
        if (!canCorrect) {
          notify(
            "The retry was rejected, but an earlier submission may have succeeded. The saved payload remains locked; retry it unchanged or explicitly abandon it.",
            "error"
          );
          return;
        }
      } else if (variables.idempotencyKey) {
        updateCreateAttempt(variables, {
          canEditAfterRejection: false,
          hasUncertainSubmission: true,
          planBlocked: false,
        });
      }
      notify(getInventoryError(error, "Could not save purchase order"), "error");
    },
    onSettled: (...args) => {
      const variables = args[2];
      if (saveLock.current === variables) saveLock.current = false;
    },
  });
  const actionMutation = useMutation({
    mutationFn: ({ action, purchaseOrder }) => (
      action === "send"
        ? markPurchaseOrderSent(purchaseOrder.id)
        : cancelPurchaseOrder(purchaseOrder.id)
    ),
    onSuccess: (_, variables) => {
      notify(variables.action === "send" ? "Purchase order marked as sent" : "Purchase order cancelled");
      setConfirmAction(null);
      invalidateAffectedData();
    },
    onError: (error) => notify(getInventoryError(error, "Could not update purchase order"), "error"),
  });
  const receiveMutation = useMutation({
    mutationFn: ({ id, payload }) => receivePurchaseOrder(id, payload),
    onSuccess: (result, variables) => {
      notify(result.idempotent ? "Original receipt returned" : "Purchase order received");
      setReceiptAttempts((current) => {
        const next = { ...current };
        delete next[variables.id];
        return next;
      });
      setReceiveOrder(null);
      setReceiveValidationError("");
      invalidateAffectedData();
    },
    onError: (error) => {
      notify(getInventoryError(error, "Could not record receipt. Retry to safely check the same request."), "error");
    },
    onSettled: () => {
      receiveLock.current = false;
    },
  });

  const orders = purchaseOrdersQuery.data?.purchaseOrders || [];
  const pagination = purchaseOrdersQuery.data?.pagination;
  const suppliers = suppliersQuery.data?.suppliers || [];
  const locations = locationsQuery.data?.locations || [];
  const supplierById = new Map(suppliers.map((supplier) => [supplier.id, supplier]));
  const locationById = new Map(locations.map((location) => [location.id, location]));
  const currentDraftTotal = canViewCosts ? draftTotal(draftForm.items) : null;
  const savedCreateAttempt = activeOrganizationId
    ? createAttempts[activeOrganizationId]
    : null;
  const createAttempt = editingPurchaseOrderId ? null : savedCreateAttempt;
  const isCreateRetryLocked = !editingPurchaseOrderId
    && Boolean(createAttempt)
    && !createAttempt.canEditAfterRejection;
  const canReplayCreateAttempt = canManage
    && !editingPurchaseOrderId
    && !isSwitchingOrganization
    && Boolean(createAttempt)
    && !createAttempt.canEditAfterRejection
    && (!createAttempt.planBlocked || canWrite)
    && !createAttempt.keyConflict;
  const canAccessCreateAttempt = canManage
    && !isSwitchingOrganization
    && Boolean(savedCreateAttempt);
  const receiveAttempt = receiveOrder ? receiptAttempts[receiveOrder.id] : null;

  useEffect(() => {
    if (
      !activeOrganizationId
      || !editorOpen
      || editingPurchaseOrderId
      || !createAttempt?.canEditAfterRejection
    ) return;
    setCreateAttempts((current) => {
      const currentAttempt = current[activeOrganizationId];
      if (
        currentAttempt?.idempotencyKey !== createAttempt.idempotencyKey
        || currentAttempt.correctionDraft === draftForm
      ) return current;
      return {
        ...current,
        [activeOrganizationId]: {
          ...currentAttempt,
          correctionDraft: draftForm,
        },
      };
    });
  }, [
    activeOrganizationId,
    createAttempt,
    draftForm,
    editorOpen,
    editingPurchaseOrderId,
    setCreateAttempts,
  ]);

  function isCurrentSaveMutation(variables) {
    return (
      variables.sessionLifecycleEpoch === getSessionLifecycleEpoch()
      && variables.organizationId === activeOrganizationId
      && variables.userId === user?.id
      && !isSwitchingOrganization
    );
  }

  function updateCreateAttempt(variables, updates) {
    setCreateAttempts((current) => {
      const currentAttempt = current[variables.organizationId];
      if (currentAttempt?.idempotencyKey !== variables.idempotencyKey) return current;
      return {
        ...current,
        [variables.organizationId]: { ...currentAttempt, ...updates },
      };
    });
  }

  function updateFilter(field, value) {
    setFilters((current) => ({ ...current, [field]: value, page: 1 }));
  }

  function openEditor(purchaseOrder = null) {
    setDetailId(null);
    setEditingPurchaseOrderId(purchaseOrder?.id || null);
    setDraftForm(purchaseOrder
      ? {
          supplierId: purchaseOrder.supplierId,
          locationId: purchaseOrder.locationId,
          items: purchaseOrder.items.map((item) => ({
            ...newDraftLine(),
            productId: item.productId,
            variantId: item.variantId || "",
            qtyOrdered: String(item.qtyOrdered),
            unitCost: priceInput(item.unitCost),
          })),
        }
        : savedCreateAttempt
          ? savedCreateAttempt.correctionDraft || draftFormFromPayload(savedCreateAttempt.payload)
        : newDraftForm());
    setEditorOpen(true);
  }

  function updateDraftField(field, value) {
    setDraftForm((current) => ({ ...current, [field]: value }));
  }

  function updateDraftLine(lineKey, field, value) {
    setDraftForm((current) => ({
      ...current,
      items: current.items.map((item) => item.key === lineKey
        ? {
            ...item,
            [field]: value,
            ...(field === "productSearch"
              ? { productId: "", variantId: "" }
              : {}),
            ...(field === "productId" ? { variantId: "", productSearch: "" } : {}),
          }
        : item),
    }));
  }

  function submitDraft(event) {
    event.preventDefault();
    const retryingSavedAttempt = !editingPurchaseOrderId
      && createAttempt
      && !createAttempt.canEditAfterRejection;
    if (
      (!canWrite && !(retryingSavedAttempt && canReplayCreateAttempt))
      || isSwitchingOrganization
      || saveMutation.isPending
      || saveLock.current
    ) return;
    if (retryingSavedAttempt) {
      if (createAttempt.keyConflict) return;
      const variables = {
        id: null,
        organizationId: activeOrganizationId,
        userId: user?.id,
        sessionLifecycleEpoch: getSessionLifecycleEpoch(),
        hasPriorUncertainSubmission: createAttempt.hasUncertainSubmission === true,
        payload: createAttempt.payload,
        idempotencyKey: createAttempt.idempotencyKey,
      };
      saveLock.current = variables;
      saveMutation.mutate(variables);
      return;
    }
    if (!canWrite) return;
    if (!draftForm.supplierId || !draftForm.locationId) {
      notify("Choose a supplier and location", "error");
      return;
    }
    try {
      const items = draftForm.items.map((item, index) => {
        const quantity = Number(item.qtyOrdered);
        const product = selectedProductQueries[index]?.data?.product;
        if (!item.productId || !product) {
          throw new Error("Choose an active product for every line item");
        }
        if (!Number.isSafeInteger(quantity) || quantity <= 0) {
          throw new Error("Each ordered quantity must be a positive whole number");
        }
        if (product.hasVariants && !item.variantId) {
          throw new Error(`Select a variant for ${product.name}`);
        }
        return {
          productId: item.productId,
          variantId: item.variantId || null,
          qtyOrdered: quantity,
          unitCost: rupeesToPaise(item.unitCost),
        };
      });
      if (!items.length || items.length > 100) {
        throw new Error("Purchase orders must have between 1 and 100 line items");
      }
      const total = items.reduce(
        (sum, item) => sum + BigInt(item.qtyOrdered) * BigInt(item.unitCost),
        0n
      );
      if (total > safeIntegerMaximum) {
        throw new Error("Purchase order total exceeds the supported integer range");
      }
      const payload = {
        supplierId: draftForm.supplierId,
        locationId: draftForm.locationId,
        items,
      };
      const idempotencyKey = editingPurchaseOrderId
        ? undefined
        : createAttempt?.idempotencyKey || createUuid();
      if (idempotencyKey) {
        const updates = {
          idempotencyKey,
          payload,
          canEditAfterRejection: false,
          hasUncertainSubmission: createAttempt?.hasUncertainSubmission === true,
          planBlocked: false,
        };
        setCreateAttempts((current) => {
          const currentAttempt = current[activeOrganizationId];
          if (
            currentAttempt
            && currentAttempt.idempotencyKey !== idempotencyKey
          ) return current;
          return {
            ...current,
            [activeOrganizationId]: updates,
          };
        });
      }
      const variables = {
        id: editingPurchaseOrderId,
        organizationId: activeOrganizationId,
        userId: user?.id,
        sessionLifecycleEpoch: getSessionLifecycleEpoch(),
        hasPriorUncertainSubmission: createAttempt?.hasUncertainSubmission === true,
        payload,
        ...(idempotencyKey ? { idempotencyKey } : {}),
      };
      saveLock.current = variables;
      saveMutation.mutate(variables);
    } catch (error) {
      notify(error.message || "Review the purchase order details", "error");
    }
  }

  function requestOrderAction(action, purchaseOrder) {
    setDetailId(null);
    setConfirmAction({ action, purchaseOrder });
  }

  function openReceiveModal(purchaseOrder) {
    const savedAttempt = receiptAttempts[purchaseOrder.id];
    receiveMutation.reset();
    setDetailId(null);
    setReceiveOrder(purchaseOrder);
    setReceiveQuantities(savedAttempt
      ? Object.fromEntries(savedAttempt.items.map((item) => [item.itemId, String(item.quantity)]))
      : {});
    setReceiveValidationError("");
  }

  function updateReceiveQuantity(itemId, value) {
    receiveMutation.reset();
    setReceiveQuantities((current) => ({ ...current, [itemId]: value }));
    setReceiveValidationError("");
    if (receiveOrder && receiptAttempts[receiveOrder.id]) {
      setReceiptAttempts((current) => {
        const next = { ...current };
        delete next[receiveOrder.id];
        return next;
      });
    }
  }

  function submitReceipt(event) {
    event.preventDefault();
    if (
      !receiveOrder
      || isSwitchingOrganization
      || receiveMutation.isPending
      || receiveLock.current
    ) return;
    let payload = receiptAttempts[receiveOrder.id];
    if (!payload) {
      const items = [];
      for (const item of receiveOrder.items) {
        const rawQuantity = receiveQuantities[item.id]?.trim();
        if (!rawQuantity) continue;
        const quantity = Number(rawQuantity);
        const remaining = remainingQuantity(item);
        if (!Number.isSafeInteger(quantity) || quantity <= 0 || quantity > remaining) {
          setReceiveValidationError(
            `Enter a positive whole number no greater than the remaining quantity (${remaining}).`
          );
          return;
        }
        items.push({ itemId: item.id, quantity });
      }
      if (!items.length) {
        setReceiveValidationError("Enter a quantity for at least one line item.");
        return;
      }
      try {
        payload = { idempotencyKey: createUuid(), items };
      } catch (error) {
        setReceiveValidationError(error.message);
        return;
      }
      setReceiptAttempts((current) => ({ ...current, [receiveOrder.id]: payload }));
    }

    receiveLock.current = true;
    receiveMutation.mutate({ id: receiveOrder.id, payload });
  }

  const columns = [
    {
      key: "poNumber",
      header: "Purchase order",
      render: (purchaseOrder) => (
        <button
          type="button"
          className="table-primary-link"
          onClick={() => setDetailId(purchaseOrder.id)}
        >
          <strong>{purchaseOrder.poNumber}</strong>
          <small>{dateFormat.format(new Date(purchaseOrder.createdAt))}</small>
        </button>
      ),
    },
    {
      key: "supplier",
      header: "Supplier",
      render: (purchaseOrder) => orderSupplierName(purchaseOrder, supplierById),
    },
    {
      key: "location",
      header: "Location",
      render: (purchaseOrder) => orderLocationName(purchaseOrder, locationById),
    },
    {
      key: "items",
      header: "Items",
      render: (purchaseOrder) => purchaseOrder.items.length,
    },
    ...(canViewCosts ? [{
      key: "totalCost",
      header: "Total",
      render: (purchaseOrder) => formatRupees(purchaseOrder.totalCost),
    }] : []),
    {
      key: "status",
      header: "Status",
      render: (purchaseOrder) => (
        <StatusBadge status={statusTones[purchaseOrder.status]}>
          {statusLabels[purchaseOrder.status] || purchaseOrder.status}
        </StatusBadge>
      ),
    },
    {
      key: "actions",
      header: "Details",
      render: (purchaseOrder) => (
        <Button
          type="button"
          variant="secondary"
          onClick={() => setDetailId(purchaseOrder.id)}
          aria-label={`View purchase order ${purchaseOrder.poNumber}`}
        >
          <Eye size={15} /> View
        </Button>
      ),
    },
  ];

  const detailProductByItemId = new Map(
    detailItems.map((item, index) => [item.id, detailProductsQueries[index]?.data])
  );
  const detailColumns = [
    {
      key: "product",
      header: "Product",
      render: (item) => {
        const productDetails = detailProductByItemId.get(item.id);
        const product = productDetails?.product;
        const variant = productDetails?.variants?.find(
          (entry) => entry.id === item.variantId
        );
        return (
          <span className="po-product">
            <strong>{product?.name || `Product ${item.productId.slice(0, 8)}`}</strong>
            <small>{variant ? variantDescription(variant) : product?.sku || "—"}</small>
          </span>
        );
      },
    },
    {
      key: "qtyOrdered",
      header: "Ordered",
      render: (item) => item.qtyOrdered,
    },
    {
      key: "qtyReceived",
      header: "Received",
      render: (item) => item.qtyReceived,
    },
    {
      key: "remaining",
      header: "Remaining",
      render: (item) => <strong>{remainingQuantity(item)}</strong>,
    },
    ...(canViewCosts ? [
      {
        key: "unitCost",
        header: "Unit cost",
        render: (item) => formatRupees(item.unitCost),
      },
      {
        key: "lineTotal",
        header: "Line total",
        render: (item) => formatRupees(item.qtyOrdered * item.unitCost),
      },
    ] : []),
  ];

  return (
    <>
      <PageHeader
        eyebrow="OPERATIONS"
        title="Purchase orders"
        description="Create orders, track deliveries, and record received stock."
        actions={canAccessCreateAttempt ? (
          <Button type="button" onClick={() => openEditor()}>
            {canReplayCreateAttempt ? "Retry pending creation" : "Resolve saved attempt"}
          </Button>
        ) : canWrite ? (
          <Button type="button" onClick={() => openEditor()}>
            <Plus size={16} /> Create purchase order
          </Button>
        ) : null}
      />

      {canManage && !canWrite ? (
        <div className="po-plan-note" role="status">
          Purchase orders are read-only on the Free plan. Pro or Business is required to create, edit, send, cancel, or receive orders.
        </div>
      ) : null}

      <section className="inventory-toolbar po-toolbar" aria-label="Purchase order filters">
        <TextInput
          id="purchase-order-search"
          label="Search purchase orders"
          placeholder="PO number or supplier"
          value={filters.search}
          onChange={(event) => updateFilter("search", event.target.value)}
        />
        <SelectInput
          id="purchase-order-status"
          label="Status"
          options={statusOptions}
          value={filters.status}
          onChange={(event) => updateFilter("status", event.target.value)}
        />
      </section>

      {purchaseOrdersQuery.isError ? (
        <ErrorState
          message={getInventoryError(purchaseOrdersQuery.error, "Purchase orders could not be loaded")}
          onRetry={() => purchaseOrdersQuery.refetch()}
        />
      ) : purchaseOrdersQuery.isPending ? (
        <div className="inventory-loading" aria-label="Loading purchase orders">
          {Array.from({ length: 5 }, (_, index) => (
            <Skeleton key={index} width="100%" height={42} />
          ))}
        </div>
      ) : orders.length ? (
        <>
          <DataTable columns={columns} rows={orders} rowKey="id" />
          <div className="inventory-pagination">
            <span>
              Page {pagination.page} of {Math.max(pagination.totalPages, 1)} · {pagination.total} purchase orders
            </span>
            <div className="table-actions">
              <Button
                type="button"
                variant="secondary"
                disabled={filters.page <= 1}
                onClick={() => setFilters((current) => ({ ...current, page: current.page - 1 }))}
              >
                Previous
              </Button>
              <Button
                type="button"
                variant="secondary"
                disabled={filters.page >= pagination.totalPages}
                onClick={() => setFilters((current) => ({ ...current, page: current.page + 1 }))}
              >
                Next
              </Button>
            </div>
          </div>
        </>
      ) : (
        <div className="inventory-empty">
          <EmptyState
            icon={filters.search || filters.status ? ClipboardList : ShoppingCart}
            title={filters.search || filters.status ? "No matching purchase orders" : "No purchase orders yet"}
            description={filters.search || filters.status
              ? "Try changing or clearing the search or status filter."
              : "Purchase orders will appear here when they are created."}
            action={(canWrite || canAccessCreateAttempt) && !filters.search && !filters.status
              ? (
                <Button type="button" onClick={() => openEditor()}>
                  {canAccessCreateAttempt
                    ? canReplayCreateAttempt
                      ? "Retry pending creation"
                      : "Resolve saved attempt"
                    : canWrite
                    ? <><Plus size={16} /> Create purchase order</>
                    : null}
                </Button>
              )
              : null}
          />
        </div>
      )}

      <Modal
        open={editorOpen}
        title={editingPurchaseOrderId
          ? "Edit draft purchase order"
          : createAttempt
            ? "Retry purchase order creation"
            : "Create purchase order"}
        onClose={() => {
          if (!saveMutation.isPending) setEditorOpen(false);
        }}
      >
        {suppliersQuery.isError ? (
          <ErrorState
            message={getInventoryError(suppliersQuery.error, "Suppliers could not be loaded")}
            onRetry={() => suppliersQuery.refetch()}
          />
        ) : null}
        {locationsQuery.isError ? (
          <ErrorState
            message={getInventoryError(locationsQuery.error, "Locations could not be loaded")}
            onRetry={() => locationsQuery.refetch()}
          />
        ) : null}
        <form className="inventory-form po-form" onSubmit={submitDraft}>
          {isCreateRetryLocked ? (
            <p className="po-retry-note" role="status">
              {createAttempt.keyConflict
                ? "The server reports that this key belongs to a different order. The saved request is locked; abandon it only to start with a new key."
                : createAttempt.planBlocked && !canWrite
                  ? "The previous request was rejected by the plan restriction. Its payload is retained; upgrade the plan before retrying."
                  : createAttempt.planBlocked
                    ? "The plan now permits a retry. The saved request and key are unchanged."
                  : "A previous create request may have succeeded. Retry sends the saved order and key unchanged. Abandoning it may create a duplicate if the original request succeeded."}
            </p>
          ) : createAttempt?.canEditAfterRejection ? (
            <p className="po-retry-note" role="status">
              The server confirmed the previous request was rejected before creating an order. Correct the details and retry with the same key.
            </p>
          ) : null}
          <SelectInput
            id="purchase-order-supplier"
            label="Supplier"
            options={[
              { value: "", label: suppliersQuery.isPending ? "Loading suppliers…" : "Choose supplier" },
              ...suppliers.map((supplier) => ({ value: supplier.id, label: supplier.name })),
            ]}
            value={draftForm.supplierId}
            onChange={(event) => updateDraftField("supplierId", event.target.value)}
            disabled={suppliersQuery.isPending || suppliersQuery.isError || isCreateRetryLocked}
            required
          />
          <SelectInput
            id="purchase-order-location"
            label="Receiving location"
            options={[
              { value: "", label: locationsQuery.isPending ? "Loading locations…" : "Choose location" },
              ...locations.map((location) => ({ value: location.id, label: location.name })),
            ]}
            value={draftForm.locationId}
            onChange={(event) => updateDraftField("locationId", event.target.value)}
            disabled={locationsQuery.isPending || locationsQuery.isError || isCreateRetryLocked}
            required
          />

          <div className="po-lines">
            <div className="po-lines__heading">
              <div><strong>Line items</strong><span>Select products and set ordered quantities and unit costs.</span></div>
              <Button
                type="button"
                variant="secondary"
                disabled={draftForm.items.length >= 100 || isCreateRetryLocked}
                onClick={() => setDraftForm((current) => ({
                  ...current,
                  items: [...current.items, newDraftLine()],
                }))}
              >
                <Plus size={14} /> Add item
              </Button>
            </div>
            {draftForm.items.map((item, index) => {
              const searchProducts = productSearchQueries[index]?.data?.products || [];
              const selectedProductResult = selectedProductQueries[index]?.data;
              const selectedProduct = selectedProductResult?.product;
              const productOptions = new Map(
                searchProducts.map((product) => [product.id, product])
              );
              if (selectedProduct) productOptions.set(selectedProduct.id, selectedProduct);
              const variantOptions = variantQueries[index]?.data || [];
              const variantsPending = variantQueries[index]?.isPending;
              const variantsError = variantQueries[index]?.isError;
              return (
                <div className="po-line" key={item.key}>
                  <div className="po-line__top">
                    <strong>Item {index + 1}</strong>
                    <button
                      type="button"
                      className="po-line__remove"
                      disabled={draftForm.items.length <= 1 || isCreateRetryLocked}
                      onClick={() => setDraftForm((current) => ({
                        ...current,
                        items: current.items.filter((line) => line.key !== item.key),
                      }))}
                      aria-label={`Remove item ${index + 1}`}
                    >
                      <Minus size={15} />
                    </button>
                  </div>
                  <TextInput
                    id={`po-product-search-${item.key}`}
                    label="Find product"
                    placeholder="Search product name or SKU"
                    value={item.productSearch}
                    onChange={(event) => updateDraftLine(item.key, "productSearch", event.target.value)}
                    disabled={isCreateRetryLocked}
                  />
                  <SelectInput
                    id={`po-product-${item.key}`}
                    label="Product"
                    options={[
                      { value: "", label: productSearchQueries[index]?.isPending ? "Loading products…" : "Choose product" },
                      ...[...productOptions.values()].map((product) => ({
                        value: product.id,
                        label: `${product.name} · ${product.sku}`,
                      })),
                    ]}
                    value={item.productId}
                    onChange={(event) => updateDraftLine(item.key, "productId", event.target.value)}
                    disabled={productSearchQueries[index]?.isPending || isCreateRetryLocked}
                    required
                  />
                  {selectedProduct?.hasVariants ? (
                    <SelectInput
                      id={`po-variant-${item.key}`}
                      label="Variant"
                      options={[
                        { value: "", label: variantsPending ? "Loading variants…" : "Choose variant" },
                        ...variantOptions.map((variant) => ({
                          value: variant.id,
                          label: `${variantDescription(variant)} · ${variant.sku}`,
                        })),
                      ]}
                      value={item.variantId}
                      onChange={(event) => updateDraftLine(item.key, "variantId", event.target.value)}
                      disabled={variantsPending || variantsError || variantOptions.length === 0 || isCreateRetryLocked}
                      required
                    />
                  ) : (
                    <div className="po-line__variant-note">
                      {selectedProduct ? "Standard product; no variant required." : "Choose a product to select its variant."}
                    </div>
                  )}
                  {variantsError ? (
                    <p className="po-inline-error" role="alert">
                      {getInventoryError(variantQueries[index]?.error, "Variants could not be loaded")}
                    </p>
                  ) : null}
                  {productSearchQueries[index]?.isError || selectedProductQueries[index]?.isError ? (
                    <p className="po-inline-error" role="alert">
                      {getInventoryError(
                        productSearchQueries[index]?.error || selectedProductQueries[index]?.error,
                        "Product could not be loaded"
                      )}
                    </p>
                  ) : null}
                  <TextInput
                    id={`po-quantity-${item.key}`}
                    label="Quantity ordered"
                    type="number"
                    min="1"
                    step="1"
                    inputMode="numeric"
                    value={item.qtyOrdered}
                    onChange={(event) => updateDraftLine(item.key, "qtyOrdered", event.target.value)}
                    disabled={isCreateRetryLocked}
                    required
                  />
                  {canViewCosts ? (
                    <TextInput
                      id={`po-unit-cost-${item.key}`}
                      label="Unit cost (INR)"
                      type="text"
                      inputMode="decimal"
                      placeholder="0.00"
                      value={item.unitCost}
                      onChange={(event) => updateDraftLine(item.key, "unitCost", event.target.value)}
                      disabled={isCreateRetryLocked}
                      required
                    />
                  ) : null}
                </div>
              );
            })}
          </div>

          {canViewCosts ? (
            <div className="po-total">
              <span>Order total</span>
              <strong>{currentDraftTotal === null ? "Complete valid line items" : formatRupees(currentDraftTotal)}</strong>
            </div>
          ) : null}
          <div className="inventory-form-actions">
            {!editingPurchaseOrderId && createAttempt ? (
              <Button
                type="button"
                variant="secondary"
                disabled={saveMutation.isPending}
                onClick={() => setConfirmAbandonCreate(true)}
              >
                Abandon attempt
              </Button>
            ) : null}
            <Button
              type="button"
              variant="secondary"
              disabled={saveMutation.isPending}
              onClick={() => setEditorOpen(false)}
            >
              Close
            </Button>
            <Button
              type="submit"
              loading={saveMutation.isPending}
              disabled={
                (!canWrite && !canReplayCreateAttempt)
                || Boolean(createAttempt?.keyConflict && !createAttempt.canEditAfterRejection)
              }
            >
              {editingPurchaseOrderId
                ? "Save draft"
                : createAttempt?.canEditAfterRejection
                  ? "Correct and retry"
                  : createAttempt
                    ? "Retry create"
                  : "Create draft"}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(detailId)}
        title={detailQuery.data?.poNumber || "Purchase order details"}
        onClose={() => setDetailId(null)}
      >
        {detailQuery.isError ? (
          <ErrorState
            message={getInventoryError(detailQuery.error, "Purchase order could not be loaded")}
            onRetry={() => detailQuery.refetch()}
          />
        ) : detailQuery.isPending ? (
          <div className="inventory-loading" aria-label="Loading purchase order details">
            <Skeleton width="100%" height={40} />
            <Skeleton width="100%" height={110} />
          </div>
        ) : detailQuery.data ? (
          <div className="po-detail">
            <div className="po-detail__summary">
              <div><span>Supplier</span><strong>{orderSupplierName(detailQuery.data, supplierById)}</strong></div>
              <div><span>Location</span><strong>{orderLocationName(detailQuery.data, locationById)}</strong></div>
              <div><span>Status</span><StatusBadge status={statusTones[detailQuery.data.status]}>{statusLabels[detailQuery.data.status]}</StatusBadge></div>
              <div><span>Created</span><strong>{dateFormat.format(new Date(detailQuery.data.createdAt))}</strong></div>
            </div>
            <DataTable columns={detailColumns} rows={detailItems} rowKey="id" />
            {canViewCosts ? (
              <div className="po-detail__total">
                <span>Order total</span><strong>{formatRupees(detailQuery.data.totalCost)}</strong>
              </div>
            ) : null}
            <div className="po-detail__actions">
              {canWrite && detailQuery.data.status === "draft" ? (
                <>
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => openEditor(detailQuery.data)}
                  >
                    Edit draft
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => requestOrderAction("cancel", detailQuery.data)}
                  >
                    Cancel order
                  </Button>
                  <Button
                    type="button"
                    onClick={() => requestOrderAction("send", detailQuery.data)}
                  >
                    <Send size={15} /> Mark sent
                  </Button>
                </>
              ) : null}
              {canWrite && ["sent", "partially_received"].includes(detailQuery.data.status) ? (
                <>
                  {detailQuery.data.status === "sent" ? (
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => requestOrderAction("cancel", detailQuery.data)}
                    >
                      Cancel order
                    </Button>
                  ) : null}
                  <Button
                    type="button"
                    onClick={() => openReceiveModal(detailQuery.data)}
                  >
                    <Undo2 size={15} /> Receive items
                  </Button>
                </>
              ) : null}
            </div>
          </div>
        ) : null}
      </Modal>

      <ConfirmationDialog
        open={Boolean(confirmAction)}
        title={confirmAction?.action === "send" ? "Mark purchase order as sent?" : "Cancel purchase order?"}
        message={confirmAction?.action === "send"
          ? `Mark ${confirmAction?.purchaseOrder.poNumber} as sent? Its draft can no longer be edited.`
          : `Cancel ${confirmAction?.purchaseOrder.poNumber}? A cancelled purchase order cannot be received.`}
        confirmLabel={confirmAction?.action === "send" ? "Mark sent" : "Cancel order"}
        loading={actionMutation.isPending}
        onCancel={() => {
          if (!actionMutation.isPending) setConfirmAction(null);
        }}
        onConfirm={() => {
          if (confirmAction && !actionMutation.isPending) actionMutation.mutate(confirmAction);
        }}
      />

      <ConfirmationDialog
        open={confirmAbandonCreate}
        title="Abandon this create attempt?"
        message="This forgets the saved key and payload. If the original request succeeded, creating another order may result in a duplicate."
        confirmLabel="Abandon attempt"
        onCancel={() => setConfirmAbandonCreate(false)}
        onConfirm={() => {
          if (activeOrganizationId && createAttempt) {
            setCreateAttempts((current) => {
              if (current[activeOrganizationId]?.idempotencyKey !== createAttempt.idempotencyKey) {
                return current;
              }
              const next = { ...current };
              delete next[activeOrganizationId];
              return next;
            });
          }
          setDraftForm(newDraftForm());
          setConfirmAbandonCreate(false);
        }}
      />

      <Modal
        open={Boolean(receiveOrder)}
        title={`Receive ${receiveOrder?.poNumber || "purchase order"}`}
        onClose={() => {
          if (!receiveMutation.isPending) {
            setReceiveOrder(null);
            setReceiveValidationError("");
          }
        }}
      >
        {receiveOrder ? (
          <form className="po-receive-form" onSubmit={submitReceipt}>
            <p className="po-receive-form__intro">
              Enter quantities received for each line. Leave unreceived items blank.
            </p>
            {receiveAttempt ? (
              <p className="po-retry-note" role="status">
                A previous attempt is saved. Retry keeps its original request key and quantities.
              </p>
            ) : null}
            <div className="po-receive-list">
              {receiveOrder.items.map((item) => {
                const remaining = remainingQuantity(item);
                const value = receiveQuantities[item.id] || "";
                const parsedQuantity = value.trim() ? Number(value) : null;
                const invalidQuantity = parsedQuantity !== null
                  && (!Number.isSafeInteger(parsedQuantity) || parsedQuantity <= 0 || parsedQuantity > remaining);
                const productIndex = detailItems.findIndex((detailItem) => detailItem.id === item.id);
                const product = detailProductByItemId.get(item.id)?.product
                  || (productIndex >= 0 ? detailProductsQueries[productIndex]?.data?.product : null);
                return (
                  <div className="po-receive-row" key={item.id}>
                    <div className="po-receive-row__product">
                      <strong>{product?.name || `Product ${item.productId.slice(0, 8)}`}</strong>
                      <span>{item.qtyReceived} received of {item.qtyOrdered} · {remaining} remaining</span>
                    </div>
                    <label className="po-receive-row__quantity">
                      <span>Receive now</span>
                      <input
                        type="number"
                        min="1"
                        max={remaining}
                        step="1"
                        inputMode="numeric"
                        value={value}
                        aria-label={`Receive quantity for item ${item.id}`}
                        aria-invalid={invalidQuantity}
                        disabled={remaining <= 0 || receiveMutation.isPending}
                        onChange={(event) => updateReceiveQuantity(item.id, event.target.value)}
                      />
                    </label>
                  </div>
                );
              })}
            </div>
            {receiveValidationError ? <p className="po-inline-error" role="alert">{receiveValidationError}</p> : null}
            {receiveMutation.isError ? (
              <p className="po-inline-error" role="alert">
                {getInventoryError(receiveMutation.error, "Receipt failed. Retry with the saved request or update the quantities.")}
              </p>
            ) : null}
            <div className="inventory-form-actions">
              <Button
                type="button"
                variant="secondary"
                disabled={receiveMutation.isPending}
                onClick={() => {
                  setReceiveOrder(null);
                  setReceiveValidationError("");
                }}
              >
                Close
              </Button>
              <Button type="submit" loading={receiveMutation.isPending}>
                {receiveAttempt ? "Retry receipt" : "Record receipt"}
              </Button>
            </div>
          </form>
        ) : null}
      </Modal>
    </>
  );
}
