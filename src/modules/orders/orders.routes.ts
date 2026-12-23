import { Router, Request, Response, NextFunction } from "express";
import { getCollections } from "../../config/db.js";
import { verifyAdmin, verifySeller, verifyToken } from "../../middlewares/auth.middleware.js";
import { AppError } from "../../middlewares/error.middleware.js";
import { isValidObjectId, parsePagination, roundMoney, toObjectId } from "../../utils/helpers.js";

const router = Router();

// =========================================================================
// Buyer: My Purchases (own orders only)
// =========================================================================
router.get("/my-orders", verifyToken, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { orders, products } = getCollections();
    const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>, 10);

    const filter = { buyerId: req.user!.id };
    const [items, total] = await Promise.all([
      orders.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).toArray(),
      orders.countDocuments(filter),
    ]);

    // Enrich items with latest product version/updateNotes (Optional 5: Product Update Notifications)
    const productIds = Array.from(
      new Set(items.flatMap((o) => o.items.map((i) => i.productId)))
    )
      .filter(isValidObjectId)
      .map(toObjectId);

    const latestProducts =
      productIds.length > 0
        ? await products
            .find(
              { _id: { $in: productIds } },
              { projection: { version: 1, updateNotes: 1, updatedAt: 1 } }
            )
            .toArray()
        : [];
    const productMap = new Map(latestProducts.map((p) => [p._id!.toString(), p]));

    const enriched = items.map((order) => ({
      ...order,
      items: order.items.map((item) => {
        const latest = productMap.get(item.productId);
        return {
          ...item,
          fileKey: undefined, // Never expose raw private storage key
          latestVersion: latest?.version || "1.0.0",
          updateNotes: latest?.updateNotes || "",
          productUpdatedAt: latest?.updatedAt || order.createdAt,
        };
      }),
    }));

    res.json({
      success: true,
      data: enriched,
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

// Buyer/Admin: Single order details (strict ownership check)
router.get("/:id", verifyToken, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = String(req.params.id);
    if (!isValidObjectId(id)) throw new AppError("Invalid order ID", 400);

    const { orders } = getCollections();
    const order = await orders.findOne({ _id: toObjectId(id) });
    if (!order) throw new AppError("Order not found", 404);

    if (order.buyerId !== req.user!.id && req.user!.role !== "admin") {
      throw new AppError("Forbidden: You can only view your own orders", 403);
    }

    res.json({
      success: true,
      data: {
        ...order,
        items: order.items.map((i) => ({ ...i, fileKey: undefined })),
      },
    });
  } catch (err) {
    next(err);
  }
});

// =========================================================================
// Seller: Sales & Earnings (Only own products from verified paid orders)
// Platform Commission = 10%, Seller Net Earnings = 90%
// =========================================================================
router.get("/seller/sales", verifyToken, verifySeller, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { orders } = getCollections();
    const sellerId = req.user!.id;

    const salesItems = await orders
      .aggregate([
        { $match: { paymentStatus: "paid", "items.sellerId": sellerId } },
        { $unwind: "$items" },
        { $match: { "items.sellerId": sellerId } },
        { $sort: { createdAt: -1 } },
        {
          $project: {
            _id: 0,
            orderId: { $toString: "$_id" },
            orderNumber: 1,
            buyerName: 1,
            buyerEmail: 1,
            purchaseDate: "$createdAt",
            productId: "$items.productId",
            productName: "$items.productName",
            thumbnail: "$items.thumbnail",
            quantity: "$items.quantity",
            grossSale: "$items.grossAmount",
            commission: "$items.commission",
            netEarnings: "$items.netEarnings",
          },
        },
      ])
      .toArray();

    const totals = salesItems.reduce(
      (acc, row) => ({
        totalGrossSales: roundMoney(acc.totalGrossSales + Number(row.grossSale || 0)),
        totalCommission: roundMoney(acc.totalCommission + Number(row.commission || 0)),
        totalNetEarnings: roundMoney(acc.totalNetEarnings + Number(row.netEarnings || 0)),
        totalUnitsSold: acc.totalUnitsSold + Number(row.quantity || 1),
      }),
      { totalGrossSales: 0, totalCommission: 0, totalNetEarnings: 0, totalUnitsSold: 0 }
    );

    res.json({
      success: true,
      data: {
        sales: salesItems,
        summary: totals,
      },
    });
  } catch (err) {
    next(err);
  }
});

// =========================================================================
// Admin: All Orders (search by Order ID / Buyer Email, filter by status)
// Admins CANNOT manually mark unverified orders as paid.
// =========================================================================
router.get("/admin/all", verifyToken, verifyAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { orders } = getCollections();
    const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>, 10);
    const search = String(req.query.search || "").trim();
    const status = String(req.query.status || "").trim();

    const filter: Record<string, unknown> = {};
    if (search) {
      const regex = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
      filter.$or = [{ orderNumber: regex }, { buyerEmail: regex }, { buyerName: regex }];
    }
    if (status && ["pending", "paid", "failed", "cancelled"].includes(status)) {
      filter.paymentStatus = status;
    }

    const [items, total] = await Promise.all([
      orders.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).toArray(),
      orders.countDocuments(filter),
    ]);

    res.json({
      success: true,
      data: items.map((o) => ({
        ...o,
        items: o.items.map((i) => ({ ...i, fileKey: undefined })),
      })),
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

export default router;
