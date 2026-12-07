import { Suspense, lazy } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  CircleAlert,
  Package,
  Plus,
  RefreshCw,
  Activity,
} from "lucide-react";
import { useNavigate } from "react-router-dom";
import {
  Button,
  EmptyState,
  ErrorState,
  PageHeader,
  Skeleton,
  SkeletonCard,
  StatCard,
} from "../components/ui";
import { useAuth } from "../contexts/useAuth";
import {
  fetchDashboardSummary,
  fetchInventory,
  fetchStockMovements,
  formatRupees,
} from "../services/inventory";

const numberFormat = new Intl.NumberFormat("en-IN");
const dateTimeFormat = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" });
const DashboardChart = lazy(() => import("../components/DashboardChart"));

export function DashboardPage() {
  const navigate = useNavigate();
  const { activeOrganizationId, role, user } = useAuth();
  const summaryQuery = useQuery({
    queryKey: ["dashboard-summary", activeOrganizationId, user?.id, role],
    queryFn: fetchDashboardSummary,
    enabled: Boolean(activeOrganizationId),
  });
  const lowStockQuery = useQuery({
    queryKey: ["dashboard-low-stock", activeOrganizationId, user?.id, role],
    queryFn: () => fetchInventory({ page: 1, limit: 5, stockStatus: "low_stock" }),
    enabled: Boolean(activeOrganizationId && summaryQuery.data?.lowStockItems),
  });
  const recentMovementsQuery = useQuery({
    queryKey: ["stock-movements", activeOrganizationId, { page: 1, limit: 5 }],
    queryFn: () => fetchStockMovements({ page: 1, limit: 5 }),
    enabled: Boolean(activeOrganizationId),
  });
  const summary = summaryQuery.data;
  const movementTrends = summary?.movementTrends || [];
  const recentMovements = recentMovementsQuery.data?.movements || [];
  const canViewCosts = role === "owner" || role === "manager";
  const metrics = [
    { title: "Total products", value: summary?.totalProducts, icon: Package },
    { title: "Stock units", value: summary?.totalStockUnits, icon: RefreshCw },
    { title: "Low-stock items", value: summary?.lowStockItems, icon: CircleAlert, tone: "warning" },
    { title: "Out of stock", value: summary?.outOfStockItems, icon: ArrowDownRight, tone: "down" },
  ];

  return (
    <>
      <PageHeader
        eyebrow="OVERVIEW"
        title="Dashboard"
        description="A live snapshot of your product catalog and stock."
        actions={
          <div className="dashboard-actions">
            {canViewCosts ? (
              <Button variant="secondary" onClick={() => navigate("/products?new=1")}>
                <Plus size={16} /> Add product
              </Button>
            ) : null}
            <Button onClick={() => navigate("/inventory")}>
              <Package size={16} /> View inventory
            </Button>
          </div>
        }
      />

      {summaryQuery.isError ? (
        <ErrorState
          message="Dashboard data could not be loaded."
          onRetry={() => summaryQuery.refetch()}
        />
      ) : null}

      <section className="metrics-grid" aria-label="Live inventory metrics">
        {summaryQuery.isPending
          ? Array.from({ length: 4 }, (_, index) => <SkeletonCard key={index} />)
          : metrics.map((metric) => (
              <StatCard
                key={metric.title}
                label={metric.title}
                value={numberFormat.format(metric.value || 0)}
                icon={metric.icon}
                caption={metric.value === 0 ? "No records yet" : "Current total"}
                tone={metric.tone}
              />
            ))}
      </section>

      <section className="dashboard-grid">
        <article className="panel movement-panel">
          <div className="panel__header">
            <div><h2>Stock movement</h2><p>Recorded stock-in and stock-out · last 7 days</p></div>
          </div>
          {summaryQuery.isPending ? (
            <div className="chart-area"><Skeleton width="100%" height="100%" /></div>
          ) : movementTrends.length ? (
            <>
              <div className="chart-legend">
                <span><i className="legend-dot legend-dot--inbound" />Stock in</span>
                <span><i className="legend-dot legend-dot--outbound" />Stock out</span>
              </div>
              <div className="chart-area">
                <Suspense fallback={<Skeleton width="100%" height="100%" />}>
                  <DashboardChart data={movementTrends} />
                </Suspense>
              </div>
            </>
          ) : (
            <EmptyState
              icon={RefreshCw}
              title="No stock movements yet"
              description="Recorded stock changes will appear here. No sample activity is included."
            />
          )}
        </article>

        <article className="panel stock-value-panel">
          <div className="panel__header">
            <div><h2>Stock value</h2><p>Based on recorded cost prices</p></div>
            <span className="stock-value-icon"><Package size={18} /></span>
          </div>
          {canViewCosts ? (
            summaryQuery.isPending ? (
              <div className="dashboard-value-skeleton"><SkeletonCard /></div>
            ) : summary?.stockValuationPaise !== undefined ? (
              <>
                <strong className="stock-value">{formatRupees(summary.stockValuationPaise)}</strong>
                <p className="panel-footnote">Cost valuation is available to owners and managers only.</p>
              </>
            ) : (
              <EmptyState title="Valuation unavailable" description="Refresh the dashboard to try again." />
            )
          ) : (
            <EmptyState title="Restricted information" description="Stock valuation is visible to owners and managers." />
          )}
        </article>
      </section>

      <section className="dashboard-grid dashboard-grid--lower">
        <article className="panel alerts-panel">
          <div className="panel__header">
            <div><h2>Low-stock alerts</h2><p>Positive stock at or below its reorder threshold</p></div>
            <span className="count-badge">{summary?.lowStockItems || 0}</span>
          </div>
          {summaryQuery.isPending || lowStockQuery.isFetching ? (
            <div className="dashboard-alert-skeleton"><SkeletonCard /><SkeletonCard /></div>
          ) : lowStockQuery.isError ? (
            <ErrorState message="Low-stock items could not be loaded." onRetry={() => lowStockQuery.refetch()} />
          ) : lowStockQuery.data?.items?.length ? (
            <div className="sample-list">
              {lowStockQuery.data.items.map((item) => (
                <div className="stock-alert-row" key={`${item.productId}-${item.variant?.id || "base"}-${item.location.id}`}>
                  <span className="stock-alert-row__icon stock-alert-row__icon--warning"><Package size={17} /></span>
                  <span className="stock-alert-row__details">
                    <strong>{item.productName}{item.variant ? ` · ${Object.values(item.variant.attributes).join(" / ")}` : ""}</strong>
                    <small>SKU {item.variant?.sku || item.sku} · {item.location.name}</small>
                  </span>
                  <span className="stock-alert-row__status stock-alert-row__status--warning">
                    {item.quantity} {item.unit} · reorder at {item.reorderLevel}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <EmptyState
              icon={CircleAlert}
              title={summary?.totalProducts ? "No low-stock products" : "Your catalog is ready"}
              description={summary?.totalProducts
                ? "No positive stock balances are at or below their reorder thresholds."
                : "Add products and set reorder levels to see stock alerts here."}
            />
          )}
          <button type="button" className="text-link" onClick={() => navigate("/inventory")}>
            View inventory <ArrowRight size={15} />
          </button>
        </article>

        <article className="panel activity-panel">
          <div className="panel__header">
            <div><h2>Recent activity</h2><p>Latest recorded stock changes</p></div>
            <button type="button" className="text-link" onClick={() => navigate("/movements")}>
              View all <ArrowRight size={15} />
            </button>
          </div>
          {recentMovementsQuery.isPending ? (
            <div className="movement-activity-list" role="status" aria-label="Loading recent activity">
              {Array.from({ length: 4 }, (_, index) => <Skeleton key={index} width="100%" height={42} />)}
            </div>
          ) : recentMovementsQuery.isError ? (
            <ErrorState message="Recent stock activity could not be loaded." onRetry={() => recentMovementsQuery.refetch()} />
          ) : recentMovements.length ? (
            <div className="movement-activity-list">
              {recentMovements.map((movement) => {
                const positive = movement.quantityDelta > 0;
                const label = movement.movementType === "RESTOCK"
                  ? "Stock in"
                  : movement.movementType === "SALE"
                    ? "Stock out"
                    : movement.movementType === "DAMAGE"
                      ? "Damage"
                      : "Adjustment";
                return (
                  <div className="movement-activity-row" key={movement._id}>
                    <span className={`movement-activity-row__icon${positive ? " movement-activity-row__icon--positive" : ""}`}>
                      {positive ? <ArrowUpRight size={16} /> : <ArrowDownRight size={16} />}
                    </span>
                    <span className="movement-activity-row__details">
                      <strong>{movement.product.name} · {label}</strong>
                      <small>{movement.product.sku} · {movement.location.name} · {dateTimeFormat.format(new Date(movement.createdAt))}</small>
                    </span>
                    <strong className={`movement-quantity${positive ? " movement-quantity--positive" : movement.quantityDelta < 0 ? " movement-quantity--negative" : ""}`}>
                      {movement.quantityDelta > 0 ? "+" : ""}{movement.quantityDelta}
                    </strong>
                  </div>
                );
              })}
            </div>
          ) : (
            <EmptyState
              icon={Activity}
              title="No stock activity yet"
              description="Recorded operations will appear here; no sample business records are shown."
            />
          )}
        </article>
      </section>
    </>
  );
}
