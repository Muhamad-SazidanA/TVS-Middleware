import {
  isEquivalentMatch,
  parseFlexibleNumber,
  parseStandardDate,
  type DbEquivalencyGroup,
} from "~/utils/valueEquivalency";
import { cleanDimension } from "~/utils/canonicalMatcher";
import { cleanVal } from "~/utils/itemMatcher";
import type {
  NormalizedBbox,
  DocumentFieldData,
  DocumentUpdateRecord,
  BatchDocumentModel,
  BatchComparisonModel,
  ComparisonFieldModel,
  DocumentComparisonGroup,
  ManualNote,
  Stage1AlignedRowModel,
  Stage1AlignedItemRowModel,
  Stage1ItemCellValues,
  Stage1ItemDocSide,
  Stage1CellData,
} from "./detailTypes";
import type { FieldMatchStatus } from "~/types/documentComparison";
import type { WorkflowStep } from "~/types/workflow";
import { applyDataActionsToFields, applyDataActionsToTableRows } from "~/utils/workflowRunner";
import {
  buildBatchChangeLogs,
  getChangeEventsForField,
  stripStaleActionKeys,
} from "~/utils/changeLogBuilder";
import {
  hasIncompleteBatchDetails,
  isDetailPendingOcr,
  isPibDetailType,
} from "~/utils/workflowStatus";
import {
  STAGE1_DOC_LABELS,
  STAGE1_DOC_ORDER,
  STAGE1_DOC_STATUS_KEYS,
  STAGE1_FIELD_DEFS,
  getStage1AliasesForDoc,
  type Stage1DocCode,
  type Stage1FieldDef,
} from "~/utils/stage1Config";
import {
  resolveStage1Kuncian,
  type Stage1KuncianResolutionResult,
} from "~/utils/stageLocks";

// Bounded proportional padding expansion algorithm for OCR boxes
export function expandBboxPadding(
  x: number,
  y: number,
  width: number,
  height: number
): { x: number; y: number; width: number; height: number } {
  // Balanced padding: gives breathing room around letters without bleeding into adjacent columns
  const pad_x = Math.max(0.15, Math.min(0.50, width * 0.05));
  const pad_y = Math.max(0.12, Math.min(0.40, height * 0.10));
  const x_new = Math.max(0, Math.min(100, x - pad_x));
  const y_new = Math.max(0, Math.min(100, y - pad_y));
  const w_new = Math.max(0, Math.min(100 - x_new, width + 2 * pad_x));
  const h_new = Math.max(0, Math.min(100 - y_new, height + 2 * pad_y));

  return {
    x: Number(x_new.toFixed(2)),
    y: Number(y_new.toFixed(2)),
    width: Number(w_new.toFixed(2)),
    height: Number(h_new.toFixed(2)),
  };
}

// Helper to resolve physical page for header fields
export function resolveHeaderPage(coord?: { page?: number }, pageDefault: number = 1, _docCode?: string | boolean): number {
  if (coord?.page !== undefined && !isNaN(Number(coord.page))) {
    return Number(coord.page) + 1;
  }
  return pageDefault;
}

// Coordinate normalizer for Nanonets OCR boxes
export function normalizeBbox(
  rawCoord?: { xmin?: number; ymin?: number; xmax?: number; ymax?: number; page?: number },
  pageFallback?: number,
  docCode?: string | boolean
): NormalizedBbox | undefined {
  if (!rawCoord || rawCoord.xmin === undefined || rawCoord.ymin === undefined) return undefined;

  const xmin = rawCoord.xmin;
  const ymin = rawCoord.ymin;
  const xmax = rawCoord.xmax ?? xmin;
  const ymax = rawCoord.ymax ?? ymin;

  // Ignore empty/unpositioned boxes (0, 0, 0, 0)
  if (xmin === 0 && ymin === 0 && xmax === 0 && ymax === 0) {
    return undefined;
  }

  // Dual format detection:
  // - If xmax <= 1 AND ymax <= 1: already normalized to 0-1 ratio
  // - If xmax > 1: old pixel format
  const isPixel = xmax > 1 || ymax > 1;

  // Ignore glitch phantom dots (0, 0) in pixel coords (<= 50px, e.g. carried-over header artifacts)
  if (isPixel && xmin <= 1 && ymin <= 1 && xmax <= 50 && ymax <= 50) {
    return undefined;
  }

  const dCode = typeof docCode === "string" ? docCode.toUpperCase() : "";
  const pageNum = resolveHeaderPage(rawCoord, pageFallback ?? 1, typeof docCode === "string" ? docCode : undefined);

  // WL and MS are landscape (842x595 pt, 3508x2480 px). All others are portrait (2480x3508 px).
  const isLandscape = dCode === "WL" || dCode === "MS" || (isPixel && xmax > 2480);
  const baseW = isPixel ? (isLandscape ? 3508 : 2480) : 1;
  const baseH = isPixel ? (isLandscape ? 2480 : 3508) : 1;

  const rawX = Math.max(0, Math.min(100, (xmin / baseW) * 100));
  const rawY = Math.max(0, Math.min(100, (ymin / baseH) * 100));
  const rawWidth = Math.max(0.5, Math.min(100, ((xmax - xmin) / baseW) * 100));
  const rawHeight = Math.max(0.3, Math.min(100, ((ymax - ymin) / baseH) * 100));

  const padded = expandBboxPadding(rawX, rawY, rawWidth, rawHeight);

  return {
    page: pageNum,
    x: padded.x,
    y: padded.y,
    width: padded.width,
    height: padded.height,
  };
}

interface ParsedIsi {
  fields: Record<string, string>;
  table: Array<Record<string, unknown>>;
  coordinates: Record<string, { xmin?: number; ymin?: number; xmax?: number; ymax?: number; page?: number }>;
  tableCoordinates: Array<Record<string, { xmin?: number; ymin?: number; xmax?: number; ymax?: number; page?: number }>>;
  manualEdits: Record<string, { oldValue?: string; newValue?: string; editedAt?: string }>;
  manualNotes?: ManualNote[];
  manualMatches?: Record<string, { confirmed: boolean; confirmedAt?: string; confirmedBy?: string }>;
  updateHistory?: DocumentUpdateRecord[];
  originalFileName?: string;
  fileUrl?: string;
  ocrPending?: boolean;
}

export function parseDocumentIsi(
  isi?: unknown,
  docCode?: string,
  dataActions?: WorkflowStep[]
): ParsedIsi {
  if (!isi) {
    return {
      fields: {},
      table: [],
      coordinates: {},
      tableCoordinates: [],
      manualEdits: {},
      manualNotes: [],
      manualMatches: {},
      updateHistory: [],
      ocrPending: false,
    };
  }
  try {
    const p = typeof isi === "string" ? JSON.parse(isi) : isi;
    let fields = { ...(p.fields || {}) };
    let table = Array.isArray(p.table) ? p.table.map((r: Record<string, unknown>) => ({ ...r })) : [];

    // Apply ONLY explicitly provided live Data Actions from /api/data-actions or server config.
    // Strip stale non-manual *_action keys first so deleted/disabled rules take effect immediately.
    if (Array.isArray(dataActions)) {
      const manualMap = (p.manualEdits || {}) as Record<
        string,
        { oldValue?: string; newValue?: string }
      >;
      fields = stripStaleActionKeys(fields, manualMap) as Record<string, string>;
      table = table.map((row: Record<string, unknown>) =>
        stripStaleActionKeys(row, manualMap)
      );
      try {
        if (dataActions.length > 0) {
          fields = applyDataActionsToFields(fields, docCode || "all", dataActions);
          if (table.length > 0) {
            table = applyDataActionsToTableRows(table, docCode || "all", dataActions);
          }
        }
      } catch {
        // ignore pipeline errors
      }
    }

    return {
      fields,
      table,
      coordinates: p.coordinates || {},
      tableCoordinates: Array.isArray(p.tableCoordinates) ? p.tableCoordinates : [],
      manualEdits: p.manualEdits || {},
      manualNotes: Array.isArray(p.manualNotes) ? p.manualNotes : [],
      manualMatches: p.manualMatches || {},
      updateHistory: Array.isArray(p.updateHistory) ? p.updateHistory : [],
      originalFileName: typeof p.originalFileName === "string" ? p.originalFileName : undefined,
      fileUrl: typeof p.fileUrl === "string" ? p.fileUrl : undefined,
      ocrPending: p.ocrPending === true,
    };
  } catch {
    return {
      fields: {},
      table: [],
      coordinates: {},
      tableCoordinates: [],
      manualEdits: {},
      manualNotes: [],
      manualMatches: {},
      updateHistory: [],
      ocrPending: false,
    };
  }
}

// Standard fallback coordinates for PIB BC 2.0 (portrait 2480x3508 px)
export const PIB_STANDARD_COORDINATES: Record<string, { xmin: number; ymin: number; xmax: number; ymax: number; page: number }> = {
  // Lembar 1 Box 30: Berat Kotor (Gross Weight)
  berat_kotor: { xmin: 1779, ymin: 1707, xmax: 2008, ymax: 1734, page: 0 },
  total_gross_weight: { xmin: 1779, ymin: 1707, xmax: 2008, ymax: 1734, page: 0 },
  gross_weight: { xmin: 1779, ymin: 1707, xmax: 2008, ymax: 1734, page: 0 },
  berat_kuantitas: { xmin: 1779, ymin: 1707, xmax: 2008, ymax: 1734, page: 0 },

  // Lembar 1 Box 31: Berat Bersih (Net Weight)
  berat_bersih: { xmin: 2158, ymin: 1707, xmax: 2389, ymax: 1734, page: 0 },
  total_net_weight: { xmin: 2158, ymin: 1707, xmax: 2389, ymax: 1734, page: 0 },
  net_weight: { xmin: 2158, ymin: 1707, xmax: 2389, ymax: 1734, page: 0 },
  total_berat: { xmin: 2158, ymin: 1707, xmax: 2389, ymax: 1734, page: 0 },
  jumlah_berat_material: { xmin: 2158, ymin: 1707, xmax: 2389, ymax: 1734, page: 0 },
  berat_bersih_item: { xmin: 2158, ymin: 1707, xmax: 2389, ymax: 1734, page: 0 },

  // Lembar 2 Pos 18: Uraian Barang / Deskripsi Barang
  uraian_barang: { xmin: 252, ymin: 532, xmax: 494, ymax: 563, page: 1 },
  deskripsi_barang: { xmin: 252, ymin: 532, xmax: 494, ymax: 563, page: 1 },
};

function applyPibCoordFallback(
  res: DocumentFieldData,
  keys: string[],
  docCode?: string
): DocumentFieldData {
  if (!res.bbox && docCode?.toUpperCase() === "PIB") {
    for (const k of keys) {
      const cleanK = k.toLowerCase().replace(/[^a-z0-9_]/g, "");
      const std = PIB_STANDARD_COORDINATES[cleanK] || PIB_STANDARD_COORDINATES[k.toLowerCase()];
      if (std) {
        res.bbox = normalizeBbox(std, std.page + 1, "PIB");
        res.page = std.page + 1;
        break;
      }
    }
  }
  return res;
}

// Coordinate lookup helper that searches matched key and candidate keys in docIsi.coordinates
function resolveFieldCoord(
  docIsi: ParsedIsi,
  matchedKey: string,
  candidateKeys: string[]
): { xmin?: number; ymin?: number; xmax?: number; ymax?: number; page?: number } | undefined {
  if (!docIsi || !docIsi.coordinates) return undefined;

  // 1. Direct lookup for matchedKey or its non-action base
  const baseMatched = matchedKey.replace(/_action$/i, "");
  if (docIsi.coordinates[matchedKey]) return docIsi.coordinates[matchedKey];
  if (docIsi.coordinates[baseMatched]) return docIsi.coordinates[baseMatched];
  if (docIsi.coordinates[`${baseMatched}_action`]) return docIsi.coordinates[`${baseMatched}_action`];

  // 2. Normalized lookup for matchedKey
  const normMatched = baseMatched.toLowerCase().replace(/[^a-z0-9]/g, "");
  for (const [ck, cv] of Object.entries(docIsi.coordinates)) {
    const normCk = ck.toLowerCase().replace(/_action$/i, "").replace(/[^a-z0-9]/g, "");
    if (normCk === normMatched) return cv;
  }

  // 3. Fallback to candidateKeys in docIsi.coordinates
  for (const cand of candidateKeys) {
    if (docIsi.coordinates[cand]) return docIsi.coordinates[cand];
    const b = cand.replace(/_action$/i, "");
    if (docIsi.coordinates[b]) return docIsi.coordinates[b];
    if (docIsi.coordinates[`${b}_action`]) return docIsi.coordinates[`${b}_action`];
  }

  const normCandidates = new Set(
    candidateKeys.map((c) => c.replace(/_action$/i, "").toLowerCase().replace(/[^a-z0-9]/g, ""))
  );
  for (const [ck, cv] of Object.entries(docIsi.coordinates)) {
    const normCk = ck.toLowerCase().replace(/_action$/i, "").replace(/[^a-z0-9]/g, "");
    if (normCandidates.has(normCk)) return cv;
  }

  return undefined;
}

