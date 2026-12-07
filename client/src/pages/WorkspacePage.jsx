import { Boxes, CircleDashed } from "lucide-react";
import { EmptyState, PageHeader, StatusBadge } from "../components/ui";

const descriptions = {
  Products: "Your product catalog will live here once inventory services are connected.",
  Inventory: "View and manage on-hand stock when inventory endpoints become available.",
  "Stock movements": "Stock receipts, adjustments, and transfers will appear here.",
  Suppliers: "Supplier records are not available in the backend yet.",
  "Purchase orders": "Create and track purchase orders when this workflow is implemented.",
  Reports: "Reports will use your real inventory data once the reporting APIs are ready.",
  "Team members": "Team management is not available in the current backend.",
  Settings: "Organization settings are not available in the current backend.",
};

export function WorkspacePage({ section }) {
  return (
    <>
      <PageHeader
        eyebrow="WORKSPACE"
        title={section}
        description="This area is part of the SmartStock workspace."
      />
      <div className="workspace-placeholder">
        <div className="workspace-placeholder__status"><CircleDashed size={15} /><StatusBadge status="Preview">NOT CONNECTED</StatusBadge></div>
        <EmptyState
          icon={section === "Products" || section === "Inventory" ? Boxes : CircleDashed}
          title={`${section} is coming soon`}
          description={descriptions[section] || "This feature will be available in a future release."}
        />
        <p className="workspace-placeholder__disclaimer">
          No sample or live business records are shown on this page.
        </p>
      </div>
    </>
  );
}
