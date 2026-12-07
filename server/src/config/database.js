import mongoose from "mongoose";
import { getConfig } from "./env.js";

export async function connectDatabase() {
  const { mongoUri } = getConfig();
  await mongoose.connect(mongoUri);
  return mongoose.connection;
}
