import { isEquivalentMatch, type DbEquivalencyGroup } from "./valueEquivalency";
import type { ManualNote } from "~/app/matching/_components/detailTypes";
import { hasIncompleteBatchDetails } from "./workflowStatus";

export interface FieldComparisonResult {
  documentType: string;
  fieldName: string;
  pibValue: string;
  targetValue: string;
  status: "MATCH" | "MISMATCH" | "INFO";
  isMatch: boolean;
  usedActionValue: boolean;
  notes: string;
  acuanDocument?: string;
}

export interface StandardLineItem {
  itemIndex: number;
  hsCode: string;
  partNo: string;
  spec: string;
  size: string;
  desc: string;
  qty: string;
  unit: string;
  netWeight: string;
  grossWeight: string;
  price: string;
  coilNo?: string;
  heatNo?: string;
  originCriterion?: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  raw: Record<string, any>;
  usedAction: boolean;
  actionNotes?: Record<string, { original: string; transformed: string; note: string }>;
  manualNotes?: ManualNote[];
}

export interface MatchedItemResult {
  pibItemIndex: number;
  pibItem: StandardLineItem;
  targetDocType: string;
  targetItemIndex?: number;
  targetItem?: StandardLineItem;
  isMatch: boolean;
  hsCodeMatch: boolean;
  partMatch: boolean;
  qtyMatch: boolean;
  weightMatch: boolean;
  priceMatch?: boolean;
  discrepancies: string[];
}

export interface CanonicalBatchReport {
  batchId: string;
  status: "MATCHING" | "MISMATCHING" | "PROSES";
  uiStatus: "Matching" | "Mismatching" | "Proses";
  headerComparison: Record<string, FieldComparisonResult[]>;
  itemComparison: Record<string, MatchedItemResult[]>;
  allFields: FieldComparisonResult[];
  mismatches: FieldComparisonResult[];
  itemMismatches: MatchedItemResult[];
  summary: {
    totalDocuments: number;
    matchedDocuments: number;
    totalPibItems: number;
    matchedPibItems: number;
    discrepancyCount: number;
  };
}

/**
 * Normalizes field names for flexible key matching.
 * Handles spaces, underscores, casing.
 */
function normKey(k: string): string {
  return k.toLowerCase().replace(/[\s_-]+/g, "");
}

/**
 * Extracts a value from a fields object with case-insensitive and alias lookup.
 * Prioritizes [key]_action over original [key].
 */
