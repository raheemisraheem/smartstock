import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, Plus, Truck, Edit3 } from "lucide-react";
import {
  Button,
  ConfirmationDialog,
  DataTable,
  EmptyState,
  ErrorState,
  Modal,
  PageHeader,
  Skeleton,
  StatusBadge,
  TextInput,
} from "../components/ui";
import { useAuth } from "../contexts/useAuth";
import { useToast } from "../contexts/useToast";
import {
  archiveSupplier,
  fetchSuppliers,
  saveSupplier,
} from "../services/suppliers";
import { getInventoryError } from "../services/inventory";

const initialForm = {
  name: "",
  contactName: "",
  email: "",
  phone: "",
  gstin: "",
  address: "",
  leadTimeDays: "0",
};

function supplierFormFrom(supplier) {
  if (!supplier) return { ...initialForm };
  return {
    name: supplier.name,
    contactName: supplier.contactName || "",
    email: supplier.email || "",
    phone: supplier.phone || "",
    gstin: supplier.gstin || "",
    address: supplier.address || "",
    leadTimeDays: String(supplier.leadTimeDays ?? 0),
  };
}

function nullableText(value) {
  return value.trim() || null;
}

export function SuppliersPage() {
  const { activeOrganizationId, role, user } = useAuth();
  const { notify } = useToast();
  const queryClient = useQueryClient();
  const canManage = role === "owner" || role === "manager";
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [dialog, setDialog] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState({ ...initialForm });
  const [archiveTarget, setArchiveTarget] = useState(null);

  const suppliersQuery = useQuery({
    queryKey: ["suppliers", activeOrganizationId, user?.id, role, search, page],
    queryFn: () => fetchSuppliers({ search, page, limit: 10 }),
    enabled: Boolean(activeOrganizationId),
  });

  function invalidateSuppliers() {
    queryClient.invalidateQueries({ queryKey: ["suppliers", activeOrganizationId] });
    queryClient.invalidateQueries({ queryKey: ["supplier-options", activeOrganizationId] });
    queryClient.invalidateQueries({ queryKey: ["products", activeOrganizationId] });
  }

  const saveMutation = useMutation({
    mutationFn: ({ id, payload }) => saveSupplier(id, payload),
    onSuccess: (_, variables) => {
      notify(variables.id ? "Supplier updated" : "Supplier added");
      setDialog(false);
      setEditing(null);
      setForm({ ...initialForm });
      invalidateSuppliers();
    },
    onError: (error) => notify(getInventoryError(error, "Could not save supplier"), "error"),
  });

  const archiveMutation = useMutation({
    mutationFn: archiveSupplier,
    onSuccess: () => {
      notify("Supplier archived");
      setArchiveTarget(null);
      if (page > 1 && suppliersQuery.data?.suppliers?.length === 1) {
        setPage((current) => current - 1);
      }
      invalidateSuppliers();
    },
    onError: (error) => notify(getInventoryError(error, "Could not archive supplier"), "error"),
  });

  const suppliers = suppliersQuery.data?.suppliers || [];
  const pagination = suppliersQuery.data?.pagination;
  const usage = suppliersQuery.data?.usage;
  const supplierLimit = suppliersQuery.data?.limits?.suppliers;
  const limitReached = Number.isFinite(supplierLimit)
    && usage?.activeSuppliers >= supplierLimit;

  function openForm(supplier) {
    setEditing(supplier || null);
    setForm(supplierFormFrom(supplier));
    setDialog(true);
  }

  function updateField(event) {
    const { name, value } = event.target;
    setForm((current) => ({ ...current, [name]: value }));
  }

  function submitForm(event) {
    event.preventDefault();
    const leadTimeDays = Number(form.leadTimeDays);
    if (!Number.isSafeInteger(leadTimeDays) || leadTimeDays < 0) {
      notify("Lead time must be a non-negative whole number", "error");
      return;
    }

    saveMutation.mutate({
      id: editing?.id,
      payload: {
        name: form.name.trim(),
        contactName: nullableText(form.contactName),
        email: nullableText(form.email),
        phone: nullableText(form.phone),
        gstin: nullableText(form.gstin)?.toUpperCase() || null,
        address: nullableText(form.address),
        leadTimeDays,
      },
    });
  }

  const columns = [
    {
      key: "name",
      header: "Supplier",
      render: (supplier) => (
        <div className="supplier-primary">
          <strong>{supplier.name}</strong>
          <small>{supplier.contactName || "No contact name"}</small>
        </div>
      ),
    },
    { key: "email", header: "Email", render: (supplier) => supplier.email || "—" },
    { key: "phone", header: "Phone", render: (supplier) => supplier.phone || "—" },
    { key: "gstin", header: "GSTIN", render: (supplier) => supplier.gstin || "—" },
    {
      key: "leadTimeDays",
      header: "Lead time",
      render: (supplier) => `${supplier.leadTimeDays} days`,
    },
    {
      key: "status",
      header: "Status",
      render: () => <StatusBadge status="active">Active</StatusBadge>,
    },
    ...(canManage ? [{
      key: "actions",
      header: "Actions",
      render: (supplier) => (
        <div className="table-actions">
          <button
            type="button"
            className="table-action"
            onClick={() => openForm(supplier)}
            aria-label={`Edit ${supplier.name}`}
          >
            <Edit3 size={15} />
          </button>
          <button
            type="button"
            className="table-action"
            onClick={() => setArchiveTarget(supplier)}
            aria-label={`Archive ${supplier.name}`}
          >
            <Archive size={15} />
          </button>
        </div>
      ),
    }] : []),
  ];

  return (
    <>
      <PageHeader
        eyebrow="OPERATIONS"
        title="Suppliers"
        description="Manage the suppliers linked to your product catalog."
        actions={canManage ? (
          <Button onClick={() => openForm(null)} disabled={limitReached}>
            <Plus size={16} />
            {limitReached ? "Supplier limit reached" : "Add supplier"}
          </Button>
        ) : null}
      />

      {usage ? (
        <div className="inventory-plan-note">
          {supplierLimit === null
            ? `${usage.activeSuppliers} active suppliers · No plan cap`
            : `${usage.activeSuppliers} of ${supplierLimit} active suppliers`}
        </div>
      ) : null}

      <section className="inventory-toolbar supplier-toolbar" aria-label="Supplier search">
        <TextInput
          id="suppliers-search"
          label="Search suppliers"
          placeholder="Name, contact, email, phone or GSTIN"
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
            setPage(1);
          }}
        />
      </section>

      {suppliersQuery.isError ? (
        <ErrorState
          message={getInventoryError(suppliersQuery.error, "Suppliers could not be loaded")}
          onRetry={() => suppliersQuery.refetch()}
        />
      ) : suppliersQuery.isPending ? (
        <div className="inventory-loading" aria-label="Loading suppliers">
          {Array.from({ length: 5 }, (_, index) => (
            <Skeleton key={index} width="100%" height={42} />
          ))}
        </div>
      ) : suppliers.length ? (
        <>
          <DataTable columns={columns} rows={suppliers} rowKey="id" />
          <div className="inventory-pagination">
            <span>Page {pagination.page} of {Math.max(pagination.totalPages, 1)} · {pagination.total} matching suppliers</span>
            <div className="table-actions">
              <Button
                variant="secondary"
                disabled={page <= 1}
                onClick={() => setPage((current) => current - 1)}
              >
                Previous
              </Button>
              <Button
                variant="secondary"
                disabled={page >= pagination.totalPages}
                onClick={() => setPage((current) => current + 1)}
              >
                Next
              </Button>
            </div>
          </div>
        </>
      ) : (
        <div className="inventory-empty">
          <EmptyState
            icon={Truck}
            title={search ? "No matching suppliers" : "No suppliers yet"}
            description={search
              ? "Try changing or clearing the search."
              : "Add a supplier to connect it to products in your catalog."}
            action={canManage && !search && !limitReached
              ? <Button onClick={() => openForm(null)}><Plus size={16} /> Add supplier</Button>
              : null}
          />
        </div>
      )}

      <Modal
        open={dialog}
        title={editing ? "Edit supplier" : "Add supplier"}
        onClose={() => {
          setDialog(false);
          setEditing(null);
        }}
      >
        <form className="inventory-form" onSubmit={submitForm}>
          <TextInput
            id="supplier-name"
            label="Supplier name"
            name="name"
            value={form.name}
            onChange={updateField}
            required
            maxLength={160}
          />
          <TextInput
            id="supplier-contact"
            label="Contact name"
            name="contactName"
            value={form.contactName}
            onChange={updateField}
            maxLength={120}
          />
          <TextInput
            id="supplier-email"
            label="Email"
            name="email"
            type="email"
            value={form.email}
            onChange={updateField}
            maxLength={254}
          />
          <TextInput
            id="supplier-phone"
            label="Phone"
            name="phone"
            type="tel"
            value={form.phone}
            onChange={updateField}
            maxLength={30}
          />
          <TextInput
            id="supplier-gstin"
            label="GSTIN"
            name="gstin"
            value={form.gstin}
            onChange={updateField}
            maxLength={15}
          />
          <TextInput
            id="supplier-lead-time"
            label="Lead time (days)"
            name="leadTimeDays"
            type="number"
            min="0"
            step="1"
            value={form.leadTimeDays}
            onChange={updateField}
          />
          <TextInput
            id="supplier-address"
            label="Address"
            name="address"
            value={form.address}
            onChange={updateField}
            maxLength={500}
            className="supplier-form__address"
          />
          <div className="inventory-form-actions">
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setDialog(false);
                setEditing(null);
              }}
            >
              Cancel
            </Button>
            <Button type="submit" loading={saveMutation.isPending}>
              {editing ? "Save changes" : "Add supplier"}
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmationDialog
        open={Boolean(archiveTarget)}
        title="Archive supplier?"
        message={`Archive ${archiveTarget?.name || "this supplier"}? Active products must be reassigned first. The supplier will remain in historical records.`}
        confirmLabel="Archive supplier"
        loading={archiveMutation.isPending}
        onCancel={() => setArchiveTarget(null)}
        onConfirm={() => archiveMutation.mutate(archiveTarget.id)}
      />
    </>
  );
}