function extractFieldValueRaw(
  docIsi: ParsedIsi,
  keys: string[],
  pageDefault: number = 1,
  docCode?: string
): DocumentFieldData {
  // 1. Manual edits check
  if (docIsi.manualEdits) {
    for (const k of keys) {
      if (docIsi.manualEdits[k]?.newValue !== undefined) {
        const coord = resolveFieldCoord(docIsi, k, keys);
        const oldVal = docIsi.manualEdits[k].oldValue ? String(docIsi.manualEdits[k].oldValue) : undefined;
        return {
          value: String(docIsi.manualEdits[k].newValue),
          originalValue: oldVal,
          isManual: true,
          page: resolveHeaderPage(coord, pageDefault, docCode),
          bbox: normalizeBbox(coord, pageDefault, docCode),
        };
      }
      const nk = k.toLowerCase().replace(/[^a-z0-9]/g, "");
      for (const [mk, mv] of Object.entries(docIsi.manualEdits)) {
        if (mk.toLowerCase().replace(/[^a-z0-9]/g, "") === nk && mv?.newValue !== undefined) {
          const coord = resolveFieldCoord(docIsi, mk, keys);
          const oldVal = mv.oldValue ? String(mv.oldValue) : undefined;
          return {
            value: String(mv.newValue),
            originalValue: oldVal,
            isManual: true,
            page: resolveHeaderPage(coord, pageDefault, docCode),
            bbox: normalizeBbox(coord, pageDefault, docCode),
          };
        }
      }
    }
  }

  // 2. Action fields
  if (docIsi.fields) {
    for (const k of keys) {
      const actionKey = `${k}_action`;
      if (docIsi.fields[actionKey] !== undefined && docIsi.fields[actionKey] !== "") {
        const coord = resolveFieldCoord(docIsi, actionKey, keys);
        const transVal = String(docIsi.fields[actionKey]).trim();
        const rawOrig = docIsi.fields[k] !== undefined && docIsi.fields[k] !== null ? String(docIsi.fields[k]).trim() : undefined;
        const isDataAction = rawOrig !== undefined && rawOrig !== "" && rawOrig !== transVal;
        const dataActionNote = isDataAction ? `Data Action: "${rawOrig}" -> "${transVal}"` : undefined;
        return {
          value: transVal,
          originalValue: rawOrig,
          isManual: false,
          isDataAction,
          dataActionNote,
          page: resolveHeaderPage(coord, pageDefault, docCode),
          bbox: normalizeBbox(coord, pageDefault, docCode),
        };
      }
    }
  }

  // 3. Original fields
  if (docIsi.fields) {
    for (const k of keys) {
      if (docIsi.fields[k] !== undefined && docIsi.fields[k] !== "") {
        const coord = resolveFieldCoord(docIsi, k, keys);
        return {
          value: String(docIsi.fields[k]),
          isManual: false,
          page: resolveHeaderPage(coord, pageDefault, docCode),
          bbox: normalizeBbox(coord, pageDefault, docCode),
        };
      }
    }

    // Normalized lookup
    const normMap: Record<string, { val: string; key: string }> = {};
    for (const [fk, fv] of Object.entries(docIsi.fields)) {
      normMap[fk.toLowerCase().replace(/[^a-z0-9]/g, "")] = { val: String(fv), key: fk };
    }
    for (const k of keys) {
      const cleanK = k.toLowerCase().replace(/[^a-z0-9]/g, "");
      if (normMap[cleanK]) {
        const origKey = normMap[cleanK]!.key;
        const coord = resolveFieldCoord(docIsi, origKey, keys);
        return {
          value: normMap[cleanK]!.val,
          isManual: false,
          page: resolveHeaderPage(coord, pageDefault, docCode),
          bbox: normalizeBbox(coord, pageDefault, docCode),
        };
      }
    }
  }

  // 4. Table row 0
  if (docIsi.table && docIsi.table.length > 0) {
    const row = docIsi.table[0];
    const rowCoords = docIsi.tableCoordinates?.[0];
    if (row) {
      for (const k of keys) {
        const actionKey = `${k}_action`;
        if (row[actionKey] !== undefined && row[actionKey] !== "") {
          const coord = rowCoords?.[actionKey] || rowCoords?.[k] || resolveFieldCoord(docIsi, actionKey, keys);
          const transVal = String(row[actionKey]).trim();
          const rawOrig = row[k] !== undefined && row[k] !== null ? String(row[k]).trim() : undefined;
          const isDataAction = rawOrig !== undefined && rawOrig !== "" && rawOrig !== transVal;
          const dataActionNote = isDataAction ? `Data Action: "${rawOrig}" -> "${transVal}"` : undefined;
          return {
            value: transVal,
            originalValue: rawOrig,
            isManual: false,
            isDataAction,
            dataActionNote,
            page: resolveHeaderPage(coord, pageDefault, docCode),
            bbox: normalizeBbox(coord, pageDefault, docCode),
          };
        }
      }
      for (const k of keys) {
        if (row[k] !== undefined && row[k] !== "") {
          const coord = rowCoords?.[k] || resolveFieldCoord(docIsi, k, keys);
          return {
            value: String(row[k]),
            isManual: false,
            page: resolveHeaderPage(coord, pageDefault, docCode),
            bbox: normalizeBbox(coord, pageDefault, docCode),
          };
        }
      }
      for (const [rk, rv] of Object.entries(row)) {
        const cleanRk = rk.toLowerCase().replace(/[^a-z0-9]/g, "");
        for (const k of keys) {
          if (cleanRk === k.toLowerCase().replace(/[^a-z0-9]/g, "")) {
            const coord = rowCoords?.[rk] || resolveFieldCoord(docIsi, rk, keys);
            return {
              value: String(rv),
              isManual: false,
              page: resolveHeaderPage(coord, pageDefault, docCode),
              bbox: normalizeBbox(coord, pageDefault, docCode),
            };
          }
        }
      }
    }
  }

  return { value: "-", isManual: false };
}

export function extractFieldValue(
  docIsi: ParsedIsi,
  keys: string[],
  pageDefault: number = 1,
  docCode?: string
): DocumentFieldData {
  const res = extractFieldValueRaw(docIsi, keys, pageDefault, docCode);
  return applyPibCoordFallback(res, keys, docCode);
}

/**
 * Extracts the authentic untouched raw Nanonets webhook value (before any Data Actions or Manual Edits).
 */
export function extractRawWebhookValue(docIsi: ParsedIsi, keys: string[]): string {
  const isActionKey = (k: string) =>
    k.toLowerCase().endsWith("_action") || k.toLowerCase().endsWith(" action");
  const norm = (k: string) => k.toLowerCase().replace(/[^a-z0-9]/g, "");

  const pickFromRecord = (rec?: Record<string, unknown>): string | null => {
    if (!rec || typeof rec !== "object") return null;

    for (const k of keys) {
      if (isActionKey(k)) continue;
      const v = rec[k];
      if (v !== undefined && v !== null && String(v).trim() !== "") {
        return String(v).trim();
      }
    }

    const normMap: Record<string, unknown> = {};
    for (const [rk, rv] of Object.entries(rec)) {
      if (isActionKey(rk)) continue;
      if (rv === undefined || rv === null || String(rv).trim() === "") continue;
      const nk = norm(rk);
      if (normMap[nk] === undefined) {
        normMap[nk] = rv;
      }
    }

    for (const k of keys) {
      if (isActionKey(k)) continue;
      const matchVal = normMap[norm(k)];
      if (matchVal !== undefined && matchVal !== null && String(matchVal).trim() !== "") {
        return String(matchVal).trim();
      }
    }
    return null;
  };

  return (
    pickFromRecord(docIsi?.fields) ??
    pickFromRecord(docIsi?.table?.[0]) ??
    "-"
  );
}

export function checkFieldMatch(
  v1: string,
  v2: string,
  fieldName: string,
  equivalencyGroups: DbEquivalencyGroup[] = []
): { status: FieldMatchStatus; reason?: string } {
  const isV1Empty = !v1 || v1 === "-";
  const isV2Empty = !v2 || v2 === "-" || v2 === "Tidak ada di dokumen ini";

  if (isV1Empty && isV2Empty) {
    return { status: "NEUTRAL", reason: undefined };
  }

  if (isV1Empty || isV2Empty) {
    return {
      status: "MISMATCH",
      reason: isV2Empty ? "Field tidak ditemukan di dokumen" : "Field tidak tercantum di PIB acuan",
    };
  }

  const result = isEquivalentMatch(v1, v2, fieldName, equivalencyGroups);
  if (result.isMatch) {
    return {
      status: "MATCH",
      reason: result.reason ? `(${result.reason})` : undefined,
    };
  }

  return { status: "MISMATCH", reason: undefined };
}

export function normalizeDocMeta(fileTypeRaw: string): { code: string; name: string } {
  const ft = (fileTypeRaw || "").trim().toLowerCase();
  if (ft === "pib" || ft.includes("file acuan") || ft.startsWith("pib")) {
    return { code: "PIB", name: "PIB (acuan)" };
  }
  if (ft.includes("invoice") || ft === "ci") {
    return { code: "Invoice", name: "Invoice" };
  }
  if (ft.includes("packing") || ft.includes("paking") || ft === "pl") {
    return { code: "PL", name: "PL (Packing List)" };
  }
  if (ft.includes("lading") || ft.includes("bl") || ft === "bill of lading") {
    return { code: "BL", name: "BL (Bill of Lading)" };
  }
  // TODO: Full name for AK is unknown; keeping the code alone per specification.
  if (ft.includes("ak") || ft.includes("coo")) {
    return { code: "AK", name: "AK" };
  }
  // TODO: Full name for WL is unknown; keeping the code alone per specification.
  if (ft.includes("weight") || ft === "wl") {
    return { code: "WL", name: "WL" };
  }
  if (ft.includes("mill") || ft.includes("test") || ft === "ms" || ft.includes("mtc")) {
    return { code: "MS", name: "MS (Mill Test Certificate)" };
  }
  return { code: fileTypeRaw, name: fileTypeRaw };
}

function resolveDocumentDisplayMeta(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  rawDet: any,
  parsedIsi: ParsedIsi,
  batchId: string,
  typeCode: string,
  fallbackFileName: string
): { fileName: string; fileUrl: string } {
  const urlBaseName = parsedIsi.fileUrl
    ? decodeURIComponent(parsedIsi.fileUrl.split("/").pop() || "")
    : "";
  const fileName =
    parsedIsi.originalFileName ||
    (urlBaseName.toLowerCase().endsWith(".pdf") ? urlBaseName : "") ||
    (rawDet?.fileId && String(rawDet.fileId).toLowerCase().endsWith(".pdf")
      ? String(rawDet.fileId)
      : fallbackFileName);

  const latestUpdateAt =
    parsedIsi.updateHistory && parsedIsi.updateHistory.length > 0
      ? parsedIsi.updateHistory[parsedIsi.updateHistory.length - 1]?.updatedAt
      : undefined;
  const versionToken = latestUpdateAt || (rawDet?.updatedAt ? String(rawDet.updatedAt) : "");
  const versionQuery = versionToken ? `&v=${encodeURIComponent(versionToken)}` : "";

  const baseUrl = rawDet?.id
    ? `/api/batches/${batchId}/pdf?type=${encodeURIComponent(typeCode)}&detailId=${rawDet.id}`
    : `/api/batches/${batchId}/pdf?type=${encodeURIComponent(typeCode)}`;

  return {
    fileName,
    fileUrl: `${baseUrl}${versionQuery}`,
  };
}

