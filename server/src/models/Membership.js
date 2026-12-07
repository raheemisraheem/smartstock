import mongoose from "mongoose";

const membershipSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    orgId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Organization",
      required: true,
    },
    role: {
      type: String,
      enum: ["owner", "manager", "staff"],
      required: true,
    },
    status: {
      type: String,
      enum: ["active", "suspended", "removed"],
      default: "active",
      required: true,
    },
  },
  { timestamps: true }
);

membershipSchema.index({ orgId: 1, userId: 1 }, { unique: true });
membershipSchema.index(
  { orgId: 1 },
  { unique: true, partialFilterExpression: { role: "owner" } }
);

export default mongoose.model("Membership", membershipSchema);
