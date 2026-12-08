import mongoose from "mongoose";

const supplierSchema = new mongoose.Schema(
  {
    orgId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Organization",
      required: true,
    },
    name: { type: String, required: true, trim: true, maxlength: 160 },
    contactName: { type: String, trim: true, maxlength: 120, default: null },
    email: { type: String, trim: true, lowercase: true, maxlength: 254, default: null },
    phone: { type: String, trim: true, maxlength: 30, default: null },
    gstin: { type: String, trim: true, uppercase: true, maxlength: 15, default: null },
    address: { type: String, trim: true, maxlength: 500, default: null },
    leadTimeDays: {
      type: Number,
      min: 0,
      default: 0,
      validate: {
        validator: Number.isSafeInteger,
        message: "Lead time must be a non-negative whole number",
      },
    },
    isActive: { type: Boolean, default: true, required: true },
  },
  { timestamps: true }
);

supplierSchema.index({ orgId: 1, isActive: 1, name: 1 });

export default mongoose.model("Supplier", supplierSchema);
