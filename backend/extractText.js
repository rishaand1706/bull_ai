import fs from "fs";
import pdf from "pdf-parse";
import { parse } from "csv-parse/sync";

/* ─────────────────────────────────────────────
   TEXT QUALITY ASSESSMENT
   Heuristic to detect scanned / image-based PDFs
   where pdf-parse returns garbage or near-empty text.
───────────────────────────────────────────── */
function assessTextQuality(text, pageCount) {
  const charsPerPage = text.length / Math.max(pageCount, 1);
  const wordCount    = (text.match(/\b\w{3,}\b/g) || []).length;
  const numberDensity = (text.match(/\d+[.,]?\d*/g) || []).length / Math.max(wordCount, 1);

  return {
    charsPerPage,
    wordCount,
    numberDensity,
    // A real text PDF should have at least 200 chars/page and 50 real words
    likelyScanned: charsPerPage < 200 || wordCount < 50,
    likelyTableHeavy: numberDensity > 0.4  // lots of numbers → financial tables present
  };
}

/* ─────────────────────────────────────────────
   CLEAN RAW PDF TEXT
   Removes control chars, zero-width chars,
   excess whitespace while preserving table structure.
───────────────────────────────────────────── */
function cleanPdfText(raw) {
  return raw
    .replace(/\u0000/g, "")                         // null bytes
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, " ") // control chars (keep \t \n \r)
    .replace(/[^\x20-\x7E\n\r\t]/g, " ")            // non-ASCII artifacts
    .replace(/[ \t]{3,}/g, "  ")                    // collapse excessive spaces (but keep 2 for table alignment)
    .replace(/\n{4,}/g, "\n\n\n")                   // max 3 consecutive newlines
    .trim();
}

/* ─────────────────────────────────────────────
   TABLE STRUCTURE PRESERVATION
   Tries to convert whitespace-aligned columns
   into pipe-delimited rows for better LLM parsing.
   Only activates on lines that look like table rows.
───────────────────────────────────────────── */
function preserveTableStructure(text) {
  const lines = text.split("\n");
  const out   = [];

  for (const line of lines) {
    // Detect lines that look like table rows: 3+ whitespace-separated numeric tokens
    const tokens = line.trim().split(/\s{2,}/);
    const numericCount = tokens.filter(t => /^-?[\d,]+\.?\d*$/.test(t.trim())).length;

    if (tokens.length >= 3 && numericCount >= 2) {
      out.push(tokens.join(" | "));  // convert to pipe-delimited for LLM
    } else {
      out.push(line);
    }
  }

  return out.join("\n");
}

/* ─────────────────────────────────────────────
   MAIN EXPORT
───────────────────────────────────────────── */
export async function extractText(file) {
  const buffer = fs.readFileSync(file.path);

  // ── PDF ──
  if (file.mimetype === "application/pdf") {
    const data = await pdf(buffer);
    const pageCount = data.numpages || 1;

    let cleaned = cleanPdfText(data.text);

    const quality = assessTextQuality(cleaned, pageCount);
    console.log("[extractText] PDF quality assessment:", quality);

    if (quality.likelyScanned) {
      console.warn(
        "[extractText] WARNING: PDF appears to be scanned or image-based. " +
        "Text extraction quality will be low. " +
        "Consider enabling vision-based extraction (pdfToImages + Claude Vision)."
      );
      // Attach a flag so downstream can decide to use vision fallback
      cleaned = `[EXTRACTION_WARNING: LOW_TEXT_QUALITY pages=${pageCount} chars_per_page=${Math.round(quality.charsPerPage)}]\n\n` + cleaned;
    }

    if (quality.likelyTableHeavy) {
      console.log("[extractText] Table-heavy PDF detected. Applying table structure preservation.");
      cleaned = preserveTableStructure(cleaned);
    }

    console.log(`[extractText] PDF extracted: ${cleaned.length} chars, ${pageCount} pages`);
    return cleaned;
  }

  // ── TXT ──
  if (file.mimetype === "text/plain") {
    return buffer.toString("utf-8");
  }

  // ── CSV ──
  if (file.mimetype === "text/csv") {
    const records = parse(buffer.toString("utf-8"), {
      columns: true,
      skip_empty_lines: true,
      trim: true
    });
    return JSON.stringify(records, null, 2);
  }

  throw new Error(`Unsupported file type: ${file.mimetype}`);
}
