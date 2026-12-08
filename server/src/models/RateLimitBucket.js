import mongoose from "mongoose";

const rateLimitBucketSchema = new mongoose.Schema(
  {
    _id: { type: String, required: true },
    namespace: { type: String, required: true },
    totalHits: { type: Number, required: true, min: 0 },
    resetTime: { type: Date, required: true },
    expiresAt: { type: Date, required: true, expires: 0 },
  },
  { versionKey: false, collection: "rate_limit_buckets" }
);

rateLimitBucketSchema.index({ namespace: 1 });

export default mongoose.model("RateLimitBucket", rateLimitBucketSchema);