// Transform raw batch details from backend into Normalized Batch Model
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function adaptBatchToModel(
  rawBatch: any,
  dataActions?: WorkflowStep[]
): BatchComparisonModel {
  const batchId = String(rawBatch.id);
  const details: Array<any> = Array.isArray(rawBatch.details) ? rawBatch.details : [];

  // Identify PIB Detail
  const rawPib = details.find((d) => {
    const ft = (d.fileType || "").trim().toLowerCase();
    return ft === "pib" || ft.includes("file acuan") || ft.startsWith("pib");
  });

  const parsedPibIsi = parseDocumentIsi(rawPib?.isi, "PIB", dataActions);

  // Auto-enrich composite and item-level PIB fields:
  // 1. Negara_Asal: (Kotak D.1 Hal. 1 / Table Row 0)
  if (!parsedPibIsi.fields.Negara_Asal && !parsedPibIsi.fields.Country_of_Origin) {
    const tableOrigin = parsedPibIsi.table?.[0]?.Negara_Asal_Country_Of_Origin || parsedPibIsi.table?.[0]?.Country_of_Origin;
    if (tableOrigin) {
      parsedPibIsi.fields.Negara_Asal = String(tableOrigin);
      if (parsedPibIsi.tableCoordinates?.[0]?.Negara_Asal_Country_Of_Origin) {
        parsedPibIsi.coordinates["Negara_Asal"] = parsedPibIsi.tableCoordinates[0].Negara_Asal_Country_Of_Origin;
      }
    } else if (parsedPibIsi.fields.Negara_Pemasok) {
      parsedPibIsi.fields.Negara_Asal = String(parsedPibIsi.fields.Negara_Pemasok);
    }
  }





  // 4. No_Dan_Tanggal_Invoice: Gabungan Nomor & Tanggal Invoice (Hal. 1 Kotak D.15)
  if (!parsedPibIsi.fields.No_Dan_Tanggal_Invoice) {
    const invNo = parsedPibIsi.fields.No_Invoice || parsedPibIsi.fields.Invoice_Number || "";
    const invDate = parsedPibIsi.fields.Tanggal_Invoice || parsedPibIsi.fields.Invoice_Date || "";
    if (invNo && invDate) {
      parsedPibIsi.fields.No_Dan_Tanggal_Invoice = `${invNo} / ${invDate}`;
    } else if (invNo) {
      parsedPibIsi.fields.No_Dan_Tanggal_Invoice = String(invNo);
    }
  }

  // 5. Ukuran_Barang on PIB: Per pos barang (Pos 1: Hal. 2 Kol. 35)
  if (!parsedPibIsi.fields.Ukuran_Barang && parsedPibIsi.table?.[0]) {
    const row0 = parsedPibIsi.table[0];
    const sizeVal = row0.Ukuran_Barang || row0.Ukuran_Barang_action || row0.Ukuran || row0.Size;
    if (sizeVal) {
      parsedPibIsi.fields.Ukuran_Barang = String(sizeVal);
      if (parsedPibIsi.tableCoordinates?.[0]?.Ukuran_Barang) {
        parsedPibIsi.coordinates["Ukuran_Barang"] = parsedPibIsi.tableCoordinates[0].Ukuran_Barang;
      }
    }
  }

  // 6. Uraian_Barang on PIB: Per pos barang (Pos 1: Hal. 2 Kol. 35)
  if (!parsedPibIsi.fields.Uraian_Barang && parsedPibIsi.table?.[0]) {
    const row0 = parsedPibIsi.table[0];
    const descVal = row0.Uraian_Barang || row0.Uraian_Barang_action || row0.Deskripsi_Barang || row0.Description;
    if (descVal) {
      parsedPibIsi.fields.Uraian_Barang = String(descVal);
      if (parsedPibIsi.tableCoordinates?.[0]?.Uraian_Barang) {
        parsedPibIsi.coordinates["Uraian_Barang"] = parsedPibIsi.tableCoordinates[0].Uraian_Barang;
      }
    }
  }

  // 7. Spesifikasi_Grade on PIB: Per pos barang (Pos 1: Hal. 2 Kol. 35)
  if (!parsedPibIsi.fields.Spesifikasi_Grade && parsedPibIsi.table?.[0]) {
    const row0 = parsedPibIsi.table[0];
    const specVal = row0.Spesifikasi_Grade || row0.Spesifikasi_Grade_action || row0.Spek_Material || row0.Spesifikasi;
    if (specVal) {
      parsedPibIsi.fields.Spesifikasi_Grade = String(specVal);
      if (parsedPibIsi.tableCoordinates?.[0]?.Spesifikasi_Grade) {
        parsedPibIsi.coordinates["Spesifikasi_Grade"] = parsedPibIsi.tableCoordinates[0].Spesifikasi_Grade;
      }
    }
  }



  const pibDisplay = resolveDocumentDisplayMeta(
    rawPib,
    parsedPibIsi,
    batchId,
    "pib",
    "PIB.pdf"
  );

  const pibDoc: BatchDocumentModel = {
    id: rawPib?.id ?? 0,
    code: "PIB",
    name: "PIB (acuan)",
    fileName: pibDisplay.fileName,
    fileUrl: pibDisplay.fileUrl,
    fields: {},
    lineItems: parsedPibIsi.table,
    manualNotes: parsedPibIsi.manualNotes,
    updateHistory: parsedPibIsi.updateHistory,
    ocrPending: parsedPibIsi.ocrPending,
    rawIsi: parsedPibIsi,
    rawActionLogs: Array.isArray(rawBatch?.actionLogs) ? rawBatch.actionLogs : [],
  };

  // Identify Supporting Documents for Stage 1 (Invoice, Packing List / PL, Bill of Lading / BL)
  const supportingDocs: BatchDocumentModel[] = [];

  for (const d of details) {
    const ft = (d.fileType || "").trim().toLowerCase();
    if (ft === "pib" || ft.includes("file acuan") || ft.startsWith("pib")) {
      continue;
    }
    const meta = normalizeDocMeta(d.fileType);
    if (meta.code !== "Invoice" && meta.code !== "PL" && meta.code !== "BL") {
      continue;
    }
    const parsedIsi = parseDocumentIsi(d.isi, meta.code, dataActions);
    const supDisplay = resolveDocumentDisplayMeta(
      d,
      parsedIsi,
      batchId,
      meta.code,
      `${meta.code}.pdf`
    );

    supportingDocs.push({
      id: d.id,
      code: meta.code,
      name: meta.name,
      fileName: supDisplay.fileName,
      fileUrl: supDisplay.fileUrl,
      fields: {},
      lineItems: parsedIsi.table,
      manualNotes: parsedIsi.manualNotes,
      updateHistory: parsedIsi.updateHistory,
      ocrPending: parsedIsi.ocrPending,
      rawIsi: parsedIsi,
    });
  }

  // Desired ordering: Invoice, PL (Packing List), BL (Bill of Lading)
  const orderMap: Record<string, number> = {
    Invoice: 1,
    PL: 2,
    BL: 3,
  };
  supportingDocs.sort((a, b) => {
    const ordA = orderMap[a.code] ?? 99;
    const ordB = orderMap[b.code] ?? 99;
    return ordA - ordB;
  });

  return {
    id: batchId,
    nama: rawBatch.nama || `Batch #${batchId}`,
    status: rawBatch.status || "Perlu review manual",
    pib: pibDoc,
    supporting: supportingDocs,
  };
}

