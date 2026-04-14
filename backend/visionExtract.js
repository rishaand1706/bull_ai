/**
 * visionExtract.js
 *
 * Vision-based extraction for scanned or image-heavy PDFs.
 * Uses pdf2pic to rasterize pages, then sends images to Claude Vision.
 *
 * Usage:
 *   const result = await extractWithVision(pdfPath, company);
 *
 * Requirements:
 *   npm install pdf2pic
 *   System deps: graphicsmagick, ghostscript
 *   (brew install graphicsmagick ghostscript  OR  apt-get install graphicsmagick ghostscript)
 */

import Anthropic from "@anthropic-ai/sdk";
import { fromPath } from "pdf2pic";
import fs from "fs";
import path from "path";

const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

const VISION_PAGES_DIR = "./vision_pages";
const MAX_PAGES        = 6;   // process at most 6 pages (cost control)
const BATCH_SIZE       = 3;   // send 3 pages per API call

/* ─────────────────────────────────────────────
   Rasterize PDF pages to PNG
───────────────────────────────────────────── */
async function rasterizePages(pdfPath, maxPages = MAX_PAGES) {
  if (!fs.existsSync(VISION_PAGES_DIR)) {
    fs.mkdirSync(VISION_PAGES_DIR, { recursive: true });
  }

  const convert = fromPath(pdfPath, {
    density:      150,           // 150 dpi — enough for text, not huge files
    saveFilename: "page",
    savePath:     VISION_PAGES_DIR,
    format:       "png",
    width:        1200,
    height:       1600
  });

  const pageNums = Array.from({ length: maxPages }, (_, i) => i + 1);

  const results = [];
  for (const pageNum of pageNums) {
    try {
      const result = await convert(pageNum, { responseType: "buffer" });
      if (result?.buffer) results.push({ page: pageNum, buffer: result.buffer });
      else if (result?.path && fs.existsSync(result.path)) {
        results.push({ page: pageNum, buffer: fs.readFileSync(result.path) });
      }
    } catch (err) {
      // Page doesn't exist (PDF has fewer pages) or conversion error — stop
      console.log(`[visionExtract] Rasterization stopped at page ${pageNum}: ${err.message}`);
      break;
    }
  }

  return results;
}

/* ─────────────────────────────────────────────
   Send batch of page images to Claude Vision
───────────────────────────────────────────── */
async function extractFromPageBatch(pages, company, batchIndex) {
  const imageContent = pages.map(({ page, buffer }) => ({
    type: "image",
    source: {
      type:       "base64",
      media_type: "image/png",
      data:       buffer.toString("base64")
    }
  }));

  const textPrompt = {
    type: "text",
    text: `
You are a senior financial analyst reviewing pages from a broker research report for ${company}.
These are page images from a PDF that could not be parsed as text.
Batch: ${batchIndex + 1} (pages ${pages.map(p => p.page).join(", ")})

EXTRACT all financial data visible in these pages.

Return STRICT JSON only (no markdown):

{
  "marketCap": "string or null",
  "highLow": "string or null",
  "freeFloat": "string or null",
  "beta": number or null,
  "targetPrice": "string or null",
  "rating": "string or null",
  "cmp": "string or null",

  "highlights": ["key points"],
  "outlook": "string or null",
  "valuation": "string or null",

  "quarterly": {
    "<MetricName>": { "<PeriodLabel>": number or null }
  },

  "annual": {
    "<MetricName>": { "<PeriodLabel>": number or null }
  },

  "revenueTrend": {
    "<PeriodLabel>": number or null
  }
}

Use ACTUAL period labels exactly as shown in the document.
Return null for values you cannot read with confidence.
`
  };

  const response = await anthropic.messages.create({
    model:      "claude-opus-4-20250514", // Vision requires Opus
    max_tokens: 3000,
    messages: [{ role: "user", content: [...imageContent, textPrompt] }]
  });

  const raw   = response.content[0].text;
  const match = raw.match(/\{[\s\S]*\}/);
  if (!match) return null;

  try {
    return JSON.parse(match[0]);
  } catch {
    console.warn(`[visionExtract] Batch ${batchIndex + 1} returned invalid JSON`);
    return null;
  }
}

/* ─────────────────────────────────────────────
   MAIN EXPORT
───────────────────────────────────────────── */
export async function extractWithVision(pdfPath, company) {
  console.log(`[visionExtract] Starting vision extraction for "${company}"`);

  const pages = await rasterizePages(pdfPath);
  if (pages.length === 0) {
    throw new Error("Could not rasterize any pages from this PDF");
  }

  console.log(`[visionExtract] Rasterized ${pages.length} pages`);

  // Process in batches
  const batchResults = [];
  for (let i = 0; i < pages.length; i += BATCH_SIZE) {
    const batch = pages.slice(i, i + BATCH_SIZE);
    console.log(`[visionExtract] Processing batch ${Math.floor(i / BATCH_SIZE) + 1}`);
    const result = await extractFromPageBatch(batch, company, Math.floor(i / BATCH_SIZE));
    if (result) batchResults.push(result);
  }

  // Cleanup rasterized images
  pages.forEach(({ page }) => {
    const filePath = path.join(VISION_PAGES_DIR, `page.${page}.png`);
    if (fs.existsSync(filePath)) fs.unlink(filePath, () => {});
  });

  return batchResults;
}