export function getFieldVal(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  fields: Record<string, any> | undefined | null,
  ...keys: string[]
): { value: string; usedAction: boolean; originalValue?: string } {
  if (!fields || typeof fields !== "object") {
    return { value: "-", usedAction: false };
  }

  // Helper to find raw value for keys
  const findRawVal = (): string | undefined => {
    for (const k of keys) {
      if (fields[k] !== undefined && fields[k] !== null && String(fields[k]).trim() !== "") {
        const rawVal = fields[k];
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const strVal = typeof rawVal === "object" && rawVal !== null ? (rawVal as any).value : rawVal;
        if (strVal !== undefined && strVal !== null && String(strVal).trim() !== "") {
          return String(strVal);
        }
      }
    }
    for (const k of keys) {
      const cleanK = normKey(k);
      for (const [fk, fv] of Object.entries(fields)) {
        if (fv === undefined || fv === null || String(fv).trim() === "") continue;
        const lower = fk.toLowerCase().trim();
        if (!lower.endsWith("_action") && !lower.endsWith(" action")) {
          if (normKey(fk) === cleanK) {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const strVal = typeof fv === "object" && fv !== null ? (fv as any).value : fv;
            if (strVal !== undefined && strVal !== null && String(strVal).trim() !== "") {
              return String(strVal);
            }
          }
        }
      }
    }
    return undefined;
  };

  // 1. First priority: Check exact _action keys in requested order
  for (const k of keys) {
    const actionKey = `${k}_action`;
    if (fields[actionKey] !== undefined && fields[actionKey] !== null && String(fields[actionKey]).trim() !== "") {
      const rawVal = fields[actionKey];
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const strVal = typeof rawVal === "object" && rawVal !== null ? (rawVal as any).value : rawVal;
      if (strVal !== undefined && strVal !== null && String(strVal).trim() !== "") {
        const transVal = String(strVal);
        const origVal = findRawVal();
        return { value: transVal, usedAction: true, originalValue: origVal };
      }
    }
    const spaceActionKey = `${k} action`;
    if (fields[spaceActionKey] !== undefined && fields[spaceActionKey] !== null && String(fields[spaceActionKey]).trim() !== "") {
      const rawVal = fields[spaceActionKey];
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const strVal = typeof rawVal === "object" && rawVal !== null ? (rawVal as any).value : rawVal;
      if (strVal !== undefined && strVal !== null && String(strVal).trim() !== "") {
        const transVal = String(strVal);
        const origVal = findRawVal();
        return { value: transVal, usedAction: true, originalValue: origVal };
      }
    }
  }

  // 2. Normalized _action keys
  for (const k of keys) {
    const cleanK = normKey(k);
    for (const [fk, fv] of Object.entries(fields)) {
      if (fv === undefined || fv === null || String(fv).trim() === "") continue;
      const lower = fk.toLowerCase().trim();
      if (lower.endsWith("_action") || lower.endsWith(" action")) {
        const baseKey = normKey(lower.replace(/(_action|\s+action)$/i, ""));
        if (baseKey === cleanK) {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const strVal = typeof fv === "object" && fv !== null ? (fv as any).value : fv;
          if (strVal !== undefined && strVal !== null && String(strVal).trim() !== "") {
            const transVal = String(strVal);
            const origVal = findRawVal();
            return { value: transVal, usedAction: true, originalValue: origVal };
          }
        }
      }
    }
  }

  // 3. Exact raw key lookup
  for (const k of keys) {
    if (fields[k] !== undefined && fields[k] !== null && String(fields[k]).trim() !== "") {
      const rawVal = fields[k];
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const strVal = typeof rawVal === "object" && rawVal !== null ? (rawVal as any).value : rawVal;
      if (strVal !== undefined && strVal !== null && String(strVal).trim() !== "") {
        return { value: String(strVal), usedAction: false };
      }
    }
  }

  // 4. Normalized raw key lookup
  for (const k of keys) {
    const cleanK = normKey(k);
    for (const [fk, fv] of Object.entries(fields)) {
      if (fv === undefined || fv === null || String(fv).trim() === "") continue;
      const lower = fk.toLowerCase().trim();
      if (!lower.endsWith("_action") && !lower.endsWith(" action")) {
        if (normKey(fk) === cleanK) {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const strVal = typeof fv === "object" && fv !== null ? (fv as any).value : fv;
          if (strVal !== undefined && strVal !== null && String(strVal).trim() !== "") {
            return { value: String(strVal), usedAction: false };
          }
        }
      }
    }
  }

  return { value: "-", usedAction: false };
}

/**
 * Shorthand helper returning just the string value.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function getVal(fields: Record<string, any> | undefined | null, ...keys: string[]): string {
  return getFieldVal(fields, ...keys).value;
}

/**
 * Extracts a line item field, prioritizing [key]_action over raw [key].
 */
export function getItemField(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  row: Record<string, any> | undefined | null,
  ...keys: string[]
): { value: string; usedAction: boolean; originalValue?: string } {
  return getFieldVal(row, ...keys);
}

/**
 * Extracts a standardized line item from a table row of any document type.
 */
