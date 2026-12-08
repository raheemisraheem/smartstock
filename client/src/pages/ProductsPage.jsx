import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, Box, Edit3, Plus, Tags } from "lucide-react";
import { useSearchParams } from "react-router-dom";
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
  archiveCategory,
  archiveProduct,
  archiveVariant,
  fetchCategories,
  fetchProduct,
  fetchProducts,
  fetchVariants,
  getInventoryError,
  formatRupees,
  rupeesToPaise,
  saveCategory,
  saveProduct,
  saveVariant,
} from "../services/inventory";
import { fetchSupplier, fetchSuppliers } from "../services/suppliers";

const initialProductForm = {
  name: "",
  sku: "",
  barcode: "",
  categoryId: "",
  supplierId: "",
  unit: "pcs",
  hsnCode: "",
  gstRate: "0",
  price: "",
  costPrice: "",
  reorderLevel: "0",
  hasVariants: false,
};

function amountInput(paise) {
  return paise == null ? "" : (paise / 100).toFixed(2);
}

function productFormFrom(product) {
  if (!product) return { ...initialProductForm };
  return {
    name: product.name,
    sku: product.sku,
    barcode: product.barcode || "",
    categoryId: product.categoryId || "",
    supplierId: product.supplierId || "",
    unit: product.unit,
    hsnCode: product.hsnCode || "",
    gstRate: String(product.gstRate ?? 0),
    price: amountInput(product.price),
    costPrice: amountInput(product.costPrice),
    reorderLevel: String(product.reorderLevel ?? 0),
    hasVariants: Boolean(product.hasVariants),
  };
}

function categoryFormFrom(category) {
  return {
    name: category?.name || "",
    parentId: category?.parentId || "",
  };
}

function variantFormFrom(variant) {
  return {
    sku: variant?.sku || "",
    size: variant?.attributes?.size || variant?.attributes?.Size || "",
    color: variant?.attributes?.color || variant?.attributes?.Color || "",
    price: amountInput(variant?.price),
    costPrice: amountInput(variant?.costPrice),
    barcode: variant?.barcode || "",
  };
}

function stockLabel(status) {
  if (status === "out_of_stock") return "Out of stock";
  if (status === "low_stock") return "Low stock";
  return "In stock";
}

function statusTone(status) {
  if (status === "out_of_stock") return "error";
  if (status === "low_stock") return "warning";
  return "active";
}