// Generate Comparison Field Cards for PIB vs Selected Supporting Document
export function buildComparisonFields(
  pibDoc: BatchDocumentModel,
  supportingDoc: BatchDocumentModel | null,
  equivalencyGroups: DbEquivalencyGroup[] = [],
  dataActions?: WorkflowStep[]
): ComparisonFieldModel[] {
  if (!supportingDoc) return [];

  const pibIsi = pibDoc.rawIsi as ParsedIsi;
  const supIsi = supportingDoc.rawIsi as ParsedIsi;

  interface FieldDef {
    id: string;
    number: string;
    label: string;
    pibKeys: string[];
    supportingKeys: string[];
    fieldName: string;
    pibPageDefault?: number;
    supPageDefault?: number;
  }

  let defs: FieldDef[] = [];
  const code = String(supportingDoc.code || "").toUpperCase();

  if (code === "INVOICE" || code === "CI") {
    defs = [
      { id: "inv-1", number: "1", label: "Identitas penjual / supplier", pibKeys: ["Identitas_Penjual", "Nama_Penjual", "Nama_Pengirim", "Pengirim", "Supplier"], supportingKeys: ["Identitas_Penjual", "Exporter", "Seller", "Shipper", "Supplier", "Nama_Penjual", "Identitas_Supplier"], fieldName: "Identitas_Penjual", pibPageDefault: 1, supPageDefault: 1 },
      { id: "inv-2", number: "2", label: "Nomor invoice", pibKeys: ["No_Invoice", "Invoice_Number", "Nomor_Invoice", "No Invoice"], supportingKeys: ["No_Invoice", "Invoice_Number", "Invoice Number", "Nomor_Invoice"], fieldName: "No_Invoice", pibPageDefault: 1, supPageDefault: 1 },
      { id: "inv-3", number: "3", label: "Tanggal invoice", pibKeys: ["Tanggal_Invoice", "Invoice_Date", "Tanggal Invoice"], supportingKeys: ["Tanggal_Invoice", "Invoice_Date", "Invoice Date", "Tanggal"], fieldName: "Tanggal_Invoice", pibPageDefault: 1, supPageDefault: 1 },
      { id: "inv-4", number: "4", label: "Valuta", pibKeys: ["Valuta", "Mata_Uang", "Currency", "Jenis_Valuta"], supportingKeys: ["Mata_Uang", "Valuta", "Currency", "Curr"], fieldName: "Valuta", pibPageDefault: 1, supPageDefault: 1 },
      { id: "inv-5", number: "5", label: "Incoterms dan lokasi", pibKeys: ["Incoterms_Lokasi", "Incoterms", "Ket_FOB", "Cara_Penyerahan", "Terms_of_Delivery"], supportingKeys: ["Incoterms_Lokasi", "Incoterms", "Terms_of_Delivery", "Delivery_Terms", "Cara_Penyerahan"], fieldName: "Incoterms_Lokasi", pibPageDefault: 1, supPageDefault: 1 },
      { id: "inv-6", number: "6", label: "Jumlah coil", pibKeys: ["Jumlah_Coil", "Jumlah", "Jumlah_Kemasan", "Total_Packages"], supportingKeys: ["Jumlah_Coil", "Total_Coils", "Jumlah", "QTY", "Total_Packages", "Coils"], fieldName: "Jumlah_Coil", pibPageDefault: 1, supPageDefault: 1 },
      { id: "inv-7", number: "7", label: "Berat Bersih", pibKeys: ["Berat_Bersih", "Net_Weight", "Total_Net_Weight"], supportingKeys: ["Net_Weight", "Total_Net_Weight", "Berat_Bersih", "Net Weight", "N.W.", "Total_Jumlah_Berat"], fieldName: "Berat_Bersih", pibPageDefault: 1, supPageDefault: 1 },
      { id: "inv-8", number: "8", label: "Berat Kotor", pibKeys: ["Berat_Kotor", "Gross_Weight", "Total_Gross_Weight"], supportingKeys: ["Gross_Weight", "Total_Gross_Weight", "Berat_Kotor", "Gross Weight", "G.W."], fieldName: "Berat_Kotor", pibPageDefault: 1, supPageDefault: 1 },
      { id: "inv-9", number: "9", label: "Uraian barang", pibKeys: ["Uraian_Barang", "Deskripsi_Barang", "Description", "Description_of_Goods"], supportingKeys: ["Deskripsi_Barang", "Uraian_Barang", "Description", "Commodity", "Item_Description", "Description_of_Goods"], fieldName: "Uraian_Barang", pibPageDefault: 2, supPageDefault: 1 },
      { id: "inv-10", number: "10", label: "Ukuran barang", pibKeys: ["Ukuran_Barang", "Ukuran", "Size", "Dimension", "Dimensions", "Ukuran_Dimensi"], supportingKeys: ["Ukuran_Barang", "Size", "Dimension", "Dimensions", "Ukuran", "Thickness", "Ukuran_Dimensi"], fieldName: "Ukuran_Barang", pibPageDefault: 2, supPageDefault: 2 },
      { id: "inv-11", number: "11", label: "Spesifikasi / grade", pibKeys: ["Spesifikasi_Grade", "Spek_Material", "Spesifikasi", "Grade", "Specification"], supportingKeys: ["Spesifikasi_Grade", "Spek_Material", "Spesifikasi", "Grade", "Specification", "Steel_Grade"], fieldName: "Spesifikasi_Grade", pibPageDefault: 2, supPageDefault: 2 },
    ];
  } else if (code === "PL" || code.includes("PACKING")) {
    defs = [
      { id: "pl-1", number: "1", label: "Deskripsi barang", pibKeys: ["Uraian_Barang", "Deskripsi_Barang", "Description"], supportingKeys: ["Deskripsi_Barang", "Description", "Description_of_Goods"], fieldName: "Deskripsi_Barang", pibPageDefault: 2, supPageDefault: 1 },
      { id: "pl-2", number: "2", label: "Gross weight", pibKeys: ["Berat_Kotor", "Gross_Weight", "Total_Gross_Weight"], supportingKeys: ["Gross_Weight", "Total_Gross_Weight", "G.W.", "Gross Weight"], fieldName: "Gross_Weight", pibPageDefault: 1, supPageDefault: 1 },
      { id: "pl-3", number: "3", label: "Identitas buyer", pibKeys: ["Pemilik_Barang", "Nama_Importir", "Importir", "Identitas_Pembeli"], supportingKeys: ["Identitas_Buyer", "Buyer", "Consignee", "Identitas_Pembeli"], fieldName: "Identitas_Buyer", pibPageDefault: 1, supPageDefault: 1 },
      { id: "pl-4", number: "4", label: "Identitas supplier", pibKeys: ["Identitas_Penjual", "Nama_Penjual", "Nama_Pengirim", "Pengirim", "Supplier"], supportingKeys: ["Identitas_Supplier", "Supplier", "Exporter", "Shipper", "Seller", "Identitas_Penjual"], fieldName: "Identitas_Supplier", pibPageDefault: 1, supPageDefault: 1 },
      { id: "pl-5", number: "5", label: "Jumlah coil", pibKeys: ["Jumlah_Coil", "Jumlah", "Jumlah_Kemasan"], supportingKeys: ["Jumlah_Coil", "Total_Coils", "Coils", "Qty_Coil", "Jumlah"], fieldName: "Jumlah_Coil", pibPageDefault: 1, supPageDefault: 1 },
      { id: "pl-6", number: "6", label: "Moda", pibKeys: ["Moda", "Nama_Sarana_Pengangkutan", "Nama_Sarana_Pengangkut", "Nama_Kapal"], supportingKeys: ["Moda", "Shipped_Per", "Vessel", "Vessel_Name"], fieldName: "Moda", pibPageDefault: 1, supPageDefault: 1 },
      { id: "pl-7", number: "7", label: "Negara asal", pibKeys: ["Negara_Asal", "Country_of_Origin", "Origin_Country", "Negara_Asal_Country_Of_Origin"], supportingKeys: ["Negara_asal", "Negara_Asal", "Country_of_Origin", "Origin"], fieldName: "Negara_Asal", pibPageDefault: 1, supPageDefault: 1 },
      { id: "pl-8", number: "8", label: "Net weight", pibKeys: ["Berat_Bersih", "Net_Weight", "Total_Net_Weight"], supportingKeys: ["Net_Weight", "Total_Net_Weight", "N.W.", "Net Weight"], fieldName: "Net_Weight", pibPageDefault: 1, supPageDefault: 1 },
      { id: "pl-9", number: "9", label: "No invoice", pibKeys: ["No_Invoice", "Invoice_Number", "Nomor_Invoice"], supportingKeys: ["No_Invoice", "Invoice_Number", "Invoice Number"], fieldName: "No_Invoice", pibPageDefault: 1, supPageDefault: 1 },
      { id: "pl-10", number: "10", label: "Pelabuhan asal", pibKeys: ["Pelabuhan_Muat", "Pelabuhan_Asal", "Port_of_Loading"], supportingKeys: ["Pelabuhan_Asal", "Port_of_Loading", "Pelabuhan_Muat"], fieldName: "Pelabuhan_Asal", pibPageDefault: 1, supPageDefault: 1 },
      { id: "pl-11", number: "11", label: "Pelabuhan tujuan", pibKeys: ["Pelabuhan_Tujuan", "Destination", "Pelabuhan_Bongkar"], supportingKeys: ["Pelabuhan_Tujuan", "Destination", "Port_of_Discharge"], fieldName: "Pelabuhan_Tujuan", pibPageDefault: 1, supPageDefault: 1 },
      { id: "pl-12", number: "12", label: "Tanggal invoice", pibKeys: ["Tanggal_Invoice", "Invoice_Date", "Tanggal Invoice"], supportingKeys: ["Tanggal_Invoice", "Invoice_Date", "Invoice Date"], fieldName: "Tanggal_Invoice", pibPageDefault: 1, supPageDefault: 1 },
    ];
  } else if (code === "BL" || code.includes("LADING")) {
    defs = [
      { id: "bl-1", number: "1", label: "Identitas PENGIRIM", pibKeys: ["Identitas_Pengirim", "Nama_Pengirim", "Pengirim", "Identitas_Penjual", "Nama_Penjual", "Shipper"], supportingKeys: ["Shipper", "Identitas_Pengirim", "Shipping_Marks", "Exporter", "Nama_Pengirim", "Nama_Penjual", "Pengirim"], fieldName: "Identitas_Pengirim", pibPageDefault: 1, supPageDefault: 1 },
      { id: "bl-2", number: "2", label: "Pemilik Barang", pibKeys: ["Pemilik_Barang", "Nama_Importir", "Importir", "Identitas_Pembeli"], supportingKeys: ["Notify_Party", "Consignee", "Pemilik_Barang", "Nama_Consignee", "Buyer", "Importir", "Customer"], fieldName: "Pemilik_Barang", pibPageDefault: 1, supPageDefault: 1 },
      { id: "bl-3", number: "3", label: "Moda / nama kapal (Shipped Per)", pibKeys: ["Moda", "Nama_Sarana_Pengangkut", "Nama_Sarana_Pengangkutan", "Nama_Kapal", "Vessel_Name"], supportingKeys: ["Vessel_Name", "Moda", "Vessel", "Nama_Kapal", "Shipped_Per", "Shipped Per"], fieldName: "Moda", pibPageDefault: 1, supPageDefault: 1 },
      { id: "bl-4", number: "4", label: "Pelabuhan asal (From)", pibKeys: ["Pelabuhan_Muat", "Pelabuhan_Asal", "Port_of_Loading"], supportingKeys: ["Port_of_Loading", "Pelabuhan_Asal", "Pelabuhan_Muat", "Loading_Port", "From"], fieldName: "Pelabuhan_Asal", pibPageDefault: 1, supPageDefault: 1 },
      { id: "bl-5", number: "5", label: "Pelabuhan tujuan (To)", pibKeys: ["Pelabuhan_Tujuan", "Destination", "Pelabuhan_Bongkar"], supportingKeys: ["Port_of_Discharge", "Pelabuhan_Tujuan", "Destination", "Pelabuhan_Bongkar", "To"], fieldName: "Pelabuhan_Tujuan", pibPageDefault: 1, supPageDefault: 1 },
      { id: "bl-6", number: "6", label: "Nomor B/L", pibKeys: ["No_BL", "Nomor_BL", "BL_Number", "Nomor_B/L", "No_B/L", "House_BL_No", "B/L_No", "No_Dokumen", "No_Dokumen_BL", "No_House_BL", "House_BL"], supportingKeys: ["No_BL", "BL_Number", "Nomor_BL", "No_B/L", "Sea_Waybill_Number", "Waybill_Number", "House_BL", "No_House_BL", "B/L_No", "Nomor_B/L"], fieldName: "No_BL", pibPageDefault: 1, supPageDefault: 1 },
      { id: "bl-7", number: "7", label: "Tanggal B/L", pibKeys: ["Tanggal_BL", "Tanggal BL", "House_BL_Date", "Date_of_Issue", "Tanggal_B/L", "Master_BL_Date"], supportingKeys: ["Tanggal_BL", "Date_of_Issue", "BL_Date", "Shipped_on_Board_Date", "Date", "Tanggal_B/L", "Tanggal", "House_BL_Date"], fieldName: "Tanggal_BL", pibPageDefault: 1, supPageDefault: 1 },
    ];
  } else if (code === "AK") {
    defs = [
      { id: "ak-1", number: "1", label: "No referensi (ECO)", pibKeys: ["Electronic_Certificate_Of_Origin_ECO", "Pengecualian_Perijinan2", "No_Referensi", "ECO"], supportingKeys: ["No_Referensi", "Reference_No", "Certificate_No"], fieldName: "No_Referensi", pibPageDefault: 1, supPageDefault: 1 },
      { id: "ak-2", number: "2", label: "Nama exporter / shipper", pibKeys: ["Identitas_Pengirim", "Nama_Pengirim", "Pengirim", "Identitas_Penjual"], supportingKeys: ["Nama_Exporter_Shipper", "Exporter", "Producer", "Shipper"], fieldName: "Nama_Exporter_Shipper", pibPageDefault: 1, supPageDefault: 1 },
      { id: "ak-3", number: "3", label: "Nama consignee", pibKeys: ["Pemilik_Barang", "Nama_Importir", "Importir", "Identitas_Pembeli"], supportingKeys: ["Nama_Consignee", "Consignee", "Buyer", "Nama_Importir"], fieldName: "Nama_Consignee", pibPageDefault: 1, supPageDefault: 1 },
      { id: "ak-4", number: "4", label: "Nama vessel", pibKeys: ["Moda", "Nama_Sarana_Pengangkut", "Nama_Sarana_Pengangkutan"], supportingKeys: ["Nama_Vessel", "Vessel_Name", "Vessel", "Moda"], fieldName: "Nama_Vessel", pibPageDefault: 1, supPageDefault: 1 },
      { id: "ak-5", number: "5", label: "Nama pelabuhan bongkar", pibKeys: ["Pelabuhan_Tujuan", "Destination", "Pelabuhan_Bongkar"], supportingKeys: ["Nama_Pelabuhan_Bongkar", "Port_of_Discharge", "Destination"], fieldName: "Nama_Pelabuhan_Bongkar", pibPageDefault: 1, supPageDefault: 1 },
      { id: "ak-6", number: "6", label: "Jumlah coil", pibKeys: ["Jumlah_Coil", "Jumlah", "Jumlah_Kemasan"], supportingKeys: ["Jumlah_Coil", "Total_Packages", "Jumlah_Dan_Jenis_Kemasan", "Number_and_Type_of_Packages", "Jumlah_Kemasan"], fieldName: "Jumlah_Coil", pibPageDefault: 1, supPageDefault: 1 },
      { id: "ak-7", number: "7", label: "Deskripsi barang", pibKeys: ["Uraian_Barang", "Deskripsi_Barang", "Description"], supportingKeys: ["Deskripsi_Barang", "Description_of_Goods", "Description", "Commodity"], fieldName: "Deskripsi_Barang", pibPageDefault: 2, supPageDefault: 1 },
      { id: "ak-8", number: "8", label: "Tanggal keberangkatan", pibKeys: ["Tanggal_BL", "Tanggal BL", "House_BL_Date", "Date_of_Issue"], supportingKeys: ["Tanggal_Keberangkatan", "Departure_Date", "Date_of_Departure", "Tanggal_BL"], fieldName: "Tanggal_Keberangkatan", pibPageDefault: 1, supPageDefault: 1 },
      { id: "ak-9", number: "9", label: "Total gross weight", pibKeys: ["Berat_Kotor", "Gross_Weight", "Total_Gross_Weight"], supportingKeys: ["Total_Gross_Weight", "Gross_Weight", "Berat_Kuantitas", "Total_Weight"], fieldName: "Total_Gross_Weight", pibPageDefault: 1, supPageDefault: 1 },
    ];
  } else if (code === "WL") {
    defs = [
      { id: "wl-1", number: "1", label: "Deskripsi barang", pibKeys: ["Uraian_Barang", "Deskripsi_Barang", "Description", "Description_of_Goods"], supportingKeys: ["Deskripsi_Barang", "Description", "Description_of_Goods", "Item_Description"], fieldName: "Deskripsi_Barang", pibPageDefault: 2, supPageDefault: 1 },
      { id: "wl-2", number: "2", label: "Jumlah coil", pibKeys: ["Jumlah_Satuan_Coil", "Jumlah_Coil_Item"], supportingKeys: ["Jumlah_Coil", "Total_Coils", "Coils", "Qty_Coil", "Jumlah"], fieldName: "Jumlah_Coil", pibPageDefault: 2, supPageDefault: 1 },
      { id: "wl-3", number: "3", label: "Net weight", pibKeys: ["Berat_Bersih_Item", "Jumlah_Satuan_Barang"], supportingKeys: ["Net_Weight", "Total_Net_Weight", "Berat_Bersih", "N.W.", "NW"], fieldName: "Net_Weight", pibPageDefault: 2, supPageDefault: 1 },
      { id: "wl-4", number: "4", label: "Spesifikasi grade", pibKeys: ["Spesifikasi_Grade", "Spek_Material", "Spesifikasi", "Grade"], supportingKeys: ["Spesifikasi", "Spesifikasi_Grade", "Spek_Material", "Grade", "Specification"], fieldName: "Spesifikasi_Grade", pibPageDefault: 2, supPageDefault: 1 },
    ];
  } else if (code === "MS") {
    defs = [
      { id: "ms-1", number: "1", label: "Deskripsi barang", pibKeys: ["Uraian_Barang", "Deskripsi_Barang", "Description", "Description_of_Goods"], supportingKeys: ["Deskripsi_Barang", "Description", "Description_of_Goods", "Item_Description"], fieldName: "Deskripsi_Barang", pibPageDefault: 2, supPageDefault: 1 },
      { id: "ms-2", number: "2", label: "Jumlah berat material", pibKeys: ["Jumlah_Satuan_Barang", "Berat_Bersih_Item"], supportingKeys: ["Jumlah_Berat_Material", "Berat_Material", "Total_Weight", "Weight", "Net_Weight"], fieldName: "Jumlah_Berat_Material", pibPageDefault: 2, supPageDefault: 1 },
      { id: "ms-3", number: "3", label: "Nama supplier", pibKeys: ["Identitas_Pengirim", "Nama_Pengirim", "Pengirim", "Identitas_Penjual", "Supplier"], supportingKeys: ["Nama_Supplier", "Nama_Produsen", "Producer", "Supplier", "Manufacturer"], fieldName: "Nama_Supplier", pibPageDefault: 1, supPageDefault: 1 },
      { id: "ms-4", number: "4", label: "Spek material", pibKeys: ["Spesifikasi_Grade", "Spek_Material", "Spesifikasi", "Grade"], supportingKeys: ["Spek_Material", "Spesifikasi_Grade", "Spesifikasi", "Grade", "Specification"], fieldName: "Spek_Material", pibPageDefault: 2, supPageDefault: 1 },
    ];
  } else {
    // Dynamic fallback for any other supporting document type
    const fieldKeys = Object.keys(supIsi.fields).filter((k) => !k.endsWith("_action"));
    defs = fieldKeys.map((k, idx) => {
      const cleanLabel = k.replace(/_/g, " ").toLowerCase();
      const sentenceLabel = cleanLabel.charAt(0).toUpperCase() + cleanLabel.slice(1);
      return {
        id: `${code.toLowerCase()}-${idx + 1}`,
        number: String(idx + 1),
        label: sentenceLabel,
        pibKeys: [k],
        supportingKeys: [k],
        fieldName: k,
        pibPageDefault: 1,
        supPageDefault: 1,
      };
    });
  }

  return defs.map((d) => {
    const pibKeys = [d.fieldName, ...d.pibKeys];
    const supKeys = [d.fieldName, ...d.supportingKeys];
    const pibRes = extractFieldValue(pibIsi, pibKeys, d.pibPageDefault, "PIB");
    const supRes = extractFieldValue(supIsi, supKeys, d.supPageDefault, supportingDoc.code);
    const pibRawVal = extractRawWebhookValue(pibIsi, pibKeys);
    const supRawVal = extractRawWebhookValue(supIsi, supKeys);

    // If supporting document has no value, mark as fallback
    let supportingVal = supRes.value;
    if (!supportingVal || supportingVal === "-") {
      supportingVal = "Tidak ada di dokumen ini";
    }

    const match = checkFieldMatch(pibRes.value, supportingVal, d.fieldName, equivalencyGroups);

    // Check manual match confirmation for this specific field / batch
    const cleanFieldKey = d.fieldName.toLowerCase().replace(/[^a-z0-9]/g, "");
    const supMatch =
      supIsi?.manualMatches?.[d.id] ||
      supIsi?.manualMatches?.[d.fieldName] ||
      supIsi?.manualMatches?.[cleanFieldKey];
    const pibMatch =
      pibIsi?.manualMatches?.[d.id] ||
      pibIsi?.manualMatches?.[d.fieldName] ||
      pibIsi?.manualMatches?.[cleanFieldKey];

    const isManualConfirmed = Boolean(supMatch?.confirmed ?? pibMatch?.confirmed);
    const manualConfirmedBy = supMatch?.confirmedBy || pibMatch?.confirmedBy;
    const manualConfirmedAt = supMatch?.confirmedAt || pibMatch?.confirmedAt;

    let fieldStatus = match.status;
    let fieldReason = match.reason;
    const kamusReason =
      match.reason && match.reason.toLowerCase().includes("kamus")
        ? match.reason.replace(/^\(|\)$/g, "").trim()
        : undefined;
    if (isManualConfirmed) {
      fieldStatus = "MATCH";
      fieldReason = kamusReason
        ? `Dikonfirmasi manual (Batch ini) • ${kamusReason}`
        : "Dikonfirmasi manual (Batch ini)";
    }

    const pibNotes = (pibIsi?.manualNotes || []).filter(
      (n) => n.targetType === "field" && (n.targetKey === d.fieldName || n.targetKey === d.id || d.pibKeys.includes(n.targetKey))
    );
    const supNotes = (supIsi?.manualNotes || []).filter(
      (n) => n.targetType === "field" && (n.targetKey === d.fieldName || n.targetKey === d.id || d.supportingKeys.includes(n.targetKey))
    );
    const allFieldNotes = [...pibNotes, ...supNotes];

    const fieldModel: ComparisonFieldModel = {
      id: d.id,
      number: d.number,
      label: d.label,
      fieldName: d.fieldName,
      docCode: supportingDoc.code,
      status: fieldStatus,
      isManualConfirmed,
      manualConfirmedBy,
      manualConfirmedAt,
      pibValue: pibRes.value,
      pibRawValue: pibRawVal,
      pibPage: pibRes.page,
      pibBbox: pibRes.bbox,
      pibIsManual: pibRes.isManual,
      pibIsDataAction: pibRes.isDataAction,
      pibOriginalValue: pibRes.originalValue,
      pibDataActionNote: pibRes.dataActionNote,
      pibManualNotes: pibNotes,
      pibDetailId: pibDoc.id,
      supportingValue: supportingVal,
      supportingRawValue: supRawVal,
      supportingPage: supRes.page,
      supportingBbox: supRes.bbox,
      supportingIsManual: supRes.isManual,
      supportingIsDataAction: supRes.isDataAction,
      supportingOriginalValue: supRes.originalValue,
      supportingDataActionNote: supRes.dataActionNote,
      supportingManualNotes: supNotes,
      supportingDetailId: supportingDoc.id,
      matchReason: fieldReason,
      kamusReason,
      manualNotes: allFieldNotes,
    };

    const batchSyntheticDetails = [
      pibDoc.id ? { id: pibDoc.id, fileType: "PIB", isi: pibDoc.rawIsi } : null,
      supportingDoc.id ? { id: supportingDoc.id, fileType: supportingDoc.code, isi: supportingDoc.rawIsi } : null,
    ].filter(Boolean);

    const allEventsForPair = buildBatchChangeLogs(
      {
        details: batchSyntheticDetails,
        actionLogs: Array.isArray(pibDoc.rawActionLogs) ? pibDoc.rawActionLogs : [],
      },
      [fieldModel],
      dataActions
    );

    fieldModel.changeHistory = getChangeEventsForField(allEventsForPair, {
      ...fieldModel,
      pibKeys,
      supportingKeys: supKeys,
    });

    return fieldModel;
  });
}

