import mongoose from "mongoose";
import { getConfig } from "./env.js";

const cacheKey = Symbol.for("smartstock.mongoConnection");
const cache = globalThis[cacheKey] || (globalThis[cacheKey] = {
  promise: null,
  mongoUri: null,
});

export async function connectDatabase() {
  const { mongoUri } = getConfig();

  if (mongoose.connection.readyState === 1) {
    return mongoose.connection;
  }
  if (mongoose.connection.readyState === 2) {
    return mongoose.connection.asPromise();
  }
  if (mongoose.connection.readyState === 0 && cache.promise) {
    cache.promise = null;
    cache.mongoUri = null;
  }
  if (cache.promise && cache.mongoUri !== mongoUri) {
    throw new Error("MongoDB URI cannot change while a connection is cached");
  }
  if (!cache.promise) {
    cache.mongoUri = mongoUri;
    cache.promise = mongoose
      .connect(mongoUri, {
        maxPoolSize: 10,
        minPoolSize: 0,
        maxIdleTimeMS: 10_000,
        serverSelectionTimeoutMS: 10_000,
      })
      .then(() => mongoose.connection)
      .catch((error) => {
        cache.promise = null;
        cache.mongoUri = null;
        throw error;
      });
  }
  return cache.promise;
}
