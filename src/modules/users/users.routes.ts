import { Router, Request, Response, NextFunction } from "express";
import { z } from "zod";
import { getCollections } from "../../config/db.js";
import { verifyAdmin, verifySeller, verifyToken } from "../../middlewares/auth.middleware.js";
import { AppError } from "../../middlewares/error.middleware.js";
import { isValidObjectId, parsePagination, toObjectId } from "../../utils/helpers.js";

const router = Router();

const updateProfileSchema = z.object({
  name: z.string().min(2).max(80).optional(),
  image: z.string().url().or(z.literal("")).optional(),
  phone: z.string().max(30).optional(),
  bio: z.string().max(500).optional(),
});

const sellerApplicationSchema = z.object({
  storeName: z.string().min(2).max(80),
  storeDescription: z.string().min(15).max(800),
  portfolioUrl: z.string().url().optional().or(z.literal("")),
  expertise: z.string().min(2).max(120).optional(),
});

const sellerVerificationSchema = z.object({
  businessName: z.string().min(2).max(100),
  websiteUrl: z.string().url().optional().or(z.literal("")),
  notes: z.string().min(10).max(500),
});

// =========================================================================
// Public: Featured Creators (Sellers with approved product count)
// =========================================================================
router.get("/creators/featured", async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const { users } = getCollections();
    const creators = await users
      .aggregate([
        { $match: { role: "seller", status: { $ne: "blocked" } } },
        {
          $addFields: {
            userIdStr: { $toString: "$_id" },
          },
        },
        {
          $lookup: {
            from: "products",
            let: { sid: "$userIdStr" },
            pipeline: [
              { $match: { $expr: { $and: [{ $eq: ["$sellerId", "$$sid"] }, { $eq: ["$status", "approved"] }] } } },
              {
                $group: {
                  _id: null,
                  productCount: { $sum: 1 },
                  totalSales: { $sum: "$totalSales" },
                  avgRating: { $avg: "$averageRating" },
                },
              },
            ],
            as: "stats",
          },
        },
        {
          $project: {
            _id: 1,
            name: 1,
            image: 1,
            bio: 1,
            storeName: "$sellerApplication.storeName",
            isVerified: { $eq: ["$sellerVerification.status", "approved"] },
            productCount: { $ifNull: [{ $arrayElemAt: ["$stats.productCount", 0] }, 0] },
            totalSales: { $ifNull: [{ $arrayElemAt: ["$stats.totalSales", 0] }, 0] },
            averageRating: {
              $round: [{ $ifNull: [{ $arrayElemAt: ["$stats.avgRating", 0] }, 0] }, 1],
            },
          },
        },
        { $sort: { productCount: -1, totalSales: -1 } },
        { $limit: 6 },
      ])
      .toArray();

    res.json({ success: true, data: creators });
  } catch (err) {
    next(err);
  }
});

// Public: Seller Public Profile & Approved Products
router.get("/sellers/:id/public", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = String(req.params.id);
    if (!isValidObjectId(id)) throw new AppError("Invalid seller ID", 400);

    const { users, products } = getCollections();
    const seller = await users.findOne(
      { _id: toObjectId(id), role: { $in: ["seller", "admin"] } },
      {
        projection: {
          name: 1,
          image: 1,
          bio: 1,
          role: 1,
          createdAt: 1,
          "sellerApplication.storeName": 1,
          "sellerApplication.storeDescription": 1,
          "sellerApplication.portfolioUrl": 1,
          "sellerVerification.status": 1,
        },
      }
    );

    if (!seller) throw new AppError("Seller profile not found", 404);

    const approvedProducts = await products
      .find({ sellerId: id, status: "approved" })
      .sort({ totalSales: -1, createdAt: -1 })
      .toArray();

    res.json({
      success: true,
      data: {
        seller: {
          ...seller,
          isVerified: seller.sellerVerification?.status === "approved",
        },
        products: approvedProducts,
      },
    });
  } catch (err) {
    next(err);
  }
});

// =========================================================================
// Authenticated User Profile
// =========================================================================
router.get("/me", verifyToken, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { users } = getCollections();
    const user = await users.findOne({ _id: toObjectId(req.user!.id) });
    if (!user) throw new AppError("User not found", 404);
    res.json({ success: true, data: user });
  } catch (err) {
    next(err);
  }
});

router.patch("/me", verifyToken, async (req: Request, res: Response, next: NextFunction) => {
  try {
    // Strictly allow only permitted profile fields; role & status can NEVER be modified here
    const parsed = updateProfileSchema.parse(req.body);
    const { users } = getCollections();

    const updated = await users.findOneAndUpdate(
      { _id: toObjectId(req.user!.id) },
      { $set: { ...parsed, updatedAt: new Date() } },
      { returnDocument: "after" }
    );

    if (!updated) throw new AppError("User not found", 404);
    res.json({ success: true, data: updated, message: "Profile updated successfully" });
  } catch (err) {
    next(err);
  }
});

