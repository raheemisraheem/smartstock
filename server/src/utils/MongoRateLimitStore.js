import { createHash } from "node:crypto";
import RateLimitBucket from "../models/RateLimitBucket.js";

export class MongoRateLimitStore {
  constructor(namespace) {
    this.namespace = namespace;
    this.windowMs = 60_000;
    this.localKeys = false;
    this.prefix = `smartstock:${namespace}:`;
  }

  init(options) {
    this.windowMs = options.windowMs;
  }

  getCounterId(key) {
    return createHash("sha256")
      .update(`${this.namespace}\0${key}`)
      .digest("hex");
  }

  async get(key) {
    const now = new Date();
    const record = await RateLimitBucket.findOne({
      _id: this.getCounterId(key),
      namespace: this.namespace,
      resetTime: { $gt: now },
    }).lean();
    if (!record) return undefined;
    return { totalHits: record.totalHits, resetTime: record.resetTime };
  }

  async increment(key) {
    const _id = this.getCounterId(key);

    for (let attempt = 0; attempt < 3; attempt += 1) {
      const now = new Date();
      const resetTime = new Date(now.getTime() + this.windowMs);
      const activeRecord = await RateLimitBucket.findOneAndUpdate(
        { _id, namespace: this.namespace, resetTime: { $gt: now } },
        { $inc: { totalHits: 1 } },
        { returnDocument: "after", lean: true }
      );
      if (activeRecord) return this.toRateLimitInfo(activeRecord);

      const expiredRecord = await RateLimitBucket.findOneAndUpdate(
        { _id, namespace: this.namespace, resetTime: { $lte: now } },
        { $set: { totalHits: 1, resetTime, expiresAt: resetTime } },
        { returnDocument: "after", lean: true }
      );
      if (expiredRecord) return this.toRateLimitInfo(expiredRecord);

      try {
        const newRecord = await RateLimitBucket.findOneAndUpdate(
          {
            _id,
            namespace: this.namespace,
            resetTime: { $exists: false },
          },
          {
            $setOnInsert: {
              namespace: this.namespace,
              totalHits: 1,
              resetTime,
              expiresAt: resetTime,
            },
          },
          { upsert: true, returnDocument: "after", lean: true }
        );
        if (newRecord?.namespace === this.namespace) {
          return this.toRateLimitInfo(newRecord);
        }
      } catch (error) {
        if (error?.code !== 11000) throw error;
      }
    }

    throw new Error("Unable to update the shared rate limit counter");
  }

  async decrement(key) {
    await RateLimitBucket.updateOne(
      {
        _id: this.getCounterId(key),
        namespace: this.namespace,
        resetTime: { $gt: new Date() },
        totalHits: { $gt: 0 },
      },
      { $inc: { totalHits: -1 } }
    );
  }

  async resetKey(key) {
    await RateLimitBucket.deleteOne({
      _id: this.getCounterId(key),
      namespace: this.namespace,
    });
  }

  async resetAll() {
    await RateLimitBucket.deleteMany({ namespace: this.namespace });
  }

  toRateLimitInfo(record) {
    return { totalHits: record.totalHits, resetTime: record.resetTime };
  }
}
