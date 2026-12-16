import type {
  Stage1AlignedItemRowModel,
  Stage1AlignedRowModel,
  Stage1BlSummaryRowModel,
} from "~/app/matching/_components/detailTypes";
import type { Stage1SpreadsheetRow } from "~/app/matching/_components/Stage1LineItemsTables";
import type { ReportedItemInput } from "./vendorReportTemplates";
import type { Stage1KuncianResolutionResult } from "~/utils/stageLocks";
import { STAGE1_DOC_ORDER, STAGE1_DOC_LABELS, type Stage1DocCode } from "~/utils/stage1Config";
import { getStage1CellComparisonStatus } from "~/app/matching/_components/detailAdapter";
import type { DbEquivalencyGroup } from "~/utils/valueEquivalency";
import { normalizeDocCode, type DocCode } from "./vendorReportConstants";

export interface VendorReportBundleAttachment {
  detailId: number;
  docCode: DocCode | string;
  docNumber?: string;
  attachmentFileName: string;
  attachmentPath?: string;
  reportedItems: ReportedItemInput[];
}

export interface VendorReportRecord {
  id: string;
  batchId: string;
  detailId: number;
  docCode: string;
  vendorId?: string | null;
  vendor?: { id: string; name: string } | null;
  recipientEmail: string;
  ccEmails: string[];
  subject: string;
  bodyText: string;
  userNote?: string | null;
  reportedItemsJson: ReportedItemInput[];
  attachmentFileName: string;
  attachmentPath: string;
  bundleAttachmentsJson?: VendorReportBundleAttachment[] | null;
  status: "SENT" | "FAILED" | "RESOLVED" | string;
  sentById?: string | null;
  sentByName: string;
  sentAt?: string | null;
  errorMessage?: string | null;
  createdAt: string;
}

export interface ReportDocumentOption {
  detailId: number;
  docCode: Stage1DocCode;
  normalizedDocCode: DocCode;
  docLabel: string;
  fileName: string;
  mismatchItems: ReportedItemInput[];
  candidateItems: ReportedItemInput[];
}

export function indexLatestSentReportsByDetailId(
  vendorReports: VendorReportRecord[]
): Record<number, VendorReportRecord> {
  const map: Record<number, VendorReportRecord> = {};
  for (const rep of vendorReports) {
    if (rep.status !== "SENT") continue;
    if (rep.detailId > 0 && !map[rep.detailId]) {
      map[rep.detailId] = rep;
    }
    if (Array.isArray(rep.bundleAttachmentsJson)) {
      for (const att of rep.bundleAttachmentsJson) {
        if (att?.detailId > 0 && !map[att.detailId]) {
          map[att.detailId] = rep;
        }
      }
    }
  }
  return map;
}

export function wasFieldReportedInRecord(
  report: VendorReportRecord | undefined,
  docCode: Stage1DocCode,
  fieldLabel: string,
  fieldName?: string
): boolean {
  if (!report || report.status !== "SENT") return false;
  const labelKey = (fieldLabel || fieldName || "").trim().toLowerCase();
  const rawKey = (fieldName || "").trim().toLowerCase();
  const normalizedTargetDoc = normalizeDocCode(docCode);

  if (Array.isArray(report.bundleAttachmentsJson) && report.bundleAttachmentsJson.length > 0) {
    const matchedDoc = report.bundleAttachmentsJson.find(
      (att) => normalizeDocCode(att.docCode) === normalizedTargetDoc
    );
    if (matchedDoc && Array.isArray(matchedDoc.reportedItems)) {
      return matchedDoc.reportedItems.some((it) => {
        const k = String(it.field || "").trim().toLowerCase();
        return k === labelKey || (rawKey && k === rawKey);
      });
    }
  }

  if (!Array.isArray(report.reportedItemsJson)) return false;
  return report.reportedItemsJson.some((it) => {
    const k = String(it.field || "").trim().toLowerCase();
    return (
      k === labelKey ||
      (rawKey && k === rawKey) ||
      (labelKey && k.endsWith(`] ${labelKey}`)) ||
      (rawKey && k.endsWith(`] ${rawKey}`))
    );
  });
}

