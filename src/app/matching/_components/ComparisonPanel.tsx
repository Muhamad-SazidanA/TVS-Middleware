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
} from "lucide-react";
import type {
  BatchDocumentModel,
  ChangeEventCategory,
  ComparisonFieldModel,
  DocumentComparisonGroup,
  FieldChangeEvent,
  ManualNote,
  Stage1AlignedRowModel,
  Stage1AlignedItemRowModel,
  Stage1BlSummaryRowModel,
  Stage1TableColumnSummaryModel,
  Stage1CellData,
} from "./detailTypes";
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
  stage1ItemRows?: Stage1AlignedItemRowModel[];
  stage1BlSummaryRows?: Stage1BlSummaryRowModel[];
  stage1TableColumns?: Stage1TableColumnSummaryModel[];
  stage1Kuncian?: Stage1KuncianResolutionResult;
  onSelectKuncianSource?: (fieldName: string, sourceDoc: Stage1DocCode) => Promise<void> | void;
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
  stage1TableColumns = [],
  stage1Kuncian,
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
  workflowStatus = "Pending Validation",
  isReadOnly = false,
  footer,
  className = "",
}: ComparisonPanelProps) {
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [historyModalOpen, setHistoryModalOpen] = useState<boolean>(false);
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
  } | null>(null);
  const [editValue, setEditValue] = useState<string>("");
  const [isSavingEdit, setIsSavingEdit] = useState<boolean>(false);
  const [editError, setEditError] = useState<string | null>(null);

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
  const groupRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const lastCycledFieldIdRef = useRef<string | null>(null);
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

    const q = searchQuery.toLowerCase().trim();
    if (!q) return tabFiltered;

    return tabFiltered.filter(
      (row) =>
        row.label.toLowerCase().includes(q) ||
        row.fieldName.toLowerCase().includes(q) ||
        row.number.toLowerCase().includes(q) ||
        row.cells.Invoice.value.toLowerCase().includes(q) ||
        row.cells.PL.value.toLowerCase().includes(q) ||
        row.cells.BL.value.toLowerCase().includes(q)
    );
  }, [isStage1Mode, isAllSelected, activeStage1DocCode, stage1Rows, searchQuery]);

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
            f.label.toLowerCase().includes(q) ||
            f.pibValue.toLowerCase().includes(q) ||
            f.supportingValue.toLowerCase().includes(q) ||
            f.number.toLowerCase().includes(q)
        );
        return {
          ...g,
          fields: matchingFields,
          lineItems: [],
        };
      })
      .filter((g) => g.fields.length > 0);
  }, [isStage1Mode, isAllSelected, groups, currentGroup, searchQuery]);

  // Filter Stage 1 item rows (Invoice | Packing List | B/L) by active doc tab & search query
  const filteredStage1ItemRows = useMemo(() => {
    if (!isStage1Mode || stage1ItemRows.length === 0) return [];
    const usesBlSummary = stage1BlSummaryRows.length > 0;
    const showItemsInTab =
      isAllSelected ||
      activeStage1DocCode === "Invoice" ||
      activeStage1DocCode === "PL" ||
      (!usesBlSummary && activeStage1DocCode === "BL");
    if (!showItemsInTab) return [];

    const q = searchQuery.toLowerCase().trim();
    if (!q) return stage1ItemRows;

    return stage1ItemRows.filter((item) => {
      const iv = item.invoice.values;
      const pv = item.pl.values;
      const bv = item.bl.values;
      return (
        item.number.includes(q) ||
        iv.spesifikasi.toLowerCase().includes(q) ||
        iv.ukuranBarang.toLowerCase().includes(q) ||
        iv.namaKomoditi.toLowerCase().includes(q) ||
        iv.netWeight.toLowerCase().includes(q) ||
        iv.grossWeight.toLowerCase().includes(q) ||
        (iv.noSc || "").toLowerCase().includes(q) ||
        (iv.poNumber || "").toLowerCase().includes(q) ||
        pv.spesifikasi.toLowerCase().includes(q) ||
        pv.ukuranBarang.toLowerCase().includes(q) ||
        pv.namaKomoditi.toLowerCase().includes(q) ||
        pv.netWeight.toLowerCase().includes(q) ||
        pv.grossWeight.toLowerCase().includes(q) ||
        (pv.noSc || "").toLowerCase().includes(q) ||
        (pv.poNumber || "").toLowerCase().includes(q) ||
        bv.namaKomoditi.toLowerCase().includes(q) ||
        bv.netWeight.toLowerCase().includes(q) ||
        bv.grossWeight.toLowerCase().includes(q)
      );
    });
  }, [isStage1Mode, stage1ItemRows, stage1BlSummaryRows.length, isAllSelected, activeStage1DocCode, searchQuery]);

  // Filter Stage 1 B/L Summary rows (Akumulasi Invoice/PL vs Ringkasan B/L)
  const filteredStage1BlSummaryRows = useMemo(() => {
    if (!isStage1Mode || stage1BlSummaryRows.length === 0) return [];
    const showInTab = isAllSelected || activeStage1DocCode === "BL";
    if (!showInTab) return [];
    const q = searchQuery.toLowerCase().trim();
    if (!q) return stage1BlSummaryRows;
    return stage1BlSummaryRows.filter((sr) => {
      const bv = sr.bl.values;
      return (
        sr.number.includes(q) ||
        "ringkasan b/l akumulasi total".includes(q) ||
        sr.aggregated.namaKomoditi.toLowerCase().includes(q) ||
        sr.aggregated.grossWeight.toLowerCase().includes(q) ||
        sr.aggregated.netWeight.toLowerCase().includes(q) ||
        sr.aggregated.jumlahCoil.toLowerCase().includes(q) ||
        bv.namaKomoditi.toLowerCase().includes(q) ||
        bv.grossWeight.toLowerCase().includes(q) ||
        bv.netWeight.toLowerCase().includes(q) ||
        bv.jumlahCoil.toLowerCase().includes(q)
      );
    });
  }, [isStage1Mode, stage1BlSummaryRows, isAllSelected, activeStage1DocCode, searchQuery]);

  // Filter Stage 1 10-column Table summary matrix
  const filteredStage1TableColumns = useMemo(() => {
    if (!isStage1Mode || stage1TableColumns.length === 0) return [];
    const tabFiltered =
      isAllSelected || !activeStage1DocCode
        ? stage1TableColumns
        : stage1TableColumns.filter((col) => col.applicableDocs.includes(activeStage1DocCode));
    const q = searchQuery.toLowerCase().trim();
    if (!q) return tabFiltered;
    return tabFiltered.filter(
      (col) =>
        col.label.toLowerCase().includes(q) ||
        col.fieldName.toLowerCase().includes(q) ||
        col.sampleValues.Invoice.toLowerCase().includes(q) ||
        col.sampleValues.PL.toLowerCase().includes(q) ||
        col.sampleValues.BL.toLowerCase().includes(q)
    );
  }, [isStage1Mode, stage1TableColumns, isAllSelected, activeStage1DocCode, searchQuery]);

  const stage1SummaryCounts = useMemo(() => {
    const headerMatched = stage1Rows.filter((r) => r.status === "MATCH").length;
    const headerMismatched = stage1Rows.filter((r) => r.status === "MISMATCH").length;
    const itemMatched =
      stage1ItemRows.filter((ir) => ir.status === "MATCH").length +
      stage1BlSummaryRows.filter((sr) => sr.status === "MATCH").length;
    const itemMismatched =
      stage1ItemRows.filter((ir) => ir.status === "MISMATCH").length +
      stage1BlSummaryRows.filter((sr) => sr.status === "MISMATCH").length;
    const matched = headerMatched + itemMatched;
    const mismatched = headerMismatched + itemMismatched;
    const info = stage1Rows.filter((r) => r.status === "NEUTRAL").length;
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

  const totalAllMatchedCount = useMemo(() => {
    if (isStage1Mode) return stage1SummaryCounts.matched;
    return groups.reduce((acc, g) => acc + g.matchedCount, 0);
  }, [isStage1Mode, stage1SummaryCounts.matched, groups]);

  const totalAllMismatchedCount = useMemo(() => {
    if (isStage1Mode) return stage1SummaryCounts.mismatched;
    return groups.reduce((acc, g) => acc + g.mismatchedCount, 0);
  }, [isStage1Mode, stage1SummaryCounts.mismatched, groups]);

  const handleTabClick = (docCode: string) => {
    if (docCode.toUpperCase() === selectedDocFilter.toUpperCase()) return;
    if (!isControlledFilter) {
      setInternalDocFilter(docCode);
    }
    onSelectDocCode?.(docCode);
    if (scrollContainerRef.current && scrollContainerRef.current.scrollTop > 0) {
      scrollContainerRef.current.scrollTop = 0;
    }
  };

  const tabItems = useMemo(() => {
    if (isStage1Mode) {
      const anyMismatch = stage1SummaryCounts.mismatched > 0;
      return [
        {
          code: "ALL",
          label: "Semua",
          count: stage1Rows.length + stage1ItemRows.length + stage1BlSummaryRows.length,
          isMatch: !anyMismatch,
          isActive: isAllSelected,
          title: `Semua: ${stage1Rows.length} field header${
            stage1ItemRows.length > 0 ? ` + ${stage1ItemRows.length} item` : ""
          }${stage1BlSummaryRows.length > 0 ? ` + ${stage1BlSummaryRows.length} ringkasan B/L` : ""} Stage 1`,
        },
        ...STAGE1_DOC_ORDER.map((docCode) => {
          const docRows = stage1Rows.filter((r) => r.cells[docCode].applicable);
          const blHasSummary = stage1BlSummaryRows.length > 0;
          const blHasItems = stage1ItemRows.some((ir) => ir.blApplicable);
          const itemCountForTab =
            docCode === "Invoice" || docCode === "PL"
              ? stage1ItemRows.length
              : docCode === "BL" && blHasSummary
              ? stage1BlSummaryRows.length
              : docCode === "BL" && blHasItems
              ? stage1ItemRows.filter((ir) => ir.bl.present).length
              : 0;
          const itemMisForTab =
            docCode === "Invoice" || docCode === "PL"
              ? stage1ItemRows.filter((ir) => ir.status === "MISMATCH").length
              : docCode === "BL" && blHasSummary
              ? stage1BlSummaryRows.filter((sr) => sr.status === "MISMATCH").length
              : docCode === "BL" && blHasItems
              ? stage1ItemRows.filter((ir) => ir.status === "MISMATCH" && ir.bl.present).length
              : 0;
          const docMismatches = docRows.filter((r) => r.status === "MISMATCH").length + itemMisForTab;
          const isDocMatch = docMismatches === 0;
          const label = STAGE1_DOC_LABELS[docCode];
          const totalTabCount = docRows.length + itemCountForTab;
          return {
            code: docCode,
            label,
            count: totalTabCount,
            isMatch: isDocMatch,
            isActive: !isAllSelected && activeStage1DocCode === docCode,
            title: `${label}: ${totalTabCount} baris (${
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

  // Auto-scroll to active field card
  useEffect(() => {
    if (activeFieldId) {
      const el = cardRefs.current[activeFieldId];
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

  interface MismatchNavTarget {
    fieldId: string;
    docCode: string;
    page: number;
  }

  const allVisibleMismatchTargets = useMemo<MismatchNavTarget[]>(() => {
    if (isStage1Mode) {
      const hdrTargets = filteredStage1Rows
        .filter((r) => r.status === "MISMATCH")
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
        });
      const itemTargets = filteredStage1ItemRows
        .filter((ir) => ir.status === "MISMATCH")
        .map((ir) => {
          const side =
            activeStage1DocCode === "PL" && ir.pl.present
              ? { docCode: "PL", side: ir.pl }
              : ir.invoice.present
              ? { docCode: "Invoice", side: ir.invoice }
              : { docCode: "PL", side: ir.pl };
          return {
            fieldId: ir.id,
            docCode: side.docCode,
            page: side.side.bbox?.page || side.side.page || 1,
          };
        });
      const blSummaryTargets = filteredStage1BlSummaryRows
        .filter((sr) => sr.status === "MISMATCH")
        .map((sr) => ({
          fieldId: sr.id,
          docCode: "BL",
          page: sr.bl.bbox?.page || sr.bl.page || 1,
        }));
      return [...hdrTargets, ...itemTargets, ...blSummaryTargets];
    }

    return filteredGroups.flatMap((group) =>
      group.fields
        .filter((f) => f.status === "MISMATCH")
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
  }, [isStage1Mode, filteredStage1Rows, filteredStage1ItemRows, filteredStage1BlSummaryRows, activeStage1DocCode, filteredGroups]);

  const handleCycleMismatchTargets = (targets: MismatchNavTarget[]) => {
    const next = getNextMismatchTarget(
      targets,
      activeFieldId,
      lastCycledFieldIdRef.current
    );
    if (!next) return;

    lastCycledFieldIdRef.current = next.fieldId;
    pendingScrollBlockRef.current = "center";
    onSelectField(next.fieldId, next.docCode);
    onNavigateToDoc?.(next.docCode, next.page);

    const el = cardRefs.current[next.fieldId];
    if (el) {
      el.scrollIntoView({
        behavior: "smooth",
        block: "center",
      });
    }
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
    }
  ) => {
    e.stopPropagation();
    if (isReadOnly || !params.detailId) return;
    const cleanVal =
      params.currentValue === "Tidak ada di dokumen ini" ||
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
    neutralLabel: string = "-"
  ) => {
    if (isManualConfirmed) {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200/80">
          <Check className="w-3 h-3 text-emerald-600 stroke-[2.5]" />
          Match
        </span>
      );
    }
    if (status === "MATCH") {
      return (
        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200/80">
          Match
        </span>
      );
    }
    if (status === "MISMATCH") {
      return (
        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-rose-50 text-rose-800 border border-rose-200/80">
          Mismatch
        </span>
      );
    }
    return (
      <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-600 border border-slate-200">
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
      return (
        <div
          className="w-7 h-7 rounded-full border border-slate-200/70 bg-slate-50/70 text-slate-300 flex items-center justify-center shrink-0 cursor-not-allowed opacity-40 shadow-2xs"
          title="Field ini sudah cocok (Match) secara otomatis"
        >
          <Check className="w-3.5 h-3.5 stroke-2" />
        </div>
      );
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
  }) => {
    const notesList = params.notes || [];
    if (isReadOnly && notesList.length === 0) return null;
    return (
      <div
        className="mt-2.5 pt-2 border-t border-slate-100 space-y-1.5"
        onClick={(e) => e.stopPropagation()}
      >
        {notesList.length > 0 && (
          <div className="space-y-1">
            {notesList.map((note) => (
              <div
                key={note.id}
                className="flex items-start justify-between gap-2 px-2 py-1.5 bg-slate-50 border border-slate-200/80 rounded-md text-[11px] text-slate-700"
              >
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1.5 text-[9.5px] text-slate-400 mb-0.5">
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

        {!isReadOnly && (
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

  const renderStage1CellBox = (row: Stage1AlignedRowModel, cell: Stage1CellData) => {
    if (!cell.applicable) {
      return (
        <div
          key={cell.docCode}
          className="border border-dashed border-slate-200/80 bg-slate-50/50 rounded-lg p-2.5 flex flex-col justify-between text-slate-400 min-h-[76px]"
        >
          <div className="flex items-center justify-between gap-1 mb-1">
            <span className="text-[10px] font-semibold text-slate-400 tracking-wide">
              {cell.docLabel}
            </span>
          </div>
          <div className="text-xs font-mono text-slate-400">-</div>
          <div />
        </div>
      );
    }

    const isCellActive =
      activeFieldId === row.id &&
      (currentLoadedDoc?.code || "").toUpperCase() === cell.docCode.toUpperCase();
    const isMutedVal =
      cell.value === "Tidak ada di dokumen ini" ||
      cell.value === "Dokumen belum diunggah" ||
      cell.value === "Memproses OCR...";

    const kuncianField = stage1Kuncian?.byFieldName?.[row.fieldName];
    const isKuncianChosen =
      row.isComparable &&
      Boolean(kuncianField?.sourceDoc && kuncianField.sourceDoc === cell.docCode) &&
      !isMutedVal;
    const canChooseAsKuncian =
      row.isComparable &&
      !isReadOnly &&
      cell.docPresent &&
      !isMutedVal &&
      Boolean(onSelectKuncianSource);
    const cellBusyKey = `${row.fieldName}:${cell.docCode}`;
    const isUpdatingThisKuncian = updatingKuncianKey === cellBusyKey;

    return (
      <div
        key={cell.docCode}
        onClick={(e) => {
          e.stopPropagation();
          onSelectField(row.id, cell.docCode);
          if (cell.docPresent) {
            onNavigateToDoc?.(cell.docCode, cell.page || 1);
            onLoadSupportingInViewer(row.id, cell.docCode);
          }
        }}
        className={`border rounded-lg p-2.5 flex flex-col justify-between transition-all min-h-[76px] ${
          cell.docPresent ? "cursor-pointer" : "cursor-default opacity-80"
        } ${
          isCellActive
            ? "border-blue-500 bg-blue-50/25 ring-1 ring-blue-400 shadow-2xs"
            : isKuncianChosen
            ? "border-slate-400 bg-white hover:border-blue-400 hover:ring-1 hover:ring-blue-300 shadow-2xs"
            : "border-slate-300 bg-white hover:border-blue-400 hover:ring-1 hover:ring-blue-300 hover:shadow-2xs"
        }`}
        title={
          cell.docPresent
            ? `Klik untuk melihat ${cell.docLabel} pada viewer`
            : `${cell.docLabel} belum diunggah atau masih memproses OCR`
        }
      >
        <div>
          <div className="flex items-center justify-between gap-1 mb-1">
            <div className="flex items-center gap-1 min-w-0">
              <span className="text-[10px] font-semibold text-slate-500 tracking-wide">
                {cell.docLabel}
              </span>
              {isKuncianChosen && (
                <span
                  className="inline-flex items-center gap-0.5 text-[8.5px] font-semibold text-slate-800 bg-slate-100 border border-slate-300 px-1 py-0.2 rounded"
                  title="Dokumen ini menjadi patokan Data Kuncian Stage 1"
                >
                  <KeyRound className="w-2.5 h-2.5 text-slate-600" />
                  <span>Kuncian</span>
                </span>
              )}
            </div>
            {cell.docPresent && cell.page && !isMutedVal ? (
              <span className="text-[9px] font-semibold text-blue-700 bg-blue-50 border border-blue-100 px-1.5 py-0.2 rounded shrink-0">
                Hal. {cell.page}
              </span>
            ) : null}
          </div>

          <div
            className={`text-xs break-words whitespace-pre-line leading-snug ${
              isMutedVal
                ? "text-slate-400 italic font-normal"
                : "font-semibold text-slate-800"
            }`}
          >
            {cell.value}
            {cell.isManual && (
              <span className="ml-1 text-[9px] text-amber-600 bg-amber-50 px-1 rounded border border-amber-200">
                diedit
              </span>
            )}
          </div>

          {cell.isDataAction && cell.originalValue && (
            <div className="mt-1.5 px-2 py-1 bg-slate-50 border border-slate-200/90 rounded-md text-[10px] text-slate-700 leading-snug">
              <span className="font-semibold text-slate-800">Data Action:</span>{" "}
              <span className="text-slate-500 line-through font-mono">{cell.originalValue}</span>{" "}
              <span className="text-slate-400">{"->"}</span>{" "}
              <span className="text-slate-900 font-medium font-mono">{cell.value}</span>
            </div>
          )}

          {cell.docPresent && !cell.bbox && !isMutedVal && (
            <p className="text-[10px] text-slate-400 italic mt-0.5">
              Lokasi tidak tersedia
            </p>
          )}
        </div>

        {(canChooseAsKuncian || (!isReadOnly && cell.docPresent && cell.detailId > 0)) && (
          <div className="flex items-center justify-between gap-1 mt-1.5 pt-1 border-t border-slate-100">
            <div>
              {canChooseAsKuncian && !isKuncianChosen && (
                <button
                  type="button"
                  disabled={Boolean(updatingKuncianKey)}
                  onClick={(e) => {
                    e.stopPropagation();
                    void onSelectKuncianSource?.(row.fieldName, cell.docCode);
                  }}
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[9.5px] font-medium text-slate-600 hover:text-slate-900 bg-slate-50 hover:bg-slate-100 border border-slate-200 transition-colors cursor-pointer disabled:opacity-50"
                  title={`Jadikan nilai ${cell.docLabel} sebagai Data Kuncian Stage 1`}
                >
                  {isUpdatingThisKuncian ? (
                    <Loader2 className="w-2.5 h-2.5 animate-spin" />
                  ) : (
                    <KeyRound className="w-2.5 h-2.5" />
                  )}
                  <span>Jadikan Kuncian</span>
                </button>
              )}
            </div>
            {!isReadOnly && cell.docPresent && cell.detailId > 0 && (
              <button
                type="button"
                onClick={(e) =>
                  openCellEditDialog(e, {
                    fieldId: row.id,
                    target: cell.docCode,
                    detailId: cell.detailId,
                    fieldName: row.fieldName,
                    fieldLabel: `${row.number}. ${row.label}`,
                    docLabel: cell.docLabel,
                    currentValue: cell.value,
                  })
                }
                className="p-1 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
                title={`Edit nilai ${cell.docLabel}`}
              >
                <Pencil className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div
      className={`flex flex-col h-full bg-white rounded-2xl border border-slate-200/90 shadow-xs overflow-hidden ${className}`}
    >
      {/* 1. Header Row: Title + Workflow Status + Component Summary + Search Input */}
      <div className="p-3.5 border-b border-slate-200/80 bg-white space-y-2.5 shrink-0">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2 flex-wrap">
            <h3 className="font-bold text-sm text-slate-900">
              Data perbandingan{" "}
              {isAllSelected
                ? "(Semua)"
                : isStage1Mode && activeStage1DocCode
                ? `(${STAGE1_DOC_LABELS[activeStage1DocCode]})`
                : currentGroup
                ? `(${currentGroup.docCode})`
                : ""}
            </h3>
            {isStage1Mode && (
              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 text-slate-700 border border-slate-200">
                Stage 1
              </span>
            )}
            {workflowStatus === "Exported" ? (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-semibold bg-sky-50 text-sky-800 border border-sky-200">
                <Archive className="w-3 h-3 text-sky-600" />
                <span>Exported</span>
              </span>
            ) : workflowStatus === "Approved" ? (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200">
                <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                <span>Approved</span>
              </span>
            ) : workflowStatus === "Pending" ? (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                <Lock className="w-3 h-3 text-amber-600" />
                <span>Pending</span>
              </span>
            ) : (
              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10.5px] font-semibold bg-blue-50 text-blue-700 border border-blue-200">
                Pending Validation
              </span>
            )}
            {(() => {
              const hasMismatch = isStage1Mode
                ? isAllSelected
                  ? stage1SummaryCounts.mismatched > 0
                  : filteredStage1Rows.some((r) => r.status === "MISMATCH")
                : isAllSelected
                ? groups.some((g) => g.mismatchedCount > 0)
                : (currentGroup?.mismatchedCount ?? 0) > 0;
              if (!hasMismatch) {
                return (
                  <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10.5px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                    Match
                  </span>
                );
              }
              const canCycleAll = allVisibleMismatchTargets.length > 0;
              return (
                <button
                  type="button"
                  onClick={() => handleCycleMismatchTargets(allVisibleMismatchTargets)}
                  disabled={!canCycleAll}
                  className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10.5px] font-semibold bg-rose-50 text-rose-700 border border-rose-200 transition-all ${
                    canCycleAll
                      ? "cursor-pointer hover:bg-rose-100 hover:border-rose-300 active:scale-95"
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

          <div className="flex items-center gap-1.5 shrink-0">
            {onRefreshDetail && (
              <button
                type="button"
                onClick={onRefreshDetail}
                disabled={isRefreshingDetail}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold text-slate-700 hover:text-slate-900 bg-slate-50 hover:bg-slate-100 border border-slate-200 transition-colors cursor-pointer shrink-0 disabled:opacity-60 disabled:cursor-not-allowed"
                title="Muat ulang data detail terbaru (dokumen, Kamus Ekuivalensi, Data Actions)"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 text-slate-500 ${
                    isRefreshingDetail ? "animate-spin text-slate-900" : ""
                  }`}
                />
                <span>{isRefreshingDetail ? "Memuat..." : "Load Detail"}</span>
              </button>
            )}
            {batchChangeLogs.length > 0 && (
              <button
                type="button"
                onClick={() => setHistoryModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold text-slate-700 hover:text-slate-900 bg-slate-50 hover:bg-slate-100 border border-slate-200 transition-colors cursor-pointer shrink-0"
                title="Lihat seluruh log perubahan batch (Data Action, Kamus, Edit, Setujui)"
              >
                <History className="w-3.5 h-3.5 text-slate-500" />
                <span>Log ({batchChangeLogs.length})</span>
              </button>
            )}
            {onManageDocuments && !isReadOnly && (
              <button
                type="button"
                onClick={onManageDocuments}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold text-slate-700 hover:text-slate-900 bg-slate-50 hover:bg-slate-100 border border-slate-200 transition-colors cursor-pointer shrink-0"
                title="Kelola, tambah, atau upload ulang dokumen batch"
              >
                <FolderUp className="w-3.5 h-3.5 text-slate-500" />
                <span>Kelola File</span>
              </button>
            )}
          </div>
        </div>

        {/* Matched vs Mismatched Component Summary */}
        <div className="flex items-center justify-between gap-2 flex-wrap px-2.5 py-1.5 rounded-xl bg-slate-50/90 border border-slate-200/80 text-[11px]">
          {isStage1Mode ? (
            <span className="text-slate-600 font-medium truncate">
              Perbandingan 3 Dokumen:{" "}
              <strong className="text-slate-900 font-semibold">
                Invoice | Packing List | B/L
              </strong>
              {activeStage1DocCode ? ` (Filter: ${STAGE1_DOC_LABELS[activeStage1DocCode]})` : ""}
            </span>
          ) : (
            <span className="text-slate-600 font-medium truncate">
              Komponen:{" "}
              <strong className="text-slate-900 font-semibold">
                PIB (acuan)
              </strong>{" "}
              vs{" "}
              <span className="text-slate-700 font-medium">
                {isAllSelected
                  ? groups.length > 0
                    ? groups.map((g) => g.docCode).join(", ")
                    : "Dokumen Pendukung"
                  : currentGroup?.docName || currentGroup?.docCode || "Dokumen"}
              </span>
            </span>
          )}
          <div className="flex items-center gap-1.5 shrink-0">
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200/80 font-mono text-[10.5px]">
              {totalAllMatchedCount}/{totalAllFieldsCount} cocok
            </span>
            {totalAllMismatchedCount > 0 ? (
              <span className="inline-flex items-center px-2 py-0.5 rounded-md font-semibold bg-rose-50 text-rose-700 border border-rose-200/80 font-mono text-[10.5px]">
                {totalAllMismatchedCount} mismatch
              </span>
            ) : totalAllFieldsCount > 0 ? (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200/80 text-[10.5px]">
                <Check className="w-3 h-3 text-emerald-600 stroke-[2.5]" />
                Semua tervalidasi
              </span>
            ) : null}
            {isStage1Mode && stage1SummaryCounts.info > 0 && (
              <span className="inline-flex items-center px-2 py-0.5 rounded-md font-semibold bg-slate-100 text-slate-600 border border-slate-200 font-mono text-[10.5px]">
                {stage1SummaryCounts.info} info
              </span>
            )}
          </div>
        </div>

        {isReadOnly && (
          <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-[11px] text-slate-600">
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
            <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-amber-50/80 border border-amber-200/80 text-[11px] text-amber-900">
              <History className="w-3.5 h-3.5 text-amber-700 shrink-0" />
              <span className="truncate">
                PIB diperbarui: <strong className="font-semibold">{latestPibUpdate.fileName}</strong> • {formatNoteDate(latestPibUpdate.updatedAt)}
              </span>
            </div>
          );
        })()}

        {/* Search input */}
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={
              isAllSelected
                ? isStage1Mode
                  ? "Cari nama field atau nilai di Invoice, Packing List, B/L..."
                  : "Cari field atau tabel di semua dokumen..."
                : isStage1Mode && activeStage1DocCode
                ? `Cari field di dokumen ${STAGE1_DOC_LABELS[activeStage1DocCode]}...`
                : `Cari field atau tabel di dokumen ${currentGroup?.docCode || ""}...`
            }
            className="w-full pl-9 pr-8 py-2 text-xs bg-slate-50/70 hover:bg-slate-50 focus:bg-white border border-slate-200 rounded-xl text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900/10 focus:border-slate-900 transition-all"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              className="absolute right-2.5 top-2 text-slate-400 hover:text-slate-600 text-xs font-bold p-0.5 cursor-pointer"
            >
              ×
            </button>
          )}
        </div>

        {/* Supporting Document Switcher Tabs (Smooth Segmented Pill) */}
        <div className="flex items-center gap-1 p-1 bg-slate-100/80 rounded-xl border border-slate-200/70 overflow-x-auto no-scrollbar">
          {tabItems.map((tab) => (
            <button
              key={tab.code}
              type="button"
              onClick={() => handleTabClick(tab.code)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors duration-150 cursor-pointer select-none shrink-0 flex items-center gap-1.5 ${
                tab.isActive
                  ? "bg-slate-200/80 text-slate-900 border-slate-300/60"
                  : "text-slate-600 border-transparent hover:text-slate-900 hover:bg-slate-200/40"
              }`}
              title={tab.title}
            >
              <span>{tab.label}</span>
              <span
                className={`text-[10.5px] px-1.5 py-0.2 rounded-full font-mono font-semibold border transition-colors duration-150 ${
                  tab.isMatch
                    ? "bg-emerald-50 text-emerald-700 border-emerald-200/70"
                    : "bg-rose-50 text-rose-700 border-rose-200/70"
                }`}
              >
                {tab.count}
              </span>
            </button>
          ))}
        </div>
      </div>

      {/* 2. Scrollable Body */}
      <div ref={scrollContainerRef} className="flex-1 overflow-y-auto px-3.5 pb-4 pt-0 space-y-6 bg-slate-50/40">
        {isStage1Mode ? (
          filteredStage1Rows.length === 0 &&
          filteredStage1ItemRows.length === 0 &&
          filteredStage1BlSummaryRows.length === 0 &&
          filteredStage1TableColumns.length === 0 ? (
            <div className="p-8 text-center text-slate-400 italic text-xs bg-white rounded-xl border border-dashed border-slate-200 mt-3.5">
              Tidak ada field Stage 1 yang sesuai dengan kata kunci pencarian.
            </div>
          ) : (() => {
            const visibleMatchCount = filteredStage1Rows.filter((r) => r.status === "MATCH").length;
            const visibleMismatchCount = filteredStage1Rows.filter((r) => r.status === "MISMATCH").length;
            const visibleInfoCount = filteredStage1Rows.filter((r) => r.status === "NEUTRAL").length;
            const itemMatchCount = filteredStage1ItemRows.filter((ir) => ir.status === "MATCH").length;
            const itemMismatchCount = filteredStage1ItemRows.filter((ir) => ir.status === "MISMATCH").length;
            const blSummaryMatchCount = filteredStage1BlSummaryRows.filter((sr) => sr.status === "MATCH").length;
            const blSummaryMismatchCount = filteredStage1BlSummaryRows.filter((sr) => sr.status === "MISMATCH").length;
            return (
              <div className="space-y-6">
                {filteredStage1Rows.length > 0 && (
                  <div className="space-y-3">
                    {/* Sticky Stage 1 Sub-header & Column Strip */}
                    <div className="sticky top-0 z-10 bg-white/95 backdrop-blur-xs py-2.5 -mx-3.5 px-3.5 border-b border-slate-200/80 shadow-2xs space-y-2">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-[10px] uppercase tracking-wider text-blue-700 bg-blue-50 border border-blue-200 px-2 py-0.5 rounded">
                            Stage 1
                          </span>
                          <span className="text-xs font-semibold text-slate-700">
                            Header ({filteredStage1Rows.length} field sejajar)
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 text-xs font-semibold">
                          <span className="text-[10px] font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200/80 px-2 py-0.5 rounded-full">
                            {visibleMatchCount} Match
                          </span>
                          {visibleMismatchCount > 0 && (
                            <button
                              type="button"
                              onClick={() => handleCycleMismatchTargets(allVisibleMismatchTargets)}
                              disabled={allVisibleMismatchTargets.length === 0}
                              className={`text-[10px] font-semibold text-rose-800 bg-rose-50 border border-rose-200/80 px-2 py-0.5 rounded-full transition-all ${
                                allVisibleMismatchTargets.length > 0
                                  ? "cursor-pointer hover:bg-rose-100 hover:border-rose-300 active:scale-95"
                                  : "opacity-60 cursor-default"
                              }`}
                              title="Klik untuk mengarahkan ke field mismatch secara berurutan"
                            >
                              {visibleMismatchCount} Mismatch
                            </button>
                          )}
                          {visibleInfoCount > 0 && (
                            <span className="text-[10px] font-semibold text-slate-600 bg-slate-100 border border-slate-200 px-2 py-0.5 rounded-full">
                              {visibleInfoCount} Info
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="hidden md:grid md:grid-cols-3 gap-2 text-[10.5px] font-semibold text-slate-500 pt-1 border-t border-slate-100">
                        {STAGE1_DOC_ORDER.map((docCode) => (
                          <div key={docCode} className="px-2 py-0.5 rounded bg-slate-50 border border-slate-200/70 text-center text-slate-700">
                            {STAGE1_DOC_LABELS[docCode]}
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* Aligned Side-by-Side Row Cards */}
                    <div className="space-y-2.5 pt-1">
                      {filteredStage1Rows.map((row) => {
                        const isActive = activeFieldId === row.id;
                        const isMatch = row.status === "MATCH";
                        const isMismatch = row.status === "MISMATCH";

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

                        const jumpTargetCell =
                          (activeStage1DocCode && row.cells[activeStage1DocCode].docPresent
                            ? row.cells[activeStage1DocCode]
                            : null) ||
                          STAGE1_DOC_ORDER.map((c) => row.cells[c]).find(
                            (c) => c.applicable && c.docPresent
                          );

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
                            className={`scroll-mt-24 rounded-xl border p-3 transition-all cursor-pointer ${cardBgBorder}`}
                          >
                            {/* Row Title + Exact Field Key + Status Badge + Manual Confirm */}
                            <div className="flex items-center justify-between gap-2 flex-wrap">
                              <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                                <span className="font-bold text-xs text-slate-900 tracking-tight">
                                  {row.number}. {row.label}
                                </span>
                                <span className="text-[10px] font-mono text-slate-500 bg-slate-100 border border-slate-200/80 px-1.5 py-0.2 rounded">
                                  {row.fieldName}
                                </span>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                {renderFieldStatusBadge(row.status, row.isManualConfirmed, "Info")}
                                {row.isComparable &&
                                  renderManualConfirmControl({
                                    fieldId: row.id,
                                    detailId: row.primaryDetailId,
                                    fieldName: row.fieldName,
                                    fieldLabel: row.label,
                                    docCode: row.primaryDocCode,
                                    isMatch,
                                    isManualConfirmed: row.isManualConfirmed,
                                  })}
                              </div>
                            </div>

                            {row.matchReason && (
                              <p
                                className={`text-[10px] font-medium mt-0.5 italic flex items-center gap-1 ${
                                  isMatch
                                    ? "text-emerald-700"
                                    : isMismatch
                                    ? "text-rose-700"
                                    : "text-slate-500"
                                }`}
                              >
                                <span>{row.matchReason}</span>
                                {row.manualConfirmedBy && (
                                  <span className="not-italic text-emerald-600 text-[9.5px]">
                                    (oleh {row.manualConfirmedBy})
                                  </span>
                                )}
                              </p>
                            )}

                            {stage1Kuncian?.byFieldName?.[row.fieldName] && (() => {
                              const kf = stage1Kuncian.byFieldName[row.fieldName]!;
                              return (
                                <div className="mt-1.5 flex items-center justify-between gap-2 flex-wrap px-2.5 py-1 rounded-lg bg-slate-50 border border-slate-200/80 text-[10.5px]">
                                  <div className="flex items-center gap-1.5 min-w-0">
                                    <KeyRound className="w-3 h-3 text-slate-500 shrink-0" />
                                    <span className="font-semibold text-slate-600 shrink-0">
                                      Kuncian S1:
                                    </span>
                                    <span className="font-mono font-semibold text-slate-900 truncate">
                                      {kf.value}
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-1 shrink-0">
                                    {kf.sourceDocLabel !== "-" && (
                                      <span className="px-1.5 py-0.2 rounded bg-white border border-slate-200 text-[9.5px] font-semibold text-slate-700">
                                        {kf.sourceDocLabel}
                                      </span>
                                    )}
                                    <span className="text-[9.5px] text-slate-500">
                                      • {kf.resolutionLabel}
                                    </span>
                                  </div>
                                </div>
                              );
                            })()}

                            {/* 3-Column Side-by-Side Inner Cells: Invoice | Packing List | B/L */}
                            <div className="grid grid-cols-1 md:grid-cols-3 gap-2 mt-2.5">
                              {STAGE1_DOC_ORDER.map((docCode) =>
                                renderStage1CellBox(row, row.cells[docCode])
                              )}
                            </div>

                            {renderChangeHistoryAccordion(row.id, row.changeHistory)}
                            {renderManualNotesBlock({
                              notes: row.manualNotes,
                              fieldName: row.fieldName,
                              fieldDisplayTitle: `${row.number}. ${row.label}`,
                              docCode: row.primaryDocCode,
                              detailId: row.primaryDetailId,
                            })}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Stage 1 canonical 10-Column Table Matrix (matches STAGE1_TABLE_DEFS 1..10) */}
                {filteredStage1TableColumns.length > 0 && (
                  <div className="space-y-2.5">
                    <div className="sticky top-0 z-10 bg-white/95 backdrop-blur-xs py-2.5 -mx-3.5 px-3.5 border-y border-slate-200/80 shadow-2xs flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-[10px] uppercase tracking-wider text-indigo-700 bg-indigo-50 border border-indigo-200 px-2 py-0.5 rounded">
                          Table Stage 1
                        </span>
                        <span className="text-xs font-semibold text-slate-700">
                          Matriks {filteredStage1TableColumns.length} Kolom Tabel ({filteredStage1ItemRows.length > 0 ? `${filteredStage1ItemRows.length} baris` : `${stage1ItemRows.length} baris`})
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 text-xs font-semibold">
                        <span className="text-[10px] font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200/80 px-2 py-0.5 rounded-full">
                          {filteredStage1TableColumns.filter((c) => c.status === "MATCH").length} Match
                        </span>
                        {filteredStage1TableColumns.some((c) => c.status === "MISMATCH") && (
                          <span className="text-[10px] font-semibold text-rose-800 bg-rose-50 border border-rose-200/80 px-2 py-0.5 rounded-full">
                            {filteredStage1TableColumns.filter((c) => c.status === "MISMATCH").length} Mismatch
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="rounded-xl border border-slate-200/90 bg-white overflow-x-auto shadow-2xs">
                      <table className="w-full text-left border-collapse text-[11px]">
                        <thead>
                          <tr className="bg-slate-50 border-b border-slate-200 text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                            <th className="py-2 px-2.5 w-8 text-center">#</th>
                            <th className="py-2 px-2.5">Field Table Stage 1</th>
                            <th className="py-2 px-2.5">Invoice</th>
                            <th className="py-2 px-2.5">Packing List</th>
                            <th className="py-2 px-2.5">B/L</th>
                            <th className="py-2 px-2.5 text-center w-24">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {filteredStage1TableColumns.map((col) => {
                            const isMatch = col.status === "MATCH";
                            const isMismatch = col.status === "MISMATCH";
                            const invOpt = col.optionalDocs.includes("Invoice");
                            const plOpt = col.optionalDocs.includes("PL");
                            const blOpt = col.optionalDocs.includes("BL");
                            return (
                              <tr
                                key={col.id}
                                className={
                                  isMismatch
                                    ? "bg-rose-50/25 hover:bg-rose-50/40"
                                    : isMatch
                                    ? "hover:bg-emerald-50/20"
                                    : "hover:bg-slate-50/60"
                                }
                              >
                                <td className="py-2 px-2.5 text-center font-mono text-slate-500 font-semibold">
                                  {col.number}
                                </td>
                                <td className="py-2 px-2.5">
                                  <div className="font-semibold text-slate-900 leading-tight">{col.label}</div>
                                  <div className="text-[10px] font-mono text-slate-500">{col.fieldName}</div>
                                  <div className="text-[10px] text-slate-500 italic mt-0.5">{col.matchReason}</div>
                                </td>
                                <td className="py-2 px-2.5 font-mono text-[10.5px] align-top">
                                  {!col.applicableDocs.includes("Invoice") ? (
                                    <span className="text-slate-400">-</span>
                                  ) : (
                                    <div>
                                      <span className={col.sampleValues.Invoice === "Tidak ada di tabel ini" ? "text-slate-400 italic" : "text-slate-800"}>
                                        {col.sampleValues.Invoice}
                                      </span>
                                      {invOpt && (
                                        <span className="ml-1 text-[9px] text-slate-500 bg-slate-100 px-1 rounded">opsional</span>
                                      )}
                                    </div>
                                  )}
                                </td>
                                <td className="py-2 px-2.5 font-mono text-[10.5px] align-top">
                                  {!col.applicableDocs.includes("PL") ? (
                                    <span className="text-slate-400">-</span>
                                  ) : (
                                    <div>
                                      <span className={col.sampleValues.PL === "Tidak ada di tabel ini" ? "text-slate-400 italic" : "text-slate-800"}>
                                        {col.sampleValues.PL}
                                      </span>
                                      {plOpt && (
                                        <span className="ml-1 text-[9px] text-slate-500 bg-slate-100 px-1 rounded">opsional</span>
                                      )}
                                    </div>
                                  )}
                                </td>
                                <td className="py-2 px-2.5 font-mono text-[10.5px] align-top">
                                  {!col.applicableDocs.includes("BL") ? (
                                    <span className="text-slate-400">-</span>
                                  ) : (
                                    <div>
                                      <span className={col.sampleValues.BL === "Tidak ada di tabel ini" ? "text-slate-400 italic" : "text-slate-800 whitespace-pre-line"}>
                                        {col.sampleValues.BL}
                                      </span>
                                      {blOpt && (
                                        <span className="ml-1 text-[9px] text-slate-500 bg-slate-100 px-1 rounded">opsional</span>
                                      )}
                                    </div>
                                  )}
                                </td>
                                <td className="py-2 px-2.5 text-center align-top">
                                  {renderFieldStatusBadge(col.status, false, "Info")}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                {/* Stage 1 Compact Line-Item Table (Invoice | Packing List | optional 1-to-1 B/L) */}
                {filteredStage1ItemRows.length > 0 && (() => {
                  const hasBlItemCol = filteredStage1ItemRows.some((ir) => ir.blApplicable || ir.bl.present);
                  return (
                  <div className="space-y-2.5">
                    <div className="bg-white py-2 px-3 rounded-xl border border-slate-200/80 shadow-2xs flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-[10px] uppercase tracking-wider text-slate-700 bg-slate-100 border border-slate-200 px-2 py-0.5 rounded">
                          Rincian Baris
                        </span>
                        <span className="text-xs font-semibold text-slate-700">
                          {filteredStage1ItemRows.length} baris •{" "}
                          {hasBlItemCol ? "Invoice | Packing List | B/L" : "Invoice vs Packing List"}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 text-xs font-semibold">
                        <span className="text-[10px] font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200/80 px-2 py-0.5 rounded-full">
                          {itemMatchCount} Match
                        </span>
                        {itemMismatchCount > 0 && (
                          <span className="text-[10px] font-semibold text-rose-800 bg-rose-50 border border-rose-200/80 px-2 py-0.5 rounded-full">
                            {itemMismatchCount} Mismatch
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="rounded-xl border border-slate-200/90 bg-white overflow-x-auto shadow-2xs">
                      <table className="w-full text-left border-collapse text-[10.5px]">
                        <thead>
                          <tr className="bg-slate-50 border-b border-slate-200 text-[9.5px] font-semibold uppercase tracking-wide text-slate-500">
                            <th className="py-1.5 px-2 w-8 text-center">#</th>
                            <th className="py-1.5 px-2">Dok</th>
                            <th className="py-1.5 px-2">Spesifikasi & Ukuran</th>
                            <th className="py-1.5 px-2">Komoditi</th>
                            <th className="py-1.5 px-2 text-right">Coil</th>
                            <th className="py-1.5 px-2 text-right">Net Wt</th>
                            <th className="py-1.5 px-2 text-right">Gross Wt</th>
                            <th className="py-1.5 px-2">SC / PO</th>
                            <th className="py-1.5 px-2 text-right">Harga / Nilai</th>
                            <th className="py-1.5 px-2 text-center w-24">Status</th>
                          </tr>
                        </thead>
                        {filteredStage1ItemRows.map((itemRow) => {
                          const isActive = activeFieldId === itemRow.id;
                          const isMatch = itemRow.status === "MATCH";
                          const isMismatch = itemRow.status === "MISMATCH";
                          const sides = [
                            { code: "Invoice" as const, shortLabel: "Inv", side: itemRow.invoice, isBlSide: false },
                            { code: "PL" as const, shortLabel: "PL", side: itemRow.pl, isBlSide: false },
                            ...(hasBlItemCol
                              ? [{ code: "BL" as const, shortLabel: "B/L", side: itemRow.bl, isBlSide: true }]
                              : []),
                          ];

                          const titleSpec =
                            itemRow.invoice.values.spesifikasi !== "-"
                              ? itemRow.invoice.values.spesifikasi
                              : itemRow.pl.values.spesifikasi;

                          return (
                            <tbody
                              key={itemRow.id}
                              ref={(el) => {
                                cardRefs.current[itemRow.id] = el as unknown as HTMLDivElement | null;
                              }}
                              className={`border-t border-slate-200 ${
                                isActive
                                  ? "bg-blue-50/35"
                                  : isMismatch
                                  ? "bg-rose-50/20"
                                  : "bg-white hover:bg-slate-50/40"
                              }`}
                            >
                              {sides.map(({ code, shortLabel, side, isBlSide }, sIdx) => {
                                const v = side.values;
                                const scPo = [v.noSc, v.poNumber].filter(Boolean).join(" / ") || "-";
                                const hargaNilai =
                                  code === "Invoice"
                                    ? [v.hargaSatuan, v.nilaiBarang].filter(Boolean).join(" / ") || "-"
                                    : "-";
                                const isSideActive =
                                  isActive && (currentLoadedDoc?.code || "").toUpperCase() === code.toUpperCase();
                                return (
                                  <tr
                                    key={`${itemRow.id}-${code}`}
                                    onClick={() => {
                                      if (!side.present) return;
                                      onSelectField(itemRow.id, code);
                                      onNavigateToDoc?.(code, side.page || 1);
                                      onLoadSupportingInViewer(itemRow.id, code);
                                    }}
                                    className={`${side.present ? "cursor-pointer hover:bg-blue-50/30" : "opacity-65"} ${
                                      isSideActive ? "ring-1 ring-inset ring-blue-400 bg-blue-50/40" : ""
                                    } ${sIdx > 0 ? "border-t border-slate-100/80" : ""}`}
                                  >
                                    {sIdx === 0 && (
                                      <td
                                        rowSpan={sides.length}
                                        className={`py-1.5 px-2 text-center font-bold text-slate-700 align-top border-r border-slate-100 ${
                                          isMatch ? "border-l-3 border-l-emerald-500" : isMismatch ? "border-l-3 border-l-rose-500" : ""
                                        }`}
                                      >
                                        #{itemRow.number}
                                      </td>
                                    )}
                                    <td className="py-1 px-2 whitespace-nowrap font-semibold text-slate-600">
                                      <span>{shortLabel}</span>
                                      {side.present && side.page && (
                                        <span className="ml-1 text-[9px] text-blue-700 bg-blue-50 border border-blue-100 px-1 rounded">
                                          p.{side.page}
                                        </span>
                                      )}
                                    </td>
                                    {!side.present ? (
                                      <td colSpan={7} className="py-1 px-2 italic text-slate-400">
                                        {isBlSide && !itemRow.blApplicable ? "Dokumen belum diunggah" : "Baris tidak ditemukan"}
                                      </td>
                                    ) : (
                                      <>
                                        <td className="py-1 px-2 font-mono text-slate-800">
                                          {isBlSide ? (
                                            <span className="text-slate-400">-</span>
                                          ) : (
                                            <span>
                                              {v.spesifikasi}
                                              {v.ukuranBarang !== "-" ? ` • ${v.ukuranBarang}` : ""}
                                            </span>
                                          )}
                                        </td>
                                        <td className="py-1 px-2 text-slate-700 max-w-[180px] truncate" title={v.namaKomoditi}>
                                          {v.namaKomoditi}
                                        </td>
                                        <td className="py-1 px-2 text-right font-mono text-slate-800 whitespace-nowrap">
                                          {v.jumlahCoil}
                                        </td>
                                        <td className="py-1 px-2 text-right font-mono text-slate-800 whitespace-nowrap">
                                          {v.netWeight}
                                        </td>
                                        <td className="py-1 px-2 text-right font-mono text-slate-800 whitespace-nowrap">
                                          {v.grossWeight}
                                        </td>
                                        <td className="py-1 px-2 font-mono text-slate-600 whitespace-nowrap">
                                          {isBlSide ? <span className="text-slate-400">-</span> : scPo}
                                        </td>
                                        <td className="py-1 px-2 text-right font-mono text-slate-600 whitespace-nowrap">
                                          {hargaNilai}
                                        </td>
                                      </>
                                    )}
                                    {sIdx === 0 && (
                                      <td
                                        rowSpan={sides.length}
                                        onClick={(e) => e.stopPropagation()}
                                        className="py-1.5 px-2 text-center align-top border-l border-slate-100"
                                      >
                                        <div className="inline-flex items-center gap-1">
                                          {renderFieldStatusBadge(itemRow.status, itemRow.isManualConfirmed, "Info")}
                                          {renderManualConfirmControl({
                                            fieldId: itemRow.id,
                                            detailId: itemRow.primaryDetailId,
                                            fieldName: itemRow.id,
                                            fieldLabel: `Item #${itemRow.number} (${titleSpec})`,
                                            docCode: itemRow.primaryDocCode,
                                            isMatch,
                                            isManualConfirmed: itemRow.isManualConfirmed,
                                          })}
                                        </div>
                                        {isMismatch && itemRow.matchReason && (
                                          <div className="text-[9.5px] text-rose-700 italic text-left mt-1 max-w-[200px] leading-tight">
                                            {itemRow.matchReason}
                                          </div>
                                        )}
                                      </td>
                                    )}
                                  </tr>
                                );
                              })}
                            </tbody>
                          );
                        })}
                      </table>
                    </div>
                  </div>
                  );
                })()}

                {/* Ringkasan Tabel B/L vs Akumulasi Invoice/PL (when B/L summarizes multiple Invoice/PL rows) */}
                {filteredStage1BlSummaryRows.length > 0 && (
                  <div className="space-y-3">
                    <div className="sticky top-0 z-10 bg-white/95 backdrop-blur-xs py-2.5 -mx-3.5 px-3.5 border-y border-slate-200/80 shadow-2xs space-y-2">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-[10px] uppercase tracking-wider text-slate-800 bg-slate-100 border border-slate-300 px-2 py-0.5 rounded">
                            Ringkasan B/L
                          </span>
                          <span className="text-xs font-semibold text-slate-700">
                            Akumulasi Invoice / PL vs Tabel B/L ({filteredStage1BlSummaryRows.length} baris)
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 text-xs font-semibold">
                          <span className="text-[10px] font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200/80 px-2 py-0.5 rounded-full">
                            {blSummaryMatchCount} Match
                          </span>
                          {blSummaryMismatchCount > 0 && (
                            <span className="text-[10px] font-semibold text-rose-800 bg-rose-50 border border-rose-200/80 px-2 py-0.5 rounded-full">
                              {blSummaryMismatchCount} Mismatch
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="hidden md:grid md:grid-cols-2 gap-2 text-[10.5px] font-semibold text-slate-500 pt-1 border-t border-slate-100">
                        <div className="px-2 py-0.5 rounded bg-slate-50 border border-slate-200/70 text-center text-slate-700">
                          Akumulasi Invoice / Packing List
                        </div>
                        <div className="px-2 py-0.5 rounded bg-slate-50 border border-slate-200/70 text-center text-slate-700">
                          B/L
                        </div>
                      </div>
                    </div>

                    <div className="space-y-2 pt-1">
                      {filteredStage1BlSummaryRows.map((sr) => {
                        const isActive = activeFieldId === sr.id;
                        const isMatch = sr.status === "MATCH";
                        const isMismatch = sr.status === "MISMATCH";

                        let cardBorder = "border-slate-200/90 bg-white hover:border-slate-300 shadow-2xs";
                        if (isActive) {
                          cardBorder = "border-blue-500 bg-blue-50/20 ring-1 ring-blue-400 shadow-2xs";
                        } else if (isMatch) {
                          cardBorder = "border-slate-200/90 border-l-3 border-l-emerald-500 bg-white hover:border-slate-300 shadow-2xs";
                        } else if (isMismatch) {
                          cardBorder = "border-slate-200/90 border-l-3 border-l-rose-500 bg-white hover:border-slate-300 shadow-2xs";
                        }

                        return (
                          <div
                            key={sr.id}
                            ref={(el) => {
                              cardRefs.current[sr.id] = el;
                            }}
                            onClick={() => {
                              if (sr.bl.present) {
                                onSelectField(sr.id, "BL");
                                onNavigateToDoc?.("BL", sr.bl.page || 1);
                                onLoadSupportingInViewer(sr.id, "BL");
                              }
                            }}
                            className={`scroll-mt-24 rounded-xl border p-3 transition-all cursor-pointer ${cardBorder}`}
                          >
                            <div className="flex items-center justify-between gap-2 flex-wrap">
                              <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                                <span className="font-bold text-xs text-slate-900">
                                  Ringkasan B/L #{sr.number}
                                </span>
                                <span className="text-[10px] font-medium text-slate-600 bg-slate-100 border border-slate-200 px-1.5 py-0.2 rounded">
                                  {sr.mode === "TOTAL"
                                    ? `Total ${sr.sourceRowCount} baris Invoice/PL`
                                    : `Per Komoditi (${sr.sourceRowCount} baris)`}
                                </span>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                {renderFieldStatusBadge(sr.status, sr.isManualConfirmed, "Info")}
                                {renderManualConfirmControl({
                                  fieldId: sr.id,
                                  detailId: sr.primaryDetailId,
                                  fieldName: sr.id,
                                  fieldLabel: `Ringkasan Tabel B/L #${sr.number}`,
                                  docCode: "BL",
                                  isMatch,
                                  isManualConfirmed: sr.isManualConfirmed,
                                })}
                              </div>
                            </div>

                            {sr.matchReason && isMismatch && (
                              <p className="text-[10px] font-medium mt-1 italic text-rose-700">
                                {sr.matchReason}
                              </p>
                            )}

                            <div className="grid grid-cols-1 md:grid-cols-2 gap-2 mt-2">
                              <div className="border rounded-lg p-2.5 text-[11px] border-slate-200 bg-slate-50/50">
                                <div className="flex items-center justify-between gap-1 mb-1.5">
                                  <span className="text-[10px] font-semibold text-slate-600">
                                    Akumulasi Invoice / PL ({sr.sourceRowCount} baris)
                                  </span>
                                  {sr.aggregated.grossWeightSource !== "-" && (
                                    <span className="text-[9px] text-slate-500">
                                      GW: {sr.aggregated.grossWeightSource}
                                    </span>
                                  )}
                                </div>
                                <div className="grid grid-cols-3 gap-x-2 gap-y-1.5 text-[10.5px]">
                                  <div>
                                    <span className="text-slate-400 block text-[9px]">Total Coil</span>
                                    <span className="font-mono font-semibold text-slate-800">{sr.aggregated.jumlahCoil}</span>
                                  </div>
                                  <div>
                                    <span className="text-slate-400 block text-[9px]">Total Gross Wt</span>
                                    <span className="font-mono font-semibold text-slate-800">{sr.aggregated.grossWeight}</span>
                                  </div>
                                  <div>
                                    <span className="text-slate-400 block text-[9px]">Total Net Wt</span>
                                    <span className="font-mono font-semibold text-slate-800">
                                      {sr.blHasNetWeight ? sr.aggregated.netWeight : "-"}
                                    </span>
                                  </div>
                                  <div className="col-span-3">
                                    <span className="text-slate-400 block text-[9px]">Komoditi</span>
                                    <span className="text-slate-700 whitespace-pre-line">{sr.aggregated.namaKomoditi}</span>
                                  </div>
                                </div>
                              </div>

                              <div
                                onClick={(e) => {
                                  e.stopPropagation();
                                  if (!sr.bl.present) return;
                                  onSelectField(sr.id, "BL");
                                  onNavigateToDoc?.("BL", sr.bl.page || 1);
                                  onLoadSupportingInViewer(sr.id, "BL");
                                }}
                                className={`border rounded-lg p-2.5 text-[11px] transition-all ${
                                  sr.bl.present ? "cursor-pointer hover:border-blue-400 bg-white" : "opacity-70 bg-slate-50/70"
                                } ${
                                  activeFieldId === sr.id && (currentLoadedDoc?.code || "").toUpperCase() === "BL"
                                    ? "border-blue-500 bg-blue-50/25 ring-1 ring-blue-400"
                                    : "border-slate-200"
                                }`}
                              >
                                <div className="flex items-center justify-between gap-1 mb-1.5">
                                  <span className="text-[10px] font-semibold text-slate-500">B/L</span>
                                  {sr.bl.present && sr.bl.page && (
                                    <span className="text-[9px] font-semibold text-blue-700 bg-blue-50 border border-blue-100 px-1.5 py-0.2 rounded">
                                      Hal. {sr.bl.page}
                                    </span>
                                  )}
                                </div>
                                {!sr.bl.present ? (
                                  <div className="text-rose-700 italic text-[10.5px]">
                                    Tabel B/L kosong (0 baris terekstrak)
                                  </div>
                                ) : (
                                  <div className="grid grid-cols-3 gap-x-2 gap-y-1.5 text-[10.5px]">
                                    <div>
                                      <span className="text-slate-400 block text-[9px]">Coil</span>
                                      <span className="font-mono font-semibold text-slate-800">{sr.bl.values.jumlahCoil}</span>
                                    </div>
                                    <div>
                                      <span className="text-slate-400 block text-[9px]">Gross Wt</span>
                                      <span className="font-mono font-semibold text-slate-800">{sr.bl.values.grossWeight}</span>
                                    </div>
                                    <div>
                                      <span className="text-slate-400 block text-[9px]">Net Wt</span>
                                      <span className="font-mono font-semibold text-slate-800">{sr.bl.values.netWeight}</span>
                                    </div>
                                    <div className="col-span-3">
                                      <span className="text-slate-400 block text-[9px]">Komoditi</span>
                                      <span className="text-slate-700 whitespace-pre-line">{sr.bl.values.namaKomoditi}</span>
                                    </div>
                                  </div>
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            );
          })()
        ) : filteredGroups.length === 0 ? (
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
                    <span className="text-[10px] font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200/80 px-2 py-0.5 rounded-full">
                      {group.matchedCount} Match
                    </span>
                    {group.mismatchedCount > 0 && (() => {
                      const groupMismatchTargets = group.fields
                        .filter((f) => f.status === "MISMATCH")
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
                      const canCycleGroup = groupMismatchTargets.length > 0;
                      return (
                        <button
                          type="button"
                          onClick={() => handleCycleMismatchTargets(groupMismatchTargets)}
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
                <div className="px-3 py-2 bg-slate-50 rounded-xl text-xs text-slate-600 font-mono border border-slate-200">
                  {editingField.currentValue || "(kosong)"}
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Nilai baru:
                </label>
                <input
                  type="text"
                  value={editValue}
                  onChange={(e) => setEditValue(e.target.value)}
                  placeholder="Masukkan nilai yang benar..."
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-xl text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900/10 focus:border-slate-900"
                  autoFocus
                />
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
                  Log Lengkap Perubahan Batch #{batchId}
                </h4>
                <p className="text-xs text-slate-500 mt-0.5">
                  Menampilkan seluruh Data Action, Kamus Ekuivalensi, Edit Nilai, dan Setujui (Satuan/All/Berkas).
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

            <div className="flex-1 overflow-y-auto p-4 space-y-2">
              {batchChangeLogs.length === 0 ? (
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
