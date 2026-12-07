import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Activity, Boxes, MapPin, Plus } from "lucide-react";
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
  fetchInventory,
  fetchLocations,
  getInventoryError,
  createStockMovement,
  saveLocation,
} from "../services/inventory";

function variantLabel(item) {
  return item.variant
    ? Object.entries(item.variant.attributes || {}).map(([key, value]) => `${key}: ${value}`).join(" · ") || item.variant.sku
    : "Standard product";
}

function newIdempotencyKey() {
  return globalThis.crypto.randomUUID();
}

function stockLabel(status) {
  if (status === "out_of_stock") return "Out of stock";
  if (status === "low_stock") return "Low stock";
  return "In stock";
}

function stockTone(status) {
  if (status === "out_of_stock") return "error";
  if (status === "low_stock") return "warning";
  return "active";
}

export function InventoryPage() {
  const { activeOrganizationId, role } = useAuth();
  const { notify } = useToast();
  const queryClient = useQueryClient();
  const canManage = role === "owner" || role === "manager";
  const [filters, setFilters] = useState({
    search: "",
    locationId: "",
    stockStatus: "",
    page: 1,
  });
  const [locationDialog, setLocationDialog] = useState(null);
  const [locationStatusTarget, setLocationStatusTarget] = useState(null);
  const [locationForm, setLocationForm] = useState({
    name: "",
    address: "",
    isDefault: false,
  });
  const [stockDialogOpen, setStockDialogOpen] = useState(false);
  const [stockForm, setStockForm] = useState({
    type: "restock",
    productId: "",
    variantId: "",
    locationId: "",
    quantity: "",
    reason: "",
    referenceNumber: "",
    idempotencyKey: "",
  });
  const [stockConfirmed, setStockConfirmed] = useState(false);

  const locationsQuery = useQuery({
    queryKey: ["locations", activeOrganizationId, canManage],
    queryFn: () => fetchLocations(canManage),
    enabled: Boolean(activeOrganizationId),
  });
  const inventoryQuery = useQuery({
    queryKey: ["inventory", activeOrganizationId, filters],
    queryFn: () => fetchInventory({
      page: filters.page,
      limit: 15,
      search: filters.search,
      ...(filters.locationId ? { locationId: filters.locationId } : {}),
      ...(filters.stockStatus ? { stockStatus: filters.stockStatus } : {}),
    }),
    enabled: Boolean(activeOrganizationId),
  });
  const locations = locationsQuery.data?.locations || [];
  const limits = locationsQuery.data?.limits;
  const locationMutation = useMutation({
    mutationFn: ({ id, payload }) => saveLocation(id, payload),
    onSuccess: (_, variables) => {
      notify(variables.id ? "Location updated" : "Location created");
      setLocationDialog(null);
      queryClient.invalidateQueries({ queryKey: ["locations", activeOrganizationId] });
      queryClient.invalidateQueries({ queryKey: ["inventory", activeOrganizationId] });
    },
    onError: (error) => notify(getInventoryError(error, "Could not save location"), "error"),
  });
  const locationStatusMutation = useMutation({
    mutationFn: ({ id, isActive }) => saveLocation(id, { isActive }),
    onSuccess: (_, variables) => {
      notify(variables.isActive ? "Location activated" : "Location deactivated");
      setLocationStatusTarget(null);
      queryClient.invalidateQueries({ queryKey: ["locations", activeOrganizationId] });
      queryClient.invalidateQueries({ queryKey: ["inventory", activeOrganizationId] });
    },
    onError: (error) => notify(getInventoryError(error, "Could not update location status"), "error"),
  });
  const stockMutation = useMutation({
    mutationFn: ({ type, payload }) => createStockMovement(type, payload),
    onSuccess: (result) => {
      notify(result.idempotent ? "This stock operation was already recorded" : "Stock operation recorded");
      setStockDialogOpen(false);
      setStockConfirmed(false);
      queryClient.invalidateQueries({ queryKey: ["inventory", activeOrganizationId] });
      queryClient.invalidateQueries({ queryKey: ["dashboard-summary", activeOrganizationId] });
      queryClient.invalidateQueries({ queryKey: ["dashboard-low-stock", activeOrganizationId] });
      queryClient.invalidateQueries({ queryKey: ["stock-movements", activeOrganizationId] });
    },
    onError: (error) => notify(getInventoryError(error, "Could not record stock operation"), "error"),
  });

  const rows = inventoryQuery.data?.items || [];
  const pageInfo = inventoryQuery.data?.pagination;
  const managedLocations = locationsQuery.data?.allLocations || locations;
  const canOperateStock = ["owner", "manager", "staff"].includes(role);
  const stockTypes = role === "staff"
    ? [
        { value: "restock", label: "Stock in" },
        { value: "sell", label: "Stock out" },
      ]
    : [
        { value: "restock", label: "Stock in" },
        { value: "sell", label: "Stock out" },
        { value: "damage", label: "Damage" },
        { value: "adjust", label: "Adjustment" },
      ];
  const productOptions = Array.from(
    new Map(rows.map((item) => [item.productId, { value: item.productId, label: `${item.productName} · ${item.sku}` }])).values()
  );
  const productRows = rows.filter((item) => item.productId === stockForm.productId);
  const variantOptions = Array.from(
    new Map(productRows.map((item) => [
      item.variant?.id || "",
      { value: item.variant?.id || "", label: variantLabel(item) },
    ])).values()
  );
  const matchingVariantRows = productRows.filter(
    (item) => (item.variant?.id || "") === stockForm.variantId
  );
  const locationOptions = Array.from(
    new Map(matchingVariantRows.map((item) => [
      item.location.id,
      { value: item.location.id, label: item.location.name },
    ])).values()
  );
  const selectedStock = matchingVariantRows.find((item) => item.location.id === stockForm.locationId);
  const parsedQuantity = stockForm.quantity.trim() ? Number(stockForm.quantity) : null;
  const quantityIsValid = parsedQuantity !== null
    && Number.isSafeInteger(parsedQuantity)
    && (stockForm.type === "adjust" ? parsedQuantity >= 0 : parsedQuantity > 0);
  let resultingQuantity = null;
  let previewMessage = "Enter a valid whole-number quantity.";
  if (selectedStock && quantityIsValid) {
    if (stockForm.type === "restock") {
      resultingQuantity = selectedStock.quantity + parsedQuantity;
    } else if (stockForm.type === "adjust") {
      resultingQuantity = parsedQuantity;
    } else if (parsedQuantity > selectedStock.quantity) {
      previewMessage = "Quantity exceeds available stock.";
    } else {
      resultingQuantity = selectedStock.quantity - parsedQuantity;
    }
    if (resultingQuantity !== null && !Number.isSafeInteger(resultingQuantity)) {
      resultingQuantity = null;
      previewMessage = "Resulting stock exceeds the supported integer range.";
    }
    if (resultingQuantity !== null && resultingQuantity >= 0) {
      previewMessage = `${resultingQuantity} ${selectedStock.unit}`;
    }
  }
  const reasonRequired = stockForm.type === "adjust" || stockForm.type === "damage";

  function openStockDialog(item) {
    setStockForm({
      type: "restock",
      productId: item.productId,
      variantId: item.variant?.id || "",
      locationId: item.location.id,
      quantity: "",
      reason: "",
      referenceNumber: "",
      idempotencyKey: newIdempotencyKey(),
    });
    setStockConfirmed(false);
    setStockDialogOpen(true);
  }

  function updateStockForm(field, value) {
    const idempotencyKey = newIdempotencyKey();
    setStockForm((current) => ({
      ...current,
      [field]: value,
      idempotencyKey,
    }));
    setStockConfirmed(false);
  }

  function selectStockProduct(productId) {
    const first = rows.find((item) => item.productId === productId);
    if (!first) return;
    const idempotencyKey = newIdempotencyKey();
    setStockForm((current) => ({
      ...current,
      productId,
      variantId: first.variant?.id || "",
      locationId: first.location.id,
      idempotencyKey,
    }));
    setStockConfirmed(false);
  }

  function selectStockVariant(variantId) {
    const first = productRows.find((item) => (item.variant?.id || "") === variantId);
    if (!first) return;
    const idempotencyKey = newIdempotencyKey();
    setStockForm((current) => ({
      ...current,
      variantId,
      locationId: first.location.id,
      idempotencyKey,
    }));
    setStockConfirmed(false);
  }

  function submitStockOperation(event) {
    event.preventDefault();
    if (stockMutation.isPending || !selectedStock || resultingQuantity === null || !stockConfirmed) return;
    if (reasonRequired && !stockForm.reason.trim()) {
      notify("Enter a reason for this operation", "error");
      return;
    }
    stockMutation.mutate({
      type: stockForm.type,
      payload: {
        productId: stockForm.productId,
        variantId: stockForm.variantId || null,
        locationId: stockForm.locationId,
        quantity: parsedQuantity,
        reason: stockForm.reason.trim() || null,
        referenceNumber: stockForm.referenceNumber.trim() || null,
        idempotencyKey: stockForm.idempotencyKey,
      },
    });
  }

  function openLocation(location) {
    setLocationDialog(location ? { id: location.id } : { id: null });
    setLocationForm({
      name: location?.name || "",
      address: location?.address || "",
      isDefault: Boolean(location?.isDefault),
    });
  }

  function submitLocation(event) {
    event.preventDefault();
    locationMutation.mutate({
      id: locationDialog?.id,
      payload: {
        name: locationForm.name.trim(),
        address: locationForm.address.trim() || null,
        isDefault: locationForm.isDefault,
      },
    });
  }

  const columns = [
    {
      key: "product",
      header: "Product",
      render: (item) => (
        <span className="inventory-product-cell">
          <strong>{item.productName}</strong>
          <small>{item.variant?.sku || item.sku}</small>
        </span>
      ),
    },
    {
      key: "variant",
      header: "Variant",
      render: (item) => item.variant
        ? Object.entries(item.variant.attributes || {}).map(([key, value]) => `${key}: ${value}`).join(" · ") || "Variant"
        : "—",
    },
    { key: "location", header: "Location", render: (item) => item.location.name },
    {
      key: "quantity",
      header: "Available",
      render: (item) => <strong className="inventory-quantity">{item.quantity} <small>{item.unit}</small></strong>,
    },
    { key: "reorderLevel", header: "Reorder at", render: (item) => item.reorderLevel },
    {
      key: "status",
      header: "Status",
      render: (item) => <StatusBadge status={stockTone(item.stockStatus)}>{stockLabel(item.stockStatus)}</StatusBadge>,
    },
    ...(canOperateStock ? [{
      key: "action",
      header: "Actions",
      render: (item) => (
        <Button variant="secondary" onClick={() => openStockDialog(item)}>
          <Activity size={15} /> Record stock
        </Button>
      ),
    }] : []),
  ];

  return (
    <>
      <PageHeader
        eyebrow="INVENTORY"
        title="Inventory"
        description="Review available quantities by product, variant and location."
        actions={canManage ? (
          <Button
            onClick={() => openLocation(null)}
            disabled={Boolean(limits && locations.length >= limits.locations)}
            title={limits && locations.length >= limits.locations ? "Your plan location limit has been reached" : undefined}
          >
            <Plus size={16} /> Add location
          </Button>
        ) : null}
      />

      {limits ? (
        <div className="inventory-plan-note">
          {locations.length} of {limits.locations} locations · Stock quantities are initialized at zero
        </div>
      ) : null}

      {canManage && locations.length ? (
        <section className="inventory-location-management" aria-label="Manage locations">
          <div className="inventory-location-management__heading"><strong>Locations</strong><span>Update names, addresses or the default location.</span></div>
          <div className="inventory-location-list">
            {managedLocations.map((location) => (
              <div className="inventory-location-row" key={location.id}>
                <span className="inventory-location-row__icon"><MapPin size={16} /></span>
                <span className="inventory-location-row__details">
                  <strong>
                    {location.name}
                    {location.isDefault ? <StatusBadge status="active">Default</StatusBadge> : null}
                    {!location.isActive ? <StatusBadge status="inactive">Inactive</StatusBadge> : null}
                  </strong>
                  <small>{location.address || "No address added"}</small>
                </span>
                <div className="table-actions">
                  <Button variant="secondary" onClick={() => openLocation(location)}>Edit</Button>
                  <Button variant="secondary" onClick={() => setLocationStatusTarget(location)}>
                    {location.isActive ? "Deactivate" : "Activate"}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      <section className="inventory-toolbar" aria-label="Inventory filters">
        <TextInput
          id="inventory-search"
          label="Search products"
          placeholder="Search product or SKU"
          value={filters.search}
          onChange={(event) => setFilters((current) => ({ ...current, search: event.target.value, page: 1 }))}
        />
        <SelectInput
          id="inventory-location"
          label="Location"
          options={[
            { value: "", label: "All locations" },
            ...locations.map((location) => ({ value: location.id, label: `${location.name}${location.isDefault ? " · Default" : ""}` })),
          ]}
          value={filters.locationId}
          onChange={(event) => setFilters((current) => ({ ...current, locationId: event.target.value, page: 1 }))}
        />
        <SelectInput
          id="inventory-status"
          label="Stock status"
          options={[
            { value: "", label: "All stock statuses" },
            { value: "in_stock", label: "In stock" },
            { value: "low_stock", label: "Low stock" },
            { value: "out_of_stock", label: "Out of stock" },
          ]}
          value={filters.stockStatus}
          onChange={(event) => setFilters((current) => ({ ...current, stockStatus: event.target.value, page: 1 }))}
        />
      </section>

      {locationsQuery.isError ? <ErrorState message="Locations could not be loaded." onRetry={() => locationsQuery.refetch()} /> : null}
      {inventoryQuery.isError ? (
        <ErrorState message={getInventoryError(inventoryQuery.error, "Inventory could not be loaded")} onRetry={() => inventoryQuery.refetch()} />
      ) : inventoryQuery.isPending ? (
        <div className="inventory-loading" aria-label="Loading inventory">
          {Array.from({ length: 6 }, (_, index) => <Skeleton key={index} width="100%" height={42} />)}
        </div>
      ) : rows.length ? (
        <>
          <DataTable columns={columns} rows={rows} rowKey={(item) => `${item.productId}-${item.variant?.id || "base"}-${item.location.id}`} />
          <div className="inventory-pagination">
            <span>Page {pageInfo.page} of {Math.max(pageInfo.totalPages, 1)} · {pageInfo.total} stock records</span>
            <div className="table-actions">
              <Button variant="secondary" disabled={filters.page <= 1} onClick={() => setFilters((current) => ({ ...current, page: current.page - 1 }))}>Previous</Button>
              <Button variant="secondary" disabled={filters.page >= pageInfo.totalPages} onClick={() => setFilters((current) => ({ ...current, page: current.page + 1 }))}>Next</Button>
            </div>
          </div>
        </>
      ) : (
        <div className="inventory-empty">
          <EmptyState
            icon={Boxes}
            title={filters.search || filters.locationId || filters.stockStatus ? "No matching stock records" : "No inventory records yet"}
            description={filters.search || filters.locationId || filters.stockStatus
              ? "Try changing or clearing the filters."
              : locations.length
                ? "Add products to see their zero-initialized stock here. Stock operations are available on each record."
                : "Create a location to begin setting up your inventory."}
            action={canManage && !locations.length ? <Button onClick={() => openLocation(null)}><MapPin size={16} /> Add location</Button> : null}
          />
        </div>
      )}

      <Modal
        open={Boolean(locationDialog)}
        title={locationDialog?.id ? "Edit location" : "Add location"}
        onClose={() => setLocationDialog(null)}
      >
        <form className="inventory-form inventory-form--compact" onSubmit={submitLocation}>
          <TextInput id="location-name" label="Location name" value={locationForm.name} onChange={(event) => setLocationForm((current) => ({ ...current, name: event.target.value }))} required maxLength={100} />
          <TextInput id="location-address" label="Address (optional)" value={locationForm.address} onChange={(event) => setLocationForm((current) => ({ ...current, address: event.target.value }))} maxLength={500} />
          <label className="inventory-checkbox">
            <input type="checkbox" checked={locationForm.isDefault} disabled={Boolean(locationDialog?.id && managedLocations.find((location) => location.id === locationDialog.id)?.isActive === false)} onChange={(event) => setLocationForm((current) => ({ ...current, isDefault: event.target.checked }))} />
            <span>Make this the default location</span>
          </label>
          <p className="inventory-form-note">A location cannot be deactivated while it contains stock.</p>
          <div className="inventory-form-actions">
            <Button type="button" variant="secondary" onClick={() => setLocationDialog(null)}>Cancel</Button>
            <Button type="submit" loading={locationMutation.isPending}>{locationDialog?.id ? "Save changes" : "Create location"}</Button>
          </div>
        </form>
      </Modal>
      <Modal
        open={stockDialogOpen}
        title="Record stock operation"
        onClose={() => {
          if (!stockMutation.isPending) setStockDialogOpen(false);
        }}
      >
        <form className="inventory-form inventory-form--compact stock-operation-form" onSubmit={submitStockOperation}>
          <SelectInput
            id="stock-operation-type"
            label="Operation"
            options={stockTypes}
            value={stockForm.type}
            disabled={stockMutation.isPending}
            onChange={(event) => updateStockForm("type", event.target.value)}
          />
          <SelectInput
            id="stock-operation-product"
            label="Product"
            options={productOptions}
            value={stockForm.productId}
            disabled={stockMutation.isPending}
            onChange={(event) => selectStockProduct(event.target.value)}
          />
          <SelectInput
            id="stock-operation-variant"
            label="Variant"
            options={variantOptions}
            value={stockForm.variantId}
            disabled={stockMutation.isPending || variantOptions.length <= 1}
            onChange={(event) => selectStockVariant(event.target.value)}
          />
          <SelectInput
            id="stock-operation-location"
            label="Location"
            options={locationOptions}
            value={stockForm.locationId}
            disabled={stockMutation.isPending || locationOptions.length <= 1}
            onChange={(event) => updateStockForm("locationId", event.target.value)}
          />
          {selectedStock ? (
            <div className="stock-current-quantity">
              <span>Currently available</span>
              <strong>{selectedStock.quantity} {selectedStock.unit}</strong>
            </div>
          ) : null}
          <TextInput
            id="stock-operation-quantity"
            label={stockForm.type === "adjust" ? "Set available quantity" : "Quantity"}
            type="number"
            min={stockForm.type === "adjust" ? 0 : 1}
            step="1"
            max={Number.MAX_SAFE_INTEGER}
            value={stockForm.quantity}
            hint={stockForm.type === "adjust" ? "Enter the new absolute on-hand quantity." : "Use a whole number greater than zero."}
            disabled={stockMutation.isPending}
            onChange={(event) => updateStockForm("quantity", event.target.value)}
            required
          />
          <TextInput
            id="stock-operation-reason"
            label={`Reason${reasonRequired ? "" : " (optional)"}`}
            value={stockForm.reason}
            maxLength={500}
            required={reasonRequired}
            disabled={stockMutation.isPending}
            onChange={(event) => updateStockForm("reason", event.target.value)}
          />
          <TextInput
            id="stock-operation-reference"
            label="Reference number (optional)"
            value={stockForm.referenceNumber}
            maxLength={100}
            disabled={stockMutation.isPending}
            onChange={(event) => updateStockForm("referenceNumber", event.target.value)}
          />
          <div className="stock-operation-preview" aria-live="polite">
            <span>Before: {selectedStock ? `${selectedStock.quantity} ${selectedStock.unit}` : "—"}</span>
            <strong>After: {previewMessage}</strong>
          </div>
          <label className="inventory-checkbox">
            <input
              type="checkbox"
              checked={stockConfirmed}
              disabled={stockMutation.isPending || resultingQuantity === null}
              onChange={(event) => setStockConfirmed(event.target.checked)}
            />
            <span>Confirm this stock change</span>
          </label>
          <div className="inventory-form-actions">
            <Button type="button" variant="secondary" disabled={stockMutation.isPending} onClick={() => setStockDialogOpen(false)}>Cancel</Button>
            <Button type="submit" loading={stockMutation.isPending} disabled={!stockConfirmed || resultingQuantity === null}>
              Confirm operation
            </Button>
          </div>
        </form>
      </Modal>
      <ConfirmationDialog
        open={Boolean(locationStatusTarget)}
        title={locationStatusTarget?.isActive ? "Deactivate location?" : "Activate location?"}
        message={locationStatusTarget?.isActive
          ? `Deactivate ${locationStatusTarget?.name || "this location"}? This is only allowed when it contains no stock, and another active default location must remain.`
          : `Activate ${locationStatusTarget?.name || "this location"}? The active location plan limit will be checked.`}
        confirmLabel={locationStatusTarget?.isActive ? "Deactivate location" : "Activate location"}
        loading={locationStatusMutation.isPending}
        onCancel={() => setLocationStatusTarget(null)}
        onConfirm={() => locationStatusMutation.mutate({
          id: locationStatusTarget.id,
          isActive: !locationStatusTarget.isActive,
        })}
      />
    </>
  );
}