export function formatReportShortDate(dateValue?: string | null): string {
  if (!dateValue) return "";
  const d = new Date(dateValue);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

export function getExpectedValueForStage1Field(
  row: Stage1AlignedRowModel,
  targetDocCode: Stage1DocCode,
  stage1Kuncian?: Stage1KuncianResolutionResult
): string {
  const lockKey = row.kuncianKey || row.fieldName;
  const kuncian = stage1Kuncian?.byFieldName?.[lockKey];
  if (kuncian?.sourceDoc && kuncian.value) {
    if (kuncian.sourceDoc !== targetDocCode) {
      return kuncian.value;
    }
    return kuncian.value;
  }

  for (const candidate of STAGE1_DOC_ORDER) {
    if (candidate === targetDocCode) continue;
    if (row.disagreeingDocs?.includes(candidate)) continue;
    const val = row.cells[candidate]?.value?.trim();
    if (val) return row.cells[candidate].value;
  }

  for (const candidate of STAGE1_DOC_ORDER) {
    if (candidate === targetDocCode) continue;
    const val = row.cells[candidate]?.value?.trim();
    if (val) return row.cells[candidate].value;
  }

  return kuncian?.value || "-";
}

export function buildSingleFieldMismatchItem(
  row: Stage1AlignedRowModel,
  targetDocCode: Stage1DocCode,
  stage1Kuncian?: Stage1KuncianResolutionResult
): ReportedItemInput {
  return {
    field: row.label || row.fieldName,
    written: row.cells[targetDocCode]?.value?.trim() || "(kosong)",
    expected: getExpectedValueForStage1Field(row, targetDocCode, stage1Kuncian),
  };
}

export function isStage1FieldDocMismatch(
  row: Stage1AlignedRowModel,
  docCode: Stage1DocCode,
  stage1Kuncian?: Stage1KuncianResolutionResult,
  equivalencyGroups: DbEquivalencyGroup[] = []
): boolean {
  if (row.rowType === "TABLE" || row.status !== "MISMATCH" || row.isManualConfirmed) {
    return false;
  }
  const cell = row.cells[docCode];
  if (!cell?.docPresent) return false;
  const lockKey = row.kuncianKey || row.fieldName;
  const kuncianDoc = stage1Kuncian?.byFieldName?.[lockKey]?.sourceDoc ?? null;
  if (kuncianDoc) {
    return (
      getStage1CellComparisonStatus(row, cell, kuncianDoc, equivalencyGroups) === "MISMATCH"
    );
  }
  return Boolean(
    !row.disagreeingDocs || row.disagreeingDocs.length === 0 || row.disagreeingDocs.includes(docCode)
  );
}

export function pickTargetDocForStage1FieldRow(
  row: Stage1AlignedRowModel,
  preferredDocCode?: Stage1DocCode | null,
  stage1Kuncian?: Stage1KuncianResolutionResult,
  equivalencyGroups: DbEquivalencyGroup[] = []
): Stage1DocCode {
  const lockKey = row.kuncianKey || row.fieldName;
  const kuncianDoc = stage1Kuncian?.byFieldName?.[lockKey]?.sourceDoc ?? null;

  if (
    preferredDocCode &&
    row.cells[preferredDocCode]?.docPresent &&
    row.cells[preferredDocCode].detailId > 0
  ) {
    if (!kuncianDoc || kuncianDoc !== preferredDocCode) {
      return preferredDocCode;
    }
    const otherRedDoc = STAGE1_DOC_ORDER.find(
      (code) =>
        code !== kuncianDoc &&
        row.cells[code]?.docPresent &&
        row.cells[code].detailId > 0 &&
        getStage1CellComparisonStatus(row, row.cells[code], kuncianDoc, equivalencyGroups) === "MISMATCH"
    );
    return otherRedDoc || preferredDocCode;
  }

  if (kuncianDoc) {
    const redDoc = STAGE1_DOC_ORDER.find(
      (code) =>
        row.cells[code]?.docPresent &&
        row.cells[code].detailId > 0 &&
        getStage1CellComparisonStatus(row, row.cells[code], kuncianDoc, equivalencyGroups) === "MISMATCH"
    );
    if (redDoc) return redDoc;
  }

  const disagreeing = (row.disagreeingDocs || []).find(
    (code) => row.cells[code]?.docPresent && row.cells[code].detailId > 0
  );
  if (disagreeing) return disagreeing;
  if (row.primaryDocCode && row.cells[row.primaryDocCode]?.detailId > 0) {
    return row.primaryDocCode;
  }
  return (
    STAGE1_DOC_ORDER.find((code) => row.cells[code]?.docPresent && row.cells[code].detailId > 0) ||
    "Invoice"
  );
}

export function buildLineItemMismatchItems(
  row: Stage1AlignedItemRowModel,
  targetDocCode: Stage1DocCode
): ReportedItemInput[] {
  const side =
    targetDocCode === "Invoice"
      ? row.invoice
      : targetDocCode === "PL"
        ? row.pl
        : row.bl;
  const fallbackSide =
    targetDocCode === "Invoice" ? row.pl : targetDocCode === "PL" ? row.invoice : row.pl;

  const discrepancies =
    row.mismatchedFields && row.mismatchedFields.length > 0
      ? row.mismatchedFields
      : ["Spesifikasi"];

  return discrepancies.map((key) => {
    const labelMap: Record<string, keyof typeof side.values> = {
      Nama_Komoditi: "namaKomoditi",
      Spesifikasi: "spesifikasi",
      Ukuran_Barang: "ukuranBarang",
      Jumlah_Coil_Item: "jumlahCoil",
      Jumlah_Coil_Table: "jumlahCoil",
      Net_Weight: "netWeight",
      Gross_Weight: "grossWeight",
      No_SC: "noSc",
      PO_Number: "poNumber",
      Harga_Satuan: "hargaSatuan",
      Nilai_Barang: "nilaiBarang",
    };
    const prop = labelMap[key];
    const written = prop ? String(side.values?.[prop] || "").trim() : "";
    const expected = prop ? String(fallbackSide.values?.[prop] || "").trim() : "";
    return {
      field: `Baris #${row.number} - ${key}`,
      written: written || row.discrepancies[0] || "-",
      expected: expected || "(sesuai dokumen pembanding)",
    };
  });
}

export function buildBlSummaryMismatchItems(
  blRow: Stage1BlSummaryRowModel
): ReportedItemInput[] {
  const fields =
    blRow.mismatchedFields && blRow.mismatchedFields.length > 0
      ? blRow.mismatchedFields
      : ["Ringkasan B/L"];

  const out: ReportedItemInput[] = [];
  for (const key of fields) {
    if (key === "Jumlah_Coil_Table") {
      out.push({
        field: `Ringkasan B/L #${blRow.number} - Jumlah Coil`,
        written: blRow.bl.values.jumlahCoil || "-",
        expected: blRow.aggregated.jumlahCoil || "-",
      });
    } else if (key === "Gross_Weight") {
      out.push({
        field: `Ringkasan B/L #${blRow.number} - Gross Weight`,
        written: blRow.bl.values.grossWeight || "-",
        expected: blRow.aggregated.grossWeight || "-",
      });
    } else if (key === "Net_Weight") {
      out.push({
        field: `Ringkasan B/L #${blRow.number} - Net Weight`,
        written: blRow.bl.values.netWeight || "-",
        expected: blRow.aggregated.netWeight || "-",
      });
    } else {
      out.push({
        field: `Ringkasan B/L #${blRow.number} (${blRow.aggregated.namaKomoditi || "Total"})`,
        written: `Coil: ${blRow.bl.values.jumlahCoil || "-"}, GW: ${blRow.bl.values.grossWeight || "-"}`,
        expected: `Coil: ${blRow.aggregated.jumlahCoil || "-"}, GW: ${blRow.aggregated.grossWeight || "-"}`,
      });
    }
  }
  return out;
}

export function buildSpreadsheetRowMismatchItems(
  row: Stage1SpreadsheetRow,
  allItemRows: Stage1AlignedItemRowModel[],
  allBlSummaryRows: Stage1BlSummaryRowModel[] = []
): ReportedItemInput[] {
  const matchedItem = allItemRows.find((r) => r.id === row.rowId);
  if (matchedItem) {
    return buildLineItemMismatchItems(matchedItem, row.docCode);
  }
  const matchedBlSummary = allBlSummaryRows.find((sr) => sr.id === row.rowId);
  if (matchedBlSummary) {
    return buildBlSummaryMismatchItems(matchedBlSummary);
  }
  const fields =
    row.mismatchedFields && row.mismatchedFields.length > 0
      ? row.mismatchedFields
      : ["Item"];
  return fields.map((key) => ({
    field: `Baris #${row.number} - ${key}`,
    written: row.cellDiscrepancies?.[key] || row.discrepancies?.[0] || "-",
    expected: "(sesuai dokumen pembanding)",
  }));
}

export function buildAllDocMismatches(params: {
  docCode: Stage1DocCode;
  stage1Rows: Stage1AlignedRowModel[];
  stage1ItemRows: Stage1AlignedItemRowModel[];
  stage1BlSummaryRows: Stage1BlSummaryRowModel[];
  stage1Kuncian?: Stage1KuncianResolutionResult;
  equivalencyGroups?: DbEquivalencyGroup[];
}): ReportedItemInput[] {
  const {
    docCode,
    stage1Rows,
    stage1ItemRows,
    stage1BlSummaryRows,
    stage1Kuncian,
    equivalencyGroups = [],
  } = params;
  const items: ReportedItemInput[] = [];

  for (const row of stage1Rows) {
    if (row.rowType === "TABLE") continue;
    if (isStage1FieldDocMismatch(row, docCode, stage1Kuncian, equivalencyGroups)) {
      items.push(buildSingleFieldMismatchItem(row, docCode, stage1Kuncian));
    }
  }

  if (docCode === "BL") {
    for (const blRow of stage1BlSummaryRows) {
      if (blRow.status === "MISMATCH" && !blRow.isManualConfirmed && blRow.bl.present) {
        items.push(...buildBlSummaryMismatchItems(blRow));
      }
    }
  } else {
    for (const itemRow of stage1ItemRows) {
      if (itemRow.status === "MISMATCH" && !itemRow.isManualConfirmed) {
        const side = docCode === "Invoice" ? itemRow.invoice : itemRow.pl;
        if (!side.present) continue;
        items.push(...buildLineItemMismatchItems(itemRow, docCode));
      }
    }
  }

  return items;
}

/**
 * Builds all extracted comparison fields and table items for a Stage 1 document
 * with read-only comparison/Kuncian expected values so the UI modal never lets
 * users invent arbitrary `expected` values.
 */
export function buildAllDocCandidateItems(params: {
  docCode: Stage1DocCode;
  stage1Rows: Stage1AlignedRowModel[];
  stage1ItemRows: Stage1AlignedItemRowModel[];
  stage1BlSummaryRows: Stage1BlSummaryRowModel[];
  stage1Kuncian?: Stage1KuncianResolutionResult;
}): ReportedItemInput[] {
  const { docCode, stage1Rows, stage1ItemRows, stage1BlSummaryRows, stage1Kuncian } = params;
  const items: ReportedItemInput[] = [];

  for (const row of stage1Rows) {
    if (row.rowType === "TABLE") continue;
    if (row.cells[docCode]?.docPresent) {
      items.push(buildSingleFieldMismatchItem(row, docCode, stage1Kuncian));
    }
  }

  if (docCode === "BL") {
    for (const blRow of stage1BlSummaryRows) {
      if (blRow.bl.present) {
        items.push(...buildBlSummaryMismatchItems(blRow));
      }
    }
  } else {
    for (const itemRow of stage1ItemRows) {
      const side = docCode === "Invoice" ? itemRow.invoice : itemRow.pl;
      if (!side.present) continue;
      items.push(...buildLineItemMismatchItems(itemRow, docCode));
    }
  }

  return items;
}

export function buildStage1ReportDocumentOptions(params: {
  stageDocs: Array<{ detailId: number; docCode: Stage1DocCode; fileName: string }>;
  stage1Rows: Stage1AlignedRowModel[];
  stage1ItemRows: Stage1AlignedItemRowModel[];
  stage1BlSummaryRows: Stage1BlSummaryRowModel[];
  stage1Kuncian?: Stage1KuncianResolutionResult;
  equivalencyGroups?: DbEquivalencyGroup[];
}): ReportDocumentOption[] {
  const {
    stageDocs,
    stage1Rows,
    stage1ItemRows,
    stage1BlSummaryRows,
    stage1Kuncian,
    equivalencyGroups = [],
  } = params;

  const out: ReportDocumentOption[] = [];
  for (const s1Code of STAGE1_DOC_ORDER) {
    const doc = stageDocs.find((d) => d.docCode === s1Code && d.detailId > 0);
    if (!doc) continue;
    const normalizedDocCode = normalizeDocCode(s1Code);
    if (!normalizedDocCode) continue;

    out.push({
      detailId: doc.detailId,
      docCode: s1Code,
      normalizedDocCode,
      docLabel: STAGE1_DOC_LABELS[s1Code] || s1Code,
      fileName: doc.fileName,
      mismatchItems: buildAllDocMismatches({
        docCode: s1Code,
        stage1Rows,
        stage1ItemRows,
        stage1BlSummaryRows,
        stage1Kuncian,
        equivalencyGroups,
      }),
      candidateItems: buildAllDocCandidateItems({
        docCode: s1Code,
        stage1Rows,
        stage1ItemRows,
        stage1BlSummaryRows,
        stage1Kuncian,
      }),
    });
  }
  return out;
}
