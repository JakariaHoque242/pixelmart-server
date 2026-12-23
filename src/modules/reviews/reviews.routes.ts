import { Router, Request, Response, NextFunction } from "express";
import { z } from "zod";
import { getCollections } from "../../config/db.js";
import { verifyAdmin, verifySeller, verifyToken } from "../../middlewares/auth.middleware.js";
import { AppError } from "../../middlewares/error.middleware.js";
import { isValidObjectId, parsePagination, toObjectId } from "../../utils/helpers.js";

const router = Router();

const reviewSchema = z.object({
  productId: z.string().min(1),
  rating: z.coerce.number().int().min(1).max(5),
  comment: z.string().min(5, "Review must be at least 5 characters").max(1000),
});

async function recalculateProductRating(productId: string) {
  const { reviews, products } = getCollections();
  const stats = await reviews
    .aggregate([
      { $match: { productId, isRemoved: { $ne: true } } },
      {
        $group: {
          _id: null,
          avgRating: { $avg: "$rating" },
          count: { $sum: 1 },
        },
      },
    ])
    .toArray();

  const avgRating = stats[0] ? Math.round(stats[0].avgRating * 10) / 10 : 0;
  const count = stats[0] ? stats[0].count : 0;

  await products.updateOne(
    { _id: toObjectId(productId) },
    { $set: { averageRating: avgRating, reviewCount: count, updatedAt: new Date() } }
  );
}

// =========================================================================
// Public: Featured Reviews for Home Page (at least 4 genuine reviews)
// =========================================================================
router.get("/featured", async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const { reviews } = getCollections();
    const list = await reviews
      .find({ isRemoved: { $ne: true }, rating: { $gte: 4 } })
      .sort({ createdAt: -1 })
      .limit(6)
      .toArray();
    res.json({ success: true, data: list });
  } catch (err) {
    next(err);
  }
});

// Public: Product reviews
router.get("/product/:productId", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const productId = String(req.params.productId);
    const { reviews } = getCollections();
    const list = await reviews
      .find({ productId, isRemoved: { $ne: true } })
      .sort({ createdAt: -1 })
      .toArray();
    res.json({ success: true, data: list });
  } catch (err) {
    next(err);
  }
});

// =========================================================================
// Buyer: My Reviews & Reviewable Products
// =========================================================================
router.get("/my-reviews", verifyToken, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { reviews, orders } = getCollections();

    const [myReviews, paidOrders] = await Promise.all([
      reviews.find({ buyerId: req.user!.id, isRemoved: { $ne: true } }).sort({ createdAt: -1 }).toArray(),
      orders.find({ buyerId: req.user!.id, paymentStatus: "paid" }).toArray(),
    ]);

    const reviewedProductIds = new Set(myReviews.map((r) => r.productId));
    const purchasedMap = new Map<string, { productId: string; productName: string; thumbnail: string }>();

    for (const order of paidOrders) {
      for (const item of order.items) {
        if (!reviewedProductIds.has(item.productId)) {
          purchasedMap.set(item.productId, {
            productId: item.productId,
            productName: item.productName,
            thumbnail: item.thumbnail,
          });
        }
      }
    }

    res.json({
      success: true,
      data: {
        reviews: myReviews,
        pendingReviewProducts: Array.from(purchasedMap.values()),
      },
    });
  } catch (err) {
    next(err);
  }
});

// Buyer: Create review (verified purchasers only, 1 per product, sellers cannot review own product)
router.post("/", verifyToken, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = reviewSchema.parse(req.body);
    if (!isValidObjectId(parsed.productId)) throw new AppError("Invalid product ID", 400);

    const { products, orders, reviews } = getCollections();
    const product = await products.findOne({ _id: toObjectId(parsed.productId) });
    if (!product) throw new AppError("Product not found", 404);

    if (product.sellerId === req.user!.id) {
      throw new AppError("Sellers cannot review their own products", 403);
    }

    const paidOrder = await orders.findOne({
      buyerId: req.user!.id,
      paymentStatus: "paid",
      "items.productId": parsed.productId,
    });
    if (!paidOrder) {
      throw new AppError("Only verified buyers who purchased this product can submit a review", 403);
    }

    const existing = await reviews.findOne({
      productId: parsed.productId,
      buyerId: req.user!.id,
    });
    if (existing) {
      throw new AppError("You have already reviewed this product. You can edit your existing review.", 409);
    }

    const now = new Date();
    const doc = {
      productId: parsed.productId,
      productName: product.name,
      buyerId: req.user!.id,
      buyerName: req.user!.name,
      buyerImage: req.user!.image || "",
      sellerId: product.sellerId,
      rating: parsed.rating,
      comment: parsed.comment.trim(),
      isRemoved: false,
      createdAt: now,
      updatedAt: now,
    };

    const result = await reviews.insertOne(doc);
    await recalculateProductRating(parsed.productId);

    res.status(201).json({
      success: true,
      data: { _id: result.insertedId, ...doc },
      message: "Review submitted successfully!",
    });
  } catch (err) {
    next(err);
  }
});

