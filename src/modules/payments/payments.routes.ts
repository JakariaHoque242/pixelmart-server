import { Router, Request, Response, NextFunction } from "express";
import Stripe from "stripe";
import { z } from "zod";
import { getCollections } from "../../config/db.js";
import { env } from "../../config/env.js";
import { verifyAdmin, verifyToken } from "../../middlewares/auth.middleware.js";
import { AppError } from "../../middlewares/error.middleware.js";
import {
  generateOrderNumber,
  isValidObjectId,
  parsePagination,
  roundMoney,
  toObjectId,
} from "../../utils/helpers.js";
import { OrderDoc, OrderItem, PaymentDoc } from "../../types/index.js";

const router = Router();

function getStripe(): Stripe {
  if (!env.stripeSecretKey) {
    throw new AppError(
      "Stripe is not configured on the server. Set STRIPE_SECRET_KEY in environment variables.",
      503
    );
  }
  return new Stripe(env.stripeSecretKey);
}

const checkoutSchema = z.object({
  items: z
    .array(
      z.object({
        productId: z.string().min(1),
        quantity: z.number().int().min(1).max(1).default(1),
      })
    )
    .min(1, "Cart cannot be empty"),
  couponCode: z.string().optional().nullable(),
});

async function finalizePaidOrder(
  orderId: string,
  stripeSessionId: string,
  transactionId: string,
  validationDetails: Record<string, unknown>
) {
  const { orders, payments, products, categories } = getCollections();
  const order = await orders.findOne({ _id: toObjectId(orderId) });
  if (!order) throw new AppError("Order not found", 404);

  // Idempotency guard: if already marked paid, return immediately
  if (order.paymentStatus === "paid") {
    return order;
  }

  const now = new Date();
  await orders.updateOne(
    { _id: order._id },
    {
      $set: {
        paymentStatus: "paid",
        orderStatus: "completed",
        transactionId,
        stripeSessionId,
        updatedAt: now,
      },
    }
  );

  await payments.updateOne(
    { orderId: order._id!.toString() },
    {
      $set: {
        transactionId,
        stripeSessionId,
        status: "paid",
        validationDetails,
        validatedAt: now,
        updatedAt: now,
      },
    }
  );

  // Increment product totalSales for each purchased item
  await Promise.all(
    order.items.map((item) =>
      products.updateOne(
        { _id: toObjectId(item.productId) },
        { $inc: { totalSales: item.quantity || 1 }, $set: { updatedAt: now } }
      )
    )
  );

  // Record coupon usage if a coupon was applied
  if (order.couponCode) {
    await categories.updateOne(
      { "coupons.code": order.couponCode },
      {
        $inc: { "coupons.$.usedCount": 1 },
        $addToSet: { "coupons.$.usedBy": order.buyerId },
      }
    );
  }

  return orders.findOne({ _id: order._id });
}

