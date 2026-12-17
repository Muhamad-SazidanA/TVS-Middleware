import {
  isEquivalentMatch,
  type DbEquivalencyGroup,
} from "~/utils/valueEquivalency";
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
  Stage1BlSummaryRowModel,
  Stage1TableColumnSummaryModel,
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
  STAGE1_TABLE_DEFS,
  filterStage1ObjectByWhitelist,
  getStage1AliasesForDoc,
  getStage1AllowedFieldKeysForDoc,
  getStage1AllowedTableKeysForDoc,
  getStage1TableRawKeyForDoc,
  isStage1DocOptional,
  normalizeStage1DocCode,
  type Stage1DocCode,
  type Stage1FieldDef,
} from "~/utils/stage1Config";
import {
  resolveStage1Kuncian,
  type Stage1KuncianResolutionResult,
} from "~/utils/stageLocks";
import { inferMultiPageCoordinates, type NormalizedBoxCoord } from "~/utils/nanonetsFilter";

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
  dataActions?: WorkflowStep[],
  options?: { applyStage1Whitelist?: boolean }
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

    const stage1Doc = options?.applyStage1Whitelist
      ? normalizeStage1DocCode(docCode)
      : null;
    const allowedStage1Fields = stage1Doc
      ? getStage1AllowedFieldKeysForDoc(stage1Doc)
      : null;
    const allowedStage1TableCols = stage1Doc
      ? getStage1AllowedTableKeysForDoc(stage1Doc)
      : null;

    if (stage1Doc && allowedStage1Fields && allowedStage1TableCols) {
      fields = filterStage1ObjectByWhitelist(fields, allowedStage1Fields, {
        extraDerivedKeys: ["Deskripsi_Barang", "Identitas_Pembeli"],
      });
      table = table.map((row: Record<string, unknown>) =>
        filterStage1ObjectByWhitelist(row, allowedStage1TableCols, {
          extraDerivedKeys: ["Jumlah_Coil_Table", "Jumlah_Coil_Item"],
        })
      );
    }

    // Apply ONLY explicitly provided live Data Actions from /api/data-actions or server config.
    // Strip stale non-manual *_action keys first so deleted/disabled rules take effect immediately.
    if (Array.isArray(dataActions)) {
      const manualMap = (p.manualEdits || {}) as Record<
        string,
        { oldValue?: string; newValue?: string }
      >;
      const headerFieldNames = new Set(STAGE1_FIELD_DEFS.map((f) => f.fieldName));
      const tableManualMap: Record<string, { oldValue?: string; newValue?: string }> = {};
      for (const [mk, mv] of Object.entries(manualMap)) {
        if (/^table_/i.test(mk)) {
          tableManualMap[mk.replace(/^table_/i, "")] = mv;
        } else if (!headerFieldNames.has(mk)) {
          tableManualMap[mk] = mv;
        }
      }
      fields = stripStaleActionKeys(fields, manualMap) as Record<string, string>;
      table = table.map((row: Record<string, unknown>) =>
        stripStaleActionKeys(row, tableManualMap)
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

    const rawCoords = (p.coordinates || {}) as Record<string, NormalizedBoxCoord>;
    const filteredRawCoords =
      stage1Doc && allowedStage1Fields
        ? filterStage1ObjectByWhitelist(rawCoords, allowedStage1Fields)
        : rawCoords;
    const rawTableCoords = Array.isArray(p.tableCoordinates)
      ? (p.tableCoordinates as Array<Record<string, NormalizedBoxCoord>>)
      : [];
    const filteredRawTableCoords =
      stage1Doc && allowedStage1TableCols
        ? rawTableCoords.map((rc) =>
            filterStage1ObjectByWhitelist(rc, allowedStage1TableCols)
          )
        : rawTableCoords;
    const inferredPages =
      filteredRawTableCoords.length > 0
        ? inferMultiPageCoordinates(filteredRawCoords, filteredRawTableCoords)
        : { coordinates: filteredRawCoords, tableCoordinates: filteredRawTableCoords };

    return {
      fields,
      table,
      coordinates: inferredPages.coordinates,
      tableCoordinates: inferredPages.tableCoordinates,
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
      if (docIsi.fields[actionKey] !== undefined && String(docIsi.fields[actionKey]).trim() !== "") {
        const coord = resolveFieldCoord(docIsi, actionKey, keys);
        const transVal = String(docIsi.fields[actionKey]);
        const rawOrig =
          docIsi.fields[k] !== undefined && docIsi.fields[k] !== null && String(docIsi.fields[k]).trim() !== ""
            ? String(docIsi.fields[k])
            : undefined;
        const isDataAction = rawOrig !== undefined && rawOrig !== transVal;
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
    const normActionTarget = new Set(keys.map((k) => `${k.toLowerCase().replace(/[^a-z0-9]/g, "")}action`));
    for (const [fk, fv] of Object.entries(docIsi.fields)) {
      if (!fk.toLowerCase().endsWith("_action") && !fk.toLowerCase().endsWith(" action")) continue;
      if (fv === undefined || fv === null || String(fv).trim() === "") continue;
      const normFk = fk.toLowerCase().replace(/[^a-z0-9]/g, "");
      if (normActionTarget.has(normFk)) {
        const baseKey = fk.replace(/_action$/i, "").replace(/ action$/i, "");
        const origVal = docIsi.fields[baseKey];
        const coord = resolveFieldCoord(docIsi, fk, keys);
        const transVal = String(fv);
        const rawOrig =
          origVal !== undefined && origVal !== null && String(origVal).trim() !== ""
            ? String(origVal)
            : undefined;
        const isDataAction = rawOrig !== undefined && rawOrig !== transVal;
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
      if (docIsi.fields[k] !== undefined && String(docIsi.fields[k]).trim() !== "") {
        const coord = resolveFieldCoord(docIsi, k, keys);
        return {
          value: String(docIsi.fields[k]),
          isManual: false,
          page: resolveHeaderPage(coord, pageDefault, docCode),
          bbox: normalizeBbox(coord, pageDefault, docCode),
        };
      }
    }

    // Case/separator-normalized key lookup (never modifies field value)
    const normMap: Record<string, { val: string; key: string }> = {};
    for (const [fk, fv] of Object.entries(docIsi.fields)) {
      if (fk.toLowerCase().endsWith("_action") || fk.toLowerCase().endsWith(" action")) continue;
      if (fv === undefined || fv === null || String(fv).trim() === "") continue;
      const normFk = fk.toLowerCase().replace(/[^a-z0-9]/g, "");
      if (normMap[normFk] === undefined) {
        normMap[normFk] = { val: String(fv), key: fk };
      }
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
        return String(v);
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
        return String(matchVal);
      }
    }
    return null;
  };

  return pickFromRecord(docIsi?.fields) ?? "-";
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

  const hasPlDoc = details.some((d) => normalizeDocMeta(d.fileType).code === "PL");
  const isStage1Batch = !rawPib || hasPlDoc;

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
    const parsedIsi = parseDocumentIsi(d.isi, meta.code, dataActions, {
      applyStage1Whitelist: isStage1Batch,
    });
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
      { id: "inv-1", number: "1", label: "Identitas penjual / supplier", pibKeys: ["Identitas_Penjual", "Nama_Penjual"], supportingKeys: ["Identitas_Penjual"], fieldName: "Identitas_Penjual", pibPageDefault: 1, supPageDefault: 1 },
      { id: "inv-2", number: "2", label: "Nomor invoice", pibKeys: ["No_Invoice"], supportingKeys: ["No_Invoice"], fieldName: "No_Invoice", pibPageDefault: 1, supPageDefault: 1 },
      { id: "inv-3", number: "3", label: "Tanggal invoice", pibKeys: ["Tanggal_Invoice"], supportingKeys: ["Tanggal_Invoice"], fieldName: "Tanggal_Invoice", pibPageDefault: 1, supPageDefault: 1 },
      { id: "inv-4", number: "4", label: "Valuta", pibKeys: ["Valuta"], supportingKeys: ["Mata_Uang", "Valuta"], fieldName: "Valuta", pibPageDefault: 1, supPageDefault: 1 },
      { id: "inv-5", number: "5", label: "Incoterms dan lokasi", pibKeys: ["Incoterms_Lokasi", "Incoterms", "Terms_of_Delivery", "Cara_Penyerahan"], supportingKeys: ["Incoterms_Lokasi"], fieldName: "Incoterms_Lokasi", pibPageDefault: 1, supPageDefault: 1 },
      { id: "inv-6", number: "6", label: "Jumlah coil", pibKeys: ["Jumlah_Coil"], supportingKeys: ["Jumlah_Coil"], fieldName: "Jumlah_Coil", pibPageDefault: 1, supPageDefault: 1 },
      { id: "inv-7", number: "7", label: "Berat Bersih", pibKeys: ["Berat_Bersih"], supportingKeys: ["Net_Weight"], fieldName: "Berat_Bersih", pibPageDefault: 1, supPageDefault: 1 },
      { id: "inv-8", number: "8", label: "Berat Kotor", pibKeys: ["Berat_Kotor"], supportingKeys: ["Gross_Weight"], fieldName: "Berat_Kotor", pibPageDefault: 1, supPageDefault: 1 },
      { id: "inv-9", number: "9", label: "Uraian barang", pibKeys: ["Uraian_Barang"], supportingKeys: ["Deskripsi_Barang"], fieldName: "Uraian_Barang", pibPageDefault: 2, supPageDefault: 1 },
      { id: "inv-10", number: "10", label: "Ukuran barang", pibKeys: ["Ukuran_Barang"], supportingKeys: ["Ukuran_Barang"], fieldName: "Ukuran_Barang", pibPageDefault: 2, supPageDefault: 2 },
      { id: "inv-11", number: "11", label: "Spesifikasi / grade", pibKeys: ["Spesifikasi_Grade"], supportingKeys: ["Spesifikasi"], fieldName: "Spesifikasi_Grade", pibPageDefault: 2, supPageDefault: 2 },
    ];
  } else if (code === "PL" || code.includes("PACKING")) {
    defs = [
      { id: "pl-1", number: "1", label: "Deskripsi barang", pibKeys: ["Uraian_Barang"], supportingKeys: ["Deskripsi_Barang"], fieldName: "Deskripsi_Barang", pibPageDefault: 2, supPageDefault: 1 },
      { id: "pl-2", number: "2", label: "Gross weight", pibKeys: ["Berat_Kotor"], supportingKeys: ["Gross_Weight"], fieldName: "Gross_Weight", pibPageDefault: 1, supPageDefault: 1 },
      { id: "pl-3", number: "3", label: "Identitas buyer", pibKeys: ["Pemilik_Barang", "Nama_Importir"], supportingKeys: ["Identitas_Pembeli", "Identitas_Buyer"], fieldName: "Identitas_Buyer", pibPageDefault: 1, supPageDefault: 1 },
      { id: "pl-4", number: "4", label: "Identitas supplier", pibKeys: ["Identitas_Penjual", "Nama_Penjual"], supportingKeys: ["Identitas_Penjual", "Identitas_Supplier"], fieldName: "Identitas_Supplier", pibPageDefault: 1, supPageDefault: 1 },
      { id: "pl-5", number: "5", label: "Jumlah coil", pibKeys: ["Jumlah_Coil"], supportingKeys: ["Jumlah_Coil"], fieldName: "Jumlah_Coil", pibPageDefault: 1, supPageDefault: 1 },
      { id: "pl-6", number: "6", label: "Moda", pibKeys: ["Moda", "Nama_Sarana_Pengangkut", "Nama_Sarana_Pengangkutan"], supportingKeys: ["Moda"], fieldName: "Moda", pibPageDefault: 1, supPageDefault: 1 },
      { id: "pl-7", number: "7", label: "Negara asal", pibKeys: ["Negara_Asal"], supportingKeys: ["Negara_Asal"], fieldName: "Negara_Asal", pibPageDefault: 1, supPageDefault: 1 },
      { id: "pl-8", number: "8", label: "Net weight", pibKeys: ["Berat_Bersih"], supportingKeys: ["Net_Weight"], fieldName: "Net_Weight", pibPageDefault: 1, supPageDefault: 1 },
      { id: "pl-9", number: "9", label: "No invoice", pibKeys: ["No_Invoice"], supportingKeys: ["No_Invoice"], fieldName: "No_Invoice", pibPageDefault: 1, supPageDefault: 1 },
      { id: "pl-10", number: "10", label: "Pelabuhan asal", pibKeys: ["Pelabuhan_Muat", "Pelabuhan_Asal"], supportingKeys: ["Pelabuhan_Asal"], fieldName: "Pelabuhan_Asal", pibPageDefault: 1, supPageDefault: 1 },
      { id: "pl-11", number: "11", label: "Pelabuhan tujuan", pibKeys: ["Pelabuhan_Tujuan"], supportingKeys: ["Pelabuhan_Tujuan"], fieldName: "Pelabuhan_Tujuan", pibPageDefault: 1, supPageDefault: 1 },
      { id: "pl-12", number: "12", label: "Tanggal invoice", pibKeys: ["Tanggal_Invoice"], supportingKeys: ["Tanggal_Invoice"], fieldName: "Tanggal_Invoice", pibPageDefault: 1, supPageDefault: 1 },
    ];
  } else if (code === "BL" || code.includes("LADING")) {
    defs = [
      { id: "bl-1", number: "1", label: "Identitas PENGIRIM", pibKeys: ["Identitas_Pengirim", "Nama_Pengirim"], supportingKeys: ["Shipper"], fieldName: "Identitas_Pengirim", pibPageDefault: 1, supPageDefault: 1 },
      { id: "bl-2", number: "2", label: "Pemilik Barang", pibKeys: ["Pemilik_Barang", "Nama_Importir"], supportingKeys: ["Consignee"], fieldName: "Pemilik_Barang", pibPageDefault: 1, supPageDefault: 1 },
      { id: "bl-3", number: "3", label: "Moda / nama kapal (Shipped Per)", pibKeys: ["Moda", "Nama_Sarana_Pengangkut", "Nama_Sarana_Pengangkutan"], supportingKeys: ["Vessel_Name"], fieldName: "Moda", pibPageDefault: 1, supPageDefault: 1 },
      { id: "bl-4", number: "4", label: "Pelabuhan asal (From)", pibKeys: ["Pelabuhan_Muat", "Pelabuhan_Asal"], supportingKeys: ["Pelabuhan_Asal", "Port_of_Loading"], fieldName: "Pelabuhan_Asal", pibPageDefault: 1, supPageDefault: 1 },
      { id: "bl-5", number: "5", label: "Pelabuhan tujuan (To)", pibKeys: ["Pelabuhan_Tujuan"], supportingKeys: ["Pelabuhan_Tujuan", "Port_of_Discharge"], fieldName: "Pelabuhan_Tujuan", pibPageDefault: 1, supPageDefault: 1 },
      { id: "bl-6", number: "6", label: "Nomor B/L", pibKeys: ["No_BL"], supportingKeys: ["No_BL"], fieldName: "No_BL", pibPageDefault: 1, supPageDefault: 1 },
      { id: "bl-7", number: "7", label: "Tanggal B/L", pibKeys: ["Tanggal_BL"], supportingKeys: ["Tanggal_BL"], fieldName: "Tanggal_BL", pibPageDefault: 1, supPageDefault: 1 },
    ];
  } else if (code === "AK") {
    defs = [
      { id: "ak-1", number: "1", label: "No referensi (ECO)", pibKeys: ["Electronic_Certificate_Of_Origin_ECO", "No_Referensi"], supportingKeys: ["No_Referensi"], fieldName: "No_Referensi", pibPageDefault: 1, supPageDefault: 1 },
      { id: "ak-2", number: "2", label: "Nama exporter / shipper", pibKeys: ["Identitas_Pengirim", "Nama_Pengirim"], supportingKeys: ["Nama_Exporter_Shipper"], fieldName: "Nama_Exporter_Shipper", pibPageDefault: 1, supPageDefault: 1 },
      { id: "ak-3", number: "3", label: "Nama consignee", pibKeys: ["Pemilik_Barang", "Nama_Importir"], supportingKeys: ["Nama_Consignee"], fieldName: "Nama_Consignee", pibPageDefault: 1, supPageDefault: 1 },
      { id: "ak-4", number: "4", label: "Nama vessel", pibKeys: ["Moda", "Nama_Sarana_Pengangkut", "Nama_Sarana_Pengangkutan"], supportingKeys: ["Nama_Vessel"], fieldName: "Nama_Vessel", pibPageDefault: 1, supPageDefault: 1 },
      { id: "ak-5", number: "5", label: "Nama pelabuhan bongkar", pibKeys: ["Pelabuhan_Tujuan"], supportingKeys: ["Nama_Pelabuhan_Bongkar"], fieldName: "Nama_Pelabuhan_Bongkar", pibPageDefault: 1, supPageDefault: 1 },
      { id: "ak-6", number: "6", label: "Jumlah coil", pibKeys: ["Jumlah_Coil"], supportingKeys: ["Jumlah_Coil"], fieldName: "Jumlah_Coil", pibPageDefault: 1, supPageDefault: 1 },
      { id: "ak-7", number: "7", label: "Deskripsi barang", pibKeys: ["Uraian_Barang"], supportingKeys: ["Deskripsi_Barang"], fieldName: "Deskripsi_Barang", pibPageDefault: 2, supPageDefault: 1 },
      { id: "ak-8", number: "8", label: "Tanggal keberangkatan", pibKeys: ["Tanggal_BL"], supportingKeys: ["Tanggal_Keberangkatan"], fieldName: "Tanggal_Keberangkatan", pibPageDefault: 1, supPageDefault: 1 },
      { id: "ak-9", number: "9", label: "Total gross weight", pibKeys: ["Berat_Kotor"], supportingKeys: ["Total_Gross_Weight"], fieldName: "Total_Gross_Weight", pibPageDefault: 1, supPageDefault: 1 },
    ];
  } else if (code === "WL") {
    defs = [
      { id: "wl-1", number: "1", label: "Deskripsi barang", pibKeys: ["Uraian_Barang"], supportingKeys: ["Deskripsi_Barang"], fieldName: "Deskripsi_Barang", pibPageDefault: 2, supPageDefault: 1 },
      { id: "wl-2", number: "2", label: "Jumlah coil", pibKeys: ["Jumlah_Coil"], supportingKeys: ["Jumlah_Coil"], fieldName: "Jumlah_Coil", pibPageDefault: 2, supPageDefault: 1 },
      { id: "wl-3", number: "3", label: "Net weight", pibKeys: ["Berat_Bersih"], supportingKeys: ["Net_Weight"], fieldName: "Net_Weight", pibPageDefault: 2, supPageDefault: 1 },
      { id: "wl-4", number: "4", label: "Spesifikasi grade", pibKeys: ["Spesifikasi_Grade"], supportingKeys: ["Spesifikasi"], fieldName: "Spesifikasi_Grade", pibPageDefault: 2, supPageDefault: 1 },
    ];
  } else if (code === "MS") {
    defs = [
      { id: "ms-1", number: "1", label: "Deskripsi barang", pibKeys: ["Uraian_Barang"], supportingKeys: ["Deskripsi_Barang"], fieldName: "Deskripsi_Barang", pibPageDefault: 2, supPageDefault: 1 },
      { id: "ms-2", number: "2", label: "Jumlah berat material", pibKeys: ["Berat_Bersih"], supportingKeys: ["Jumlah_Berat_Material"], fieldName: "Jumlah_Berat_Material", pibPageDefault: 2, supPageDefault: 1 },
      { id: "ms-3", number: "3", label: "Nama supplier", pibKeys: ["Identitas_Pengirim", "Nama_Pengirim"], supportingKeys: ["Nama_Supplier", "Nama_Produsen"], fieldName: "Nama_Supplier", pibPageDefault: 1, supPageDefault: 1 },
      { id: "ms-4", number: "4", label: "Spek material", pibKeys: ["Spesifikasi_Grade"], supportingKeys: ["Spek_Material"], fieldName: "Spek_Material", pibPageDefault: 2, supPageDefault: 1 },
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

/**
 * Checks whether a raw search query explicitly asks for a comparison status
 * (`match`, `mismatch`, `info`), avoiding accidental substring overlaps
 * (e.g. "match" matching "mismatch").
 */
export function matchesStage1StatusKeyword(
  status: FieldMatchStatus,
  rawQuery: string
): boolean {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return false;
  if (q === "match" || q === "cocok" || q === "sesuai") {
    return status === "MATCH";
  }
  if (q === "mismatch" || q === "beda" || q === "tidak cocok" || q === "selisih") {
    return status === "MISMATCH";
  }
  if (q === "info" || q === "netral" || q === "neutral") {
    return status === "NEUTRAL";
  }
  return false;
}

/**
 * Matches a Stage 1 Header field row across status keywords, field labels/keys,
 * all 3 document cell values & original OCR values, Kamus/Data Action metadata,
 * Kuncian value, and saved verification notes.
 */
export function matchesStage1HeaderSearch(
  row: Stage1AlignedRowModel,
  rawQuery: string,
  kuncianValue?: string
): boolean {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return true;
  if (matchesStage1StatusKeyword(row.status, q)) return true;

  const metaValues = [
    row.label,
    row.fieldName,
    row.number,
    row.matchReason,
    row.kamusReason,
    row.manualConfirmedBy,
    kuncianValue,
    row.isManualConfirmed ? "manual dikonfirmasi setujui" : "",
    row.kamusReason ? "kamus ekuivalensi" : "",
    ...(row.manualNotes || []).flatMap((n) => [n.text, n.author]),
  ];
  if (metaValues.some((v) => v && v.toLowerCase().includes(q))) {
    return true;
  }

  return STAGE1_DOC_ORDER.some((docCode) => {
    const c = row.cells[docCode];
    return [
      c.value,
      c.originalValue,
      c.isManual ? "edit manual" : "",
      c.isDataAction ? "data action" : "",
    ].some((v) => v && v.toLowerCase().includes(q));
  });
}

export function isStage1CellValuePresent(val?: string | null): boolean {
  if (!val) return false;
  const trimmed = String(val).trim();
  return (
    trimmed !== "" &&
    trimmed !== "-" &&
    trimmed !== "Tidak ada di dokumen ini" &&
    trimmed !== "Tidak ada di tabel ini" &&
    trimmed !== "Dokumen belum diunggah" &&
    trimmed !== "Memproses OCR..."
  );
}

/**
 * Determines the comparison status ("MATCH" | "MISMATCH" | "NEUTRAL") for an
 * individual document sub-card (Invoice, PL, or BL) inside a Stage 1 Header field.
 *
 * - Before a user picks a Kuncian (`kuncianSourceDoc` unset): when 2 of 3 documents agree
 *   and 1 disagrees, the matching pair returns "MATCH" (green) while the differing doc returns
 *   "MISMATCH" (red). When all 3 differ, all 3 return "MISMATCH".
 * - When a user selects a Kuncian (`kuncianSourceDoc` set, e.g. C) on a MISMATCH field:
 *   the chosen Kuncian C (and any doc equivalent to C) turns "MATCH" (green), while all other
 *   docs that differ from C (even if A == B) turn "MISMATCH" (red).
 */
export function getStage1CellComparisonStatus(
  row: Pick<
    Stage1AlignedRowModel,
    | "fieldName"
    | "isComparable"
    | "status"
    | "isManualConfirmed"
    | "disagreeingDocs"
    | "optionalDocs"
  > & {
    cells?: Stage1AlignedRowModel["cells"];
    applicableDocs?: Stage1AlignedRowModel["applicableDocs"];
  },
  cell: Pick<Stage1CellData, "applicable" | "docPresent" | "docCode" | "value">,
  kuncianSourceDoc?: Stage1DocCode | null,
  equivalencyGroups: DbEquivalencyGroup[] = []
): FieldMatchStatus {
  if (!cell.applicable || row.status === "NEUTRAL") {
    return "NEUTRAL";
  }

  const hasValue = isStage1CellValuePresent(cell.value);
  const isOptionalEmpty = Boolean(row.optionalDocs?.includes(cell.docCode)) && !hasValue;
  const isAllDocsOptional = Boolean(
    row.optionalDocs &&
      row.applicableDocs &&
      row.applicableDocs.length > 0 &&
      row.optionalDocs.length === row.applicableDocs.length
  );

  if (row.isManualConfirmed || row.status === "MATCH") {
    if (isOptionalEmpty || !cell.docPresent) return "NEUTRAL";
    return "MATCH";
  }

  if (!row.isComparable) {
    if (row.disagreeingDocs?.includes(cell.docCode)) return "MISMATCH";
    return cell.docPresent && hasValue ? "MATCH" : "NEUTRAL";
  }

  // Kuncian-anchored comparison when user has explicitly chosen a Kuncian document
  if (kuncianSourceDoc && row.cells) {
    const kuncianCell = row.cells[kuncianSourceDoc];
    if (kuncianCell?.applicable && kuncianCell.docPresent && isStage1CellValuePresent(kuncianCell.value)) {
      if (cell.docCode === kuncianSourceDoc) {
        return "MATCH";
      }
      if (isOptionalEmpty && !isAllDocsOptional) {
        return "NEUTRAL";
      }
      if (!cell.docPresent || !hasValue) {
        return "MISMATCH";
      }
      const fieldDef: Stage1FieldDef =
        STAGE1_FIELD_DEFS.find((d) => d.fieldName === row.fieldName) || {
          fieldName: row.fieldName || "",
          label: row.fieldName || "",
          docs: [...STAGE1_DOC_ORDER],
          aliases: [],
        };
      const pairRes = checkStage1FieldMatch(
        cell.value,
        kuncianCell.value,
        fieldDef,
        equivalencyGroups
      );
      return pairRes.status === "MATCH" ? "MATCH" : "MISMATCH";
    }
  }

  if (row.disagreeingDocs?.includes(cell.docCode)) {
    return "MISMATCH";
  }
  if (cell.docPresent && hasValue) {
    return "MATCH";
  }
  return "NEUTRAL";
}

/**
 * Returns the explanation text displayed below a Stage 1 Header field card,
 * reflecting the user-selected Kuncian document when active on a MISMATCH field.
 */
export function getStage1KuncianExplanation(
  row: Pick<
    Stage1AlignedRowModel,
    | "fieldName"
    | "isComparable"
    | "status"
    | "isManualConfirmed"
    | "disagreeingDocs"
    | "optionalDocs"
    | "matchReason"
    | "kamusReason"
    | "cells"
  > & {
    applicableDocs?: Stage1AlignedRowModel["applicableDocs"];
  },
  kuncianSourceDoc?: Stage1DocCode | null,
  equivalencyGroups: DbEquivalencyGroup[] = []
): string | undefined {
  if (!kuncianSourceDoc || row.status !== "MISMATCH" || row.isManualConfirmed || !row.isComparable) {
    return row.matchReason;
  }
  const kuncianCell = row.cells[kuncianSourceDoc];
  if (!kuncianCell?.applicable || !kuncianCell.docPresent || !isStage1CellValuePresent(kuncianCell.value)) {
    return row.matchReason;
  }

  const differingLabels: string[] = [];
  const matchingLabels: string[] = [];
  for (const code of STAGE1_DOC_ORDER) {
    const c = row.cells[code];
    if (!c.applicable || !c.docPresent) continue;
    if (code === kuncianSourceDoc) continue;
    const st = getStage1CellComparisonStatus(row, c, kuncianSourceDoc, equivalencyGroups);
    if (st === "MISMATCH") {
      differingLabels.push(c.docLabel);
    } else if (st === "MATCH") {
      matchingLabels.push(c.docLabel);
    }
  }

  if (differingLabels.length === 0) {
    return row.matchReason;
  }
  const kLabel = STAGE1_DOC_LABELS[kuncianSourceDoc];
  const matchSuffix = matchingLabels.length > 0 ? ` (${matchingLabels.join(", ")} sesuai)` : "";
  return `Patokan Kuncian ${kLabel}: ${differingLabels.join(", ")} berbeda${matchSuffix}`;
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
  const extractedRaw = extractFieldValue(docIsi, aliases, 1, docCode);
  const manualEditEntry = docIsi.manualEdits?.[defFieldName];
  const extracted =
    !extractedRaw.isManual && manualEditEntry?.newValue !== undefined
      ? {
          ...extractedRaw,
          value: String(manualEditEntry.newValue),
          originalValue:
            manualEditEntry.oldValue !== undefined
              ? String(manualEditEntry.oldValue)
              : extractedRaw.originalValue,
          isManual: true,
        }
      : extractedRaw;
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

export function checkStage1FieldMatch(
  v1: string,
  v2: string,
  def: Stage1FieldDef,
  equivalencyGroups: DbEquivalencyGroup[] = []
): { status: FieldMatchStatus; reason?: string } {
  const isV1Empty = !v1 || v1 === "-" || v1 === "Tidak ada di dokumen ini" || !v1.trim();
  const isV2Empty = !v2 || v2 === "-" || v2 === "Tidak ada di dokumen ini" || !v2.trim();

  if (isV1Empty && isV2Empty) {
    return { status: "NEUTRAL", reason: undefined };
  }
  if (isV1Empty || isV2Empty) {
    return { status: "MISMATCH", reason: "Field tidak ditemukan di salah satu dokumen" };
  }

  // Exact match or UI Kamus Ekuivalensi lookup only (no implicit unit/date/OCR auto-rewrites)
  const directOrKamus = isEquivalentMatch(v1, v2, def.fieldName, equivalencyGroups);
  if (directOrKamus.isMatch) {
    return {
      status: "MATCH",
      reason: directOrKamus.reason ? `(${directOrKamus.reason})` : undefined,
    };
  }

  return { status: "MISMATCH", reason: undefined };
}

function findDisagreeingStage1Docs(
  row: Stage1AlignedRowModel,
  def: Stage1FieldDef,
  equivalencyGroups: DbEquivalencyGroup[]
): Set<Stage1DocCode> {
  const result = new Set<Stage1DocCode>();
  if (row.status !== "MISMATCH") return result;

  if (!row.isComparable) {
    for (const c of def.docs) {
      const cell = row.cells[c];
      if (cell.applicable && cell.docPresent && !isStage1CellValuePresent(cell.value)) {
        result.add(c);
      }
    }
    return result;
  }

  const isAllDocsOptional =
    def.docs.length > 1 && def.docs.every((d) => isStage1DocOptional(def, d));
  const pCells = STAGE1_DOC_ORDER.map((c) => row.cells[c]).filter(
    (c) =>
      c.applicable &&
      c.docPresent &&
      (isAllDocsOptional ||
        isStage1CellValuePresent(c.value) ||
        !isStage1DocOptional(def, c.docCode))
  );
  if (pCells.length < 2) return result;

  const populatedCount = pCells.filter((c) => isStage1CellValuePresent(c.value)).length;
  if (populatedCount === 1) {
    // When only 1 doc has a value and another is missing ("-"), highlight the missing doc(s) as red
    for (const c of pCells) {
      if (!isStage1CellValuePresent(c.value)) {
        result.add(c.docCode);
      }
    }
    return result;
  }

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

    const allDocsOptional =
      def.docs.length > 1 && def.docs.every((d) => isStage1DocOptional(def, d));
    const participatingCells = STAGE1_DOC_ORDER.map((c) => cells[c]).filter(
      (c) => c.applicable && c.docPresent
    );
    const activeCompareCells = allDocsOptional
      ? participatingCells
      : participatingCells.filter(
          (c) => isStage1CellValuePresent(c.value) || !isStage1DocOptional(def, c.docCode)
        );
    const skippedOptionalLabels = allDocsOptional
      ? []
      : participatingCells
          .filter((c) => isStage1DocOptional(def, c.docCode) && !isStage1CellValuePresent(c.value))
          .map((c) => c.docLabel);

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

    const isComparable = activeCompareCells.length >= 2;
    let status: FieldMatchStatus = "NEUTRAL";
    let matchReason: string | undefined;
    let kamusReason: string | undefined;

    if (def.docs.length === 1) {
      const singleDoc = def.docs[0]!;
      const singleCell = cells[singleDoc];
      const isOptSingle = isStage1DocOptional(def, singleDoc);
      if (!singleCell.docPresent) {
        status = "NEUTRAL";
        matchReason = `Menunggu dokumen ${STAGE1_DOC_LABELS[singleDoc]} diunggah`;
      } else if (isStage1CellValuePresent(singleCell.value)) {
        status = "MATCH";
        matchReason = `Sesuai — hanya ada di ${STAGE1_DOC_LABELS[singleDoc]} (tanpa pembanding)`;
      } else if (isManualConfirmed) {
        status = "MATCH";
        matchReason = "Dikonfirmasi manual (Batch ini)";
      } else if (isOptSingle) {
        status = "MATCH";
        matchReason = `Opsional ${STAGE1_DOC_LABELS[singleDoc]} (kosong — tanpa pembanding)`;
      } else {
        status = "MISMATCH";
        matchReason = `Nilai tidak ditemukan di ${STAGE1_DOC_LABELS[singleDoc]}`;
      }
    } else if (!isComparable) {
      status = "NEUTRAL";
      if (participatingCells.length === 0) {
        matchReason = "Dokumen belum diunggah";
      } else if (skippedOptionalLabels.length > 0) {
        const populatedCount = activeCompareCells.filter((c) => isStage1CellValuePresent(c.value)).length;
        matchReason =
          populatedCount === 0
            ? "Field belum terisi di dokumen yang dibandingkan"
            : `Opsional supplier tertentu (${skippedOptionalLabels.join(", ")} tidak mencantumkan)`;
      } else {
        matchReason = "Menunggu dokumen pembanding diunggah";
      }
    } else {
      const presentCells = activeCompareCells.filter((c) => isStage1CellValuePresent(c.value));
      const missingCells = activeCompareCells.filter((c) => !isStage1CellValuePresent(c.value));

      let allPairsMatch = true;
      const kamusReasons: string[] = [];
      for (let i = 0; i < presentCells.length; i++) {
        for (let j = i + 1; j < presentCells.length; j++) {
          const pairRes = checkStage1FieldMatch(
            presentCells[i]!.value,
            presentCells[j]!.value,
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
      if (kamusReasons[0]) {
        kamusReason = kamusReasons[0];
      }

      if (presentCells.length === 0) {
        if (allDocsOptional) {
          status = "MATCH";
          matchReason = "Opsional kosong di seluruh dokumen (tanpa pembanding)";
        } else {
          status = "MISMATCH";
          matchReason = `Nilai wajib tidak ditemukan di ${activeCompareCells.map((c) => c.docLabel).join(", ")}`;
        }
      } else if (missingCells.length > 0) {
        status = "MISMATCH";
        const missingNames = missingCells.map((c) => c.docLabel).join(", ");
        if (presentCells.length >= 2 && allPairsMatch) {
          matchReason = `Nilai tidak ditemukan di ${missingNames} (${presentCells.map((c) => c.docLabel).join(" & ")} sesuai)`;
        } else {
          matchReason = `Nilai tidak ditemukan di ${missingNames}`;
        }
      } else {
        if (allPairsMatch) {
          status = "MATCH";
          if (kamusReason) {
            matchReason = kamusReason;
          } else if (skippedOptionalLabels.length > 0) {
            matchReason = `Sesuai antara ${activeCompareCells.map((c) => c.docLabel).join(", ")} (${skippedOptionalLabels.join(", ")} opsional kosong)`;
          } else {
            matchReason = "Sesuai antar dokumen Stage 1";
          }
        } else {
          status = "MISMATCH";
          matchReason = `Nilai berbeda antara ${activeCompareCells.map((c) => c.docLabel).join(", ")}`;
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
        new Set(activeCompareCells.map((c) => c.value).filter((v) => isStage1CellValuePresent(v)))
      );
      const canonicalMatch = /"([^"]+)"/.exec(kamusReason);
      rowHistory.unshift({
        id: `kamus-stage1-${def.fieldName}`,
        category: "KAMUS",
        categoryLabel: "Kamus Ekuivalensi",
        docType: activeCompareCells.map((c) => c.docCode).join("/"),
        fieldName: def.fieldName,
        fieldLabel: def.label,
        oldValue: distinctVals.join("  <->  "),
        newValue: canonicalMatch?.[1] ? `Setara: ${canonicalMatch[1]}` : "Setara (Kamus)",
        notes: kamusReason,
        actor: "Sistem (Kamus)",
      });
    }

    const preliminaryRow: Stage1AlignedRowModel = {
      id: rowId,
      number: String(idx + 1),
      label: def.label,
      fieldName: def.fieldName,
      kuncianKey: def.fieldName,
      rowType: "FIELD",
      applicableDocs: [...def.docs],
      optionalDocs: def.optionalDocs ? [...def.optionalDocs] : undefined,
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

    const disagreeingDocs =
      status === "MISMATCH"
        ? Array.from(findDisagreeingStage1Docs(preliminaryRow, def, equivalencyGroups))
        : undefined;

    if (
      isComparable &&
      status === "MISMATCH" &&
      !isManualConfirmed &&
      disagreeingDocs &&
      disagreeingDocs.length > 0 &&
      disagreeingDocs.length < activeCompareCells.length
    ) {
      const disagreeSet = new Set<Stage1DocCode>(disagreeingDocs);
      const differingCells = activeCompareCells.filter((c) => disagreeSet.has(c.docCode));
      const agreeingCells = activeCompareCells.filter((c) => !disagreeSet.has(c.docCode));
      if (agreeingCells.length >= 2 && differingCells.length > 0) {
        const agreeingLabel = agreeingCells.map((c) => c.docLabel).join(" & ");
        const differingLabel = differingCells.map((c) => c.docLabel).join(", ");
        const allDifferingMissing = differingCells.every(
          (c) => !isStage1CellValuePresent(c.value)
        );
        const kamusSuffix = kamusReason ? ` • ${kamusReason}` : "";
        preliminaryRow.matchReason = allDifferingMissing
          ? `Nilai tidak ditemukan di ${differingLabel} (${agreeingLabel} sesuai${kamusSuffix})`
          : `${differingLabel} berbeda (${agreeingLabel} sesuai${kamusSuffix})`;
      }
    }

    return {
      ...preliminaryRow,
      disagreeingDocs,
    };
  });
}

function pickRowCellVal(
  row: Record<string, unknown> | undefined,
  keys: string[],
  manualAliasKeys?: string[]
): { val: string; raw: string; isManual: boolean; isDataAction: boolean } {
  if (!row) return { val: "-", raw: "-", isManual: false, isDataAction: false };
  const normKey = (k: string) => k.toLowerCase().replace(/[^a-z0-9]/g, "");
  const isAct = (k: string) => k.toLowerCase().endsWith("_action") || k.toLowerCase().endsWith(" action");
  const isMan = (k: string) => k.toLowerCase().endsWith("_manual") || k.toLowerCase().endsWith(" manual");
  const isDerivedKey = (k: string) => isAct(k) || isMan(k);

  let rawFound = "";
  for (const k of keys) {
    const v = row[k];
    if (v !== undefined && v !== null && String(v).trim() !== "") {
      rawFound = String(v);
      break;
    }
  }
  if (!rawFound) {
    const map: Record<string, string> = {};
    for (const [rk, rv] of Object.entries(row)) {
      if (isDerivedKey(rk) || rv === undefined || rv === null || String(rv).trim() === "") continue;
      const nk = normKey(rk);
      if (map[nk] === undefined) map[nk] = String(rv);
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
      actFound = String(v);
      break;
    }
  }
  if (!actFound) {
    const actMap: Record<string, string> = {};
    for (const [rk, rv] of Object.entries(row)) {
      if (!isAct(rk) || rv === undefined || rv === null || String(rv).trim() === "") continue;
      const nk = normKey(rk.replace(/_action$/i, "").replace(/ action$/i, ""));
      if (actMap[nk] === undefined) actMap[nk] = String(rv);
    }
    for (const k of keys) {
      const m = actMap[normKey(k)];
      if (m) {
        actFound = m;
        break;
      }
    }
  }

  const manLookupKeys = manualAliasKeys && manualAliasKeys.length > 0 ? manualAliasKeys : keys;
  let manFound = "";
  for (const k of manLookupKeys) {
    const v = row[`${k}_manual`];
    if (v !== undefined && v !== null && String(v).trim() !== "") {
      manFound = String(v);
      break;
    }
  }
  if (!manFound) {
    const manMap: Record<string, string> = {};
    for (const [rk, rv] of Object.entries(row)) {
      if (!isMan(rk) || rv === undefined || rv === null || String(rv).trim() === "") continue;
      const nk = normKey(rk.replace(/_manual$/i, "").replace(/ manual$/i, ""));
      if (manMap[nk] === undefined) manMap[nk] = String(rv);
    }
    for (const k of manLookupKeys) {
      const m = manMap[normKey(k)];
      if (m) {
        manFound = m;
        break;
      }
    }
  }

  const isManual = Boolean(manFound);
  const isDataAction = !isManual && Boolean(actFound && actFound !== rawFound);
  const finalVal = manFound || actFound || rawFound;
  return {
    val: finalVal || "-",
    raw: rawFound || "-",
    isManual,
    isDataAction,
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
  const emptyCell = { val: "-", raw: "-", isManual: false, isDataAction: false };

  return tableRows.map((row, idx) => {
    const kom = pickRowCellVal(row, ["Nama_Komoditi"]);
    const spec = docCode !== "BL" ? pickRowCellVal(row, ["Spesifikasi"]) : emptyCell;
    const size = docCode !== "BL" ? pickRowCellVal(row, ["Ukuran_Barang"]) : emptyCell;
    // Strict per-doc key mapping: Invoice & Packing List read Jumlah_Coil_Item; B/L reads Jumlah_Coil_Table
    const coil =
      docCode === "BL"
        ? pickRowCellVal(row, ["Jumlah_Coil_Table"])
        : pickRowCellVal(row, ["Jumlah_Coil_Item"], ["Jumlah_Coil_Table", "Jumlah_Coil_Item"]);
    const nw = pickRowCellVal(row, ["Net_Weight"]);
    const gw = pickRowCellVal(row, ["Gross_Weight"]);
    const unitPrice = docCode === "Invoice" ? pickRowCellVal(row, ["Harga_Satuan"]) : emptyCell;
    const amount = docCode === "Invoice" ? pickRowCellVal(row, ["Nilai_Barang"]) : emptyCell;
    const loc = buildTightItemRowBbox(coordsList[idx], docCode);

    const values: Stage1ItemCellValues = {
      namaKomoditi: kom.val,
      spesifikasi: spec.val,
      ukuranBarang: size.val,
      jumlahCoil: coil.val,
      netWeight: nw.val,
      grossWeight: gw.val,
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
      ...(unitPrice.raw !== "-" ? { hargaSatuan: unitPrice.raw } : {}),
      ...(amount.raw !== "-" ? { nilaiBarang: amount.raw } : {}),
    };
    const manualFields: Record<string, boolean> = {};
    const dataActionFields: Record<string, boolean> = {};
    const fieldFlags: Array<[string, { isManual: boolean; isDataAction: boolean }]> = [
      ["Nama_Komoditi", kom],
      ["Spesifikasi", spec],
      ["Ukuran_Barang", size],
      ["Jumlah_Coil_Table", coil],
      ["Net_Weight", nw],
      ["Gross_Weight", gw],
      ["Harga_Satuan", unitPrice],
      ["Nilai_Barang", amount],
    ];
    for (const [fk, cell] of fieldFlags) {
      if (cell.isManual) manualFields[fk] = true;
      if (cell.isDataAction) dataActionFields[fk] = true;
    }
    return {
      present: true,
      detailId: doc.id,
      rowIndex: idx,
      page: loc.page,
      bbox: loc.bbox,
      values,
      rawValues,
      ...(Object.keys(manualFields).length > 0 ? { manualFields } : {}),
      ...(Object.keys(dataActionFields).length > 0 ? { dataActionFields } : {}),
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

function isItemCellEmpty(val?: string | null): boolean {
  return !val || val === "-" || !String(val).trim();
}

function extractKamusReason(reason?: string): string | undefined {
  if (!reason || !reason.toLowerCase().includes("kamus")) return undefined;
  return reason.replace(/^\(|\)$/g, "").trim() || undefined;
}

function evaluateItemCellMatch(
  a: string | undefined,
  b: string | undefined,
  fieldName: string,
  equivalencyGroups: DbEquivalencyGroup[]
): { isMismatch: boolean; kamusReason?: string } {
  const emptyA = isItemCellEmpty(a);
  const emptyB = isItemCellEmpty(b);
  if (emptyA && emptyB) return { isMismatch: false };
  if (emptyA || emptyB) return { isMismatch: true };
  const eq = isEquivalentMatch(a, b, fieldName, equivalencyGroups);
  if (!eq.isMatch) return { isMismatch: true };
  return { isMismatch: false, kamusReason: extractKamusReason(eq.reason) };
}

function isItemCellMismatch(
  a: string | undefined,
  b: string | undefined,
  fieldName: string,
  equivalencyGroups: DbEquivalencyGroup[]
): boolean {
  return evaluateItemCellMatch(a, b, fieldName, equivalencyGroups).isMismatch;
}

function parseStrictNumericParts(raw?: string | null): { scaled: bigint; scale: number } | null {
  if (!raw) return null;
  const s = String(raw);
  if (!/^-?\d+(?:\.\d+)?$/.test(s)) return null;
  const neg = s.startsWith("-");
  const unsigned = neg ? s.slice(1) : s;
  const dotIdx = unsigned.indexOf(".");
  const intPart = dotIdx === -1 ? unsigned : unsigned.slice(0, dotIdx);
  const fracPart = dotIdx === -1 ? "" : unsigned.slice(dotIdx + 1);
  const scale = fracPart.length;
  const digits = BigInt(`${intPart}${fracPart}`);
  return { scaled: neg ? -digits : digits, scale };
}

function sumStage1NumericStrings(
  values: string[],
  colLabel: string
): { sum: string | null; invalidReason?: string } {
  if (values.length === 0) {
    return { sum: null, invalidReason: `${colLabel}: tidak ada baris sumber` };
  }
  const parsed: Array<{ scaled: bigint; scale: number }> = [];
  let maxScale = 0;
  for (let i = 0; i < values.length; i++) {
    const raw = values[i] ?? "";
    if (isItemCellEmpty(raw)) {
      return { sum: null, invalidReason: `${colLabel}: baris #${i + 1} kosong` };
    }
    const p = parseStrictNumericParts(raw);
    if (!p) {
      return {
        sum: null,
        invalidReason: `${colLabel}: baris #${i + 1} ("${raw}") belum angka murni (bersihkan via Data Action)`,
      };
    }
    if (p.scale > maxScale) maxScale = p.scale;
    parsed.push(p);
  }

  let total = BigInt(0);
  const ten = BigInt(10);
  for (const p of parsed) {
    const factor = ten ** BigInt(maxScale - p.scale);
    total += p.scaled * factor;
  }

  const neg = total < BigInt(0);
  const absTotal = neg ? -total : total;
  if (maxScale === 0) {
    return { sum: `${neg ? "-" : ""}${absTotal.toString()}` };
  }
  const padded = absTotal.toString().padStart(maxScale + 1, "0");
  const intStr = padded.slice(0, -maxScale);
  const fracStr = padded.slice(-maxScale);
  return { sum: `${neg ? "-" : ""}${intStr}.${fracStr}` };
}

function evaluateStage1SummaryKomoditi(
  uniqueKoms: string[],
  blKomRaw: string,
  equivalencyGroups: DbEquivalencyGroup[]
): { isMatch: boolean; kamusReason?: string } {
  if (uniqueKoms.length === 0 || isItemCellEmpty(blKomRaw)) {
    return { isMatch: false };
  }
  const joined = uniqueKoms.join("\n");
  const joinedMatch = isEquivalentMatch(joined, blKomRaw, "Nama_Komoditi", equivalencyGroups);
  if (joinedMatch.isMatch) {
    return { isMatch: true, kamusReason: extractKamusReason(joinedMatch.reason) };
  }
  const blLines = blKomRaw.split(/\r?\n/).filter((l) => l.length > 0 && l.trim() !== "");
  if (blLines.length !== uniqueKoms.length) return { isMatch: false };
  const usedBlLines = new Set<number>();
  let kamusReason: string | undefined;
  for (const k of uniqueKoms) {
    let matchedReason: string | undefined;
    const matchIdx = blLines.findIndex((line, idx) => {
      if (usedBlLines.has(idx)) return false;
      const res = isEquivalentMatch(k, line, "Nama_Komoditi", equivalencyGroups);
      if (res.isMatch) {
        matchedReason = extractKamusReason(res.reason);
        return true;
      }
      return false;
    });
    if (matchIdx === -1) return { isMatch: false };
    if (!kamusReason && matchedReason) kamusReason = matchedReason;
    usedBlLines.add(matchIdx);
  }
  return { isMatch: true, kamusReason };
}

function buildStage1TableColumnBbox(
  coordsList: Array<Record<string, { xmin?: number; ymin?: number; xmax?: number; ymax?: number; page?: number }>>,
  colName: string,
  docCode: Stage1DocCode
): { page?: number; bbox?: NormalizedBbox } {
  const normTarget = colName.toLowerCase().replace(/[^a-z0-9]/g, "");
  const boxes: NormalizedBbox[] = [];
  for (const rowCoord of coordsList) {
    if (!rowCoord || typeof rowCoord !== "object") continue;
    let rawC = rowCoord[colName] || rowCoord[`${colName}_action`];
    if (!rawC) {
      for (const [ck, cv] of Object.entries(rowCoord)) {
        const nk = ck.replace(/_action$/i, "").toLowerCase().replace(/[^a-z0-9]/g, "");
        if (nk === normTarget && cv) {
          rawC = cv;
          break;
        }
      }
    }
    if (!rawC) continue;
    const nb = normalizeBbox(rawC, 1, docCode);
    if (nb) boxes.push(nb);
  }
  if (boxes.length === 0) return {};
  const firstPage = boxes[0]!.page;
  const pageBoxes = boxes.filter((b) => b.page === firstPage);
  const minX = Math.min(...pageBoxes.map((b) => b.x));
  const minY = Math.min(...pageBoxes.map((b) => b.y));
  const maxX = Math.max(...pageBoxes.map((b) => b.x + b.width));
  const maxY = Math.max(...pageBoxes.map((b) => b.y + b.height));
  return {
    page: firstPage,
    bbox: {
      page: firstPage,
      x: Number(minX.toFixed(2)),
      y: Number(minY.toFixed(2)),
      width: Number(Math.max(0.5, maxX - minX).toFixed(2)),
      height: Number(Math.max(0.3, maxY - minY).toFixed(2)),
    },
  };
}

/**
 * Aligns and compares Invoice, Packing List, and B/L line items strictly using exact values and UI rules.
 * When B/L contains summary/grouped table row(s) fewer than Invoice/PL rows (e.g. 1 total row vs 37 coils),
 * compares Invoice vs PL per row and compares B/L against the aggregated Invoice/PL totals (`blSummaryRows`).
 */
export function buildStage1ItemComparison(
  batchModel: BatchComparisonModel,
  equivalencyGroups: DbEquivalencyGroup[] = [],
  dataActions?: WorkflowStep[]
): {
  itemRows: Stage1AlignedItemRowModel[];
  blSummaryRows: Stage1BlSummaryRowModel[];
  tableColumnSummaries: Stage1TableColumnSummaryModel[];
  tableRows: Stage1AlignedRowModel[];
} {
  const docByCode = resolveStage1Docs(batchModel);
  const invSides = extractStage1DocItemSides(docByCode.Invoice, "Invoice");
  const plSides = extractStage1DocItemSides(docByCode.PL, "PL");
  const blSides = extractStage1DocItemSides(docByCode.BL, "BL");

  const invIsi = docByCode.Invoice?.rawIsi as ParsedIsi | undefined;
  const plIsi = docByCode.PL?.rawIsi as ParsedIsi | undefined;
  const blIsi = docByCode.BL?.rawIsi as ParsedIsi | undefined;

  const hasAnyTableRows = invSides.length > 0 || plSides.length > 0 || blSides.length > 0;

  const pairs: Array<{ inv: Stage1ItemDocSide; pl: Stage1ItemDocSide; bl: Stage1ItemDocSide }> = [];
  const usedInv = new Set<number>();
  const usedPl = new Set<number>();

  // 1a. Exact / Kamus score-based pairing between Invoice and Packing List rows
  const candidates: Array<{ invIdx: number; plIdx: number; score: number }> = [];
  for (let i = 0; i < invSides.length; i++) {
    const iv = invSides[i]!.values;
    for (let j = 0; j < plSides.length; j++) {
      const pv = plSides[j]!.values;
      let score = 0;
      if (!isItemCellEmpty(iv.ukuranBarang) && !isItemCellEmpty(pv.ukuranBarang) && isEquivalentMatch(iv.ukuranBarang, pv.ukuranBarang, "Ukuran_Barang", equivalencyGroups).isMatch) score += 100;
      if (!isItemCellEmpty(iv.spesifikasi) && !isItemCellEmpty(pv.spesifikasi) && isEquivalentMatch(iv.spesifikasi, pv.spesifikasi, "Spesifikasi", equivalencyGroups).isMatch) score += 40;
      if (!isItemCellEmpty(iv.netWeight) && !isItemCellEmpty(pv.netWeight) && isEquivalentMatch(iv.netWeight, pv.netWeight, "Net_Weight", equivalencyGroups).isMatch) score += 30;
      if (!isItemCellEmpty(iv.jumlahCoil) && !isItemCellEmpty(pv.jumlahCoil) && isEquivalentMatch(iv.jumlahCoil, pv.jumlahCoil, "Jumlah_Coil_Table", equivalencyGroups).isMatch) score += 20;
      if (!isItemCellEmpty(iv.grossWeight) && !isItemCellEmpty(pv.grossWeight) && isEquivalentMatch(iv.grossWeight, pv.grossWeight, "Gross_Weight", equivalencyGroups).isMatch) score += 10;
      if (!isItemCellEmpty(iv.namaKomoditi) && !isItemCellEmpty(pv.namaKomoditi) && isEquivalentMatch(iv.namaKomoditi, pv.namaKomoditi, "Nama_Komoditi", equivalencyGroups).isMatch) score += 15;
      if (score > 0) {
        candidates.push({ invIdx: i, plIdx: j, score: score - Math.abs(i - j) * 0.01 });
      }
    }
  }
  candidates.sort((a, b) => b.score - a.score);

  const matchedInvToPl = new Map<number, number>();
  for (const cand of candidates) {
    if (matchedInvToPl.has(cand.invIdx) || usedPl.has(cand.plIdx)) continue;
    matchedInvToPl.set(cand.invIdx, cand.plIdx);
    usedInv.add(cand.invIdx);
    usedPl.add(cand.plIdx);
  }

  // 1b. Pair remaining unmatched Invoice and PL rows positionally by order so format differences compare side-by-side
  const remInv = invSides.map((_, idx) => idx).filter((idx) => !usedInv.has(idx));
  const remPl = plSides.map((_, idx) => idx).filter((idx) => !usedPl.has(idx));
  const positionalCount = Math.min(remInv.length, remPl.length);
  for (let k = 0; k < positionalCount; k++) {
    matchedInvToPl.set(remInv[k]!, remPl[k]!);
    usedInv.add(remInv[k]!);
    usedPl.add(remPl[k]!);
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

  // 2. Always track B/L table presence honestly; use Summary/Aggregate mode whenever B/L has fewer rows than Inv/PL (including 0)
  const blDocReady = Boolean(docByCode.BL && docByCode.BL.id > 0 && !docByCode.BL.ocrPending);
  const blApplicable = blDocReady || blSides.length > 0;
  const hasBlTable = blSides.length > 0;
  const invPlPairCount = pairs.length;
  const useBlSummaryMode = blApplicable && invPlPairCount > blSides.length;

  // Document-level presence for supplier-optional Table columns (`SUPPLIER TERTENTU`)
  const invHasGrossWeightCol = invSides.some((s) => !isItemCellEmpty(s.values.grossWeight));
  const blHasNetWeightCol = blSides.some((s) => !isItemCellEmpty(s.values.netWeight));

  if (hasBlTable && !useBlSummaryMode) {
    const usedBl = new Set<number>();
    const assignedPairsForBl = new Set<number>();
    const blCandidates: Array<{ pairIdx: number; blIdx: number; score: number }> = [];

    for (let pIdx = 0; pIdx < pairs.length; pIdx++) {
      const iv = pairs[pIdx]!.inv.values;
      const pv = pairs[pIdx]!.pl.values;
      const refNw = !isItemCellEmpty(iv.netWeight) ? iv.netWeight : pv.netWeight;
      const refGw = !isItemCellEmpty(pv.grossWeight) ? pv.grossWeight : iv.grossWeight;
      const refCoil = !isItemCellEmpty(iv.jumlahCoil) ? iv.jumlahCoil : pv.jumlahCoil;
      const refKom = !isItemCellEmpty(iv.namaKomoditi) ? iv.namaKomoditi : pv.namaKomoditi;
      for (let bIdx = 0; bIdx < blSides.length; bIdx++) {
        const bv = blSides[bIdx]!.values;
        let score = 0;
        if (!isItemCellEmpty(refNw) && !isItemCellEmpty(bv.netWeight) && isEquivalentMatch(refNw, bv.netWeight, "Net_Weight", equivalencyGroups).isMatch) score += 50;
        if (!isItemCellEmpty(refGw) && !isItemCellEmpty(bv.grossWeight) && isEquivalentMatch(refGw, bv.grossWeight, "Gross_Weight", equivalencyGroups).isMatch) score += 40;
        if (!isItemCellEmpty(refCoil) && !isItemCellEmpty(bv.jumlahCoil) && isEquivalentMatch(refCoil, bv.jumlahCoil, "Jumlah_Coil_Table", equivalencyGroups).isMatch) score += 30;
        if (!isItemCellEmpty(refKom) && !isItemCellEmpty(bv.namaKomoditi) && isEquivalentMatch(refKom, bv.namaKomoditi, "Nama_Komoditi", equivalencyGroups).isMatch) score += 20;
        if (score > 0) {
          blCandidates.push({ pairIdx: pIdx, blIdx: bIdx, score: score - Math.abs(pIdx - bIdx) * 0.01 });
        }
      }
    }
    blCandidates.sort((a, b) => b.score - a.score);

    for (const c of blCandidates) {
      if (assignedPairsForBl.has(c.pairIdx) || usedBl.has(c.blIdx)) continue;
      assignedPairsForBl.add(c.pairIdx);
      usedBl.add(c.blIdx);
      pairs[c.pairIdx]!.bl = blSides[c.blIdx]!;
    }

    const remPairs = pairs.map((_, idx) => idx).filter((idx) => !assignedPairsForBl.has(idx));
    const remBl = blSides.map((_, idx) => idx).filter((idx) => !usedBl.has(idx));
    const blPosCount = Math.min(remPairs.length, remBl.length);
    for (let k = 0; k < blPosCount; k++) {
      pairs[remPairs[k]!]!.bl = blSides[remBl[k]!]!;
      assignedPairsForBl.add(remPairs[k]!);
      usedBl.add(remBl[k]!);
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
  const itemRowsBlApplicable = !useBlSummaryMode && blApplicable;

  const itemRows: Stage1AlignedItemRowModel[] = hasAnyTableRows
    ? pairs.map((pair, idx) => {
    const rowId = `stage1_item_${idx + 1}`;
    const discrepancies: string[] = [];
    const mismatchedFieldsSet = new Set<string>();
    const cellDiscrepancies: Record<string, string> = {};
    const cellKamusReasons: Record<string, string> = {};
    const missingDocsSet = new Set<Stage1DocCode>();
    const disagreeingDocsSet = new Set<Stage1DocCode>();

    const recordCellKamus = (fieldName: string, reason?: string) => {
      if (reason && !cellKamusReasons[fieldName]) {
        cellKamusReasons[fieldName] = reason;
      }
    };

    const recordCellMismatch = (
      fieldName: string,
      message: string,
      docsInvolved: Stage1DocCode[]
    ) => {
      discrepancies.push(message);
      mismatchedFieldsSet.add(fieldName);
      cellDiscrepancies[fieldName] = cellDiscrepancies[fieldName]
        ? `${cellDiscrepancies[fieldName]} • ${message}`
        : message;
      for (const dc of docsInvolved) {
        disagreeingDocsSet.add(dc);
      }
    };

    if (invPlActive && !pair.inv.present && pair.pl.present) {
      discrepancies.push("Item Packing List tidak ditemukan di Invoice");
      missingDocsSet.add("Invoice");
      disagreeingDocsSet.add("Invoice");
      disagreeingDocsSet.add("PL");
    } else if (invPlActive && !pair.pl.present && pair.inv.present) {
      discrepancies.push("Item Invoice tidak ditemukan di Packing List");
      missingDocsSet.add("PL");
      disagreeingDocsSet.add("Invoice");
      disagreeingDocsSet.add("PL");
    } else if (pair.inv.present && pair.pl.present) {
      const iv = pair.inv.values;
      const pv = pair.pl.values;

      const invPlChecks: Array<{
        fieldName: string;
        label: string;
        a: string;
        b: string;
        enabled: boolean;
        fallbackEmpty?: boolean;
      }> = [
        { fieldName: "Spesifikasi", label: "Spesifikasi", a: iv.spesifikasi, b: pv.spesifikasi, enabled: true },
        { fieldName: "Ukuran_Barang", label: "Ukuran", a: iv.ukuranBarang, b: pv.ukuranBarang, enabled: true },
        { fieldName: "Jumlah_Coil_Table", label: "Qty Coil", a: iv.jumlahCoil, b: pv.jumlahCoil, enabled: true },
        { fieldName: "Gross_Weight", label: "Gross Weight", a: iv.grossWeight, b: pv.grossWeight, enabled: invHasGrossWeightCol },
        { fieldName: "Net_Weight", label: "Net Weight", a: iv.netWeight, b: pv.netWeight, enabled: true },
        { fieldName: "Nama_Komoditi", label: "Komoditi", a: iv.namaKomoditi, b: pv.namaKomoditi, enabled: true },
      ];

      for (const chk of invPlChecks) {
        if (!chk.enabled) continue;
        const res = evaluateItemCellMatch(chk.a, chk.b, chk.fieldName, equivalencyGroups);
        if (res.isMismatch) {
          const dispA = chk.fallbackEmpty ? chk.a || "-" : chk.a;
          const dispB = chk.fallbackEmpty ? chk.b || "-" : chk.b;
          recordCellMismatch(
            chk.fieldName,
            `${chk.label}: Inv "${dispA}" vs PL "${dispB}"`,
            ["Invoice", "PL"]
          );
        } else {
          recordCellKamus(chk.fieldName, res.kamusReason);
        }
      }
    }

    // Check 1-to-1 B/L Table columns when not in Summary/Aggregate mode:
    // - Mandatory on B/L: Jumlah_Coil_Table, Gross_Weight, Nama_Komoditi
    // - Optional on B/L (`SUPPLIER TERTENTU NET WEIGHT ADA DI BL`): Net_Weight (checked only when B/L table includes Net_Weight)
    if (itemRowsBlApplicable && pair.bl.present) {
      if (pair.inv.present || pair.pl.present) {
        const iv = pair.inv.values;
        const pv = pair.pl.values;
        const bv = pair.bl.values;
        const refCoil =
          pair.inv.present && !isItemCellEmpty(iv.jumlahCoil)
            ? iv.jumlahCoil
            : pair.pl.present
            ? pv.jumlahCoil
            : iv.jumlahCoil;
        const refGw = pair.pl.present
          ? pv.grossWeight
          : invHasGrossWeightCol && pair.inv.present
          ? iv.grossWeight
          : "-";
        const refNw =
          pair.inv.present && !isItemCellEmpty(iv.netWeight)
            ? iv.netWeight
            : pair.pl.present
            ? pv.netWeight
            : iv.netWeight;
        const refKom =
          pair.inv.present && !isItemCellEmpty(iv.namaKomoditi)
            ? iv.namaKomoditi
            : pair.pl.present
            ? pv.namaKomoditi
            : iv.namaKomoditi;

        const blChecks: Array<{
          fieldName: string;
          label: string;
          refVal: string;
          blVal: string;
          enabled: boolean;
          emptyMessage?: string;
        }> = [
          {
            fieldName: "Jumlah_Coil_Table",
            label: "Qty Coil (BL)",
            refVal: refCoil,
            blVal: bv.jumlahCoil,
            enabled: true,
            emptyMessage: "Qty Coil (BL): wajib ada di B/L",
          },
          {
            fieldName: "Gross_Weight",
            label: "Gross Weight (BL)",
            refVal: refGw,
            blVal: bv.grossWeight,
            enabled: true,
            emptyMessage: "Gross Weight (BL): wajib ada di B/L",
          },
          {
            fieldName: "Net_Weight",
            label: "Net Weight (BL)",
            refVal: refNw,
            blVal: bv.netWeight,
            enabled: blHasNetWeightCol,
          },
          {
            fieldName: "Nama_Komoditi",
            label: "Komoditi (BL)",
            refVal: refKom,
            blVal: bv.namaKomoditi,
            enabled: true,
            emptyMessage: "Komoditi (BL): wajib ada di B/L",
          },
        ];

        for (const chk of blChecks) {
          if (!chk.enabled) continue;
          const res = evaluateItemCellMatch(chk.refVal, chk.blVal, chk.fieldName, equivalencyGroups);
          if (res.isMismatch) {
            recordCellMismatch(
              chk.fieldName,
              `${chk.label}: "${chk.blVal}" vs "${chk.refVal}"`,
              ["BL"]
            );
          } else if (chk.emptyMessage && isItemCellEmpty(chk.blVal)) {
            recordCellMismatch(chk.fieldName, chk.emptyMessage, ["BL"]);
          } else {
            recordCellKamus(chk.fieldName, res.kamusReason);
          }
        }
      }
    } else if (itemRowsBlApplicable && !pair.bl.present && (pair.inv.present || pair.pl.present)) {
      discrepancies.push("Item tidak ditemukan di tabel B/L");
      missingDocsSet.add("BL");
      disagreeingDocsSet.add("BL");
    }

    const manualConfirm =
      invIsi?.manualMatches?.[rowId] ||
      plIsi?.manualMatches?.[rowId] ||
      blIsi?.manualMatches?.[rowId];
    const isManualConfirmed = Boolean(manualConfirm?.confirmed);

    let status: FieldMatchStatus = discrepancies.length === 0 ? "MATCH" : "MISMATCH";
    let matchReason =
      discrepancies.length === 0
        ? itemRowsBlApplicable && pair.bl.present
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
      ...(mismatchedFieldsSet.size > 0 ? { mismatchedFields: Array.from(mismatchedFieldsSet) } : {}),
      ...(Object.keys(cellDiscrepancies).length > 0 ? { cellDiscrepancies } : {}),
      ...(Object.keys(cellKamusReasons).length > 0 ? { kamusReasons: cellKamusReasons } : {}),
      ...(missingDocsSet.size > 0 ? { missingDocs: Array.from(missingDocsSet) } : {}),
      ...(disagreeingDocsSet.size > 0 ? { disagreeingDocs: Array.from(disagreeingDocsSet) } : {}),
      invHasGrossWeightCol,
      blHasNetWeightCol,
      primaryDetailId,
      primaryDocCode,
      blApplicable: itemRowsBlApplicable,
      invoice: pair.inv,
      pl: pair.pl,
      bl: pair.bl,
      manualNotes: notes.length > 0 ? notes : undefined,
    };
  })
    : [];

  // 3. Build B/L Summary / Grouped Comparison rows when B/L has fewer rows than Inv/PL (0, 1 total, or N commodity groups)
  const blSummaryRows: Stage1BlSummaryRowModel[] = [];
  if (hasAnyTableRows && useBlSummaryMode) {
    const computePairAggregation = (sourcePairs: typeof pairs) => {
      const coilVals = sourcePairs.map((p) =>
        p.inv.present && !isItemCellEmpty(p.inv.values.jumlahCoil)
          ? p.inv.values.jumlahCoil
          : p.pl.values.jumlahCoil
      );
      const gwVals = sourcePairs.map((p) =>
        p.pl.present && !isItemCellEmpty(p.pl.values.grossWeight)
          ? p.pl.values.grossWeight
          : invHasGrossWeightCol && p.inv.present
          ? p.inv.values.grossWeight
          : "-"
      );
      const nwVals = sourcePairs.map((p) =>
        p.inv.present && !isItemCellEmpty(p.inv.values.netWeight)
          ? p.inv.values.netWeight
          : p.pl.values.netWeight
      );
      const rawKoms = sourcePairs
        .map((p) =>
          p.inv.present && !isItemCellEmpty(p.inv.values.namaKomoditi)
            ? p.inv.values.namaKomoditi
            : p.pl.values.namaKomoditi
        )
        .filter((k) => !isItemCellEmpty(k));
      const uniqueKoms: string[] = [];
      for (const k of rawKoms) {
        if (!uniqueKoms.includes(k)) uniqueKoms.push(k);
      }

      const coilSum = sumStage1NumericStrings(coilVals, "Qty Coil");
      const gwSum = sumStage1NumericStrings(gwVals, "Gross Weight");
      const nwSum = blHasNetWeightCol ? sumStage1NumericStrings(nwVals, "Net Weight") : { sum: "-" };

      const gwSource: "PL" | "Invoice" | "-" = sourcePairs.some(
        (p) => p.pl.present && !isItemCellEmpty(p.pl.values.grossWeight)
      )
        ? "PL"
        : invHasGrossWeightCol
        ? "Invoice"
        : "-";

      return { uniqueKoms, coilSum, gwSum, nwSum, gwSource };
    };

    const compareAggAgainstBl = (
      idx: number,
      mode: "TOTAL" | "BY_COMMODITY",
      sourcePairs: typeof pairs,
      blSide: Stage1ItemDocSide,
      extraDiscrepancies: string[] = []
    ): Stage1BlSummaryRowModel => {
      const rowId = `stage1_bl_summary_${idx + 1}`;
      const { uniqueKoms, coilSum, gwSum, nwSum, gwSource } = computePairAggregation(sourcePairs);

      const discrepancies: string[] = [...extraDiscrepancies];
      const mismatchedFieldsSet = new Set<string>();
      const cellDiscrepancies: Record<string, string> = {};
      const cellKamusReasons: Record<string, string> = {};
      const recordSummaryErr = (fieldName: string, message: string) => {
        discrepancies.push(message);
        mismatchedFieldsSet.add(fieldName);
        cellDiscrepancies[fieldName] = cellDiscrepancies[fieldName]
          ? `${cellDiscrepancies[fieldName]} • ${message}`
          : message;
      };
      const bv = blSide.values;

      if (blSide.present) {
        if (isItemCellEmpty(bv.jumlahCoil)) {
          recordSummaryErr("Jumlah_Coil_Table", "Qty Coil (BL): wajib ada di B/L");
        } else if (!coilSum.sum) {
          recordSummaryErr("Jumlah_Coil_Table", coilSum.invalidReason || "Qty Coil total tidak dapat dihitung");
        } else {
          const coilEq = isEquivalentMatch(coilSum.sum, bv.jumlahCoil, "Jumlah_Coil_Table", equivalencyGroups);
          if (!coilEq.isMatch) {
            recordSummaryErr("Jumlah_Coil_Table", `Qty Coil (BL): "${bv.jumlahCoil}" vs total "${coilSum.sum}"`);
          } else {
            const kr = extractKamusReason(coilEq.reason);
            if (kr) cellKamusReasons.Jumlah_Coil_Table = kr;
          }
        }

        if (isItemCellEmpty(bv.grossWeight)) {
          recordSummaryErr("Gross_Weight", "Gross Weight (BL): wajib ada di B/L");
        } else if (!gwSum.sum) {
          recordSummaryErr("Gross_Weight", gwSum.invalidReason || "Gross Weight total tidak dapat dihitung");
        } else {
          const gwEq = isEquivalentMatch(gwSum.sum, bv.grossWeight, "Gross_Weight", equivalencyGroups);
          if (!gwEq.isMatch) {
            recordSummaryErr("Gross_Weight", `Gross Weight (BL): "${bv.grossWeight}" vs total "${gwSum.sum}"`);
          } else {
            const kr = extractKamusReason(gwEq.reason);
            if (kr) cellKamusReasons.Gross_Weight = kr;
          }
        }

        if (blHasNetWeightCol) {
          if (isItemCellEmpty(bv.netWeight)) {
            recordSummaryErr("Net_Weight", "Net Weight (BL): kosong di salah satu baris B/L");
          } else if (!nwSum.sum) {
            recordSummaryErr("Net_Weight", nwSum.invalidReason || "Net Weight total tidak dapat dihitung");
          } else {
            const nwEq = isEquivalentMatch(nwSum.sum, bv.netWeight, "Net_Weight", equivalencyGroups);
            if (!nwEq.isMatch) {
              recordSummaryErr("Net_Weight", `Net Weight (BL): "${bv.netWeight}" vs total "${nwSum.sum}"`);
            } else {
              const kr = extractKamusReason(nwEq.reason);
              if (kr) cellKamusReasons.Net_Weight = kr;
            }
          }
        }

        if (isItemCellEmpty(bv.namaKomoditi)) {
          recordSummaryErr("Nama_Komoditi", "Komoditi (BL): wajib ada di B/L");
        } else {
          const komRes = evaluateStage1SummaryKomoditi(uniqueKoms, bv.namaKomoditi, equivalencyGroups);
          if (!komRes.isMatch) {
            recordSummaryErr("Nama_Komoditi", `Komoditi (BL): "${bv.namaKomoditi}" vs "${uniqueKoms.join(" / ") || "-"}"`);
          } else if (komRes.kamusReason) {
            cellKamusReasons.Nama_Komoditi = komRes.kamusReason;
          }
        }
      }

      const manualConfirm =
        blIsi?.manualMatches?.[rowId] ||
        invIsi?.manualMatches?.[rowId] ||
        plIsi?.manualMatches?.[rowId];
      const isManualConfirmed = Boolean(manualConfirm?.confirmed);

      let status: FieldMatchStatus = discrepancies.length === 0 ? "MATCH" : "MISMATCH";
      let matchReason =
        discrepancies.length === 0
          ? mode === "TOTAL"
            ? `Ringkasan B/L sesuai akumulasi ${sourcePairs.length} baris Invoice/PL`
            : `Ringkasan komoditi B/L sesuai ${sourcePairs.length} baris Invoice/PL`
          : discrepancies.join(" • ");

      if (isManualConfirmed) {
        status = "MATCH";
        matchReason = "Dikonfirmasi manual (Batch ini)";
      }

      const notes: ManualNote[] = [
        ...(blIsi?.manualNotes || []).filter((n) => n.targetKey === rowId),
        ...(invIsi?.manualNotes || []).filter((n) => n.targetKey === rowId),
        ...(plIsi?.manualNotes || []).filter((n) => n.targetKey === rowId),
      ];

      return {
        id: rowId,
        number: String(idx + 1),
        mode,
        sourceRowCount: sourcePairs.length,
        status,
        isManualConfirmed,
        manualConfirmedBy: manualConfirm?.confirmedBy,
        manualConfirmedAt: manualConfirm?.confirmedAt,
        matchReason,
        discrepancies,
        ...(mismatchedFieldsSet.size > 0 ? { mismatchedFields: Array.from(mismatchedFieldsSet) } : {}),
        ...(Object.keys(cellDiscrepancies).length > 0 ? { cellDiscrepancies } : {}),
        ...(Object.keys(cellKamusReasons).length > 0 ? { kamusReasons: cellKamusReasons } : {}),
        ...(discrepancies.length > 0 ? { disagreeingDocs: ["BL"] as Stage1DocCode[] } : {}),
        primaryDetailId: blSide.detailId || docByCode.BL?.id,
        primaryDocCode: "BL",
        aggregated: {
          namaKomoditi: uniqueKoms.join("\n") || "-",
          jumlahCoil: coilSum.sum ?? "-",
          grossWeight: gwSum.sum ?? "-",
          netWeight: nwSum.sum ?? "-",
          grossWeightSource: gwSource,
        },
        bl: blSide,
        blHasNetWeight: blHasNetWeightCol,
        manualNotes: notes.length > 0 ? notes : undefined,
      };
    };

    if (blSides.length === 0) {
      blSummaryRows.push(
        compareAggAgainstBl(
          0,
          "TOTAL",
          pairs,
          { ...makeEmptyItemDocSide(), detailId: docByCode.BL?.id || 0 },
          ["Tabel B/L kosong (0 baris terekstrak — wajib Jumlah_Coil_Table, Gross_Weight, Nama_Komoditi)"]
        )
      );
    } else if (blSides.length === 1) {
      blSummaryRows.push(compareAggAgainstBl(0, "TOTAL", pairs, blSides[0]!));
    } else {
      // Group Invoice/PL rows by Nama_Komoditi cleanly and align with multi-row B/L commodity summary
      const groups: Array<{ komoditi: string; rows: typeof pairs }> = [];
      for (const p of pairs) {
        const k =
          p.inv.present && !isItemCellEmpty(p.inv.values.namaKomoditi)
            ? p.inv.values.namaKomoditi
            : p.pl.values.namaKomoditi;
        const existingGroup = groups.find(
          (g) =>
            k === g.komoditi ||
            isEquivalentMatch(g.komoditi, k, "Nama_Komoditi", equivalencyGroups).isMatch
        );
        if (existingGroup) {
          existingGroup.rows.push(p);
        } else {
          groups.push({ komoditi: k, rows: [p] });
        }
      }

      const usedGroups = new Set<number>();
      blSides.forEach((blSide, bIdx) => {
        let gIdx = groups.findIndex(
          (g, idx) =>
            !usedGroups.has(idx) &&
            isEquivalentMatch(g.komoditi, blSide.values.namaKomoditi, "Nama_Komoditi", equivalencyGroups).isMatch
        );
        if (gIdx === -1) {
          gIdx = groups.findIndex((_, idx) => !usedGroups.has(idx));
        }
        if (gIdx !== -1) {
          usedGroups.add(gIdx);
          blSummaryRows.push(
            compareAggAgainstBl(bIdx, "BY_COMMODITY", groups[gIdx]!.rows, blSide)
          );
        } else {
          blSummaryRows.push(
            compareAggAgainstBl(bIdx, "BY_COMMODITY", [], blSide, [
              `Baris B/L #${bIdx + 1} tidak memiliki kelompok komoditi padanan di Invoice/PL`,
            ])
          );
        }
      });

      const unmappedGroups = groups.filter((_, idx) => !usedGroups.has(idx));
      if (unmappedGroups.length > 0 && blSummaryRows[0]) {
        const missingKomMsg = `Komoditi ${unmappedGroups
          .map((g) => `"${g.komoditi}"`)
          .join(", ")} belum tercantum di tabel B/L`;
        blSummaryRows[0].discrepancies.push(missingKomMsg);
        if (!blSummaryRows[0].isManualConfirmed) {
          blSummaryRows[0].status = "MISMATCH";
          blSummaryRows[0].matchReason = blSummaryRows[0].discrepancies.join(" • ");
        }
      }
      if (blSides.length === 0 && blSummaryRows[0]) {
        blSummaryRows[0].mismatchedFields = ["Jumlah_Coil_Table", "Gross_Weight", "Nama_Komoditi"];
      }
      if (blSides.length > 1 && blSummaryRows.length > 0) {
        const unmappedGroupsCheck = blSummaryRows[0];
        if (unmappedGroupsCheck && unmappedGroupsCheck.discrepancies.some((d) => d.includes("belum tercantum di tabel B/L"))) {
          unmappedGroupsCheck.mismatchedFields = Array.from(
            new Set([...(unmappedGroupsCheck.mismatchedFields || []), "Nama_Komoditi"])
          );
          unmappedGroupsCheck.disagreeingDocs = ["BL"];
        }
      }
    }
  }

  // 4. Build the canonical 8-column Table summary matrix (`STAGE1_TABLE_DEFS`)
  const colSampleForDoc = (vals: string[], docReady: boolean, applicable: boolean): string => {
    if (!applicable) return "-";
    if (!docReady) return "Dokumen belum diunggah";
    const nonEmpty = vals.filter((v) => !isItemCellEmpty(v));
    if (nonEmpty.length === 0) return "Tidak ada di tabel ini";
    return nonEmpty.length === 1
      ? nonEmpty[0]!
      : `${nonEmpty[0]!} (${nonEmpty.length} baris)`;
  };

  const getColValFromSide = (vals: Stage1ItemCellValues, colName: string): string => {
    switch (colName) {
      case "Spesifikasi":
        return vals.spesifikasi;
      case "Ukuran_Barang":
        return vals.ukuranBarang;
      case "Harga_Satuan":
        return vals.hargaSatuan || "-";
      case "Jumlah_Coil_Table":
        return vals.jumlahCoil;
      case "Gross_Weight":
        return vals.grossWeight;
      case "Net_Weight":
        return vals.netWeight;
      case "Nama_Komoditi":
        return vals.namaKomoditi;
      case "Nilai_Barang":
        return vals.nilaiBarang || "-";
      default:
        return "-";
    }
  };

  const invDocReady = Boolean(docByCode.Invoice && docByCode.Invoice.id > 0 && !docByCode.Invoice.ocrPending);
  const plDocReady = Boolean(docByCode.PL && docByCode.PL.id > 0 && !docByCode.PL.ocrPending);

  const tableColumnSummaries: Stage1TableColumnSummaryModel[] = STAGE1_TABLE_DEFS.map((colDef, idx) => {
    const colName = colDef.fieldName;
    const invVals = invSides.map((s) => getColValFromSide(s.values, colName));
    const plVals = plSides.map((s) => getColValFromSide(s.values, colName));
    const blVals = blSides.map((s) => getColValFromSide(s.values, colName));

    const sampleValues = {
      Invoice: colSampleForDoc(invVals, invDocReady, colDef.docs.includes("Invoice")),
      PL: colSampleForDoc(plVals, plDocReady, colDef.docs.includes("PL")),
      BL: colSampleForDoc(blVals, blDocReady, colDef.docs.includes("BL")),
    };

    if (colDef.docs.length === 1) {
      const filledCount = invVals.filter((v) => !isItemCellEmpty(v)).length;
      const colStatusSingle: FieldMatchStatus = !invDocReady
        ? "NEUTRAL"
        : filledCount > 0
        ? "MATCH"
        : "MISMATCH";
      return {
        id: `stage1_tbl_col_${colName}`,
        number: String(idx + 1),
        fieldName: colName,
        label: colDef.label,
        applicableDocs: [...colDef.docs],
        optionalDocs: [...(colDef.optionalDocs || [])],
        status: colStatusSingle,
        totalRows: pairs.length,
        matchedCount: filledCount,
        mismatchedCount: colStatusSingle === "MISMATCH" ? 1 : 0,
        sampleValues,
        matchReason: !invDocReady
          ? "Menunggu dokumen Invoice diunggah"
          : filledCount > 0
          ? `Sesuai — field khusus Invoice (${filledCount} baris terisi, tanpa pembanding)`
          : "Nilai tidak ditemukan di tabel Invoice",
      };
    }

    let matchedCount = 0;
    let mismatchedCount = 0;
    let comparableRowCount = 0;

    if (colName === "Gross_Weight" && !invHasGrossWeightCol) {
      // Invoice optional & absent: check PL presence vs B/L
      for (const ir of itemRows) {
        if (!ir.pl.present) continue;
        comparableRowCount++;
        const hasBlErr = ir.discrepancies.some((d) => d.startsWith("Gross Weight (BL)"));
        if (!ir.isManualConfirmed && (isItemCellEmpty(ir.pl.values.grossWeight) || hasBlErr)) {
          mismatchedCount++;
        } else {
          matchedCount++;
        }
      }
      if (blSummaryRows.length > 0) {
        for (const sr of blSummaryRows) {
          if (sr.isManualConfirmed) continue;
          const hasBlGwErr =
            sr.discrepancies.some((d) => d.includes("Gross Weight")) ||
            (!sr.bl.present && sr.status === "MISMATCH");
          if (hasBlGwErr) mismatchedCount++;
          else if (matchedCount > 0) matchedCount++;
        }
      }
    } else {
      for (const ir of itemRows) {
        const iv = getColValFromSide(ir.invoice.values, colName);
        const pv = getColValFromSide(ir.pl.values, colName);
        const bv = getColValFromSide(ir.bl.values, colName);
        const checkInv = colDef.docs.includes("Invoice") && ir.invoice.present;
        const checkPl = colDef.docs.includes("PL") && ir.pl.present;
        const checkBl1to1 =
          !useBlSummaryMode &&
          colDef.docs.includes("BL") &&
          ir.blApplicable &&
          (!isStage1DocOptional(colDef, "BL") || blHasNetWeightCol);

        const activeVals: string[] = [];
        if (checkInv) activeVals.push(iv);
        if (checkPl) activeVals.push(pv);
        if (checkBl1to1) activeVals.push(bv);

        const hasAny = activeVals.some((v) => !isItemCellEmpty(v));
        if (!hasAny) continue;
        comparableRowCount++;

        let rowHasMismatch = false;
        if (checkInv && checkPl && isItemCellMismatch(iv, pv, colName, equivalencyGroups)) {
          rowHasMismatch = true;
        }
        if (checkBl1to1) {
          const ref = !isItemCellEmpty(iv) ? iv : pv;
          if (isItemCellMismatch(ref, bv, colName, equivalencyGroups) || (!isStage1DocOptional(colDef, "BL") && isItemCellEmpty(bv))) {
            rowHasMismatch = true;
          }
        }
        if (!ir.isManualConfirmed && rowHasMismatch) mismatchedCount++;
        else matchedCount++;
      }

      if (
        useBlSummaryMode &&
        colDef.docs.includes("BL") &&
        (!isStage1DocOptional(colDef, "BL") || blHasNetWeightCol)
      ) {
        for (const sr of blSummaryRows) {
          if (sr.isManualConfirmed) {
            if (matchedCount === 0 && comparableRowCount === 0) matchedCount++;
            continue;
          }
          const keyToken =
            colName === "Jumlah_Coil_Table"
              ? "Qty Coil"
              : colName === "Net_Weight"
              ? "Net Weight"
              : "Komoditi";
          const hasBlErr =
            !sr.bl.present ||
            sr.discrepancies.some((d) => d.includes(keyToken));
          if (hasBlErr) mismatchedCount++;
          else if (matchedCount === 0 && comparableRowCount === 0) matchedCount++;
        }
      }
    }

    let colStatus: FieldMatchStatus = "NEUTRAL";
    let colReason = "Belum terisi di dokumen yang dibandingkan";
    if (mismatchedCount > 0) {
      colStatus = "MISMATCH";
      colReason = `${mismatchedCount} perbedaan / data kosong ditemukan`;
    } else if (matchedCount > 0) {
      colStatus = "MATCH";
      if (colName === "Gross_Weight" && !invHasGrossWeightCol) {
        colReason = "Sesuai (Invoice opsional tidak mencantumkan Gross Weight)";
      } else if (colName === "Net_Weight" && !blHasNetWeightCol) {
        colReason = "Sesuai antara Invoice & PL (B/L opsional kosong)";
      } else {
        colReason = `Sesuai (${matchedCount} baris cocok)`;
      }
    }

    return {
      id: `stage1_tbl_col_${colName}`,
      number: String(idx + 1),
      fieldName: colName,
      label: colDef.label,
      applicableDocs: [...colDef.docs],
      optionalDocs: [...(colDef.optionalDocs || [])],
      status: colStatus,
      totalRows: comparableRowCount || pairs.length,
      matchedCount,
      mismatchedCount,
      sampleValues,
      matchReason: colReason,
    };
  });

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

  // 5. Build the canonical 10 Table Stage 1 field cards (`Stage1AlignedRowModel[]`, exact same style as Header fields)
  const tableRows: Stage1AlignedRowModel[] = STAGE1_TABLE_DEFS.map((colDef, idx) => {
    const colName = colDef.fieldName;
    const lockKey = colDef.lockFieldName;
    const cleanLockKey = lockKey.toLowerCase().replace(/[^a-z0-9]/g, "");
    const rowId = `stage1_table_${colName}`;

    const buildTableDocCell = (docCode: Stage1DocCode): Stage1CellData => {
      const docLabel = STAGE1_DOC_LABELS[docCode];
      const doc = docByCode[docCode];
      const applicable = colDef.docs.includes(docCode);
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
      const docTableRows = Array.isArray(docIsi?.table) ? docIsi.table : [];
      const docCoords = Array.isArray(docIsi?.tableCoordinates) ? docIsi.tableCoordinates : [];
      const rawDocKey = getStage1TableRawKeyForDoc(colDef, docCode);
      const entries = docTableRows.map((tr) =>
        rawDocKey !== colName
          ? pickRowCellVal(tr, [rawDocKey], [colName, rawDocKey])
          : pickRowCellVal(tr, [colName])
      );
      const anyPopulated = entries.some((e) => !isItemCellEmpty(e.val));
      const manualMeta =
        docIsi?.manualEdits?.[lockKey] || docIsi?.manualEdits?.[rowId];

      const cellNotes = (docIsi.manualNotes || []).filter(
        (n) =>
          (n.targetType === "field" || n.targetType === "line_item") &&
          (n.targetKey === lockKey || n.targetKey === rowId)
      );

      if (!anyPopulated) {
        return {
          docCode,
          docLabel,
          detailId: doc.id,
          applicable: true,
          docPresent: true,
          value: "Tidak ada di tabel ini",
          rawValue: "-",
          rowCount: 0,
          manualNotes: cellNotes,
        };
      }

      const valueJoined = entries.map((e) => e.val).join("\n");
      const rawHasAny = entries.some((e) => !isItemCellEmpty(e.raw));
      const rawJoined = rawHasAny ? entries.map((e) => e.raw).join("\n") : "-";
      const isManual = Boolean(manualMeta?.newValue !== undefined);
      const isDataAction =
        !isManual && entries.some((e) => !isItemCellEmpty(e.raw) && e.val !== e.raw);
      const loc = buildStage1TableColumnBbox(docCoords, rawDocKey, docCode);

      return {
        docCode,
        docLabel,
        detailId: doc.id,
        applicable: true,
        docPresent: true,
        value: valueJoined,
        rawValue: rawJoined,
        rowCount: entries.length,
        page: loc.page,
        bbox: loc.bbox,
        isManual,
        isDataAction,
        originalValue: isDataAction ? rawJoined : undefined,
        dataActionNote: isDataAction ? "Transformasi Data Action pada kolom tabel" : undefined,
        manualNotes: cellNotes,
      };
    };

    const cells: Stage1AlignedRowModel["cells"] = {
      Invoice: buildTableDocCell("Invoice"),
      PL: buildTableDocCell("PL"),
      BL: buildTableDocCell("BL"),
    };

    const participatingDocs = STAGE1_DOC_ORDER.filter(
      (c) => cells[c].applicable && cells[c].docPresent
    );
    const activeCompareDocs = participatingDocs.filter(
      (c) => isStage1CellValuePresent(cells[c].value) || !isStage1DocOptional(colDef, c)
    );
    const skippedOptionalLabels = participatingDocs
      .filter((c) => isStage1DocOptional(colDef, c) && !isStage1CellValuePresent(cells[c].value))
      .map((c) => cells[c].docLabel);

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

    let manualConfirmEntry: { confirmed: boolean; confirmedAt?: string; confirmedBy?: string } | undefined;
    for (const docCode of participatingDocs) {
      const docIsi = docByCode[docCode]?.rawIsi as ParsedIsi | undefined;
      const found =
        docIsi?.manualMatches?.[rowId] ||
        docIsi?.manualMatches?.[lockKey] ||
        docIsi?.manualMatches?.[cleanLockKey];
      if (found?.confirmed) {
        manualConfirmEntry = found;
        break;
      }
    }

    const isManualConfirmed = Boolean(manualConfirmEntry?.confirmed);
    const isComparable = activeCompareDocs.length >= 2;
    let status: FieldMatchStatus = "NEUTRAL";
    let matchReason: string | undefined;
    let kamusReason: string | undefined;
    const disagreeingDocs = new Set<Stage1DocCode>();

    if (colDef.docs.length === 1) {
      const singleCode = colDef.docs[0]!;
      const singleCell = cells[singleCode];
      if (!singleCell.docPresent) {
        status = "NEUTRAL";
        matchReason = `Menunggu dokumen ${STAGE1_DOC_LABELS[singleCode]} diunggah`;
      } else if (isStage1CellValuePresent(singleCell.value)) {
        status = "MATCH";
        matchReason = `Sesuai — field khusus ${STAGE1_DOC_LABELS[singleCode]} (${singleCell.rowCount || 1} baris, tanpa pembanding)`;
      } else if (isManualConfirmed) {
        status = "MATCH";
        matchReason = "Dikonfirmasi manual (Batch ini)";
      } else {
        status = "MISMATCH";
        disagreeingDocs.add(singleCode);
        matchReason = `Nilai tidak ditemukan di tabel ${STAGE1_DOC_LABELS[singleCode]}`;
      }
    } else if (!isComparable) {
      status = "NEUTRAL";
      if (participatingDocs.length === 0) {
        matchReason = "Dokumen belum diunggah";
      } else if (skippedOptionalLabels.length > 0) {
        const populatedCount = activeCompareDocs.filter((c) =>
          isStage1CellValuePresent(cells[c].value)
        ).length;
        matchReason =
          populatedCount === 0
            ? "Field belum terisi di tabel dokumen yang dibandingkan"
            : `Opsional supplier tertentu (${skippedOptionalLabels.join(", ")} tidak mencantumkan)`;
      } else {
        matchReason = "Menunggu dokumen pembanding diunggah";
      }
    } else {
      const presentActiveDocs = activeCompareDocs.filter((c) =>
        isStage1CellValuePresent(cells[c].value)
      );
      const missingActiveDocs = activeCompareDocs.filter(
        (c) => !isStage1CellValuePresent(cells[c].value)
      );

      if (presentActiveDocs.length === 0) {
        if (isManualConfirmed) {
          status = "MATCH";
          matchReason = "Dikonfirmasi manual (Batch ini)";
        } else {
          status = "MISMATCH";
          for (const ac of activeCompareDocs) {
            disagreeingDocs.add(ac);
          }
          matchReason = `Nilai wajib tidak ditemukan di tabel ${activeCompareDocs
            .map((c) => STAGE1_DOC_LABELS[c])
            .join(", ")}`;
        }
      } else {
        const discrepancyMsgs: string[] = [];
        let invPlPairMismatch = 0;
        let invPlSampleDiff: string | undefined;

        const compareInvPl =
          presentActiveDocs.includes("Invoice") && presentActiveDocs.includes("PL");
        if (compareInvPl) {
          for (let pIdx = 0; pIdx < pairs.length; pIdx++) {
            if (itemRows[pIdx]?.isManualConfirmed) continue;
            const p = pairs[pIdx]!;
            if (!p.inv.present || !p.pl.present) {
              invPlPairMismatch++;
              disagreeingDocs.add("Invoice");
              disagreeingDocs.add("PL");
              if (!invPlSampleDiff) {
                invPlSampleDiff = `Baris #${pIdx + 1}: tidak berpasangan`;
              }
              continue;
            }
            const iv = getColValFromSide(p.inv.values, colName);
            const pv = getColValFromSide(p.pl.values, colName);
            const invEmpty = isItemCellEmpty(iv);
            const plEmpty = isItemCellEmpty(pv);
            if (invEmpty && plEmpty) continue;
            if (invEmpty || plEmpty) {
              invPlPairMismatch++;
              disagreeingDocs.add("Invoice");
              disagreeingDocs.add("PL");
              if (!invPlSampleDiff) {
                invPlSampleDiff = `Baris #${pIdx + 1}: "${iv}" vs "${pv}"`;
              }
              continue;
            }
            const eq = isEquivalentMatch(iv, pv, colName, equivalencyGroups);
            if (!eq.isMatch) {
              invPlPairMismatch++;
              disagreeingDocs.add("Invoice");
              disagreeingDocs.add("PL");
              if (!invPlSampleDiff) {
                invPlSampleDiff = `Baris #${pIdx + 1}: "${iv}" vs "${pv}"`;
              }
            } else if (!kamusReason && eq.reason && eq.reason.toLowerCase().includes("kamus")) {
              kamusReason = eq.reason.replace(/^\(|\)$/g, "").trim();
            }
          }

          if (invPlPairMismatch > 0) {
            discrepancyMsgs.push(
              `${invPlPairMismatch}/${pairs.length} baris berbeda antara Invoice & Packing List${
                invPlSampleDiff ? ` (${invPlSampleDiff})` : ""
              }`
            );
          }
        }

        const unconfirmedMissingDocs = missingActiveDocs.filter(
          (mc) =>
            !(
              mc === "BL" &&
              useBlSummaryMode &&
              blSummaryRows.length > 0 &&
              blSummaryRows.every((sr) => sr.isManualConfirmed)
            )
        );
        if (unconfirmedMissingDocs.length > 0) {
          for (const mc of unconfirmedMissingDocs) {
            disagreeingDocs.add(mc);
          }
          discrepancyMsgs.push(
            `Nilai tidak ditemukan di ${unconfirmedMissingDocs
              .map((c) => STAGE1_DOC_LABELS[c])
              .join(", ")}`
          );
        }

        if (presentActiveDocs.includes("BL")) {
          if (!useBlSummaryMode) {
            let blDiffCount = 0;
            let blSampleDiff: string | undefined;
            for (let pIdx = 0; pIdx < pairs.length; pIdx++) {
              if (itemRows[pIdx]?.isManualConfirmed) continue;
              const p = pairs[pIdx]!;
              const refInv =
                presentActiveDocs.includes("Invoice") && p.inv.present
                  ? getColValFromSide(p.inv.values, colName)
                  : "-";
              const refPl =
                presentActiveDocs.includes("PL") && p.pl.present
                  ? getColValFromSide(p.pl.values, colName)
                  : "-";
              const bv = p.bl.present ? getColValFromSide(p.bl.values, colName) : "-";
              const ref = !isItemCellEmpty(refInv) ? refInv : refPl;
              if (isItemCellEmpty(ref) && isItemCellEmpty(bv)) continue;
              if (isItemCellEmpty(bv) || isItemCellMismatch(ref, bv, colName, equivalencyGroups)) {
                blDiffCount++;
                if (!blSampleDiff) {
                  blSampleDiff = `Baris #${pIdx + 1}: B/L "${bv}" vs "${ref}"`;
                }
                if (presentActiveDocs.includes("Invoice") && presentActiveDocs.includes("PL")) {
                  const invMatchesPl =
                    !isItemCellEmpty(refInv) &&
                    !isItemCellEmpty(refPl) &&
                    isEquivalentMatch(refInv, refPl, colName, equivalencyGroups).isMatch;
                  if (invMatchesPl) {
                    disagreeingDocs.add("BL");
                  } else {
                    if (!isItemCellEmpty(bv)) {
                      const matchesInv =
                        !isItemCellEmpty(refInv) &&
                        isEquivalentMatch(refInv, bv, colName, equivalencyGroups).isMatch;
                      const matchesPl =
                        !isItemCellEmpty(refPl) &&
                        isEquivalentMatch(refPl, bv, colName, equivalencyGroups).isMatch;
                      if (matchesInv && !matchesPl) disagreeingDocs.add("PL");
                      else if (matchesPl && !matchesInv) disagreeingDocs.add("Invoice");
                      else disagreeingDocs.add("BL");
                    } else {
                      disagreeingDocs.add("BL");
                    }
                  }
                } else {
                  for (const pc of presentActiveDocs) {
                    disagreeingDocs.add(pc);
                  }
                }
              }
            }
            if (blDiffCount > 0) {
              discrepancyMsgs.push(
                `${blDiffCount}/${pairs.length} baris B/L berbeda${
                  blSampleDiff ? ` (${blSampleDiff})` : ""
                }`
              );
            }
          } else {
            const keyToken =
              colName === "Jumlah_Coil_Table"
                ? "Qty Coil"
                : colName === "Gross_Weight"
                ? "Gross Weight"
                : colName === "Net_Weight"
                ? "Net Weight"
                : "Komoditi";
            const blIssues: string[] = [];
            for (const sr of blSummaryRows) {
              if (sr.isManualConfirmed) continue;
              if (!sr.bl.present) {
                blIssues.push("Tabel B/L kosong");
              } else {
                const bvCol = getColValFromSide(sr.bl.values, colName);
                if (isItemCellEmpty(bvCol) && !isStage1DocOptional(colDef, "BL")) {
                  blIssues.push(`${colDef.label} wajib ada di B/L`);
                }
                for (const d of sr.discrepancies) {
                  if (d.includes(keyToken) && !blIssues.includes(d)) {
                    blIssues.push(d);
                  }
                }
              }
            }
            if (blIssues.length > 0) {
              disagreeingDocs.add("BL");
              discrepancyMsgs.push(blIssues.join(" • "));
            }
          }
        }

        if (discrepancyMsgs.length === 0) {
          status = "MATCH";
          if (kamusReason) {
            matchReason = kamusReason;
          } else if (skippedOptionalLabels.length > 0) {
            matchReason = `Sesuai antara ${presentActiveDocs
              .map((c) => STAGE1_DOC_LABELS[c])
              .join(", ")} (${skippedOptionalLabels.join(", ")} opsional kosong)`;
          } else if (useBlSummaryMode && presentActiveDocs.includes("BL")) {
            matchReason = `Sesuai antar dokumen Stage 1 (${pairs.length} baris akumulasi cocok dengan B/L)`;
          } else {
            matchReason = `Sesuai antar dokumen Stage 1 (${pairs.length} baris)`;
          }
        } else {
          status = "MISMATCH";
          matchReason = discrepancyMsgs.join(" • ");
        }
      }

      if (isManualConfirmed) {
        status = "MATCH";
        disagreeingDocs.clear();
        matchReason = kamusReason
          ? `Dikonfirmasi manual (Batch ini) • ${kamusReason}`
          : "Dikonfirmasi manual (Batch ini)";
      }
    }

    const firstValidCell =
      STAGE1_DOC_ORDER.map((c) => cells[c]).find((c) => c.applicable && c.docPresent) ||
      STAGE1_DOC_ORDER.map((c) => cells[c]).find((c) => c.detailId > 0);

    const rowEventsMap = new Map<string, ReturnType<typeof getChangeEventsForField>[number]>();
    for (const docCode of colDef.docs) {
      const events = getChangeEventsForField(allBatchEvents, {
        id: rowId,
        fieldName: lockKey,
        label: `Table: ${colDef.label}`,
        docCode,
        supportingKeys: [lockKey, rowId],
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
        new Set(
          activeCompareDocs
            .map((c) => cells[c].value)
            .filter((v) => isStage1CellValuePresent(v))
        )
      );
      const canonicalMatch = /"([^"]+)"/.exec(kamusReason);
      rowHistory.unshift({
        id: `kamus-stage1-table-${colName}`,
        category: "KAMUS",
        categoryLabel: "Kamus Ekuivalensi",
        docType: activeCompareDocs.join("/"),
        fieldName: lockKey,
        fieldLabel: `Table: ${colDef.label}`,
        oldValue: distinctVals.join("  <->  "),
        newValue: canonicalMatch?.[1] ? `Setara: ${canonicalMatch[1]}` : "Setara (Kamus)",
        notes: kamusReason,
        actor: "Sistem (Kamus)",
      });
    }

    return {
      id: rowId,
      number: String(idx + 1),
      label: colDef.label,
      fieldName: colName,
      kuncianKey: lockKey,
      rowType: "TABLE",
      applicableDocs: [...colDef.docs],
      optionalDocs: colDef.optionalDocs ? [...colDef.optionalDocs] : undefined,
      disagreeingDocs: disagreeingDocs.size > 0 ? Array.from(disagreeingDocs) : undefined,
      cells,
      isComparable,
      status,
      isManualConfirmed,
      manualConfirmedBy: manualConfirmEntry?.confirmedBy,
      manualConfirmedAt: manualConfirmEntry?.confirmedAt,
      primaryDetailId: firstValidCell?.detailId || undefined,
      primaryDocCode: firstValidCell?.docCode,
      matchReason,
      kamusReason,
      manualNotes: allFieldNotes,
      changeHistory: rowHistory,
    };
  });

  return { itemRows, blSummaryRows, tableColumnSummaries, tableRows };
}

/**
 * Returns the canonical 10 Table Stage 1 field cards (`Invoice | Packing List | B/L`),
 * matching the exact layout & interaction model of Header Stage 1 rows.
 */
export function buildStage1TableRows(
  batchModel: BatchComparisonModel,
  equivalencyGroups: DbEquivalencyGroup[] = [],
  dataActions?: WorkflowStep[]
): Stage1AlignedRowModel[] {
  return buildStage1ItemComparison(batchModel, equivalencyGroups, dataActions).tableRows;
}

/**
 * Backwards-compatible wrapper returning Stage 1 line-item rows.
 */
export function buildStage1ItemRows(
  batchModel: BatchComparisonModel,
  equivalencyGroups: DbEquivalencyGroup[] = []
): Stage1AlignedItemRowModel[] {
  return buildStage1ItemComparison(batchModel, equivalencyGroups).itemRows;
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
  stage1TableRows?: Stage1AlignedRowModel[];
  stage1ItemRows?: Stage1AlignedItemRowModel[];
  stage1BlSummaryRows?: Stage1BlSummaryRowModel[];
  stage1TableColumnSummaries?: Stage1TableColumnSummaryModel[];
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
    const {
      itemRows: stage1ItemRows,
      blSummaryRows: stage1BlSummaryRows,
      tableColumnSummaries: stage1TableColumnSummaries,
      tableRows: stage1TableRows,
    } = buildStage1ItemComparison(model, equivalencyGroups, dataActions);
    const mismatchCountByDoc: Record<Stage1DocCode, number> = {
      Invoice: 0,
      PL: 0,
      BL: 0,
    };

    const allStage1Rows = [...stage1Rows, ...stage1TableRows];

    for (const row of allStage1Rows) {
      if (row.status === "MISMATCH") {
        const disagreeing =
          row.disagreeingDocs && row.disagreeingDocs.length > 0
            ? row.disagreeingDocs
            : row.applicableDocs;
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
          fieldName: row.rowType === "TABLE" ? `Table: ${row.label}` : row.label,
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

      const comparableForDoc = allStage1Rows.filter((r) => {
        if (
          !r.cells[docCode].applicable ||
          !r.cells[docCode].docPresent ||
          (r.status !== "MATCH" && r.status !== "MISMATCH")
        ) {
          return false;
        }
        const isOpt = r.optionalDocs?.includes(docCode);
        if (isOpt && !isStage1CellValuePresent(r.cells[docCode].value) && r.status !== "MISMATCH") {
          return false;
        }
        return true;
      });
      const misCount = mismatchCountByDoc[docCode];
      const totalForDoc = comparableForDoc.length;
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

    const matchedFields = allStage1Rows.filter((r) => r.status === "MATCH").length;
    const mismatchedFields = allStage1Rows.filter((r) => r.status === "MISMATCH").length;
    if (mismatchedFields > 0) {
      hasAnyMismatch = true;
    }

    const activeRowCount = allStage1Rows.filter(
      (r) => r.cells.Invoice.docPresent || r.cells.PL.docPresent || r.cells.BL.docPresent
    ).length;
    const totalFields =
      matchedFields + mismatchedFields > 0 ? matchedFields + mismatchedFields : activeRowCount;

    let overallStatus: "Matching" | "Mismatching" | "Proses" = "Matching";
    if (!hasAnySupporting || hasAnyProses) {
      overallStatus = "Proses";
    } else if (hasAnyMismatch) {
      overallStatus = "Mismatching";
    } else {
      overallStatus = "Matching";
    }

    const stage1Kuncian = resolveStage1Kuncian(allStage1Rows, rawBatch?.stageSnapshots);

    return {
      status: overallStatus,
      docStatuses,
      totalFields,
      matchedFields,
      mismatchedFields,
      docs: docsSummary,
      allFields,
      stage1Rows,
      stage1TableRows,
      stage1ItemRows,
      stage1BlSummaryRows,
      stage1TableColumnSummaries,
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