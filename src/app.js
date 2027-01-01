import cookieParser from "cookie-parser";
import cors from "cors";
import express from "express";
import helmet from "helmet";
import morgan from "morgan";
import { env } from "./config/env.js";
import { errorHandler, notFound } from "./middlewares/errorHandler.js";
import adminRoutes from "./routes/admin.routes.js";
import appointmentRoutes from "./routes/appointment.routes.js";
import { createAuthRouter } from "./routes/auth.routes.js";
import { createEnquiryRouter } from "./routes/enquiry.routes.js";
import healthRoutes from "./routes/health.routes.js";
import { createOrderRouter } from "./routes/order.routes.js";
import partRoutes from "./routes/part.routes.js";
import paymentRoutes from "./routes/payment.routes.js";
import scooterRoutes from "./routes/scooter.routes.js";
import settingsRoutes from "./routes/settings.routes.js";
import slotRoutes from "./routes/slot.routes.js";
import webhookRoutes from "./routes/webhook.routes.js";

export function createApp({
  authRateLimitOptions,
  checkoutRateLimitOptions,
  enquiryRateLimitOptions,
} = {}) {
  const app = express();

  app.disable("x-powered-by");
  app.set("trust proxy", env.TRUST_PROXY);
  app.use(helmet());
  app.use(
    cors({
      origin(origin, callback) {
        if (!origin || origin === env.CLIENT_URL) {
          callback(null, true);
          return;
        }
        callback(null, false);
      },
      credentials: true,
    })
  );
  app.use(cookieParser());
  app.use(morgan(env.NODE_ENV === "production" ? "combined" : "dev"));

  // Razorpay signs the raw request bytes. This must run before express.json.
  app.use(
    "/api/webhooks/razorpay",
    express.raw({ type: "application/json" }),
    webhookRoutes
  );

  app.use(express.json({ limit: "1mb" }));
  app.use(express.urlencoded({ extended: false }));

  app.use("/api", healthRoutes);
  app.use("/api/auth", createAuthRouter({ rateLimitOptions: authRateLimitOptions }));
  app.use("/api/parts", partRoutes);
  app.use("/api/scooters", scooterRoutes);
  app.use("/api/enquiries", createEnquiryRouter({ rateLimitOptions: enquiryRateLimitOptions }));
  app.use("/api/settings", settingsRoutes);
  app.use("/api/slots", slotRoutes);
  app.use("/api/appointments", appointmentRoutes);
  app.use("/api/orders", createOrderRouter({ rateLimitOptions: checkoutRateLimitOptions }));
  app.use("/api/payments", paymentRoutes);
  app.use("/api/admin", adminRoutes);

  app.use(notFound);
  app.use(errorHandler);

  return app;
}