// =========================================================================
// Initiate Stripe Checkout Session (Backend-verified pricing & coupons)
// =========================================================================
router.post("/checkout", verifyToken, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = checkoutSchema.parse(req.body);
    const { products, orders, payments, categories } = getCollections();

    const uniqueIds = Array.from(new Set(parsed.items.map((i) => i.productId)));
    if (uniqueIds.some((id) => !isValidObjectId(id))) {
      throw new AppError("One or more product IDs are invalid", 400);
    }

    const dbProducts = await products
      .find({ _id: { $in: uniqueIds.map(toObjectId) }, status: "approved" })
      .toArray();

    if (dbProducts.length !== uniqueIds.length) {
      throw new AppError("One or more products are unavailable or not approved", 400);
    }

    // Prevent sellers from buying their own products
    const ownProduct = dbProducts.find((p) => p.sellerId === req.user!.id);
    if (ownProduct) {
      throw new AppError(`You cannot purchase your own product "${ownProduct.name}"`, 400);
    }

    let subtotal = 0;
    const orderItems: OrderItem[] = dbProducts.map((p) => {
      const effectivePrice =
        p.discountPrice && p.discountPrice < p.price ? p.discountPrice : p.price;
      const grossAmount = roundMoney(effectivePrice);
      const commission = roundMoney(grossAmount * 0.1); // 10% platform commission
      const netEarnings = roundMoney(grossAmount - commission); // 90% seller net earnings
      subtotal = roundMoney(subtotal + grossAmount);

      return {
        productId: p._id!.toString(),
        productName: p.name,
        thumbnail: p.thumbnail,
        category: p.category,
        sellerId: p.sellerId,
        sellerName: p.sellerName,
        price: p.price,
        discountPrice: p.discountPrice ?? null,
        unitPrice: effectivePrice,
        quantity: 1,
        grossAmount,
        commission,
        netEarnings,
        fileKey: p.fileKey,
        fileName: p.fileName,
        fileType: p.fileType,
        fileSize: p.fileSize,
      };
    });

    // Validate optional coupon on backend
    let couponDiscount = 0;
    let appliedCouponCode: string | null = null;

    if (parsed.couponCode && parsed.couponCode.trim()) {
      const code = parsed.couponCode.trim().toUpperCase();
      const catDoc = await categories.findOne({ "coupons.code": code });
      const coupon = catDoc?.coupons?.find((c) => c.code === code);

      if (!coupon || !coupon.isActive) throw new AppError("Invalid or inactive coupon", 400);
      if (new Date(coupon.expiresAt).getTime() < Date.now()) throw new AppError("Coupon expired", 400);
      if (coupon.usedCount >= coupon.maxUses) throw new AppError("Coupon usage limit reached", 400);
      if (coupon.usedBy.includes(req.user!.id)) throw new AppError("Coupon already used by your account", 400);
      if (subtotal < coupon.minOrderAmount) {
        throw new AppError(`Minimum order amount of $${coupon.minOrderAmount} required`, 400);
      }

      couponDiscount =
        coupon.discountType === "percentage"
          ? roundMoney((subtotal * coupon.discountValue) / 100)
          : Math.min(subtotal, coupon.discountValue);
      appliedCouponCode = code;
    }

    const totalAmount = Math.max(0.5, roundMoney(subtotal - couponDiscount));
    const orderNumber = generateOrderNumber();
    const now = new Date();

    const orderDoc: OrderDoc = {
      orderNumber,
      buyerId: req.user!.id,
      buyerName: req.user!.name,
      buyerEmail: req.user!.email,
      items: orderItems,
      subtotal,
      discount: couponDiscount,
      couponCode: appliedCouponCode,
      totalAmount,
      paymentStatus: "pending",
      orderStatus: "pending",
      createdAt: now,
      updatedAt: now,
    };

    const orderResult = await orders.insertOne(orderDoc);
    const orderId = orderResult.insertedId.toString();

    const stripe = getStripe();

    // Calculate discount ratio so Stripe line items match totalAmount accurately
    const discountRatio = subtotal > 0 ? totalAmount / subtotal : 1;

    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      payment_method_types: ["card"],
      customer_email: req.user!.email,
      line_items: orderItems.map((item) => ({
        price_data: {
          currency: "usd",
          product_data: {
            name: item.productName,
            description: `${item.category} • ${item.fileType} (${item.fileSize})`,
            images: item.thumbnail.startsWith("http") ? [item.thumbnail] : [],
          },
          unit_amount: Math.max(50, Math.round(item.unitPrice * discountRatio * 100)),
        },
        quantity: 1,
      })),
      metadata: {
        orderId,
        orderNumber,
        buyerId: req.user!.id,
      },
      success_url: `${env.clientUrl}/payment/success?session_id={CHECKOUT_SESSION_ID}&order_id=${orderId}`,
      cancel_url: `${env.clientUrl}/payment/cancelled?order_id=${orderId}`,
    });

    await orders.updateOne(
      { _id: orderResult.insertedId },
      { $set: { stripeSessionId: session.id, updatedAt: new Date() } }
    );

    const paymentDoc: PaymentDoc = {
      orderId,
      orderNumber,
      buyerId: req.user!.id,
      buyerName: req.user!.name,
      buyerEmail: req.user!.email,
      gateway: "stripe",
      transactionId: session.id,
      stripeSessionId: session.id,
      amount: totalAmount,
      currency: "USD",
      status: "pending",
      createdAt: now,
      updatedAt: now,
    };
    await payments.insertOne(paymentDoc);

    res.status(201).json({
      success: true,
      data: {
        orderId,
        orderNumber,
        sessionId: session.id,
        checkoutUrl: session.url,
      },
    });
  } catch (err) {
    next(err);
  }
});

