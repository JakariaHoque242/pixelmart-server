import { NextFunction, Request, Response } from "express";
import { fromNodeHeaders } from "better-auth/node";
import { createLocalJWKSet, JSONWebKeySet, jwtVerify } from "jose";
import { ObjectId } from "mongodb";
import { getAuth } from "../config/auth.js";
import { getCollections, getDB } from "../config/db.js";
import { env } from "../config/env.js";
import { AuthenticatedUser, UserRole } from "../types/index.js";

/**
 * Challenge 4: JWT Verification & Role-Based Access Control Middleware
 *
 * Verification Flow:
 * 1. Checks `Authorization: Bearer <jwt>` issued by Better Auth's `jwt()` plugin (`/api/auth/token`).
 *    Verifies the cryptographic signature locally against Better Auth's `jwks` collection in MongoDB
 *    (avoids network loopback latency and works seamlessly in serverless deployments).
 * 2. Falls back to Better Auth's HTTP-only session cookie via `auth.api.getSession()`.
 * 3. Always loads the live user record from MongoDB `users` collection to enforce:
 *    - Up-to-date RBAC role (`buyer`, `seller`, `admin`) — never trusts client-provided roles or IDs.
 *    - Immediate account blocking (`status === "blocked"` -> 403 Forbidden).
 */
async function resolveAuthenticatedUser(req: Request): Promise<AuthenticatedUser | null> {
  let verifiedUserId: string | null = null;
  let verifiedEmail: string | null = null;

  // 1. Check Bearer JWT token
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith("Bearer ")) {
    const token = authHeader.slice(7).trim();
    if (token) {
      const db = getDB();
      const jwksDocs = await db.collection("jwks").find({}).toArray();
      const keys = jwksDocs
        .map((doc) => {
          try {
            const parsed =
              typeof doc.publicKey === "string" ? JSON.parse(doc.publicKey) : doc.publicKey;
            return { ...parsed, kid: doc.id || doc._id?.toString() };
          } catch {
            return null;
          }
        })
        .filter(Boolean);

      if (keys.length > 0) {
        const jwks = createLocalJWKSet({ keys } as JSONWebKeySet);
        const { payload } = await jwtVerify(token, jwks, {
          issuer: env.betterAuthUrl,
          audience: env.betterAuthUrl,
        });
        verifiedUserId = typeof payload.sub === "string" ? payload.sub : null;
        verifiedEmail = typeof payload.email === "string" ? payload.email : null;
      }
    }
  }

  // 2. Fall back to Better Auth Session Cookie
  if (!verifiedUserId && !verifiedEmail) {
    const auth = getAuth();
    const session = await auth.api.getSession({
      headers: fromNodeHeaders(req.headers),
    });

    if (session?.user) {
      verifiedUserId = session.user.id;
      verifiedEmail = session.user.email;
    }
  }

  if (!verifiedUserId && !verifiedEmail) {
    return null;
  }

  // 3. Load live user from MongoDB (never trust stale claims)
  const { users } = getCollections();
  const query: Record<string, unknown>[] = [];
  if (verifiedUserId && ObjectId.isValid(verifiedUserId)) {
    query.push({ _id: new ObjectId(verifiedUserId) });
  }
  if (verifiedUserId) {
    query.push({ id: verifiedUserId });
  }
  if (verifiedEmail) {
    query.push({ email: verifiedEmail });
  }

  const userDoc = await users.findOne({ $or: query });
  if (!userDoc) {
    return null;
  }

  return {
    id: userDoc._id.toString(),
    email: userDoc.email,
    name: userDoc.name,
    image: userDoc.image || null,
    role: (userDoc.role || "buyer") as UserRole,
    status: userDoc.status || "active",
  };
}

export async function verifyToken(req: Request, res: Response, next: NextFunction) {
  try {
    const user = await resolveAuthenticatedUser(req);

    if (!user) {
      return res.status(401).json({
        success: false,
        message: "Unauthorized: Invalid, missing, or expired authentication token.",
      });
    }

    if (user.status === "blocked") {
      return res.status(403).json({
        success: false,
        code: "ACCOUNT_BLOCKED",
        message:
          "Your account has been blocked by an administrator. Contact support for assistance.",
      });
    }

    req.user = user;
    next();
  } catch (err) {
    const isExpired =
      err instanceof Error &&
      (err.name === "JWTExpired" || err.message.toLowerCase().includes("expired"));
    return res.status(401).json({
      success: false,
      code: isExpired ? "TOKEN_EXPIRED" : "INVALID_TOKEN",
      message: isExpired
        ? "Session expired. Please log in again."
        : "Invalid authentication token.",
    });
  }
}

export async function optionalAuth(req: Request, _res: Response, next: NextFunction) {
  try {
    const user = await resolveAuthenticatedUser(req);
    if (user && user.status !== "blocked") {
      req.user = user;
    }
  } catch {
    // Ignore invalid tokens on public optional-auth endpoints
  }
  next();
}

export function requireRoles(...roles: UserRole[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        message: "Unauthorized: Authentication required.",
      });
    }

    if (!roles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        code: "FORBIDDEN_ROLE",
        message: `Forbidden: Requires ${roles.join(" or ")} privileges.`,
      });
    }

    next();
  };
}

export const verifyAdmin = requireRoles("admin");
export const verifySeller = requireRoles("seller");
export const verifyBuyer = requireRoles("buyer");
export const verifyBuyerOrSeller = requireRoles("buyer", "seller", "admin");
