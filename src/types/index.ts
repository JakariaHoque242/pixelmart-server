import { ObjectId } from "mongodb";

export type UserRole = "buyer" | "seller" | "admin";
export type AccountStatus = "active" | "blocked";
export type ProductStatus = "pending" | "approved" | "rejected" | "archived";
export type ApplicationStatus = "none" | "pending" | "approved" | "rejected";
export type PaymentStatus = "pending" | "paid" | "failed" | "cancelled";
export type OrderStatus = "pending" | "completed" | "cancelled";

export interface SellerApplication {
  status: ApplicationStatus;
  storeName: string;
  storeDescription: string;
  portfolioUrl?: string;
  expertise?: string;
  appliedAt?: Date;
  reviewedAt?: Date;
  rejectionReason?: string;
}

export interface SellerVerification {
  status: ApplicationStatus;
  businessName?: string;
  websiteUrl?: string;
  notes?: string;
  submittedAt?: Date;
  reviewedAt?: Date;
  rejectionReason?: string;
}

export interface UserDoc {
  _id: ObjectId;
  id?: string;
  name: string;
  email: string;
  image?: string | null;
  role: UserRole;
  status: AccountStatus;
  phone?: string;
  bio?: string;
  sellerApplication?: SellerApplication;
  sellerVerification?: SellerVerification;
  wishlist?: string[];
  createdAt: Date;
  updatedAt: Date;
}

export interface CouponItem {
  code: string;
  discountType: "percentage" | "fixed";
  discountValue: number;
  minOrderAmount: number;
  maxUses: number;
  usedCount: number;
  usedBy: string[];
  expiresAt: Date;
  isActive: boolean;
  createdAt: Date;
}

export interface CategoryDoc {
  _id?: ObjectId;
  name: string;
  slug: string;
  description: string;
  icon: string;
  isActive: boolean;
  coupons?: CouponItem[];
  createdAt: Date;
  updatedAt: Date;
}

export interface ProductDoc {
  _id?: ObjectId;
  name: string;
  slug: string;
  category: string;
  shortDescription: string;
  fullDescription: string;
  thumbnail: string;
  previewImages: string[];
  price: number;
  discountPrice?: number | null;
  tags: string[];
  fileType: string;
  fileSize: string;
  fileKey: string;
  fileName: string;
  sellerId: string;
  sellerName: string;
  sellerImage?: string;
  status: ProductStatus;
  rejectionReason?: string;
  totalSales: number;
  averageRating: number;
  reviewCount: number;
  version?: string;
  updateNotes?: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface OrderItem {
  productId: string;
  productName: string;
  thumbnail: string;
  category: string;
  sellerId: string;
  sellerName: string;
  price: number;
  discountPrice?: number | null;
  unitPrice: number;
  quantity: number;
  grossAmount: number;
  commission: number;
  netEarnings: number;
  fileKey: string;
  fileName: string;
  fileType: string;
  fileSize: string;
}

export interface OrderDoc {
  _id?: ObjectId;
  orderNumber: string;
  buyerId: string;
  buyerName: string;
  buyerEmail: string;
  items: OrderItem[];
  subtotal: number;
  discount: number;
  couponCode?: string | null;
  totalAmount: number;
  paymentStatus: PaymentStatus;
  orderStatus: OrderStatus;
  transactionId?: string;
  stripeSessionId?: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface PaymentDoc {
  _id?: ObjectId;
  orderId: string;
  orderNumber: string;
  buyerId: string;
  buyerName: string;
  buyerEmail: string;
  gateway: "stripe";
  transactionId: string;
  stripeSessionId: string;
  amount: number;
  currency: string;
  status: PaymentStatus;
  validationDetails?: Record<string, unknown>;
  validatedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface ReviewDoc {
  _id?: ObjectId;
  productId: string;
  productName: string;
  buyerId: string;
  buyerName: string;
  buyerImage?: string;
  sellerId: string;
  rating: number;
  comment: string;
  isRemoved?: boolean;
  moderationReason?: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface AuthenticatedUser {
  id: string;
  email: string;
  name: string;
  image?: string | null;
  role: UserRole;
  status: AccountStatus;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
    }
  }
}
