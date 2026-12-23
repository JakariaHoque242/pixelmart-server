# PixelMart Server — Digital Product Marketplace API

Modular **Express 5 + TypeScript + MongoDB** backend for **PixelMart**, a multi-vendor digital product marketplace with Better Auth (MongoDB Adapter + JWT), Stripe Checkout verification, Gemini AI product recommendations, and role-based access control.

## Live API URL
- Production: `https://pixelmart-server.vercel.app` (update after Vercel deployment)
- Health Check: `GET /api/health`

## Tech Stack & Packages
- **Express 5** (`express`) — Modular REST API framework
- **MongoDB Native Driver** (`mongodb`) — 6 core collections, aggregation pipelines, and compound/text indexes
- **Better Auth** (`better-auth`) — Authentication with MongoDB adapter, session cookies, and `jwt()` plugin
- **Jose** (`jose`) — Cryptographic JWT verification against Better Auth's JWKS keys stored in MongoDB
- **Stripe** (`stripe`) — Server-initiated Checkout Sessions, session verification, and webhook handling
- **Zod** (`zod`) — Strict request payload validation
- **Multer** (`multer`) — Private local storage for digital asset uploads
- **Helmet & CORS** (`helmet`, `cors`) — Security headers and cross-origin credentials handling
- **Google Gemini REST API** — AI-powered digital product recommendation engine

## How Better Auth Authentication is Verified by Express (Challenge 4)
1. **Issuance**: Better Auth is mounted at `/api/auth/*` with the `mongodbAdapter(db)` and `jwt()` plugin. When a user signs in, Better Auth issues an HTTP-only session cookie and exposes `/api/auth/token` for signed JWTs (public keys stored in the `jwks` collection).
2. **Verification (`verifyToken`)**:
   - Inspects `Authorization: Bearer <token>` and verifies the signature locally via `jose`'s `createLocalJWKSet` + `jwtVerify` against MongoDB's `jwks` collection (zero network loopback latency in serverless environments).
   - Falls back to Better Auth's `auth.api.getSession({ headers })` for cookie-authenticated requests.
   - Fetches the live user document from MongoDB `users` so role changes take effect immediately and blocked accounts (`status === "blocked"`) are rejected with `403 Forbidden`.
   - Never trusts client-provided `userId` or `role`.
3. **RBAC Middleware**: Reusable `verifyAdmin`, `verifySeller`, and `verifyBuyer` middlewares enforce strict role-based and resource-ownership authorization.

## Database Architecture & Optimization (Challenge 3)
Six core collections: `users`, `categories`, `products`, `orders`, `payments`, `reviews` (plus Better Auth's internal auth collections).
- **Indexes**: Text search index on `products`, compound indexes on `(status, category, price)`, `(status, totalSales)`, `(sellerId, status)`, `(buyerId, createdAt)`, `("items.sellerId", paymentStatus)`, unique `(productId, buyerId)` on `reviews`, and unique `orderNumber` on `orders`.
- **Aggregations**: Buyer, Seller, and Admin dashboard statistics, monthly revenue/earnings charts, user registration trends, and category distributions are computed directly via MongoDB Aggregation Pipelines.

## Environment Variables
Copy `.env.example` to `.env` and fill in:
```env
PORT=5000
CLIENT_URL=http://localhost:3000
SERVER_URL=http://localhost:5000
MONGODB_URI=mongodb+srv://...
MONGODB_DB_NAME=pixelmart
BETTER_AUTH_SECRET=your-32-char-secret
BETTER_AUTH_URL=http://localhost:5000
STRIPE_SECRET_KEY=sk_test_...
GEMINI_API_KEY=your-gemini-api-key
```

## Scripts
```bash
npm install
npm run seed      # Seeds Admin, Sellers, Buyers, Categories, 12+ Products, Orders, Reviews & Coupons
npm run dev       # Start development server with tsx watch
npm run build     # Compile TypeScript
npm run start     # Start production server
```

## Demo Credentials (after `npm run seed`)
- **Admin**: `admin@pixelmart.dev` / `Admin123`
- **Seller**: `elena@pixelmart.dev` / `Seller123`
- **Buyer**: `alex@pixelmart.dev` / `Buyer123`
