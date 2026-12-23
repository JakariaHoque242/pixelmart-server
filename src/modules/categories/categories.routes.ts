import { Router, Request, Response, NextFunction } from "express";
import { z } from "zod";
import { getCollections } from "../../config/db.js";
import { verifyAdmin, verifyToken } from "../../middlewares/auth.middleware.js";
import { AppError } from "../../middlewares/error.middleware.js";
import { isValidObjectId, slugify, toObjectId } from "../../utils/helpers.js";
import { CouponItem } from "../../types/index.js";

const router = Router();

const categorySchema = z.object({
  name: z.string().min(2).max(60),
  description: z.string().min(5).max(300),
  icon: z.string().min(1).max(40).default("Layers"),
  isActive: z.boolean().optional().default(true),
});

const couponSchema = z.object({
  code: z.string().min(3).max(30).transform((v) => v.trim().toUpperCase()),
  discountType: z.enum(["percentage", "fixed"]),
  discountValue: z.number().positive(),
  minOrderAmount: z.number().min(0).default(0),
  maxUses: z.number().int().positive().default(100),
  expiresAt: z.string().datetime().or(z.string().min(8)),
  isActive: z.boolean().optional().default(true),
});

// Public: list active categories (or all for admin when ?all=true)
router.get("/", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { categories } = getCollections();
    const showAll = req.query.all === "true";
    const filter = showAll ? {} : { isActive: true };
    const list = await categories
      .find(filter, { projection: { coupons: 0 } })
      .sort({ name: 1 })
      .toArray();
    res.json({ success: true, data: list });
  } catch (err) {
    next(err);
  }
});

// Admin: create category
router.post("/", verifyToken, verifyAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = categorySchema.parse(req.body);
    const { categories } = getCollections();
    const slug = slugify(parsed.name);

    const exists = await categories.findOne({ slug });
    if (exists) throw new AppError("Category already exists", 409);

    const now = new Date();
    const doc = {
      ...parsed,
      slug,
      coupons: [],
      createdAt: now,
      updatedAt: now,
    };
    const result = await categories.insertOne(doc);
    res.status(201).json({ success: true, data: { _id: result.insertedId, ...doc } });
  } catch (err) {
    next(err);
  }
});

// Admin: update category
router.patch("/:id", verifyToken, verifyAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = String(req.params.id);
    if (!isValidObjectId(id)) throw new AppError("Invalid category ID", 400);
    const parsed = categorySchema.partial().parse(req.body);
    const { categories } = getCollections();

    const update: Record<string, unknown> = { ...parsed, updatedAt: new Date() };
    if (parsed.name) update.slug = slugify(parsed.name);

    const result = await categories.findOneAndUpdate(
      { _id: toObjectId(id) },
      { $set: update },
      { returnDocument: "after", projection: { coupons: 0 } }
    );
    if (!result) throw new AppError("Category not found", 404);
    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
});

// =========================================================================
// Optional 3: Coupon & Discount System (embedded inside categories doc to
// preserve the mandatory 6-collection database design)
// =========================================================================

// Admin: list all coupons
router.get("/coupons/list", verifyToken, verifyAdmin, async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const { categories } = getCollections();
    const host = await categories.findOne({ coupons: { $exists: true, $ne: [] } });
    const allDocs = await categories.find({ "coupons.0": { $exists: true } }).toArray();
    const coupons: CouponItem[] = allDocs.flatMap((d) => d.coupons || []);
    res.json({ success: true, data: coupons, hostId: host?._id });
  } catch (err) {
    next(err);
  }
});

// Admin: create coupon
router.post("/coupons", verifyToken, verifyAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = couponSchema.parse(req.body);
    if (parsed.discountType === "percentage" && parsed.discountValue > 90) {
      throw new AppError("Percentage discount cannot exceed 90%", 400);
    }

    const { categories } = getCollections();
    const existing = await categories.findOne({ "coupons.code": parsed.code });
    if (existing) throw new AppError(`Coupon code "${parsed.code}" already exists`, 409);

    const host = await categories.findOne({}, { sort: { createdAt: 1 } });
    if (!host?._id) throw new AppError("At least one category must exist before adding coupons", 400);

    const coupon: CouponItem = {
      code: parsed.code,
      discountType: parsed.discountType,
      discountValue: parsed.discountValue,
      minOrderAmount: parsed.minOrderAmount,
      maxUses: parsed.maxUses,
      usedCount: 0,
      usedBy: [],
      expiresAt: new Date(parsed.expiresAt),
      isActive: parsed.isActive,
      createdAt: new Date(),
    };

    await categories.updateOne({ _id: host._id }, { $push: { coupons: coupon } });
    res.status(201).json({ success: true, data: coupon });
  } catch (err) {
    next(err);
  }
});

// Admin: delete coupon
router.delete("/coupons/:code", verifyToken, verifyAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const code = String(req.params.code).toUpperCase();
    const { categories } = getCollections();
    await categories.updateMany({}, { $pull: { coupons: { code } } });
    res.json({ success: true, message: "Coupon removed" });
  } catch (err) {
    next(err);
  }
});

// Authenticated Buyer: validate coupon during checkout
router.post("/coupons/validate", verifyToken, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const code = String(req.body.code || "").trim().toUpperCase();
    const subtotal = Number(req.body.subtotal || 0);
    if (!code) throw new AppError("Please enter a coupon code", 400);

    const { categories } = getCollections();
    const doc = await categories.findOne({ "coupons.code": code });
    const coupon = doc?.coupons?.find((c) => c.code === code);

    if (!coupon || !coupon.isActive) {
      throw new AppError("Invalid or inactive coupon code", 400);
    }
    if (new Date(coupon.expiresAt).getTime() < Date.now()) {
      throw new AppError("This coupon has expired", 400);
    }
    if (coupon.usedCount >= coupon.maxUses) {
      throw new AppError("This coupon has reached its maximum usage limit", 400);
    }
    if (coupon.usedBy.includes(req.user!.id)) {
      throw new AppError("You have already used this coupon", 400);
    }
    if (subtotal < coupon.minOrderAmount) {
      throw new AppError(`Minimum order amount of $${coupon.minOrderAmount} required`, 400);
    }

    const discountAmount =
      coupon.discountType === "percentage"
        ? Math.round(((subtotal * coupon.discountValue) / 100) * 100) / 100
        : Math.min(subtotal, coupon.discountValue);

    res.json({
      success: true,
      data: {
        code: coupon.code,
        discountType: coupon.discountType,
        discountValue: coupon.discountValue,
        discountAmount,
      },
    });
  } catch (err) {
    next(err);
  }
});

export default router;