// =========================================================================
// Become a Seller Application (Buyer -> Pending -> Admin Approves -> Seller)
// =========================================================================
router.get("/seller-application", verifyToken, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { users } = getCollections();
    const user = await users.findOne(
      { _id: toObjectId(req.user!.id) },
      { projection: { role: 1, sellerApplication: 1, sellerVerification: 1 } }
    );
    res.json({
      success: true,
      data: {
        role: user?.role || "buyer",
        application: user?.sellerApplication || { status: "none" },
        verification: user?.sellerVerification || { status: "none" },
      },
    });
  } catch (err) {
    next(err);
  }
});

router.post("/seller-application", verifyToken, async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (req.user!.role === "seller") {
      throw new AppError("You are already an approved Seller", 400);
    }
    if (req.user!.role === "admin") {
      throw new AppError("Admins cannot apply as Sellers", 400);
    }

    const parsed = sellerApplicationSchema.parse(req.body);
    const { users } = getCollections();

    const current = await users.findOne({ _id: toObjectId(req.user!.id) });
    if (current?.sellerApplication?.status === "pending") {
      throw new AppError("You already have a pending seller application under review", 400);
    }

    const application = {
      status: "pending" as const,
      storeName: parsed.storeName,
      storeDescription: parsed.storeDescription,
      portfolioUrl: parsed.portfolioUrl || "",
      expertise: parsed.expertise || "Digital Assets",
      appliedAt: new Date(),
    };

    await users.updateOne(
      { _id: toObjectId(req.user!.id) },
      { $set: { sellerApplication: application, updatedAt: new Date() } }
    );

    res.status(201).json({
      success: true,
      data: application,
      message: "Seller application submitted! An admin will review it shortly.",
    });
  } catch (err) {
    next(err);
  }
});

// =========================================================================
// Optional 4: Seller Verification Request
// =========================================================================
router.post(
  "/seller-verification",
  verifyToken,
  verifySeller,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = sellerVerificationSchema.parse(req.body);
      const { users } = getCollections();
      const user = await users.findOne({ _id: toObjectId(req.user!.id) });

      if (user?.sellerVerification?.status === "approved") {
        throw new AppError("Your seller account is already verified", 400);
      }

      const verification = {
        status: "pending" as const,
        businessName: parsed.businessName,
        websiteUrl: parsed.websiteUrl || "",
        notes: parsed.notes,
        submittedAt: new Date(),
      };

      await users.updateOne(
        { _id: toObjectId(req.user!.id) },
        { $set: { sellerVerification: verification, updatedAt: new Date() } }
      );

      res.status(201).json({
        success: true,
        data: verification,
        message: "Verification request submitted for admin review.",
      });
    } catch (err) {
      next(err);
    }
  }
);

// =========================================================================
// Optional 1: Wishlist (Embedded on User document — 6-collection design intact)
// =========================================================================
router.get("/wishlist", verifyToken, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { users, products } = getCollections();
    const user = await users.findOne(
      { _id: toObjectId(req.user!.id) },
      { projection: { wishlist: 1 } }
    );

    const ids = (user?.wishlist || []).filter(isValidObjectId).map(toObjectId);
    const items =
      ids.length > 0
        ? await products.find({ _id: { $in: ids }, status: "approved" }).toArray()
        : [];

    res.json({ success: true, data: items });
  } catch (err) {
    next(err);
  }
});

router.post("/wishlist/:productId", verifyToken, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const productId = String(req.params.productId);
    if (!isValidObjectId(productId)) throw new AppError("Invalid product ID", 400);

    const { users, products } = getCollections();
    const product = await products.findOne({ _id: toObjectId(productId), status: "approved" });
    if (!product) throw new AppError("Approved product not found", 404);

    // $addToSet prevents duplicates automatically
    await users.updateOne(
      { _id: toObjectId(req.user!.id) },
      { $addToSet: { wishlist: productId }, $set: { updatedAt: new Date() } }
    );

    res.json({ success: true, message: "Added to wishlist" });
  } catch (err) {
    next(err);
  }
});

router.delete("/wishlist/:productId", verifyToken, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const productId = String(req.params.productId);
    const { users } = getCollections();
    await users.updateOne(
      { _id: toObjectId(req.user!.id) },
      { $pull: { wishlist: productId }, $set: { updatedAt: new Date() } }
    );
    res.json({ success: true, message: "Removed from wishlist" });
  } catch (err) {
    next(err);
  }
});

