import fs from "fs";
import path from "path";
import { Router, Request, Response, NextFunction } from "express";
import { z } from "zod";
import { getCollections } from "../../config/db.js";
import {
  optionalAuth,
  verifyAdmin,
  verifySeller,
  verifyToken,
} from "../../middlewares/auth.middleware.js";
import { AppError } from "../../middlewares/error.middleware.js";
import {
  PRIVATE_UPLOADS_DIR,
  uploadDigitalAsset,
} from "../../middlewares/upload.middleware.js";
import { isValidObjectId, parsePagination, slugify, toObjectId } from "../../utils/helpers.js";
import { ProductDoc } from "../../types/index.js";

const router = Router();

const createProductSchema = z.object({
  name: z.string().min(3).max(120),
  category: z.string().min(2).max(60),
  shortDescription: z.string().min(10).max(240),
  fullDescription: z.string().min(30).max(5000),
  thumbnail: z.string().url("Valid thumbnail image URL is required"),
  previewImages: z.array(z.string().url()).default([]),
  price: z.coerce.number().positive("Regular price must be greater than 0"),
  discountPrice: z.coerce.number().positive().nullable().optional(),
  tags: z.array(z.string().min(1)).default([]),
  fileType: z.string().min(2).max(40),
  fileSize: z.string().min(1).max(30),
  fileKey: z.string().min(3).optional(),
  fileName: z.string().min(2).optional(),
  version: z.string().max(30).optional().default("1.0.0"),
  updateNotes: z.string().max(500).optional().default("Initial release"),
});

// =========================================================================
// Public: Featured Products (MongoDB limit 6), Trending & Recent
// =========================================================================
router.get("/featured", async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const { products } = getCollections();
    const list = await products
      .find({ status: "approved" }, { projection: { fileKey: 0 } })
      .sort({ totalSales: -1, averageRating: -1 })
      .limit(6)
      .toArray();
    res.json({ success: true, data: list });
  } catch (err) {
    next(err);
  }
});

router.get("/trending", async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const { products } = getCollections();
    const list = await products
      .find({ status: "approved" }, { projection: { fileKey: 0 } })
      .sort({ totalSales: -1, reviewCount: -1 })
      .limit(6)
      .toArray();
    res.json({ success: true, data: list });
  } catch (err) {
    next(err);
  }
});

router.get("/recent", async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const { products } = getCollections();
    const list = await products
      .find({ status: "approved" }, { projection: { fileKey: 0 } })
      .sort({ createdAt: -1 })
      .limit(6)
      .toArray();
    res.json({ success: true, data: list });
  } catch (err) {
    next(err);
  }
});

