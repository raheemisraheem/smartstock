import mongoose from "mongoose";

const stockLevelSchema = new mongoose.Schema(
  {
    orgId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Organization",
      required: true,
    },
    locationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Location",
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
      default: 0,
      min: 0,
      required: true,
      validate: {
        validator: Number.isSafeInteger,
        message: "Quantity must be a non-negative integer",
      },
    },
    reorderLevel: {
      type: Number,
      default: null,
      min: 0,
      validate: {
        validator: (value) => value == null || Number.isSafeInteger(value),
        message: "Reorder level must be a non-negative integer",
      },
    },
    lowAlertOpen: { type: Boolean, default: false, required: true },
  },
  { timestamps: true }
);

stockLevelSchema.index(
  { orgId: 1, locationId: 1, productId: 1, variantId: 1 },
  { unique: true }
);
stockLevelSchema.index({ orgId: 1, locationId: 1, quantity: 1 });
stockLevelSchema.index({ orgId: 1, productId: 1 });

export default mongoose.model("StockLevel", stockLevelSchema);
