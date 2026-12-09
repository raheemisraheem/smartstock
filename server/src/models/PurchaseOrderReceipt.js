import mongoose from "mongoose";

const receiptItemSchema = new mongoose.Schema(
  {
    itemId: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
    },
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
    quantity: {
      type: Number,
      required: true,
      min: 1,
      validate: {
        validator: (value) => Number.isSafeInteger(value) && value > 0,
        message: "Received quantity must be a positive safe integer",
      },
    },
  },
  { _id: false }
);

const purchaseOrderReceiptSchema = new mongoose.Schema(
  {
    orgId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Organization",
      required: true,
    },
    purchaseOrderId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "PurchaseOrder",
      required: true,
    },
    idempotencyKey: { type: String, required: true, maxlength: 64 },
    requestHash: { type: String, required: true, match: /^[a-f\d]{64}$/i },
    items: { type: [receiptItemSchema], required: true },
    performedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    createdAt: { type: Date, default: Date.now, required: true },
  },
  { versionKey: false }
);

purchaseOrderReceiptSchema.index(
  { orgId: 1, idempotencyKey: 1 },
  { unique: true }
);
purchaseOrderReceiptSchema.index({ orgId: 1, purchaseOrderId: 1, createdAt: -1 });

export default mongoose.model("PurchaseOrderReceipt", purchaseOrderReceiptSchema);