export function ProductsPage() {
  const { activeOrganizationId, role, user } = useAuth();
  const { notify } = useToast();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const canManage = role === "owner" || role === "manager";
  const [filters, setFilters] = useState({
    search: "",
    categoryId: "",
    supplierId: "",
    stockStatus: "",
    page: 1,
  });
  const [supplierFilterSearch, setSupplierFilterSearch] = useState("");
  const [productSupplierSearch, setProductSupplierSearch] = useState("");
  const [productDialog, setProductDialog] = useState(() =>
    searchParams.get("new") === "1" && canManage ? { id: null } : null
  );
  const [productForm, setProductForm] = useState({ ...initialProductForm });
  const [detailsId, setDetailsId] = useState(null);
  const [variantForm, setVariantForm] = useState(null);
  const [categoryDialog, setCategoryDialog] = useState(false);
  const [categoryForm, setCategoryForm] = useState({ name: "", parentId: "" });
  const [categoryEditing, setCategoryEditing] = useState(null);
  const [archiveTarget, setArchiveTarget] = useState(null);
  const [categoryArchiveTarget, setCategoryArchiveTarget] = useState(null);
  const [variantArchiveTarget, setVariantArchiveTarget] = useState(null);

  const productQuery = useQuery({
    queryKey: ["products", activeOrganizationId, user?.id, role, filters],
    queryFn: () => fetchProducts({
      page: filters.page,
      limit: 10,
      search: filters.search,
      ...(filters.categoryId ? { categoryId: filters.categoryId } : {}),
      ...(filters.supplierId ? { supplierId: filters.supplierId } : {}),
      ...(filters.stockStatus ? { stockStatus: filters.stockStatus } : {}),
    }),
    enabled: Boolean(activeOrganizationId),
  });
  const categoriesQuery = useQuery({
    queryKey: ["categories", activeOrganizationId],
    queryFn: fetchCategories,
    enabled: Boolean(activeOrganizationId),
  });
  const supplierFilterQuery = useQuery({
    queryKey: ["supplier-options", activeOrganizationId, "filter", supplierFilterSearch],
    queryFn: () => fetchSuppliers({ search: supplierFilterSearch, page: 1, limit: 100 }),
    enabled: Boolean(activeOrganizationId),
  });
  const productSupplierOptionsQuery = useQuery({
    queryKey: ["supplier-options", activeOrganizationId, "product", productSupplierSearch],
    queryFn: () => fetchSuppliers({ search: productSupplierSearch, page: 1, limit: 100 }),
    enabled: Boolean(activeOrganizationId && productDialog),
  });
  const productSupplierQuery = useQuery({
    queryKey: ["supplier", activeOrganizationId, productForm.supplierId],
    queryFn: () => fetchSupplier(productForm.supplierId),
    enabled: Boolean(activeOrganizationId && productDialog && productForm.supplierId),
  });
  const filterSupplierQuery = useQuery({
    queryKey: ["supplier", activeOrganizationId, filters.supplierId],
    queryFn: () => fetchSupplier(filters.supplierId),
    enabled: Boolean(activeOrganizationId && filters.supplierId),
  });
  const detailQuery = useQuery({
    queryKey: ["product", activeOrganizationId, user?.id, role, detailsId],
    queryFn: () => fetchProduct(detailsId),
    enabled: Boolean(activeOrganizationId && detailsId),
  });
  const variantsQuery = useQuery({
    queryKey: ["variants", activeOrganizationId, user?.id, role, detailsId],
    queryFn: () => fetchVariants(detailsId),
    enabled: Boolean(activeOrganizationId && detailsId && detailQuery.data?.product?.hasVariants),
  });

  function invalidateCatalog() {
    queryClient.invalidateQueries({ queryKey: ["products", activeOrganizationId] });
    queryClient.invalidateQueries({ queryKey: ["product", activeOrganizationId] });
    queryClient.invalidateQueries({ queryKey: ["variants", activeOrganizationId] });
    queryClient.invalidateQueries({ queryKey: ["dashboard-summary", activeOrganizationId] });
    queryClient.invalidateQueries({ queryKey: ["dashboard-low-stock", activeOrganizationId] });
  }

  const productMutation = useMutation({
    mutationFn: ({ id, payload }) => saveProduct(id, payload),
    onSuccess: (_, variables) => {
      notify(variables.id ? "Product updated" : "Product created");
      setProductDialog(null);
      invalidateCatalog();
    },
    onError: (error) => notify(getInventoryError(error, "Could not save product"), "error"),
  });
  const productArchiveMutation = useMutation({
    mutationFn: archiveProduct,
    onSuccess: () => {
      notify("Product archived");
      setArchiveTarget(null);
      invalidateCatalog();
    },
    onError: (error) => notify(getInventoryError(error, "Could not archive product"), "error"),
  });
  const categoryMutation = useMutation({
    mutationFn: ({ id, payload }) => saveCategory(id, payload),
    onSuccess: (_, variables) => {
      notify(variables.id ? "Category updated" : "Category created");
      setCategoryEditing(null);
      setCategoryForm({ name: "", parentId: "" });
      queryClient.invalidateQueries({ queryKey: ["categories", activeOrganizationId] });
      queryClient.invalidateQueries({ queryKey: ["products", activeOrganizationId] });
    },
    onError: (error) => notify(getInventoryError(error, "Could not save category"), "error"),
  });
  const categoryArchiveMutation = useMutation({
    mutationFn: archiveCategory,
    onSuccess: () => {
      notify("Category archived");
      setCategoryArchiveTarget(null);
      queryClient.invalidateQueries({ queryKey: ["categories", activeOrganizationId] });
      queryClient.invalidateQueries({ queryKey: ["products", activeOrganizationId] });
    },
    onError: (error) => notify(getInventoryError(error, "Could not archive category"), "error"),
  });
  const variantMutation = useMutation({
    mutationFn: ({ productId, id, payload }) => saveVariant(productId, id, payload),
    onSuccess: () => {
      notify(variantForm?.id ? "Variant updated" : "Variant created");
      setVariantForm(null);
      queryClient.invalidateQueries({ queryKey: ["variants", activeOrganizationId, detailsId] });
      queryClient.invalidateQueries({ queryKey: ["product", activeOrganizationId, detailsId] });
      invalidateCatalog();
    },
    onError: (error) => notify(getInventoryError(error, "Could not save variant"), "error"),
  });
  const variantArchiveMutation = useMutation({
    mutationFn: ({ productId, variantId }) => archiveVariant(productId, variantId),
    onSuccess: () => {
      notify("Variant archived");
      setVariantArchiveTarget(null);
      queryClient.invalidateQueries({ queryKey: ["variants", activeOrganizationId, detailsId] });
      queryClient.invalidateQueries({ queryKey: ["product", activeOrganizationId, detailsId] });
      invalidateCatalog();
    },
    onError: (error) => notify(getInventoryError(error, "Could not archive variant"), "error"),
  });

  const categories = categoriesQuery.data || [];
  const product = detailQuery.data?.product;
  const selectedProductVariants = variantsQuery.data || [];
  const rows = productQuery.data?.products || [];
  const pageInfo = productQuery.data?.pagination;
  const limits = productQuery.data?.limits;

  useEffect(() => {
    if (searchParams.get("new") === "1" && canManage) {
      const cleanParams = new URLSearchParams(searchParams);
      cleanParams.delete("new");
      setSearchParams(cleanParams, { replace: true });
    }
  }, [searchParams, setSearchParams, canManage]);

  function openProductForm(item) {
    setProductSupplierSearch("");
    setProductDialog(item ? { id: item.id } : { id: null });
    setProductForm(productFormFrom(item));
  }

  function updateProductField(event) {
    const { name, value, checked, type } = event.target;
    setProductForm((current) => ({ ...current, [name]: type === "checkbox" ? checked : value }));
  }

  function submitProduct(event) {
    event.preventDefault();
    try {
      const payload = {
        name: productForm.name.trim(),
        sku: productForm.sku.trim(),
        barcode: productForm.barcode.trim() || null,
        categoryId: productForm.categoryId || null,
        supplierId: productForm.supplierId || null,
        unit: productForm.unit,
        hsnCode: productForm.hsnCode.trim() || null,
        gstRate: Number(productForm.gstRate),
        price: rupeesToPaise(productForm.price),
        costPrice: productForm.costPrice.trim() ? rupeesToPaise(productForm.costPrice) : null,
        reorderLevel: Number(productForm.reorderLevel),
        hasVariants: productForm.hasVariants,
      };
      if (!Number.isSafeInteger(payload.reorderLevel) || payload.reorderLevel < 0) {
        throw new Error("Reorder level must be a non-negative whole number");
      }
      productMutation.mutate({ id: productDialog.id, payload });
    } catch (error) {
      notify(error.message || "Enter valid product details", "error");
    }
  }

  function beginCategoryEdit(category) {
    setCategoryEditing(category || null);
    setCategoryForm(categoryFormFrom(category));
  }

  function submitCategory(event) {
    event.preventDefault();
    categoryMutation.mutate({
      id: categoryEditing?.id,
      payload: { name: categoryForm.name.trim(), parentId: categoryForm.parentId || null },
    });
  }

  function beginVariantEdit(variant) {
    setVariantForm({ id: variant?.id || null, fields: variantFormFrom(variant) });
  }

  function submitVariant(event) {
    event.preventDefault();
    const fields = variantForm.fields;
    const attributes = {};
    if (fields.size.trim()) attributes.size = fields.size.trim();
    if (fields.color.trim()) attributes.color = fields.color.trim();
    try {
      const payload = {
        sku: fields.sku.trim(),
        attributes,
        price: fields.price.trim() ? rupeesToPaise(fields.price) : null,
        costPrice: fields.costPrice.trim() ? rupeesToPaise(fields.costPrice) : null,
        barcode: fields.barcode.trim() || null,
      };
      variantMutation.mutate({ productId: detailsId, id: variantForm.id, payload });
    } catch (error) {
      notify(error.message || "Enter valid variant details", "error");
    }
  }

  const columns = [
    {
      key: "product",
      header: "Product",
      render: (item) => (
        <button type="button" className="table-primary-link" onClick={() => setDetailsId(item.id)}>
          <strong>{item.name}</strong><small>{item.sku}</small>
        </button>
      ),
    },
    {
      key: "category",
      header: "Category",
      render: (item) => categories.find((category) => category.id === item.categoryId)?.name || "—",
    },
    { key: "price", header: "Price", render: (item) => formatRupees(item.price) },
    {
      key: "stock",
      header: "Stock",
      render: (item) => <span>{item.totalStock} <small>{item.unit}</small></span>,
    },
    {
      key: "status",
      header: "Status",
      render: (item) => <StatusBadge status={statusTone(item.stockStatus)}>{stockLabel(item.stockStatus)}</StatusBadge>,
    },
    ...(canManage ? [{
      key: "actions",
      header: "Actions",
      render: (item) => (
        <div className="table-actions">
          <button type="button" className="table-action" onClick={() => openProductForm(item)} aria-label={`Edit ${item.name}`}><Edit3 size={15} /></button>
          <button type="button" className="table-action" onClick={() => setArchiveTarget(item)} aria-label={`Archive ${item.name}`}><Archive size={15} /></button>
        </div>
      ),
    }] : []),
  ];

  const categoryOptions = [
    { value: "", label: "All categories" },
    ...categories.map((category) => ({ value: category.id, label: category.name })),
  ];
  const productSuppliers = productSupplierOptionsQuery.data?.suppliers || [];
  const filterSuppliers = supplierFilterQuery.data?.suppliers || [];
  const productSupplier = productSupplierQuery.data;
  const filterSupplier = filterSupplierQuery.data;
  const productSupplierOptions = [
    { value: "", label: "No supplier" },
    ...productSuppliers.map((supplier) => ({ value: supplier.id, label: supplier.name })),
    ...(productSupplier && !productSuppliers.some((supplier) => supplier.id === productSupplier.id)
      ? [{ value: productSupplier.id, label: productSupplier.name }]
      : []),
  ];
  const filterSupplierOptions = [
    { value: "", label: "All suppliers" },
    ...filterSuppliers.map((supplier) => ({ value: supplier.id, label: supplier.name })),
    ...(filterSupplier && !filterSuppliers.some((supplier) => supplier.id === filterSupplier.id)
      ? [{ value: filterSupplier.id, label: filterSupplier.name }]
      : []),
  ];
  const unitOptions = ["pcs", "kg", "g", "l", "ml", "box", "pack"].map((unit) => ({
    value: unit,
    label: unit,
  }));
  const gstOptions = [0, 5, 12, 18, 28].map((rate) => ({
    value: String(rate),
    label: `${rate}%`,
  }));

  return (
    <>
      <PageHeader
        eyebrow="CATALOG"
        title="Products"
        description="Manage product details, categories and variants."
        actions={canManage ? (
          <div className="dashboard-actions">
            <Button variant="secondary" onClick={() => setCategoryDialog(true)}><Tags size={16} /> Categories</Button>
            <Button onClick={() => openProductForm(null)}><Plus size={16} /> Add product</Button>
          </div>
        ) : null}
      />

      {limits ? (
        <div className="inventory-plan-note">
          {pageInfo ? `${pageInfo.total} matching products · ` : ""}Plan limit {limits.products.toLocaleString("en-IN")}
        </div>
      ) : null}

      <section className="inventory-toolbar" aria-label="Product filters">
        <TextInput
          id="products-search"
          label="Search products"
          placeholder="Search name or SKU"
          value={filters.search}
          onChange={(event) => setFilters((current) => ({ ...current, search: event.target.value, page: 1 }))}
        />
        <SelectInput
          id="products-category"
          label="Category"
          options={categoryOptions}
          value={filters.categoryId}
          onChange={(event) => setFilters((current) => ({ ...current, categoryId: event.target.value, page: 1 }))}
        />
        <TextInput
          id="products-supplier-search"
          label="Find supplier"
          placeholder="Search supplier names"
          value={supplierFilterSearch}
          onChange={(event) => setSupplierFilterSearch(event.target.value)}
        />
        <SelectInput
          id="products-supplier"
          label="Supplier"
          options={filterSupplierOptions}
          value={filters.supplierId}
          onChange={(event) => setFilters((current) => ({ ...current, supplierId: event.target.value, page: 1 }))}
        />
        <SelectInput
          id="products-stock-status"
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
      {supplierFilterQuery.isError ? (
        <ErrorState
          message={getInventoryError(supplierFilterQuery.error, "Supplier options could not be loaded")}
          onRetry={() => supplierFilterQuery.refetch()}
        />
      ) : null}

      {productQuery.isError ? (
        <ErrorState message={getInventoryError(productQuery.error, "Products could not be loaded")} onRetry={() => productQuery.refetch()} />
      ) : productQuery.isPending ? (
        <div className="inventory-loading" aria-label="Loading products">
          {Array.from({ length: 5 }, (_, index) => <Skeleton key={index} width="100%" height={42} />)}
        </div>
      ) : rows.length ? (
        <>
          <DataTable columns={columns} rows={rows} rowKey="id" />
          <div className="inventory-pagination">
            <span>Page {pageInfo.page} of {Math.max(pageInfo.totalPages, 1)} · {pageInfo.total} products</span>
            <div className="table-actions">
              <Button variant="secondary" disabled={filters.page <= 1} onClick={() => setFilters((current) => ({ ...current, page: current.page - 1 }))}>Previous</Button>
              <Button variant="secondary" disabled={filters.page >= pageInfo.totalPages} onClick={() => setFilters((current) => ({ ...current, page: current.page + 1 }))}>Next</Button>
            </div>
          </div>
        </>
      ) : (
        <div className="inventory-empty">
          <EmptyState
            icon={Box}
            title={filters.search || filters.categoryId || filters.supplierId || filters.stockStatus ? "No matching products" : "No products yet"}
            description={filters.search || filters.categoryId || filters.supplierId || filters.stockStatus
              ? "Try changing or clearing the filters."
              : "Add your first product to start building your catalog."}
            action={canManage && !filters.search && !filters.categoryId && !filters.supplierId && !filters.stockStatus
              ? <Button onClick={() => openProductForm(null)}><Plus size={16} /> Add product</Button>
              : null}
          />
        </div>
      )}

      <Modal
        open={Boolean(productDialog)}
        title={productDialog?.id ? "Edit product" : "Add product"}
        onClose={() => setProductDialog(null)}
        actions={null}
      >
        <form className="inventory-form" onSubmit={submitProduct}>
          <TextInput id="product-name" label="Product name" name="name" value={productForm.name} onChange={updateProductField} required maxLength={160} />
          <TextInput id="product-sku" label="SKU" name="sku" value={productForm.sku} onChange={updateProductField} required maxLength={80} />
          <TextInput id="product-barcode" label="Barcode (optional)" name="barcode" value={productForm.barcode} onChange={updateProductField} maxLength={128} />
          <SelectInput id="product-category" label="Category" name="categoryId" value={productForm.categoryId} onChange={updateProductField} options={[{ value: "", label: "Uncategorized" }, ...categories.map((category) => ({ value: category.id, label: category.name }))]} />
          <TextInput
            id="product-supplier-search"
            label="Find supplier"
            placeholder="Search supplier names"
            value={productSupplierSearch}
            onChange={(event) => setProductSupplierSearch(event.target.value)}
          />
          <SelectInput
            id="product-supplier"
            label="Supplier"
            name="supplierId"
            value={productForm.supplierId}
            onChange={updateProductField}
            options={productSupplierOptions}
            disabled={productSupplierOptionsQuery.isPending}
          />
          {productSupplierOptionsQuery.isError ? (
            <div className="error-state" role="alert">
              <p>{getInventoryError(productSupplierOptionsQuery.error, "Supplier options could not be loaded")}</p>
              <Button
                type="button"
                variant="secondary"
                onClick={() => productSupplierOptionsQuery.refetch()}
              >
                Retry supplier search
              </Button>
            </div>
          ) : null}
          {productSupplierQuery.isError ? (
            <div className="error-state" role="alert">
              <p>{getInventoryError(productSupplierQuery.error, "Selected supplier could not be loaded")}</p>
              <Button
                type="button"
                variant="secondary"
                onClick={() => productSupplierQuery.refetch()}
              >
                Retry selected supplier
              </Button>
            </div>
          ) : null}
          <SelectInput id="product-unit" label="Unit" name="unit" value={productForm.unit} onChange={updateProductField} options={unitOptions} />
          <TextInput id="product-price" label="Selling price" name="price" type="text" inputMode="decimal" placeholder="0.00" value={productForm.price} onChange={updateProductField} prefix="₹" hint="Use a non-negative amount with up to 2 decimal places (e.g. 125.50)." required />
          <TextInput id="product-cost" label="Cost price (optional)" name="costPrice" type="text" inputMode="decimal" placeholder="0.00" value={productForm.costPrice} onChange={updateProductField} prefix="₹" hint="Optional. Enter up to 2 decimal places; leave blank if unknown." />
          <TextInput id="product-reorder" label="Reorder level" name="reorderLevel" type="number" min="0" step="1" value={productForm.reorderLevel} onChange={updateProductField} />
          <TextInput id="product-hsn" label="HSN code (optional)" name="hsnCode" value={productForm.hsnCode} onChange={updateProductField} inputMode="numeric" maxLength={8} />
          <SelectInput id="product-gst" label="GST rate" name="gstRate" value={productForm.gstRate} onChange={updateProductField} options={gstOptions} />
          <label className="inventory-checkbox">
            <input type="checkbox" name="hasVariants" checked={productForm.hasVariants} onChange={updateProductField} />
            <span>Track this product using variants</span>
          </label>
          {productForm.hasVariants ? <p className="inventory-form-note">Add size, colour or other variants from product details after saving.</p> : null}
          <div className="inventory-form-actions">
            <Button type="button" variant="secondary" onClick={() => setProductDialog(null)}>Cancel</Button>
            <Button type="submit" loading={productMutation.isPending}>{productDialog?.id ? "Save changes" : "Create product"}</Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={categoryDialog}
        title="Manage categories"
        onClose={() => { setCategoryDialog(false); setCategoryEditing(null); }}
      >
        <form className="inventory-form inventory-form--compact" onSubmit={submitCategory}>
          <TextInput id="category-name" label={categoryEditing ? "Edit category" : "New category"} value={categoryForm.name} onChange={(event) => setCategoryForm((current) => ({ ...current, name: event.target.value }))} required maxLength={80} />
          <SelectInput
            id="category-parent"
            label="Parent category (optional)"
            value={categoryForm.parentId}
            onChange={(event) => setCategoryForm((current) => ({ ...current, parentId: event.target.value }))}
            options={[
              { value: "", label: "No parent" },
              ...categories
                .filter((category) => !category.parentId && category.id !== categoryEditing?.id)
                .map((category) => ({ value: category.id, label: category.name })),
            ]}
          />
          <div className="inventory-form-actions">
            {categoryEditing ? <Button type="button" variant="secondary" onClick={() => beginCategoryEdit(null)}>Cancel edit</Button> : null}
            <Button type="submit" loading={categoryMutation.isPending}>{categoryEditing ? "Save category" : "Add category"}</Button>
          </div>
        </form>
        {categoriesQuery.isError ? (
          <ErrorState message="Categories could not be loaded." onRetry={() => categoriesQuery.refetch()} />
        ) : categories.length ? (
          <div className="category-list">
            {categories.map((category) => (
              <div className="category-row" key={category.id}>
                <span>{category.parentId ? "↳ " : ""}{category.name}</span>
                <div className="table-actions">
                  <button type="button" className="table-action" onClick={() => beginCategoryEdit(category)} aria-label={`Edit ${category.name}`}><Edit3 size={15} /></button>
                  <button type="button" className="table-action" onClick={() => setCategoryArchiveTarget(category)} aria-label={`Archive ${category.name}`}><Archive size={15} /></button>
                </div>
              </div>
            ))}
          </div>
        ) : <p className="inventory-form-note">No categories created yet.</p>}
      </Modal>

      <Modal
        open={Boolean(detailsId)}
        title={variantForm ? (variantForm.id ? "Edit variant" : "Add variant") : "Product details"}
        onClose={() => { setDetailsId(null); setVariantForm(null); }}
      >
        {variantForm ? (
          <form className="inventory-form" onSubmit={submitVariant}>
            <TextInput id="variant-sku" label="Variant SKU" value={variantForm.fields.sku} onChange={(event) => setVariantForm((current) => ({ ...current, fields: { ...current.fields, sku: event.target.value } }))} required maxLength={80} />
            <TextInput id="variant-size" label="Size (optional)" value={variantForm.fields.size} onChange={(event) => setVariantForm((current) => ({ ...current, fields: { ...current.fields, size: event.target.value } }))} maxLength={80} />
            <TextInput id="variant-color" label="Colour (optional)" value={variantForm.fields.color} onChange={(event) => setVariantForm((current) => ({ ...current, fields: { ...current.fields, color: event.target.value } }))} maxLength={80} />
            <TextInput id="variant-price" label="Price override (optional)" type="text" inputMode="decimal" value={variantForm.fields.price} onChange={(event) => setVariantForm((current) => ({ ...current, fields: { ...current.fields, price: event.target.value } }))} prefix="₹" hint="Enter up to 2 decimal places, or leave blank to use the product price." />
            <TextInput id="variant-cost" label="Cost override (optional)" type="text" inputMode="decimal" value={variantForm.fields.costPrice} onChange={(event) => setVariantForm((current) => ({ ...current, fields: { ...current.fields, costPrice: event.target.value } }))} prefix="₹" hint="Optional. Enter up to 2 decimal places." />
            <TextInput id="variant-barcode" label="Barcode (optional)" value={variantForm.fields.barcode} onChange={(event) => setVariantForm((current) => ({ ...current, fields: { ...current.fields, barcode: event.target.value } }))} maxLength={128} />
            <div className="inventory-form-actions">
              <Button type="button" variant="secondary" onClick={() => setVariantForm(null)}>Cancel</Button>
              <Button type="submit" loading={variantMutation.isPending}>{variantForm.id ? "Save variant" : "Create variant"}</Button>
            </div>
          </form>
        ) : detailQuery.isPending ? (
          <div className="inventory-loading"><Skeleton width="100%" height={22} /><Skeleton width="80%" height={22} /></div>
        ) : detailQuery.isError ? (
          <ErrorState message={getInventoryError(detailQuery.error, "Product details could not be loaded")} onRetry={() => detailQuery.refetch()} />
        ) : product ? (
          <div className="product-detail">
            <dl className="product-detail__grid">
              <div><dt>SKU</dt><dd>{product.sku}</dd></div>
              <div><dt>Unit</dt><dd>{product.unit}</dd></div>
              <div><dt>Selling price</dt><dd>{formatRupees(product.price)}</dd></div>
              <div><dt>Total stock</dt><dd>{product.totalStock} {product.unit}</dd></div>
              <div><dt>Reorder level</dt><dd>{product.reorderLevel}</dd></div>
              <div><dt>Tracking</dt><dd>{product.hasVariants ? "Variants" : "Single product"}</dd></div>
            </dl>
            {product.stockByLocation?.length ? (
              <div className="product-detail__locations">
                <h3>Stock by location</h3>
                {product.stockByLocation.map((location) => <div key={location.id}><span>{location.name}</span><strong>{location.quantity}</strong></div>)}
              </div>
            ) : null}
            {product.hasVariants ? (
              <div className="product-detail__variants">
                <div className="category-row"><h3>Variants</h3>{canManage ? <Button variant="secondary" onClick={() => beginVariantEdit(null)}><Plus size={14} /> Add variant</Button> : null}</div>
                {variantsQuery.isError ? <ErrorState message="Variants could not be loaded." onRetry={() => variantsQuery.refetch()} /> : variantsQuery.isPending ? <Skeleton width="100%" height={36} /> : selectedProductVariants.length ? selectedProductVariants.map((variant) => (
                  <div className="category-row" key={variant.id}>
                    <span><strong>{variant.sku}</strong><small>{Object.entries(variant.attributes || {}).map(([key, value]) => `${key}: ${value}`).join(" · ") || "No attributes"}</small></span>
                    {canManage ? <div className="table-actions"><button type="button" className="table-action" onClick={() => beginVariantEdit(variant)} aria-label={`Edit variant ${variant.sku}`}><Edit3 size={15} /></button><button type="button" className="table-action" onClick={() => setVariantArchiveTarget(variant)} aria-label={`Archive variant ${variant.sku}`}><Archive size={15} /></button></div> : null}
                  </div>
                )) : <p className="inventory-form-note">No variants yet.</p>}
              </div>
            ) : null}
            <div className="inventory-form-actions">
              <Button variant="secondary" onClick={() => setDetailsId(null)}>Close</Button>
              {canManage ? <Button onClick={() => { setDetailsId(null); openProductForm(product); }}>Edit product</Button> : null}
            </div>
          </div>
        ) : null}
      </Modal>

      <ConfirmationDialog
        open={Boolean(archiveTarget)}
        title="Archive product?"
        message={`Archive ${archiveTarget?.name || "this product"}? It will remain in historical records. Products with stock cannot be archived.`}
        confirmLabel="Archive product"
        loading={productArchiveMutation.isPending}
        onCancel={() => setArchiveTarget(null)}
        onConfirm={() => productArchiveMutation.mutate(archiveTarget.id)}
      />
      <ConfirmationDialog
        open={Boolean(categoryArchiveTarget)}
        title="Archive category?"
        message={`Archive ${categoryArchiveTarget?.name || "this category"}? Categories assigned to active products or containing child categories cannot be archived.`}
        confirmLabel="Archive category"
        loading={categoryArchiveMutation.isPending}
        onCancel={() => setCategoryArchiveTarget(null)}
        onConfirm={() => categoryArchiveMutation.mutate(categoryArchiveTarget.id)}
      />
      <ConfirmationDialog
        open={Boolean(variantArchiveTarget)}
        title="Archive variant?"
        message={`Archive ${variantArchiveTarget?.sku || "this variant"}? Variants with stock cannot be archived.`}
        confirmLabel="Archive variant"
        loading={variantArchiveMutation.isPending}
        onCancel={() => setVariantArchiveTarget(null)}
        onConfirm={() => variantArchiveMutation.mutate({ productId: detailsId, variantId: variantArchiveTarget.id })}
      />
    </>
  );
}
