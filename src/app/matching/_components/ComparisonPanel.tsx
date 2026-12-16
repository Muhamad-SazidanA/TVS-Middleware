"use client";

import React, { useState, useMemo, useRef, useEffect } from "react";
import {
  Search,
  Pencil,
  AlertTriangle,
  X,
  Save,
  Loader2,
  Plus,
  MessageSquarePlus,
  Trash2,
  Check,
  CheckCircle2,
  Archive,
  Lock,
  FolderUp,
  History,
  ChevronDown,
  RefreshCw,
  KeyRound,
  Flag,
  RotateCcw,
  Mail,
} from "lucide-react";
import { normalizeDocCode } from "~/lib/vendorReportConstants";
import {
  buildAllDocMismatches,
  buildSingleFieldMismatchItem,
  buildSpreadsheetRowMismatchItems,
  formatReportShortDate,
  pickTargetDocForStage1FieldRow,
  wasFieldReportedInRecord,
  type VendorReportRecord,
} from "~/lib/vendorReportUiHelpers";
import type { ReportedItemInput } from "~/lib/vendorReportTemplates";
import type {
  BatchDocumentModel,
  ChangeEventCategory,
  ComparisonFieldModel,
  DocumentComparisonGroup,
  FieldChangeEvent,
  ManualNote,
  Stage1AlignedItemRowModel,
  Stage1AlignedRowModel,
  Stage1BlSummaryRowModel,
  Stage1CellData,
} from "./detailTypes";
import type { FieldMatchStatus } from "~/types/documentComparison";
import {
  getStage1CellComparisonStatus,
  getStage1KuncianExplanation,
  isStage1CellValuePresent,
  matchesStage1HeaderSearch,
  matchesStage1StatusKeyword,
} from "./detailAdapter";
import type { DbEquivalencyGroup } from "~/utils/valueEquivalency";
import Stage1LineItemsTables, {
  doesStage1ItemRowBelongToDoc,
  filterStage1BlSummaryRows,
  filterStage1ItemRows,
  type Stage1SpreadsheetRow,
} from "./Stage1LineItemsTables";
import {
  STAGE1_DOC_LABELS,
  STAGE1_DOC_ORDER,
  normalizeStage1DocCode,
  type Stage1DocCode,
} from "~/utils/stage1Config";
import type { Stage1KuncianResolutionResult } from "~/utils/stageLocks";
import { getNextMismatchTarget } from "~/utils/mismatchCycle";

const CHANGE_CATEGORY_STYLES: Record<
  ChangeEventCategory,
  { badge: string; text: string }
> = {
  DATA_ACTION: {
    badge: "bg-teal-50 text-teal-800 border-teal-200",
    text: "text-teal-700",
  },
  KAMUS: {
    badge: "bg-violet-50 text-violet-800 border-violet-200",
    text: "text-violet-700",
  },
  EDIT: {
    badge: "bg-amber-50 text-amber-800 border-amber-200",
    text: "text-amber-700",
  },
  SETUJUI_SATUAN: {
    badge: "bg-emerald-50 text-emerald-800 border-emerald-200",
    text: "text-emerald-700",
  },
  SETUJUI_ALL: {
    badge: "bg-emerald-100/80 text-emerald-900 border-emerald-300",
    text: "text-emerald-800",
  },
  SETUJUI_BERKAS: {
    badge: "bg-blue-50 text-blue-800 border-blue-200",
    text: "text-blue-700",
  },
  BATAL_SETUJUI: {
    badge: "bg-rose-50 text-rose-800 border-rose-200",
    text: "text-rose-700",
  },
  DOC_UPDATE: {
    badge: "bg-sky-50 text-sky-800 border-sky-200",
    text: "text-sky-700",
  },
};

function formatNoteDate(dateStr?: string): string {
  if (!dateStr) return "-";
  try {
    const d = new Date(dateStr);
    const day = String(d.getDate()).padStart(2, "0");
    const months = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
    const month = months[d.getMonth()] || "";
    const hours = String(d.getHours()).padStart(2, "0");
    const mins = String(d.getMinutes()).padStart(2, "0");
    return `${day} ${month}, ${hours}:${mins}`;
  } catch {
    return dateStr;
  }
}

export interface ComparisonPanelProps {
  batchId: string;
  pibDoc: BatchDocumentModel;
  groups: DocumentComparisonGroup[];
  stage1Rows?: Stage1AlignedRowModel[];
  stage1TableRows?: Stage1AlignedRowModel[];
  stage1ItemRows?: Stage1AlignedItemRowModel[];
  stage1BlSummaryRows?: Stage1BlSummaryRowModel[];
  isTableFullWidth?: boolean;
  onTableFullWidthChange?: (isFullWidth: boolean) => void;
  stage1Kuncian?: Stage1KuncianResolutionResult;
  equivalencyGroups?: DbEquivalencyGroup[];
  onSelectKuncianSource?: (
    fieldName: string,
    sourceDoc?: Stage1DocCode,
    action?: "set_source" | "reset_source" | "set_all_source" | "reset_all_source"
  ) => Promise<void> | void;
  updatingKuncianKey?: string | null;
  isStage1Mode?: boolean;
  currentLoadedDoc: BatchDocumentModel;
  activeDocCode?: string;
  onSelectDocCode?: (docCode: string) => void;
  activeFieldId: string | null;
  onSelectField: (fieldId: string, docCode?: string) => void;
  onLoadPibInViewer: (fieldId: string) => void;
  onLoadSupportingInViewer: (fieldId: string, docCode: string) => void;
  onNavigateToDoc?: (docCode: string, page?: number) => void;
  onFieldUpdated: (detailId: number, fieldName: string, newValue: string) => void;
  onManualMatchToggled?: (fieldLabel: string, confirmed: boolean) => void;
  onAddManualNote?: (
    targetType: "field" | "line_item",
    targetKey: string,
    text: string,
    docCode?: string,
    detailId?: number
  ) => Promise<void>;
  onEditManualNote?: (noteId: string, text: string) => Promise<void>;
  onDeleteManualNote?: (noteId: string) => Promise<void>;
  onManageDocuments?: () => void;
  onRefreshDetail?: () => void;
  isRefreshingDetail?: boolean;
  onNotify?: (message: string, type?: "success" | "info" | "warning" | "error") => void;
  batchChangeLogs?: FieldChangeEvent[];
  vendorReports?: VendorReportRecord[];
  latestReportByDetailId?: Record<number, VendorReportRecord>;
  onOpenVendorReport?: (params: {
    detailId: number;
    docCode: string;
    items: ReportedItemInput[];
    defaultMode?: "single" | "stage1";
  }) => void;
  onRetryVendorReport?: (reportId: string) => Promise<void> | void;
  retryingReportId?: string | null;
  workflowStatus?: "Pending" | "Pending Validation" | "Approved" | "Exported" | "Failed";
  isReadOnly?: boolean;
  footer?: React.ReactNode;
  className?: string;
}

