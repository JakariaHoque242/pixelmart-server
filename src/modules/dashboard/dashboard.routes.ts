import { Router, Request, Response, NextFunction } from "express";
import { getCollections } from "../../config/db.js";
import { verifyAdmin, verifySeller, verifyToken } from "../../middlewares/auth.middleware.js";
import { roundMoney } from "../../utils/helpers.js";

const router = Router();

/**
 * Challenge 3: MongoDB Aggregation Pipelines for Dynamic Dashboard Statistics
 * All buyer, seller, and admin metrics and chart series are computed via MongoDB
 * aggregation pipelines directly in the database (zero hardcoded/dummy values).
 */

// =========================================================================
// A. Buyer Dashboard Overview
// =========================================================================
router.get("/buyer", verifyToken, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { orders, reviews } = getCollections();
    const buyerId = req.user!.id;

    const [orderStats, totalReviews, recentOrders] = await Promise.all([
      orders
        .aggregate([
          { $match: { buyerId, paymentStatus: "paid" } },
          {
            $group: {
              _id: null,
              totalPurchases: { $sum: 1 },
              totalSpent: { $sum: "$totalAmount" },
              downloadableProducts: { $sum: { $size: "$items" } },
            },
          },
        ])
        .toArray(),
      reviews.countDocuments({ buyerId, isRemoved: { $ne: true } }),
      orders
        .find({ buyerId })
        .sort({ createdAt: -1 })
        .limit(5)
        .toArray(),
    ]);

    const summary = orderStats[0] || {
      totalPurchases: 0,
      totalSpent: 0,
      downloadableProducts: 0,
    };

    const recentDownloads = recentOrders
      .filter((o) => o.paymentStatus === "paid")
      .flatMap((o) =>
        o.items.map((item) => ({
          orderId: o._id!.toString(),
          orderNumber: o.orderNumber,
          productId: item.productId,
          productName: item.productName,
          thumbnail: item.thumbnail,
          fileType: item.fileType,
          fileSize: item.fileSize,
          purchasedAt: o.createdAt,
        }))
      )
      .slice(0, 6);

    res.json({
      success: true,
      data: {
        stats: {
          totalPurchases: summary.totalPurchases,
          totalSpent: roundMoney(summary.totalSpent),
          downloadableProducts: summary.downloadableProducts,
          totalReviews,
        },
        recentOrders: recentOrders.map((o) => ({
          ...o,
          items: o.items.map((i) => ({ ...i, fileKey: undefined })),
        })),
        recentDownloads,
      },
    });
  } catch (err) {
    next(err);
  }
});

// =========================================================================
// B. Seller Dashboard Overview (MongoDB Aggregation)
// =========================================================================
router.get("/seller", verifyToken, verifySeller, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { products, orders } = getCollections();
    const sellerId = req.user!.id;

    const [productCounts, salesOverview, monthlyStats, bestSelling] = await Promise.all([
      products
        .aggregate([
          { $match: { sellerId } },
          {
            $group: {
              _id: null,
              totalProducts: { $sum: 1 },
              approvedProducts: {
                $sum: { $cond: [{ $eq: ["$status", "approved"] }, 1, 0] },
              },
              pendingProducts: {
                $sum: { $cond: [{ $eq: ["$status", "pending"] }, 1, 0] },
              },
              rejectedProducts: {
                $sum: { $cond: [{ $eq: ["$status", "rejected"] }, 1, 0] },
              },
              avgRating: {
                $avg: {
                  $cond: [{ $gt: ["$reviewCount", 0] }, "$averageRating", null],
                },
              },
            },
          },
        ])
        .toArray(),

      orders
        .aggregate([
          { $match: { paymentStatus: "paid", "items.sellerId": sellerId } },
          { $unwind: "$items" },
          { $match: { "items.sellerId": sellerId } },
          {
            $group: {
              _id: null,
              totalSales: { $sum: "$items.quantity" },
              grossSales: { $sum: "$items.grossAmount" },
              platformCommission: { $sum: "$items.commission" },
              netEarnings: { $sum: "$items.netEarnings" },
            },
          },
        ])
        .toArray(),

      orders
        .aggregate([
          { $match: { paymentStatus: "paid", "items.sellerId": sellerId } },
          { $unwind: "$items" },
          { $match: { "items.sellerId": sellerId } },
          {
            $group: {
              _id: {
                year: { $year: "$createdAt" },
                month: { $month: "$createdAt" },
              },
              sales: { $sum: "$items.quantity" },
              gross: { $sum: "$items.grossAmount" },
              earnings: { $sum: "$items.netEarnings" },
            },
          },
          { $sort: { "_id.year": 1, "_id.month": 1 } },
          { $limit: 12 },
        ])
        .toArray(),

      products
        .find({ sellerId }, { projection: { fileKey: 0 } })
        .sort({ totalSales: -1, averageRating: -1 })
        .limit(5)
        .toArray(),
    ]);

    const pStats = productCounts[0] || {
      totalProducts: 0,
      approvedProducts: 0,
      pendingProducts: 0,
      rejectedProducts: 0,
      avgRating: 0,
    };

    const sStats = salesOverview[0] || {
      totalSales: 0,
      grossSales: 0,
      platformCommission: 0,
      netEarnings: 0,
    };

    const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const monthlyChart = monthlyStats.map((m) => ({
      month: `${monthNames[(m._id.month || 1) - 1]} ${m._id.year}`,
      sales: m.sales,
      gross: roundMoney(m.gross),
      earnings: roundMoney(m.earnings),
    }));

    res.json({
      success: true,
      data: {
        stats: {
          totalProducts: pStats.totalProducts,
          approvedProducts: pStats.approvedProducts,
          pendingProducts: pStats.pendingProducts,
          rejectedProducts: pStats.rejectedProducts,
          totalSales: sStats.totalSales,
          grossSales: roundMoney(sStats.grossSales),
          platformCommission: roundMoney(sStats.platformCommission),
          estimatedEarnings: roundMoney(sStats.netEarnings),
          averageRating: pStats.avgRating ? Math.round(pStats.avgRating * 10) / 10 : 0,
        },
        monthlyChart,
        bestSellingProducts: bestSelling,
      },
    });
  } catch (err) {
    next(err);
  }
});

