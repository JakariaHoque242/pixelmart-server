import { Collection, Db, MongoClient } from "mongodb";
import { env } from "./env.js";
import {
  CategoryDoc,
  OrderDoc,
  PaymentDoc,
  ProductDoc,
  ReviewDoc,
  UserDoc,
} from "../types/index.js";

let client: MongoClient | null = null;
let dbInstance: Db | null = null;
let indexesCreated = false;

export async function connectDB(): Promise<Db> {
  if (dbInstance) return dbInstance;

  if (!client) {
    client = new MongoClient(env.mongodbUri, {
      maxPoolSize: 10,
      serverSelectionTimeoutMS: 8000,
    });
    await client.connect();
  }

  dbInstance = client.db(env.mongodbDbName);

  if (!indexesCreated) {
    await ensureIndexes(dbInstance);
    indexesCreated = true;
  }

  return dbInstance;
}

export function getDB(): Db {
  if (!dbInstance) {
    throw new Error("Database not initialized. Call connectDB() first.");
  }
  return dbInstance;
}

export function getCollections() {
  const db = getDB();
  return {
    users: db.collection<UserDoc>("users"),
    categories: db.collection<CategoryDoc>("categories"),
    products: db.collection<ProductDoc>("products"),
    orders: db.collection<OrderDoc>("orders"),
    payments: db.collection<PaymentDoc>("payments"),
    reviews: db.collection<ReviewDoc>("reviews"),
  };
}

/**
 * Challenge 3: MongoDB Indexing for query optimization across
 * search, filtering, sorting, pagination, and dashboard aggregations.
 */
async function ensureIndexes(db: Db) {
  try {
    const products: Collection<ProductDoc> = db.collection("products");
    const orders: Collection<OrderDoc> = db.collection("orders");
    const payments: Collection<PaymentDoc> = db.collection("payments");
    const reviews: Collection<ReviewDoc> = db.collection("reviews");
    const users: Collection<UserDoc> = db.collection("users");
    const categories: Collection<CategoryDoc> = db.collection("categories");

    await Promise.all([
      // Product search, filter, sort & seller queries
      products.createIndex(
        { name: "text", shortDescription: "text", fullDescription: "text", tags: "text" },
        { name: "products_text_search" }
      ),
      products.createIndex({ status: 1, category: 1, price: 1 }),
      products.createIndex({ status: 1, totalSales: -1 }),
      products.createIndex({ status: 1, createdAt: -1 }),
      products.createIndex({ status: 1, fileType: 1, averageRating: -1 }),
      products.createIndex({ sellerId: 1, status: 1, createdAt: -1 }),

      // Orders & Seller sales aggregations
      orders.createIndex({ buyerId: 1, createdAt: -1 }),
      orders.createIndex({ "items.sellerId": 1, paymentStatus: 1, createdAt: -1 }),
      orders.createIndex({ orderNumber: 1 }, { unique: true }),
      orders.createIndex({ paymentStatus: 1, createdAt: -1 }),

      // Payments lookup & auditing
      payments.createIndex({ transactionId: 1 }),
      payments.createIndex({ orderId: 1 }),
      payments.createIndex({ status: 1, createdAt: -1 }),

      // Reviews uniqueness per buyer+product & seller review listing
      reviews.createIndex({ productId: 1, buyerId: 1 }, { unique: true }),
      reviews.createIndex({ sellerId: 1, createdAt: -1 }),
      reviews.createIndex({ productId: 1, isRemoved: 1, createdAt: -1 }),

      // Users & Seller applications
      users.createIndex({ email: 1 }, { unique: true }),
      users.createIndex({ role: 1, status: 1 }),
      users.createIndex({ "sellerApplication.status": 1 }),

      // Categories
      categories.createIndex({ slug: 1 }, { unique: true }),
      categories.createIndex({ isActive: 1 }),
    ]);
  } catch (err) {
    console.warn("[MongoDB Indexes] Warning while ensuring indexes:", err);
  }
}

export async function closeDB() {
  if (client) {
    await client.close();
    client = null;
    dbInstance = null;
    indexesCreated = false;
  }
}
