import { Router, Request, Response, NextFunction } from "express";
import { z } from "zod";
import { getCollections } from "../../config/db.js";
import { env } from "../../config/env.js";
import { AppError } from "../../middlewares/error.middleware.js";

const router = Router();

const recommendSchema = z.object({
  query: z.string().min(3, "Please describe what digital asset you are looking for").max(400),
});

/**
 * Mandatory AI Integration: AI-Powered Product Recommendation System
 * Uses Google Gemini API secured via backend environment variable GEMINI_API_KEY,
 * grounded in live approved PixelMart products from MongoDB.
 */
router.post("/recommend", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { query } = recommendSchema.parse(req.body);
    const { products } = getCollections();

    const catalog = await products
      .find(
        { status: "approved" },
        {
          projection: {
            _id: 1,
            name: 1,
            category: 1,
            shortDescription: 1,
            price: 1,
            discountPrice: 1,
            tags: 1,
            fileType: 1,
            averageRating: 1,
            totalSales: 1,
            thumbnail: 1,
            sellerName: 1,
          },
        }
      )
      .sort({ totalSales: -1, averageRating: -1 })
      .limit(30)
      .toArray();

    if (catalog.length === 0) {
      return res.json({
        success: true,
        data: {
          summary: "No approved products are available in the catalog yet.",
          recommendations: [],
          source: "catalog",
        },
      });
    }

    if (!env.geminiApiKey) {
      throw new AppError(
        "AI recommendation service is not configured yet. Please add GEMINI_API_KEY to the server environment variables.",
        503,
        "AI_NOT_CONFIGURED"
      );
    }

    const compactCatalog = catalog.map((p) => ({
      id: p._id!.toString(),
      name: p.name,
      category: p.category,
      price: p.discountPrice || p.price,
      fileType: p.fileType,
      rating: p.averageRating,
      tags: p.tags,
      summary: p.shortDescription,
    }));

    const prompt = [
      `You are PixelMart's AI Digital Asset Advisor.`,
      `User Request: "${query}"`,
      `Available Approved Marketplace Products (JSON):`,
      JSON.stringify(compactCatalog),
      `Task: Pick up to 4 most relevant products from the list above that best match the user's request.`,
      `Return ONLY valid JSON (no markdown fences) matching this exact shape:`,
      `{"summary":"One concise helpful paragraph explaining why these picks fit the user's project.","picks":[{"id":"<exact product id>","reason":"One short sentence explaining why this product matches."}]}`,
    ].join("\n");

    const candidateModels = Array.from(
      new Set([env.geminiModel, "gemini-3.5-flash-lite", "gemini-3.8-flash"])
    );

    let aiResponse: globalThis.Response | null = null;
    for (const model of candidateModels) {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        model
      )}:generateContent?key=${encodeURIComponent(env.geminiApiKey)}`;

      const resAttempt = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.4,
            responseMimeType: "application/json",
          },
        }),
      });

      if (resAttempt.ok) {
        aiResponse = resAttempt;
        break;
      }
      const errText = await resAttempt.text().catch(() => "");
      console.warn(`[Gemini API ${model}]:`, resAttempt.status, errText);
    }

    if (!aiResponse || !aiResponse.ok) {
      throw new AppError(
        "The AI recommendation service is temporarily unavailable. Please try again in a moment.",
        502,
        "AI_UPSTREAM_ERROR"
      );
    }

    const payload = (await aiResponse.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const rawText = payload?.candidates?.[0]?.content?.parts?.[0]?.text || "{}";
    const cleaned = rawText.replace(/```json|```/g, "").trim();

    let parsedAI: { summary?: string; picks?: Array<{ id: string; reason: string }> } = {};
    try {
      parsedAI = JSON.parse(cleaned);
    } catch {
      parsedAI = { summary: "Here are the top matching assets from PixelMart.", picks: [] };
    }

    const productMap = new Map(catalog.map((p) => [p._id!.toString(), p]));
    const recommendations = (parsedAI.picks || [])
      .map((pick) => {
        const product = productMap.get(pick.id);
        if (!product) return null;
        return {
          product,
          reason: pick.reason,
        };
      })
      .filter(Boolean);

    res.json({
      success: true,
      data: {
        summary:
          parsedAI.summary ||
          "Based on your project requirements, here are the best matching digital assets on PixelMart.",
        recommendations,
        source: "gemini-ai",
      },
    });
  } catch (err) {
    next(err);
  }
});

export default router;