// =========================================================================
// C. Admin Dashboard Overview (MongoDB Aggregation)
// =========================================================================
router.get("/admin", verifyToken, verifyAdmin, async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const { users, products, orders } = getCollections();

    const [
      userSummary,
      productSummary,
      orderSummary,
      monthlyRevenue,
      userRegistrations,
      categoryDistribution,
    ] = await Promise.all([
      users
        .aggregate([
          {
            $group: {
              _id: null,
              totalUsers: { $sum: 1 },
              totalSellers: { $sum: { $cond: [{ $eq: ["$role", "seller"] }, 1, 0] } },
              totalBuyers: { $sum: { $cond: [{ $eq: ["$role", "buyer"] }, 1, 0] } },
              pendingSellerApps: {
                $sum: { $cond: [{ $eq: ["$sellerApplication.status", "pending"] }, 1, 0] },
              },
            },
          },
        ])
        .toArray(),

      products
        .aggregate([
          {
            $group: {
              _id: null,
              totalProducts: { $sum: 1 },
              pendingApprovals: { $sum: { $cond: [{ $eq: ["$status", "pending"] }, 1, 0] } },
              approvedProducts: { $sum: { $cond: [{ $eq: ["$status", "approved"] }, 1, 0] } },
            },
          },
        ])
        .toArray(),

      orders
        .aggregate([
          {
            $group: {
              _id: null,
              totalOrders: { $sum: 1 },
              paidOrders: { $sum: { $cond: [{ $eq: ["$paymentStatus", "paid"] }, 1, 0] } },
              verifiedGrossRevenue: {
                $sum: { $cond: [{ $eq: ["$paymentStatus", "paid"] }, "$totalAmount", 0] },
              },
            },
          },
        ])
        .toArray(),

      orders
        .aggregate([
          { $match: { paymentStatus: "paid" } },
          {
            $group: {
              _id: {
                year: { $year: "$createdAt" },
                month: { $month: "$createdAt" },
              },
              orders: { $sum: 1 },
              revenue: { $sum: "$totalAmount" },
            },
          },
          { $sort: { "_id.year": 1, "_id.month": 1 } },
          { $limit: 12 },
        ])
        .toArray(),

      users
        .aggregate([
          {
            $group: {
              _id: {
                year: { $year: "$createdAt" },
                month: { $month: "$createdAt" },
              },
              users: { $sum: 1 },
            },
          },
          { $sort: { "_id.year": 1, "_id.month": 1 } },
          { $limit: 12 },
        ])
        .toArray(),

      products
        .aggregate([
          { $group: { _id: "$category", count: { $sum: 1 } } },
          { $sort: { count: -1 } },
        ])
        .toArray(),
    ]);

    const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

    const u = userSummary[0] || {
      totalUsers: 0,
      totalSellers: 0,
      totalBuyers: 0,
      pendingSellerApps: 0,
    };
    const p = productSummary[0] || {
      totalProducts: 0,
      pendingApprovals: 0,
      approvedProducts: 0,
    };
    const o = orderSummary[0] || {
      totalOrders: 0,
      paidOrders: 0,
      verifiedGrossRevenue: 0,
    };

    res.json({
      success: true,
      data: {
        stats: {
          totalUsers: u.totalUsers,
          totalSellers: u.totalSellers,
          totalBuyers: u.totalBuyers,
          pendingSellerApps: u.pendingSellerApps,
          totalProducts: p.totalProducts,
          approvedProducts: p.approvedProducts,
          pendingApprovals: p.pendingApprovals,
          totalOrders: o.totalOrders,
          paidOrders: o.paidOrders,
          verifiedGrossRevenue: roundMoney(o.verifiedGrossRevenue),
        },
        monthlyRevenue: monthlyRevenue.map((m) => ({
          month: `${monthNames[(m._id.month || 1) - 1]} ${m._id.year}`,
          orders: m.orders,
          revenue: roundMoney(m.revenue),
        })),
        userRegistrations: userRegistrations.map((m) => ({
          month: `${monthNames[(m._id.month || 1) - 1]} ${m._id.year}`,
          users: m.users,
        })),
        categoryDistribution: categoryDistribution.map((c) => ({
          category: c._id || "Uncategorized",
          count: c.count,
        })),
      },
    });
  } catch (err) {
    next(err);
  }
});

export default router;
