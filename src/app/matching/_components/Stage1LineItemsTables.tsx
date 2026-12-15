"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Filter,
  Flag,
  Maximize2,
  MessageSquarePlus,
  Minimize2,
  MoreVertical,
  Pencil,
  RotateCcw,
} from "lucide-react";
import type { FieldMatchStatus } from "~/types/documentComparison";
import type {
  ManualNote,
  Stage1AlignedItemRowModel,
  Stage1BlSummaryRowModel,
  Stage1ItemCellValues,
  Stage1ItemDocSide,
} from "./detailTypes";
import {
  STAGE1_DOC_LABELS,
  STAGE1_TABLE_DEFS,
  type Stage1DocCode,
} from "~/utils/stage1Config";
import { getNextMismatchTarget } from "~/utils/mismatchCycle";
import { matchesStage1StatusKeyword } from "./detailAdapter";

export interface Stage1SpreadsheetColumn {
  key: string;
  fieldName: string;
  label: string;
  color: string;
  optional?: boolean;
}

export interface Stage1SpreadsheetRow {
  rowId: string;
  number: string;
  status: FieldMatchStatus;
  isManualConfirmed: boolean;
  matchReason?: string;
  discrepancies: string[];
  mismatchedFields: string[];
  cellDiscrepancies: Record<string, string>;
  kamusReasons?: Record<string, string>;
  docCode: Stage1DocCode;
  docPresent: boolean;
  detailId: number;
  /** Strict owning DetailBatch ID for this document's own section (never falls back to primaryDetailId). */
  docOwnDetailId: number;
  docRowIndex?: number;
  page?: number;
  values: Stage1ItemCellValues;
  rawValues: Stage1ItemCellValues;
  manualFields: Record<string, boolean>;
  dataActionFields: Record<string, boolean>;
  primaryDetailId?: number;
  primaryDocCode?: Stage1DocCode;
  manualNotes?: ManualNote[];
  summaryContextText?: string;
}

export interface Stage1TableSectionModel {
  id: string;
  title: string;
  docCode: Stage1DocCode;
  docLabel: string;
  columns: Stage1SpreadsheetColumn[];
  rows: Stage1SpreadsheetRow[];
  matchedCount: number;
  mismatchedCount: number;
}

const CORE_SPREADSHEET_ORDER = [
  "Spesifikasi",
  "Jumlah_Coil_Table",
  "Gross_Weight",
  "Ukuran_Barang",
  "Net_Weight",
  "No_SC",
  "PO_Number",
  "Nama_Komoditi",
  "Harga_Satuan",
  "Nilai_Barang",
] as const;

const COLUMN_COLOR_MAP: Record<string, string> = {
  Spesifikasi: "#8b5cf6",
  Jumlah_Coil_Table: "#ef4444",
  Gross_Weight: "#10b981",
  Ukuran_Barang: "#f59e0b",
  Net_Weight: "#0ea5e9",
  No_SC: "#14b8a6",
  PO_Number: "#ec4899",
  Nama_Komoditi: "#6366f1",
  Harga_Satuan: "#84cc16",
  Nilai_Barang: "#f97316",
};

const COMPARE_VERIFIABLE_COLS = new Set<string>([
  "Spesifikasi",
  "Jumlah_Coil_Table",
  "Gross_Weight",
  "Ukuran_Barang",
  "Net_Weight",
  "No_SC",
  "PO_Number",
  "Nama_Komoditi",
]);

function getColumnWidthClass(fieldName: string, isExpanded: boolean): string {
  if (isExpanded) {
    return "min-w-[112px] max-w-[204px]";
  }
  switch (fieldName) {
    case "Jumlah_Coil_Table":
      return "w-[152px] min-w-[152px] max-w-[152px]";
    case "Gross_Weight":
    case "Net_Weight":
      return "w-[156px] min-w-[156px] max-w-[156px]";
    case "Harga_Satuan":
    case "Nilai_Barang":
      return "w-[136px] min-w-[136px] max-w-[136px]";
    case "Spesifikasi":
      return "w-[136px] min-w-[136px] max-w-[136px]";
    case "No_SC":
    case "PO_Number":
      return "w-[128px] min-w-[128px] max-w-[128px]";
    case "Ukuran_Barang":
    case "Nama_Komoditi":
      return "w-[178px] min-w-[178px] max-w-[178px]";
    default:
      return "w-[132px] min-w-[132px] max-w-[132px]";
  }
}

export interface SyncedScrollMetrics {
  scrollTop: number;
  scrollLeft: number;
  scrollHeight: number;
  clientHeight: number;
  scrollWidth: number;
  clientWidth: number;
}

/**
 * Computes clamped 1:1 target scroll offsets for peer tables while preserving
 * any unaffected axis when only vertical or only horizontal scrolling occurred.
 */
export function computeSyncedScrollTarget(
  source: { top: number; left: number; syncVertical: boolean; syncHorizontal: boolean },
  target: SyncedScrollMetrics
): { top: number; left: number; updateTop: boolean; updateLeft: boolean } {
  const maxTop = Math.max(0, target.scrollHeight - target.clientHeight);
  const maxLeft = Math.max(0, target.scrollWidth - target.clientWidth);

  const nextTop = source.syncVertical
    ? Math.min(maxTop, Math.max(0, source.top))
    : target.scrollTop;
  const nextLeft = source.syncHorizontal
    ? Math.min(maxLeft, Math.max(0, source.left))
    : target.scrollLeft;

  return {
    top: nextTop,
    left: nextLeft,
    updateTop: source.syncVertical && Math.abs(target.scrollTop - nextTop) > 0.5,
    updateLeft: source.syncHorizontal && Math.abs(target.scrollLeft - nextLeft) > 0.5,
  };
}

export function readStage1CellByFieldName(
  values: Stage1ItemCellValues,
  fieldName: string
): string {
  switch (fieldName) {
    case "Spesifikasi":
      return values.spesifikasi || "-";
    case "Ukuran_Barang":
      return values.ukuranBarang || "-";
    case "Harga_Satuan":
      return values.hargaSatuan || "-";
    case "Jumlah_Coil_Table":
      return values.jumlahCoil || "-";
    case "Gross_Weight":
      return values.grossWeight || "-";
    case "Net_Weight":
      return values.netWeight || "-";
    case "No_SC":
      return values.noSc || "-";
    case "PO_Number":
      return values.poNumber || "-";
    case "Nama_Komoditi":
      return values.namaKomoditi || "-";
    case "Nilai_Barang":
      return values.nilaiBarang || "-";
    default:
      return "-";
  }
}

export function buildColumnsForStage1Doc(
  docCode: Stage1DocCode,
  options?: { invHasGrossWeight?: boolean; blHasNetWeight?: boolean }
): Stage1SpreadsheetColumn[] {
  const defsForDoc = STAGE1_TABLE_DEFS.filter((d) => d.docs.includes(docCode));
  const orderMap = new Map<string, number>(
    CORE_SPREADSHEET_ORDER.map((name, idx) => [name, idx])
  );
  const sorted = [...defsForDoc].sort(
    (a, b) => (orderMap.get(a.fieldName) ?? 99) - (orderMap.get(b.fieldName) ?? 99)
  );

  return sorted.map((def) => {
    const isInvOptGw =
      docCode === "Invoice" &&
      def.fieldName === "Gross_Weight" &&
      options?.invHasGrossWeight === false;
    const isBlOptNw =
      docCode === "BL" &&
      def.fieldName === "Net_Weight" &&
      options?.blHasNetWeight === false;

    return {
      key: def.fieldName,
      fieldName: def.fieldName,
      label: def.label,
      color: COLUMN_COLOR_MAP[def.fieldName] || "#64748b",
      optional: isInvOptGw || isBlOptNw,
    };
  });
}