export function extractStandardLineItem(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  row: Record<string, any> | undefined | null,
  index = 0,
  _docType = "pib"
): StandardLineItem {
  if (!row || typeof row !== "object") {
    return {
      itemIndex: index,
      hsCode: "",
      partNo: "",
      spec: "",
      size: "",
      desc: "",
      qty: "",
      unit: "",
      netWeight: "",
      grossWeight: "",
      price: "",
      raw: {},
      usedAction: false,
    };
  }

  let usedAction = false;
  const actionNotes: Record<string, { original: string; transformed: string; note: string }> = {};

  // getF: resolve field value, prioritizing _action keys over raw, and record unique transformations.
  // The pre-scan loop has been removed to avoid duplicate actionNotes entries — getF already covers
  // all named fields with dedup checking by (original, transformed) pair value.
  const getF = (label: string, ...keys: string[]) => {
    const res = getItemField(row, ...keys);
    if (res.usedAction) {
      usedAction = true;
      if (res.originalValue && res.originalValue !== res.value) {
        const alreadyExists = Object.values(actionNotes).some(
          (an) =>
            an.original.trim() === res.originalValue!.trim() &&
            an.transformed.trim() === res.value.trim()
        );
        if (!alreadyExists) {
          actionNotes[label] = {
            original: res.originalValue,
            transformed: res.value,
            note: `Data Action: "${res.originalValue}" -> "${res.value}"`,
          };
        }
      }
    }
    return res.value === "-" ? "" : res.value;
  };

  const hsCode = getF("hsCode", "Pos_Tarif", "HS_Code", "HS", "Pos Tarif", "hs code", "pos_tarif");
  const partNo = getF("partNo", "Kode_Barang", "Part_No", "No_Part", "Kode Barang", "part no", "part_no", "no part");
  const spec = getF("spec", "Spesifikasi_Grade", "Spek_Material", "Specification", "Spec", "Spesifikasi", "grade");
  const size = getF("size", "Ukuran_Barang", "Size", "Dimensi", "Ukuran", "dimension");
  const desc = getF("desc", "Uraian_Barang", "Description", "Desc", "Part_Desc", "Uraian", "deskripsi barang");
  const qty = getF("qty", "Jumlah_Satuan_Barang", "Jumlah_Satuan_Coil", "Satuan_Coil", "Jumlah_Barang", "QTY", "Jumlah", "qty", "jumlah coil");
  const unit = getF("unit", "Jenis_Satuan", "Unit", "Satuan", "sat");
  const netWeight = getF("netWeight", "Net_Weight", "Berat_Bersih_Item", "Total_Net_Weight", "Berat_Bersih", "weight", "net weight", "berat kuantitas", "berat_kuantitas");
  const grossWeight = getF("grossWeight", "Gross_Weight", "Total_Gross_Weight", "Berat_Kotor", "gross weight");
  const price = getF("price", "Harga_Satuan", "Price", "Unit_Price", "unit price");
  const coilNo = getF("coilNo", "No_Coil", "Coil_No", "Coil_Number", "Marks", "marks", "coil no");
  const heatNo = getF("heatNo", "No_Heat", "Heat_No", "Heat_Number", "heat no");
  const originCriterion = getF("originCriterion", "Kriteria_Asal_Barang", "Origin_Criterion", "kriteria asal barang");

  return {
    itemIndex: index,
    hsCode,
    partNo,
    spec,
    size,
    desc,
    qty,
    unit,
    netWeight,
    grossWeight,
    price,
    coilNo: coilNo || undefined,
    heatNo: heatNo || undefined,
    originCriterion: originCriterion || undefined,
    raw: row,
    usedAction,
    actionNotes: Object.keys(actionNotes).length > 0 ? actionNotes : undefined,
  };
}

/**
 * Strict Item-Level Matcher: compares supporting document items against PIB reference items.
 * ELIMINATES false auto-matches:
 * - NO row-index fallback (Pass 4 removed).
 * - NO match on HS code alone when quantity/weight is empty or differing.
 */
/**
 * Strict Item-Level Matcher: compares supporting document items against PIB reference items.
 * ELIMINATES false auto-matches:
 * - NO row-index fallback (Pass 4 removed).
 * - NO match on HS code alone when quantity/weight is empty or differing.
 * - Prioritizes size/dimensions, part number/grade, and HS code + quantity.
 */
// Helper to normalize dimensions / sizes for robust cross-document comparison
export function cleanDimension(s?: string | null): string {
  if (!s) return "";
  let str = String(s).toLowerCase();
  // OCR fix: "1. O" or "1. o" -> "1.0"
  str = str.replace(/\.\s*[oO]/gi, ".0");
  // Remove unit "mm" (with or without spaces/boundary)
  str = str.replace(/mm/gi, "");
  // Remove other units if tokenized
  str = str.replace(/\b(?:cm|mtr|m|inch)\b/gi, "");
  // Normalize 'x' or '*' separators
  str = str.replace(/[*×]/g, "x");
  // Remove all whitespace
  str = str.replace(/\s+/g, "");
  // Keep only alphanumeric and dots
  str = str.replace(/[^a-z0-9.]/g, "");
  return str;
}

