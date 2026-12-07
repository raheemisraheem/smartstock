import mongoose from "mongoose";

const safeInteger = (value) => Number.isSafeInteger(value);

const stockLogSchema = new mongoose.Schema(
  {
    orgId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Organization",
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
    locationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Location",
      required: true,
    },
    movementType: {
      type: String,
      enum: ["RESTOCK", "SALE", "ADJUSTMENT", "DAMAGE"],
      required: true,
    },
    quantityDelta: {
      type: Number,
      required: true,
      validate: { validator: safeInteger, message: "Quantity delta must be a safe integer" },
    },
    quantityBefore: {
      type: Number,
      required: true,
      min: 0,
      validate: { validator: safeInteger, message: "Previous quantity must be a non-negative safe integer" },
    },
    quantityAfter: {
      type: Number,
      required: true,
      min: 0,
      validate: { validator: safeInteger, message: "Resulting quantity must be a non-negative safe integer" },
    },
    reason: { type: String, trim: true, maxlength: 500, default: null },
    referenceNumber: { type: String, trim: true, maxlength: 100, default: null },
    idempotencyKey: { type: String, required: true, maxlength: 64 },
    requestHash: { type: String, required: true, match: /^[a-f\d]{64}$/i },
    performedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    createdAt: { type: Date, default: Date.now, required: true },
  },
  { versionKey: false }
);

stockLogSchema.index({ orgId: 1, idempotencyKey: 1 }, { unique: true });
stockLogSchema.index({ orgId: 1, createdAt: -1, _id: -1 });
stockLogSchema.index({ orgId: 1, productId: 1, createdAt: -1 });
stockLogSchema.index({ orgId: 1, locationId: 1, createdAt: -1 });
stockLogSchema.index({ orgId: 1, movementType: 1, createdAt: -1 });

export default mongoose.model("StockLog", stockLogSchema);