export function doesStage1ItemRowBelongToDoc(
  row: Stage1AlignedItemRowModel,
  docCode: Stage1DocCode
): boolean {
  if (docCode === "Invoice") {
    return (
      row.invoice.present ||
      Boolean(row.missingDocs?.includes("Invoice")) ||
      Boolean(row.disagreeingDocs?.includes("Invoice"))
    );
  }
  if (docCode === "PL") {
    return (
      row.pl.present ||
      Boolean(row.missingDocs?.includes("PL")) ||
      Boolean(row.disagreeingDocs?.includes("PL"))
    );
  }
  return Boolean(
    row.blApplicable &&
    (row.bl.present ||
      row.missingDocs?.includes("BL") ||
      row.disagreeingDocs?.includes("BL"))
  );
}

export function filterStage1ItemRows(
  itemRows: Stage1AlignedItemRowModel[],
  activeDocFilter?: Stage1DocCode | null,
  searchQuery: string = "",
  statusFilter?: "MATCH" | "MISMATCH" | null
): Stage1AlignedItemRowModel[] {
  const byDoc = activeDocFilter
    ? itemRows.filter((row) => doesStage1ItemRowBelongToDoc(row, activeDocFilter))
    : itemRows;
  const q = searchQuery.toLowerCase().trim();
  const bySearch = q ? byDoc.filter((row) => rowMatchesQuery(row, q)) : byDoc;
  if (!statusFilter) return bySearch;
  return bySearch.filter((row) => row.status === statusFilter);
}

export function filterStage1BlSummaryRows(
  blSummaryRows: Stage1BlSummaryRowModel[],
  activeDocFilter?: Stage1DocCode | null,
  searchQuery: string = "",
  statusFilter?: "MATCH" | "MISMATCH" | null
): Stage1BlSummaryRowModel[] {
  const byDoc =
    !activeDocFilter || activeDocFilter === "BL" ? blSummaryRows : [];
  const q = searchQuery.toLowerCase().trim();
  const bySearch = q ? byDoc.filter((row) => blSummaryMatchesQuery(row, q)) : byDoc;
  if (!statusFilter) return bySearch;
  return bySearch.filter((row) => row.status === statusFilter);
}

function rowMatchesQuery(
  row: Stage1AlignedItemRowModel,
  q: string
): boolean {
  if (!q) return true;
  if (matchesStage1StatusKeyword(row.status, q)) return true;

  const checkSide = (side: Stage1ItemDocSide) => {
    if (!side.present) return false;
    const allVals = [
      side.values.spesifikasi,
      side.values.ukuranBarang,
      side.values.jumlahCoil,
      side.values.grossWeight,
      side.values.netWeight,
      side.values.noSc,
      side.values.poNumber,
      side.values.namaKomoditi,
      side.values.hargaSatuan,
      side.values.nilaiBarang,
      side.rawValues.spesifikasi,
      side.rawValues.ukuranBarang,
      side.rawValues.jumlahCoil,
      side.rawValues.grossWeight,
      side.rawValues.netWeight,
      side.rawValues.noSc,
      side.rawValues.poNumber,
      side.rawValues.namaKomoditi,
      side.rawValues.hargaSatuan,
      side.rawValues.nilaiBarang,
      Object.values(side.manualFields || {}).some(Boolean) ? "edit manual" : "",
      Object.values(side.dataActionFields || {}).some(Boolean) ? "data action" : "",
    ];
    return allVals.some((v) => v && v !== "-" && v.toLowerCase().includes(q));
  };

  return (
    row.number.toLowerCase().includes(q) ||
    checkSide(row.invoice) ||
    checkSide(row.pl) ||
    checkSide(row.bl) ||
    (row.isManualConfirmed && "manual dikonfirmasi setujui".includes(q)) ||
    (row.matchReason?.toLowerCase().includes(q) ?? false) ||
    Object.values(row.kamusReasons || {}).some((kr) => kr.toLowerCase().includes(q)) ||
    (Object.keys(row.kamusReasons || {}).length > 0 && "kamus ekuivalensi".includes(q)) ||
    row.discrepancies.some((d) => d.toLowerCase().includes(q)) ||
    (row.manualNotes || []).some(
      (n) => n.text.toLowerCase().includes(q) || n.author.toLowerCase().includes(q)
    )
  );
}

function blSummaryMatchesQuery(row: Stage1BlSummaryRowModel, q: string): boolean {
  if (!q) return true;
  if (matchesStage1StatusKeyword(row.status, q)) return true;
  return (
    row.number.toLowerCase().includes(q) ||
    row.bl.values.namaKomoditi.toLowerCase().includes(q) ||
    row.bl.values.jumlahCoil.toLowerCase().includes(q) ||
    row.bl.values.grossWeight.toLowerCase().includes(q) ||
    row.bl.values.netWeight.toLowerCase().includes(q) ||
    row.bl.rawValues.namaKomoditi.toLowerCase().includes(q) ||
    row.bl.rawValues.jumlahCoil.toLowerCase().includes(q) ||
    row.bl.rawValues.grossWeight.toLowerCase().includes(q) ||
    row.bl.rawValues.netWeight.toLowerCase().includes(q) ||
    (row.isManualConfirmed && "manual dikonfirmasi setujui".includes(q)) ||
    (row.matchReason?.toLowerCase().includes(q) ?? false) ||
    Object.values(row.kamusReasons || {}).some((kr) => kr.toLowerCase().includes(q)) ||
    (Object.keys(row.kamusReasons || {}).length > 0 && "kamus ekuivalensi".includes(q)) ||
    (row.manualNotes || []).some(
      (n) => n.text.toLowerCase().includes(q) || n.author.toLowerCase().includes(q)
    )
  );
}

/**
 * Evaluates whether a Stage 1 table row passes a per-column Match or Mismatch filter.
 */
export function matchesStage1TableColumnFilter(
  row: Pick<Stage1SpreadsheetRow, "isManualConfirmed" | "mismatchedFields" | "values">,
  fieldName: string,
  mode: "MATCH" | "MISMATCH"
): boolean {
  const isColMismatch =
    !row.isManualConfirmed && row.mismatchedFields.includes(fieldName);
  if (mode === "MISMATCH") return isColMismatch;
  const val = readStage1CellByFieldName(row.values, fieldName);
  return val !== "-" && !isColMismatch;
}

