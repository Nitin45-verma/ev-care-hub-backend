import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const defaultEnvPath = path.resolve(__dirname, "../../.env");

dotenv.config({
  path: process.env.ENV_FILE
    ? path.resolve(process.env.ENV_FILE)
    : defaultEnvPath,
  quiet: true,
});

const REQUIRED_KEYS = [
  "NODE_ENV",
  "PORT",
  "CLIENT_URL",
  "MONGODB_URI",
  "JWT_ACCESS_SECRET",
  "JWT_REFRESH_SECRET",
];

const missing = REQUIRED_KEYS.filter((key) => {
  const value = process.env[key];
  return value === undefined || value.trim() === "";
});

if (missing.length > 0) {
  console.error(
    `Missing required environment variable(s): ${missing.join(", ")}. Copy server/.env.example to server/.env and set each value.`
  );
  process.exit(1);
}

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"], {
    error: "NODE_ENV must be development, test, or production",
  }),
  PORT: z
    .string()
    .regex(/^\d+$/, "PORT must be an integer")
    .transform((value) => Number(value))
    .refine((value) => value >= 1 && value <= 65535, "PORT must be between 1 and 65535"),
  CLIENT_URL: z
    .url({ error: "CLIENT_URL must be a valid URL" })
    .transform((value) => value.replace(/\/$/, "")),
  MONGODB_URI: z.string().min(1, "MONGODB_URI is required"),
  JWT_ACCESS_SECRET: z
    .string()
    .min(16, "JWT_ACCESS_SECRET must be at least 16 characters"),
  JWT_REFRESH_SECRET: z
    .string()
    .min(16, "JWT_REFRESH_SECRET must be at least 16 characters"),
});

const parsed = envSchema.safeParse({
  NODE_ENV: process.env.NODE_ENV.trim(),
  PORT: process.env.PORT.trim(),
  CLIENT_URL: process.env.CLIENT_URL.trim(),
  MONGODB_URI: process.env.MONGODB_URI.trim(),
  JWT_ACCESS_SECRET: process.env.JWT_ACCESS_SECRET.trim(),
  JWT_REFRESH_SECRET: process.env.JWT_REFRESH_SECRET.trim(),
});

if (!parsed.success) {
  const details = parsed.error.issues
    .map((issue) => {
      const key = issue.path.join(".") || "environment";
      return `${key}: ${issue.message}`;
    })
    .join("; ");
  console.error(`Invalid environment: ${details}`);
  process.exit(1);
}

export const env = parsed.data;
