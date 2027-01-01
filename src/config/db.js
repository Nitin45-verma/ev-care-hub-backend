import mongoose from "mongoose";
import { env } from "./env.js";
import dns from 'node:dns';

if (env.NODE_ENV !== "production") {
  dns.setServers(["8.8.8.8", "1.1.1.1"]);
}

function safeDbMessage(error) {
  const message = error instanceof Error ? error.message : "Unknown database error";
  return message.replace(/mongodb(?:\+srv)?:\/\/\S+/gi, "mongodb://***");
}

export async function connectDb() {
  mongoose.set("strictQuery", true);
  try {
    await mongoose.connect(env.MONGODB_URI);
  } catch (error) {
    const wrapped = new Error(safeDbMessage(error));
    wrapped.cause = error;
    throw wrapped;
  }
  console.log("MongoDB connected");
}