export function buildStage1SpreadsheetTables(params: {
  itemRows: Stage1AlignedItemRowModel[];
  blSummaryRows: Stage1BlSummaryRowModel[];
  activeDocFilter?: Stage1DocCode | null;
  searchQuery?: string;
  statusFilter?: "MATCH" | "MISMATCH" | null;
}): {
  sections: Stage1TableSectionModel[];
  emptyBlSummaryRow: Stage1BlSummaryRowModel | null;
} {
  const {
    itemRows,
    blSummaryRows,
    activeDocFilter = null,
    searchQuery = "",
    statusFilter = null,
  } = params;
  const preStatusItems = filterStage1ItemRows(itemRows, null, searchQuery);
  const preStatusBlSummaries = filterStage1BlSummaryRows(blSummaryRows, null, searchQuery);
  const filteredItems = statusFilter
    ? preStatusItems.filter((r) => r.status === statusFilter)
    : preStatusItems;
  const filteredBlSummaries = statusFilter
    ? preStatusBlSummaries.filter((sr) => sr.status === statusFilter)
    : preStatusBlSummaries;

  const hasInvRows = itemRows.some((r) => r.invoice.present);
  const hasPlRows = itemRows.some((r) => r.pl.present);
  const has1to1BlRows = itemRows.some((r) => r.blApplicable && r.bl.present);
  const hasSummaryBlRows = blSummaryRows.some((r) => r.bl.present);
  const emptyBlSummaryRow =
    !has1to1BlRows &&
      !hasSummaryBlRows &&
      blSummaryRows.length > 0 &&
      !blSummaryRows[0]!.bl.present
      ? blSummaryRows[0]!
      : null;

  const invHasGrossWeight = itemRows.some((r) => r.invHasGrossWeightCol);
  const blHasNetWeight =
    itemRows.some((r) => r.blHasNetWeightCol) ||
    blSummaryRows.some((r) => r.blHasNetWeight);

  const sections: Stage1TableSectionModel[] = [];

  const pushItemDocSection = (
    id: string,
    title: string,
    docCode: "Invoice" | "PL" | "BL"
  ) => {
    const columns = buildColumnsForStage1Doc(docCode, {
      invHasGrossWeight,
      blHasNetWeight,
    });

    const rows: Stage1SpreadsheetRow[] = filteredItems.map((row) => {
      const side =
        docCode === "Invoice"
          ? row.invoice
          : docCode === "PL"
            ? row.pl
            : row.bl;
      return {
        rowId: row.id,
        number: row.number,
        status: row.status,
        isManualConfirmed: Boolean(row.isManualConfirmed),
        matchReason: row.matchReason,
        discrepancies: row.discrepancies,
        mismatchedFields: row.mismatchedFields || [],
        cellDiscrepancies: row.cellDiscrepancies || {},
        kamusReasons: row.kamusReasons,
        docCode,
        docPresent: side.present,
        detailId: side.detailId || row.primaryDetailId || 0,
        docOwnDetailId: side.present ? side.detailId || 0 : 0,
        docRowIndex: side.rowIndex,
        page: side.page,
        values: side.values,
        rawValues: side.rawValues,
        manualFields: side.manualFields || {},
        dataActionFields: side.dataActionFields || {},
        primaryDetailId: row.primaryDetailId,
        primaryDocCode: row.primaryDocCode,
        manualNotes: row.manualNotes,
      };
    });

    const matchedCount = preStatusItems.filter((r) => r.status === "MATCH").length;
    const mismatchedCount = preStatusItems.filter((r) => r.status === "MISMATCH").length;

    sections.push({
      id,
      title,
      docCode,
      docLabel: STAGE1_DOC_LABELS[docCode],
      columns,
      rows,
      matchedCount,
      mismatchedCount,
    });
  };

  if (hasInvRows && (!activeDocFilter || activeDocFilter === "Invoice")) {
    pushItemDocSection("table-invoice", "Table 1", "Invoice");
  }
  if (hasPlRows && (!activeDocFilter || activeDocFilter === "PL")) {
    pushItemDocSection("table-pl", "Table 2", "PL");
  }

  if (!activeDocFilter || activeDocFilter === "BL") {
    if (has1to1BlRows) {
      pushItemDocSection("table-bl", "Table 3", "BL");
    } else if (hasSummaryBlRows) {
      const blCols = buildColumnsForStage1Doc("BL", {
        invHasGrossWeight,
        blHasNetWeight,
      });
      const rows: Stage1SpreadsheetRow[] = filteredBlSummaries
        .filter((sr) => sr.bl.present)
        .map((sr) => ({
          rowId: sr.id,
          number: sr.number,
          status: sr.status,
          isManualConfirmed: Boolean(sr.isManualConfirmed),
          matchReason: sr.matchReason,
          discrepancies: sr.discrepancies,
          mismatchedFields: sr.mismatchedFields || [],
          cellDiscrepancies: sr.cellDiscrepancies || {},
          kamusReasons: sr.kamusReasons,
          docCode: "BL",
          docPresent: sr.bl.present,
          detailId: sr.bl.detailId || sr.primaryDetailId || 0,
          docOwnDetailId: sr.bl.present ? sr.bl.detailId || 0 : 0,
          docRowIndex: sr.bl.rowIndex,
          page: sr.bl.page,
          values: sr.bl.values,
          rawValues: sr.bl.rawValues,
          manualFields: sr.bl.manualFields || {},
          dataActionFields: sr.bl.dataActionFields || {},
          primaryDetailId: sr.primaryDetailId,
          primaryDocCode: sr.primaryDocCode || "BL",
          manualNotes: sr.manualNotes,
          summaryContextText: `vs Akumulasi ${sr.sourceRowCount} baris Inv/PL: Coil ${sr.aggregated.jumlahCoil} • GW ${sr.aggregated.grossWeight}${sr.blHasNetWeight ? ` • NW ${sr.aggregated.netWeight}` : ""
            }`,
        }));

        const preBlMatchedCount = preStatusBlSummaries.filter(
          (sr) => sr.bl.present && sr.status === "MATCH"
        ).length;
        const preBlMismatchedCount = preStatusBlSummaries.filter(
          (sr) => sr.bl.present && sr.status === "MISMATCH"
        ).length;

        if (preBlMatchedCount + preBlMismatchedCount > 0 || rows.length > 0) {
          sections.push({
            id: "table-bl",
            title: "Table 3",
            docCode: "BL",
            docLabel: STAGE1_DOC_LABELS.BL,
            columns: blCols,
            rows,
            matchedCount: preBlMatchedCount,
            mismatchedCount: preBlMismatchedCount,
          });
        }
    }
  }

  return { sections, emptyBlSummaryRow };
}

export interface Stage1LineItemsTablesProps {
  itemRows: Stage1AlignedItemRowModel[];
  blSummaryRows: Stage1BlSummaryRowModel[];
  activeDocFilter?: Stage1DocCode | null;
  searchQuery?: string;
  statusFilter?: "MATCH" | "MISMATCH" | null;
  onStatusFilterChange?: (next: "MATCH" | "MISMATCH" | null) => void;
  activeFieldId?: string | null;
  isReadOnly?: boolean;
  togglingManualMatchId?: string | null;
  fullWidthTableId: string | null;
  onToggleFullWidth: (tableId: string | null) => void;
  onSelectRow?: (rowId: string, docCode: Stage1DocCode, page?: number) => void;
  onToggleManualMatch?: (params: {
    fieldId: string;
    detailId?: number;
    fieldName: string;
    fieldLabel: string;
    docCode?: string;
    currentlyConfirmed: boolean;
  }) => void;
  onOpenCellEdit?: (params: {
    fieldId: string;
    target: string;
    detailId: number;
    fieldName: string;
    fieldLabel: string;
    docLabel: string;
    currentValue: string;
    tableIndex: number;
  }) => void;
  onOpenNoteModal?: (
    mode: "add" | "edit",
    targetKey: string,
    docCode?: string,
    detailId?: number,
    initialText?: string,
    noteId?: string,
    label?: string
  ) => void;
  onDeleteNote?: (noteId: string) => void;
  onBulkApproveRows?: (rows: Stage1SpreadsheetRow[], tableTitle: string) => void;
  onFlagRow?: (params: {
    detailId: number;
    docCode: Stage1DocCode;
    row: Stage1SpreadsheetRow;
  }) => void;
  onNotify?: (msg: string, type?: "success" | "info" | "error") => void;
  rowElementRefs?: React.MutableRefObject<Record<string, HTMLTableRowElement | null>>;
}

interface FloatingTooltipState {
  text: string;
  subtext?: string;
  x: number;
  y: number;
  isMismatch?: boolean;
}

