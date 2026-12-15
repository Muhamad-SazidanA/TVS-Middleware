import type { DocCode } from "./vendorReportConstants";

export interface VendorCandidate {
  id: string;
  name: string;
  aliases: string[];
  isActive: boolean;
}

export type VendorMatchResult =
  | {
      status: "matched";
      vendor: VendorCandidate;
      matchedAlias: string;
      ocrFieldName: "Identitas_Penjual" | "Shipper";
      ocrFieldValue: string;
    }
  | {
      status: "unresolved";
      reason: "empty_ocr_field" | "no_match" | "multiple_matches";
      candidates: VendorCandidate[];
      ocrFieldName: "Identitas_Penjual" | "Shipper";
      ocrFieldValue: string;
    };

export function normalizeVendorMatchText(text: string): string {
  return String(text || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function getOcrFieldForDocCode(docCode: DocCode): "Identitas_Penjual" | "Shipper" {
  return docCode === "BL" ? "Shipper" : "Identitas_Penjual";
}

function parseIsiObject(isi: unknown): Record<string, unknown> {
  if (!isi) return {};
  if (typeof isi === "string") {
    try {
      const parsed = JSON.parse(isi);
      return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }
  return typeof isi === "object" ? (isi as Record<string, unknown>) : {};
}

function readFieldString(fieldsObj: Record<string, unknown>, key: string): string {
  const entry = fieldsObj[key];
  if (typeof entry === "string") return entry.trim();
  if (entry && typeof entry === "object") {
    const val = (entry as Record<string, unknown>).value ?? (entry as Record<string, unknown>).ocr_text;
    if (typeof val === "string") return val.trim();
  }
  return "";
}

export function extractVendorOcrSourceText(isi: unknown, docCode: DocCode): string {
  const parsed = parseIsiObject(isi);
  const fieldsObj =
    parsed.fields && typeof parsed.fields === "object"
      ? (parsed.fields as Record<string, unknown>)
      : {};
  const fieldName = getOcrFieldForDocCode(docCode);
  return readFieldString(fieldsObj, fieldName);
}

export function extractDocNumberFromIsi(
  isi: unknown,
  docCode: DocCode,
  fallback?: string | null
): string {
  const parsed = parseIsiObject(isi);
  const fieldsObj =
    parsed.fields && typeof parsed.fields === "object"
      ? (parsed.fields as Record<string, unknown>)
      : {};

  if (docCode === "BL") {
    const blNo = readFieldString(fieldsObj, "No_BL");
    if (blNo) return blNo;
  }

  const invNo = readFieldString(fieldsObj, "No_Invoice");
  if (invNo) return invNo;

  return String(fallback || "").trim();
}

export function extractFileMetaFromIsi(isi: unknown): {
  fileUrl: string | null;
  originalFileName: string | null;
} {
  const parsed = parseIsiObject(isi);
  const fileUrl = typeof parsed.fileUrl === "string" && parsed.fileUrl.trim() ? parsed.fileUrl.trim() : null;
  const originalFileName =
    typeof parsed.originalFileName === "string" && parsed.originalFileName.trim()
      ? parsed.originalFileName.trim()
      : null;
  return { fileUrl, originalFileName };
}

/**
 * Matches extracted vendor text from OCR (Identitas_Penjual or Shipper) against active vendors' aliases.
 * Zero or multiple matches deliberately return "unresolved" so the operator picks manually.
 */
export function matchVendorByOcrText(
  ocrText: string,
  vendors: VendorCandidate[],
  docCode: DocCode
): VendorMatchResult {
  const ocrFieldName = getOcrFieldForDocCode(docCode);
  const ocrFieldValue = String(ocrText || "").trim();
  const normalizedOcr = normalizeVendorMatchText(ocrFieldValue);

  if (!normalizedOcr) {
    return {
      status: "unresolved",
      reason: "empty_ocr_field",
      candidates: [],
      ocrFieldName,
      ocrFieldValue,
    };
  }

  const paddedOcr = ` ${normalizedOcr} `;
  const matches: Array<{ vendor: VendorCandidate; alias: string }> = [];

  for (const vendor of vendors) {
    if (!vendor.isActive) continue;
    const aliases = Array.isArray(vendor.aliases) ? vendor.aliases : [];
    let matchedAlias: string | null = null;

    for (const rawAlias of aliases) {
      const normalizedAlias = normalizeVendorMatchText(rawAlias);
      if (!normalizedAlias) continue;
      if (paddedOcr.includes(` ${normalizedAlias} `)) {
        matchedAlias = rawAlias;
        break;
      }
    }

    if (matchedAlias) {
      matches.push({ vendor, alias: matchedAlias });
    }
  }

  if (matches.length === 1 && matches[0]) {
    return {
      status: "matched",
      vendor: matches[0].vendor,
      matchedAlias: matches[0].alias,
      ocrFieldName,
      ocrFieldValue,
    };
  }

  return {
    status: "unresolved",
    reason: matches.length > 1 ? "multiple_matches" : "no_match",
    candidates: matches.map((m) => m.vendor),
    ocrFieldName,
    ocrFieldValue,
  };
}