// Buyer: Update own review
router.patch("/:id", verifyToken, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = String(req.params.id);
    if (!isValidObjectId(id)) throw new AppError("Invalid review ID", 400);

    const parsed = reviewSchema.pick({ rating: true, comment: true }).partial().parse(req.body);
    const { reviews } = getCollections();

    const existing = await reviews.findOne({ _id: toObjectId(id) });
    if (!existing || existing.isRemoved) throw new AppError("Review not found", 404);
    if (existing.buyerId !== req.user!.id) {
      throw new AppError("Forbidden: You can only edit your own reviews", 403);
    }

    const updated = await reviews.findOneAndUpdate(
      { _id: toObjectId(id) },
      { $set: { ...parsed, updatedAt: new Date() } },
      { returnDocument: "after" }
    );
    await recalculateProductRating(existing.productId);

    res.json({ success: true, data: updated, message: "Review updated" });
  } catch (err) {
    next(err);
  }
});

// Buyer: Delete own review
router.delete("/:id", verifyToken, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = String(req.params.id);
    if (!isValidObjectId(id)) throw new AppError("Invalid review ID", 400);

    const { reviews } = getCollections();
    const existing = await reviews.findOne({ _id: toObjectId(id) });
    if (!existing) throw new AppError("Review not found", 404);
    if (existing.buyerId !== req.user!.id) {
      throw new AppError("Forbidden: You can only delete your own reviews", 403);
    }

    await reviews.deleteOne({ _id: toObjectId(id) });
    await recalculateProductRating(existing.productId);

    res.json({ success: true, message: "Review deleted" });
  } catch (err) {
    next(err);
  }
});

// =========================================================================
// Seller: Reviews on own products (read-only, filter by product & rating)
// =========================================================================
router.get("/seller/list", verifyToken, verifySeller, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { reviews } = getCollections();
    const productId = String(req.query.productId || "").trim();
    const rating = req.query.rating ? Number(req.query.rating) : null;

    const filter: Record<string, unknown> = {
      sellerId: req.user!.id,
      isRemoved: { $ne: true },
    };
    if (productId && productId !== "all") filter.productId = productId;
    if (rating && !Number.isNaN(rating)) filter.rating = rating;

    const list = await reviews.find(filter).sort({ createdAt: -1 }).toArray();
    res.json({ success: true, data: list });
  } catch (err) {
    next(err);
  }
});

// =========================================================================
// Admin: All Reviews & Moderation (requires moderation reason on removal)
// =========================================================================
router.get("/admin/all", verifyToken, verifyAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { reviews } = getCollections();
    const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>, 12);

    const filter = { isRemoved: { $ne: true } };
    const [items, total] = await Promise.all([
      reviews.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).toArray(),
      reviews.countDocuments(filter),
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
  "/admin/:id/remove",
  verifyToken,
  verifyAdmin,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = String(req.params.id);
      if (!isValidObjectId(id)) throw new AppError("Invalid review ID", 400);

      const { moderationReason } = z
        .object({
          moderationReason: z.string().min(5, "Moderation reason must be at least 5 characters"),
        })
        .parse(req.body);

      const { reviews } = getCollections();
      const existing = await reviews.findOne({ _id: toObjectId(id) });
      if (!existing) throw new AppError("Review not found", 404);

      await reviews.updateOne(
        { _id: toObjectId(id) },
        {
          $set: {
            isRemoved: true,
            moderationReason: moderationReason.trim(),
            updatedAt: new Date(),
          },
        }
      );
      await recalculateProductRating(existing.productId);

      res.json({ success: true, message: "Review removed with moderation reason logged" });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