// Build all comparison groups for PIB vs each supporting document
export function buildAllComparisonGroups(
  pibDoc: BatchDocumentModel,
  supportingDocs: BatchDocumentModel[],
  equivalencyGroups: DbEquivalencyGroup[] = [],
  dataActions?: WorkflowStep[]
): DocumentComparisonGroup[] {
  // Matching now operates strictly on header fields (table line items are not pulled)
  return supportingDocs.map((supDoc) => {
    const fields = buildComparisonFields(pibDoc, supDoc, equivalencyGroups, dataActions);
    const matchedCount = fields.filter((f) => f.status === "MATCH").length;
    const mismatchedCount = fields.filter((f) => f.status === "MISMATCH").length;

    return {
      docCode: supDoc.code,
      docName: supDoc.name,
      supportingDoc: supDoc,
      fields,
      matchedCount,
      mismatchedCount,
      lineItems: [],
      lineItemsMatchedCount: 0,
      lineItemsMismatchedCount: 0,
    };
  });
}

function isStage1CellValuePresent(val?: string | null): boolean {
  if (!val) return false;
  const trimmed = String(val).trim();
  return (
    trimmed !== "" &&
    trimmed !== "-" &&
    trimmed !== "Tidak ada di dokumen ini" &&
    trimmed !== "Dokumen belum diunggah" &&
    trimmed !== "Memproses OCR..."
  );
}

function resolveStage1Docs(batchModel: BatchComparisonModel): Partial<Record<Stage1DocCode, BatchDocumentModel>> {
  const result: Partial<Record<Stage1DocCode, BatchDocumentModel>> = {};
  for (const code of STAGE1_DOC_ORDER) {
    const readyDoc = batchModel.supporting.find((d) => d.code === code && !d.ocrPending);
    const anyDoc = batchModel.supporting.find((d) => d.code === code);
    if (readyDoc || anyDoc) {
      result[code] = readyDoc || anyDoc;
    }
  }
  return result;
}

function buildStage1Cell(
  docCode: Stage1DocCode,
  doc: BatchDocumentModel | undefined,
  applicable: boolean,
  defFieldName: string,
  rowId: string,
  aliases: string[]
): Stage1CellData {
  const docLabel = STAGE1_DOC_LABELS[docCode];
  if (!applicable) {
    return {
      docCode,
      docLabel,
      detailId: doc?.id ?? 0,
      applicable: false,
      docPresent: Boolean(doc && doc.id > 0 && !doc.ocrPending),
      value: "-",
    };
  }
  if (!doc || doc.id <= 0 || doc.ocrPending) {
    return {
      docCode,
      docLabel,
      detailId: doc?.id ?? 0,
      applicable: true,
      docPresent: false,
      value: doc?.ocrPending ? "Memproses OCR..." : "Dokumen belum diunggah",
    };
  }

  const docIsi = doc.rawIsi as ParsedIsi;
  const extracted = extractFieldValue(docIsi, aliases, 1, docCode);
  const rawVal = extractRawWebhookValue(docIsi, aliases);
  const cellVal = extracted.value && extracted.value !== "-" ? extracted.value : "Tidak ada di dokumen ini";
  const cellNotes = (docIsi.manualNotes || []).filter(
    (n) =>
      n.targetType === "field" &&
      (n.targetKey === defFieldName || n.targetKey === rowId || aliases.includes(n.targetKey))
  );

  return {
    docCode,
    docLabel,
    detailId: doc.id,
    applicable: true,
    docPresent: true,
    value: cellVal,
    rawValue: rawVal,
    page: extracted.page,
    bbox: extracted.bbox,
    isManual: extracted.isManual,
    isDataAction: extracted.isDataAction,
    originalValue: extracted.originalValue,
    dataActionNote: extracted.dataActionNote,
    manualNotes: cellNotes,
  };
}

const STRICT_STAGE1_CODE_FIELDS = new Set([
  "No_Invoice",
  "No_BL",
  "Section_Code",
  "Mata_Uang",
]);

