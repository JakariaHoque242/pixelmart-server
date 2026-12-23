import { connectDB, closeDB, getCollections } from "../config/db.js";
import { initAuth } from "../config/auth.js";
import { roundMoney, slugify } from "../utils/helpers.js";
import { CategoryDoc, OrderDoc, PaymentDoc, ProductDoc, ReviewDoc } from "../types/index.js";

async function ensureAuthUser(
  auth: ReturnType<typeof initAuth>,
  email: string,
  password: string,
  name: string,
  image: string
) {
  const { users } = getCollections();
  const existing = await users.findOne({ email });
  if (existing) return existing;

  await auth.api.signUpEmail({
    body: { email, password, name, image },
  });

  const created = await users.findOne({ email });
  if (!created) throw new Error(`Failed to create user ${email}`);
  return created;
}

async function seed() {
  console.log("🌱 Seeding PixelMart database...");
  const db = await connectDB();
  const auth = initAuth(db);
  const { users, categories, products, orders, payments, reviews } = getCollections();

  // 1. Create Demo Users (Admin, 3 Sellers, 2 Buyers)
  const admin = await ensureAuthUser(
    auth,
    "admin@pixelmart.dev",
    "Admin123",
    "Amina Rahman",
    "https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?w=300&h=300&fit=crop"
  );
  const seller1 = await ensureAuthUser(
    auth,
    "elena@pixelmart.dev",
    "Seller123",
    "Elena Rostova",
    "https://images.unsplash.com/photo-1580489944761-15a19d654956?w=300&h=300&fit=crop"
  );
  const seller2 = await ensureAuthUser(
    auth,
    "marcus@pixelmart.dev",
    "Seller123",
    "Marcus Vance",
    "https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=300&h=300&fit=crop"
  );
  const seller3 = await ensureAuthUser(
    auth,
    "sora@pixelmart.dev",
    "Seller123",
    "Sora Takahashi",
    "https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=300&h=300&fit=crop"
  );
  const buyer1 = await ensureAuthUser(
    auth,
    "alex@pixelmart.dev",
    "Buyer123",
    "Alex Rivera",
    "https://images.unsplash.com/photo-1500648767791-00dcc994a43e?w=300&h=300&fit=crop"
  );
  const buyer2 = await ensureAuthUser(
    auth,
    "nadia@pixelmart.dev",
    "Buyer123",
    "Nadia Chowdhury",
    "https://images.unsplash.com/photo-1494790108377-be9c29b29330?w=300&h=300&fit=crop"
  );

  // Set Roles, Profiles & Seller Store Info
  await Promise.all([
    users.updateOne(
      { _id: admin._id },
      {
        $set: {
          role: "admin",
          status: "active",
          bio: "Platform Operations Lead at PixelMart.",
          phone: "+1-555-0100",
        },
      }
    ),
    users.updateOne(
      { _id: seller1._id },
      {
        $set: {
          role: "seller",
          status: "active",
          bio: "Design systems architect crafting production Figma UI kits and SaaS dashboards.",
          phone: "+1-555-0142",
          sellerApplication: {
            status: "approved",
            storeName: "Kinetix UI Studio",
            storeDescription: "Enterprise-grade Figma design systems, SaaS templates, and icon packs.",
            portfolioUrl: "https://dribbble.com",
            expertise: "UI Kits & Design Systems",
            appliedAt: new Date(Date.now() - 120 * 86400000),
            reviewedAt: new Date(Date.now() - 118 * 86400000),
          },
          sellerVerification: {
            status: "approved",
            businessName: "Kinetix Design LLC",
            websiteUrl: "https://kinetix.design",
            notes: "Verified studio partner",
            submittedAt: new Date(Date.now() - 100 * 86400000),
            reviewedAt: new Date(Date.now() - 98 * 86400000),
          },
        },
      }
    ),
    users.updateOne(
      { _id: seller2._id },
      {
        $set: {
          role: "seller",
          status: "active",
          bio: "Full-stack engineer building Next.js boilerplates, SaaS starter kits, and developer tools.",
          phone: "+1-555-0188",
          sellerApplication: {
            status: "approved",
            storeName: "ForgeStack Labs",
            storeDescription: "Clean TypeScript, Next.js, and Node.js production codebases.",
            portfolioUrl: "https://github.com",
            expertise: "Website Templates & Source Code",
            appliedAt: new Date(Date.now() - 95 * 86400000),
            reviewedAt: new Date(Date.now() - 94 * 86400000),
          },
          sellerVerification: {
            status: "approved",
            businessName: "ForgeStack Labs Inc",
            websiteUrl: "https://forgestack.dev",
            notes: "Verified engineering studio",
            submittedAt: new Date(Date.now() - 80 * 86400000),
            reviewedAt: new Date(Date.now() - 78 * 86400000),
          },
        },
      }
    ),
    users.updateOne(
      { _id: seller3._id },
      {
        $set: {
          role: "seller",
          status: "active",
          bio: "3D illustrator, presentation designer, and technical author.",
          phone: "+1-555-0199",
          sellerApplication: {
            status: "approved",
            storeName: "Sora Visuals",
            storeDescription: "3D icons, editorial illustrations, pitch decks, and design e-books.",
            portfolioUrl: "https://behance.net",
            expertise: "Graphics, 3D & E-Books",
            appliedAt: new Date(Date.now() - 75 * 86400000),
            reviewedAt: new Date(Date.now() - 73 * 86400000),
          },
          sellerVerification: {
            status: "pending",
            businessName: "Sora Visuals Studio",
            websiteUrl: "https://soravisuals.art",
            notes: "Requesting verified creator badge",
            submittedAt: new Date(Date.now() - 5 * 86400000),
          },
        },
      }
    ),
    users.updateOne(
      { _id: buyer1._id },
      {
        $set: {
          role: "buyer",
          status: "active",
          bio: "Indie founder and product builder.",
          phone: "+1-555-0211",
        },
      }
    ),
    users.updateOne(
      { _id: buyer2._id },
      {
        $set: {
          role: "buyer",
          status: "active",
          bio: "Frontend developer & UI enthusiast.",
          phone: "+1-555-0244",
          sellerApplication: {
            status: "pending",
            storeName: "Nadia Micro-Interactions",
            storeDescription: "Framer Motion component libraries and interactive landing templates.",
            portfolioUrl: "https://github.com",
            expertise: "UI Animations & React Templates",
            appliedAt: new Date(Date.now() - 2 * 86400000),
          },
        },
      }
    ),
  ]);

  // 2. Seed Categories & Coupons (Embedded in first category to preserve 6-collection design)
  const categoryData: Array<Omit<CategoryDoc, "_id" | "createdAt" | "updatedAt">> = [
    {
      name: "Website Templates",
      slug: "website-templates",
      description: "Responsive Next.js, React, and HTML landing pages and web applications.",
      icon: "Layout",
      isActive: true,
      coupons: [
        {
          code: "WELCOME15",
          discountType: "percentage",
          discountValue: 15,
          minOrderAmount: 20,
          maxUses: 200,
          usedCount: 3,
          usedBy: [],
          expiresAt: new Date(Date.now() + 365 * 86400000),
          isActive: true,
          createdAt: new Date(),
        },
        {
          code: "SAVE10",
          discountType: "fixed",
          discountValue: 10,
          minOrderAmount: 35,
          maxUses: 100,
          usedCount: 1,
          usedBy: [],
          expiresAt: new Date(Date.now() + 180 * 86400000),
          isActive: true,
          createdAt: new Date(),
        },
      ],
    },
    {
      name: "UI Kits",
      slug: "ui-kits",
      description: "Production-ready Figma and Sketch design systems and component kits.",
      icon: "Layers",
      isActive: true,
    },
    {
      name: "Source Code",
      slug: "source-code",
      description: "Full-stack boilerplates, SaaS starter kits, and modular code packages.",
      icon: "Code2",
      isActive: true,
    },
    {
      name: "Graphics & Icons",
      slug: "graphics-icons",
      description: "Vector icon sets, brand kits, and high-resolution 3D renders.",
      icon: "Sparkles",
      isActive: true,
    },
    {
      name: "Illustrations",
      slug: "illustrations",
      description: "Editorial vector illustrations and customizable character packs.",
      icon: "Palette",
      isActive: true,
    },
    {
      name: "E-Books",
      slug: "e-books",
      description: "In-depth engineering handbooks, UI/UX playbooks, and creator guides.",
      icon: "BookOpen",
      isActive: true,
    },
    {
      name: "Presentation Templates",
      slug: "presentation-templates",
      description: "Investor pitch decks and keynote templates for startups and agencies.",
      icon: "Presentation",
      isActive: true,
    },
  ];

  for (const cat of categoryData) {
    await categories.updateOne(
      { slug: cat.slug },
      {
        $setOnInsert: {
          ...cat,
          createdAt: new Date(Date.now() - 120 * 86400000),
          updatedAt: new Date(),
        },
      },
      { upsert: true }
    );
  }

  // 3. Seed Products (only if collection is empty so re-running seed is idempotent)
  const existingProductCount = await products.countDocuments();
  if (existingProductCount === 0) {
    const now = Date.now();
    const seedProducts: ProductDoc[] = [
      {
        name: "Aether SaaS Next.js 16 Boilerplate",
        slug: slugify("Aether SaaS Next.js 16 Boilerplate"),
        category: "Source Code",
        shortDescription: "Complete multi-tenant SaaS starter with Stripe billing, auth, and admin analytics.",
        fullDescription:
          "Ship your SaaS product in days instead of months. Aether includes clean TypeScript architecture, App Router layouts, role-based dashboards, webhook handlers, email templates, and full documentation.",
        thumbnail: "https://images.unsplash.com/photo-1551288049-bebda4e38f71?w=900&h=560&fit=crop",
        previewImages: [
          "https://images.unsplash.com/photo-1551288049-bebda4e38f71?w=900&h=560&fit=crop",
          "https://images.unsplash.com/photo-1460925895917-afdab827c52f?w=900&h=560&fit=crop",
        ],
        price: 79,
        discountPrice: 59,
        tags: ["nextjs", "typescript", "saas", "tailwind", "stripe"],
        fileType: "ZIP",
        fileSize: "18.4 MB",
        fileKey: "seed_aether_saas.zip",
        fileName: "aether-saas-boilerplate-v2.zip",
        sellerId: seller2._id.toString(),
        sellerName: "ForgeStack Labs",
        sellerImage: seller2.image || "",
        status: "approved",
        totalSales: 48,
        averageRating: 4.9,
        reviewCount: 2,
        version: "2.1.0",
        updateNotes: "Added React 19 compatibility and improved dark mode contrast tokens.",
        createdAt: new Date(now - 90 * 86400000),
        updatedAt: new Date(now - 6 * 86400000),
      },
      {
        name: "Kinetix Enterprise Figma Design System",
        slug: slugify("Kinetix Enterprise Figma Design System"),
        category: "UI Kits",
        shortDescription: "1,400+ auto-layout Figma components with variables, tokens, and 40 dashboard screens.",
        fullDescription:
          "Built for product teams who value speed and precision. Kinetix offers semantic color variables, responsive breakpoints, accessible form controls, data tables, and interactive prototypes ready for handoff.",
        thumbnail: "https://images.unsplash.com/photo-1581291518633-83b4ebd1d83e?w=900&h=560&fit=crop",
        previewImages: [
          "https://images.unsplash.com/photo-1581291518633-83b4ebd1d83e?w=900&h=560&fit=crop",
          "https://images.unsplash.com/photo-1507238691740-187a5b1d37b8?w=900&h=560&fit=crop",
        ],
        price: 64,
        discountPrice: 49,
        tags: ["figma", "design-system", "ui-kit", "dashboard", "variables"],
        fileType: "FIG",
        fileSize: "42.0 MB",
        fileKey: "seed_kinetix_figma.fig",
        fileName: "kinetix-design-system.fig",
        sellerId: seller1._id.toString(),
        sellerName: "Kinetix UI Studio",
        sellerImage: seller1.image || "",
        status: "approved",
        totalSales: 62,
        averageRating: 5.0,
        reviewCount: 2,
        version: "3.0.0",
        updateNotes: "Added multi-brand variable modes and 12 new fintech chart widgets.",
        createdAt: new Date(now - 82 * 86400000),
        updatedAt: new Date(now - 10 * 86400000),
      },
      {
        name: "Chronos Agency & Portfolio Template",
        slug: slugify("Chronos Agency & Portfolio Template"),
        category: "Website Templates",
        shortDescription: "Editorial studio website template built with Next.js, Tailwind CSS, and Framer Motion.",
        fullDescription:
          "Crafted for creative agencies, design studios, and independent consultants. Features buttery-smooth page transitions, case study layouts, interactive project grids, and 100 Lighthouse performance.",
        thumbnail: "https://images.unsplash.com/photo-1467232004584-a241de8bcf5d?w=900&h=560&fit=crop",
        previewImages: [
          "https://images.unsplash.com/photo-1467232004584-a241de8bcf5d?w=900&h=560&fit=crop",
        ],
        price: 45,
        discountPrice: 34,
        tags: ["portfolio", "agency", "nextjs", "framer-motion", "landing"],
        fileType: "ZIP",
        fileSize: "12.8 MB",
        fileKey: "seed_chronos_template.zip",
        fileName: "chronos-agency-template.zip",
        sellerId: seller2._id.toString(),
        sellerName: "ForgeStack Labs",
        sellerImage: seller2.image || "",
        status: "approved",
        totalSales: 39,
        averageRating: 4.8,
        reviewCount: 1,
        version: "1.4.0",
        updateNotes: "Added case study MDX support.",
        createdAt: new Date(now - 70 * 86400000),
        updatedAt: new Date(now - 14 * 86400000),
      },
      {
        name: "Prism 3D Isometric Icon Pack (240+)",
        slug: slugify("Prism 3D Isometric Icon Pack"),
        category: "Graphics & Icons",
        shortDescription: "High-resolution 3D glass & matte icons in PNG and Blender source formats.",
        fullDescription:
          "Elevate your hero sections, onboarding flows, and pitch decks with 240+ cohesive 3D icons rendered at 2048x2048px with transparent backgrounds plus editable Blender studio scenes.",
        thumbnail: "https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=900&h=560&fit=crop",
        previewImages: [
          "https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=900&h=560&fit=crop",
        ],
        price: 38,
        discountPrice: null,
        tags: ["3d", "icons", "blender", "png", "graphics"],
        fileType: "ZIP",
        fileSize: "145 MB",
        fileKey: "seed_prism_3d.zip",
        fileName: "prism-3d-icons-pack.zip",
        sellerId: seller3._id.toString(),
        sellerName: "Sora Visuals",
        sellerImage: seller3.image || "",
        status: "approved",
        totalSales: 54,
        averageRating: 4.9,
        reviewCount: 1,
        version: "1.2.0",
        updateNotes: "Added 40 AI & developer category icons.",
        createdAt: new Date(now - 60 * 86400000),
        updatedAt: new Date(now - 12 * 86400000),
      },
      {
        name: "Series-A Startup Pitch Deck Kit",
        slug: slugify("Series-A Startup Pitch Deck Kit"),
        category: "Presentation Templates",
        shortDescription: "85+ investor-ready slides for PowerPoint, Keynote, and Figma with financial charts.",
        fullDescription:
          "Designed with venture advisors to communicate traction, unit economics, GTM strategy, and product roadmaps clearly. Includes light and dark slide masters.",
        thumbnail: "https://images.unsplash.com/photo-1557804506-669a67965ba0?w=900&h=560&fit=crop",
        previewImages: [
          "https://images.unsplash.com/photo-1557804506-669a67965ba0?w=900&h=560&fit=crop",
        ],
        price: 29,
        discountPrice: 22,
        tags: ["pitch-deck", "keynote", "powerpoint", "startup", "slides"],
        fileType: "PPTX",
        fileSize: "24.5 MB",
        fileKey: "seed_pitch_deck.pptx",
        fileName: "series-a-pitch-deck.pptx",
        sellerId: seller3._id.toString(),
        sellerName: "Sora Visuals",
        sellerImage: seller3.image || "",
        status: "approved",
        totalSales: 31,
        averageRating: 4.7,
        reviewCount: 0,
        version: "1.1.0",
        updateNotes: "Added ARR cohort slide layouts.",
        createdAt: new Date(now - 48 * 86400000),
        updatedAt: new Date(now - 20 * 86400000),
      },
      {
        name: "Full-Stack TypeScript Architecture E-Book",
        slug: slugify("Full-Stack TypeScript Architecture E-Book"),
        category: "E-Books",
        shortDescription: "320-page practical handbook covering modular APIs, MongoDB aggregations, and security.",
        fullDescription:
          "Learn production backend & frontend patterns used by senior engineers. Covers JWT authentication, RBAC, database indexing, caching strategies, and deployment checklists in PDF and EPUB.",
        thumbnail: "https://images.unsplash.com/photo-1532012197267-da84d127e765?w=900&h=560&fit=crop",
        previewImages: [
          "https://images.unsplash.com/photo-1532012197267-da84d127e765?w=900&h=560&fit=crop",
        ],
        price: 24,
        discountPrice: 19,
        tags: ["ebook", "typescript", "mongodb", "architecture", "pdf"],
        fileType: "PDF",
        fileSize: "14.2 MB",
        fileKey: "seed_ts_ebook.pdf",
        fileName: "fullstack-typescript-handbook.pdf",
        sellerId: seller2._id.toString(),
        sellerName: "ForgeStack Labs",
        sellerImage: seller2.image || "",
        status: "approved",
        totalSales: 44,
        averageRating: 4.8,
        reviewCount: 0,
        version: "2.0.0",
        updateNotes: "Updated chapter 7 for Express 5 & MongoDB 7.",
        createdAt: new Date(now - 38 * 86400000),
        updatedAt: new Date(now - 8 * 86400000),
      },
      {
        name: "Noir Editorial Vector Illustrations",
        slug: slugify("Noir Editorial Vector Illustrations"),
        category: "Illustrations",
        shortDescription: "65 hand-crafted SVG & AI editorial scenes for tech blogs, SaaS empty states, and onboarding.",
        fullDescription:
          "Minimalist, character-driven vector illustrations with customizable accent layers. Ideal for product empty states, feature callouts, and marketing websites.",
        thumbnail: "https://images.unsplash.com/photo-1618005198919-d3d4b5a92ead?w=900&h=560&fit=crop",
        previewImages: [
          "https://images.unsplash.com/photo-1618005198919-d3d4b5a92ead?w=900&h=560&fit=crop",
        ],
        price: 36,
        discountPrice: 28,
        tags: ["illustrations", "svg", "vector", "editorial", "onboarding"],
        fileType: "SVG",
        fileSize: "19.0 MB",
        fileKey: "seed_noir_vectors.zip",
        fileName: "noir-editorial-vectors.zip",
        sellerId: seller3._id.toString(),
        sellerName: "Sora Visuals",
        sellerImage: seller3.image || "",
        status: "approved",
        totalSales: 27,
        averageRating: 4.6,
        reviewCount: 0,
        version: "1.0.0",
        updateNotes: "Initial release.",
        createdAt: new Date(now - 30 * 86400000),
        updatedAt: new Date(now - 30 * 86400000),
      },
      {
        name: "FinPulse Banking & Crypto Mobile UI Kit",
        slug: slugify("FinPulse Banking & Crypto Mobile UI Kit"),
        category: "UI Kits",
        shortDescription: "110+ iOS & Android fintech screens in Figma with light and dark theme tokens.",
        fullDescription:
          "Complete mobile banking, card management, portfolio tracking, and instant transfer user flows. Organized with strict naming conventions for effortless developer handoff.",
        thumbnail: "https://images.unsplash.com/photo-1563986768609-322da13575f3?w=900&h=560&fit=crop",
        previewImages: [
          "https://images.unsplash.com/photo-1563986768609-322da13575f3?w=900&h=560&fit=crop",
        ],
        price: 52,
        discountPrice: null,
        tags: ["mobile", "fintech", "figma", "ios", "ui-kit"],
        fileType: "FIG",
        fileSize: "31.6 MB",
        fileKey: "seed_finpulse_ui.fig",
        fileName: "finpulse-mobile-ui-kit.fig",
        sellerId: seller1._id.toString(),
        sellerName: "Kinetix UI Studio",
        sellerImage: seller1.image || "",
        status: "approved",
        totalSales: 35,
        averageRating: 4.9,
        reviewCount: 0,
        version: "1.3.0",
        updateNotes: "Added Apple Pay wallet screen variants.",
        createdAt: new Date(now - 22 * 86400000),
        updatedAt: new Date(now - 5 * 86400000),
      },
      {
        name: "ShopFlow Headless E-Commerce Storefront",
        slug: slugify("ShopFlow Headless E-Commerce Storefront"),
        category: "Website Templates",
        shortDescription: "High-converting minimalist storefront built with Next.js App Router and Tailwind CSS.",
        fullDescription:
          "Includes mega-menu navigation, faceted collection filters, quick-view drawers, cart slide-over, and Stripe checkout integration.",
        thumbnail: "https://images.unsplash.com/photo-1472851294608-062f824d29cc?w=900&h=560&fit=crop",
        previewImages: [
          "https://images.unsplash.com/photo-1472851294608-062f824d29cc?w=900&h=560&fit=crop",
        ],
        price: 59,
        discountPrice: 44,
        tags: ["ecommerce", "storefront", "nextjs", "tailwind", "stripe"],
        fileType: "ZIP",
        fileSize: "15.1 MB",
        fileKey: "seed_shopflow.zip",
        fileName: "shopflow-storefront.zip",
        sellerId: seller2._id.toString(),
        sellerName: "ForgeStack Labs",
        sellerImage: seller2.image || "",
        status: "approved",
        totalSales: 29,
        averageRating: 4.7,
        reviewCount: 0,
        version: "1.0.0",
        updateNotes: "Initial release.",
        createdAt: new Date(now - 14 * 86400000),
        updatedAt: new Date(now - 14 * 86400000),
      },
      {
        name: "Nexus AI Chat & Agent Dashboard UI",
        slug: slugify("Nexus AI Chat & Agent Dashboard UI"),
        category: "UI Kits",
        shortDescription: "Modern AI copilot, prompt studio, and token analytics UI kit for Figma & React.",
        fullDescription:
          "Purpose-built for AI startups. Includes streaming message bubbles, tool-call cards, model selectors, and usage quota charts.",
        thumbnail: "https://images.unsplash.com/photo-1677442136019-21780ecad995?w=900&h=560&fit=crop",
        previewImages: [
          "https://images.unsplash.com/photo-1677442136019-21780ecad995?w=900&h=560&fit=crop",
        ],
        price: 49,
        discountPrice: 39,
        tags: ["ai", "chatbot", "figma", "dashboard", "saas"],
        fileType: "FIG",
        fileSize: "27.8 MB",
        fileKey: "seed_nexus_ai.fig",
        fileName: "nexus-ai-dashboard.fig",
        sellerId: seller1._id.toString(),
        sellerName: "Kinetix UI Studio",
        sellerImage: seller1.image || "",
        status: "approved",
        totalSales: 21,
        averageRating: 4.8,
        reviewCount: 0,
        version: "1.0.0",
        updateNotes: "Initial release.",
        createdAt: new Date(now - 7 * 86400000),
        updatedAt: new Date(now - 7 * 86400000),
      },
      {
        name: "PulseMetrics Express + MongoDB Analytics API",
        slug: slugify("PulseMetrics Express MongoDB Analytics API"),
        category: "Source Code",
        shortDescription: "Modular REST API starter for event ingestion, aggregation pipelines, and JWT RBAC.",
        fullDescription:
          "Production-ready Express 5 + TypeScript microservice template with rate limiting, Zod validation, and MongoDB aggregation examples.",
        thumbnail: "https://images.unsplash.com/photo-1555066931-4365d14bab8c?w=900&h=560&fit=crop",
        previewImages: [
          "https://images.unsplash.com/photo-1555066931-4365d14bab8c?w=900&h=560&fit=crop",
        ],
        price: 42,
        discountPrice: null,
        tags: ["express", "mongodb", "api", "backend", "nodejs"],
        fileType: "ZIP",
        fileSize: "8.4 MB",
        fileKey: "seed_pulsemetrics.zip",
        fileName: "pulsemetrics-api.zip",
        sellerId: seller2._id.toString(),
        sellerName: "ForgeStack Labs",
        sellerImage: seller2.image || "",
        status: "approved",
        totalSales: 18,
        averageRating: 4.6,
        reviewCount: 0,
        version: "1.0.0",
        updateNotes: "Initial release.",
        createdAt: new Date(now - 4 * 86400000),
        updatedAt: new Date(now - 4 * 86400000),
      },
      {
        name: "BrandCraft Minimalist Identity Guidelines",
        slug: slugify("BrandCraft Minimalist Identity Guidelines"),
        category: "Presentation Templates",
        shortDescription: "Clean 48-slide brand book template for typography, color grids, and logo usage.",
        fullDescription:
          "Deliver polished brand identity guidelines to clients in minutes. Fully editable typography scales, spacing grids, and mockup frames.",
        thumbnail: "https://images.unsplash.com/photo-1542744173-8e7e53415bb0?w=900&h=560&fit=crop",
        previewImages: [
          "https://images.unsplash.com/photo-1542744173-8e7e53415bb0?w=900&h=560&fit=crop",
        ],
        price: 32,
        discountPrice: 25,
        tags: ["branding", "guidelines", "slides", "agency", "minimal"],
        fileType: "PDF",
        fileSize: "21.0 MB",
        fileKey: "seed_brandcraft.pdf",
        fileName: "brandcraft-guidelines.pdf",
        sellerId: seller3._id.toString(),
        sellerName: "Sora Visuals",
        sellerImage: seller3.image || "",
        status: "approved",
        totalSales: 15,
        averageRating: 4.7,
        reviewCount: 0,
        version: "1.0.0",
        updateNotes: "Initial release.",
        createdAt: new Date(now - 2 * 86400000),
        updatedAt: new Date(now - 2 * 86400000),
      },
      // Pending product for Admin review queue
      {
        name: "Veloce SaaS Email Templates Pack (30+)",
        slug: slugify("Veloce SaaS Email Templates Pack"),
        category: "Website Templates",
        shortDescription: "Responsive React Email & MJML transactional templates for onboarding and receipts.",
        fullDescription:
          "Tested across Gmail, Apple Mail, and Outlook. Includes welcome, invoice, password reset, and weekly digest templates.",
        thumbnail: "https://images.unsplash.com/photo-1596526131083-e8c633c948d2?w=900&h=560&fit=crop",
        previewImages: [
          "https://images.unsplash.com/photo-1596526131083-e8c633c948d2?w=900&h=560&fit=crop",
        ],
        price: 29,
        discountPrice: null,
        tags: ["email", "react-email", "saas", "templates"],
        fileType: "ZIP",
        fileSize: "6.2 MB",
        fileKey: "seed_veloce_email.zip",
        fileName: "veloce-email-templates.zip",
        sellerId: seller1._id.toString(),
        sellerName: "Kinetix UI Studio",
        sellerImage: seller1.image || "",
        status: "pending",
        totalSales: 0,
        averageRating: 0,
        reviewCount: 0,
        version: "1.0.0",
        updateNotes: "Initial submission.",
        createdAt: new Date(now - 1 * 86400000),
        updatedAt: new Date(now - 1 * 86400000),
      },
    ];

    const insertedProducts = await products.insertMany(seedProducts);
    const pIds = Object.values(insertedProducts.insertedIds).map((id) => id.toString());

    // 4. Seed Historical Paid Orders & Payments across last 4 months for Real Aggregation Charts
    const seedOrderConfigs = [
      { buyer: buyer1, prodIdx: [0, 1], daysAgo: 92, orderNum: "PM-SEED-1001" },
      { buyer: buyer2, prodIdx: [2, 3], daysAgo: 64, orderNum: "PM-SEED-1002" },
      { buyer: buyer1, prodIdx: [3, 4], daysAgo: 35, orderNum: "PM-SEED-1003" },
      { buyer: buyer2, prodIdx: [0, 5], daysAgo: 18, orderNum: "PM-SEED-1004" },
      { buyer: buyer1, prodIdx: [7, 9], daysAgo: 5, orderNum: "PM-SEED-1005" },
    ];

    for (const cfg of seedOrderConfigs) {
      const orderDate = new Date(now - cfg.daysAgo * 86400000);
      const items = cfg.prodIdx.map((idx) => {
        const p = seedProducts[idx];
        const unitPrice = p.discountPrice ?? p.price;
        const commission = roundMoney(unitPrice * 0.1);
        const netEarnings = roundMoney(unitPrice - commission);
        return {
          productId: pIds[idx],
          productName: p.name,
          thumbnail: p.thumbnail,
          category: p.category,
          sellerId: p.sellerId,
          sellerName: p.sellerName,
          price: p.price,
          discountPrice: p.discountPrice ?? null,
          unitPrice,
          quantity: 1,
          grossAmount: unitPrice,
          commission,
          netEarnings,
          fileKey: p.fileKey,
          fileName: p.fileName,
          fileType: p.fileType,
          fileSize: p.fileSize,
        };
      });

      const subtotal = roundMoney(items.reduce((s, i) => s + i.grossAmount, 0));
      const txId = `pi_seed_${cfg.orderNum.toLowerCase()}`;

      const orderDoc: OrderDoc = {
        orderNumber: cfg.orderNum,
        buyerId: cfg.buyer._id.toString(),
        buyerName: cfg.buyer.name,
        buyerEmail: cfg.buyer.email,
        items,
        subtotal,
        discount: 0,
        couponCode: null,
        totalAmount: subtotal,
        paymentStatus: "paid",
        orderStatus: "completed",
        transactionId: txId,
        stripeSessionId: `cs_test_${cfg.orderNum.toLowerCase()}`,
        createdAt: orderDate,
        updatedAt: orderDate,
      };

      const orderRes = await orders.insertOne(orderDoc);

      const paymentDoc: PaymentDoc = {
        orderId: orderRes.insertedId.toString(),
        orderNumber: cfg.orderNum,
        buyerId: cfg.buyer._id.toString(),
        buyerName: cfg.buyer.name,
        buyerEmail: cfg.buyer.email,
        gateway: "stripe",
        transactionId: txId,
        stripeSessionId: `cs_test_${cfg.orderNum.toLowerCase()}`,
        amount: subtotal,
        currency: "USD",
        status: "paid",
        validationDetails: {
          stripeStatus: "complete",
          paymentStatus: "paid",
          verifiedBy: "stripe-api",
        },
        validatedAt: orderDate,
        createdAt: orderDate,
        updatedAt: orderDate,
      };
      await payments.insertOne(paymentDoc);
    }

    // 5. Seed 6 Genuine Verified Customer Reviews
    const seedReviews: ReviewDoc[] = [
      {
        productId: pIds[0],
        productName: seedProducts[0].name,
        buyerId: buyer1._id.toString(),
        buyerName: buyer1.name,
        buyerImage: buyer1.image || "",
        sellerId: seedProducts[0].sellerId,
        rating: 5,
        comment:
          "Saved our startup at least 3 weeks of boilerplate engineering. The TypeScript structure and Stripe billing setup worked out of the box.",
        isRemoved: false,
        createdAt: new Date(now - 85 * 86400000),
        updatedAt: new Date(now - 85 * 86400000),
      },
      {
        productId: pIds[1],
        productName: seedProducts[1].name,
        buyerId: buyer1._id.toString(),
        buyerName: buyer1.name,
        buyerImage: buyer1.image || "",
        sellerId: seedProducts[1].sellerId,
        rating: 5,
        comment:
          "Hands down the cleanest Figma design system I have purchased. Auto-layout constraints and variable tokens are thoughtfully organized.",
        isRemoved: false,
        createdAt: new Date(now - 80 * 86400000),
        updatedAt: new Date(now - 80 * 86400000),
      },
      {
        productId: pIds[2],
        productName: seedProducts[2].name,
        buyerId: buyer2._id.toString(),
        buyerName: buyer2.name,
        buyerImage: buyer2.image || "",
        sellerId: seedProducts[2].sellerId,
        rating: 5,
        comment:
          "The Framer Motion transitions feel effortless and refined. We launched our studio redesign in a single weekend.",
        isRemoved: false,
        createdAt: new Date(now - 55 * 86400000),
        updatedAt: new Date(now - 55 * 86400000),
      },
      {
        productId: pIds[3],
        productName: seedProducts[3].name,
        buyerId: buyer2._id.toString(),
        buyerName: buyer2.name,
        buyerImage: buyer2.image || "",
        sellerId: seedProducts[3].sellerId,
        rating: 5,
        comment:
          "Crisp 3D lighting and consistent perspective across all 240 icons. Instant download worked smoothly right after checkout.",
        isRemoved: false,
        createdAt: new Date(now - 50 * 86400000),
        updatedAt: new Date(now - 50 * 86400000),
      },
      {
        productId: pIds[0],
        productName: seedProducts[0].name,
        buyerId: buyer2._id.toString(),
        buyerName: buyer2.name,
        buyerImage: buyer2.image || "",
        sellerId: seedProducts[0].sellerId,
        rating: 5,
        comment:
          "Super clean codebase and great documentation. Worth every dollar for anyone launching a modern Next.js product.",
        isRemoved: false,
        createdAt: new Date(now - 15 * 86400000),
        updatedAt: new Date(now - 15 * 86400000),
      },
      {
        productId: pIds[5],
        productName: seedProducts[5].name,
        buyerId: buyer2._id.toString(),
        buyerName: buyer2.name,
        buyerImage: buyer2.image || "",
        sellerId: seedProducts[5].sellerId,
        rating: 5,
        comment:
          "Clear, practical, and packed with real MongoDB aggregation patterns. No fluff at all.",
        isRemoved: false,
        createdAt: new Date(now - 10 * 86400000),
        updatedAt: new Date(now - 10 * 86400000),
      },
    ];

    await reviews.insertMany(seedReviews);
  }

  console.log("✅ Seed completed successfully!");
  console.log("   Admin  : admin@pixelmart.dev  / Admin123");
  console.log("   Seller : elena@pixelmart.dev  / Seller123");
  console.log("   Buyer  : alex@pixelmart.dev   / Buyer123");
  console.log("   Coupons: WELCOME15 (15% off), SAVE10 ($10 off)");
  await closeDB();
}

seed().catch((err) => {
  console.error("❌ Seed failed:", err);
  process.exit(1);
});