// =========================================================================
// Admin User Management & Seller Applications
// =========================================================================
router.get("/admin/list", verifyToken, verifyAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { users } = getCollections();
    const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>, 10);
    const search = String(req.query.search || "").trim();
    const role = String(req.query.role || "").trim();
    const status = String(req.query.status || "").trim();

    const filter: Record<string, unknown> = {};
    if (search) {
      filter.$or = [
        { name: { $regex: search, $options: "i" } },
        { email: { $regex: search, $options: "i" } },
      ];
    }
    if (role && ["buyer", "seller", "admin"].includes(role)) filter.role = role;
    if (status && ["active", "blocked"].includes(status)) filter.status = status;

    const [items, total] = await Promise.all([
      users.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).toArray(),
      users.countDocuments(filter),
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

router.patch("/admin/:id/role", verifyToken, verifyAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = String(req.params.id);
    if (!isValidObjectId(id)) throw new AppError("Invalid user ID", 400);
    const role = z.enum(["buyer", "seller", "admin"]).parse(req.body.role);

    const { users } = getCollections();
    const target = await users.findOne({ _id: toObjectId(id) });
    if (!target) throw new AppError("User not found", 404);

    // Prevent demotion of the only active Admin
    if (target.role === "admin" && role !== "admin") {
      const activeAdmins = await users.countDocuments({ role: "admin", status: { $ne: "blocked" } });
      if (activeAdmins <= 1) {
        throw new AppError("Cannot demote the only active Admin account", 400);
      }
    }

    const updated = await users.findOneAndUpdate(
      { _id: toObjectId(id) },
      { $set: { role, updatedAt: new Date() } },
      { returnDocument: "after" }
    );
    res.json({ success: true, data: updated, message: `User role updated to ${role}` });
  } catch (err) {
    next(err);
  }
});

router.patch("/admin/:id/status", verifyToken, verifyAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = String(req.params.id);
    if (!isValidObjectId(id)) throw new AppError("Invalid user ID", 400);
    const status = z.enum(["active", "blocked"]).parse(req.body.status);

    const { users } = getCollections();
    const target = await users.findOne({ _id: toObjectId(id) });
    if (!target) throw new AppError("User not found", 404);

    if (target.role === "admin" && status === "blocked") {
      const activeAdmins = await users.countDocuments({ role: "admin", status: { $ne: "blocked" } });
      if (activeAdmins <= 1) {
        throw new AppError("Cannot block the only active Admin account", 400);
      }
    }

    const updated = await users.findOneAndUpdate(
      { _id: toObjectId(id) },
      { $set: { status, updatedAt: new Date() } },
      { returnDocument: "after" }
    );
    res.json({
      success: true,
      data: updated,
      message: status === "blocked" ? "User has been blocked" : "User has been unblocked",
    });
  } catch (err) {
    next(err);
  }
});

// Admin: list Seller Applications & Verification requests
router.get(
  "/admin/seller-applications",
  verifyToken,
  verifyAdmin,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { users } = getCollections();
      const statusFilter = String(req.query.status || "").trim();
      const filter: Record<string, unknown> = {
        "sellerApplication.status": statusFilter
          ? statusFilter
          : { $in: ["pending", "approved", "rejected"] },
      };

      const applications = await users
        .find(filter)
        .sort({ "sellerApplication.appliedAt": -1 })
        .toArray();

      res.json({ success: true, data: applications });
    } catch (err) {
      next(err);
    }
  }
);

router.patch(
  "/admin/seller-applications/:id",
  verifyToken,
  verifyAdmin,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = String(req.params.id);
      if (!isValidObjectId(id)) throw new AppError("Invalid user ID", 400);

      const { action, rejectionReason } = z
        .object({
          action: z.enum(["approve", "reject"]),
          rejectionReason: z.string().optional(),
        })
        .parse(req.body);

      if (action === "reject" && (!rejectionReason || rejectionReason.trim().length < 3)) {
        throw new AppError("Please provide a rejection reason", 400);
      }

      const { users } = getCollections();
      const update: Record<string, unknown> = {
        "sellerApplication.status": action === "approve" ? "approved" : "rejected",
        "sellerApplication.reviewedAt": new Date(),
        "sellerApplication.rejectionReason": action === "reject" ? rejectionReason?.trim() : "",
        updatedAt: new Date(),
      };

      if (action === "approve") {
        update.role = "seller";
      }

      const updated = await users.findOneAndUpdate(
        { _id: toObjectId(id) },
        { $set: update },
        { returnDocument: "after" }
      );
      if (!updated) throw new AppError("Applicant not found", 404);

      res.json({
        success: true,
        data: updated,
        message:
          action === "approve"
            ? "Seller application approved! User role upgraded to Seller."
            : "Seller application rejected.",
      });
    } catch (err) {
      next(err);
    }
  }
);

// Admin: approve/reject Seller Verification badge
router.patch(
  "/admin/seller-verification/:id",
  verifyToken,
  verifyAdmin,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = String(req.params.id);
      if (!isValidObjectId(id)) throw new AppError("Invalid user ID", 400);

      const { action, rejectionReason } = z
        .object({
          action: z.enum(["approve", "reject"]),
          rejectionReason: z.string().optional(),
        })
        .parse(req.body);

      const { users } = getCollections();
      const updated = await users.findOneAndUpdate(
        { _id: toObjectId(id) },
        {
          $set: {
            "sellerVerification.status": action === "approve" ? "approved" : "rejected",
            "sellerVerification.reviewedAt": new Date(),
            "sellerVerification.rejectionReason": action === "reject" ? rejectionReason || "" : "",
            updatedAt: new Date(),
          },
        },
        { returnDocument: "after" }
      );
      if (!updated) throw new AppError("Seller not found", 404);

      res.json({
        success: true,
        data: updated,
        message: `Seller verification ${action === "approve" ? "approved" : "rejected"}`,
      });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
