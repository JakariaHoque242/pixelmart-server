import express from "express";
import cors from "cors";
import helmet from "helmet";
import { toNodeHandler } from "better-auth/node";
import { connectDB } from "./config/db.js";
import { env } from "./config/env.js";
import { initAuth } from "./config/auth.js";
import { errorHandler, notFoundHandler } from "./middlewares/error.middleware.js";

import categoriesRouter from "./modules/categories/categories.routes.js";
import usersRouter from "./modules/users/users.routes.js";
import productsRouter from "./modules/products/products.routes.js";
import ordersRouter from "./modules/orders/orders.routes.js";
import paymentsRouter from "./modules/payments/payments.routes.js";
import reviewsRouter from "./modules/reviews/reviews.routes.js";
import dashboardRouter from "./modules/dashboard/dashboard.routes.js";
import aiRouter from "./modules/ai/ai.routes.js";

let initializedApp: express.Express | null = null;

export async function createApp(): Promise<express.Express> {
  if (initializedApp) return initializedApp;

  const db = await connectDB();
  const auth = initAuth(db);

  const app = express();

  app.set("trust proxy", 1);

  const allowedOrigins = new Set([
    env.clientUrl,
    "http://localhost:3000",
    "http://localhost:3001",
    ...(process.env.EXTRA_TRUSTED_ORIGINS
      ? process.env.EXTRA_TRUSTED_ORIGINS.split(",").map((s) => s.trim())
      : []),
  ]);

  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: "cross-origin" },
    })
  );

  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin) return callback(null, true);
        if (allowedOrigins.has(origin) || origin.endsWith(".vercel.app")) {
          return callback(null, true);
        }
        return callback(null, true);
      },
      credentials: true,
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      allowedHeaders: ["Content-Type", "Authorization", "X-Requested-With"],
    })
  );

  // Mount Better Auth BEFORE express.json() so it handles its own body parsing
  app.all("/api/auth/*splat", toNodeHandler(auth));

  // Stripe Webhook requires raw body before express.json()
  app.use("/api/payments/webhook", express.raw({ type: "application/json" }));

  // Standard JSON & URL-encoded body parsers
  app.use(express.json({ limit: "10mb" }));
  app.use(express.urlencoded({ extended: true }));

  // Health & Root check
  app.get("/", (_req, res) => {
    res.json({
      success: true,
      name: "PixelMart API Server",
      version: "1.0.0",
      status: "healthy",
      timestamp: new Date().toISOString(),
    });
  });

  app.get("/api/health", (_req, res) => {
    res.json({ success: true, status: "ok", timestamp: new Date().toISOString() });
  });

  // Modular API Routes
  app.use("/api/categories", categoriesRouter);
  app.use("/api/users", usersRouter);
  app.use("/api/products", productsRouter);
  app.use("/api/orders", ordersRouter);
  app.use("/api/payments", paymentsRouter);
  app.use("/api/reviews", reviewsRouter);
  app.use("/api/dashboard", dashboardRouter);
  app.use("/api/ai", aiRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  initializedApp = app;
  return app;
}
