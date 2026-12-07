import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Activity, ArrowUpRight } from "lucide-react";
import {
  Button,
  DataTable,
  EmptyState,
  ErrorState,
  PageHeader,
  SelectInput,
  Skeleton,
  StatusBadge,
  TextInput,
} from "../components/ui";
import { useAuth } from "../contexts/useAuth";
import {
  fetchLocations,
  fetchStockMovements,
  getInventoryError,
} from "../services/inventory";

const movementLabels = {
  RESTOCK: "Stock in",
  SALE: "Stock out",
  ADJUSTMENT: "Adjustment",
  DAMAGE: "Damage",
};

const dateTimeFormat = new Intl.DateTimeFormat("en-IN", {
  dateStyle: "medium",
  timeStyle: "short",
});

function movementTone(type) {
  if (type === "RESTOCK") return "active";
  if (type === "SALE") return "warning";
  if (type === "DAMAGE") return "error";
  return "neutral";
}

function variantDescription(variant) {
  if (!variant) return "—";
  const attributes = Object.entries(variant.attributes || {})
    .map(([key, value]) => `${key}: ${value}`)
    .join(" · ");
  return attributes || variant.sku;
}

export function MovementsPage() {
  const { activeOrganizationId, role } = useAuth();
  const canManage = role === "owner" || role === "manager";
  const [filters, setFilters] = useState({
    search: "",
    movementType: "",
    locationId: "",
    startDate: "",
    endDate: "",
    page: 1,
  });
  const locationsQuery = useQuery({
    queryKey: ["locations", activeOrganizationId, canManage],
    queryFn: () => fetchLocations(canManage),
    enabled: Boolean(activeOrganizationId),
  });
  const movementsQuery = useQuery({
    queryKey: ["stock-movements", activeOrganizationId, filters],
    queryFn: () => fetchStockMovements({
      page: filters.page,
      limit: 15,
      ...(filters.search.trim() ? { search: filters.search.trim() } : {}),
      ...(filters.movementType ? { movementType: filters.movementType } : {}),
      ...(filters.locationId ? { locationId: filters.locationId } : {}),
      ...(filters.startDate
        ? { startDate: new Date(`${filters.startDate}T00:00:00`).toISOString() }
        : {}),
      ...(filters.endDate
        ? { endDate: new Date(`${filters.endDate}T23:59:59.999`).toISOString() }
        : {}),
    }),
    enabled: Boolean(activeOrganizationId),
  });
  const locations = locationsQuery.data?.allLocations || locationsQuery.data?.locations || [];
  const movements = movementsQuery.data?.movements || [];
  const pagination = movementsQuery.data?.pagination;
  const columns = [
    {
      key: "product",
      header: "Product",
      render: (movement) => (
        <span className="inventory-product-cell">
          <strong>{movement.product.name}</strong>
          <small>{movement.variant?.sku || movement.product.sku}</small>
        </span>
      ),
    },
    { key: "variant", header: "Variant", render: (movement) => variantDescription(movement.variant) },
    {
      key: "movementType",
      header: "Movement",
      render: (movement) => <StatusBadge status={movementTone(movement.movementType)}>{movementLabels[movement.movementType]}</StatusBadge>,
    },
    {
      key: "quantityDelta",
      header: "Change",
      render: (movement) => (
        <strong className={`movement-quantity${movement.quantityDelta > 0 ? " movement-quantity--positive" : movement.quantityDelta < 0 ? " movement-quantity--negative" : ""}`}>
          {movement.quantityDelta > 0 ? "+" : ""}{movement.quantityDelta} {movement.product.unit}
        </strong>
      ),
    },
    {
      key: "balance",
      header: "Before → after",
      render: (movement) => `${movement.quantityBefore} → ${movement.quantityAfter}`,
    },
    { key: "location", header: "Location", render: (movement) => movement.location.name },
    { key: "performedBy", header: "Performed by", render: (movement) => movement.performedBy?.name || "Former member" },
    {
      key: "createdAt",
      header: "Date",
      render: (movement) => dateTimeFormat.format(new Date(movement.createdAt)),
    },
    {
      key: "details",
      header: "Reason / reference",
      render: (movement) => (
        <span className="movement-details">
          {movement.reason ? <span>{movement.reason}</span> : null}
          {movement.referenceNumber ? <small>{movement.referenceNumber}</small> : null}
          {!movement.reason && !movement.referenceNumber ? "—" : null}
        </span>
      ),
    },
  ];

  function updateFilter(field, value) {
    setFilters((current) => ({ ...current, [field]: value, page: 1 }));
  }

  return (
    <>
      <PageHeader
        eyebrow="INVENTORY"
        title="Stock movements"
        description="A read-only history of stock changes recorded for this organization."
      />
      <section className="movement-toolbar" aria-label="Filter stock movements">
        <TextInput
          id="movement-search"
          label="Search products"
          placeholder="Product name or SKU"
          value={filters.search}
          onChange={(event) => updateFilter("search", event.target.value)}
        />
        <SelectInput
          id="movement-type"
          label="Movement type"
          options={[
            { value: "", label: "All movement types" },
            ...Object.entries(movementLabels).map(([value, label]) => ({ value, label })),
          ]}
          value={filters.movementType}
          onChange={(event) => updateFilter("movementType", event.target.value)}
        />
        <SelectInput
          id="movement-location"
          label="Location"
          options={[
            { value: "", label: "All locations" },
            ...locations.map((location) => ({ value: location.id, label: location.name })),
          ]}
          value={filters.locationId}
          onChange={(event) => updateFilter("locationId", event.target.value)}
        />
        <TextInput
          id="movement-start-date"
          label="From"
          type="date"
          value={filters.startDate}
          onChange={(event) => updateFilter("startDate", event.target.value)}
        />
        <TextInput
          id="movement-end-date"
          label="To"
          type="date"
          value={filters.endDate}
          onChange={(event) => updateFilter("endDate", event.target.value)}
        />
      </section>

      {locationsQuery.isError ? <ErrorState message={getInventoryError(locationsQuery.error, "Locations could not be loaded")} onRetry={() => locationsQuery.refetch()} /> : null}
      {movementsQuery.isError ? (
        <ErrorState message={getInventoryError(movementsQuery.error, "Stock movements could not be loaded")} onRetry={() => movementsQuery.refetch()} />
      ) : movementsQuery.isPending ? (
        <div className="inventory-loading" aria-label="Loading stock movements">
          {Array.from({ length: 6 }, (_, index) => <Skeleton key={index} width="100%" height={42} />)}
        </div>
      ) : movements.length ? (
        <>
          <DataTable columns={columns} rows={movements} rowKey="_id" />
          <div className="inventory-pagination">
            <span>Page {pagination.page} of {Math.max(pagination.totalPages, 1)} · {pagination.total} movements</span>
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
            icon={filters.search || filters.movementType || filters.locationId || filters.startDate || filters.endDate ? Activity : ArrowUpRight}
            title={filters.search || filters.movementType || filters.locationId || filters.startDate || filters.endDate ? "No matching movements" : "No stock movements yet"}
            description={filters.search || filters.movementType || filters.locationId || filters.startDate || filters.endDate
              ? "Try changing or clearing the filters."
              : "Recorded stock operations will appear here with their previous and resulting quantities."}
          />
        </div>
      )}
    </>
  );
}