function normalizeStage1OcrText(raw: string): string {
  return String(raw || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\(\s+/g, "(")
    .replace(/\s+\)/g, ")")
    .replace(/\s*\/\s*/g, "/")
    .replace(/\s*-\s*/g, "-")
    .replace(/\s*[,.;:]\s*/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeStage1ScSequence(raw: string): string {
  return String(raw || "")
    .trim()
    .toUpperCase()
    .split(/[\s,;]+/)
    .filter(Boolean)
    .join(" ");
}

function extractExplicitWeightUnit(raw: string): "kg" | "mt" | null {
  const s = String(raw || "").toLowerCase();
  if (/\b(kg|kgs|kgm)\b/.test(s)) return "kg";
  if (/\b(mt|m\/t|tne|ton)\b/.test(s)) return "mt";
  return null;
}

export function checkStage1FieldMatch(
  v1: string,
  v2: string,
  def: Stage1FieldDef,
  equivalencyGroups: DbEquivalencyGroup[] = []
): { status: FieldMatchStatus; reason?: string } {
  const isV1Empty = !v1 || v1 === "-" || v1 === "Tidak ada di dokumen ini";
  const isV2Empty = !v2 || v2 === "-" || v2 === "Tidak ada di dokumen ini";

  if (isV1Empty && isV2Empty) {
    return { status: "NEUTRAL", reason: undefined };
  }
  if (isV1Empty || isV2Empty) {
    return { status: "MISMATCH", reason: "Field tidak ditemukan di salah satu dokumen" };
  }

  // 1. Exact lowercase or Kamus Ekuivalensi lookup first
  const directOrKamus = isEquivalentMatch(v1, v2, def.fieldName, equivalencyGroups);
  if (directOrKamus.isMatch) {
    return {
      status: "MATCH",
      reason: directOrKamus.reason ? `(${directOrKamus.reason})` : undefined,
    };
  }
  if (def.fieldName === "Deskripsi_Barang") {
    const komoditiKamus = isEquivalentMatch(v1, v2, "Nama_Komoditi", equivalencyGroups);
    if (komoditiKamus.isMatch) {
      return {
        status: "MATCH",
        reason: komoditiKamus.reason ? `(${komoditiKamus.reason})` : undefined,
      };
    }
  }

  // 2. Numeric equality (handles unit suffixes like "1,053.689 MT" vs "1,053.689" and "919, 989. 49")
  if (def.isNumeric) {
    const n1 = parseFlexibleNumber(v1);
    const n2 = parseFlexibleNumber(v2);
    if (n1 !== null && n2 !== null) {
      const u1 = extractExplicitWeightUnit(v1);
      const u2 = extractExplicitWeightUnit(v2);
      if (u1 && u2 && u1 !== u2) {
        const kg1 = u1 === "mt" ? n1 * 1000 : n1;
        const kg2 = u2 === "mt" ? n2 * 1000 : n2;
        if (Math.abs(kg1 - kg2) <= 0.5) {
          return { status: "MATCH", reason: "Sesuai numerik (konversi unit)" };
        }
      } else if (Math.abs(n1 - n2) <= 0.005) {
        return { status: "MATCH", reason: "Sesuai numerik" };
      }
    }
    return { status: "MISMATCH", reason: undefined };
  }

  // 3. Date normalization ("Mar. 18, 2025" vs "2025-03-18" vs "MAR.18.2025")
  if (def.isDate) {
    const d1 = parseStandardDate(v1);
    const d2 = parseStandardDate(v2);
    if (d1 && d2 && d1 === d2) {
      return { status: "MATCH", reason: "Tanggal sesuai" };
    }
    return { status: "MISMATCH", reason: undefined };
  }

  // 4. Strict document identifier codes keep hyphen/separator checks exact
  if (STRICT_STAGE1_CODE_FIELDS.has(def.fieldName)) {
    return { status: "MISMATCH", reason: undefined };
  }

  // 5. Split-block Sales Contract / PO codes: compare ordered sequence regardless of block line breaks
  if (def.fieldName === "No_SC_Order_No") {
    if (normalizeStage1ScSequence(v1) === normalizeStage1ScSequence(v2)) {
      return { status: "MATCH", reason: "Sesuai antar dokumen Stage 1" };
    }
    return { status: "MISMATCH", reason: undefined };
  }

  // 6. Descriptive OCR text (port names, commodities, addresses, vessel names)
  if (normalizeStage1OcrText(v1) === normalizeStage1OcrText(v2)) {
    return { status: "MATCH", reason: "Sesuai (normalisasi spasi/tanda baca OCR)" };
  }

  // 7. Identitas_Pembeli (Invoice/PL with Tax ID) vs Consignee (B/L without Tax ID & trailing "**")
  if (def.fieldName === "Identitas_Pembeli") {
    const hasTax1 = /\b(?:tax\s*id|npwp)\b/i.test(v1);
    const hasTax2 = /\b(?:tax\s*id|npwp)\b/i.test(v2);
    if (hasTax1 !== hasTax2) {
      const stripTaxAndStars = (raw: string) =>
        raw
          .replace(/(?:tax\s*id|npwp)\s*[:.]?[\s\S]*$/i, "")
          .replace(/\*+/g, "")
          .trim();
      if (normalizeStage1OcrText(stripTaxAndStars(v1)) === normalizeStage1OcrText(stripTaxAndStars(v2))) {
        return { status: "MATCH", reason: "Sesuai identitas & alamat (tanpa Tax ID di B/L)" };
      }
    }
  }

  return { status: "MISMATCH", reason: undefined };
}

function findDisagreeingStage1Docs(
  row: Stage1AlignedRowModel,
  def: Stage1FieldDef,
  equivalencyGroups: DbEquivalencyGroup[]
): Set<Stage1DocCode> {
  const result = new Set<Stage1DocCode>();
  if (!row.isComparable || row.status !== "MISMATCH") return result;

  const pCells = STAGE1_DOC_ORDER.map((c) => row.cells[c]).filter(
    (c) => c.applicable && c.docPresent
  );
  if (pCells.length < 2) return result;

  for (let i = 0; i < pCells.length; i++) {
    const ci = pCells[i]!;
    if (!isStage1CellValuePresent(ci.value)) {
      result.add(ci.docCode);
      continue;
    }
    let hasPeerMatch = false;
    for (let j = 0; j < pCells.length; j++) {
      if (i === j) continue;
      const cj = pCells[j]!;
      if (!isStage1CellValuePresent(cj.value)) continue;
      if (checkStage1FieldMatch(ci.value, cj.value, def, equivalencyGroups).status === "MATCH") {
        hasPeerMatch = true;
        break;
      }
    }
    if (!hasPeerMatch) {
      result.add(ci.docCode);
    }
  }
  return result;
}

/**
 * Builds Stage 1 side-by-side aligned rows across Invoice | Packing List | B/L.
 * Exact fieldName matches are aligned horizontally on the same row; single-document
 * fields receive Info / NEUTRAL status so they never produce false mismatches.
 */
export function buildStage1ComparisonRows(
  batchModel: BatchComparisonModel,
  equivalencyGroups: DbEquivalencyGroup[] = [],
  dataActions?: WorkflowStep[]
): Stage1AlignedRowModel[] {
  const docByCode = resolveStage1Docs(batchModel);
  const stage1Details = STAGE1_DOC_ORDER.map((c) => docByCode[c]).filter(
    (d): d is BatchDocumentModel => Boolean(d && d.id > 0)
  );

  const allBatchEvents = buildBatchChangeLogs(
    {
      details: stage1Details.map((d) => ({
        id: d.id,
        fileType: d.code,
        isi: d.rawIsi,
      })),
      actionLogs: Array.isArray(batchModel.pib.rawActionLogs) ? batchModel.pib.rawActionLogs : [],
    },
    [],
    dataActions
  );

  return STAGE1_FIELD_DEFS.map((def, idx) => {
    const rowId = `stage1_${def.fieldName}`;
    const cleanFieldKey = def.fieldName.toLowerCase().replace(/[^a-z0-9]/g, "");

    const invAliases = getStage1AliasesForDoc(def, "Invoice");
    const plAliases = getStage1AliasesForDoc(def, "PL");
    const blAliases = getStage1AliasesForDoc(def, "BL");

    const cells: Stage1AlignedRowModel["cells"] = {
      Invoice: buildStage1Cell("Invoice", docByCode.Invoice, def.docs.includes("Invoice"), def.fieldName, rowId, invAliases),
      PL: buildStage1Cell("PL", docByCode.PL, def.docs.includes("PL"), def.fieldName, rowId, plAliases),
      BL: buildStage1Cell("BL", docByCode.BL, def.docs.includes("BL"), def.fieldName, rowId, blAliases),
    };

    const participatingCells = STAGE1_DOC_ORDER.map((c) => cells[c]).filter(
      (c) => c.applicable && c.docPresent
    );

    const seenNoteIds = new Set<string>();
    const allFieldNotes: ManualNote[] = [];
    for (const c of STAGE1_DOC_ORDER) {
      for (const note of cells[c].manualNotes || []) {
        if (!seenNoteIds.has(note.id)) {
          seenNoteIds.add(note.id);
          allFieldNotes.push(note);
        }
      }
    }

    // Check manual confirmation across any participating Stage 1 doc
    let manualConfirmEntry: { confirmed: boolean; confirmedAt?: string; confirmedBy?: string } | undefined;
    for (const cell of participatingCells) {
      const doc = docByCode[cell.docCode];
      const docIsi = doc?.rawIsi as ParsedIsi | undefined;
      const found =
        docIsi?.manualMatches?.[rowId] ||
        docIsi?.manualMatches?.[def.fieldName] ||
        docIsi?.manualMatches?.[cleanFieldKey];
      if (found?.confirmed) {
        manualConfirmEntry = found;
        break;
      }
    }

    const isManualConfirmed = Boolean(manualConfirmEntry?.confirmed);
    const manualConfirmedBy = manualConfirmEntry?.confirmedBy;
    const manualConfirmedAt = manualConfirmEntry?.confirmedAt;

    const isComparable = participatingCells.length >= 2;
    let status: FieldMatchStatus = "NEUTRAL";
    let matchReason: string | undefined;
    let kamusReason: string | undefined;

    if (!isComparable) {
      status = "NEUTRAL";
      matchReason =
        def.docs.length === 1
          ? `Field khusus ${STAGE1_DOC_LABELS[def.docs[0]!]} (Info)`
          : "Hanya 1 dokumen tersedia untuk dibandingkan";
    } else {
      const presentCells = participatingCells.filter((c) => isStage1CellValuePresent(c.value));
      const missingCells = participatingCells.filter((c) => !isStage1CellValuePresent(c.value));

      if (presentCells.length === 0) {
        status = "NEUTRAL";
        matchReason = "Field belum terisi di dokumen yang dibandingkan";
      } else if (missingCells.length > 0) {
        status = "MISMATCH";
        matchReason = `Nilai tidak ditemukan di ${missingCells.map((c) => c.docLabel).join(", ")}`;
      } else {
        let allPairsMatch = true;
        const kamusReasons: string[] = [];
        for (let i = 0; i < participatingCells.length; i++) {
          for (let j = i + 1; j < participatingCells.length; j++) {
            const pairRes = checkStage1FieldMatch(
              participatingCells[i]!.value,
              participatingCells[j]!.value,
              def,
              equivalencyGroups
            );
            if (pairRes.status !== "MATCH") {
              allPairsMatch = false;
            } else if (pairRes.reason && pairRes.reason.toLowerCase().includes("kamus")) {
              kamusReasons.push(pairRes.reason.replace(/^\(|\)$/g, "").trim());
            }
          }
        }
        if (allPairsMatch) {
          status = "MATCH";
          kamusReason = kamusReasons[0];
          matchReason = kamusReason || "Sesuai antar dokumen Stage 1";
        } else {
          status = "MISMATCH";
          matchReason = `Nilai berbeda antara ${participatingCells.map((c) => c.docLabel).join(", ")}`;
        }
      }

      if (isManualConfirmed) {
        status = "MATCH";
        matchReason = kamusReason
          ? `Dikonfirmasi manual (Batch ini) • ${kamusReason}`
          : "Dikonfirmasi manual (Batch ini)";
      }
    }

    const firstValidCell =
      participatingCells[0] ||
      def.docs.map((c) => cells[c]).find((c) => c.detailId > 0);

    const rowEventsMap = new Map<string, ReturnType<typeof getChangeEventsForField>[number]>();
    for (const docCode of def.docs) {
      const events = getChangeEventsForField(allBatchEvents, {
        id: rowId,
        fieldName: def.fieldName,
        label: def.label,
        docCode,
        supportingKeys: getStage1AliasesForDoc(def, docCode),
      });
      for (const ev of events) {
        if (!rowEventsMap.has(ev.id)) {
          rowEventsMap.set(ev.id, ev);
        }
      }
    }

    const rowHistory = Array.from(rowEventsMap.values());
    if (kamusReason && status === "MATCH") {
      const distinctVals = Array.from(
        new Set(participatingCells.map((c) => c.value).filter((v) => isStage1CellValuePresent(v)))
      );
      const canonicalMatch = /"([^"]+)"/.exec(kamusReason);
      rowHistory.unshift({
        id: `kamus-stage1-${def.fieldName}`,
        category: "KAMUS",
        categoryLabel: "Kamus Ekuivalensi",
        docType: participatingCells.map((c) => c.docCode).join("/"),
        fieldName: def.fieldName,
        fieldLabel: def.label,
        oldValue: distinctVals.join("  <->  "),
        newValue: canonicalMatch?.[1] ? `Setara: ${canonicalMatch[1]}` : "Setara (Kamus)",
        notes: kamusReason,
        actor: "Sistem (Kamus)",
      });
    }

    return {
      id: rowId,
      number: String(idx + 1),
      label: def.label,
      fieldName: def.fieldName,
      applicableDocs: [...def.docs],
      cells,
      isComparable,
      status,
      isManualConfirmed,
      manualConfirmedBy,
      manualConfirmedAt,
      primaryDetailId: firstValidCell?.detailId || undefined,
      primaryDocCode: firstValidCell?.docCode,
      matchReason,
      kamusReason,
      manualNotes: allFieldNotes,
      changeHistory: rowHistory,
    };
  });
}

function pickRowCellVal(
  row: Record<string, unknown> | undefined,
  keys: string[]
): { val: string; raw: string } {
  if (!row) return { val: "-", raw: "-" };
  const normKey = (k: string) => k.toLowerCase().replace(/[^a-z0-9]/g, "");
  const isAct = (k: string) => k.toLowerCase().endsWith("_action") || k.toLowerCase().endsWith(" action");

  let rawFound = "";
  for (const k of keys) {
    const v = row[k];
    if (v !== undefined && v !== null && String(v).trim() !== "") {
      rawFound = String(v).trim();
      break;
    }
  }
  if (!rawFound) {
    const map: Record<string, string> = {};
    for (const [rk, rv] of Object.entries(row)) {
      if (isAct(rk) || rv === undefined || rv === null || String(rv).trim() === "") continue;
      const nk = normKey(rk);
      if (map[nk] === undefined) map[nk] = String(rv).trim();
    }
    for (const k of keys) {
      const m = map[normKey(k)];
      if (m) {
        rawFound = m;
        break;
      }
    }
  }

  let actFound = "";
  for (const k of keys) {
    const v = row[`${k}_action`];
    if (v !== undefined && v !== null && String(v).trim() !== "") {
      actFound = String(v).trim();
      break;
    }
  }
  const finalVal = actFound || rawFound;
  return {
    val: finalVal || "-",
    raw: rawFound || "-",
  };
}

function buildTightItemRowBbox(
  rowCoords: Record<string, { xmin?: number; ymin?: number; xmax?: number; ymax?: number; page?: number }> | undefined,
  docCode: Stage1DocCode
): { page?: number; bbox?: NormalizedBbox } {
  if (!rowCoords) return {};
  // Prefer tightly horizontally-aligned per-row cells (avoid group header Nama_Komoditi that spans above multiple rows)
  const preferredRowKeys = [
    "Ukuran_Barang",
    "Jumlah_Coil_Table",
    "Jumlah_Coil_Item",
    "Gross_Weight",
    "Net_Weight",
    "No_SC",
    "PO_Number",
    "Harga_Satuan",
    "Nilai_Barang",
    "Spesifikasi",
  ];
  const boxes: NormalizedBbox[] = [];
  for (const k of preferredRowKeys) {
    const rawC = rowCoords[k];
    if (!rawC) continue;
    const nb = normalizeBbox(rawC, 1, docCode);
    if (nb) boxes.push(nb);
  }
  if (boxes.length === 0) {
    for (const [k, rawC] of Object.entries(rowCoords)) {
      if (k.toLowerCase().includes("komoditi")) continue;
      const nb = normalizeBbox(rawC, 1, docCode);
      if (nb) boxes.push(nb);
    }
  }
  if (boxes.length === 0) {
    for (const rawC of Object.values(rowCoords)) {
      const nb = normalizeBbox(rawC, 1, docCode);
      if (nb) {
        boxes.push(nb);
        break;
      }
    }
  }
  if (boxes.length === 0) return {};
  const primaryPage = boxes[0]!.page;
  const samePageBoxes = boxes.filter((b) => b.page === primaryPage);
  const anchorY = samePageBoxes[0]!.y;
  const bandBoxes = samePageBoxes.filter((b) => Math.abs(b.y - anchorY) <= 6);
  const unionSet = bandBoxes.length > 0 ? bandBoxes : samePageBoxes;
  const minX = Math.min(...unionSet.map((b) => b.x));
  const minY = Math.min(...unionSet.map((b) => b.y));
  const maxX = Math.max(...unionSet.map((b) => b.x + b.width));
  const maxY = Math.max(...unionSet.map((b) => b.y + b.height));
  return {
    page: primaryPage,
    bbox: {
      page: primaryPage,
      x: Number(minX.toFixed(2)),
      y: Number(minY.toFixed(2)),
      width: Number(Math.max(0.5, maxX - minX).toFixed(2)),
      height: Number(Math.max(0.3, maxY - minY).toFixed(2)),
    },
  };
}

function extractStage1DocItemSides(
  doc: BatchDocumentModel | undefined,
  docCode: Stage1DocCode
): Stage1ItemDocSide[] {
  if (!doc || doc.id <= 0 || doc.ocrPending) return [];
  const docIsi = doc.rawIsi as ParsedIsi | undefined;
  const tableRows = Array.isArray(docIsi?.table) ? docIsi.table : [];
  const coordsList = Array.isArray(docIsi?.tableCoordinates) ? docIsi.tableCoordinates : [];

  return tableRows.map((row, idx) => {
    const kom = pickRowCellVal(row, ["Nama_Komoditi", "Uraian_Barang", "Deskripsi_Barang", "Description"]);
    const spec = pickRowCellVal(row, ["Spesifikasi", "Spesifikasi_Grade", "Spek_Material", "Spec", "Grade"]);
    const size = pickRowCellVal(row, ["Ukuran_Barang", "Size", "Ukuran", "Dimension"]);
    const coil = pickRowCellVal(row, [
      "Jumlah_Coil_Table",
      "Jumlah_Coil_Item",
      "Jumlah_Satuan_Coil",
      "Qty_Coil",
      "Jumlah_Coil",
      "Qty",
      "QTY",
    ]);
    const nw = pickRowCellVal(row, ["Net_Weight", "Berat_Bersih_Item", "Weight", "Berat_Bersih"]);
    const gw = pickRowCellVal(row, ["Gross_Weight", "Total_Gross_Weight", "Berat_Kotor"]);
    const noSc = pickRowCellVal(row, ["No_SC", "SC_No", "Contract_No"]);
    const poNum = pickRowCellVal(row, ["PO_Number", "PO_No", "P_O_No", "Order_No"]);
    const unitPrice = pickRowCellVal(row, ["Harga_Satuan", "Unit_Price", "Price"]);
    const amount = pickRowCellVal(row, ["Nilai_Barang", "Total_Price", "Amount"]);
    const loc = buildTightItemRowBbox(coordsList[idx], docCode);

    const values: Stage1ItemCellValues = {
      namaKomoditi: kom.val,
      spesifikasi: spec.val,
      ukuranBarang: size.val,
      jumlahCoil: coil.val,
      netWeight: nw.val,
      grossWeight: gw.val,
      ...(noSc.val !== "-" ? { noSc: noSc.val } : {}),
      ...(poNum.val !== "-" ? { poNumber: poNum.val } : {}),
      ...(unitPrice.val !== "-" ? { hargaSatuan: unitPrice.val } : {}),
      ...(amount.val !== "-" ? { nilaiBarang: amount.val } : {}),
    };
    const rawValues: Stage1ItemCellValues = {
      namaKomoditi: kom.raw,
      spesifikasi: spec.raw,
      ukuranBarang: size.raw,
      jumlahCoil: coil.raw,
      netWeight: nw.raw,
      grossWeight: gw.raw,
      ...(noSc.raw !== "-" ? { noSc: noSc.raw } : {}),
      ...(poNum.raw !== "-" ? { poNumber: poNum.raw } : {}),
      ...(unitPrice.raw !== "-" ? { hargaSatuan: unitPrice.raw } : {}),
      ...(amount.raw !== "-" ? { nilaiBarang: amount.raw } : {}),
    };
    return {
      present: true,
      detailId: doc.id,
      rowIndex: idx,
      page: loc.page,
      bbox: loc.bbox,
      values,
      rawValues,
    };
  });
}

