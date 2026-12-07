import { env } from "~/env";
import { evaluateBatchComparison } from "~/app/matching/_components/detailAdapter";
import { extractNanonetsId, filterCategoryData } from "~/utils/nanonetsFilter";
import type { DbEquivalencyGroup } from "~/utils/valueEquivalency";
import type { WorkflowStep } from "~/types/workflow";

export { extractNanonetsId, filterCategoryData };

export const CATEGORY_MODEL_MAP: Record<string, string> = {
  // USC 7 Official Document Categories
  PIB: env.MODEL_PIB || "233e650f-2b0e-4c56-8d98-35f40e032a60",
  "PIB (File Acuan)": env.MODEL_PIB || "233e650f-2b0e-4c56-8d98-35f40e032a60",
  Invoice: env.MODEL_INVOICE || "dab11666-7657-46e7-8efb-3fed630ee96e",
  "Commercial Invoice": env.MODEL_INVOICE || "dab11666-7657-46e7-8efb-3fed630ee96e",
  CI: env.MODEL_INVOICE || "dab11666-7657-46e7-8efb-3fed630ee96e",
  "Packing List": env.MODEL_PACKING_LIST || "133a8cb8-762f-4002-9878-bbb333706775",
  PL: env.MODEL_PACKING_LIST || "133a8cb8-762f-4002-9878-bbb333706775",
  "Bill of Lading": env.MODEL_BL || "53b28ee1-0693-4d6a-8e16-844e405874c9",
  "Bill of Ladding": env.MODEL_BL || "53b28ee1-0693-4d6a-8e16-844e405874c9",
  BL: env.MODEL_BL || "53b28ee1-0693-4d6a-8e16-844e405874c9",
  AK: env.MODEL_AK || "12a16d1c-9b37-4a19-809f-84e594f541ea",
  "Form AK": env.MODEL_AK || "12a16d1c-9b37-4a19-809f-84e594f541ea",
  WL: env.MODEL_WL || "a43ce59b-e997-4fd5-8c7e-cd8eacc033ac",
  "Weight List": env.MODEL_WL || "a43ce59b-e997-4fd5-8c7e-cd8eacc033ac",
  MS: env.MODEL_MS || "09bd8ce7-8037-4ade-a5ed-7f49a9bfd6c8",
  MTC: env.MODEL_MS || "09bd8ce7-8037-4ade-a5ed-7f49a9bfd6c8",
  "Mill Test Certificate": env.MODEL_MS || "09bd8ce7-8037-4ade-a5ed-7f49a9bfd6c8",
  "Mill Sheet": env.MODEL_MS || "09bd8ce7-8037-4ade-a5ed-7f49a9bfd6c8",
};

export function getModelIdForCategory(categoryTitle: string): string {
  const trimmed = (categoryTitle || "").trim();
  const directMatch = CATEGORY_MODEL_MAP[trimmed];
  if (directMatch) return directMatch;

  const caseInsensitiveKey = Object.keys(CATEGORY_MODEL_MAP).find(
    (k) => k.toLowerCase() === trimmed.toLowerCase()
  );
  if (caseInsensitiveKey && CATEGORY_MODEL_MAP[caseInsensitiveKey]) {
    return CATEGORY_MODEL_MAP[caseInsensitiveKey]!;
  }

  // Fallback if not directly matched
  const lower = trimmed.toLowerCase();
  if (lower.includes("pib")) return CATEGORY_MODEL_MAP["PIB"]!;
  if (lower.includes("invoice") || lower === "ci") return CATEGORY_MODEL_MAP["Commercial Invoice"]!;
  if (lower.includes("packing") || lower === "pl") return CATEGORY_MODEL_MAP["Packing List"]!;
  if (lower.includes("lading") || lower.includes("ladding") || lower === "bl") return CATEGORY_MODEL_MAP["Bill of Lading"]!;
  if (lower.includes("weight") || lower === "wl") return CATEGORY_MODEL_MAP["Weight List"]!;
  if (lower.includes("mill") || lower.includes("sheet") || lower === "ms" || lower === "mtc" || lower.includes("mtc")) return CATEGORY_MODEL_MAP["Mill Test Certificate"]!;
  if (lower.includes("ak") || lower.includes("coo") || lower.includes("origin")) return CATEGORY_MODEL_MAP["Form AK"]!;

  return CATEGORY_MODEL_MAP["PIB"]!;
}

// Legacy alias
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function filterPibData(rawJson: any) {
  return filterCategoryData(rawJson, "PIB");
}

/**
 * Evaluates whether all document OCR results within a batch match or mismatch.
 * Returns "MATCHING" if all identifiers match across documents, otherwise "MISMATCHING".
 */
export function evaluateBatchMatching(
  details: Array<{ fileType: string; isi?: string | null }>,
  dbGroups?: DbEquivalencyGroup[],
  dataActions?: WorkflowStep[]
): "MATCHING" | "MISMATCHING" {
  const result = evaluateBatchComparison({ details }, dbGroups, dataActions);
  return result.status === "Matching" ? "MATCHING" : "MISMATCHING";
}