// =========================================================================
// Verify Stripe Payment Session (called from /payment/success)
// =========================================================================
router.post("/verify", verifyToken, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const sessionId = String(req.body.sessionId || "").trim();
    if (!sessionId) throw new AppError("Stripe sessionId is required", 400);

    const stripe = getStripe();
    const session = await stripe.checkout.sessions.retrieve(sessionId);

    const orderId = session.metadata?.orderId;
    if (!orderId || !isValidObjectId(orderId)) {
      throw new AppError("Invalid payment session metadata", 400);
    }

    const { orders } = getCollections();
    const existingOrder = await orders.findOne({ _id: toObjectId(orderId) });
    if (!existingOrder) throw new AppError("Order not found", 404);
    if (existingOrder.buyerId !== req.user!.id && req.user!.role !== "admin") {
      throw new AppError("Forbidden: Order does not belong to current user", 403);
    }

    if (session.payment_status !== "paid") {
      return res.status(400).json({
        success: false,
        message: `Payment not completed (status: ${session.payment_status})`,
      });
    }

    const transactionId =
      typeof session.payment_intent === "string" ? session.payment_intent : session.id;

    const updatedOrder = await finalizePaidOrder(orderId, session.id, transactionId, {
      stripeStatus: session.status,
      paymentStatus: session.payment_status,
      amountTotalCents: session.amount_total,
      currency: session.currency,
      customerEmail: session.customer_details?.email || session.customer_email,
    });

    res.json({
      success: true,
      data: updatedOrder,
      message: "Payment verified and digital downloads unlocked!",
    });
  } catch (err) {
    next(err);
  }
});

// Mark cancelled order when user cancels Stripe Checkout
router.post("/cancel", verifyToken, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const orderId = String(req.body.orderId || "").trim();
    if (!orderId || !isValidObjectId(orderId)) throw new AppError("Valid orderId is required", 400);

    const { orders, payments } = getCollections();
    const order = await orders.findOne({ _id: toObjectId(orderId) });
    if (!order || order.buyerId !== req.user!.id) {
      throw new AppError("Order not found", 404);
    }
    if (order.paymentStatus === "paid") {
      return res.json({ success: true, message: "Order is already paid" });
    }

    const now = new Date();
    await Promise.all([
      orders.updateOne(
        { _id: order._id },
        { $set: { paymentStatus: "cancelled", orderStatus: "cancelled", updatedAt: now } }
      ),
      payments.updateOne(
        { orderId },
        { $set: { status: "cancelled", updatedAt: now } }
      ),
    ]);

    res.json({ success: true, message: "Order marked as cancelled" });
  } catch (err) {
    next(err);
  }
});

// =========================================================================
// Stripe Webhook Handler (optional backup verification)
// =========================================================================
router.post("/webhook", async (req: Request, res: Response) => {
  try {
    if (!env.stripeSecretKey || !env.stripeWebhookSecret) {
      return res.status(200).json({ received: true });
    }

    const sig = req.headers["stripe-signature"];
    if (!sig || typeof sig !== "string") {
      return res.status(400).send("Missing stripe-signature header");
    }

    const stripe = getStripe();
    const event = stripe.webhooks.constructEvent(req.body, sig, env.stripeWebhookSecret);

    if (event.type === "checkout.session.completed") {
      const session = event.data.object as Stripe.Checkout.Session;
      const orderId = session.metadata?.orderId;
      if (orderId && isValidObjectId(orderId) && session.payment_status === "paid") {
        const txId = typeof session.payment_intent === "string" ? session.payment_intent : session.id;
        await finalizePaidOrder(orderId, session.id, txId, {
          webhookEventId: event.id,
          paymentStatus: session.payment_status,
          amountTotalCents: session.amount_total,
        });
      }
    }

    res.json({ received: true });
  } catch (err) {
    console.error("[Stripe Webhook Error]:", err);
    res.status(400).send("Webhook Error");
  }
});

// =========================================================================
// Admin: Payment Management & Auditing (never exposes sensitive payment keys)
// =========================================================================
router.get("/admin/all", verifyToken, verifyAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { payments } = getCollections();
    const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>, 10);
    const search = String(req.query.search || "").trim();
    const status = String(req.query.status || "").trim();

    const filter: Record<string, unknown> = {};
    if (search) {
      const regex = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
      filter.$or = [{ transactionId: regex }, { orderNumber: regex }, { buyerEmail: regex }];
    }
    if (status && ["pending", "paid", "failed", "cancelled"].includes(status)) {
      filter.status = status;
    }

    const [items, total] = await Promise.all([
      payments.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).toArray(),
      payments.countDocuments(filter),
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

export default router;