function makeEmptyItemDocSide(): Stage1ItemDocSide {
  const emptyVals: Stage1ItemCellValues = {
    namaKomoditi: "-",
    spesifikasi: "-",
    ukuranBarang: "-",
    jumlahCoil: "-",
    netWeight: "-",
    grossWeight: "-",
  };
  return {
    present: false,
    detailId: 0,
    values: emptyVals,
    rawValues: emptyVals,
  };
}

function numsEqualStage1(a: string, b: string, tol = 0.005): boolean {
  if ((!a || a === "-") && (!b || b === "-")) return true;
  if (!a || a === "-" || !b || b === "-") return false;
  const n1 = parseFlexibleNumber(a);
  const n2 = parseFlexibleNumber(b);
  if (n1 === null || n2 === null) return false;
  return Math.abs(n1 - n2) <= tol;
}

/**
 * Aligns and compares Invoice vs Packing List (and B/L table when present) line items for Stage 1.
 */
export function buildStage1ItemRows(
  batchModel: BatchComparisonModel,
  equivalencyGroups: DbEquivalencyGroup[] = []
): Stage1AlignedItemRowModel[] {
  const docByCode = resolveStage1Docs(batchModel);
  const invSides = extractStage1DocItemSides(docByCode.Invoice, "Invoice");
  const plSides = extractStage1DocItemSides(docByCode.PL, "PL");
  const blSides = extractStage1DocItemSides(docByCode.BL, "BL");

  if (invSides.length === 0 && plSides.length === 0 && blSides.length === 0) return [];

  const invIsi = docByCode.Invoice?.rawIsi as ParsedIsi | undefined;
  const plIsi = docByCode.PL?.rawIsi as ParsedIsi | undefined;
  const blIsi = docByCode.BL?.rawIsi as ParsedIsi | undefined;

  const pairs: Array<{ inv: Stage1ItemDocSide; pl: Stage1ItemDocSide; bl: Stage1ItemDocSide }> = [];
  const usedPl = new Set<number>();

  // 1. Score candidate pairings between Invoice and Packing List rows
  interface PairCandidate {
    invIdx: number;
    plIdx: number;
    score: number;
  }
  const candidates: PairCandidate[] = [];
  for (let i = 0; i < invSides.length; i++) {
    const iv = invSides[i]!.values;
    const invDim = cleanDimension(iv.ukuranBarang);
    const invSpec = cleanVal(iv.spesifikasi);
    for (let j = 0; j < plSides.length; j++) {
      const pv = plSides[j]!.values;
      const plDim = cleanDimension(pv.ukuranBarang);
      const plSpec = cleanVal(pv.spesifikasi);
      if (invDim && plDim && invDim !== plDim) continue;
      let score = 0;
      if (invDim && plDim && invDim === plDim) score += 100;
      if (invSpec && plSpec && invSpec === plSpec) score += 40;
      if (iv.noSc && pv.noSc && cleanVal(iv.noSc) === cleanVal(pv.noSc)) score += 25;
      if (iv.poNumber && pv.poNumber && cleanVal(iv.poNumber) === cleanVal(pv.poNumber)) score += 25;
      if (numsEqualStage1(iv.netWeight, pv.netWeight)) score += 30;
      if (numsEqualStage1(iv.jumlahCoil, pv.jumlahCoil, 0.01)) score += 20;
      if (numsEqualStage1(iv.grossWeight, pv.grossWeight)) score += 10;
      if (score >= 40) {
        candidates.push({ invIdx: i, plIdx: j, score: score - Math.abs(i - j) * 0.01 });
      }
    }
  }
  candidates.sort((a, b) => b.score - a.score);

  const matchedInvToPl = new Map<number, number>();
  for (const cand of candidates) {
    if (matchedInvToPl.has(cand.invIdx) || usedPl.has(cand.plIdx)) continue;
    matchedInvToPl.set(cand.invIdx, cand.plIdx);
    usedPl.add(cand.plIdx);
  }

  for (let i = 0; i < invSides.length; i++) {
    const invSide = invSides[i]!;
    const plIdx = matchedInvToPl.get(i);
    pairs.push({
      inv: invSide,
      pl: plIdx !== undefined ? plSides[plIdx]! : makeEmptyItemDocSide(),
      bl: makeEmptyItemDocSide(),
    });
  }
  for (let j = 0; j < plSides.length; j++) {
    if (!usedPl.has(j)) {
      pairs.push({
        inv: makeEmptyItemDocSide(),
        pl: plSides[j]!,
        bl: makeEmptyItemDocSide(),
      });
    }
  }

  // 2. Pair B/L table rows when B/L extracts table items (Jumlah_Coil_Table, Gross_Weight, Net_Weight, Nama_Komoditi)
  const hasBlTable = blSides.length > 0;
  const maxInvPlCount = Math.max(invSides.length, plSides.length);
  const blIsOneToOne = hasBlTable && (maxInvPlCount === 0 || blSides.length >= maxInvPlCount * 0.6);

  if (hasBlTable) {
    const usedBl = new Set<number>();
    const blCandidates: Array<{ pairIdx: number; blIdx: number; score: number }> = [];

    for (let pIdx = 0; pIdx < pairs.length; pIdx++) {
      const refSide = pairs[pIdx]!.inv.present ? pairs[pIdx]!.inv.values : pairs[pIdx]!.pl.values;
      const refKom = normalizeStage1OcrText(refSide.namaKomoditi);
      for (let bIdx = 0; bIdx < blSides.length; bIdx++) {
        const bv = blSides[bIdx]!.values;
        let score = 0;
        if (numsEqualStage1(refSide.netWeight, bv.netWeight)) score += 50;
        if (numsEqualStage1(refSide.grossWeight, bv.grossWeight)) score += 40;
        if (numsEqualStage1(refSide.jumlahCoil, bv.jumlahCoil, 0.01)) score += 30;
        if (refKom && bv.namaKomoditi !== "-" && normalizeStage1OcrText(bv.namaKomoditi) === refKom) score += 20;
        if (score >= 40) {
          blCandidates.push({ pairIdx: pIdx, blIdx: bIdx, score: score - Math.abs(pIdx - bIdx) * 0.01 });
        }
      }
    }
    blCandidates.sort((a, b) => b.score - a.score);

    const assignedPairsForBl = new Set<number>();
    for (const c of blCandidates) {
      if (assignedPairsForBl.has(c.pairIdx) || usedBl.has(c.blIdx)) continue;
      assignedPairsForBl.add(c.pairIdx);
      usedBl.add(c.blIdx);
      pairs[c.pairIdx]!.bl = blSides[c.blIdx]!;
    }
    for (let bIdx = 0; bIdx < blSides.length; bIdx++) {
      if (!usedBl.has(bIdx)) {
        pairs.push({
          inv: makeEmptyItemDocSide(),
          pl: makeEmptyItemDocSide(),
          bl: blSides[bIdx]!,
        });
      }
    }
  }

  const invPlActive = invSides.length > 0 || plSides.length > 0;

  return pairs.map((pair, idx) => {
    const rowId = `stage1_item_${idx + 1}`;
    const discrepancies: string[] = [];

    if (invPlActive && !pair.inv.present && pair.pl.present) {
      discrepancies.push("Item Packing List tidak ditemukan di Invoice");
    } else if (invPlActive && !pair.pl.present && pair.inv.present) {
      discrepancies.push("Item Invoice tidak ditemukan di Packing List");
    } else if (pair.inv.present && pair.pl.present) {
      const iv = pair.inv.values;
      const pv = pair.pl.values;

      // Spec (Row 32)
      const invSpecClean = cleanVal(iv.spesifikasi);
      const plSpecClean = cleanVal(pv.spesifikasi);
      if (
        invSpecClean &&
        plSpecClean &&
        invSpecClean !== plSpecClean &&
        !isEquivalentMatch(iv.spesifikasi, pv.spesifikasi, "Spesifikasi_Grade", equivalencyGroups).isMatch
      ) {
        discrepancies.push(`Spesifikasi: Inv "${iv.spesifikasi}" vs PL "${pv.spesifikasi}"`);
      }

      // Dimension (Row 33)
      const invDim = cleanDimension(iv.ukuranBarang);
      const plDim = cleanDimension(pv.ukuranBarang);
      if (invDim && plDim && invDim !== plDim) {
        discrepancies.push(`Ukuran: Inv "${iv.ukuranBarang}" vs PL "${pv.ukuranBarang}"`);
      }

      // Coil Table (Row 35)
      if (!numsEqualStage1(iv.jumlahCoil, pv.jumlahCoil, 0.01)) {
        discrepancies.push(`Qty Coil: Inv "${iv.jumlahCoil}" vs PL "${pv.jumlahCoil}"`);
      }

      // Gross Weight (Row 36)
      if (!numsEqualStage1(iv.grossWeight, pv.grossWeight)) {
        discrepancies.push(`Gross Weight: Inv "${iv.grossWeight}" vs PL "${pv.grossWeight}"`);
      }

      // Net Weight (Row 38)
      if (!numsEqualStage1(iv.netWeight, pv.netWeight)) {
        discrepancies.push(`Net Weight: Inv "${iv.netWeight}" vs PL "${pv.netWeight}"`);
      }

      // No_SC (Row 39, if extracted in table)
      if (iv.noSc || pv.noSc) {
        if (!iv.noSc || !pv.noSc || cleanVal(iv.noSc) !== cleanVal(pv.noSc)) {
          discrepancies.push(`No SC: Inv "${iv.noSc || "-"}" vs PL "${pv.noSc || "-"}"`);
        }
      }

      // PO_Number (Row 40, if extracted in table)
      if (iv.poNumber || pv.poNumber) {
        if (!iv.poNumber || !pv.poNumber || cleanVal(iv.poNumber) !== cleanVal(pv.poNumber)) {
          discrepancies.push(`PO Number: Inv "${iv.poNumber || "-"}" vs PL "${pv.poNumber || "-"}"`);
        }
      }

      // Nama_Komoditi (Row 41)
      if (
        iv.namaKomoditi !== "-" &&
        pv.namaKomoditi !== "-" &&
        normalizeStage1OcrText(iv.namaKomoditi) !== normalizeStage1OcrText(pv.namaKomoditi) &&
        !isEquivalentMatch(iv.namaKomoditi, pv.namaKomoditi, "Deskripsi_Barang", equivalencyGroups).isMatch
      ) {
        discrepancies.push(`Komoditi: Inv "${iv.namaKomoditi}" vs PL "${pv.namaKomoditi}"`);
      }
    }

    // Check 4 B/L Table columns (Jumlah_Coil_Table, Gross_Weight, Net_Weight, Nama_Komoditi) when BL table exists
    if (hasBlTable && pair.bl.present) {
      const refSide = pair.inv.present ? pair.inv : pair.pl;
      if (refSide.present) {
        const rv = refSide.values;
        const bv = pair.bl.values;
        if (!numsEqualStage1(rv.jumlahCoil, bv.jumlahCoil, 0.01)) {
          discrepancies.push(`Qty Coil (BL): "${bv.jumlahCoil}" vs "${rv.jumlahCoil}"`);
        }
        if (!numsEqualStage1(rv.grossWeight, bv.grossWeight)) {
          discrepancies.push(`Gross Weight (BL): "${bv.grossWeight}" vs "${rv.grossWeight}"`);
        }
        if (!numsEqualStage1(rv.netWeight, bv.netWeight)) {
          discrepancies.push(`Net Weight (BL): "${bv.netWeight}" vs "${rv.netWeight}"`);
        }
        if (
          rv.namaKomoditi !== "-" &&
          bv.namaKomoditi !== "-" &&
          normalizeStage1OcrText(rv.namaKomoditi) !== normalizeStage1OcrText(bv.namaKomoditi) &&
          !isEquivalentMatch(rv.namaKomoditi, bv.namaKomoditi, "Deskripsi_Barang", equivalencyGroups).isMatch
        ) {
          discrepancies.push(`Komoditi (BL): "${bv.namaKomoditi}" vs "${rv.namaKomoditi}"`);
        }
      }
    } else if (blIsOneToOne && !pair.bl.present && (pair.inv.present || pair.pl.present)) {
      discrepancies.push("Item tidak ditemukan di tabel B/L");
    }

    const manualConfirm =
      invIsi?.manualMatches?.[rowId] ||
      plIsi?.manualMatches?.[rowId] ||
      blIsi?.manualMatches?.[rowId];
    const isManualConfirmed = Boolean(manualConfirm?.confirmed);

    let status: FieldMatchStatus = discrepancies.length === 0 ? "MATCH" : "MISMATCH";
    let matchReason =
      discrepancies.length === 0
        ? hasBlTable && pair.bl.present
          ? "Item sesuai antar Invoice, Packing List & B/L"
          : "Item sesuai antara Invoice & Packing List"
        : discrepancies.join(" • ");

    if (isManualConfirmed) {
      status = "MATCH";
      matchReason = "Dikonfirmasi manual (Batch ini)";
    }

    const notes: ManualNote[] = [
      ...(invIsi?.manualNotes || []).filter((n) => n.targetKey === rowId),
      ...(plIsi?.manualNotes || []).filter((n) => n.targetKey === rowId),
      ...(blIsi?.manualNotes || []).filter((n) => n.targetKey === rowId),
    ];

    const primaryDocCode: Stage1DocCode = pair.inv.present
      ? "Invoice"
      : pair.pl.present
      ? "PL"
      : "BL";
    const primaryDetailId = pair.inv.present
      ? pair.inv.detailId
      : pair.pl.present
      ? pair.pl.detailId
      : pair.bl.detailId;

    return {
      id: rowId,
      number: String(idx + 1),
      status,
      isManualConfirmed,
      manualConfirmedBy: manualConfirm?.confirmedBy,
      manualConfirmedAt: manualConfirm?.confirmedAt,
      matchReason,
      discrepancies,
      primaryDetailId,
      primaryDocCode,
      blApplicable: hasBlTable,
      invoice: pair.inv,
      pl: pair.pl,
      bl: pair.bl,
      manualNotes: notes.length > 0 ? notes : undefined,
    };
  });
}