// =========================================================================
// Challenge 1 & 2: Public Explore Products
// Server-side Search + Filter + Sort + Pagination working together
// =========================================================================
router.get("/", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { products } = getCollections();
    const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>, 9);

    const search = String(req.query.search || "").trim();
    const category = String(req.query.category || "").trim();
    const fileType = String(req.query.fileType || "").trim();
    const minPrice = req.query.minPrice !== undefined && req.query.minPrice !== "" ? Number(req.query.minPrice) : null;
    const maxPrice = req.query.maxPrice !== undefined && req.query.maxPrice !== "" ? Number(req.query.maxPrice) : null;
    const minRating = req.query.rating !== undefined && req.query.rating !== "" ? Number(req.query.rating) : null;
    const sort = String(req.query.sort || "newest").trim();

    const filter: Record<string, unknown> = { status: "approved" };

    if (search) {
      const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const regex = new RegExp(escaped, "i");
      filter.$or = [
        { name: regex },
        { shortDescription: regex },
        { fullDescription: regex },
        { tags: regex },
        { sellerName: regex },
        { category: regex },
        { fileType: regex },
      ];
    }

    if (category && category !== "all") {
      filter.category = { $regex: `^${category.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" };
    }

    if (fileType && fileType !== "all") {
      filter.fileType = { $regex: fileType.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" };
    }

    if (minPrice !== null || maxPrice !== null) {
      const priceCond: Record<string, number> = {};
      if (minPrice !== null && !Number.isNaN(minPrice)) priceCond.$gte = minPrice;
      if (maxPrice !== null && !Number.isNaN(maxPrice)) priceCond.$lte = maxPrice;
      if (Object.keys(priceCond).length > 0) filter.price = priceCond;
    }

    if (minRating !== null && !Number.isNaN(minRating) && minRating > 0) {
      filter.averageRating = { $gte: minRating };
    }

    let sortStage: Record<string, 1 | -1> = { createdAt: -1 };
    switch (sort) {
      case "price_asc":
        sortStage = { price: 1, createdAt: -1 };
        break;
      case "price_desc":
        sortStage = { price: -1, createdAt: -1 };
        break;
      case "best_selling":
        sortStage = { totalSales: -1, averageRating: -1 };
        break;
      case "newest":
      default:
        sortStage = { createdAt: -1 };
        break;
    }

    const [items, total, availableFileTypes] = await Promise.all([
      products
        .find(filter, { projection: { fileKey: 0 } })
        .sort(sortStage)
        .skip(skip)
        .limit(limit)
        .toArray(),
      products.countDocuments(filter),
      products.distinct("fileType", { status: "approved" }),
    ]);

    res.json({
      success: true,
      data: items,
      meta: {
        fileTypes: availableFileTypes,
      },
      pagination: {
        total,
        page,
        limit,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    });
  } catch (err) {
    next(err);
  }
});

// =========================================================================
// Seller: Upload private digital file
// =========================================================================
router.post(
  "/upload-asset",
  verifyToken,
  verifySeller,
  uploadDigitalAsset.single("file"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (!req.file) {
        throw new AppError("Digital product file is required", 400);
      }
      const sizeInMb = (req.file.size / (1024 * 1024)).toFixed(2);
      const ext = path.extname(req.file.originalname).replace(".", "").toUpperCase();

      res.status(201).json({
        success: true,
        data: {
          fileKey: req.file.filename,
          fileName: req.file.originalname,
          fileSize: Number(sizeInMb) >= 1 ? `${sizeInMb} MB` : `${Math.max(1, Math.round(req.file.size / 1024))} KB`,
          fileType: ext || "ZIP",
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

// =========================================================================
// Seller: List own products (with pagination)
// =========================================================================
router.get("/seller/my-products", verifyToken, verifySeller, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { products } = getCollections();
    const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>, 10);
    const status = String(req.query.status || "").trim();

    const filter: Record<string, unknown> = { sellerId: req.user!.id };
    if (status && ["pending", "approved", "rejected", "archived"].includes(status)) {
      filter.status = status;
    }

    const [items, total] = await Promise.all([
      products.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).toArray(),
      products.countDocuments(filter),
    ]);

    res.json({
      success: true,
      data: items,
      pagination: {
        total,
        page,
        limit,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    });
  } catch (err) {
    next(err);
  }
});

// =========================================================================
// Seller: Create new digital product (always saved with status: "pending")
// =========================================================================
router.post("/", verifyToken, verifySeller, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = createProductSchema.parse(req.body);

    if (parsed.discountPrice && parsed.discountPrice >= parsed.price) {
      throw new AppError("Discount price must be less than regular price", 400);
    }

    const { products, users } = getCollections();
    const seller = await users.findOne({ _id: toObjectId(req.user!.id) });

    const now = new Date();
    const uniqueSlug = `${slugify(parsed.name)}-${Date.now().toString(36)}`;
    const fileKey = parsed.fileKey || `private_${uniqueSlug}.${parsed.fileType.toLowerCase()}`;
    const fileName = parsed.fileName || `${slugify(parsed.name)}.${parsed.fileType.toLowerCase()}`;

    const doc: ProductDoc = {
      name: parsed.name,
      slug: uniqueSlug,
      category: parsed.category,
      shortDescription: parsed.shortDescription,
      fullDescription: parsed.fullDescription,
      thumbnail: parsed.thumbnail,
      previewImages: parsed.previewImages.length > 0 ? parsed.previewImages : [parsed.thumbnail],
      price: parsed.price,
      discountPrice: parsed.discountPrice ?? null,
      tags: parsed.tags,
      fileType: parsed.fileType.toUpperCase(),
      fileSize: parsed.fileSize,
      fileKey,
      fileName,
      sellerId: req.user!.id,
      sellerName: seller?.sellerApplication?.storeName || req.user!.name,
      sellerImage: req.user!.image || "",
      status: "pending", // Sellers can NEVER self-approve
      rejectionReason: "",
      totalSales: 0,
      averageRating: 0,
      reviewCount: 0,
      version: parsed.version || "1.0.0",
      updateNotes: parsed.updateNotes || "Initial release",
      createdAt: now,
      updatedAt: now,
    };

    const result = await products.insertOne(doc);
    res.status(201).json({
      success: true,
      data: { _id: result.insertedId, ...doc },
      message: "Product submitted for Admin approval!",
    });
  } catch (err) {
    next(err);
  }
});

// =========================================================================
// Seller: Update own product (core edits reset status to pending)
// =========================================================================
router.patch("/:id", verifyToken, verifySeller, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = String(req.params.id);
    if (!isValidObjectId(id)) throw new AppError("Invalid product ID", 400);

    const { products } = getCollections();
    const existing = await products.findOne({ _id: toObjectId(id) });
    if (!existing) throw new AppError("Product not found", 404);
    if (existing.sellerId !== req.user!.id) {
      throw new AppError("Forbidden: You can only update your own products", 403);
    }

    const parsed = createProductSchema.partial().parse(req.body);
    const nextPrice = parsed.price ?? existing.price;
    const nextDiscount = parsed.discountPrice !== undefined ? parsed.discountPrice : existing.discountPrice;
    if (nextDiscount && nextDiscount >= nextPrice) {
      throw new AppError("Discount price must be less than regular price", 400);
    }

    // Core updates return product to pending for re-approval
    const requiresReapproval = Boolean(
      parsed.name || parsed.fullDescription || parsed.price || parsed.fileKey || parsed.category
    );

    const update: Record<string, unknown> = {
      ...parsed,
      updatedAt: new Date(),
    };
    if (requiresReapproval) {
      update.status = "pending";
      update.rejectionReason = "";
    }

    const updated = await products.findOneAndUpdate(
      { _id: toObjectId(id) },
      { $set: update },
      { returnDocument: "after" }
    );

    res.json({
      success: true,
      data: updated,
      message: requiresReapproval
        ? "Product updated and submitted for re-approval"
        : "Product updated successfully",
    });
  } catch (err) {
    next(err);
  }
});

// Seller: Archive or delete own product
router.delete("/:id", verifyToken, verifySeller, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = String(req.params.id);
    if (!isValidObjectId(id)) throw new AppError("Invalid product ID", 400);

    const { products } = getCollections();
    const existing = await products.findOne({ _id: toObjectId(id) });
    if (!existing) throw new AppError("Product not found", 404);
    if (existing.sellerId !== req.user!.id) {
      throw new AppError("Forbidden: You can only delete your own products", 403);
    }

    if (existing.totalSales > 0) {
      // Preserve order history by archiving sold products
      await products.updateOne(
        { _id: toObjectId(id) },
        { $set: { status: "archived", updatedAt: new Date() } }
      );
      return res.json({
        success: true,
        message: "Product has existing sales and has been archived.",
      });
    }

    await products.deleteOne({ _id: toObjectId(id) });
    res.json({ success: true, message: "Product deleted successfully" });
  } catch (err) {
    next(err);
  }
});

// =========================================================================
// Admin: Product Management (list all, approve/reject/archive, delete)
// =========================================================================
router.get("/admin/all", verifyToken, verifyAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { products } = getCollections();
    const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>, 10);
    const status = String(req.query.status || "").trim();
    const search = String(req.query.search || "").trim();

    const filter: Record<string, unknown> = {};
    if (status && ["pending", "approved", "rejected", "archived"].includes(status)) {
      filter.status = status;
    }
    if (search) {
      const regex = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
      filter.$or = [{ name: regex }, { sellerName: regex }, { category: regex }];
    }

    const [items, total] = await Promise.all([
      products.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).toArray(),
      products.countDocuments(filter),
    ]);

    res.json({
      success: true,
      data: items,
      pagination: {
        total,
        page,
        limit,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    });
  } catch (err) {
    next(err);
  }
});

router.patch(
  "/admin/:id/status",
  verifyToken,
  verifyAdmin,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = String(req.params.id);
      if (!isValidObjectId(id)) throw new AppError("Invalid product ID", 400);

      const { status, rejectionReason } = z
        .object({
          status: z.enum(["approved", "rejected", "archived", "pending"]),
          rejectionReason: z.string().optional(),
        })
        .parse(req.body);

      if (status === "rejected" && (!rejectionReason || rejectionReason.trim().length < 5)) {
        throw new AppError("A rejection reason (at least 5 characters) is required when rejecting a product", 400);
      }

      const { products } = getCollections();
      const updated = await products.findOneAndUpdate(
        { _id: toObjectId(id) },
        {
          $set: {
            status,
            rejectionReason: status === "rejected" ? rejectionReason!.trim() : "",
            updatedAt: new Date(),
          },
        },
        { returnDocument: "after" }
      );
      if (!updated) throw new AppError("Product not found", 404);

      res.json({ success: true, data: updated, message: `Product status updated to ${status}` });
    } catch (err) {
      next(err);
    }
  }
);

router.delete("/admin/:id", verifyToken, verifyAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = String(req.params.id);
    if (!isValidObjectId(id)) throw new AppError("Invalid product ID", 400);

    const { products } = getCollections();
    const deleted = await products.deleteOne({ _id: toObjectId(id) });
    if (deleted.deletedCount === 0) throw new AppError("Product not found", 404);

    res.json({ success: true, message: "Product permanently deleted" });
  } catch (err) {
    next(err);
  }
});

// =========================================================================
// Secure Private Digital Asset Download (Verified Purchasers Only)
// =========================================================================
router.get("/:id/download", verifyToken, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = String(req.params.id);
    if (!isValidObjectId(id)) throw new AppError("Invalid product ID", 400);

    const { products, orders } = getCollections();
    const product = await products.findOne({ _id: toObjectId(id) });
    if (!product) throw new AppError("Product not found", 404);

    const isOwner = product.sellerId === req.user!.id;
    const isAdmin = req.user!.role === "admin";

    if (!isOwner && !isAdmin) {
      const paidOrder = await orders.findOne({
        buyerId: req.user!.id,
        paymentStatus: "paid",
        "items.productId": id,
      });

      if (!paidOrder) {
        throw new AppError("You must purchase this product before downloading it", 403);
      }
    }

    const safeKey = path.basename(product.fileKey || "");
    const filePath = path.join(PRIVATE_UPLOADS_DIR, safeKey);

    if (safeKey && fs.existsSync(filePath)) {
      res.setHeader("Content-Disposition", `attachment; filename="${product.fileName || safeKey}"`);
      return res.sendFile(filePath);
    }

    // Fallback for seeded demo products: stream a genuine digital license & asset manifest package
    const downloadFileName = `${product.slug}-pixelmart-package.txt`;
    const content = [
      `============================================================`,
      `PIXELMART DIGITAL PRODUCT LICENSE & ASSET PACKAGE`,
      `============================================================`,
      `Product: ${product.name}`,
      `Category: ${product.category}`,
      `Version: ${product.version || "1.0.0"}`,
      `File Type: ${product.fileType} (${product.fileSize})`,
      `Creator: ${product.sellerName}`,
      `Licensed To: ${req.user!.name} (${req.user!.email})`,
      `Downloaded At: ${new Date().toISOString()}`,
      `------------------------------------------------------------`,
      `Release Notes: ${product.updateNotes || "Initial release"}`,
      `Description: ${product.shortDescription}`,
      `------------------------------------------------------------`,
      `Thank you for purchasing on PixelMart!`,
      `============================================================`,
    ].join("\n");

    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${downloadFileName}"`);
    return res.send(content);
  } catch (err) {
    next(err);
  }
});