export default function Stage1LineItemsTables({
  itemRows,
  blSummaryRows,
  activeDocFilter = null,
  searchQuery = "",
  statusFilter,
  activeFieldId = null,
  isReadOnly = false,
  togglingManualMatchId = null,
  fullWidthTableId,
  onToggleFullWidth,
  onSelectRow,
  onToggleManualMatch,
  onOpenCellEdit,
  onOpenNoteModal,
  onDeleteNote,
  onBulkApproveRows,
  onFlagRow,
  onNotify,
  rowElementRefs,
}: Stage1LineItemsTablesProps) {
  const { sections, emptyBlSummaryRow } = useMemo(
    () =>
      buildStage1SpreadsheetTables({
        itemRows,
        blSummaryRows,
        activeDocFilter,
        searchQuery,
        statusFilter: statusFilter ?? null,
      }),
    [itemRows, blSummaryRows, activeDocFilter, searchQuery, statusFilter]
  );

  const [selectedCellKey, setSelectedCellKey] = useState<string | null>(null);
  const [openMenuKey, setOpenMenuKey] = useState<string | null>(null);
  const [colStatusFilter, setColStatusFilter] = useState<
    Record<string, { fieldName: string; mode: "MATCH" | "MISMATCH" } | null>
  >({});
  const [tooltip, setTooltip] = useState<FloatingTooltipState | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const tableScrollRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const sectionRowRefs = useRef<Record<string, HTMLTableRowElement | null>>({});
  const lastJumpedRowIdRef = useRef<string | null>(null);
  const lastJumpedGroupRef = useRef<string | null>(null);
  const lastScrollPosRef = useRef<Record<string, { top: number; left: number }>>({});
  const ignoreNextScrollRef = useRef<
    Record<string, { top?: number; left?: number; expiresAt: number }>
  >({});

  const sectionIdsKey = sections.map((s) => s.id).join("|");

  // Bind native passive scroll listeners directly to mounted table containers so
  // cell hover/tooltip re-renders never wipe scroll tracking refs or miss events.
  useEffect(() => {
    const activeIds = new Set(sections.map((s) => s.id));
    for (const id of Object.keys(tableScrollRefs.current)) {
      if (!activeIds.has(id)) {
        delete tableScrollRefs.current[id];
        delete lastScrollPosRef.current[id];
        delete ignoreNextScrollRef.current[id];
      }
    }

    const handleContainerScroll = (sourceId: string) => {
      const srcEl = tableScrollRefs.current[sourceId];
      if (!srcEl) return;

      const curTop = srcEl.scrollTop;
      const curLeft = srcEl.scrollLeft;
      const now = Date.now();
      const pending = ignoreNextScrollRef.current[sourceId];

      if (pending && now <= pending.expiresAt) {
        const matchesTop =
          pending.top === undefined || Math.abs(curTop - pending.top) <= 2;
        const matchesLeft =
          pending.left === undefined || Math.abs(curLeft - pending.left) <= 2;
        if (matchesTop && matchesLeft) {
          delete ignoreNextScrollRef.current[sourceId];
          lastScrollPosRef.current[sourceId] = { top: curTop, left: curLeft };
          return;
        }
      }

      const prev = lastScrollPosRef.current[sourceId] || { top: 0, left: 0 };
      const syncVertical = Math.abs(curTop - prev.top) > 0.5;
      const syncHorizontal = Math.abs(curLeft - prev.left) > 0.5;
      lastScrollPosRef.current[sourceId] = { top: curTop, left: curLeft };

      if (!syncVertical && !syncHorizontal) return;

      for (const targetId of activeIds) {
        if (targetId === sourceId) continue;
        const targetEl = tableScrollRefs.current[targetId];
        if (!targetEl) continue;

        const next = computeSyncedScrollTarget(
          {
            top: curTop,
            left: curLeft,
            syncVertical,
            syncHorizontal,
          },
          targetEl
        );
        if (!next.updateTop && !next.updateLeft) continue;

        ignoreNextScrollRef.current[targetId] = {
          top: next.updateTop ? next.top : undefined,
          left: next.updateLeft ? next.left : undefined,
          expiresAt: now + 120,
        };
        if (next.updateTop) targetEl.scrollTop = next.top;
        if (next.updateLeft) targetEl.scrollLeft = next.left;

        lastScrollPosRef.current[targetId] = {
          top: targetEl.scrollTop,
          left: targetEl.scrollLeft,
        };
      }
    };

    const cleanups: Array<() => void> = [];
    for (const id of activeIds) {
      const el = tableScrollRefs.current[id];
      if (!el) continue;
      if (!lastScrollPosRef.current[id]) {
        lastScrollPosRef.current[id] = { top: el.scrollTop, left: el.scrollLeft };
      }
      const listener = () => handleContainerScroll(id);
      el.addEventListener("scroll", listener, { passive: true });
      cleanups.push(() => el.removeEventListener("scroll", listener));
    }

    return () => {
      for (const cleanup of cleanups) cleanup();
    };
    // Re-bind only when the set of mounted Stage 1 tables changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sectionIdsKey]);

  useEffect(() => {
    const handleOutside = (ev: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(ev.target as Node)) {
        setOpenMenuKey(null);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, []);

  const showCellTooltip = (
    e: React.MouseEvent<HTMLElement>,
    text: string,
    subtext?: string,
    isMismatch?: boolean
  ) => {
    const rect = e.currentTarget.getBoundingClientRect();
    setTooltip({
      text,
      subtext,
      isMismatch,
      x: Math.min(window.innerWidth - 300, Math.max(12, rect.left)),
      y: Math.max(12, rect.top - 8),
    });
  };

  const copyTextToClipboard = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      onNotify?.(`${label} disalin ke clipboard.`, "info");
    } catch {
      onNotify?.("Gagal menyalin ke clipboard.", "error");
    } finally {
      setOpenMenuKey(null);
    }
  };

  const handleJumpSectionStatus = (
    section: Stage1TableSectionModel,
    displayedRows: Stage1SpreadsheetRow[],
    targetStatus: "MATCH" | "MISMATCH"
  ) => {
    const targets = displayedRows
      .filter((r) => r.status === targetStatus)
      .map((r) => ({
        fieldId: r.rowId,
        docCode: section.docCode,
        page: r.page || 1,
      }));
    const cycleGroup = `${section.id}::${targetStatus}`;
    const isSameGroup = lastJumpedGroupRef.current === cycleGroup;
    const anchorId =
      activeFieldId && targets.some((t) => t.fieldId === activeFieldId)
        ? activeFieldId
        : null;
    const next = getNextMismatchTarget(
      targets,
      anchorId,
      isSameGroup ? lastJumpedRowIdRef.current : null
    );
    if (!next) return;
    lastJumpedGroupRef.current = cycleGroup;
    lastJumpedRowIdRef.current = next.fieldId;
    onSelectRow?.(next.fieldId, next.docCode, next.page);
    const trEl =
      sectionRowRefs.current[`${section.id}::${next.fieldId}`] ||
      rowElementRefs?.current[next.fieldId];
    trEl?.scrollIntoView({ behavior: "smooth", block: "center" });
  };

  if (sections.length === 0 && !emptyBlSummaryRow) {
    return (
      <div className="p-6 text-center text-xs text-slate-400 italic bg-white rounded-xl border border-dashed border-slate-200">
        Tidak ada baris tabel yang sesuai filter atau pencarian.
      </div>
    );
  }

  return (
    <div ref={rootRef} className="space-y-3 overflow-x-hidden">
      {/* Stacked Spreadsheet Tables: Table 1 (Invoice) -> Table 2 (Packing List) -> Table 3 (B/L) */}
      {sections.map((section) => {
        const activeFilter = colStatusFilter[section.id] || null;
        const displayedRows = activeFilter
          ? section.rows.filter((r) =>
            matchesStage1TableColumnFilter(r, activeFilter.fieldName, activeFilter.mode)
          )
          : section.rows;

        const isExpanded = fullWidthTableId === section.id;
        const tableMenuKey = `tbl::${section.id}`;
        const rowsWithNotes = displayedRows.filter(
          (r) => r.manualNotes && r.manualNotes.length > 0
        );
        const visibleMatchedCount = displayedRows.filter((r) => r.status === "MATCH").length;
        const visibleMismatchedCount = displayedRows.filter(
          (r) => r.status === "MISMATCH"
        ).length;

        return (
          <div
            key={section.id}
            className="isolate rounded-xl border border-slate-200/90 bg-white shadow-xs overflow-hidden"
          >
            {/* Table Heading Bar */}
            <div className="flex items-center justify-between gap-2 px-3.5 py-2 border-b border-slate-200/80 bg-white flex-wrap">
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-[13px] font-semibold text-slate-900">{section.title}</span>
                <span className="px-1.5 py-0.5 rounded text-[11px] font-medium bg-slate-100 text-slate-700">
                  {section.docLabel}
                </span>
                <span className="text-xs text-slate-400 font-medium">
                  ({section.rows.length})
                </span>
                <button
                  type="button"
                  onClick={() => handleJumpSectionStatus(section, displayedRows, "MATCH")}
                  disabled={visibleMatchedCount === 0}
                  className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200/70 transition-all ${
                    visibleMatchedCount > 0
                      ? "cursor-pointer hover:bg-emerald-100 active:scale-95"
                      : "opacity-60 cursor-default"
                  }`}
                  title="Klik untuk melompati baris Match secara berurutan (awal → akhir → awal)"
                >
                  {section.matchedCount} Match
                </button>
                {section.mismatchedCount > 0 && (
                  <button
                    type="button"
                    onClick={() => handleJumpSectionStatus(section, displayedRows, "MISMATCH")}
                    disabled={visibleMismatchedCount === 0}
                    className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-rose-50 text-rose-700 border border-rose-200/70 transition-all ${
                      visibleMismatchedCount > 0
                        ? "cursor-pointer hover:bg-rose-100 active:scale-95"
                        : "opacity-60 cursor-default"
                    }`}
                    title="Klik untuk melompati baris Mismatch secara berurutan (awal → akhir → awal)"
                  >
                    {section.mismatchedCount} Mismatch
                  </button>
                )}
                {activeFilter && (
                  <button
                    type="button"
                    onClick={() =>
                      setColStatusFilter((prev) => ({ ...prev, [section.id]: null }))
                    }
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100 cursor-pointer"
                    title="Klik untuk reset filter kolom"
                  >
                    <span>
                      Filter {activeFilter.mode === "MATCH" ? "Match" : "Mismatch"}:{" "}
                      {activeFilter.fieldName}
                    </span>
                    <span className="font-bold">×</span>
                  </button>
                )}

                {/* Table Kebab Menu */}
                <div className="relative">
                  <button
                    type="button"
                    aria-label={`Menu opsi ${section.title} ${section.docLabel}`}
                    aria-expanded={openMenuKey === tableMenuKey}
                    onClick={() =>
                      setOpenMenuKey((prev) =>
                        prev === tableMenuKey ? null : tableMenuKey
                      )
                    }
                    className="p-1 rounded-md text-slate-500 hover:text-slate-800 hover:bg-slate-200/60 transition-colors cursor-pointer"
                  >
                    <MoreVertical className="w-3.5 h-3.5" />
                  </button>
                  {openMenuKey === tableMenuKey && (
                    <div className="absolute left-0 top-full mt-1 z-30 w-52 rounded-xl border border-slate-200 bg-white shadow-lg py-1 text-xs">
                      <button
                        type="button"
                        onClick={() => {
                          const headerLine = section.columns
                            .map((c) => c.fieldName)
                            .join("\t");
                          const bodyLines = displayedRows.map((r) =>
                            section.columns
                              .map((c) =>
                                readStage1CellByFieldName(r.values, c.fieldName).replace(
                                  /\r?\n/g,
                                  " "
                                )
                              )
                              .join("\t")
                          );
                          void copyTextToClipboard(
                            [headerLine, ...bodyLines].join("\n"),
                            `${section.title} (${section.docLabel})`
                          );
                        }}
                        className="w-full px-3 py-1.5 text-left text-slate-700 hover:bg-slate-50 flex items-center gap-2 cursor-pointer"
                      >
                        <Copy className="w-3.5 h-3.5 text-slate-400" />
                        <span>Salin tabel (TSV)</span>
                      </button>
                      {activeFilter && (
                        <button
                          type="button"
                          onClick={() => {
                            setColStatusFilter((prev) => ({
                              ...prev,
                              [section.id]: null,
                            }));
                            setOpenMenuKey(null);
                          }}
                          className="w-full px-3 py-1.5 text-left text-slate-700 hover:bg-slate-50 flex items-center gap-2 cursor-pointer"
                        >
                          <RotateCcw className="w-3.5 h-3.5 text-slate-400" />
                          <span>Tampilkan semua baris</span>
                        </button>
                      )}
                      {!isReadOnly &&
                        onBulkApproveRows &&
                        section.mismatchedCount > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              setOpenMenuKey(null);
                              onBulkApproveRows(
                                section.rows.filter(
                                  (r) => r.status === "MISMATCH" && !r.isManualConfirmed
                                ),
                                `${section.title} (${section.docLabel})`
                              );
                            }}
                            className="w-full px-3 py-1.5 text-left text-emerald-700 hover:bg-emerald-50 flex items-center gap-2 font-medium cursor-pointer"
                          >
                            <Check className="w-3.5 h-3.5 text-emerald-600" />
                            <span>Setujui semua mismatch ({section.mismatchedCount})</span>
                          </button>
                        )}
                    </div>
                  )}
                </div>
              </div>

              <button
                type="button"
                onClick={() => onToggleFullWidth(isExpanded ? null : section.id)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-medium transition-colors cursor-pointer ${isExpanded
                  ? "bg-slate-900 text-white border-slate-900 hover:bg-slate-800"
                  : "bg-white text-slate-600 border-slate-200 hover:text-slate-900 hover:bg-slate-100"
                  }`}
                title={
                  isExpanded
                    ? "Kembalikan ke tampilan split PDF & panel"
                    : "Perlebar panel agar kolom tabel lebih luas"
                }
              >
                {isExpanded ? (
                  <>
                    <Minimize2 className="w-3 h-3" />
                    <span>Perkecil</span>
                  </>
                ) : (
                  <>
                    <Maximize2 className="w-3 h-3" />
                    <span>Full width</span>
                  </>
                )}
              </button>
            </div>

            {/* Per-table Scroll Container (shows 5 legible 13px data rows + sticky header, remainder scrolled & synced across Table 1/2/3) */}
            <div
              ref={(el) => {
                if (el) {
                  tableScrollRefs.current[section.id] = el;
                }
              }}
              data-stage1-scroll-id={section.id}
              className="relative w-full max-w-full overflow-auto max-h-[228px] slim-scrollbar"
            >
              <table
                className={`border-collapse text-left text-[13px] ${isExpanded ? "w-full min-w-full" : "w-max min-w-full"
                  }`}
              >
                <thead className="sticky top-0 z-20 bg-slate-50/95 border-b border-slate-200/90">
                  <tr>
                    <th className="sticky left-0 z-30 bg-slate-50 border-r border-slate-200/80 px-2 py-2 text-xs font-semibold text-slate-500 whitespace-nowrap w-[72px] min-w-[72px] max-w-[72px]">
                      <div className="flex items-center justify-between gap-1">
                        <span>#</span>
                        <span className="text-[10.5px] font-normal text-slate-400">
                          St
                        </span>
                      </div>
                    </th>
                    {section.columns.map((col) => {
                      const colMenuKey = `col::${section.id}::${col.key}`;
                      const colMismatchCount = section.rows.filter((r) =>
                        matchesStage1TableColumnFilter(r, col.fieldName, "MISMATCH")
                      ).length;
                      const colMatchCount = section.rows.filter((r) =>
                        matchesStage1TableColumnFilter(r, col.fieldName, "MATCH")
                      ).length;
                      const isThisColMismatchFiltered =
                        activeFilter?.fieldName === col.fieldName &&
                        activeFilter.mode === "MISMATCH";
                      const isThisColMatchFiltered =
                        activeFilter?.fieldName === col.fieldName &&
                        activeFilter.mode === "MATCH";

                      return (
                        <th
                          key={col.key}
                          className={`border-r border-slate-200/60 last:border-r-0 px-3 py-2 text-xs font-semibold text-slate-600 whitespace-nowrap bg-slate-50 ${getColumnWidthClass(
                            col.fieldName,
                            isExpanded
                          )}`}
                          title={
                            col.optional
                              ? `${col.label} (Opsional untuk supplier tertentu)`
                              : col.label
                          }
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span
                                className="inline-block w-1 h-3.5 rounded-full shrink-0"
                                style={{ backgroundColor: col.color }}
                              />
                              <span className="truncate">{col.fieldName}</span>
                              {col.optional && (
                                <span className="text-[10px] font-normal px-1 rounded bg-slate-200/60 text-slate-500">
                                  ops
                                </span>
                              )}
                              {colMismatchCount > 0 && (
                                <span className="text-[10.5px] font-semibold px-1.5 rounded-full bg-rose-50 text-rose-600">
                                  {colMismatchCount}
                                </span>
                              )}
                            </div>

                            <div className="relative">
                              <button
                                type="button"
                                aria-label={`Menu kolom ${col.fieldName}`}
                                aria-expanded={openMenuKey === colMenuKey}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setOpenMenuKey((prev) =>
                                    prev === colMenuKey ? null : colMenuKey
                                  );
                                }}
                                className="p-0.5 rounded text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 cursor-pointer"
                              >
                                <MoreVertical className="w-3 h-3" />
                              </button>
                              {openMenuKey === colMenuKey && (
                                <div className="absolute right-0 top-full mt-1 z-40 w-48 rounded-xl border border-slate-200 bg-white shadow-lg py-1 text-xs font-normal">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const vals = displayedRows
                                        .map((r) =>
                                          readStage1CellByFieldName(r.values, col.fieldName)
                                        )
                                        .join("\n");
                                      void copyTextToClipboard(
                                        vals,
                                        `Kolom ${col.fieldName}`
                                      );
                                    }}
                                    className="w-full px-3 py-1.5 text-left text-slate-700 hover:bg-slate-50 flex items-center gap-2 cursor-pointer"
                                  >
                                    <Copy className="w-3.5 h-3.5 text-slate-400" />
                                    <span>Salin kolom ini</span>
                                  </button>
                                  {colMatchCount > 0 && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setColStatusFilter((prev) => ({
                                          ...prev,
                                          [section.id]: isThisColMatchFiltered
                                            ? null
                                            : { fieldName: col.fieldName, mode: "MATCH" },
                                        }));
                                        setOpenMenuKey(null);
                                      }}
                                      className="w-full px-3 py-1.5 text-left text-emerald-700 hover:bg-emerald-50 flex items-center gap-2 cursor-pointer"
                                    >
                                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                                      <span>
                                        {isThisColMatchFiltered
                                          ? "Reset filter match"
                                          : `Filter match (${colMatchCount})`}
                                      </span>
                                    </button>
                                  )}
                                  {colMismatchCount > 0 && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setColStatusFilter((prev) => ({
                                          ...prev,
                                          [section.id]: isThisColMismatchFiltered
                                            ? null
                                            : { fieldName: col.fieldName, mode: "MISMATCH" },
                                        }));
                                        setOpenMenuKey(null);
                                      }}
                                      className="w-full px-3 py-1.5 text-left text-rose-700 hover:bg-rose-50 flex items-center gap-2 cursor-pointer"
                                    >
                                      <Filter className="w-3.5 h-3.5 text-rose-500" />
                                      <span>
                                        {isThisColMismatchFiltered
                                          ? "Reset filter mismatch"
                                          : `Filter mismatch (${colMismatchCount})`}
                                      </span>
                                    </button>
                                  )}
                                </div>
                              )}
                            </div>
                          </div>
                        </th>
                      );
                    })}
                  </tr>
                </thead>

                <tbody className="divide-y divide-slate-100">
                  {displayedRows.length === 0 ? (
                    <tr>
                      <td
                        colSpan={section.columns.length + 1}
                        className="px-4 py-6 text-center text-xs text-slate-400 italic"
                      >
                        Tidak ada baris {activeFilter?.mode === "MATCH" ? "match" : "mismatch"} pada kolom{" "}
                        {activeFilter?.fieldName}.
                      </td>
                    </tr>
                  ) : (
                    displayedRows.map((row) => {
                      const isRowActive = activeFieldId === row.rowId;
                      const isRowMismatch = row.status === "MISMATCH";
                      const rowMenuKey = `row::${section.id}::${row.rowId}`;
                      const rowBgClass = isRowActive
                        ? "bg-blue-50/45"
                        : isRowMismatch
                          ? "bg-rose-50/25 hover:bg-rose-50/45"
                          : "bg-white hover:bg-slate-50/80";

                      return (
                        <tr
                          key={`${section.id}-${row.rowId}`}
                          ref={(el) => {
                            sectionRowRefs.current[`${section.id}::${row.rowId}`] = el;
                            if (rowElementRefs && section.id === sections[0]?.id) {
                              rowElementRefs.current[row.rowId] = el;
                            }
                          }}
                          className={`group/row transition-colors ${rowBgClass}`}
                        >
                          {/* Sticky left # + Match/Mismatch + Check + Row menu */}
                          <td
                            onClick={() =>
                              onSelectRow?.(row.rowId, section.docCode, row.page || 1)
                            }
                            className={`sticky left-0 z-10 border-r border-slate-200/80 px-2 py-1.5 whitespace-nowrap cursor-pointer w-[88px] min-w-[88px] max-w-[88px] ${isRowActive
                              ? "bg-[#eff6ff]"
                              : isRowMismatch
                                ? "bg-[#fff1f2]"
                                : "bg-white group-hover/row:bg-slate-50"
                              }`}
                          >
                            <div className="flex items-center justify-between gap-1">
                              <span
                                className={`font-mono text-xs font-semibold ${isRowMismatch ? "text-rose-700" : "text-slate-600"
                                  }`}
                                title={row.matchReason || "Baris item Stage 1"}
                              >
                                {row.number}
                              </span>

                              <div className="flex items-center gap-1">
                                {onToggleManualMatch && !isReadOnly ? (
                                  <button
                                    type="button"
                                    disabled={togglingManualMatchId === row.rowId}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      if (row.status === "MATCH" && !row.isManualConfirmed) {
                                        return;
                                      }
                                      onToggleManualMatch({
                                        fieldId: row.rowId,
                                        detailId: row.detailId || row.primaryDetailId,
                                        fieldName: row.rowId,
                                        fieldLabel: `Baris #${row.number} (${section.docLabel})`,
                                        docCode: section.docCode,
                                        currentlyConfirmed: row.isManualConfirmed,
                                      });
                                    }}
                                    aria-label={`Konfirmasi baris ${row.number}`}
                                    title={
                                      row.isManualConfirmed
                                        ? "Dikonfirmasi manual — klik untuk batalkan"
                                        : isRowMismatch
                                          ? `Mismatch: ${row.matchReason || ""} — klik untuk setujui manual`
                                          : row.summaryContextText || row.matchReason || "Match"
                                    }
                                    className={`w-5 h-5 rounded-full flex items-center justify-center transition-all ${row.isManualConfirmed
                                      ? "bg-emerald-600 text-white hover:bg-emerald-700 cursor-pointer"
                                      : isRowMismatch
                                        ? "border border-rose-300 bg-white text-rose-500 hover:border-emerald-400 hover:bg-emerald-50 hover:text-emerald-600 cursor-pointer"
                                        : "bg-emerald-50 text-emerald-600 border border-emerald-200/80 cursor-default"
                                      }`}
                                  >
                                    {isRowMismatch ? (
                                      <AlertTriangle className="w-2.5 h-2.5" />
                                    ) : (
                                      <Check className="w-3 h-3 stroke-[2.5]" />
                                    )}
                                  </button>
                                ) : (
                                  <span
                                    className={`inline-flex items-center justify-center w-5 h-5 rounded-full ${isRowMismatch
                                      ? "bg-rose-100 text-rose-600"
                                      : "bg-emerald-100 text-emerald-600"
                                      }`}
                                  >
                                    {isRowMismatch ? (
                                      <AlertTriangle className="w-2.5 h-2.5" />
                                    ) : (
                                      <Check className="w-3 h-3 stroke-[2.5]" />
                                    )}
                                  </span>
                                )}

                                {/* Flag trigger on mismatched row — strictly uses owning docOwnDetailId */}
                                {isRowMismatch &&
                                  onFlagRow &&
                                  row.docPresent &&
                                  row.docOwnDetailId > 0 && (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        onFlagRow({
                                          detailId: row.docOwnDetailId,
                                          docCode: section.docCode,
                                          row,
                                        });
                                      }}
                                      aria-label={`Report baris ${row.number} ke vendor`}
                                      title={`Report baris mismatch ${section.docLabel} ini ke Vendor`}
                                      className="p-0.5 rounded text-rose-500 hover:text-rose-700 hover:bg-rose-100/80 cursor-pointer"
                                    >
                                      <Flag className="w-3 h-3" />
                                    </button>
                                  )}

                                {/* Row kebab menu (+ Catatan / Notes count) */}
                                <div className="relative">
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setOpenMenuKey((prev) =>
                                        prev === rowMenuKey ? null : rowMenuKey
                                      );
                                    }}
                                    aria-label={`Opsi baris ${row.number}`}
                                    className={`p-0.5 rounded text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 cursor-pointer ${row.manualNotes?.length
                                      ? "text-amber-600"
                                      : "opacity-60 group-hover/row:opacity-100"
                                      }`}
                                    title={
                                      row.manualNotes?.length
                                        ? `${row.manualNotes.length} catatan tersimpan`
                                        : "Opsi baris & catatan"
                                    }
                                  >
                                    <MoreVertical className="w-3 h-3" />
                                  </button>
                                  {openMenuKey === rowMenuKey && (
                                    <div
                                      onClick={(e) => e.stopPropagation()}
                                      className="absolute left-0 top-full mt-1 z-40 w-44 rounded-xl border border-slate-200 bg-white shadow-lg py-1 text-xs"
                                    >
                                      {!isReadOnly && onOpenNoteModal && (
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setOpenMenuKey(null);
                                            onOpenNoteModal(
                                              "add",
                                              row.rowId,
                                              section.docCode,
                                              row.detailId || row.primaryDetailId,
                                              "",
                                              undefined,
                                              `Baris #${row.number} (${section.docLabel})`
                                            );
                                          }}
                                          className="w-full px-3 py-1.5 text-left text-slate-700 hover:bg-slate-50 flex items-center gap-2 cursor-pointer"
                                        >
                                          <MessageSquarePlus className="w-3.5 h-3.5 text-slate-400" />
                                          <span>+ Catatan baris</span>
                                        </button>
                                      )}
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setOpenMenuKey(null);
                                          onSelectRow?.(
                                            row.rowId,
                                            section.docCode,
                                            row.page || 1
                                          );
                                        }}
                                        className="w-full px-3 py-1.5 text-left text-slate-700 hover:bg-slate-50 flex items-center gap-2 cursor-pointer"
                                      >
                                        <span>Lihat di PDF ({section.docLabel})</span>
                                      </button>
                                    </div>
                                  )}
                                </div>
                              </div>
                            </div>
                          </td>

                          {/* Document Missing Row vs Normal Cells */}
                          {!row.docPresent ? (
                            <td
                              colSpan={section.columns.length}
                              onClick={() =>
                                onSelectRow?.(row.rowId, section.docCode, row.page || 1)
                              }
                              onMouseEnter={(e) =>
                                showCellTooltip(
                                  e,
                                  `Baris #${row.number} tidak ditemukan di tabel ${section.docLabel}`,
                                  row.matchReason,
                                  isRowMismatch
                                )
                              }
                              onMouseLeave={() => setTooltip(null)}
                              className="px-3.5 py-2 text-xs italic text-rose-700 bg-rose-50/40 cursor-pointer"
                            >
                              Tidak ada pasangan baris di tabel {section.docLabel}
                            </td>
                          ) : (
                            section.columns.map((col) => {
                              const cellVal = readStage1CellByFieldName(
                                row.values,
                                col.fieldName
                              );
                              const rawVal = readStage1CellByFieldName(
                                row.rawValues,
                                col.fieldName
                              );
                              const cellKey = `${section.id}::${row.rowId}::${col.key}`;
                              const isSelected = selectedCellKey === cellKey;
                              const isCellMismatch =
                                !row.isManualConfirmed &&
                                row.mismatchedFields.includes(col.fieldName);
                              const isManual = Boolean(row.manualFields[col.fieldName]);
                              const isDataAction = Boolean(
                                row.dataActionFields[col.fieldName]
                              );
                              const kamusReason =
                                COMPARE_VERIFIABLE_COLS.has(col.fieldName) &&
                                  !isCellMismatch &&
                                  cellVal !== "-"
                                  ? row.kamusReasons?.[col.fieldName]
                                  : undefined;
                              const isComparableCell =
                                COMPARE_VERIFIABLE_COLS.has(col.fieldName) &&
                                !col.optional;
                              const showCellCheck =
                                isComparableCell &&
                                cellVal !== "-" &&
                                (row.status === "MATCH" || isCellMismatch);

                              const mismatchDetail =
                                row.cellDiscrepancies[col.fieldName] ||
                                (isCellMismatch ? row.matchReason : undefined) ||
                                row.summaryContextText;
                              const editMeta = [
                                isManual
                                  ? `Diedit manual (Raw OCR: ${rawVal})`
                                  : isDataAction
                                    ? `Data Action (Raw OCR: ${rawVal})`
                                    : null,
                                kamusReason || null,
                              ]
                                .filter(Boolean)
                                .join(" • ") || undefined;

                              return (
                                <td
                                  key={cellKey}
                                  onClick={() => {
                                    setSelectedCellKey(cellKey);
                                    onSelectRow?.(
                                      row.rowId,
                                      section.docCode,
                                      row.page || 1
                                    );
                                  }}
                                  onDoubleClick={() => {
                                    if (
                                      !isReadOnly &&
                                      onOpenCellEdit &&
                                      row.detailId > 0 &&
                                      row.docRowIndex !== undefined
                                    ) {
                                      onOpenCellEdit({
                                        fieldId: row.rowId,
                                        target: `${section.docCode}_${col.fieldName}`,
                                        detailId: row.detailId,
                                        fieldName: col.fieldName,
                                        fieldLabel: `Baris #${row.number} • ${col.label}`,
                                        docLabel: section.docLabel,
                                        currentValue: cellVal === "-" ? "" : cellVal,
                                        tableIndex: row.docRowIndex,
                                      });
                                    }
                                  }}
                                  onMouseEnter={(e) =>
                                    showCellTooltip(
                                      e,
                                      cellVal,
                                      [mismatchDetail, editMeta].filter(Boolean).join(" • ") ||
                                      undefined,
                                      isCellMismatch
                                    )
                                  }
                                  onMouseLeave={() => setTooltip(null)}
                                  className={`group/cell relative border-r border-slate-100 last:border-r-0 px-3 py-2 cursor-pointer transition-colors ${getColumnWidthClass(
                                    col.fieldName,
                                    isExpanded
                                  )} ${isSelected
                                    ? "ring-2 ring-inset ring-blue-500 bg-blue-50/40"
                                    : isCellMismatch
                                      ? "bg-rose-50/70 text-rose-900"
                                      : ""
                                    }`}
                                >
                                  <div className="flex items-center justify-between gap-1.5 min-w-0">
                                    <span
                                      className={`truncate tabular-nums text-[13px] ${cellVal === "-"
                                        ? "text-slate-300 font-normal"
                                        : isCellMismatch
                                          ? "text-rose-900 font-semibold"
                                          : "text-slate-800 font-medium"
                                        }`}
                                    >
                                      {cellVal}
                                    </span>

                                    <div className="flex items-center gap-1 shrink-0">
                                      {isManual && (
                                        <span
                                          className="text-[9.5px] font-medium px-1 rounded bg-amber-50 text-amber-700"
                                          title={`Diedit manual (Raw OCR: ${rawVal})`}
                                        >
                                          edit
                                        </span>
                                      )}
                                      {!isManual && isDataAction && (
                                        <span
                                          className="text-[9.5px] font-medium px-1 rounded bg-teal-50 text-teal-700"
                                          title={`Data Action (Raw OCR: ${rawVal} -> ${cellVal})`}
                                        >
                                          DA
                                        </span>
                                      )}
                                      {kamusReason && (
                                        <span
                                          className="text-[9.5px] font-medium px-1 rounded bg-violet-50 text-violet-700"
                                          title={kamusReason}
                                        >
                                          Kamus
                                        </span>
                                      )}
                                      {!isReadOnly &&
                                        onOpenCellEdit &&
                                        row.detailId > 0 &&
                                        row.docRowIndex !== undefined && (
                                          <button
                                            type="button"
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              onOpenCellEdit({
                                                fieldId: row.rowId,
                                                target: `${section.docCode}_${col.fieldName}`,
                                                detailId: row.detailId,
                                                fieldName: col.fieldName,
                                                fieldLabel: `Baris #${row.number} • ${col.label}`,
                                                docLabel: section.docLabel,
                                                currentValue: cellVal === "-" ? "" : cellVal,
                                                tableIndex: row.docRowIndex!,
                                              });
                                            }}
                                            className="hidden group-hover/cell:inline-flex p-0.5 rounded text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 transition-colors cursor-pointer"
                                            title={`Edit ${col.fieldName} baris #${row.number} (${section.docLabel})`}
                                          >
                                            <Pencil className="w-2.5 h-2.5" />
                                          </button>
                                        )}
                                      {showCellCheck && (
                                        <span
                                          className="inline-flex items-center justify-center shrink-0"
                                          title={
                                            isCellMismatch
                                              ? mismatchDetail
                                              : "Sel sesuai"
                                          }
                                        >
                                          {isCellMismatch ? (
                                            <span className="w-3 h-3 rounded-full border border-rose-400 bg-rose-100 inline-block" />
                                          ) : (
                                            <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                                          )}
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                </td>
                              );
                            })
                          )}
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* Compact Notes Summary Footer (only when rows have saved notes) */}
            {rowsWithNotes.length > 0 && (
              <div className="border-t border-slate-200/80 bg-amber-50/40 px-3 py-2 space-y-1.5">
                <div className="text-[10.5px] font-semibold text-amber-900">
                  Catatan Baris ({section.title} · {section.docLabel})
                </div>
                <div className="space-y-1">
                  {rowsWithNotes.map((r) =>
                    (r.manualNotes || []).map((note) => (
                      <div
                        key={note.id}
                        className="flex items-start justify-between gap-2 text-[11px] bg-white border border-amber-200/80 rounded-lg px-2.5 py-1.5"
                      >
                        <div className="min-w-0">
                          <span className="font-mono font-semibold text-amber-800 mr-1.5">
                            #{r.number}:
                          </span>
                          <span className="text-slate-700 break-words">{note.text}</span>
                          {note.author && (
                            <span className="ml-1.5 text-[10px] text-slate-400">
                              — {note.author}
                            </span>
                          )}
                        </div>
                        {!isReadOnly && (
                          <div className="flex items-center gap-1 shrink-0">
                            {onOpenNoteModal && (
                              <button
                                type="button"
                                onClick={() =>
                                  onOpenNoteModal(
                                    "edit",
                                    r.rowId,
                                    section.docCode,
                                    r.detailId || r.primaryDetailId,
                                    note.text,
                                    note.id,
                                    `Baris #${r.number}`
                                  )
                                }
                                className="text-[10px] text-slate-500 hover:text-slate-800 px-1 cursor-pointer"
                              >
                                Edit
                              </button>
                            )}
                            {onDeleteNote && (
                              <button
                                type="button"
                                onClick={() => onDeleteNote(note.id)}
                                className="text-[10px] text-rose-500 hover:text-rose-700 px-1 cursor-pointer"
                              >
                                Hapus
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>
        );
      })}

      {/* Honest notice when B/L table is empty — kept in slot #3 below Table 1 & Table 2 */}
      {emptyBlSummaryRow && (!activeDocFilter || activeDocFilter === "BL") && (
        <div
          className={`rounded-xl border px-4 py-3 text-[13px] transition-all bg-white ${emptyBlSummaryRow.status === "MATCH"
            ? "border-emerald-200 border-l-[3px] border-l-emerald-500 text-slate-800"
            : "border-rose-200 border-l-[3px] border-l-rose-500 text-slate-800"
            }`}
        >
          <div className="flex items-start justify-between gap-3 flex-wrap">
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-semibold text-[13.5px] text-slate-900">
                  Table 3 · B/L (0 baris terekstrak)
                </span>
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold border ${emptyBlSummaryRow.status === "MATCH"
                    ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                    : "bg-rose-50 text-rose-700 border-rose-200"
                    }`}
                >
                  {emptyBlSummaryRow.status === "MATCH" ? "Match" : "Mismatch"}
                </span>
              </div>
              <p className="text-xs leading-snug text-slate-600">
                {emptyBlSummaryRow.matchReason}
              </p>
              <p className="text-xs text-slate-500 tabular-nums">
                Akumulasi {emptyBlSummaryRow.sourceRowCount} baris Inv/PL: Qty Coil{" "}
                {emptyBlSummaryRow.aggregated.jumlahCoil} • Gross Weight{" "}
                {emptyBlSummaryRow.aggregated.grossWeight}
              </p>
            </div>

            {!isReadOnly && (
              <div className="flex items-center gap-1.5 shrink-0">
                {onOpenNoteModal && (
                  <button
                    type="button"
                    onClick={() =>
                      onOpenNoteModal(
                        "add",
                        emptyBlSummaryRow.id,
                        "BL",
                        emptyBlSummaryRow.primaryDetailId,
                        "",
                        undefined,
                        "Table 3 · B/L (Kosong)"
                      )
                    }
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 bg-white text-[11px] font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-50 cursor-pointer"
                  >
                    <MessageSquarePlus className="w-3.5 h-3.5" />
                    <span>Catatan</span>
                  </button>
                )}
                {onToggleManualMatch && (
                  <button
                    type="button"
                    disabled={togglingManualMatchId === emptyBlSummaryRow.id}
                    onClick={() =>
                      onToggleManualMatch({
                        fieldId: emptyBlSummaryRow.id,
                        detailId: emptyBlSummaryRow.primaryDetailId,
                        fieldName: emptyBlSummaryRow.id,
                        fieldLabel: "Table 3 · B/L Summary",
                        docCode: "BL",
                        currentlyConfirmed: Boolean(emptyBlSummaryRow.isManualConfirmed),
                      })
                    }
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer ${emptyBlSummaryRow.isManualConfirmed
                      ? "bg-emerald-600 border-emerald-600 text-white hover:bg-emerald-700"
                      : "bg-white border-rose-200 text-rose-700 hover:bg-emerald-50 hover:text-emerald-700 hover:border-emerald-300"
                      }`}
                    title={
                      emptyBlSummaryRow.isManualConfirmed
                        ? "Batalkan konfirmasi manual B/L Summary"
                        : "Konfirmasi manual B/L Summary sesuai"
                    }
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>{emptyBlSummaryRow.isManualConfirmed ? "Dikonfirmasi" : "Setujui"}</span>
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Fixed Hover Tooltip (never clipped by table horizontal scroll) */}
      {tooltip && (
        <div
          role="tooltip"
          style={{
            left: `${tooltip.x}px`,
            top: `${tooltip.y}px`,
          }}
          className="fixed z-50 -translate-y-full pointer-events-none max-w-xs rounded-lg bg-slate-900 px-2.5 py-1.5 text-[11px] text-white shadow-lg border border-slate-700/80"
        >
          <div className="font-mono break-words whitespace-pre-wrap">{tooltip.text}</div>
          {tooltip.subtext && (
            <div
              className={`mt-0.5 text-[10px] leading-snug ${tooltip.isMismatch ? "text-rose-300" : "text-slate-300"
                }`}
            >
              {tooltip.subtext}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
