import mongoose from "mongoose";

const counterSchema = new mongoose.Schema(
  {
    orgId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Organization",
      required: true,
    },
    year: {
      type: Number,
      min: 2000,
      required: true,
      validate: Number.isSafeInteger,
    },
    sequence: {
      type: Number,
      min: 0,
      default: 0,
      required: true,
      validate: {
        validator: (value) => Number.isSafeInteger(value) && value >= 0,
      },
    },
  },
  { timestamps: true }
);

counterSchema.index({ orgId: 1, year: 1 }, { unique: true });

export default mongoose.model("Counter", counterSchema);