export interface BatchComparisonEvaluationResult {
  status: "Matching" | "Mismatching" | "Proses";
  docStatuses: Record<string, { status: "Match" | "Mismatch" | "Proses" | "-" }>;
  totalFields: number;
  matchedFields: number;
  mismatchedFields: number;
  docs: Record<
    string,
    {
      matchedCount: number;
      mismatchedCount: number;
      totalCount: number;
      status: "Match" | "Mismatch" | "Proses" | "-";
    }
  >;
  allFields: Array<{
    documentType: string;
    fieldName: string;
    pibValue: string;
    targetValue: string;
    rawPibValue?: string;
    rawTargetValue?: string;
    status: "MATCH" | "MISMATCH";
    notes?: string;
    kamusReason?: string;
  }>;
  evaluatedFieldModels?: ComparisonFieldModel[];
  stage1Rows?: Stage1AlignedRowModel[];
  stage1ItemRows?: Stage1AlignedItemRowModel[];
  stage1Kuncian?: Stage1KuncianResolutionResult;
  isStage1Mode?: boolean;
}

export function evaluateBatchComparison(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  rawBatch: any,
  equivalencyGroups: DbEquivalencyGroup[] = [],
  dataActions?: WorkflowStep[]
): BatchComparisonEvaluationResult {
  const details = Array.isArray(rawBatch?.details) ? rawBatch.details : [];
  const docStatuses: Record<string, { status: "Match" | "Mismatch" | "Proses" | "-" }> = {
    Invoice: { status: "-" },
    Packing_List: { status: "-" },
    Bill_of_Lading: { status: "-" },
  };

  const docsSummary: Record<
    string,
    {
      matchedCount: number;
      mismatchedCount: number;
      totalCount: number;
      status: "Match" | "Mismatch" | "Proses" | "-";
    }
  > = {};

  const allFields: BatchComparisonEvaluationResult["allFields"] = [];

  if (details.length === 0) {
    return {
      status: "Proses",
      docStatuses,
      totalFields: 0,
      matchedFields: 0,
      mismatchedFields: 0,
      docs: docsSummary,
      allFields,
    };
  }

  const model = adaptBatchToModel(rawBatch, dataActions);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rawPibDet = details.find((d: any) => isPibDetailType(d?.fileType));
  const hasPlDoc = model.supporting.some((s) => s.code === "PL");
  const isStage1Mode = !rawPibDet || hasPlDoc;

  const hasIncomplete = hasIncompleteBatchDetails({
    totalFile: rawBatch?.totalFile,
    details,
  });

  if (isStage1Mode) {
    const stage1Rows = buildStage1ComparisonRows(model, equivalencyGroups, dataActions);
    const stage1ItemRows = buildStage1ItemRows(model, equivalencyGroups);
    const mismatchCountByDoc: Record<Stage1DocCode, number> = {
      Invoice: 0,
      PL: 0,
      BL: 0,
    };

    for (let i = 0; i < stage1Rows.length; i++) {
      const row = stage1Rows[i]!;
      const def = STAGE1_FIELD_DEFS[i]!;
      if (row.isComparable && row.status === "MISMATCH") {
        const disagreeing = findDisagreeingStage1Docs(row, def, equivalencyGroups);
        for (const docCode of disagreeing) {
          mismatchCountByDoc[docCode] += 1;
        }
      }
      if (row.status === "MATCH" || row.status === "MISMATCH") {
        const invC = row.cells.Invoice;
        const secC = row.cells.PL.applicable && row.cells.PL.docPresent ? row.cells.PL : row.cells.BL;
        const historyTags = (row.changeHistory || []).map(
          (ev) => `[${ev.categoryLabel}] ${ev.oldValue} -> ${ev.newValue}`
        );
        const baseNote =
          row.matchReason || (row.status === "MATCH" ? "Data sesuai" : "Nilai berbeda antar dokumen");
        allFields.push({
          documentType: row.applicableDocs.join(" / "),
          fieldName: row.label,
          pibValue: invC.applicable ? invC.value : "-",
          targetValue: secC.applicable ? secC.value : "-",
          rawPibValue: invC.applicable ? invC.rawValue || "-" : "-",
          rawTargetValue: secC.applicable ? secC.rawValue || "-" : "-",
          status: row.status,
          notes: historyTags.length > 0 ? `${baseNote} | ${historyTags.join(" ; ")}` : baseNote,
          kamusReason: row.kamusReason,
        });
      }
    }

    for (const itemRow of stage1ItemRows) {
      if (itemRow.status === "MISMATCH") {
        mismatchCountByDoc.Invoice += itemRow.invoice.present || itemRow.pl.present ? 1 : 0;
        mismatchCountByDoc.PL += itemRow.pl.present || itemRow.invoice.present ? 1 : 0;
        if (itemRow.blApplicable && itemRow.bl.present) {
          mismatchCountByDoc.BL += 1;
        }
      }
      const invSpec = itemRow.invoice.present ? `${itemRow.invoice.values.spesifikasi} (${itemRow.invoice.values.ukuranBarang})` : "-";
      const plSpec = itemRow.pl.present ? `${itemRow.pl.values.spesifikasi} (${itemRow.pl.values.ukuranBarang})` : "-";
      allFields.push({
        documentType: itemRow.blApplicable ? "Invoice / PL / BL Item" : "Invoice / PL Item",
        fieldName: `Item #${itemRow.number}`,
        pibValue: invSpec,
        targetValue: plSpec,
        rawPibValue: invSpec,
        rawTargetValue: plSpec,
        status: itemRow.status === "MATCH" ? "MATCH" : "MISMATCH",
        notes: itemRow.matchReason || "-",
      });
    }

    let hasAnySupporting = false;
    let hasAnyProses = hasIncomplete;
    let hasAnyMismatch = false;

    for (const docCode of STAGE1_DOC_ORDER) {
      const colKey = STAGE1_DOC_STATUS_KEYS[docCode];
      const supDoc = model.supporting.find((s) => s.code === docCode);
      if (!supDoc) {
        docStatuses[colKey] = { status: "-" };
        continue;
      }
      hasAnySupporting = true;

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const rawDet = details.find((d: any) => d.id === supDoc.id);
      if (hasIncomplete || isDetailPendingOcr(rawDet)) {
        docStatuses[colKey] = { status: "Proses" };
        hasAnyProses = true;
        continue;
      }

      const comparableForDoc = stage1Rows.filter(
        (r) =>
          r.isComparable &&
          r.cells[docCode].applicable &&
          r.cells[docCode].docPresent &&
          (r.status === "MATCH" || r.status === "MISMATCH")
      );
      const itemCountForDoc =
        docCode === "Invoice" || docCode === "PL"
          ? stage1ItemRows.length
          : docCode === "BL" && stage1ItemRows.some((r) => r.blApplicable)
          ? stage1ItemRows.filter((r) => r.blApplicable && r.bl.present).length
          : 0;
      const misCount = mismatchCountByDoc[docCode];
      const totalForDoc = comparableForDoc.length + itemCountForDoc;
      const matchCount = Math.max(0, totalForDoc - misCount);
      const docStatus: "Match" | "Mismatch" = misCount > 0 ? "Mismatch" : "Match";
      if (misCount > 0) hasAnyMismatch = true;

      docStatuses[colKey] = { status: docStatus };
      docsSummary[colKey] = {
        matchedCount: matchCount,
        mismatchedCount: misCount,
        totalCount: totalForDoc,
        status: docStatus,
      };
    }

    const headerMatched = stage1Rows.filter((r) => r.status === "MATCH").length;
    const headerMismatched = stage1Rows.filter((r) => r.status === "MISMATCH").length;
    const itemMatched = stage1ItemRows.filter((r) => r.status === "MATCH").length;
    const itemMismatched = stage1ItemRows.filter((r) => r.status === "MISMATCH").length;
    const matchedFields = headerMatched + itemMatched;
    const mismatchedFields = headerMismatched + itemMismatched;
    if (mismatchedFields > 0) {
      hasAnyMismatch = true;
    }

    const activeRowCount = stage1Rows.filter(
      (r) => r.cells.Invoice.docPresent || r.cells.PL.docPresent || r.cells.BL.docPresent
    ).length;
    const totalFields =
      matchedFields + mismatchedFields > 0
        ? matchedFields + mismatchedFields
        : activeRowCount + stage1ItemRows.length;

    let overallStatus: "Matching" | "Mismatching" | "Proses" = "Matching";
    if (!hasAnySupporting || hasAnyProses) {
      overallStatus = "Proses";
    } else if (hasAnyMismatch) {
      overallStatus = "Mismatching";
    } else {
      overallStatus = "Matching";
    }

    const stage1Kuncian = resolveStage1Kuncian(stage1Rows, rawBatch?.stageSnapshots);

    return {
      status: overallStatus,
      docStatuses,
      totalFields,
      matchedFields,
      mismatchedFields,
      docs: docsSummary,
      allFields,
      stage1Rows,
      stage1ItemRows,
      stage1Kuncian,
      isStage1Mode: true,
    };
  }

  // Legacy PIB-vs-Supporting evaluation path (preserved when batch carries PIB without Packing List)
  const docCodeToKey = (code: string): string | null => {
    const c = (code || "").toUpperCase();
    if (c === "INVOICE" || c === "CI") return "Invoice";
    if (c === "BL" || c.includes("LADING")) return "Bill_of_Lading";
    return null;
  };

  let totalFields = 0;
  let matchedFields = 0;
  let mismatchedFields = 0;
  let hasAnySupporting = false;
  let hasAnyMismatch = false;
  const isPibWaitingOcr = !rawPibDet || isDetailPendingOcr(rawPibDet);
  let hasAnyProses = hasIncomplete || isPibWaitingOcr;

  const evaluatedFieldModels: ComparisonFieldModel[] = [];

  for (const sup of model.supporting) {
    const colKey = docCodeToKey(sup.code);
    if (!colKey) continue;
    hasAnySupporting = true;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const rawDet = details.find((d: any) => d.id === sup.id);
    if (isPibWaitingOcr || isDetailPendingOcr(rawDet)) {
      docStatuses[colKey] = { status: "Proses" };
      hasAnyProses = true;
      continue;
    }

    const fields = buildComparisonFields(model.pib, sup, equivalencyGroups, dataActions);
    evaluatedFieldModels.push(...fields);
    const m = fields.filter((f) => f.status === "MATCH").length;
    const mis = fields.filter((f) => f.status === "MISMATCH").length;

    totalFields += fields.length;
    matchedFields += m;
    mismatchedFields += mis;

    for (const f of fields) {
      const historyTags = (f.changeHistory || []).map(
        (ev) => `[${ev.categoryLabel}] ${ev.oldValue} -> ${ev.newValue}`
      );
      const baseNote =
        f.matchReason || (f.status === "MATCH" ? "Data sesuai" : "Nilai berbeda dengan acuan PIB");
      const richNotes =
        historyTags.length > 0 ? `${baseNote} | ${historyTags.join(" ; ")}` : baseNote;

      allFields.push({
        documentType: sup.code,
        fieldName: f.label,
        pibValue: f.pibValue,
        targetValue: f.supportingValue,
        rawPibValue: f.pibRawValue || "-",
        rawTargetValue: f.supportingRawValue || "-",
        status: f.status === "MATCH" ? "MATCH" : "MISMATCH",
        notes: richNotes,
        kamusReason: f.kamusReason,
      });
    }

    let docStatus: "Match" | "Mismatch" | "Proses" | "-" = "-";
    if (fields.length === 0) {
      docStatus = "Proses";
      hasAnyProses = true;
    } else if (mis > 0) {
      docStatus = "Mismatch";
      hasAnyMismatch = true;
    } else {
      docStatus = "Match";
    }

    docStatuses[colKey] = { status: docStatus };
    docsSummary[colKey] = {
      matchedCount: m,
      mismatchedCount: mis,
      totalCount: fields.length,
      status: docStatus,
    };
  }

  let overallStatus: "Matching" | "Mismatching" | "Proses" = "Matching";
  if (!hasAnySupporting || hasAnyProses) {
    overallStatus = "Proses";
  } else if (hasAnyMismatch) {
    overallStatus = "Mismatching";
  } else {
    overallStatus = "Matching";
  }

  return {
    status: overallStatus,
    docStatuses,
    totalFields,
    matchedFields,
    mismatchedFields,
    docs: docsSummary,
    allFields,
    evaluatedFieldModels,
    isStage1Mode: false,
  };
}