export function matchDocumentItemsStrict(
  pibItems: StandardLineItem[],
  targetItems: StandardLineItem[],
  targetDocType: string,
  customRules?: DbEquivalencyGroup[]
): MatchedItemResult[] {
  const matchedPibIndices = new Set<number>();
  const matchedTargetIndices = new Set<number>();
  const results: MatchedItemResult[] = [];

  const isWl = targetDocType.toLowerCase() === "wl" || targetDocType.toLowerCase().includes("weight");
  const isBl = targetDocType.toLowerCase() === "bl" || targetDocType.toLowerCase().includes("lading");

  // For Weight List (WL), items represent individual coils.
  // Verify each coil row has both coil identifier and weight without silent fallbacks.
  if (isWl) {
    for (let t = 0; t < targetItems.length; t++) {
      const tItem = targetItems[t]!;
      const hasCoil = Boolean((tItem.coilNo && tItem.coilNo.trim()) || (tItem.partNo && tItem.partNo.trim()));
      const rowHasWeight = Boolean((tItem.netWeight && tItem.netWeight.trim()) || (tItem.grossWeight && tItem.grossWeight.trim()));
      const isMatch = hasCoil && rowHasWeight;
      results.push({
        pibItemIndex: Math.min(t, Math.max(0, pibItems.length - 1)),
        pibItem: pibItems[Math.min(t, Math.max(0, pibItems.length - 1))] || pibItems[0]!,
        targetDocType,
        targetItemIndex: t,
        targetItem: tItem,
        isMatch,
        hsCodeMatch: true,
        partMatch: hasCoil,
        qtyMatch: true,
        weightMatch: rowHasWeight,
        discrepancies: isMatch ? [] : [`Data coil baris #${t + 1} tidak lengkap`],
      });
    }
    return results;
  }

  // For Bill of Lading (BL), items represent the aggregate shipment container/package cargo.
  if (isBl) {
    for (let t = 0; t < targetItems.length; t++) {
      const tItem = targetItems[t]!;
      const hasMarks = Boolean((tItem.coilNo && tItem.coilNo.trim()) || (tItem.partNo && tItem.partNo.trim()) || (tItem.desc && tItem.desc.trim()));
      results.push({
        pibItemIndex: 0,
        pibItem: pibItems[0] || {
          itemIndex: 0,
          hsCode: "-",
          partNo: "-",
          spec: "-",
          size: "-",
          desc: "-",
          qty: "-",
          unit: "-",
          netWeight: "-",
          grossWeight: "-",
          price: "-",
          raw: {},
          usedAction: false,
        },
        targetDocType,
        targetItemIndex: t,
        targetItem: tItem,
        isMatch: hasMarks,
        hsCodeMatch: true,
        partMatch: true,
        qtyMatch: true,
        weightMatch: true,
        discrepancies: hasMarks ? [] : [`Cargo BL baris #${t + 1} tidak memiliki marks`],
      });
    }
    return results;
  }

  const isBlank = (v?: string | null) => !v || v === "-" || !String(v).trim();
  const isStrictFieldEqual = (a?: string | null, b?: string | null, fieldName?: string) => {
    if (isBlank(a) || isBlank(b)) return false;
    return isEquivalentMatch(a, b, fieldName, customRules).isMatch;
  };

  // Helper to determine if an item key matches between PIB and target document strictly via exact/Kamus matching
  const isKeyMatch = (p: StandardLineItem, t: StandardLineItem) => {
    // 1. Size / Dimensions exact or Kamus match
    if (!isBlank(p.size) && !isBlank(t.size)) {
      if (!isStrictFieldEqual(p.size, t.size, "Ukuran_Barang")) {
        return false;
      }
      if (
        !isBlank(p.spec) &&
        !isBlank(t.spec) &&
        !isStrictFieldEqual(p.spec, t.spec, "Spesifikasi_Grade")
      ) {
        return false;
      }
      return true;
    }

    // 2. Part Number / Kode Barang exact or Kamus match
    if (!isBlank(p.partNo) && !isBlank(t.partNo) && isStrictFieldEqual(p.partNo, t.partNo, "Kode_Barang")) {
      return true;
    }

    return false;
  };

  // Target-Driven Line Item Matching:
  // Dokumen pembanding (targetItems) adalah patokan / acuan daftar baris yang harus divalidasi.
  // PIB bertindak sebagai validator yang mencocokkan tiap baris dokumen pembanding.
  for (let t = 0; t < targetItems.length; t++) {
    const tItem = targetItems[t]!;
    let bestPibIdx = -1;

    // 1. Strict Key (Size / Part) Match
    for (let p = 0; p < pibItems.length; p++) {
      if (matchedPibIndices.has(p)) continue;
      if (isKeyMatch(pibItems[p]!, tItem)) {
        bestPibIdx = p;
        break;
      }
    }

    // 2. Material Specification / Grade Match
    if (bestPibIdx === -1 && !isBlank(tItem.spec)) {
      for (let p = 0; p < pibItems.length; p++) {
        if (matchedPibIndices.has(p)) continue;
        if (!isBlank(pibItems[p]!.spec) && isStrictFieldEqual(pibItems[p]!.spec, tItem.spec, "Spesifikasi_Grade")) {
          bestPibIdx = p;
          break;
        }
      }
    }

    // 3. HS Code + Quantity Exact Match
    if (bestPibIdx === -1 && !isBlank(tItem.hsCode) && !isBlank(tItem.qty)) {
      for (let p = 0; p < pibItems.length; p++) {
        if (matchedPibIndices.has(p)) continue;
        const pItem = pibItems[p]!;
        if (
          isStrictFieldEqual(pItem.hsCode, tItem.hsCode, "Pos_Tarif") &&
          isStrictFieldEqual(pItem.qty, tItem.qty, "Jumlah_Barang")
        ) {
          if (!isBlank(pItem.size) && !isBlank(tItem.size) && !isStrictFieldEqual(pItem.size, tItem.size, "Ukuran_Barang")) continue;
          if (!isBlank(pItem.partNo) && !isBlank(tItem.partNo) && !isStrictFieldEqual(pItem.partNo, tItem.partNo, "Kode_Barang")) continue;
          bestPibIdx = p;
          break;
        }
      }
    }

    if (bestPibIdx !== -1) {
      matchedPibIndices.add(bestPibIdx);
      matchedTargetIndices.add(t);
      const pItem = pibItems[bestPibIdx]!;

      const qtyMatched = isBlank(pItem.qty) || isBlank(tItem.qty) || isStrictFieldEqual(pItem.qty, tItem.qty, "Jumlah_Barang");
      const weightMatched = isBlank(pItem.netWeight) || isBlank(tItem.netWeight) || isStrictFieldEqual(pItem.netWeight, tItem.netWeight, "Net_Weight");
      const hsMatched = isBlank(pItem.hsCode) || isBlank(tItem.hsCode) || isStrictFieldEqual(pItem.hsCode, tItem.hsCode, "Pos_Tarif");
      const partMatched = isBlank(pItem.partNo) || isBlank(tItem.partNo) || isStrictFieldEqual(pItem.partNo, tItem.partNo, "Kode_Barang");
      const priceMatched = isBlank(pItem.price) || isBlank(tItem.price) || isStrictFieldEqual(pItem.price, tItem.price, "Harga_Satuan");

      const discrepancies: string[] = [];
      if (!isBlank(pItem.hsCode) && !isBlank(tItem.hsCode) && !hsMatched) {
        discrepancies.push(`HS Code berbeda: PIB "${pItem.hsCode}" ≠ ${targetDocType} "${tItem.hsCode}"`);
      }
      if (!isBlank(pItem.partNo) && !isBlank(tItem.partNo) && !partMatched) {
        discrepancies.push(`Part No berbeda: PIB "${pItem.partNo}" ≠ ${targetDocType} "${tItem.partNo}"`);
      }
      if (!isBlank(pItem.qty) && !isBlank(tItem.qty) && !qtyMatched) {
        discrepancies.push(`Jumlah Qty berbeda: PIB "${pItem.qty}" ≠ ${targetDocType} "${tItem.qty}"`);
      }
      if (!isBlank(pItem.netWeight) && !isBlank(tItem.netWeight) && !weightMatched) {
        discrepancies.push(`Berat berbeda: PIB "${pItem.netWeight}" ≠ ${targetDocType} "${tItem.netWeight}"`);
      }
      if (!isBlank(pItem.price) && !isBlank(tItem.price) && !priceMatched) {
        discrepancies.push(`Harga satuan berbeda: PIB "${pItem.price}" ≠ ${targetDocType} "${tItem.price}"`);
      }

      results.push({
        pibItemIndex: bestPibIdx,
        pibItem: pItem,
        targetDocType,
        targetItemIndex: t,
        targetItem: tItem,
        isMatch: discrepancies.length === 0,
        hsCodeMatch: hsMatched,
        partMatch: partMatched,
        qtyMatch: qtyMatched,
        weightMatch: weightMatched,
        priceMatch: priceMatched,
        discrepancies,
      });
    } else {
      results.push({
        pibItemIndex: -1,
        pibItem: {
          itemIndex: -1,
          hsCode: "-",
          partNo: "-",
          spec: "-",
          size: "-",
          desc: "-",
          qty: "-",
          unit: "-",
          netWeight: "-",
          grossWeight: "-",
          price: "-",
          raw: {},
          usedAction: false,
        },
        targetDocType,
        targetItemIndex: t,
        targetItem: tItem,
        isMatch: false,
        hsCodeMatch: false,
        partMatch: false,
        qtyMatch: false,
        weightMatch: false,
        discrepancies: [`Item pembanding baris #${t + 1} tidak ditemukan di PIB`],
      });
    }
  }

  return results;
}

