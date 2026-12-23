import { betterAuth } from "better-auth";
import { mongodbAdapter } from "better-auth/adapters/mongodb";
import { jwt } from "better-auth/plugins";
import { Db } from "mongodb";
import { env } from "./env.js";

let authInstance: ReturnType<typeof createBetterAuth> | null = null;

function createBetterAuth(db: Db) {
  const socialProviders: Record<string, { clientId: string; clientSecret: string }> = {};

  if (env.googleClientId && env.googleClientSecret) {
    socialProviders.google = {
      clientId: env.googleClientId,
      clientSecret: env.googleClientSecret,
    };
  }

  return betterAuth({
    secret: env.betterAuthSecret,
    baseURL: env.betterAuthUrl,
    basePath: "/api/auth",
    database: mongodbAdapter(db),
    trustedOrigins: [
      env.clientUrl,
      "http://localhost:3000",
      "http://localhost:3001",
      ...(process.env.EXTRA_TRUSTED_ORIGINS
        ? process.env.EXTRA_TRUSTED_ORIGINS.split(",").map((s) => s.trim())
        : []),
    ],
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: false,
      minPasswordLength: 6,
    },
    socialProviders,
    user: {
      modelName: "users",
      additionalFields: {
        role: {
          type: "string",
          required: false,
          defaultValue: "buyer",
          input: false, // Prevents self-escalation via registration or update
        },
        status: {
          type: "string",
          required: false,
          defaultValue: "active",
          input: false, // Prevents self-unblocking
        },
        phone: {
          type: "string",
          required: false,
          defaultValue: "",
        },
        bio: {
          type: "string",
          required: false,
          defaultValue: "",
        },
      },
    },
    session: {
      expiresIn: 60 * 60 * 24 * 7, // 7 days
      updateAge: 60 * 60 * 24, // 1 day
      cookieCache: {
        enabled: true,
        maxAge: 60 * 5,
      },
    },
    advanced: {
      defaultCookieAttributes: {
        sameSite: env.nodeEnv === "production" ? "none" : "lax",
        secure: env.nodeEnv === "production",
        httpOnly: true,
      },
    },
    plugins: [
      jwt({
        jwt: {
          expirationTime: "7d",
          definePayload: ({ user }) => ({
            sub: user.id,
            email: user.email,
            name: user.name,
            role: (user as Record<string, unknown>).role || "buyer",
          }),
        },
      }),
    ],
  });
}

export function initAuth(db: Db) {
  if (!authInstance) {
    authInstance = createBetterAuth(db);
  }
  return authInstance;
}

export function getAuth() {
  if (!authInstance) {
    throw new Error("Better Auth not initialized. Call initAuth(db) first.");
  }
  return authInstance;
}
