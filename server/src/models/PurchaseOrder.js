import mongoose from "mongoose";

const safeInteger = (value) => Number.isSafeInteger(value);

const purchaseOrderItemSchema = new mongoose.Schema({
  productId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "Product",
    required: true,
  },
  variantId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "ProductVariant",
    default: null,
  },
  qtyOrdered: {
    type: Number,
    min: 1,
    required: true,
    validate: {
      validator: function (value) {
        return (
          safeInteger(value) &&
          value > 0 &&
          safeInteger(this.qtyReceived) &&
          this.qtyReceived >= 0 &&
          this.qtyReceived <= value
        );
      },
      message: "Ordered quantity must be a positive safe integer at least as large as received quantity",
    },
  },
  qtyReceived: {
    type: Number,
    min: 0,
    default: 0,
    required: true,
    validate: {
      validator: function (value) {
        return (
          safeInteger(value) &&
          value >= 0 &&
          safeInteger(this.qtyOrdered) &&
          value <= this.qtyOrdered
        );
      },
      message: "Received quantity must be a non-negative safe integer no greater than ordered quantity",
    },
  },
  unitCost: {
    type: Number,
    min: 0,
    required: true,
    validate: {
      validator: (value) => safeInteger(value) && value >= 0,
      message: "Unit cost must be a non-negative integer paise value",
    },
  },
});

const purchaseOrderSchema = new mongoose.Schema(
  {
    orgId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Organization",
      required: true,
    },
    poNumber: {
      type: String,
      required: true,
      trim: true,
      match: /^PO-\d{4}-\d{4,}$/,
    },
    idempotencyKey: { type: String, maxlength: 36 },
    requestHash: { type: String, match: /^[a-f\d]{64}$/i },
    supplierId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Supplier",
      required: true,
    },
    locationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Location",
      required: true,
    },
    status: {
      type: String,
      enum: ["draft", "sent", "partially_received", "received", "cancelled"],
      default: "draft",
      required: true,
    },
    items: {
      type: [purchaseOrderItemSchema],
      required: true,
      validate: {
        validator: (items) => items.length > 0 && items.length <= 100,
        message: "A purchase order must contain between 1 and 100 items",
      },
    },
    totalCost: {
      type: Number,
      min: 0,
      required: true,
      validate: {
        validator: (value) => safeInteger(value) && value >= 0,
        message: "Total cost must be a non-negative integer paise value",
      },
    },
    sentAt: { type: Date, default: null },
    cancelledAt: { type: Date, default: null },
  },
  { timestamps: true }
);

purchaseOrderSchema.index({ orgId: 1, poNumber: 1 }, { unique: true });
purchaseOrderSchema.index(
  { orgId: 1, idempotencyKey: 1 },
  {
    unique: true,
    partialFilterExpression: { idempotencyKey: { $type: "string" } },
  }
);
purchaseOrderSchema.index({ orgId: 1, status: 1, createdAt: -1 });
purchaseOrderSchema.index({ orgId: 1, supplierId: 1, createdAt: -1 });
purchaseOrderSchema.index({ orgId: 1, locationId: 1, status: 1 });
purchaseOrderSchema.index({ orgId: 1, "items.productId": 1, status: 1 });
purchaseOrderSchema.index({ orgId: 1, "items.variantId": 1, status: 1 });

export default mongoose.model("PurchaseOrder", purchaseOrderSchema);