/**
 * Parses JSON isi safely into fields and table.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function parseDocIsi(isi?: string | null): {
  fields: Record<string, any>;
  table: Array<Record<string, any>>;
  manualMatches?: Record<string, any>;
} {
  if (!isi || typeof isi !== "string" || !isi.trim()) {
    return { fields: {}, table: [], manualMatches: {} };
  }
  try {
    const parsed = JSON.parse(isi);
    return {
      fields: (parsed?.fields && typeof parsed.fields === "object" ? parsed.fields : {}) as Record<string, any>,
      table: (Array.isArray(parsed?.table) ? parsed.table : []) as Array<Record<string, any>>,
      manualMatches: (parsed?.manualMatches && typeof parsed.manualMatches === "object" ? parsed.manualMatches : {}) as Record<string, any>,
    };
  } catch {
    return { fields: {}, table: [], manualMatches: {} };
  }
}

/**
 * Compares a single field between PIB and a supporting document.
 * Adheres strictly to the rule: missing values ("-", "", undefined) NEVER evaluate to true.
 */
export function compareFieldStrict(
  docType: string,
  fieldName: string,
  pibVal: string,
  compVal: string,
  usedAction = false,
  customRules?: DbEquivalencyGroup[],
  _isCritical = false
): FieldComparisonResult {
  const rawPibStr = pibVal ?? "";
  const rawCompStr = compVal ?? "";
  const isPibBlank = !rawPibStr.trim() || rawPibStr.trim() === "-";
  const isCompBlank = !rawCompStr.trim() || rawCompStr.trim() === "-";

  // Missing values: if both are missing, INFO. If one is present and the other missing, MISMATCH!
  if (isPibBlank && isCompBlank) {
    return {
      documentType: docType,
      fieldName,
      pibValue: "-",
      targetValue: "-",
      status: "INFO",
      isMatch: false,
      usedActionValue: usedAction,
      notes: `Field ${fieldName} tidak tercantum pada kedua dokumen`,
    };
  }

  if (isPibBlank || isCompBlank) {
    const sPibDisp = isPibBlank ? "-" : rawPibStr;
    const sCompDisp = isCompBlank ? "-" : rawCompStr;
    const note = isPibBlank
      ? `Field ${fieldName} tidak tercantum pada dokumen PIB acuan`
      : `Field ${fieldName} tidak ditemukan pada ${docType}`;

    return {
      documentType: docType,
      fieldName,
      pibValue: sPibDisp,
      targetValue: sCompDisp,
      status: "MISMATCH",
      isMatch: false,
      usedActionValue: usedAction,
      notes: note,
    };
  }

  const sPib = rawPibStr;
  const sComp = rawCompStr;

  const eq = isEquivalentMatch(sPib, sComp, fieldName, customRules);
  if (eq.isMatch) {
    return {
      documentType: docType,
      fieldName,
      pibValue: sPib,
      targetValue: sComp,
      status: "MATCH",
      isMatch: true,
      usedActionValue: usedAction,
      notes: eq.reason ? `Cocok (${eq.reason})` : "Cocok (Matching)",
    };
  }

  return {
    documentType: docType,
    fieldName,
    pibValue: sPib,
    targetValue: sComp,
    status: "MISMATCH",
    isMatch: false,
    usedActionValue: usedAction,
    notes: `Perbedaan Nilai: PIB ("${sPib}") ≠ ${docType} ("${sComp}")`,
  };
}

