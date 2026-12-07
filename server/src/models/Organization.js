import mongoose from "mongoose";

const organizationSchema = new mongoose.Schema(
  {
    shopName: { type: String, required: true, trim: true, maxlength: 120 },
    ownerUserId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    plan: { type: String, enum: ["free", "pro", "business"], default: "free", required: true },
    planStatus: {
      type: String,
      enum: ["active", "inactive"],
      default: "active",
      required: true,
    },
    planStartedAt: { type: Date, default: Date.now, required: true },
    planUpdatedAt: { type: Date, default: Date.now, required: true },
    inventoryWriteVersion: { type: Number, default: 0, required: true },
  },
  { timestamps: true }
);

export default mongoose.model("Organization", organizationSchema);