export default function ComparisonPanel({
  batchId,
  pibDoc,
  groups,
  stage1Rows = [],
  stage1ItemRows = [],
  stage1BlSummaryRows = [],
  isTableFullWidth = false,
  onTableFullWidthChange,
  stage1Kuncian,
  equivalencyGroups = [],
  onSelectKuncianSource,
  updatingKuncianKey = null,
  isStage1Mode = false,
  currentLoadedDoc,
  activeDocCode,
  onSelectDocCode,
  activeFieldId,
  onSelectField,
  onLoadPibInViewer,
  onLoadSupportingInViewer,
  onNavigateToDoc,
  onFieldUpdated,
  onManualMatchToggled,
  onAddManualNote,
  onEditManualNote,
  onDeleteManualNote,
  onManageDocuments,
  onRefreshDetail,
  isRefreshingDetail = false,
  onNotify,
  batchChangeLogs = [],
  vendorReports = [],
  latestReportByDetailId = {},
  onOpenVendorReport,
  onRetryVendorReport,
  retryingReportId = null,
  workflowStatus = "Pending Validation",
  isReadOnly = false,
  footer,
  className = "",
}: ComparisonPanelProps) {
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [historyModalOpen, setHistoryModalOpen] = useState<boolean>(false);
  const [historyModalTab, setHistoryModalTab] = useState<"audit" | "vendor_reports">("audit");
  const [expandedHistoryMap, setExpandedHistoryMap] = useState<Record<string, boolean>>({});
  const defaultDoc =
    activeDocCode && activeDocCode.toUpperCase() !== "PIB"
      ? activeDocCode
      : "ALL";
  const [internalDocFilter, setInternalDocFilter] = useState<string>(defaultDoc);
  const isControlledFilter = Boolean(
    activeDocCode && activeDocCode.toUpperCase() !== "PIB"
  );
  const selectedDocFilter = isControlledFilter
    ? activeDocCode!
    : internalDocFilter;

  // Manual Match confirmation state (shared for legacy fields & Stage 1 rows)
  const [togglingManualMatchId, setTogglingManualMatchId] = useState<string | null>(null);

  const submitManualMatchToggle = async (params: {
    fieldId: string;
    detailId?: number;
    fieldName: string;
    fieldLabel: string;
    docCode?: string;
    currentlyConfirmed: boolean;
  }) => {
    if (isReadOnly || togglingManualMatchId) return;
    setTogglingManualMatchId(params.fieldId);
    try {
      const newConfirmed = !params.currentlyConfirmed;
      const res = await fetch(`/api/batches/${batchId}/manual-match`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          detailId: params.detailId,
          fieldId: params.fieldId,
          fieldName: params.fieldName,
          fieldLabel: params.fieldLabel,
          docCode: params.docCode,
          confirmed: newConfirmed,
        }),
      });

      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson.error || "Gagal memperbarui status konfirmasi.");
      }

      if (onManualMatchToggled) {
        onManualMatchToggled(params.fieldLabel, newConfirmed);
      } else {
        onFieldUpdated(params.detailId || 0, params.fieldLabel, "");
      }
    } catch (err) {
      console.error("Toggle manual match error:", err);
      onNotify?.(
        err instanceof Error ? err.message : "Gagal memperbarui status konfirmasi.",
        "error"
      );
    } finally {
      setTogglingManualMatchId(null);
    }
  };

  // Inline edit state
  const [editingField, setEditingField] = useState<{
    fieldId: string;
    target: string;
    detailId: number;
    fieldName: string;
    fieldLabel: string;
    docLabel: string;
    currentValue: string;
    targetLevel?: "field" | "table" | "table_cell";
    tableIndex?: number;
  } | null>(null);
  const [editValue, setEditValue] = useState<string>("");
  const [isSavingEdit, setIsSavingEdit] = useState<boolean>(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [fullWidthTableId, setFullWidthTableId] = useState<string | null>(null);
  const [openStage1Section, setOpenStage1Section] = useState<"header" | "table" | null>("header");
  const [isBulkApprovingTable, setIsBulkApprovingTable] = useState<boolean>(false);

  useEffect(() => {
    if (!isTableFullWidth && fullWidthTableId !== null) {
      setFullWidthTableId(null);
    }
  }, [isTableFullWidth, fullWidthTableId]);

  const handleToggleTableFullWidth = (tableId: string | null) => {
    setFullWidthTableId(tableId);
    onTableFullWidthChange?.(Boolean(tableId));
  };

  const handleBulkApproveTableRows = async (
    rows: Stage1SpreadsheetRow[],
    tableTitle: string
  ) => {
    if (isReadOnly || isBulkApprovingTable || rows.length === 0) return;
    setIsBulkApprovingTable(true);
    try {
      const res = await fetch(`/api/batches/${batchId}/manual-match`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          bulk: true,
          docCode: rows[0]?.docCode || "ALL",
          fields: rows.map((r) => ({
            fieldId: r.rowId,
            fieldName: r.rowId,
            fieldLabel: `Baris #${r.number} (${tableTitle})`,
            docCode: r.docCode,
            detailId: r.detailId || r.primaryDetailId,
          })),
        }),
      });
      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson.error || "Gagal menyetujui baris tabel.");
      }
      if (onManualMatchToggled) {
        onManualMatchToggled(`${rows.length} baris ${tableTitle}`, true);
      } else {
        onFieldUpdated(0, tableTitle, "");
      }
    } catch (err) {
      onNotify?.(
        err instanceof Error ? err.message : "Gagal menyetujui baris tabel.",
        "error"
      );
    } finally {
      setIsBulkApprovingTable(false);
    }
  };

  // Manual note dialog state
  const [noteDialog, setNoteDialog] = useState<{
    mode: "add" | "edit";
    noteId?: string;
    targetType: "field" | "line_item";
    targetKey: string;
    docCode?: string;
    detailId?: number;
    text: string;
    label: string;
  } | null>(null);
  const [isSavingNote, setIsSavingNote] = useState<boolean>(false);
  const [noteError, setNoteError] = useState<string | null>(null);

  const handleOpenNoteModal = (
    mode: "add" | "edit",
    targetType: "field" | "line_item",
    targetKey: string,
    docCode?: string,
    detailId?: number,
    initialText: string = "",
    noteId?: string,
    label: string = ""
  ) => {
    if (isReadOnly) return;
    setNoteError(null);
    setNoteDialog({
      mode,
      noteId,
      targetType,
      targetKey,
      docCode,
      detailId,
      text: initialText,
      label,
    });
  };

  const handleSaveNote = async () => {
    if (!noteDialog || !noteDialog.text.trim()) return;
    try {
      setIsSavingNote(true);
      setNoteError(null);
      if (noteDialog.mode === "add") {
        if (onAddManualNote) {
          await onAddManualNote(
            noteDialog.targetType,
            noteDialog.targetKey,
            noteDialog.text.trim(),
            noteDialog.docCode,
            noteDialog.detailId
          );
        }
      } else if (noteDialog.mode === "edit" && noteDialog.noteId) {
        if (onEditManualNote) {
          await onEditManualNote(noteDialog.noteId, noteDialog.text.trim());
        }
      }
      setNoteDialog(null);
    } catch (err) {
      setNoteError(err instanceof Error ? err.message : "Gagal menyimpan catatan.");
    } finally {
      setIsSavingNote(false);
    }
  };

  const handleDeleteNote = async (noteId: string) => {
    if (isReadOnly || !onDeleteManualNote) return;
    try {
      await onDeleteManualNote(noteId);
    } catch (err) {
      console.error("Delete note error:", err);
    }
  };

  // References for scrolling
  const cardRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const tableRowRefs = useRef<Record<string, HTMLTableRowElement | null>>({});
  const groupRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const stage1HeaderScrollRef = useRef<HTMLDivElement | null>(null);
  const stage1TableScrollRef = useRef<HTMLDivElement | null>(null);
  const lastCycledFieldIdRef = useRef<string | null>(null);
  const lastCycledGroupRef = useRef<string | null>(null);
  const pendingScrollBlockRef = useRef<"nearest" | "center">("nearest");

  const isAllSelected =
    (selectedDocFilter || "").toUpperCase() === "ALL" ||
    (selectedDocFilter || "").toUpperCase() === "SEMUA";

  const activeStage1DocCode = isStage1Mode
    ? normalizeStage1DocCode(selectedDocFilter)
    : null;

  // Active document group (strictly one document at a time when filtered, or null if "ALL")
  const currentGroup = useMemo(() => {
    if (isStage1Mode || isAllSelected) return null;
    const targetDoc = (selectedDocFilter || "").toUpperCase();
    return (
      groups.find((g) => g.docCode.toUpperCase() === targetDoc) ||
      groups[0] ||
      null
    );
  }, [isStage1Mode, groups, selectedDocFilter, isAllSelected]);

  // Filter Stage 1 rows by active doc tab and search query
  const filteredStage1Rows = useMemo(() => {
    if (!isStage1Mode) return [];
    const tabFiltered =
      isAllSelected || !activeStage1DocCode
        ? stage1Rows
        : stage1Rows.filter((row) => row.cells[activeStage1DocCode].applicable);

    if (!searchQuery.trim()) return tabFiltered;

    return tabFiltered.filter((row) => {
      const kuncianVal =
        stage1Kuncian?.byFieldName?.[row.kuncianKey || row.fieldName]?.value;
      return matchesStage1HeaderSearch(row, searchQuery, kuncianVal);
    });
  }, [isStage1Mode, isAllSelected, activeStage1DocCode, stage1Rows, searchQuery, stage1Kuncian]);

  // Filter fields and line items of groups based on search query (legacy)
  const filteredGroups = useMemo(() => {
    if (isStage1Mode) return [];
    const q = searchQuery.toLowerCase().trim();
    const source = isAllSelected ? groups : currentGroup ? [currentGroup] : [];
    if (!q) return source;

    return source
      .map((g) => {
        const matchingFields = g.fields.filter(
          (f) =>
            matchesStage1StatusKeyword(f.status, q) ||
            f.label.toLowerCase().includes(q) ||
            f.fieldName.toLowerCase().includes(q) ||
            f.pibValue.toLowerCase().includes(q) ||
            f.supportingValue.toLowerCase().includes(q) ||
            f.number.toLowerCase().includes(q) ||
            (f.matchReason?.toLowerCase().includes(q) ?? false) ||
            (f.kamusReason?.toLowerCase().includes(q) ?? false) ||
            (f.manualNotes || []).some(
              (n) =>
                n.text.toLowerCase().includes(q) ||
                n.author.toLowerCase().includes(q)
            )
        );
        return {
          ...g,
          fields: matchingFields,
          lineItems: [],
        };
      })
      .filter((g) => g.fields.length > 0);
  }, [isStage1Mode, isAllSelected, groups, currentGroup, searchQuery]);

  // Filter Stage 1 line-item rows (per-row) & B/L summary rows by active doc tab and search query
  const filteredStage1ItemRows = useMemo(() => {
    if (!isStage1Mode || stage1ItemRows.length === 0) return [];
    return filterStage1ItemRows(
      stage1ItemRows,
      isAllSelected ? null : activeStage1DocCode,
      searchQuery
    );
  }, [isStage1Mode, stage1ItemRows, isAllSelected, activeStage1DocCode, searchQuery]);

  const filteredStage1BlSummaryRows = useMemo(() => {
    if (!isStage1Mode || stage1BlSummaryRows.length === 0) return [];
    return filterStage1BlSummaryRows(
      stage1BlSummaryRows,
      isAllSelected ? null : activeStage1DocCode,
      searchQuery
    );
  }, [isStage1Mode, stage1BlSummaryRows, isAllSelected, activeStage1DocCode, searchQuery]);

  const stage1SummaryCounts = useMemo(() => {
    const headerMatched = stage1Rows.filter((r) => r.status === "MATCH").length;
    const headerMismatched = stage1Rows.filter((r) => r.status === "MISMATCH").length;
    const headerInfo = stage1Rows.filter((r) => r.status === "NEUTRAL").length;
    const itemMatched = stage1ItemRows.filter((r) => r.status === "MATCH").length;
    const itemMismatched = stage1ItemRows.filter((r) => r.status === "MISMATCH").length;
    const blSumMatched = stage1BlSummaryRows.filter((r) => r.status === "MATCH").length;
    const blSumMismatched = stage1BlSummaryRows.filter((r) => r.status === "MISMATCH").length;
    const matched = headerMatched + itemMatched + blSumMatched;
    const mismatched = headerMismatched + itemMismatched + blSumMismatched;
    const info = headerInfo;
    return {
      matched,
      mismatched,
      info,
      comparableTotal: matched + mismatched,
      total: stage1Rows.length + stage1ItemRows.length + stage1BlSummaryRows.length,
    };
  }, [stage1Rows, stage1ItemRows, stage1BlSummaryRows]);

  const totalAllFieldsCount = useMemo(() => {
    if (isStage1Mode) return stage1SummaryCounts.comparableTotal;
    return groups.reduce((acc, g) => acc + g.fields.length, 0);
  }, [isStage1Mode, stage1SummaryCounts.comparableTotal, groups]);

  const handleTabClick = (docCode: string) => {
    if (docCode.toUpperCase() === selectedDocFilter.toUpperCase()) return;
    if (!isControlledFilter) {
      setInternalDocFilter(docCode);
    }
    onSelectDocCode?.(docCode);
    if (scrollContainerRef.current && scrollContainerRef.current.scrollTop > 0) {
      scrollContainerRef.current.scrollTop = 0;
    }
    if (stage1HeaderScrollRef.current && stage1HeaderScrollRef.current.scrollTop > 0) {
      stage1HeaderScrollRef.current.scrollTop = 0;
    }
    if (stage1TableScrollRef.current && stage1TableScrollRef.current.scrollTop > 0) {
      stage1TableScrollRef.current.scrollTop = 0;
    }
  };

  const tabItems = useMemo(() => {
    if (isStage1Mode) {
      const totalAllCount =
        stage1Rows.length + stage1ItemRows.length + stage1BlSummaryRows.length;
      const anyMismatch = stage1SummaryCounts.mismatched > 0;
      return [
        {
          code: "ALL",
          label: "Semua",
          count: totalAllCount,
          isMatch: !anyMismatch,
          isActive: isAllSelected,
          title: `Semua: ${stage1Rows.length} field header${
            stage1ItemRows.length + stage1BlSummaryRows.length > 0
              ? ` + ${stage1ItemRows.length + stage1BlSummaryRows.length} baris tabel`
              : ""
          } Stage 1`,
        },
        ...STAGE1_DOC_ORDER.map((docCode) => {
          const docHeaderRows = stage1Rows.filter((r) => r.cells[docCode].applicable);
          const docItemRows = stage1ItemRows.filter((r) =>
            doesStage1ItemRowBelongToDoc(r, docCode)
          );
          const docBlSummaryRows = docCode === "BL" ? stage1BlSummaryRows : [];
          const headerMismatches = docHeaderRows.filter(
            (r) =>
              r.status === "MISMATCH" &&
              (!r.disagreeingDocs || r.disagreeingDocs.includes(docCode))
          ).length;
          const itemMismatches = docItemRows.filter(
            (r) =>
              r.status === "MISMATCH" &&
              (!r.disagreeingDocs || r.disagreeingDocs.includes(docCode))
          ).length;
          const blSummaryMismatches = docBlSummaryRows.filter(
            (sr) => sr.status === "MISMATCH"
          ).length;
          const docMismatches = headerMismatches + itemMismatches + blSummaryMismatches;
          const totalDocCount =
            docHeaderRows.length + docItemRows.length + docBlSummaryRows.length;
          const isDocMatch = docMismatches === 0;
          const label = STAGE1_DOC_LABELS[docCode];
          return {
            code: docCode,
            label,
            count: totalDocCount,
            isMatch: isDocMatch,
            isActive: !isAllSelected && activeStage1DocCode === docCode,
            title: `${label}: ${docHeaderRows.length} field + ${
              docItemRows.length + docBlSummaryRows.length
            } baris tabel (${
              isDocMatch ? "Semua Match" : `${docMismatches} Mismatch`
            })`,
          };
        }),
      ];
    }

    const anyMismatch = groups.some((g) => g.mismatchedCount > 0);
    return [
      {
        code: "ALL",
        label: "Semua",
        count: totalAllFieldsCount,
        isMatch: !anyMismatch,
        isActive: isAllSelected,
        title: `Semua: ${totalAllFieldsCount} field`,
      },
      ...groups.map((group) => {
        const isDocMatch = group.mismatchedCount === 0;
        return {
          code: group.docCode,
          label: group.docCode,
          count: group.fields.length,
          isMatch: isDocMatch,
          isActive:
            !isAllSelected &&
            (currentGroup?.docCode || "").toUpperCase() === group.docCode.toUpperCase(),
          title: `${group.docCode}: ${group.fields.length} field (${
            isDocMatch ? "Semua Match" : `${group.mismatchedCount} Mismatch`
          })`,
        };
      }),
    ];
  }, [
    isStage1Mode,
    stage1Rows,
    stage1ItemRows,
    stage1BlSummaryRows,
    stage1SummaryCounts.mismatched,
    activeStage1DocCode,
    groups,
    totalAllFieldsCount,
    isAllSelected,
    currentGroup,
  ]);

  // Auto-scroll to active field card or table row
  useEffect(() => {
    if (activeFieldId) {
      const el = cardRefs.current[activeFieldId] || tableRowRefs.current[activeFieldId];
      const block = pendingScrollBlockRef.current;
      pendingScrollBlockRef.current = "nearest";
      if (el) {
        el.scrollIntoView({
          behavior: "smooth",
          block,
        });
      }
    }
  }, [activeFieldId]);

  interface FieldNavTarget {
    fieldId: string;
    docCode: string;
    page: number;
  }

  const buildVisibleTargetsByStatus = React.useCallback(
    (
      targetStatus: FieldMatchStatus,
      scope: "all" | "header" | "table" = "all"
    ): FieldNavTarget[] => {
      if (isStage1Mode) {
        const headerTargets =
          scope === "all" || scope === "header"
            ? filteredStage1Rows
                .filter((r) => r.status === targetStatus)
                .map((row) => {
                  const preferredCell =
                    (activeStage1DocCode && row.cells[activeStage1DocCode].docPresent
                      ? row.cells[activeStage1DocCode]
                      : null) ||
                    STAGE1_DOC_ORDER.map((c) => row.cells[c]).find(
                      (c) => c.applicable && c.docPresent && (c.bbox || c.page)
                    ) ||
                    STAGE1_DOC_ORDER.map((c) => row.cells[c]).find(
                      (c) => c.applicable && c.docPresent
                    );
                  return {
                    fieldId: row.id,
                    docCode: preferredCell?.docCode || "Invoice",
                    page: preferredCell?.bbox?.page || preferredCell?.page || 1,
                  };
                })
            : [];

        const itemTargets =
          scope === "all" || scope === "table"
            ? filteredStage1ItemRows
                .filter((r) => r.status === targetStatus)
                .map((row) => {
                  const docCode =
                    (activeStage1DocCode &&
                      (activeStage1DocCode === "Invoice"
                        ? row.invoice.present
                        : activeStage1DocCode === "PL"
                        ? row.pl.present
                        : row.bl.present) &&
                      activeStage1DocCode) ||
                    (row.invoice.present ? "Invoice" : row.pl.present ? "PL" : "BL");
                  const side =
                    docCode === "Invoice" ? row.invoice : docCode === "PL" ? row.pl : row.bl;
                  return {
                    fieldId: row.id,
                    docCode,
                    page: side.page || 1,
                  };
                })
            : [];

        const blSummaryTargets =
          scope === "all" || scope === "table"
            ? filteredStage1BlSummaryRows
                .filter((sr) => sr.status === targetStatus)
                .map((sr) => ({
                  fieldId: sr.id,
                  docCode: "BL",
                  page: sr.bl.page || 1,
                }))
            : [];

        return [...headerTargets, ...itemTargets, ...blSummaryTargets];
      }

      return filteredGroups.flatMap((group) =>
        group.fields
          .filter((f) => f.status === targetStatus)
          .map((field) => {
            const hasSupportingLoc =
              field.supportingValue !== "Tidak ada di dokumen ini" &&
              Boolean(field.supportingBbox || field.supportingPage);
            const docCode = hasSupportingLoc ? group.docCode : "PIB";
            const page = hasSupportingLoc
              ? field.supportingBbox?.page || field.supportingPage || 1
              : field.pibBbox?.page || field.pibPage || 1;
            return { fieldId: field.id, docCode, page };
          })
      );
    },
    [
      isStage1Mode,
      filteredStage1Rows,
      filteredStage1ItemRows,
      filteredStage1BlSummaryRows,
      activeStage1DocCode,
      filteredGroups,
    ]
  );

  const allVisibleMatchTargets = useMemo<FieldNavTarget[]>(
    () => buildVisibleTargetsByStatus("MATCH", "all"),
    [buildVisibleTargetsByStatus]
  );

  const allVisibleMismatchTargets = useMemo<FieldNavTarget[]>(
    () => buildVisibleTargetsByStatus("MISMATCH", "all"),
    [buildVisibleTargetsByStatus]
  );

  const handleCycleTargets = (targets: FieldNavTarget[], cycleGroup?: string) => {
    const isSameGroup = !cycleGroup || lastCycledGroupRef.current === cycleGroup;
    const effectiveAnchorId =
      activeFieldId && targets.some((t) => t.fieldId === activeFieldId)
        ? activeFieldId
        : null;
    const effectiveLastCycledId = isSameGroup ? lastCycledFieldIdRef.current : null;

    const next = getNextMismatchTarget(
      targets,
      effectiveAnchorId,
      effectiveLastCycledId
    );
    if (!next) return;

    lastCycledGroupRef.current = cycleGroup ?? null;
    lastCycledFieldIdRef.current = next.fieldId;
    pendingScrollBlockRef.current = "center";

    const isTableTarget =
      next.fieldId.startsWith("stage1_item_") ||
      next.fieldId.startsWith("stage1_bl_summary_");
    if (isStage1Mode) {
      setOpenStage1Section(isTableTarget ? "table" : "header");
    }

    onSelectField(next.fieldId, next.docCode);
    onNavigateToDoc?.(next.docCode, next.page);

    setTimeout(() => {
      const el = cardRefs.current[next.fieldId] || tableRowRefs.current[next.fieldId];
      if (el) {
        el.scrollIntoView({
          behavior: "smooth",
          block: "center",
        });
      }
    }, 220);
  };

  // Shared dialog opener for editing either Stage 1 cells or legacy left/right cards
  const openCellEditDialog = (
    e: React.MouseEvent,
    params: {
      fieldId: string;
      target: string;
      detailId: number;
      fieldName: string;
      fieldLabel: string;
      docLabel: string;
      currentValue: string;
      targetLevel?: "field" | "table" | "table_cell";
      tableIndex?: number;
    }
  ) => {
    e.stopPropagation();
    if (isReadOnly || !params.detailId) return;
    const cleanVal =
      params.currentValue === "Tidak ada di dokumen ini" ||
      params.currentValue === "Tidak ada di tabel ini" ||
      params.currentValue === "Dokumen belum diunggah" ||
      params.currentValue === "Memproses OCR..."
        ? ""
        : params.currentValue;
    setEditingField({
      fieldId: params.fieldId,
      target: params.target,
      detailId: params.detailId,
      fieldName: params.fieldName,
      fieldLabel: params.fieldLabel,
      docLabel: params.docLabel,
      currentValue: cleanVal,
      targetLevel: params.targetLevel,
      tableIndex: params.tableIndex,
    });
    setEditValue(cleanVal);
    setEditError(null);
  };

  // Handle open edit (legacy helper)
  const handleOpenEdit = (
    e: React.MouseEvent,
    field: ComparisonFieldModel,
    group: DocumentComparisonGroup,
    target: "left" | "right"
  ) => {
    const isLeft = target === "left";
    const detailId = isLeft ? field.pibDetailId : field.supportingDetailId;
    if (!detailId) return;

    openCellEditDialog(e, {
      fieldId: field.id,
      target,
      detailId,
      fieldName: field.fieldName,
      fieldLabel: `${field.number}. ${field.label}`,
      docLabel: isLeft ? "PIB (acuan)" : group.docCode,
      currentValue: isLeft ? field.pibValue : field.supportingValue,
    });
  };

  // Submit field edit
  const handleSaveEdit = async () => {
    if (!editingField) return;
    try {
      setIsSavingEdit(true);
      setEditError(null);

      const res = await fetch(`/api/batches/${batchId}/field-edit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          detailId: editingField.detailId,
          fieldName: editingField.fieldName,
          newValue: editValue,
          oldValue: editingField.currentValue,
          ...(editingField.tableIndex !== undefined
            ? { tableIndex: editingField.tableIndex }
            : {}),
          ...(editingField.targetLevel ? { targetLevel: editingField.targetLevel } : {}),
        }),
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Gagal menyimpan perubahan nilai");
      }

      onFieldUpdated(editingField.detailId, editingField.fieldName, editValue);
      setEditingField(null);
    } catch (err) {
      setEditError(
        err instanceof Error ? err.message : "Terjadi kesalahan saat menyimpan"
      );
    } finally {
      setIsSavingEdit(false);
    }
  };

  // Shared JSX helpers used by both Stage 1 side-by-side rows and legacy cards
  const renderFieldStatusBadge = (
    status: string,
    isManualConfirmed?: boolean,
    neutralLabel: string = "-",
    tooltip?: string
  ) => {
    if (isManualConfirmed) {
      return (
        <span
          title={tooltip || "Dikonfirmasi manual Match"}
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200/80"
        >
          <Check className="w-3 h-3 text-emerald-600 stroke-[2.5]" />
          Match
        </span>
      );
    }
    if (status === "MATCH") {
      return (
        <span
          title={tooltip || "Nilai dokumen cocok"}
          className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200/80"
        >
          Match
        </span>
      );
    }
    if (status === "MISMATCH") {
      return (
        <span
          title={tooltip || "Terdapat perbedaan antar dokumen"}
          className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-rose-50 text-rose-700 border border-rose-200/80"
        >
          Mismatch
        </span>
      );
    }
    return (
      <span
        title={tooltip}
        className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium bg-slate-100 text-slate-600 border border-slate-200/80"
      >
        {neutralLabel}
      </span>
    );
  };

  const renderManualConfirmControl = (params: {
    fieldId: string;
    detailId?: number;
    fieldName: string;
    fieldLabel: string;
    docCode?: string;
    isMatch: boolean;
    isManualConfirmed?: boolean;
  }) => {
    if (isReadOnly) return null;
    if (params.isMatch && !params.isManualConfirmed) {
      return null;
    }
    return (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          submitManualMatchToggle({
            fieldId: params.fieldId,
            detailId: params.detailId,
            fieldName: params.fieldName,
            fieldLabel: params.fieldLabel,
            docCode: params.docCode,
            currentlyConfirmed: Boolean(params.isManualConfirmed),
          });
        }}
        disabled={togglingManualMatchId === params.fieldId}
        className={`w-7 h-7 rounded-full border transition-all cursor-pointer flex items-center justify-center shrink-0 shadow-2xs ${
          params.isManualConfirmed
            ? "bg-emerald-50 text-emerald-600 border-emerald-300 hover:bg-emerald-100 hover:border-emerald-400 ring-2 ring-emerald-400/20"
            : "bg-white text-slate-400 border-slate-200 hover:text-emerald-600 hover:border-emerald-300 hover:bg-emerald-50/60"
        }`}
        title={
          params.isManualConfirmed
            ? "Dikonfirmasi manual Match. Klik untuk membatalkan konfirmasi"
            : "Konfirmasi manual sebagai Match (hanya untuk batch ini)"
        }
      >
        {togglingManualMatchId === params.fieldId ? (
          <Loader2 className="w-3.5 h-3.5 animate-spin text-slate-400" />
        ) : (
          <Check className={`w-3.5 h-3.5 ${params.isManualConfirmed ? "stroke-[2.5]" : "stroke-2"}`} />
        )}
      </button>
    );
  };

  const renderChangeHistoryAccordion = (fieldId: string, history?: FieldChangeEvent[]) => {
    if (!history || history.length === 0) return null;
    const isHistoryOpen = Boolean(expandedHistoryMap[fieldId]);
    return (
      <div
        className="mt-2.5 pt-2 border-t border-slate-100 space-y-1.5"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setExpandedHistoryMap((prev) => ({
              ...prev,
              [fieldId]: !prev[fieldId],
            }));
          }}
          aria-expanded={isHistoryOpen}
          className="w-full flex items-center justify-between gap-2 px-2 py-1 -mx-0.5 rounded-md text-[10.5px] font-semibold text-slate-600 hover:text-slate-900 hover:bg-slate-50 transition-colors cursor-pointer"
        >
          <span className="flex items-center gap-1.5">
            <History className="w-3 h-3 text-slate-400" />
            <span>Riwayat Perubahan ({history.length})</span>
          </span>
          <span className="flex items-center gap-1 text-[10px] font-medium text-slate-400">
            <span>{isHistoryOpen ? "Tutup" : "Lihat"}</span>
            <ChevronDown
              className={`w-3.5 h-3.5 transition-transform duration-150 ${
                isHistoryOpen ? "rotate-180 text-slate-600" : ""
              }`}
            />
          </span>
        </button>
        {isHistoryOpen && (
          <div className="space-y-1">
            {history.map((ev) => {
              const style = CHANGE_CATEGORY_STYLES[ev.category] || CHANGE_CATEGORY_STYLES.EDIT;
              return (
                <div
                  key={ev.id}
                  className="px-2 py-1.5 rounded-md bg-slate-50/90 border border-slate-200/70 text-[10.5px] text-slate-700 leading-snug space-y-0.5"
                >
                  <div className="flex items-center justify-between gap-1.5 flex-wrap">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span
                        className={`inline-flex items-center px-1.5 py-0.2 rounded text-[9.5px] font-semibold border ${style.badge}`}
                      >
                        {ev.categoryLabel}
                      </span>
                      <span className="text-[9.5px] font-medium text-slate-500">
                        [{ev.docType}]
                      </span>
                    </div>
                    <span className="text-[9.5px] text-slate-400 shrink-0">
                      {ev.actor}
                      {ev.timestamp ? ` • ${formatNoteDate(ev.timestamp)}` : ""}
                    </span>
                  </div>

                  {ev.category === "KAMUS" ? (
                    <div className="text-[10.5px] text-slate-700">
                      <span className="font-mono text-slate-600">{ev.oldValue}</span>{" "}
                      <span className="text-slate-400">{"->"}</span>{" "}
                      <span className={`font-medium ${style.text}`}>{ev.newValue}</span>
                      {ev.notes && (
                        <div className="text-[9.5px] text-slate-500 mt-0.5">{ev.notes}</div>
                      )}
                    </div>
                  ) : (
                    <div className="text-[10.5px] break-words">
                      <span className="text-slate-500 line-through font-mono">{ev.oldValue}</span>{" "}
                      <span className="text-slate-400">{"->"}</span>{" "}
                      <span className={`font-medium font-mono ${style.text}`}>{ev.newValue}</span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  const renderManualNotesBlock = (params: {
    notes?: ManualNote[];
    fieldName: string;
    fieldDisplayTitle: string;
    docCode?: string;
    detailId?: number;
    hideEmptyTrigger?: boolean;
  }) => {
    const notesList = params.notes || [];
    if (isReadOnly && notesList.length === 0) return null;
    if (params.hideEmptyTrigger && notesList.length === 0) return null;
    return (
      <div
        className="mt-3 pt-2.5 border-t border-slate-100 space-y-1.5"
        onClick={(e) => e.stopPropagation()}
      >
        {notesList.length > 0 && (
          <div className="space-y-1.5">
            {notesList.map((note) => (
              <div
                key={note.id}
                className="flex items-start justify-between gap-2 px-2.5 py-2 bg-slate-50/80 border border-slate-200/70 rounded-lg text-xs text-slate-700"
              >
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1.5 text-[10.5px] text-slate-400 mb-0.5">
                    <span className="font-medium text-slate-600">{note.author || "Operator"}</span>
                    {note.docCode && <span className="text-slate-500">[{note.docCode}]</span>}
                    <span>•</span>
                    <span>{formatNoteDate(note.createdAt)}</span>
                  </div>
                  <p className="text-slate-800 font-normal leading-relaxed break-words">{note.text}</p>
                </div>
                {!isReadOnly && (
                  <div className="flex items-center gap-0.5 shrink-0">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleOpenNoteModal(
                          "edit",
                          note.targetType,
                          note.targetKey,
                          note.docCode,
                          note.detailId,
                          note.text,
                          note.id,
                          params.fieldDisplayTitle
                        );
                      }}
                      className="p-1 rounded text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 transition-colors cursor-pointer"
                      title="Edit catatan"
                    >
                      <Pencil className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDeleteNote(note.id);
                      }}
                      className="p-1 rounded text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                      title="Hapus catatan"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {!isReadOnly && !params.hideEmptyTrigger && (
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                handleOpenNoteModal(
                  "add",
                  "field",
                  params.fieldName,
                  params.docCode,
                  params.detailId,
                  "",
                  undefined,
                  params.fieldDisplayTitle
                );
              }}
              className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-600 hover:text-slate-900 bg-slate-50 hover:bg-slate-100 border border-slate-200/80 px-2.5 py-1 rounded-lg transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5 text-slate-500" />
              <span>Catatan</span>
            </button>
          </div>
        )}
      </div>
    );
  };

  const renderStage1FlatCell = (
    row: Stage1AlignedRowModel,
    cell: Stage1CellData,
    colIndex: number,
    isRowActive: boolean
  ) => {
    const colSpacingClass =
      colIndex === 0 ? "md:pr-3" : colIndex === 1 ? "md:px-3" : "md:pl-3";

    if (!cell.applicable) {
      return (
        <div key={cell.docCode} className={`min-w-0 py-0.5 flex flex-col justify-between ${colSpacingClass}`}>
          <div>
            <div className="flex items-center justify-between gap-1 mb-1">
              <span className="text-[11px] font-medium text-slate-400">{cell.docLabel}</span>
            </div>
            <span className="text-[13.5px] text-slate-300 font-normal select-none">-</span>
          </div>
        </div>
      );
    }

    const isCellActive =
      isRowActive &&
      (currentLoadedDoc?.code || "").toUpperCase() === cell.docCode.toUpperCase();
    const isMutedVal = !isStage1CellValuePresent(cell.value);
    const lockKey = row.kuncianKey || row.fieldName;
    const kuncianField = stage1Kuncian?.byFieldName?.[lockKey];
    const kuncianSourceDoc =
      row.rowType !== "TABLE" && kuncianField?.sourceDoc ? kuncianField.sourceDoc : null;
    const cellStatus = getStage1CellComparisonStatus(
      row,
      cell,
      kuncianSourceDoc,
      equivalencyGroups
    );

    const isKuncianChosen =
      row.rowType !== "TABLE" &&
      Boolean(kuncianSourceDoc && kuncianSourceDoc === cell.docCode) &&
      !isMutedVal;
    const canChooseAsKuncian =
      row.rowType !== "TABLE" &&
      !isReadOnly &&
      cell.docPresent &&
      !isMutedVal &&
      Boolean(onSelectKuncianSource);
    const cellBusyKey = `${lockKey}:${cell.docCode}`;
    const isUpdatingThisKuncian =
      updatingKuncianKey === cellBusyKey ||
      updatingKuncianKey === `ALL:${cell.docCode}` ||
      updatingKuncianKey === "ALL:RESET";
    const isMultilineTable = row.rowType === "TABLE" && !isMutedVal && cell.value.includes("\n");
    const isDisagreeing = cellStatus === "MISMATCH" && !row.isManualConfirmed;
    const isCellMatched = cellStatus === "MATCH";

    const cellToneClass = isCellActive
      ? isDisagreeing
        ? "bg-rose-50 ring-1 ring-rose-400/90 text-rose-900 rounded-md px-2 py-1"
        : isCellMatched
        ? "bg-emerald-50 ring-1 ring-emerald-400/90 text-emerald-950 rounded-md px-2 py-1"
        : "bg-slate-50 ring-1 ring-slate-300/90 text-slate-900 rounded-md px-2 py-1"
      : isDisagreeing
      ? "bg-rose-50/75 text-rose-900 rounded-md px-2 py-1 hover:bg-rose-50"
      : isCellMatched
      ? "bg-emerald-50/65 text-emerald-950 rounded-md px-2 py-1 hover:bg-emerald-50"
      : "rounded-md px-1.5 py-1 hover:bg-slate-50";

    const tooltipParts = [
      `${cell.docLabel}${cell.docPresent && cell.page && !isMutedVal ? ` (Hal. ${cell.page})` : ""}`,
      isKuncianChosen ? "Patokan Kuncian S1" : null,
      cell.isDataAction && cell.originalValue
        ? `Data Action: "${cell.originalValue}" -> "${cell.value}"`
        : null,
      !cell.docPresent
        ? "Dokumen belum diunggah atau masih memproses OCR"
        : !cell.bbox && !isMutedVal
        ? "Klik untuk membuka halaman (koordinat box tidak tersedia)"
        : "Klik untuk sorot di PDF",
    ].filter(Boolean);

    return (
      <div key={cell.docCode} className={`min-w-0 flex flex-col justify-between ${colSpacingClass}`}>
        <div
          onClick={(e) => {
            e.stopPropagation();
            onSelectField(row.id, cell.docCode);
            if (cell.docPresent) {
              onNavigateToDoc?.(cell.docCode, cell.page || 1);
              onLoadSupportingInViewer(row.id, cell.docCode);
            }
          }}
          className={`group/cell flex-1 flex flex-col justify-between transition-colors ${
            cell.docPresent ? "cursor-pointer" : "cursor-default opacity-70"
          } ${cellToneClass}`}
          title={tooltipParts.join(" • ")}
        >
          <div className="min-w-0">
            <div className="flex items-center justify-between gap-1 mb-1">
              <span
                className={`text-[11px] ${
                  isCellActive ? "font-semibold" : "font-medium"
                } ${
                  isDisagreeing
                    ? "text-rose-700/90"
                    : isCellMatched
                    ? "text-emerald-700/90"
                    : isCellActive
                    ? "text-slate-700"
                    : "text-slate-400"
                }`}
              >
                {cell.docLabel}
              </span>
              {cell.docPresent && cell.page && !isMutedVal && (
                <span className="text-[10.5px] text-slate-400 group-hover/cell:text-blue-600 transition-colors shrink-0">
                  Hal. {cell.page}
                </span>
              )}
            </div>

            <div
              className={`break-words whitespace-pre-line ${
                isMultilineTable
                  ? "max-h-36 overflow-y-auto pr-1 font-mono text-[12.5px] leading-relaxed"
                  : "text-[13.5px] leading-[1.45]"
              } ${
                isMutedVal
                  ? cell.value === "-"
                    ? "text-slate-300 font-normal"
                    : "text-[12.5px] text-slate-400 italic font-normal"
                  : isDisagreeing
                  ? "font-normal text-rose-900"
                  : isCellMatched
                  ? "font-normal text-emerald-950"
                  : "font-normal text-slate-900"
              }`}
            >
              {cell.value}
              {isKuncianChosen && (
                <span
                  className="inline-flex items-center align-middle ml-1 text-slate-400"
                  title="Patokan Data Kuncian Stage 1"
                >
                  <KeyRound className="w-3 h-3" />
                </span>
              )}
              {cell.isManual && (
                <span className="ml-1 inline-block text-[10px] font-medium text-amber-700 bg-amber-50 px-1 rounded align-middle">
                  diedit
                </span>
              )}
            </div>

            {cell.isDataAction && cell.originalValue && (
              <div
                className={`mt-1 text-[11px] text-slate-500 leading-snug ${
                  isMultilineTable ? "max-h-16 overflow-y-auto whitespace-pre-line" : ""
                }`}
                title={`Data Action dari OCR: "${cell.originalValue}" -> "${cell.value}"`}
              >
                <span className="font-medium text-teal-700">DA:</span>{" "}
                <span className="text-slate-400 line-through font-mono">{cell.originalValue}</span>{" "}
                <span className="text-slate-400">→</span>{" "}
                <span className="text-slate-700 font-mono">{cell.value}</span>
              </div>
            )}
          </div>

          {(canChooseAsKuncian || (!isReadOnly && cell.docPresent && cell.detailId > 0)) && (
            <div className="flex items-center gap-2 mt-1.5 pt-0.5 text-[11px] flex-wrap">
              {canChooseAsKuncian && !isKuncianChosen && (
                <button
                  type="button"
                  disabled={Boolean(updatingKuncianKey)}
                  onClick={(e) => {
                    e.stopPropagation();
                    void onSelectKuncianSource?.(lockKey, cell.docCode, "set_source");
                  }}
                  className="inline-flex items-center gap-0.5 text-slate-500 hover:text-slate-900 transition-colors cursor-pointer disabled:opacity-50"
                  title={`Jadikan nilai ${cell.docLabel} sebagai Data Kuncian Stage 1`}
                >
                  {isUpdatingThisKuncian ? (
                    <Loader2 className="w-2.5 h-2.5 animate-spin" />
                  ) : (
                    <KeyRound className="w-2.5 h-2.5" />
                  )}
                  <span>Patokan</span>
                </button>
              )}
              {canChooseAsKuncian && isKuncianChosen && (
                <button
                  type="button"
                  disabled={Boolean(updatingKuncianKey)}
                  onClick={(e) => {
                    e.stopPropagation();
                    void onSelectKuncianSource?.(lockKey, cell.docCode, "reset_source");
                  }}
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200 hover:bg-rose-50 hover:text-rose-700 hover:border-rose-200 transition-colors cursor-pointer disabled:opacity-50 font-medium"
                  title="Terpilih sebagai Patokan Kuncian — klik untuk batalkan pilihan"
                >
                  {isUpdatingThisKuncian ? (
                    <Loader2 className="w-2.5 h-2.5 animate-spin" />
                  ) : (
                    <KeyRound className="w-2.5 h-2.5" />
                  )}
                  <span>Kuncian ✓ • Batal</span>
                </button>
              )}
              {!isReadOnly && cell.docPresent && cell.detailId > 0 && (
                <button
                  type="button"
                  onClick={(e) =>
                    openCellEditDialog(e, {
                      fieldId: row.id,
                      target: cell.docCode,
                      detailId: cell.detailId,
                      fieldName: row.fieldName,
                      fieldLabel:
                        row.rowType === "TABLE"
                          ? `Table ${row.number}. ${row.label}`
                          : `${row.number}. ${row.label}`,
                      docLabel: cell.docLabel,
                      currentValue: cell.value,
                      targetLevel: row.rowType === "TABLE" ? "table" : "field",
                    })
                  }
                  className="inline-flex items-center gap-0.5 text-slate-500 hover:text-slate-900 transition-colors cursor-pointer"
                  title={`Edit nilai ${cell.docLabel}`}
                >
                  <Pencil className="w-2.5 h-2.5" />
                  <span>Edit</span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    );
  };

  const renderStage1FlatCheck = (row: Stage1AlignedRowModel) => {
    const isMatch = row.status === "MATCH";
    const lockKey = row.kuncianKey || row.fieldName;

    if (!row.isComparable) {
      return (
        <span
          className="w-5 h-5 rounded-full border border-slate-200 text-slate-300 inline-flex items-center justify-center shrink-0"
          title={row.matchReason || "Hanya ada di 1 dokumen"}
          aria-label="Info"
        >
          <Check className="w-3 h-3 stroke-[2]" />
        </span>
      );
    }

    if (isMatch && !row.isManualConfirmed) {
      return (
        <span
          className="w-5 h-5 rounded-full border border-emerald-400/80 bg-emerald-50/50 text-emerald-600 inline-flex items-center justify-center shrink-0"
          title={row.matchReason || "Nilai dokumen cocok"}
          aria-label="Match"
        >
          <Check className="w-3 h-3 stroke-[2.25]" />
        </span>
      );
    }

    if (isReadOnly) {
      return (
        <span
          className={`w-5 h-5 rounded-full border inline-flex items-center justify-center shrink-0 ${
            row.isManualConfirmed
              ? "bg-emerald-600 border-emerald-600 text-white"
              : "border-rose-300 text-rose-400 bg-white"
          }`}
          title={row.matchReason || "Mismatch"}
        >
          <Check className="w-3 h-3 stroke-[2.25]" />
        </span>
      );
    }

    return (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          submitManualMatchToggle({
            fieldId: row.id,
            detailId: row.primaryDetailId,
            fieldName: lockKey,
            fieldLabel: row.rowType === "TABLE" ? `Table: ${row.label}` : row.label,
            docCode: row.primaryDocCode,
            currentlyConfirmed: Boolean(row.isManualConfirmed),
          });
        }}
        disabled={togglingManualMatchId === row.id}
        className={`w-5 h-5 rounded-full border transition-all cursor-pointer inline-flex items-center justify-center shrink-0 ${
          row.isManualConfirmed
            ? "bg-emerald-600 border-emerald-600 text-white hover:bg-emerald-700"
            : "bg-white border-rose-300 text-rose-400 hover:border-emerald-500 hover:bg-emerald-50 hover:text-emerald-600"
        }`}
        title={
          row.isManualConfirmed
            ? "Dikonfirmasi manual Match. Klik untuk membatalkan konfirmasi"
            : "Terdapat perbedaan — klik untuk konfirmasi manual Match"
        }
        aria-label={row.isManualConfirmed ? "Batalkan konfirmasi match" : "Konfirmasi match"}
      >
        {togglingManualMatchId === row.id ? (
          <Loader2 className="w-3 h-3 animate-spin text-slate-400" />
        ) : (
          <Check className="w-3 h-3 stroke-[2.25]" />
        )}
      </button>
    );
  };

  const renderStage1FlatRow = (row: Stage1AlignedRowModel) => {
    const isActive = activeFieldId === row.id;
    const isMatch = row.status === "MATCH";
    const isMismatch = row.status === "MISMATCH";
    const lockKey = row.kuncianKey || row.fieldName;
    const displayTitle =
      row.rowType === "TABLE" ? `Table ${row.number}. ${row.label}` : `${row.number}. ${row.label}`;

    const jumpTargetCell =
      (activeStage1DocCode && row.cells[activeStage1DocCode].docPresent
        ? row.cells[activeStage1DocCode]
        : null) ||
      STAGE1_DOC_ORDER.map((c) => row.cells[c]).find((c) => c.applicable && c.docPresent);

    const kf = stage1Kuncian?.byFieldName?.[lockKey];
    const effectiveMatchReason = getStage1KuncianExplanation(
      row,
      kf?.sourceDoc ?? null,
      equivalencyGroups
    );
    const headerTooltip = [
      `Field: ${row.fieldName}`,
      kf
        ? kf.sourceDoc
          ? `Kuncian S1 (${kf.sourceDocLabel}): ${kf.value.replace(/\n/g, " ")}`
          : "Kuncian S1: Belum dipilih"
        : null,
      effectiveMatchReason || null,
    ]
      .filter(Boolean)
      .join(" • ");

    const cardStatusClass = isActive
      ? isMatch
        ? "bg-white border-emerald-400 border-l-[4px] border-l-emerald-600 ring-1 ring-emerald-200/80 shadow-xs"
        : isMismatch
        ? "bg-white border-rose-400 border-l-[4px] border-l-rose-600 ring-1 ring-rose-200/80 shadow-xs"
        : "bg-white border-slate-400 border-l-[4px] border-l-slate-500 ring-1 ring-slate-200 shadow-xs"
      : isMatch
      ? "bg-white border-slate-200/90 border-l-[3px] border-l-emerald-500 hover:border-emerald-300/90 shadow-2xs"
      : isMismatch
      ? "bg-white border-rose-200/90 border-l-[3px] border-l-rose-500 hover:border-rose-300 shadow-2xs"
      : "bg-white border-slate-200/90 border-l-[3px] border-l-slate-300 hover:border-slate-300 shadow-2xs";

    return (
      <div
        key={row.id}
        ref={(el) => {
          cardRefs.current[row.id] = el;
        }}
        onClick={() => {
          if (jumpTargetCell) {
            onSelectField(row.id, jumpTargetCell.docCode);
            onNavigateToDoc?.(jumpTargetCell.docCode, jumpTargetCell.page || 1);
          } else {
            onSelectField(row.id);
          }
        }}
        className={`group/row scroll-mt-4 rounded-xl border px-3.5 py-3 transition-all cursor-pointer ${cardStatusClass}`}
      >
        {/* Card Header: Title on left, Catatan + Status Badge (Match / Mismatch / Info) + Check toggle on right */}
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0 flex items-center gap-2">
            <h4
              className="text-[13.5px] font-semibold text-slate-900 leading-snug truncate"
              title={headerTooltip}
            >
              {displayTitle}
            </h4>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {!isReadOnly && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleOpenNoteModal(
                    "add",
                    "field",
                    lockKey,
                    row.primaryDocCode,
                    row.primaryDetailId,
                    "",
                    undefined,
                    displayTitle
                  );
                }}
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[11px] font-medium text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors cursor-pointer"
                title="Tambah catatan pada field ini"
                aria-label={`Tambah catatan ${displayTitle}`}
              >
                <MessageSquarePlus className="w-3 h-3" />
                <span>Catatan</span>
              </button>
            )}
            {(() => {
              const cardTargetDoc = pickTargetDocForStage1FieldRow(
                row,
                activeStage1DocCode,
                stage1Kuncian,
                equivalencyGroups
              );
              const targetCell = row.cells[cardTargetDoc];
              const cardDetailId =
                targetCell?.docPresent && targetCell.detailId > 0 ? targetCell.detailId : 0;
              const cardReport = cardDetailId > 0 ? latestReportByDetailId?.[cardDetailId] : undefined;
              const fieldWasReported = wasFieldReportedInRecord(
                cardReport,
                cardTargetDoc,
                row.label || row.fieldName,
                row.fieldName
              );
              const reportedDate =
                fieldWasReported && cardReport
                  ? formatReportShortDate(cardReport.sentAt || cardReport.createdAt)
                  : "";
              return (
                <>
                  {reportedDate && (
                    <span
                      className="inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 whitespace-nowrap"
                      title={`Reported ke ${cardReport?.recipientEmail}`}
                    >
                      Reported &bull; {reportedDate}
                    </span>
                  )}
                  {isMismatch && onOpenVendorReport && cardDetailId > 0 && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenVendorReport({
                          detailId: cardDetailId,
                          docCode: cardTargetDoc,
                          items: [buildSingleFieldMismatchItem(row, cardTargetDoc, stage1Kuncian)],
                          defaultMode: "single",
                        });
                      }}
                      className="p-1 rounded-md text-rose-500 hover:text-rose-700 hover:bg-rose-50 transition-colors cursor-pointer"
                      title={`Report mismatch ${displayTitle} ke Vendor`}
                      aria-label={`Report mismatch ${displayTitle} ke Vendor`}
                    >
                      <Flag className="w-3.5 h-3.5" />
                    </button>
                  )}
                </>
              );
            })()}
            {renderFieldStatusBadge(
              row.status,
              row.isManualConfirmed,
              "Info",
              effectiveMatchReason
            )}
            {isMismatch && !kf?.sourceDoc && (
              <span
                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[10px] font-medium bg-amber-50 text-amber-700 border border-amber-200 whitespace-nowrap"
                title="Wajib klik Patokan pada Invoice, Packing List, atau B/L sebelum Approve Stage 1"
              >
                <KeyRound className="w-2.5 h-2.5" />
                <span>Pilih Kuncian</span>
              </span>
            )}
            {row.isComparable && renderStage1FlatCheck(row)}
          </div>
        </div>

        {/* 3 Aligned Document Value Columns (Invoice | Packing List | B/L) */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 md:gap-0 md:divide-x md:divide-slate-100 mt-2.5 pt-2.5 border-t border-slate-100">
          {STAGE1_DOC_ORDER.map((docCode, colIndex) =>
            renderStage1FlatCell(row, row.cells[docCode], colIndex, isActive)
          )}
        </div>

        {/* Always show match/kamus explanation + collapsible Riwayat Perubahan + manual notes */}
        {(effectiveMatchReason || (row.changeHistory?.length ?? 0) > 0 || (row.manualNotes?.length ?? 0) > 0) && (
          <div className="mt-2.5 pt-2 border-t border-slate-100 space-y-1">
            {effectiveMatchReason && (
              <p
                className={`text-[11.5px] leading-snug ${
                  isMatch ? "text-emerald-700" : isMismatch ? "text-rose-700" : "text-slate-500"
                }`}
              >
                <span>{effectiveMatchReason}</span>
                {row.manualConfirmedBy && (
                  <span className="ml-1 text-emerald-600/90">(oleh {row.manualConfirmedBy})</span>
                )}
              </p>
            )}
            {renderChangeHistoryAccordion(row.id, row.changeHistory)}
            {renderManualNotesBlock({
              notes: row.manualNotes,
              fieldName: lockKey,
              fieldDisplayTitle: displayTitle,
              docCode: row.primaryDocCode,
              detailId: row.primaryDetailId,
              hideEmptyTrigger: true,
            })}
          </div>
        )}
      </div>
    );
  };

  return (
    <div
      className={`flex flex-col h-full bg-white rounded-2xl border border-slate-200/90 shadow-xs overflow-hidden ${className}`}
    >
      {/* 1. Clean 2-Row Header Bar: Row 1 (Title, Status & Actions) + Row 2 (Search & Document Tabs inline) */}
      <div className="px-4 py-2.5 border-b border-slate-200/80 bg-white space-y-2 shrink-0">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2 min-w-0 flex-wrap">
            <h3 className="font-semibold text-[15px] text-slate-900 truncate">
              Data perbandingan{" "}
              {isAllSelected
                ? "(Semua)"
                : isStage1Mode && activeStage1DocCode
                ? `(${STAGE1_DOC_LABELS[activeStage1DocCode]})`
                : currentGroup
                ? `(${currentGroup.docCode})`
                : ""}
            </h3>
            {workflowStatus === "Exported" ? (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-sky-50 text-sky-700 border border-sky-200/80">
                <Archive className="w-3 h-3 text-sky-600" />
                <span>Exported</span>
              </span>
            ) : workflowStatus === "Approved" ? (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200/80">
                <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                <span>Approved</span>
              </span>
            ) : workflowStatus === "Pending" ? (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-amber-50 text-amber-700 border border-amber-200/80">
                <Lock className="w-3 h-3 text-amber-600" />
                <span>Pending</span>
              </span>
            ) : (
              <span className="text-[11.5px] font-medium text-blue-600">
                Pending Validation
              </span>
            )}
            {(() => {
              const hasMismatch = isStage1Mode
                ? isAllSelected
                  ? stage1SummaryCounts.mismatched > 0
                  : [...filteredStage1Rows, ...filteredStage1ItemRows, ...filteredStage1BlSummaryRows].some(
                      (r) =>
                        r.status === "MISMATCH" &&
                        (!activeStage1DocCode ||
                          !r.disagreeingDocs ||
                          r.disagreeingDocs.includes(activeStage1DocCode))
                    )
                : isAllSelected
                ? groups.some((g) => g.mismatchedCount > 0)
                : (currentGroup?.mismatchedCount ?? 0) > 0;
              if (!hasMismatch) {
                const canCycleAllMatch = allVisibleMatchTargets.length > 0;
                return (
                  <button
                    type="button"
                    onClick={() => handleCycleTargets(allVisibleMatchTargets)}
                    disabled={!canCycleAllMatch}
                    className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200/80 transition-all ${
                      canCycleAllMatch
                        ? "cursor-pointer hover:bg-emerald-100 active:scale-95"
                        : "opacity-60 cursor-default"
                    }`}
                    title={
                      canCycleAllMatch
                        ? "Klik untuk melompati field match secara berurutan"
                        : "Tidak ada field match yang tampil"
                    }
                  >
                    Match
                  </button>
                );
              }
              const canCycleAll = allVisibleMismatchTargets.length > 0;
              return (
                <button
                  type="button"
                  onClick={() => handleCycleTargets(allVisibleMismatchTargets)}
                  disabled={!canCycleAll}
                  className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-rose-50 text-rose-700 border border-rose-200/80 transition-all ${
                    canCycleAll
                      ? "cursor-pointer hover:bg-rose-100 active:scale-95"
                      : "opacity-60 cursor-default"
                  }`}
                  title={
                    canCycleAll
                      ? "Klik untuk melompati field mismatch secara berurutan"
                      : "Tidak ada field mismatch yang tampil"
                  }
                >
                  Mismatch
                </button>
              );
            })()}
          </div>

          <div className="flex items-center gap-1.5 shrink-0 flex-wrap justify-end">
            {(() => {
              const targetDocCodeForReport =
                activeStage1DocCode ||
                (normalizeDocCode(currentLoadedDoc?.code) ? currentLoadedDoc.code : null);
              const matchedDocForReport =
                (targetDocCodeForReport
                  ? groups.find(
                      (g) => g.docCode.toUpperCase() === targetDocCodeForReport.toUpperCase()
                    )?.supportingDoc
                  : null) ||
                (currentLoadedDoc && normalizeDocCode(currentLoadedDoc.code)
                  ? currentLoadedDoc
                  : null) ||
                groups.find((g) => Boolean(normalizeDocCode(g.docCode)) && g.supportingDoc.id > 0)
                  ?.supportingDoc;
              if (!matchedDocForReport || matchedDocForReport.id <= 0) return null;
              const sentReport = latestReportByDetailId?.[matchedDocForReport.id];
              const reportedDate =
                sentReport?.status === "SENT"
                  ? formatReportShortDate(sentReport.sentAt || sentReport.createdAt)
                  : "";
              const stage1TargetCode = (normalizeStage1DocCode(matchedDocForReport.code) ||
                "Invoice") as Stage1DocCode;
              const stage1DocsCount = groups.filter(
                (g) => Boolean(normalizeStage1DocCode(g.docCode)) && g.supportingDoc.id > 0
              ).length;
              const reportItems = isStage1Mode
                ? buildAllDocMismatches({
                    docCode: stage1TargetCode,
                    stage1Rows,
                    stage1ItemRows,
                    stage1BlSummaryRows,
                    stage1Kuncian,
                    equivalencyGroups,
                  })
                : [];

              return (
                <>
                  {reportedDate && (
                    <span
                      className="inline-flex items-center px-2 py-0.5 rounded-full text-[10.5px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 whitespace-nowrap"
                      title={`Terakhir dilaporkan ke ${sentReport?.recipientEmail}`}
                    >
                      Reported &bull; {reportedDate}
                    </span>
                  )}
                  {onOpenVendorReport && (
                    <button
                      type="button"
                      onClick={() =>
                        onOpenVendorReport({
                          detailId: matchedDocForReport.id,
                          docCode: matchedDocForReport.code,
                          items: reportItems,
                          defaultMode:
                            isStage1Mode && isAllSelected && stage1DocsCount > 1
                              ? "stage1"
                              : "single",
                        })
                      }
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-medium text-rose-600 hover:text-rose-700 bg-white hover:bg-rose-50 border border-rose-200 transition-colors cursor-pointer shrink-0"
                      title={
                        isStage1Mode && isAllSelected && stage1DocsCount > 1
                          ? "Laporkan dokumen Stage 1 (per file / sekaligus 3 file) ke Vendor"
                          : `Laporkan mismatch ${matchedDocForReport.name || matchedDocForReport.code} ke Vendor`
                      }
                      aria-label={`Report ${matchedDocForReport.code} ke Vendor`}
                    >
                      <Flag className="w-3.5 h-3.5" />
                      <span className="hidden xl:inline">Report</span>
                    </button>
                  )}
                </>
              );
            })()}
            {onRefreshDetail && (
              <button
                type="button"
                onClick={onRefreshDetail}
                disabled={isRefreshingDetail}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium text-slate-600 hover:text-slate-900 bg-white hover:bg-slate-50 border border-slate-200/80 transition-colors cursor-pointer shrink-0 disabled:opacity-60 disabled:cursor-not-allowed"
                title="Muat ulang data detail terbaru (dokumen, Kamus Ekuivalensi, Data Actions)"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 text-slate-400 ${
                    isRefreshingDetail ? "animate-spin text-slate-900" : ""
                  }`}
                />
                <span>{isRefreshingDetail ? "Memuat..." : "Load Detail"}</span>
              </button>
            )}
            {batchChangeLogs.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setHistoryModalTab("audit");
                  setHistoryModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium text-slate-600 hover:text-slate-900 bg-white hover:bg-slate-50 border border-slate-200/80 transition-colors cursor-pointer shrink-0"
                title="Lihat seluruh log perubahan batch (Data Action, Kamus, Edit, Setujui)"
              >
                <History className="w-3.5 h-3.5 text-slate-400" />
                <span>Log ({batchChangeLogs.length})</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setHistoryModalTab("vendor_reports");
                setHistoryModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium text-slate-600 hover:text-slate-900 bg-white hover:bg-slate-50 border border-slate-200/80 transition-colors cursor-pointer shrink-0"
              title="Lihat riwayat pengiriman email Report ke Vendor"
            >
              <Mail className="w-3.5 h-3.5 text-slate-400" />
              <span>Vendor Reports ({vendorReports.length})</span>
            </button>
            {onManageDocuments && !isReadOnly && (
              <button
                type="button"
                onClick={onManageDocuments}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium text-slate-600 hover:text-slate-900 bg-white hover:bg-slate-50 border border-slate-200/80 transition-colors cursor-pointer shrink-0"
                title="Kelola, tambah, atau upload ulang dokumen batch"
              >
                <FolderUp className="w-3.5 h-3.5 text-slate-400" />
                <span>Kelola File</span>
              </button>
            )}
          </div>
        </div>

        {isReadOnly && (
          <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-600">
            <Lock className="w-3.5 h-3.5 text-slate-500 shrink-0" />
            <span>
              Mode <strong className="font-semibold text-slate-800">Read-only ({workflowStatus})</strong>: edit nilai, konfirmasi manual, dan catatan dikunci.
            </span>
          </div>
        )}

        {/* PIB document replacement note if replaced (legacy mode only) */}
        {!isStage1Mode && pibDoc?.updateHistory && pibDoc.updateHistory.length > 0 && (() => {
          const latestPibUpdate = pibDoc.updateHistory[pibDoc.updateHistory.length - 1];
          if (!latestPibUpdate) return null;
          return (
            <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-50/80 border border-amber-200/80 text-xs text-amber-900">
              <History className="w-3.5 h-3.5 text-amber-700 shrink-0" />
              <span className="truncate">
                PIB diperbarui: <strong className="font-semibold">{latestPibUpdate.fileName}</strong> • {formatNoteDate(latestPibUpdate.updatedAt)}
              </span>
            </div>
          );
        })()}

        {/* Row 2: Search Input + Document Switcher Tabs Inline */}
        <div className="flex items-center gap-2 flex-wrap xl:flex-nowrap">
          <div className="relative flex-1 min-w-[170px]">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={
                isAllSelected
                  ? isStage1Mode
                    ? "Cari field, nilai, atau status..."
                    : "Cari field, nilai, atau tabel..."
                  : isStage1Mode && activeStage1DocCode
                  ? `Cari di ${STAGE1_DOC_LABELS[activeStage1DocCode]}...`
                  : `Cari di ${currentGroup?.docCode || ""}...`
              }
              className="w-full pl-8 pr-7 py-1.5 text-[13px] bg-slate-50/80 hover:bg-slate-50 focus:bg-white border border-slate-200/90 rounded-lg text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900/10 focus:border-slate-400 transition-all"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 text-xs font-bold p-0.5 cursor-pointer"
              >
                ×
              </button>
            )}
          </div>

          <div className="flex items-center gap-1 p-0.5 bg-slate-100/80 rounded-lg border border-slate-200/60 overflow-x-auto no-scrollbar shrink-0 max-w-full">
            {tabItems.map((tab) => (
              <button
                key={tab.code}
                type="button"
                onClick={() => handleTabClick(tab.code)}
                className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors duration-150 cursor-pointer select-none shrink-0 flex items-center gap-1.5 ${
                  tab.isActive
                    ? "bg-white text-slate-900 shadow-2xs"
                    : "text-slate-600 hover:text-slate-900 hover:bg-slate-200/40"
                }`}
                title={tab.title}
              >
                <span>{tab.label}</span>
                <span
                  className={`text-[11px] px-1.5 py-0.2 rounded-full font-mono font-semibold ${
                    tab.isMatch
                      ? "bg-emerald-50 text-emerald-700"
                      : "bg-rose-50 text-rose-700"
                  }`}
                >
                  {tab.count}
                </span>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* 2. Body Area (200ms Mutually Exclusive Accordion with Table docked at bottom when closed) */}
      {isStage1Mode ? (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-white">
          {filteredStage1Rows.length === 0 &&
          filteredStage1ItemRows.length === 0 &&
          filteredStage1BlSummaryRows.length === 0 ? (
            <div className="flex-1 min-h-0 overflow-y-auto no-scrollbar bg-slate-50/40 p-3">
              <div className="p-8 text-center text-slate-400 italic text-xs bg-white rounded-xl border border-dashed border-slate-200">
                Tidak ada field Stage 1 yang sesuai dengan kata kunci pencarian.
              </div>
            </div>
          ) : (() => {
            const visibleMatchCount = filteredStage1Rows.filter((r) => r.status === "MATCH").length;
            const visibleMismatchCount = filteredStage1Rows.filter((r) => r.status === "MISMATCH").length;
            const visibleInfoCount = filteredStage1Rows.filter((r) => r.status === "NEUTRAL").length;
            const hasHeaderSection = filteredStage1Rows.length > 0;
            const hasTableSection =
              filteredStage1ItemRows.length > 0 || filteredStage1BlSummaryRows.length > 0;
            const tableTotalCount =
              filteredStage1ItemRows.length + filteredStage1BlSummaryRows.length;
            const tableMatchCount =
              filteredStage1ItemRows.filter((r) => r.status === "MATCH").length +
              filteredStage1BlSummaryRows.filter((r) => r.status === "MATCH").length;
            const tableMismatchCount =
              filteredStage1ItemRows.filter((r) => r.status === "MISMATCH").length +
              filteredStage1BlSummaryRows.filter((r) => r.status === "MISMATCH").length;
            const headerMatchTargets = buildVisibleTargetsByStatus("MATCH", "header");
            const headerMismatchTargets = buildVisibleTargetsByStatus("MISMATCH", "header");
            const headerInfoTargets = buildVisibleTargetsByStatus("NEUTRAL", "header");
            const tableMatchTargets = buildVisibleTargetsByStatus("MATCH", "table");
            const tableMismatchTargets = buildVisibleTargetsByStatus("MISMATCH", "table");

            const isHeaderOpen =
              hasHeaderSection &&
              (openStage1Section === "header" || (!hasTableSection && openStage1Section !== null));
            const isTableOpen =
              hasTableSection &&
              (openStage1Section === "table" || (!hasHeaderSection && openStage1Section !== null));

            const toggleStage1Section = (target: "header" | "table") => {
              const currentlyOpen = target === "header" ? isHeaderOpen : isTableOpen;
              const next: "header" | "table" | null = currentlyOpen ? null : target;
              if (next !== "table" && fullWidthTableId) {
                handleToggleTableFullWidth(null);
              }
              setOpenStage1Section(next);
            };

            const spacerTrack =
              !isHeaderOpen && !isTableOpen ? "minmax(0px, 1fr)" : "minmax(0px, 0fr)";
            const gridRows = [
              ...(hasHeaderSection
                ? ["auto", isHeaderOpen ? "minmax(0px, 1fr)" : "minmax(0px, 0fr)"]
                : []),
              spacerTrack,
              ...(hasTableSection
                ? ["auto", isTableOpen ? "minmax(0px, 1fr)" : "minmax(0px, 0fr)"]
                : []),
            ].join(" ");

            const showTableTopBorder = !(hasHeaderSection && !isHeaderOpen && isTableOpen);

            return (
              <div
                className="flex-1 min-h-0 grid transition-[grid-template-rows] duration-200 ease-out overflow-hidden bg-white"
                style={{ gridTemplateRows: gridRows }}
              >
                {/* SECTION 1 BAR: STAGE 1 Header */}
                {hasHeaderSection && (
                  <div className="z-10 flex items-center justify-between gap-2 px-4 py-2.5 bg-white border-b border-slate-200/80">
                    <button
                      id="stage1-header-heading"
                      type="button"
                      aria-expanded={isHeaderOpen}
                      aria-controls="stage1-header-content"
                      onClick={() => toggleStage1Section("header")}
                      className="flex items-center gap-2 min-w-0 cursor-pointer group text-left rounded py-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900/15"
                    >
                      <span className="font-bold text-[10.5px] uppercase tracking-wider text-blue-700 bg-blue-50/90 px-2 py-0.5 rounded shrink-0">
                        Stage 1
                      </span>
                      <span className="text-[13.5px] font-semibold text-slate-900 group-hover:text-slate-600 truncate">
                        Header ({filteredStage1Rows.length} field sejajar)
                      </span>
                    </button>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          handleCycleTargets(headerMatchTargets, "header-MATCH")
                        }
                        disabled={headerMatchTargets.length === 0}
                        className={`text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200/70 px-2 py-0.5 rounded-full transition-all ${
                          headerMatchTargets.length > 0
                            ? "cursor-pointer hover:bg-emerald-100 active:scale-95"
                            : "opacity-60 cursor-default"
                        }`}
                        title="Klik untuk melompati field Match secara berurutan (awal → akhir → awal)"
                      >
                        {visibleMatchCount} Match
                      </button>
                      {visibleMismatchCount > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            handleCycleTargets(headerMismatchTargets, "header-MISMATCH")
                          }
                          disabled={headerMismatchTargets.length === 0}
                          className={`text-[11px] font-semibold text-rose-700 bg-rose-50 border border-rose-200/70 px-2 py-0.5 rounded-full transition-all ${
                            headerMismatchTargets.length > 0
                              ? "cursor-pointer hover:bg-rose-100 active:scale-95"
                              : "opacity-60 cursor-default"
                          }`}
                          title="Klik untuk melompati field Mismatch secara berurutan (awal → akhir → awal)"
                        >
                          {visibleMismatchCount} Mismatch
                        </button>
                      )}
                      {visibleInfoCount > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            handleCycleTargets(headerInfoTargets, "header-NEUTRAL")
                          }
                          disabled={headerInfoTargets.length === 0}
                          className={`text-[11px] font-medium text-slate-600 bg-slate-100 border border-slate-200/80 px-2 py-0.5 rounded-full transition-all ${
                            headerInfoTargets.length > 0
                              ? "cursor-pointer hover:bg-slate-200/80 active:scale-95"
                              : "opacity-60 cursor-default"
                          }`}
                          title="Klik untuk melompati field Info secara berurutan (awal → akhir → awal)"
                        >
                          {visibleInfoCount} Info
                        </button>
                      )}
                      <button
                        type="button"
                        aria-expanded={isHeaderOpen}
                        aria-controls="stage1-header-content"
                        aria-label={isHeaderOpen ? "Tutup Header Stage 1" : "Buka Header Stage 1"}
                        onClick={() => toggleStage1Section("header")}
                        className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900/15"
                      >
                        <ChevronDown
                          className={`w-4 h-4 transition-transform duration-200 ease-out ${
                            isHeaderOpen ? "rotate-0" : "-rotate-90"
                          }`}
                        />
                      </button>
                    </div>
                  </div>
                )}

                {/* SECTION 1 CONTENT: STAGE 1 Header per-field status cards */}
                {hasHeaderSection && (
                  <div
                    id="stage1-header-content"
                    role="region"
                    aria-labelledby="stage1-header-heading"
                    aria-hidden={!isHeaderOpen}
                    className={`min-h-0 overflow-hidden transition-[opacity,visibility] duration-200 ease-out ${
                      isHeaderOpen
                        ? "opacity-100 visible"
                        : "opacity-0 invisible pointer-events-none"
                    }`}
                  >
                    <div className="h-full min-h-0 flex flex-col bg-slate-50/50">
                      {!isReadOnly && onSelectKuncianSource && (() => {
                        const headerRowsAll = stage1Rows.filter((r) => r.rowType !== "TABLE");
                        const mismatchTotal = headerRowsAll.filter(
                          (r) => r.status === "MISMATCH"
                        ).length;
                        const mismatchSelected = headerRowsAll.filter((r) => {
                          if (r.status !== "MISMATCH") return false;
                          const lk = r.kuncianKey || r.fieldName;
                          return Boolean(stage1Kuncian?.byFieldName?.[lk]?.sourceDoc);
                        }).length;
                        const anySelectedCount = headerRowsAll.filter((r) => {
                          const lk = r.kuncianKey || r.fieldName;
                          return Boolean(stage1Kuncian?.byFieldName?.[lk]?.sourceDoc);
                        }).length;
                        return (
                          <div className="shrink-0 px-3 py-1.5 bg-white border-b border-slate-200/80 flex items-center justify-between gap-2 flex-wrap text-[11px]">
                            <div className="flex items-center gap-1.5 text-slate-600">
                              <KeyRound className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                              <span className="font-medium">
                                Patokan Kuncian:
                              </span>
                              <span
                                className={`font-semibold px-1.5 py-0.2 rounded-full border text-[10px] ${
                                  mismatchTotal > 0 && mismatchSelected < mismatchTotal
                                    ? "bg-amber-50 text-amber-700 border-amber-200"
                                    : "bg-emerald-50 text-emerald-700 border-emerald-200"
                                }`}
                              >
                                {mismatchTotal > 0
                                  ? `${mismatchSelected}/${mismatchTotal} Mismatch`
                                  : `${anySelectedCount}/${headerRowsAll.length} Dipilih`}
                              </span>
                            </div>

                            <div className="flex items-center gap-1 flex-wrap">
                              <span className="text-[10.5px] text-slate-400 mr-0.5">
                                Patokan Semua:
                              </span>
                              {(STAGE1_DOC_ORDER as readonly Stage1DocCode[]).map((docCode) => {
                                const hasAnyForDoc = headerRowsAll.some(
                                  (r) =>
                                    r.cells[docCode]?.applicable &&
                                    r.cells[docCode].docPresent &&
                                    isStage1CellValuePresent(r.cells[docCode].value)
                                );
                                if (!hasAnyForDoc) return null;
                                return (
                                  <button
                                    key={docCode}
                                    type="button"
                                    disabled={Boolean(updatingKuncianKey)}
                                    onClick={() =>
                                      void onSelectKuncianSource("__ALL__", docCode, "set_all_source")
                                    }
                                    className="px-2 py-0.5 rounded-md border border-slate-200 bg-slate-50 hover:bg-blue-50 hover:text-blue-700 hover:border-blue-200 text-slate-700 font-medium transition-colors cursor-pointer disabled:opacity-50"
                                    title={`Jadikan ${STAGE1_DOC_LABELS[docCode]} sebagai Patokan Kuncian untuk semua field yang tersedia`}
                                  >
                                    {STAGE1_DOC_LABELS[docCode]}
                                  </button>
                                );
                              })}
                              {anySelectedCount > 0 && (
                                <button
                                  type="button"
                                  disabled={Boolean(updatingKuncianKey)}
                                  onClick={() =>
                                    void onSelectKuncianSource("__ALL__", undefined, "reset_all_source")
                                  }
                                  className="px-2 py-0.5 rounded-md border border-rose-200 bg-rose-50/70 hover:bg-rose-100 text-rose-700 font-medium transition-colors cursor-pointer disabled:opacity-50"
                                  title="Reset seluruh pilihan Patokan Kuncian Stage 1"
                                >
                                  Reset
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })()}
                      <div
                        ref={stage1HeaderScrollRef}
                        className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden slim-scrollbar px-3 py-2.5 space-y-2.5"
                      >
                        {filteredStage1Rows.map((row) => renderStage1FlatRow(row))}
                      </div>
                    </div>
                  </div>
                )}

                {/* DOCKING SPACER: fills center when both sections closed so Table stays anchored at bottom */}
                <div aria-hidden="true" className="min-h-0 overflow-hidden bg-white" />

                {/* SECTION 2 BAR: TABLE STAGE 1 (docks at bottom when closed, rises under Header when opened) */}
                {hasTableSection && (
                  <div
                    className={`z-10 flex items-center justify-between gap-2 px-4 py-2.5 bg-white ${
                      showTableTopBorder ? "border-t border-slate-200/80" : ""
                    } ${isTableOpen ? "border-b border-slate-200/80" : ""}`}
                  >
                    <button
                      id="stage1-table-heading"
                      type="button"
                      aria-expanded={isTableOpen}
                      aria-controls="stage1-table-content"
                      onClick={() => toggleStage1Section("table")}
                      className="flex items-center gap-2 min-w-0 cursor-pointer group text-left rounded py-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900/15"
                    >
                      <span className="font-bold text-[10.5px] uppercase tracking-wider text-indigo-700 bg-indigo-50/90 px-2 py-0.5 rounded shrink-0">
                        Table Stage 1
                      </span>
                      <span className="text-[13.5px] font-semibold text-slate-900 group-hover:text-slate-600 truncate">
                        Rincian Barang ({tableTotalCount} baris
                        {filteredStage1BlSummaryRows.length > 0 ? " incl. B/L" : ""})
                      </span>
                    </button>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          handleCycleTargets(tableMatchTargets, "table-MATCH")
                        }
                        disabled={tableMatchTargets.length === 0}
                        className={`text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200/70 px-2 py-0.5 rounded-full transition-all ${
                          tableMatchTargets.length > 0
                            ? "cursor-pointer hover:bg-emerald-100 active:scale-95"
                            : "opacity-60 cursor-default"
                        }`}
                        title="Klik untuk melompati baris tabel Match secara berurutan (awal → akhir → awal)"
                      >
                        {tableMatchCount} Match
                      </button>
                      {tableMismatchCount > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            handleCycleTargets(tableMismatchTargets, "table-MISMATCH")
                          }
                          disabled={tableMismatchTargets.length === 0}
                          className={`text-[11px] font-semibold text-rose-700 bg-rose-50 border border-rose-200/70 px-2 py-0.5 rounded-full transition-all ${
                            tableMismatchTargets.length > 0
                              ? "cursor-pointer hover:bg-rose-100 active:scale-95"
                              : "opacity-60 cursor-default"
                          }`}
                          title="Klik untuk melompati baris tabel Mismatch secara berurutan (awal → akhir → awal)"
                        >
                          {tableMismatchCount} Mismatch
                        </button>
                      )}
                      <button
                        type="button"
                        aria-expanded={isTableOpen}
                        aria-controls="stage1-table-content"
                        aria-label={isTableOpen ? "Tutup Table Stage 1" : "Buka Table Stage 1"}
                        onClick={() => toggleStage1Section("table")}
                        className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900/15"
                      >
                        <ChevronDown
                          className={`w-4 h-4 transition-transform duration-200 ease-out ${
                            isTableOpen ? "rotate-0" : "-rotate-90"
                          }`}
                        />
                      </button>
                    </div>
                  </div>
                )}

                {/* SECTION 2 CONTENT: TABLE STAGE 1 Per-Row Spreadsheet Tables */}
                {hasTableSection && (
                  <div
                    id="stage1-table-content"
                    role="region"
                    aria-labelledby="stage1-table-heading"
                    aria-hidden={!isTableOpen}
                    className={`min-h-0 overflow-hidden transition-[opacity,visibility] duration-200 ease-out ${
                      isTableOpen
                        ? "opacity-100 visible"
                        : "opacity-0 invisible pointer-events-none"
                    }`}
                  >
                    <div
                      ref={stage1TableScrollRef}
                      className="h-full min-h-0 overflow-y-auto overflow-x-hidden slim-scrollbar px-3.5 py-3 bg-slate-50/50"
                    >
                      <Stage1LineItemsTables
                        itemRows={stage1ItemRows}
                        blSummaryRows={stage1BlSummaryRows}
                        activeDocFilter={isAllSelected ? null : activeStage1DocCode}
                        searchQuery={searchQuery}
                        activeFieldId={activeFieldId}
                        isReadOnly={isReadOnly}
                        togglingManualMatchId={togglingManualMatchId}
                        fullWidthTableId={fullWidthTableId}
                        onToggleFullWidth={handleToggleTableFullWidth}
                        onSelectRow={(rowId, docCode, page) => {
                          onSelectField(rowId, docCode);
                          onNavigateToDoc?.(docCode, page || 1);
                        }}
                        onToggleManualMatch={submitManualMatchToggle}
                        onFlagRow={
                          onOpenVendorReport
                            ? ({ detailId, docCode, row }) => {
                                onOpenVendorReport({
                                  detailId,
                                  docCode,
                                  items: buildSpreadsheetRowMismatchItems(
                                    row,
                                    stage1ItemRows,
                                    stage1BlSummaryRows
                                  ),
                                  defaultMode: "single",
                                });
                              }
                            : undefined
                        }
                        onOpenCellEdit={(cellParams) => {
                          if (isReadOnly || !cellParams.detailId) return;
                          setEditingField({
                            fieldId: cellParams.fieldId,
                            target: cellParams.target,
                            detailId: cellParams.detailId,
                            fieldName: cellParams.fieldName,
                            fieldLabel: cellParams.fieldLabel,
                            docLabel: cellParams.docLabel,
                            currentValue: cellParams.currentValue,
                            targetLevel: "table_cell",
                            tableIndex: cellParams.tableIndex,
                          });
                          setEditValue(cellParams.currentValue);
                          setEditError(null);
                        }}
                        onOpenNoteModal={(
                          mode,
                          targetKey,
                          docCode,
                          detailId,
                          initialText,
                          noteId,
                          label
                        ) =>
                          handleOpenNoteModal(
                            mode,
                            "line_item",
                            targetKey,
                            docCode,
                            detailId,
                            initialText || "",
                            noteId,
                            label || ""
                          )
                        }
                        onDeleteNote={handleDeleteNote}
                        onBulkApproveRows={handleBulkApproveTableRows}
                        onNotify={onNotify}
                        rowElementRefs={tableRowRefs}
                      />
                    </div>
                  </div>
                )}
              </div>
            );
          })()}
        </div>
      ) : (
        <div ref={scrollContainerRef} className="flex-1 overflow-y-auto overflow-x-hidden no-scrollbar px-3.5 pb-4 pt-0 space-y-6 bg-slate-50/40">
          {filteredGroups.length === 0 ? (
            <div className="p-8 text-center text-slate-400 italic text-xs bg-white rounded-xl border border-dashed border-slate-200 mt-3.5">
              Tidak ada perbandingan field yang sesuai dengan kata kunci pencarian.
            </div>
          ) : (
            filteredGroups.map((group) => {
            return (
              <div
                key={group.docCode}
                ref={(el) => {
                  groupRefs.current[group.docCode] = el;
                }}
                className="space-y-3"
              >
                {/* Sub-header: FIELD (Sticky / Fixed at the top) */}
                <div className="sticky top-0 z-10 bg-white/95 backdrop-blur-xs py-2.5 -mx-3.5 px-3.5 border-b border-slate-200/80 shadow-2xs flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-[10px] uppercase tracking-wider text-blue-700 bg-blue-50 border border-blue-200 px-2 py-0.5 rounded">
                      Field
                    </span>
                    <span className="text-xs font-semibold text-slate-700">
                      Header ({group.fields.length} field)
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 text-xs font-semibold">
                    {(() => {
                      const mapGroupFieldsToTargets = (statusFilter: FieldMatchStatus) =>
                        group.fields
                          .filter((f) => f.status === statusFilter)
                          .map((field) => {
                            const hasSupportingLoc =
                              field.supportingValue !== "Tidak ada di dokumen ini" &&
                              Boolean(field.supportingBbox || field.supportingPage);
                            return {
                              fieldId: field.id,
                              docCode: hasSupportingLoc ? group.docCode : "PIB",
                              page: hasSupportingLoc
                                ? field.supportingBbox?.page || field.supportingPage || 1
                                : field.pibBbox?.page || field.pibPage || 1,
                            };
                          });
                      const groupMatchTargets = mapGroupFieldsToTargets("MATCH");
                      const groupMismatchTargets = mapGroupFieldsToTargets("MISMATCH");
                      const canCycleMatch = groupMatchTargets.length > 0;
                      const canCycleGroup = groupMismatchTargets.length > 0;

                      return (
                        <>
                          <button
                            type="button"
                            onClick={() => handleCycleTargets(groupMatchTargets)}
                            disabled={!canCycleMatch}
                            className={`text-[10px] font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200/80 px-2 py-0.5 rounded-full transition-all ${
                              canCycleMatch
                                ? "cursor-pointer hover:bg-emerald-100 hover:border-emerald-300 active:scale-95"
                                : "opacity-60 cursor-default"
                            }`}
                            title={
                              canCycleMatch
                                ? `Klik untuk melompati field match ${group.docCode} secara berurutan`
                                : `Tidak ada field match ${group.docCode} yang tampil`
                            }
                          >
                            {group.matchedCount} Match
                          </button>
                          {group.mismatchedCount > 0 && (
                            <button
                              type="button"
                              onClick={() => handleCycleTargets(groupMismatchTargets)}
                              disabled={!canCycleGroup}
                              className={`text-[10px] font-semibold text-rose-800 bg-rose-50 border border-rose-200/80 px-2 py-0.5 rounded-full transition-all ${
                                canCycleGroup
                                  ? "cursor-pointer hover:bg-rose-100 hover:border-rose-300 active:scale-95"
                                  : "opacity-60 cursor-default"
                              }`}
                              title={
                                canCycleGroup
                                  ? `Klik untuk mengarahkan ke field mismatch ${group.docCode} secara berurutan`
                                  : `Field mismatch ${group.docCode} sedang tersembunyi oleh pencarian`
                              }
                            >
                              {group.mismatchedCount} Mismatch
                            </button>
                          )}
                        </>
                      );
                    })()}
                  </div>
                </div>

                {/* Supporting document replacement note if updated/replaced */}
                {group.supportingDoc?.updateHistory && group.supportingDoc.updateHistory.length > 0 && (() => {
                  const latestUpdate =
                    group.supportingDoc.updateHistory[
                      group.supportingDoc.updateHistory.length - 1
                    ];
                  if (!latestUpdate) return null;
                  return (
                    <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-amber-50/80 border border-amber-200/80 text-[11px] text-amber-900">
                      <History className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                      <span className="truncate">
                        {group.docCode} diperbarui:{" "}
                        <strong className="font-semibold">{latestUpdate.fileName}</strong> •{" "}
                        {formatNoteDate(latestUpdate.updatedAt)}
                      </span>
                    </div>
                  );
                })()}

                {/* Field Cards for this Group */}
                <div className="space-y-2.5 pt-1">
                  {group.fields.map((field) => {
                    const isActive = activeFieldId === field.id;
                    const isMatch = field.status === "MATCH";
                    const isMismatch = field.status === "MISMATCH";

                    let cardBgBorder =
                      "border-slate-200/90 bg-white hover:border-slate-300 shadow-2xs";
                    if (isActive) {
                      cardBgBorder =
                        "border-blue-500 bg-blue-50/20 ring-1 ring-blue-400 shadow-2xs";
                    } else if (isMatch) {
                      cardBgBorder =
                        "border-slate-200/90 border-l-3 border-l-emerald-500 bg-white hover:border-slate-300 shadow-2xs";
                    } else if (isMismatch) {
                      cardBgBorder =
                        "border-slate-200/90 border-l-3 border-l-rose-500 bg-white hover:border-slate-300 shadow-2xs";
                    }

                    const isLoadedPib =
                      (currentLoadedDoc?.code || "").toUpperCase() === "PIB";
                    const isLoadedSupporting =
                      (currentLoadedDoc?.code || "").toUpperCase() ===
                      group.docCode.toUpperCase();

                    const isPibActive = isActive && isLoadedPib;
                    const isSupportingActive = isActive && isLoadedSupporting;

                    const pibCardStyle = isPibActive
                      ? "border-blue-500 bg-blue-50/25 ring-1 ring-blue-400 shadow-2xs"
                      : "border-slate-300 bg-white hover:border-blue-400 hover:ring-1 hover:ring-blue-300 hover:shadow-2xs";

                    const supportingCardStyle = isSupportingActive
                      ? "border-blue-500 bg-blue-50/25 ring-1 ring-blue-400 shadow-2xs"
                      : "border-slate-300 bg-white hover:border-blue-400 hover:ring-1 hover:ring-blue-300 hover:shadow-2xs";

                    return (
                      <div
                        key={field.id}
                        ref={(el) => {
                          cardRefs.current[field.id] = el;
                        }}
                        onClick={() => {
                          onSelectField(field.id, group.docCode);
                          if (currentLoadedDoc.code.toUpperCase() === "PIB") {
                            onNavigateToDoc?.("PIB", field.pibPage || 1);
                          } else {
                            if (field.supportingPage && field.supportingValue !== "Tidak ada di dokumen ini") {
                              onNavigateToDoc?.(group.docCode, field.supportingPage);
                            } else {
                              onNavigateToDoc?.("PIB", field.pibPage || 1);
                            }
                          }
                        }}
                        className={`scroll-mt-14 rounded-xl border p-3 transition-all cursor-pointer ${cardBgBorder}`}
                      >
                        {/* Card Title & Status Badge + Confirm Button */}
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-xs text-slate-900 tracking-tight">
                            {field.number}. {field.label}
                          </span>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {renderFieldStatusBadge(field.status, field.isManualConfirmed)}
                            {renderManualConfirmControl({
                              fieldId: field.id,
                              detailId: field.supportingDetailId || field.pibDetailId,
                              fieldName: field.fieldName,
                              fieldLabel: field.label,
                              docCode: field.docCode || group.docCode,
                              isMatch,
                              isManualConfirmed: field.isManualConfirmed,
                            })}
                          </div>
                        </div>

                        {field.matchReason && (
                          <p className="text-[10px] text-emerald-700 font-medium mt-0.5 italic flex items-center gap-1">
                            <span>{field.matchReason}</span>
                            {field.manualConfirmedBy && (
                              <span className="not-italic text-emerald-600 text-[9.5px]">
                                (oleh {field.manualConfirmedBy})
                              </span>
                            )}
                          </p>
                        )}

                        {/* Side-by-side Inner Cards */}
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 mt-2.5">
                          {/* Left Inner Card: PIB (acuan) */}
                          <div
                            onClick={(e) => {
                              e.stopPropagation();
                              onSelectField(field.id, "PIB");
                              onNavigateToDoc?.("PIB", field.pibPage || 1);
                              onLoadPibInViewer(field.id);
                            }}
                            className={`border rounded-lg p-2.5 flex flex-col justify-between transition-all cursor-pointer group ${pibCardStyle}`}
                            title="Klik untuk melihat dokumen PIB pada viewer"
                          >
                            <div>
                              <div className="flex items-center justify-between gap-1 mb-1">
                                <span className="text-[10px] font-semibold text-slate-500 tracking-wide">
                                  PIB (acuan)
                                </span>
                                {field.pibPage ? (
                                  <span className="text-[9px] font-semibold text-blue-700 bg-blue-50 border border-blue-100 px-1.5 py-0.2 rounded">
                                    Hal. {field.pibPage}
                                  </span>
                                ) : null}
                              </div>

                              <div className="text-xs font-semibold text-slate-800 break-words leading-snug">
                                {field.pibValue || "-"}
                                {field.pibIsManual && (
                                  <span className="ml-1 text-[9px] text-amber-600 bg-amber-50 px-1 rounded border border-amber-200">
                                    diedit
                                  </span>
                                )}
                              </div>

                              {field.pibIsDataAction && field.pibOriginalValue && (
                                <div className="mt-1.5 px-2 py-1 bg-slate-50 border border-slate-200/90 rounded-md text-[10.5px] text-slate-700 leading-snug">
                                  <span className="font-semibold text-slate-800">Data Action:</span>{" "}
                                  <span className="text-slate-500 line-through font-mono">{field.pibOriginalValue}</span>{" "}
                                  <span className="text-slate-400">{"->"}</span>{" "}
                                  <span className="text-slate-900 font-medium font-mono">{field.pibValue}</span>
                                </div>
                              )}

                              {!field.pibBbox && (
                                <p className="text-[10px] text-slate-400 italic mt-0.5">
                                  Lokasi tidak tersedia
                                </p>
                              )}
                            </div>

                            {!isReadOnly && (
                              <div className="flex items-center justify-end mt-1.5 pt-1 border-t border-slate-100">
                                <button
                                  type="button"
                                  onClick={(e) =>
                                    handleOpenEdit(e, field, group, "left")
                                  }
                                  className="p-1 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors"
                                  title="Edit nilai PIB"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            )}
                          </div>

                          {/* Right Inner Card: Supporting Document */}
                          <div
                            onClick={(e) => {
                              e.stopPropagation();
                              onSelectField(field.id, group.docCode);
                              if (field.supportingPage && field.supportingValue !== "Tidak ada di dokumen ini") {
                                onNavigateToDoc?.(group.docCode, field.supportingPage);
                              } else {
                                onNavigateToDoc?.(group.docCode, 1);
                              }
                              onLoadSupportingInViewer(field.id, group.docCode);
                            }}
                            className={`border rounded-lg p-2.5 flex flex-col justify-between transition-all cursor-pointer group ${supportingCardStyle}`}
                            title={`Klik untuk melihat dokumen ${group.docCode} pada viewer`}
                          >
                            <div>
                              <div className="flex items-center justify-between gap-1 mb-1">
                                <span className="text-[10px] font-semibold text-slate-500 tracking-wide">
                                  {group.docCode}
                                </span>
                                {field.supportingPage &&
                                field.supportingValue !==
                                  "Tidak ada di dokumen ini" ? (
                                  <span className="text-[9px] font-semibold text-blue-700 bg-blue-50 border border-blue-100 px-1.5 py-0.2 rounded">
                                    Hal. {field.supportingPage}
                                  </span>
                                ) : null}
                              </div>

                              <div
                                className={`text-xs font-semibold break-words leading-snug ${
                                  field.supportingValue ===
                                  "Tidak ada di dokumen ini"
                                    ? "text-slate-400 italic font-normal"
                                    : "text-slate-800"
                                }`}
                              >
                                {field.supportingValue}
                                {field.supportingIsManual && (
                                  <span className="ml-1 text-[9px] text-amber-600 bg-amber-50 px-1 rounded border border-amber-200">
                                    diedit
                                  </span>
                                )}
                              </div>

                              {field.supportingIsDataAction && field.supportingOriginalValue && (
                                <div className="mt-1.5 px-2 py-1 bg-slate-50 border border-slate-200/90 rounded-md text-[10.5px] text-slate-700 leading-snug">
                                  <span className="font-semibold text-slate-800">Data Action:</span>{" "}
                                  <span className="text-slate-500 line-through font-mono">{field.supportingOriginalValue}</span>{" "}
                                  <span className="text-slate-400">{"->"}</span>{" "}
                                  <span className="text-slate-900 font-medium font-mono">{field.supportingValue}</span>
                                </div>
                              )}

                              {!field.supportingBbox &&
                                field.supportingValue !==
                                  "Tidak ada di dokumen ini" && (
                                  <p className="text-[10px] text-slate-400 italic mt-0.5">
                                    Lokasi tidak tersedia
                                  </p>
                                )}
                            </div>

                            {!isReadOnly && (
                              <div className="flex items-center justify-end mt-1.5 pt-1 border-t border-slate-100">
                                <button
                                  type="button"
                                  onClick={(e) =>
                                    handleOpenEdit(e, field, group, "right")
                                  }
                                  className="p-1 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors"
                                  title={`Edit nilai ${group.docCode}`}
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            )}
                          </div>
                        </div>

                        {renderChangeHistoryAccordion(field.id, field.changeHistory)}
                        {renderManualNotesBlock({
                          notes: field.manualNotes,
                          fieldName: field.fieldName,
                          fieldDisplayTitle: `${field.number}. ${field.label}`,
                          docCode: group.docCode,
                          detailId: field.supportingDetailId || field.pibDetailId,
                        })}
                      </div>
                    );
                  })}


                </div>
              </div>
              );
            })
          )}
        </div>
      )}

      {/* 4. Panel Footer (Actions Slot) */}
      {footer && (
        <div className="px-3.5 py-2 border-t border-slate-200/80 bg-white flex items-center shrink-0">
          {footer}
        </div>
      )}

      {/* 5. Inline Edit Modal Dialog */}
      {editingField && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-5 shadow-2xl border border-slate-200 animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div>
                <h4 className="font-bold text-sm text-slate-900">
                  Edit nilai field
                </h4>
                <p className="text-xs text-slate-500 mt-0.5">
                  {editingField.fieldLabel} • {editingField.docLabel}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingField(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="py-4 space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Nilai saat ini:
                </label>
                <div className="px-3 py-2 bg-slate-50 rounded-xl text-xs text-slate-600 font-mono border border-slate-200 max-h-32 overflow-y-auto whitespace-pre-wrap">
                  {editingField.currentValue || "(kosong)"}
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Nilai baru:
                </label>
                {editingField.targetLevel === "table" || editingField.currentValue.includes("\n") ? (
                  <div className="space-y-1">
                    <textarea
                      value={editValue}
                      onChange={(e) => setEditValue(e.target.value)}
                      rows={Math.min(10, Math.max(3, editValue.split("\n").length + 1))}
                      placeholder="Masukkan nilai (1 baris per row tabel)..."
                      className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-xl text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900/10 focus:border-slate-900"
                      autoFocus
                    />
                    {editingField.targetLevel === "table" && (
                      <p className="text-[10px] text-slate-500">
                        Setiap baris mewakili 1 row pada tabel dokumen ini (pisahkan dengan Enter).
                      </p>
                    )}
                  </div>
                ) : (
                  <input
                    type="text"
                    value={editValue}
                    onChange={(e) => setEditValue(e.target.value)}
                    placeholder="Masukkan nilai yang benar..."
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-xl text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900/10 focus:border-slate-900"
                    autoFocus
                  />
                )}
              </div>

              {editError && (
                <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-700 flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4 shrink-0 text-rose-500" />
                  <span>{editError}</span>
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setEditingField(null)}
                className="px-3 py-1.5 rounded-xl text-xs font-medium text-slate-600 hover:bg-slate-100 border border-slate-200 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleSaveEdit}
                disabled={isSavingEdit || editValue === editingField.currentValue}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer transition-colors"
              >
                {isSavingEdit ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Save className="w-3.5 h-3.5" />
                )}
                <span>Simpan perubahan</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 5. Manual Note Dialog Modal */}
      {noteDialog && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-5 shadow-2xl border border-slate-200 animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div>
                <h4 className="font-bold text-sm text-slate-900">
                  {noteDialog.mode === "add" ? "Tambah Catatan Manual" : "Edit Catatan Manual"}
                </h4>
                <p className="text-xs text-slate-500 mt-0.5">
                  {noteDialog.label}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setNoteDialog(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="py-4">
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Isi catatan
              </label>
              <textarea
                value={noteDialog.text}
                onChange={(e) => setNoteDialog({ ...noteDialog, text: e.target.value })}
                placeholder="Tuliskan catatan verifikasi di sini..."
                rows={3}
                className="w-full text-xs font-normal border border-slate-200 rounded-xl px-3 py-2 text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900 focus:border-transparent transition-all"
                autoFocus
              />
              {noteError && (
                <p className="text-xs text-rose-600 mt-1 font-medium">{noteError}</p>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setNoteDialog(null)}
                className="px-3.5 py-1.5 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-100 transition-colors"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleSaveNote}
                disabled={isSavingNote || !noteDialog.text.trim()}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 transition-colors shadow-xs"
              >
                {isSavingNote ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Menyimpan...</span>
                  </>
                ) : (
                  <>
                    <Save className="w-3.5 h-3.5" />
                    <span>Simpan</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 6. Full Batch Audit Log Modal */}
      {historyModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setHistoryModalOpen(false)}
        >
          <div
            className="bg-white rounded-2xl max-w-2xl w-full max-h-[80vh] flex flex-col shadow-2xl border border-slate-200 animate-in fade-in zoom-in-95 duration-150"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-100">
              <div>
                <h4 className="font-bold text-sm text-slate-900">
                  Log &amp; Vendor Reports Batch #{batchId}
                </h4>
                <p className="text-xs text-slate-500 mt-0.5">
                  Riwayat perubahan dokumen dan laporan email yang dikirim ke vendor
                </p>
              </div>
              <button
                type="button"
                onClick={() => setHistoryModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-5 pt-2 border-b border-slate-100 flex items-center gap-2">
              <button
                type="button"
                onClick={() => setHistoryModalTab("audit")}
                className={`px-3 py-2 text-xs font-semibold border-b-2 transition-colors cursor-pointer ${
                  historyModalTab === "audit"
                    ? "border-blue-600 text-blue-700"
                    : "border-transparent text-slate-500 hover:text-slate-800"
                }`}
              >
                Riwayat Perubahan ({batchChangeLogs.length})
              </button>
              <button
                type="button"
                onClick={() => setHistoryModalTab("vendor_reports")}
                className={`px-3 py-2 text-xs font-semibold border-b-2 transition-colors cursor-pointer ${
                  historyModalTab === "vendor_reports"
                    ? "border-blue-600 text-blue-700"
                    : "border-transparent text-slate-500 hover:text-slate-800"
                }`}
              >
                Vendor Reports ({vendorReports.length})
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-2">
              {historyModalTab === "vendor_reports" ? (
                vendorReports.length === 0 ? (
                  <div className="py-10 text-center text-xs text-slate-400">
                    Belum ada laporan email ke vendor pada batch ini.
                  </div>
                ) : (
                  vendorReports.map((rep) => {
                    const isFailed = rep.status === "FAILED";
                    const isSent = rep.status === "SENT";
                    return (
                      <div
                        key={rep.id}
                        className="p-3.5 rounded-xl border border-slate-200/90 bg-slate-50/50 space-y-1.5 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold border ${
                                isSent
                                  ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                                  : isFailed
                                  ? "bg-rose-50 text-rose-700 border-rose-200"
                                  : "bg-blue-50 text-blue-700 border-blue-200"
                              }`}
                            >
                              {rep.status}
                            </span>
                            <span className="font-semibold text-slate-900">{rep.docCode}</span>
                            {rep.vendor?.name && (
                              <span className="text-slate-600 font-medium">&bull; {rep.vendor.name}</span>
                            )}
                          </div>
                          <span className="text-[10.5px] text-slate-400 shrink-0">
                            {rep.sentByName} &bull;{" "}
                            {formatNoteDate(rep.sentAt || rep.createdAt)}
                          </span>
                        </div>

                        <div className="text-[11.5px] font-semibold text-slate-800">
                          {rep.subject}
                        </div>
                        <div className="text-[11px] text-slate-600 flex flex-wrap gap-x-4 gap-y-0.5">
                          <span>
                            To: <strong className="font-medium text-slate-800">{rep.recipientEmail}</strong>
                          </span>
                          <span>
                            Lampiran: <strong className="font-medium text-slate-800">{rep.attachmentFileName}</strong>
                          </span>
                          <span>
                            Item dilaporkan:{" "}
                            <strong className="font-medium text-slate-800">
                              {Array.isArray(rep.reportedItemsJson) ? rep.reportedItemsJson.length : 0}
                            </strong>
                          </span>
                        </div>
                        {rep.userNote && (
                          <div className="text-[11px] text-slate-600 bg-white border border-slate-200/80 rounded-lg px-2.5 py-1.5">
                            Catatan: {rep.userNote}
                          </div>
                        )}
                        {isFailed && (
                          <div className="flex items-center justify-between gap-2 pt-1">
                            <span className="text-[11px] text-rose-700">
                              Error: {rep.errorMessage || "SMTP gagal"}
                            </span>
                            {onRetryVendorReport && (
                              <button
                                type="button"
                                disabled={retryingReportId === rep.id}
                                onClick={() => onRetryVendorReport(rep.id)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-rose-600 text-white hover:bg-rose-700 disabled:opacity-50 cursor-pointer shrink-0"
                              >
                                {retryingReportId === rep.id ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <RotateCcw className="w-3 h-3" />
                                )}
                                <span>Retry</span>
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })
                )
              ) : batchChangeLogs.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-400">
                  Belum ada riwayat perubahan pada batch ini.
                </div>
              ) : (
                batchChangeLogs.map((ev, idx) => {
                  const style = CHANGE_CATEGORY_STYLES[ev.category] || CHANGE_CATEGORY_STYLES.EDIT;
                  return (
                    <div
                      key={ev.id}
                      className="p-3 rounded-xl border border-slate-200/80 bg-slate-50/50 space-y-1 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="text-[10.5px] font-mono text-slate-400">#{idx + 1}</span>
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-semibold border ${style.badge}`}
                          >
                            {ev.categoryLabel}
                          </span>
                          <span className="font-semibold text-slate-800 truncate">
                            {ev.fieldLabel || ev.fieldName}
                          </span>
                          <span className="text-[10.5px] text-slate-500">[{ev.docType}]</span>
                        </div>
                        <span className="text-[10.5px] text-slate-400 shrink-0">
                          {ev.actor}
                          {ev.timestamp ? ` • ${formatNoteDate(ev.timestamp)}` : ""}
                        </span>
                      </div>

                      <div className="text-[11px] pl-6 break-words">
                        <span className="text-slate-500 line-through font-mono">{ev.oldValue}</span>{" "}
                        <span className="text-slate-400">{"->"}</span>{" "}
                        <span className={`font-semibold font-mono ${style.text}`}>{ev.newValue}</span>
                      </div>
                      {ev.notes && (
                        <div className="text-[10.5px] text-slate-500 pl-6">{ev.notes}</div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