// =========================================================================
// Public: Single Product Details (Approved for guests; Owner/Admin sees any)
// =========================================================================
router.get("/:id", optionalAuth, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = String(req.params.id);
    if (!isValidObjectId(id)) throw new AppError("Invalid product ID", 400);

    const { products, users, orders } = getCollections();
    const product = await products.findOne(
      { _id: toObjectId(id) },
      { projection: { fileKey: 0 } }
    );

    if (!product) throw new AppError("Product not found", 404);

    const isOwner = req.user?.id === product.sellerId;
    const isAdmin = req.user?.role === "admin";

    if (product.status !== "approved" && !isOwner && !isAdmin) {
      throw new AppError("Product is not publicly available", 404);
    }

    const seller = isValidObjectId(product.sellerId)
      ? await users.findOne(
          { _id: toObjectId(product.sellerId) },
          {
            projection: {
              name: 1,
              image: 1,
              bio: 1,
              "sellerApplication.storeName": 1,
              "sellerVerification.status": 1,
            },
          }
        )
      : null;

    let hasPurchased = false;
    if (req.user) {
      const paidOrder = await orders.findOne({
        buyerId: req.user.id,
        paymentStatus: "paid",
        "items.productId": id,
      });
      hasPurchased = Boolean(paidOrder);
    }

    res.json({
      success: true,
      data: {
        ...product,
        sellerInfo: seller
          ? {
              id: seller._id.toString(),
              name: seller.name,
              storeName: seller.sellerApplication?.storeName || seller.name,
              image: seller.image,
              bio: seller.bio,
              isVerified: seller.sellerVerification?.status === "approved",
            }
          : null,
        hasPurchased,
      },
    });
  } catch (err) {
    next(err);
  }
});

export default router;