/**
 * Evaluates the full canonical matching report across all 7 USC documents.
 * This is the SINGLE CANONICAL TRUTH used by Webhook, REST API, and UI.
 */
export function evaluateCanonicalBatchMatching(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  details: Array<{ fileType: string; isi?: string | null; [key: string]: any }>,
  totalFile?: number,
  batchId = "0",
  customRules?: DbEquivalencyGroup[]
): CanonicalBatchReport {
  if (
    !details ||
    !Array.isArray(details) ||
    details.length === 0 ||
    hasIncompleteBatchDetails({ totalFile, details })
  ) {
    return createEmptyReport(batchId, "PROSES");
  }

  // 1. Identify PIB reference document
  const pibDet = details.find((d) => {
    const ft = (d.fileType || "").trim().toLowerCase();
    return ft === "pib" || ft.includes("file acuan") || ft.startsWith("pib");
  });

  // Engine now strictly evaluates ONLY 2 supporting documents: Commercial Invoice and Bill of Lading
  const isInvoiceDoc = (ft: string) => ft.includes("invoice") || ft === "ci";
  const isBlDoc = (ft: string) => ft === "bl" || ft.includes("lading") || ft.includes("ladding") || (ft.includes("bl") && !ft.includes("wl"));

  const supportingDetails = details.filter((d) => {
    const ft = (d.fileType || "").trim().toLowerCase();
    if (ft === "pib" || ft.includes("file acuan") || ft.startsWith("pib")) return false;
    return isInvoiceDoc(ft) || isBlDoc(ft);
  });

  if (!pibDet || supportingDetails.length === 0) {
    return createEmptyReport(batchId, "PROSES");
  }

  // Completeness check for active documents (PIB + Invoice + BL)
  const activeDetails = [pibDet, ...supportingDetails];
  const filledActiveCount = activeDetails.filter((d) => {
    if (!d.isi || typeof d.isi !== "string" || !d.isi.trim()) return false;
    try {
      const p = JSON.parse(d.isi);
      const hasFields = p?.fields && Object.keys(p.fields).length > 0 && Object.values(p.fields).some((v) => v && String(v).trim() !== "" && String(v).trim() !== "-");
      const hasTable = Array.isArray(p?.table) && p.table.length > 0;
      return hasFields || hasTable;
    } catch {
      return false;
    }
  }).length;

  if (filledActiveCount < activeDetails.length) {
    return createEmptyReport(batchId, "PROSES");
  }

  const pibData = parseDocIsi(pibDet.isi);

  const headerComparison: Record<string, FieldComparisonResult[]> = {};
  const itemComparison: Record<string, MatchedItemResult[]> = {};
  const allFields: FieldComparisonResult[] = [];
  const mismatches: FieldComparisonResult[] = [];

  let matchedDocsCount = 0;

  // 2. Compare each supporting document (Invoice and BL only) against PIB
  for (const det of supportingDetails) {
    const ftRaw = (det.fileType || "").trim();
    const ft = ftRaw.toLowerCase();
    const data = parseDocIsi(det.isi);
    const docFields: FieldComparisonResult[] = [];

    // Helper to evaluate and record a header field check strictly from header fields (no table[0] fallback)
    const checkH = (fieldName: string, pibKeys: string[], targetKeys: string[], isCritical = false) => {
      const cleanField = fieldName.toLowerCase().replace(/[^a-z0-9]/g, "");
      const isManualConfirmed = Boolean(
        data.manualMatches?.[fieldName]?.confirmed ||
        data.manualMatches?.[cleanField]?.confirmed ||
        pibData.manualMatches?.[fieldName]?.confirmed ||
        pibData.manualMatches?.[cleanField]?.confirmed
      );

      const targetRes = getFieldVal(data.fields, ...targetKeys);

      // If target field is missing from this supporting doc
      if (!targetRes.value || targetRes.value === "-") {
        const pibRes = getFieldVal(pibData.fields, ...pibKeys);
        let res = compareFieldStrict(ftRaw, fieldName, pibRes.value, "-", false, customRules, isCritical);
        if (isManualConfirmed) {
          res = {
            ...res,
            status: "MATCH",
            notes: "Dikonfirmasi manual (Batch ini)",
          };
        }
        docFields.push(res);
        allFields.push(res);
        if (res.status === "MISMATCH") mismatches.push(res);
        return;
      }

      // Check candidate pibKeys: pick the first one that MATCHES, or fallback to the first candidate that has a value
      let bestRes: FieldComparisonResult | null = null;
      for (const pk of pibKeys) {
        const candPib = getFieldVal(pibData.fields, pk);
        if (candPib.value && candPib.value !== "-") {
          const candComparison = compareFieldStrict(
            ftRaw,
            fieldName,
            candPib.value,
            targetRes.value,
            candPib.usedAction || targetRes.usedAction,
            customRules,
            isCritical
          );
          if (candComparison.status === "MATCH") {
            bestRes = candComparison;
            break;
          }
          if (!bestRes) {
            bestRes = candComparison;
          }
        }
      }

      if (!bestRes) {
        bestRes = compareFieldStrict(ftRaw, fieldName, "-", targetRes.value, false, customRules, isCritical);
      }

      if (isManualConfirmed) {
        bestRes = {
          ...bestRes,
          status: "MATCH",
          notes: "Dikonfirmasi manual (Batch ini)",
        };
      }

      docFields.push(bestRes);
      allFields.push(bestRes);
      if (bestRes.status === "MISMATCH") {
        mismatches.push(bestRes);
      }
    };

    // ─── Commercial Invoice (CI) ──────────────────────────────────────────────
    if (isInvoiceDoc(ft)) {
      checkH("Identitas_Penjual", ["Identitas_Penjual", "Nama_Penjual"], ["Identitas_Penjual"], false);
      checkH("No_Invoice", ["No_Invoice"], ["No_Invoice"], false);
      checkH("Tanggal_Invoice", ["Tanggal_Invoice"], ["Tanggal_Invoice"], false);
      checkH("Valuta", ["Valuta"], ["Mata_Uang", "Valuta"], false);
      checkH("Incoterms_Lokasi", ["Incoterms_Lokasi", "Incoterms", "Terms_of_Delivery", "Cara_Penyerahan"], ["Incoterms_Lokasi"], false);
      checkH("Jumlah_Coil", ["Jumlah_Coil"], ["Jumlah_Coil"], true);
      checkH("Berat_Bersih", ["Berat_Bersih"], ["Net_Weight"], true);
      checkH("Berat_Kotor", ["Berat_Kotor"], ["Gross_Weight"], true);
      checkH("Uraian_Barang", ["Uraian_Barang"], ["Deskripsi_Barang"], false);
      checkH("Ukuran_Barang", ["Ukuran_Barang"], ["Ukuran_Barang"], false);
      checkH("Spesifikasi_Grade", ["Spesifikasi_Grade"], ["Spesifikasi"], false);
    }
    // ─── Bill of Lading (BL) ─────────────────────────────────────────────────
    else if (isBlDoc(ft)) {
      checkH("Identitas_Pengirim", ["Identitas_Pengirim", "Nama_Pengirim"], ["Shipper"], false);
      checkH("Pemilik_Barang", ["Pemilik_Barang", "Nama_Importir"], ["Consignee"], false);
      checkH("Moda", ["Moda", "Nama_Sarana_Pengangkut", "Nama_Sarana_Pengangkutan"], ["Vessel_Name"], false);
      checkH("Pelabuhan_Asal", ["Pelabuhan_Muat", "Pelabuhan_Asal"], ["Pelabuhan_Asal", "Port_of_Loading"], false);
      checkH("Pelabuhan_Tujuan", ["Pelabuhan_Tujuan"], ["Pelabuhan_Tujuan", "Port_of_Discharge"], false);
      checkH("No_BL", ["No_BL"], ["No_BL"], false);
      checkH("Tanggal_BL", ["Tanggal_BL"], ["Tanggal_BL"], false);
    }

    headerComparison[ftRaw] = docFields;

    // 4. In matching section, only header fields are evaluated
    itemComparison[ftRaw] = [];

    const hasDocHeaderMismatch = docFields.some((f) => f.status === "MISMATCH");
    if (!hasDocHeaderMismatch && docFields.length > 0) {
      matchedDocsCount++;
    }
  }

  // 5. Overall Status Calculation
  // Evaluated strictly based on header field mismatches
  const hasDiscrepancy = mismatches.length > 0;
  const overallStatus = hasDiscrepancy ? "MISMATCHING" : "MATCHING";
  const uiStatus = hasDiscrepancy ? "Mismatching" : "Matching";

  return {
    batchId,
    status: overallStatus,
    uiStatus,
    headerComparison,
    itemComparison: {},
    allFields,
    mismatches,
    itemMismatches: [],
    summary: {
      totalDocuments: details.length,
      matchedDocuments: matchedDocsCount + 1, // +1 for PIB
      totalPibItems: 0,
      matchedPibItems: 0,
      discrepancyCount: mismatches.length,
    },
  };
}

function createEmptyReport(
  batchId: string,
  status: "MATCHING" | "MISMATCHING" | "PROSES"
): CanonicalBatchReport {
  return {
    batchId,
    status,
    uiStatus: status === "MATCHING" ? "Matching" : status === "MISMATCHING" ? "Mismatching" : "Proses",
    headerComparison: {},
    itemComparison: {},
    allFields: [],
    mismatches: [],
    itemMismatches: [],
    summary: {
      totalDocuments: 0,
      matchedDocuments: 0,
      totalPibItems: 0,
      matchedPibItems: 0,
      discrepancyCount: 0,
    },
  };
}
