import mongoose from "mongoose";

const safeInteger = (value) => Number.isSafeInteger(value);

const productSchema = new mongoose.Schema(
  {
    orgId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Organization",
      required: true,
    },
    name: { type: String, required: true, trim: true, maxlength: 160 },
    sku: { type: String, required: true, trim: true, uppercase: true, maxlength: 80 },
    barcode: { type: String, trim: true, maxlength: 128, default: null },
    categoryId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Category",
      default: null,
    },
    supplierId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Supplier",
      default: null,
    },
    unit: {
      type: String,
      enum: ["pcs", "kg", "g", "l", "ml", "box", "pack"],
      required: true,
    },
    hsnCode: { type: String, trim: true, match: /^\d{4,8}$/, default: null },
    gstRate: { type: Number, enum: [0, 5, 12, 18, 28], default: 0, required: true },
    price: {
      type: Number,
      required: true,
      min: 0,
      validate: { validator: safeInteger, message: "Price must be an integer paise value" },
    },
    costPrice: {
      type: Number,
      min: 0,
      default: null,
      validate: { validator: (value) => value == null || safeInteger(value), message: "Cost price must be an integer paise value" },
    },
    reorderLevel: {
      type: Number,
      default: 0,
      min: 0,
      validate: { validator: safeInteger, message: "Reorder level must be a non-negative integer" },
      required: true,
    },
    hasVariants: { type: Boolean, default: false, required: true },
    isActive: { type: Boolean, default: true, required: true },
    deletedAt: { type: Date, default: null },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
  },
  { timestamps: true }
);

productSchema.index({ orgId: 1, sku: 1 }, { unique: true });
productSchema.index({ orgId: 1, isActive: 1, deletedAt: 1, name: 1 });
productSchema.index({ orgId: 1, categoryId: 1, isActive: 1 });

export default mongoose.model("Product", productSchema);
