import mongoose from "mongoose";

const categorySchema = new mongoose.Schema(
  {
    orgId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Organization",
      required: true,
    },
    name: { type: String, required: true, trim: true, maxlength: 80 },
    parentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Category",
      default: null,
    },
    isActive: { type: Boolean, default: true, required: true },
  },
  { timestamps: true }
);

categorySchema.index({ orgId: 1, name: 1 }, { unique: true });
categorySchema.index({ orgId: 1, parentId: 1, isActive: 1 });

export default mongoose.model("Category", categorySchema);
