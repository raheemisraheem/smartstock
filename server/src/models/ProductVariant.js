import mongoose from "mongoose";

const safeInteger = (value) => Number.isSafeInteger(value);

const productVariantSchema = new mongoose.Schema(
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
    sku: { type: String, required: true, trim: true, uppercase: true, maxlength: 80 },
    attributes: { type: Map, of: String, default: () => ({}) },
    price: {
      type: Number,
      min: 0,
      default: null,
      validate: { validator: (value) => value == null || safeInteger(value), message: "Price must be an integer paise value" },
    },
    costPrice: {
      type: Number,
      min: 0,
      default: null,
      validate: { validator: (value) => value == null || safeInteger(value), message: "Cost price must be an integer paise value" },
    },
    barcode: { type: String, trim: true, maxlength: 128, default: null },
    isActive: { type: Boolean, default: true, required: true },
  },
  { timestamps: true }
);

productVariantSchema.index({ orgId: 1, sku: 1 }, { unique: true });
productVariantSchema.index({ orgId: 1, productId: 1, isActive: 1 });

export default mongoose.model("ProductVariant", productVariantSchema);
