"use client";

import React, { useEffect, useState, useCallback, useMemo, useRef } from "react";
import dynamic from "next/dynamic";
import {
  ArrowLeft,
  X,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  Check,
  CheckCheck,
  Lock,
  Archive,
  RotateCcw,
  Undo2,
} from "lucide-react";
import ToastNotification, {
  useToastState,
  type ToastItem,
} from "@/app/_components/ui/ToastNotification";
import ComparisonPanel from "./ComparisonPanel";
import BatchDocumentsModal from "./BatchDocumentsModal";
import VendorReportModal from "./VendorReportModal";
import ConfirmDialog from "@/app/_components/ui/ConfirmDialog";
import {
  buildAllDocCandidateItems,
  buildAllDocMismatches,
  buildStage1ReportDocumentOptions,
  indexLatestSentReportsByDetailId,
  type VendorReportRecord,
} from "~/lib/vendorReportUiHelpers";
import type { ReportedItemInput } from "~/lib/vendorReportTemplates";
import {
  getMissingMismatchKuncianFields,
  resolveStage1Kuncian,
} from "~/utils/stageLocks";
import {
  ComparisonPanelSkeleton,
  DocumentViewerSkeleton,
} from "./MatchingSkeletons";
import {
  adaptBatchToModel,
  buildAllComparisonGroups,
  buildStage1ComparisonRows,
  buildStage1ItemComparison,
} from "./detailAdapter";
import type {
  BatchComparisonModel,
  BatchDocumentModel,
  ComparisonFieldModel,
  DocumentComparisonGroup,
  Stage1AlignedItemRowModel,
  Stage1AlignedRowModel,
  Stage1BlSummaryRowModel,
} from "./detailTypes";
import { doesStage1ItemRowBelongToDoc } from "./Stage1LineItemsTables";
import { buildStage1ViewerItemFields } from "./viewerSelectionHelpers";
import { buildBatchChangeLogs } from "~/utils/changeLogBuilder";
import type { DbEquivalencyGroup } from "~/utils/valueEquivalency";
import {
  isDetailPendingOcr,
  isPibDetailType,
  deriveDocumentWorkflowStatus,
  canApproveBatchEvaluation,
  getRollbackEligibility,
  type BatchRollbackTarget,
} from "~/utils/workflowStatus";
import {
  STAGE1_DOC_LABELS,
  STAGE1_DOC_ORDER,
  normalizeStage1DocCode,
  type Stage1DocCode,
} from "~/utils/stage1Config";
import type { WorkflowStep } from "~/types/workflow";

const DocumentViewer = dynamic(() => import("./DocumentViewer"), {
  ssr: false,
  loading: () => <DocumentViewerSkeleton />,
});


// Resilient Viewer Error Boundary preventing viewer failures from crashing the whole detail view
class ViewerErrorBoundary extends React.Component<
  { children: React.ReactNode; resetKey: unknown },
  { hasError: boolean }
> {
  constructor(props: { children: React.ReactNode; resetKey: unknown }) {
    super(props);
    this.state = { hasError: false };
  }
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  componentDidUpdate(prevProps: { resetKey: unknown }) {
    if (prevProps.resetKey !== this.props.resetKey && this.state.hasError) {
      this.setState({ hasError: false });
    }
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="flex flex-col items-center justify-center h-full bg-slate-50 p-6 rounded-2xl border border-slate-200 text-center">
          <AlertTriangle className="w-8 h-8 text-amber-500 mb-2" />
          <p className="text-sm font-semibold text-slate-800">Pratinjau dokumen tidak dapat ditampilkan</p>
          <p className="text-xs text-slate-500 mt-1">Terjadi kendala saat membaca berkas PDF dokumen ini.</p>
          <button
            type="button"
            onClick={() => this.setState({ hasError: false })}
            className="mt-3 px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg cursor-pointer transition-colors"
          >
            Muat ulang viewer
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

// Helpers for detecting OCR processing state without locking the workspace
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function isDetailRecordOcrPending(d: any): boolean {
  return isDetailPendingOcr(d);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function getDetailDisplayName(d: any): string {
  try {
    const p = typeof d?.isi === "string" ? JSON.parse(d.isi) : null;
    if (typeof p?.originalFileName === "string" && p.originalFileName.trim()) {
      return p.originalFileName.trim();
    }
  } catch {
    // ignore invalid JSON metadata
  }
  return String(d?.fileId || d?.fileType || "Dokumen");
}

const OCR_NOTICE_TOAST_ID = "detail-ocr-refresh-notice";

export interface MatchingDetailViewProps {
  batchId: string;
  initialDocCode?: string;
  onClose: () => void;
  onStatusUpdate?: (batchId: string, newStatus: string) => void;
}

export default function MatchingDetailView({
  batchId,
  initialDocCode = "Invoice",
  onClose,
  onStatusUpdate,
}: MatchingDetailViewProps) {
  const normalizedInitialCode = normalizeStage1DocCode(initialDocCode) || initialDocCode;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [rawBatch, setRawBatch] = useState<any>(null);
  const rawBatchRef = useRef<any>(null);
  rawBatchRef.current = rawBatch;
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [equivalencyGroups, setEquivalencyGroups] = useState<DbEquivalencyGroup[]>([]);
  const [dataActionSteps, setDataActionSteps] = useState<WorkflowStep[]>([]);
  const [dataActionsLoaded, setDataActionsLoaded] = useState<boolean>(false);
  const initialLoadDoneRef = useRef<string | null>(null);

  // Active view states
  const [updatingKuncianKey, setUpdatingKuncianKey] = useState<string | null>(null);
  const [currentDocCode, setCurrentDocCode] = useState<string>(normalizedInitialCode); // "Invoice" | "PL" | "BL" | "PIB"
  const [selectedSupportingCode, setSelectedSupportingCode] = useState<string>("ALL");
  const [activeTabCode, setActiveTabCode] = useState<string>("ALL");
  const [activeFieldId, setActiveFieldId] = useState<string | null>(null);
  const [isTableFullWidth, setIsTableFullWidth] = useState<boolean>(false);

  // Footer Actions state
  const [isApproving, setIsApproving] = useState<boolean>(false);
  const [isBulkApproving, setIsBulkApproving] = useState<boolean>(false);
  const [approveConfirmOpen, setApproveConfirmOpen] = useState<boolean>(false);
  const [rollbackModalTarget, setRollbackModalTarget] = useState<BatchRollbackTarget | null>(null);
  const [rollbackNote, setRollbackNote] = useState<string>("");
  const [isRollingBack, setIsRollingBack] = useState<boolean>(false);
  const [docsModalOpen, setDocsModalOpen] = useState<boolean>(false);
  const [vendorReports, setVendorReports] = useState<VendorReportRecord[]>([]);
  const [reportModalTarget, setReportModalTarget] = useState<{
    detailId: number;
    docCode: string;
    docLabel: string;
    initialItems: ReportedItemInput[];
    defaultMode?: "single" | "stage1";
  } | null>(null);
  const [retryingReportId, setRetryingReportId] = useState<string | null>(null);
  const { toast, showToast, dismissToast } = useToastState();

  // Non-blocking background OCR tracking state
  const trackedPendingIdsRef = useRef<Set<number>>(new Set());
  const [readyOcrUpdate, setReadyOcrUpdate] = useState<{
    names: string[];
    stillPendingCount: number;
  } | null>(null);
  const [dismissedPendingSig, setDismissedPendingSig] = useState<string | null>(null);
  const [isRefreshingInPlace, setIsRefreshingInPlace] = useState<boolean>(false);

  // 1. Fetch Batch Data
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const loadBatch = useCallback(async (isSilent = false): Promise<any | null> => {
    try {
      if (!isSilent && !rawBatchRef.current) setLoading(true);
      setError(null);
      const res = await fetch(`/api/batches/${batchId}`, { cache: "no-store" });
      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson.error || `Gagal memuat batch #${batchId}`);
      }
      const data = await res.json();
      if (data.batch) {
        setRawBatch(data.batch);
        return data.batch;
      } else {
        throw new Error("Data batch tidak ditemukan");
      }
    } catch (err) {
      console.error("Load detail batch error:", err);
      if (!isSilent) setError(err instanceof Error ? err.message : "Gagal memuat data batch.");
      return null;
    } finally {
      setLoading(false);
    }
  }, [batchId]);

  // Identify documents still waiting on Nanonets OCR without locking Detail View
  const pendingOcrDocs = useMemo(() => {
    if (!rawBatch || !Array.isArray(rawBatch.details)) return [];
    return rawBatch.details
      .filter(isDetailRecordOcrPending)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .map((d: any) => ({
        id: Number(d.id),
        name: getDetailDisplayName(d),
      }));
  }, [rawBatch]);

  const pendingSignature = useMemo(
    () => pendingOcrDocs.map((d: { id: number; name: string }) => `${d.id}:${d.name}`).join("|"),
    [pendingOcrDocs]
  );

  // Register any currently pending document IDs for silent completion detection
  useEffect(() => {
    for (const d of pendingOcrDocs) {
      if (d.id) trackedPendingIdsRef.current.add(d.id);
    }
  }, [pendingOcrDocs]);

  const hasPendingOcr = pendingOcrDocs.length > 0;

  // Poll quietly in background without overwriting live workspace until user clicks Refresh
  useEffect(() => {
    if (!hasPendingOcr || readyOcrUpdate) return;

    let cancelled = false;
    const pollOcrCompletion = async () => {
      try {
        const res = await fetch(`/api/batches/${batchId}`, { cache: "no-store" });
        if (!res.ok || cancelled) return;
        const data = await res.json();
        const latest = data?.batch;
        if (!latest || !Array.isArray(latest.details) || cancelled) return;

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const currentIds = new Set((rawBatchRef.current?.details || []).map((d: any) => Number(d.id)));
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const completedDocs = latest.details.filter((d: any) => {
          if (isDetailRecordOcrPending(d)) return false;
          const idNum = Number(d.id);
          return trackedPendingIdsRef.current.has(idNum) || !currentIds.has(idNum);
        });

        if (completedDocs.length > 0) {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const stillPendingCount = latest.details.filter((d: any) => isDetailRecordOcrPending(d)).length;
          const names: string[] = Array.from(
            new Set(completedDocs.map(getDetailDisplayName))
          );
          setReadyOcrUpdate({ names, stillPendingCount });
          onStatusUpdate?.(batchId, latest.status || "UPDATED");
        } else {
          // Batch status flipped out of pending even without per-doc tracking match
          const st = String(latest.status || "").toLowerCase();
          if (st !== "proses" && st !== "pending") {
            setReadyOcrUpdate({ names: [], stillPendingCount: 0 });
            onStatusUpdate?.(batchId, latest.status || "UPDATED");
          }
        }
      } catch (err) {
        console.warn("Background OCR check error:", err);
      }
    };

    const timer = setInterval(pollOcrCompletion, 3000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [batchId, hasPendingOcr, readyOcrUpdate, onStatusUpdate]);

  // 2. Fetch Equivalency Groups
  const loadEquivalencies = useCallback(async () => {
    try {
      const res = await fetch("/api/equivalencies", { cache: "no-store" });
      if (res.ok) {
        const d = await res.json();
        if (d.success && Array.isArray(d.groups)) {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          setEquivalencyGroups(d.groups.map((g: any) => ({
            id: g.id,
            name: g.name,
            category: g.category,
            canonical: g.canonical,
            values: Array.isArray(g.values)
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              ? g.values.map((v: any) => (typeof v === "string" ? v : v.value))
              : [],
          })));
        }
      }
    } catch (err) {
      console.warn("Equivalencies fetch error:", err);
    }
  }, []);

  const loadVendorReports = useCallback(async () => {
    try {
      const res = await fetch(`/api/batches/${batchId}/vendor-reports`, { cache: "no-store" });
      if (res.ok) {
        const d = await res.json();
        if (d.success && Array.isArray(d.reports)) {
          setVendorReports(d.reports as VendorReportRecord[]);
        }
      }
    } catch (err) {
      console.warn("Vendor reports fetch error:", err);
    }
  }, [batchId]);

  const loadDataActions = useCallback(async () => {
    try {
      const res = await fetch("/api/data-actions", { cache: "no-store" });
      if (res.ok) {
        const d = await res.json();
        if (d.success && Array.isArray(d.steps)) {
          setDataActionSteps(d.steps);
        } else {
          setDataActionSteps([]);
        }
      }
    } catch (err) {
      console.warn("Data actions fetch error:", err);
    } finally {
      setDataActionsLoaded(true);
    }
  }, []);

  const handleRefreshInPlace = useCallback(async () => {
    if (isRefreshingInPlace) return;
    setIsRefreshingInPlace(true);
    try {
      trackedPendingIdsRef.current.clear();
      const [updated] = await Promise.all([
        loadBatch(true),
        loadEquivalencies(),
        loadDataActions(),
        loadVendorReports(),
      ]);
      setReadyOcrUpdate(null);
      setDismissedPendingSig(null);
      if (updated) {
        onStatusUpdate?.(batchId, updated.status || "UPDATED");
        showToast("Data detail berhasil diperbarui.", "success");
      } else {
        showToast("Gagal memuat ulang data detail.", "error");
      }
    } finally {
      setIsRefreshingInPlace(false);
    }
  }, [isRefreshingInPlace, loadBatch, loadEquivalencies, loadDataActions, loadVendorReports, onStatusUpdate, batchId, showToast]);

  const ocrBannerItem: ToastItem | null = useMemo(() => {
    if (readyOcrUpdate) {
      const label =
        readyOcrUpdate.names.length > 0
          ? readyOcrUpdate.names.join(", ")
          : `Batch #${batchId}`;
      return {
        id: OCR_NOTICE_TOAST_ID,
        type: "success",
        message: `Data baru (${label}) sudah di-upload & siap dimuat.`,
        actionLabel: "Refresh",
        actionLoading: isRefreshingInPlace,
        onAction: handleRefreshInPlace,
        duration: 0,
      };
    }

    if (pendingOcrDocs.length > 0 && dismissedPendingSig !== pendingSignature) {
      const label =
        pendingOcrDocs.length === 1
          ? pendingOcrDocs[0]!.name
          : `${pendingOcrDocs.length} dokumen`;
      return {
        id: OCR_NOTICE_TOAST_ID,
        type: "info",
        isLoading: true,
        message: `Memproses OCR (${label}) di latar belakang...`,
        duration: 0,
      };
    }

    return null;
  }, [
    readyOcrUpdate,
    pendingOcrDocs,
    dismissedPendingSig,
    pendingSignature,
    batchId,
    isRefreshingInPlace,
    handleRefreshInPlace,
  ]);

  useEffect(() => {
    if (initialLoadDoneRef.current !== batchId) {
      initialLoadDoneRef.current = batchId;
      setRawBatch(null);
      setActiveFieldId(null);
      loadBatch();
      loadEquivalencies();
      loadDataActions();
      loadVendorReports();
    }
  }, [batchId, loadBatch, loadEquivalencies, loadDataActions, loadVendorReports]);

  // Lock background scroll when detail view is active
  useEffect(() => {
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = "";
    };
  }, []);

  // Handle ESC key to exit table full-width first, otherwise close
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (isTableFullWidth) {
          setIsTableFullWidth(false);
          return;
        }
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isTableFullWidth, onClose]);

  // Transform raw batch into Normalized Batch Model
  const batchModel: BatchComparisonModel | null = useMemo(() => {
    if (!rawBatch || !dataActionsLoaded) return null;
    return adaptBatchToModel(rawBatch, dataActionSteps);
  }, [rawBatch, dataActionsLoaded, dataActionSteps]);

  // Initialize selected supporting code when batchModel is loaded
  useEffect(() => {
    if (batchModel && batchModel.supporting.length > 0) {
      if (!selectedSupportingCode || !batchModel.supporting.some(d => d.code.toUpperCase() === selectedSupportingCode.toUpperCase())) {
        setSelectedSupportingCode(batchModel.supporting[0]!.code);
      }
    }
  }, [batchModel, selectedSupportingCode]);

  const isStage1Mode = useMemo(() => {
    if (!rawBatch || !batchModel) return false;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const details: any[] = Array.isArray(rawBatch.details) ? rawBatch.details : [];
    const hasRawPib = details.some((d) => isPibDetailType(d?.fileType));
    const hasPl = batchModel.supporting.some((s) => s.code === "PL");
    return !hasRawPib || hasPl;
  }, [rawBatch, batchModel]);

  // Ensure initial viewer doc points to an uploaded Stage 1 document when PIB is absent or Stage 1 active
  useEffect(() => {
    if (!batchModel || batchModel.supporting.length === 0) return;
    if (
      (isStage1Mode || batchModel.pib.id <= 0) &&
      currentDocCode.toUpperCase() === "PIB"
    ) {
      setCurrentDocCode(batchModel.supporting[0]!.code);
    }
    const curMissing =
      currentDocCode.toUpperCase() !== "PIB" &&
      !batchModel.supporting.some(
        (d) => d.code.toUpperCase() === currentDocCode.toUpperCase()
      );
    if (curMissing) {
      setCurrentDocCode(batchModel.supporting[0]!.code);
    }
  }, [batchModel, isStage1Mode, currentDocCode]);

  // Identify document currently loaded in viewer
  const currentLoadedDoc: BatchDocumentModel = useMemo(() => {
    if (!batchModel) {
      return { id: 0, code: "Invoice", name: "Invoice", fileName: "Invoice.pdf", fileUrl: "", fields: {}, lineItems: [] };
    }
    if (currentDocCode.toUpperCase() === "PIB" && batchModel.pib.id > 0) {
      return batchModel.pib;
    }
    return (
      batchModel.supporting.find(
        (d) => d.code.toUpperCase() === currentDocCode.toUpperCase()
      ) ||
      batchModel.supporting[0] ||
      batchModel.pib
    );
  }, [batchModel, currentDocCode]);

  // Stage 1 3-doc side-by-side aligned comparison rows (Header + Table)
  const stage1Rows: Stage1AlignedRowModel[] = useMemo(() => {
    if (!batchModel || !isStage1Mode) return [];
    return buildStage1ComparisonRows(batchModel, equivalencyGroups, dataActionSteps);
  }, [batchModel, isStage1Mode, equivalencyGroups, dataActionSteps]);

  const stage1ItemComparison = useMemo(() => {
    if (!batchModel || !isStage1Mode) return null;
    return buildStage1ItemComparison(batchModel, equivalencyGroups, dataActionSteps);
  }, [batchModel, isStage1Mode, equivalencyGroups, dataActionSteps]);

  const stage1ItemRows: Stage1AlignedItemRowModel[] = useMemo(
    () => stage1ItemComparison?.itemRows ?? [],
    [stage1ItemComparison]
  );

  const stage1BlSummaryRows: Stage1BlSummaryRowModel[] = useMemo(
    () => stage1ItemComparison?.blSummaryRows ?? [],
    [stage1ItemComparison]
  );

  const stage1TableRows: Stage1AlignedRowModel[] = useMemo(
    () => stage1ItemComparison?.tableRows ?? [],
    [stage1ItemComparison]
  );

  // Canonical Data Kuncian Stage 1 (respects user sourceOverrides, Edit Manual, then Invoice > PL > B/L)
  const stage1Kuncian = useMemo(() => {
    if (!isStage1Mode) return undefined;
    return resolveStage1Kuncian([...stage1Rows, ...stage1TableRows], rawBatch?.stageSnapshots);
  }, [isStage1Mode, stage1Rows, stage1TableRows, rawBatch?.stageSnapshots]);

  const handleSelectKuncianSource = async (
    fieldName: string,
    sourceDoc?: Stage1DocCode,
    action: "set_source" | "reset_source" | "set_all_source" | "reset_all_source" = "set_source"
  ) => {
    if (updatingKuncianKey) return;
    const busyKey =
      action === "set_all_source" && sourceDoc
        ? `ALL:${sourceDoc}`
        : action === "reset_all_source"
        ? "ALL:RESET"
        : `${fieldName}:${sourceDoc || "RESET"}`;
    setUpdatingKuncianKey(busyKey);
    try {
      const res = await fetch(`/api/batches/${batchId}/stage-lock`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          stage: "STAGE_1",
          action,
          ...(action === "set_source" || action === "reset_source" ? { fieldName } : {}),
          ...(sourceDoc ? { sourceDoc } : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || "Gagal menyimpan patokan Kuncian Stage 1.");
      }
      if (data.stageSnapshots) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        setRawBatch((prev: any) =>
          prev ? { ...prev, stageSnapshots: data.stageSnapshots } : prev
        );
      }
      showToast(
        data.message ||
          (sourceDoc
            ? `Patokan Kuncian diatur ke ${STAGE1_DOC_LABELS[sourceDoc]}.`
            : "Patokan Kuncian di-reset.")
      );
      await loadBatch(true);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : "Gagal menyimpan patokan Kuncian Stage 1.",
        "error"
      );
    } finally {
      setUpdatingKuncianKey(null);
    }
  };

  // Legacy comparison groups (when PIB exists without Packing List)
  const comparisonGroups: DocumentComparisonGroup[] = useMemo(() => {
    if (!batchModel || isStage1Mode) return [];
    return buildAllComparisonGroups(
      batchModel.pib,
      batchModel.supporting,
      equivalencyGroups,
      dataActionSteps
    );
  }, [batchModel, isStage1Mode, equivalencyGroups, dataActionSteps]);

  // Flattened fields for DocumentViewer bounding boxes & highlights
  const allFields: ComparisonFieldModel[] = useMemo(() => {
    if (isStage1Mode) {
      const headerHighlights = stage1Rows.flatMap((row) =>
        STAGE1_DOC_ORDER.map((docCode) => row.cells[docCode])
          .filter((cell) => cell.applicable && cell.docPresent)
          .map(
            (cell): ComparisonFieldModel => ({
              id: row.id,
              number: row.number,
              label: row.label,
              fieldName: row.kuncianKey || row.fieldName,
              docCode: cell.docCode,
              status: row.status,
              isManualConfirmed: row.isManualConfirmed,
              pibValue: "",
              supportingValue: cell.value,
              supportingPage: cell.page,
              supportingBbox: cell.bbox,
              supportingDetailId: cell.detailId,
              matchReason: row.matchReason,
              kamusReason: row.kamusReason,
            })
          )
      );
      const tableHighlights = buildStage1ViewerItemFields(stage1ItemRows, stage1BlSummaryRows);
      return [...headerHighlights, ...tableHighlights];
    }
    return comparisonGroups.flatMap((g) => g.fields);
  }, [isStage1Mode, stage1Rows, stage1ItemRows, stage1BlSummaryRows, comparisonGroups]);

  // Complete chronological batch change logs (Data Action, Kamus, Edit, Setujui Satuan/All/Berkas)
  const batchChangeLogs = useMemo(() => {
    if (!rawBatch || !dataActionsLoaded) return [];
    const baseLogs = buildBatchChangeLogs(
      rawBatch,
      isStage1Mode ? [] : allFields,
      dataActionSteps
    );
    if (!isStage1Mode) return baseLogs;

    const stage1KamusEvents = [...stage1Rows, ...stage1TableRows]
      .filter((r) => Boolean(r.kamusReason && r.status === "MATCH"))
      .flatMap((r) =>
        (r.changeHistory || []).filter((ev) => ev.category === "KAMUS")
      );
    if (stage1KamusEvents.length === 0) return baseLogs;
    return [...stage1KamusEvents, ...baseLogs];
  }, [rawBatch, isStage1Mode, allFields, stage1Rows, stage1TableRows, dataActionsLoaded, dataActionSteps]);

  // Active document group & title for footer actions
  const isAllSelected =
    !activeTabCode ||
    activeTabCode.toUpperCase() === "ALL" ||
    activeTabCode.toUpperCase() === "SEMUA";

  const activeGroup = useMemo(() => {
    if (isAllSelected) return null;
    return (
      comparisonGroups.find(
        (g) => g.docCode.toUpperCase() === activeTabCode.toUpperCase()
      ) || null
    );
  }, [isAllSelected, activeTabCode, comparisonGroups]);

  const activeStage1DocCode = normalizeStage1DocCode(activeTabCode);

  const activeDocTitle = isAllSelected
    ? "Semua"
    : isStage1Mode && activeStage1DocCode
    ? STAGE1_DOC_LABELS[activeStage1DocCode]
    : activeGroup
    ? activeGroup.docName
    : "Semua";

  // Strictly only mismatch fields & per-row table items that are not yet manually confirmed
  const fieldsToApprove = useMemo(() => {
    if (isStage1Mode) {
      const headerPool =
        isAllSelected || !activeStage1DocCode
          ? stage1Rows
          : stage1Rows.filter((r) => r.cells[activeStage1DocCode].applicable);
      const headerApprove = headerPool
        .filter((r) => r.isComparable && r.status === "MISMATCH" && !r.isManualConfirmed)
        .map((r) => ({
          id: r.id,
          fieldName: r.kuncianKey || r.fieldName,
          label: r.label,
          docCode: r.primaryDocCode as string | undefined,
          supportingDetailId: r.primaryDetailId,
          pibDetailId: r.primaryDetailId,
        }));

      const itemPool =
        isAllSelected || !activeStage1DocCode
          ? stage1ItemRows
          : stage1ItemRows.filter((r) => doesStage1ItemRowBelongToDoc(r, activeStage1DocCode));
      const itemApprove = itemPool
        .filter((r) => r.status === "MISMATCH" && !r.isManualConfirmed)
        .map((r) => ({
          id: r.id,
          fieldName: r.id,
          label: `Baris #${r.number}`,
          docCode: (activeStage1DocCode || r.primaryDocCode) as string | undefined,
          supportingDetailId: r.primaryDetailId,
          pibDetailId: r.primaryDetailId,
        }));

      const blSummaryPool =
        isAllSelected || !activeStage1DocCode || activeStage1DocCode === "BL"
          ? stage1BlSummaryRows
          : [];
      const blSummaryApprove = blSummaryPool
        .filter((sr) => sr.status === "MISMATCH" && !sr.isManualConfirmed)
        .map((sr) => ({
          id: sr.id,
          fieldName: sr.id,
          label: `B/L Summary #${sr.number}`,
          docCode: "BL" as string | undefined,
          supportingDetailId: sr.primaryDetailId,
          pibDetailId: sr.primaryDetailId,
        }));

      return [...headerApprove, ...itemApprove, ...blSummaryApprove];
    }
    const pool =
      isAllSelected || !activeGroup
        ? comparisonGroups.flatMap((g) => g.fields)
        : activeGroup.fields;
    return pool.filter(
      (f) => f.status === "MISMATCH" && !f.isManualConfirmed
    );
  }, [
    isStage1Mode,
    isAllSelected,
    activeStage1DocCode,
    stage1Rows,
    stage1ItemRows,
    stage1BlSummaryRows,
    activeGroup,
    comparisonGroups,
  ]);

  const pendingCount = fieldsToApprove.length;
  const isAllDocMatched = pendingCount === 0;

  const workflowStatus = deriveDocumentWorkflowStatus({
    rawStatus: rawBatch?.status,
    errorMessage: rawBatch?.errorMessage,
    hasPendingDetail: hasPendingOcr,
  });
  const isBatchExported = workflowStatus === "Exported";
  const isBatchApproved = workflowStatus === "Approved";
  const isBatchPendingLocked = workflowStatus === "Pending";

  const isDetailReadOnly = isBatchApproved || isBatchExported || isBatchPendingLocked;

  const latestReportByDetailId = useMemo<Record<number, VendorReportRecord>>(
    () => indexLatestSentReportsByDetailId(vendorReports),
    [vendorReports]
  );

  const stage1ReportDocuments = useMemo(() => {
    if (!isStage1Mode || !batchModel) return [];
    const stageDocs = (batchModel.supporting || [])
      .map((s) => {
        const s1Code = normalizeStage1DocCode(s.code);
        if (!s1Code || s.id <= 0) return null;
        return {
          detailId: s.id,
          docCode: s1Code,
          fileName: s.fileName || s.name || `${s1Code}.pdf`,
        };
      })
      .filter((x): x is { detailId: number; docCode: Stage1DocCode; fileName: string } => Boolean(x));

    return buildStage1ReportDocumentOptions({
      stageDocs,
      stage1Rows,
      stage1ItemRows,
      stage1BlSummaryRows,
      stage1Kuncian,
      equivalencyGroups,
    });
  }, [
    isStage1Mode,
    batchModel,
    stage1Rows,
    stage1ItemRows,
    stage1BlSummaryRows,
    stage1Kuncian,
    equivalencyGroups,
  ]);

  const handleOpenReportFromViewer = useCallback(
    (detailId: number, docCode: string) => {
      const stage1Code = normalizeStage1DocCode(docCode) || "Invoice";
      const items = isStage1Mode
        ? buildAllDocMismatches({
            docCode: stage1Code,
            stage1Rows,
            stage1ItemRows,
            stage1BlSummaryRows,
            stage1Kuncian,
            equivalencyGroups,
          })
        : [];
      setReportModalTarget({
        detailId,
        docCode: stage1Code,
        docLabel: STAGE1_DOC_LABELS[stage1Code] || docCode,
        initialItems: items,
        defaultMode: "single",
      });
    },
    [isStage1Mode, stage1Rows, stage1ItemRows, stage1BlSummaryRows, stage1Kuncian, equivalencyGroups]
  );

  const handleRetryVendorReportFromLog = useCallback(
    async (reportId: string) => {
      if (retryingReportId) return;
      setRetryingReportId(reportId);
      try {
        const res = await fetch(`/api/vendor-reports/${encodeURIComponent(reportId)}/retry`, {
          method: "POST",
        });
        const data = await res.json();
        if (!res.ok) {
          showToast(data?.error || "Gagal mengirim ulang report ke vendor.", "error");
          await loadVendorReports();
          return;
        }
        showToast("Retry report berhasil dikirim ke vendor.", "success");
        await Promise.all([loadVendorReports(), loadBatch(true)]);
      } catch {
        showToast("Terjadi kesalahan jaringan saat retry report.", "error");
      } finally {
        setRetryingReportId(null);
      }
    },
    [retryingReportId, showToast, loadVendorReports, loadBatch]
  );

  const totalBatchFields = useMemo(() => {
    if (isStage1Mode) {
      const headerComp = stage1Rows.filter(
        (r) => r.status === "MATCH" || r.status === "MISMATCH"
      ).length;
      const headerTotal =
        headerComp > 0
          ? headerComp
          : stage1Rows.filter(
              (r) => r.cells.Invoice.docPresent || r.cells.PL.docPresent || r.cells.BL.docPresent
            ).length;
      return headerTotal + stage1ItemRows.length + stage1BlSummaryRows.length;
    }
    return allFields.length;
  }, [isStage1Mode, stage1Rows, stage1ItemRows.length, stage1BlSummaryRows.length, allFields.length]);

  const totalBatchMismatchRemaining = useMemo(() => {
    if (isStage1Mode) {
      const headerMis = stage1Rows.filter(
        (r) => r.isComparable && r.status === "MISMATCH" && !r.isManualConfirmed
      ).length;
      const itemMis = stage1ItemRows.filter(
        (r) => r.status === "MISMATCH" && !r.isManualConfirmed
      ).length;
      const blSummaryMis = stage1BlSummaryRows.filter(
        (sr) => sr.status === "MISMATCH" && !sr.isManualConfirmed
      ).length;
      return headerMis + itemMis + blSummaryMis;
    }
    return allFields.filter((f) => f.status === "MISMATCH" && !f.isManualConfirmed)
      .length;
  }, [isStage1Mode, stage1Rows, stage1ItemRows, stage1BlSummaryRows, allFields]);
  const missingMismatchKuncianFields = useMemo(() => {
    if (!isStage1Mode) return [];
    return getMissingMismatchKuncianFields(stage1Rows, stage1Kuncian);
  }, [isStage1Mode, stage1Rows, stage1Kuncian]);

  const missingMismatchKuncianCount = missingMismatchKuncianFields.length;

  const canApproveBatch =
    canApproveBatchEvaluation({
      totalFields: totalBatchFields,
      mismatchedFields: totalBatchMismatchRemaining,
      workflowStatus,
    }) && missingMismatchKuncianCount === 0;

  // Keep activeFieldId unselected (null) on initial open so the PDF starts in 100% container-fit mode;
  // only clear a stale activeFieldId if the selected field disappears after refresh/reload.
  useEffect(() => {
    if (!activeFieldId) return;
    if (isStage1Mode) {
      const allIds = [
        ...stage1Rows.map((r) => r.id),
        ...stage1ItemRows.map((r) => r.id),
        ...stage1BlSummaryRows.map((sr) => sr.id),
      ];
      if (allIds.length > 0 && !allIds.includes(activeFieldId) && !activeFieldId.startsWith("item-")) {
        setActiveFieldId(null);
      }
      return;
    }
    if (allFields.length > 0) {
      const currentExists = allFields.some((f) => f.id === activeFieldId);
      if (!currentExists && !activeFieldId.startsWith("item-")) {
        setActiveFieldId(null);
      }
    }
  }, [isStage1Mode, stage1Rows, stage1ItemRows, stage1BlSummaryRows, allFields, activeFieldId]);

  const [viewerTargetPage, setViewerTargetPage] = useState<{ page: number; timestamp: number } | null>(null);

  // Document comparison tab switcher (updates right panel tab AND loads matching uploaded doc on left PDF viewer)
  const handleSelectDocCode = (code: string) => {
    setActiveTabCode(code);
    if (code && code.toUpperCase() !== "ALL" && code.toUpperCase() !== "SEMUA") {
      const targetDoc = batchModel?.supporting.find(
        (d) => d.code.toUpperCase() === code.toUpperCase()
      );
      if (targetDoc) {
        setCurrentDocCode(targetDoc.code);
        setSelectedSupportingCode(targetDoc.code);
      }
    }
  };

  // Direct document & page navigator for line items and field clicks
  const handleNavigateToDoc = (docCode: string, page?: number) => {
    if (docCode) {
      setCurrentDocCode(docCode);
      if (activeTabCode.toUpperCase() !== "ALL" && docCode.toUpperCase() !== "PIB") {
        setSelectedSupportingCode(docCode);
      }
    }
    if (page) {
      setViewerTargetPage({ page, timestamp: Date.now() });
    }
  };

  // Inner card clicks
  const handleLoadPibInViewer = (fieldId: string) => {
    setCurrentDocCode("PIB");
    setActiveFieldId(fieldId);
  };

  const handleLoadSupportingInViewer = (fieldId: string, docCode: string) => {
    if (docCode) {
      setCurrentDocCode(docCode);
      if (activeTabCode.toUpperCase() !== "ALL") {
        setSelectedSupportingCode(docCode);
      }
    }
    setActiveFieldId(fieldId);
  };

  // Field edit updated callback
  const handleFieldUpdated = (
    _detailId: number,
    fieldName: string,
    _newValue: string
  ) => {
    showToast(`Field ${fieldName} berhasil disimpan.`);
    // Re-fetch batch to refresh all data & re-evaluate status (silent)
    loadBatch(true);
    if (onStatusUpdate) {
      onStatusUpdate(batchId, "UPDATED");
    }
  };

  const handleManualMatchToggled = (fieldLabel: string, confirmed: boolean) => {
    showToast(
      confirmed
        ? `Field "${fieldLabel}" berhasil dikonfirmasi Match.`
        : `Konfirmasi manual "${fieldLabel}" dibatalkan.`
    );
    loadBatch(true);
    if (onStatusUpdate) {
      onStatusUpdate(batchId, "UPDATED");
    }
  };

  // Manual Note Handlers
  const handleAddManualNote = async (
    targetType: "field" | "line_item",
    targetKey: string,
    text: string,
    docCode?: string,
    detailId?: number
  ) => {
    try {
      const res = await fetch(`/api/batches/${batchId}/notes`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          targetType,
          targetKey,
          text,
          docCode,
          detailId,
        }),
      });
      if (!res.ok) {
        throw new Error("Gagal menyimpan catatan.");
      }
      showToast("Catatan berhasil disimpan.");
      await loadBatch(true);
    } catch (err) {
      console.error("Add manual note error:", err);
      showToast(err instanceof Error ? err.message : "Gagal menyimpan catatan.", "error");
      throw err;
    }
  };

  const handleEditManualNote = async (noteId: string, text: string) => {
    try {
      const res = await fetch(`/api/batches/${batchId}/notes`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ noteId, text }),
      });
      if (!res.ok) {
        throw new Error("Gagal memperbarui catatan.");
      }
      showToast("Catatan berhasil diperbarui.");
      await loadBatch(true);
    } catch (err) {
      console.error("Edit manual note error:", err);
      showToast(err instanceof Error ? err.message : "Gagal memperbarui catatan.", "error");
      throw err;
    }
  };

  const handleDeleteManualNote = async (noteId: string) => {
    try {
      const res = await fetch(`/api/batches/${batchId}/notes`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ noteId }),
      });
      if (!res.ok) {
        throw new Error("Gagal menghapus catatan.");
      }
      showToast("Catatan berhasil dihapus.");
      await loadBatch(true);
    } catch (err) {
      console.error("Delete manual note error:", err);
      showToast(err instanceof Error ? err.message : "Gagal menghapus catatan.", "error");
      throw err;
    }
  };

  // Bulk approve handler for currently open tab (images 2)
  const handleApproveActiveDoc = async () => {
    if (isDetailReadOnly || isBulkApproving) return;
    try {
      setIsBulkApproving(true);
      if (fieldsToApprove.length === 0) {
        showToast("Tidak ada field mismatch yang perlu disetujui.", "info");
        return;
      }

      const res = await fetch(`/api/batches/${batchId}/manual-match`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          bulk: true,
          docCode: isAllSelected
            ? "ALL"
            : isStage1Mode && activeStage1DocCode
            ? (activeStage1DocCode as Stage1DocCode)
            : activeGroup
            ? activeGroup.docCode
            : "ALL",
          fields: fieldsToApprove.map((f) => ({
            fieldId: f.id,
            fieldName: f.fieldName,
            fieldLabel: f.label,
            docCode: f.docCode || (activeGroup ? activeGroup.docCode : undefined),
            detailId: f.supportingDetailId || f.pibDetailId,
          })),
        }),
      });

      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson.error || "Gagal menyetujui field dokumen.");
      }

      showToast(`${fieldsToApprove.length} field mismatch pada "${activeDocTitle}" berhasil disetujui.`);
      await loadBatch(true);
    } catch (err) {
      console.error("Approve active doc error:", err);
      showToast(err instanceof Error ? err.message : "Gagal menyetujui dokumen.", "error");
    } finally {
      setIsBulkApproving(false);
    }
  };

  // Execute batch approval PUT after validation or user confirmation
  const executeApproveBatch = async () => {
    if (!canApproveBatch || isApproving || isBulkApproving) return;
    try {
      setIsApproving(true);
      const res = await fetch(`/api/batches/${batchId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "APPROVED" }),
      });
      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson.error || "Gagal menyetujui berkas");
      }
      setApproveConfirmOpen(false);
      showToast("Dokumen berhasil di-Approve dan dipindahkan ke All Data.");
      if (onStatusUpdate) {
        onStatusUpdate(batchId, "APPROVED");
      }
      await loadBatch(true);
    } catch (err) {
      console.error("Approve batch error:", err);
      showToast(err instanceof Error ? err.message : "Gagal menyetujui berkas.", "error");
    } finally {
      setIsApproving(false);
    }
  };

  // Approve Batch Handler ("Approve"): confirm briefly if source mismatches remain
  const handleApproveBatch = () => {
    if (!canApproveBatch || isApproving || isBulkApproving) return;
    if (totalBatchMismatchRemaining > 0) {
      setApproveConfirmOpen(true);
      return;
    }
    void executeApproveBatch();
  };

  // Rollback Handler: revert Exported -> Approved or Approved/Exported -> User Workspace
  const batchOwnerLabel =
    rawBatch?.createdBy?.name || rawBatch?.createdBy?.email || "User Pembuat";
  const rollbackEligibility = getRollbackEligibility(rawBatch?.status);

  const executeRollbackBatch = async () => {
    if (!rollbackModalTarget || isRollingBack || isApproving || isBulkApproving) return;
    try {
      setIsRollingBack(true);
      const res = await fetch(`/api/batches/${batchId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "rollback",
          target: rollbackModalTarget,
          note: rollbackNote.trim() || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        throw new Error(data.error || "Gagal mengembalikan status batch");
      }
      setRollbackModalTarget(null);
      setRollbackNote("");
      showToast(data.message || "Status batch berhasil dikembalikan.", "success");
      if (onStatusUpdate) {
        onStatusUpdate(batchId, data.nextStatus || "UPDATED");
      }
      await loadBatch(true);
    } catch (err) {
      console.error("Rollback batch error:", err);
      showToast(
        err instanceof Error ? err.message : "Gagal mengembalikan status batch.",
        "error"
      );
    } finally {
      setIsRollingBack(false);
    }
  };

  // Loading state matching exact post-load 50/50 split layout (6/6 viewer + comparison skeleton)
  if (loading || !dataActionsLoaded) {
    return (
      <div className="fixed inset-0 z-50 bg-slate-100 flex flex-col overflow-hidden">
        <main className="flex-1 overflow-hidden p-2 sm:p-3 bg-slate-100/70">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 h-full overflow-y-auto lg:overflow-hidden">
            {/* LEFT AREA: DOCUMENT VIEWER SKELETON */}
            <div className="lg:col-span-6 xl:col-span-6 h-[500px] lg:h-full flex flex-col min-h-0">
              <DocumentViewerSkeleton onBack={onClose} />
            </div>

            {/* RIGHT AREA: COMPARISON PANEL SKELETON */}
            <div className="lg:col-span-6 xl:col-span-6 h-[600px] lg:h-full flex flex-col min-h-0">
              <ComparisonPanelSkeleton />
            </div>
          </div>
        </main>
      </div>
    );
  }

  // Error state (Solid Full-screen Shell)
  if (error || !batchModel) {
    return (
      <div className="fixed inset-0 z-50 bg-slate-100 flex flex-col overflow-hidden">
        <header className="h-14 bg-white border-b border-slate-200/90 px-4 sm:px-6 flex items-center justify-between shrink-0 z-20">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-xl transition-colors cursor-pointer"
              title="Kembali ke daftar file"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <span className="font-bold text-sm text-slate-800">Detail Dokumen</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-xl transition-colors cursor-pointer"
            title="Tutup (Esc)"
          >
            <X className="w-5 h-5" />
          </button>
        </header>
        <main className="flex-1 overflow-hidden p-4 bg-slate-100/70 flex items-center justify-center">
          <div className="bg-white rounded-2xl p-6 max-w-md w-full text-center shadow-sm border border-slate-200/80">
            <AlertTriangle className="w-10 h-10 mx-auto text-amber-500 mb-2" />
            <p className="font-bold text-slate-800 text-base">Tidak dapat membuka detail</p>
            <p className="text-xs text-slate-500 mt-1">{error || "Data batch tidak ditemukan."}</p>
            <div className="mt-4 flex justify-center gap-2">
              <button
                onClick={onClose}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold rounded-xl cursor-pointer"
              >
                Kembali ke Tabel
              </button>
              <button
                onClick={() => loadBatch()}
                className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-xl cursor-pointer transition-colors"
              >
                Load Detail
              </button>
            </div>
          </div>
        </main>
      </div>
    );
  }

  // Pending Lock state (cannot be opened or manipulated while OCR is still processing)
  if (isBatchPendingLocked) {
    return (
      <div className="fixed inset-0 z-50 bg-slate-100 flex flex-col overflow-hidden animate-in fade-in duration-150">
        <header className="h-14 bg-white border-b border-slate-200/90 px-4 sm:px-6 flex items-center justify-between shrink-0 z-20">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-xl transition-colors cursor-pointer"
              title="Kembali ke daftar file"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <span className="font-bold text-sm text-slate-800">
              Detail Dokumen #{batchId}
            </span>
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
              <Lock className="w-3 h-3 text-amber-600" />
              <span>Pending (Terkunci)</span>
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-xl transition-colors cursor-pointer"
            title="Tutup (Esc)"
          >
            <X className="w-5 h-5" />
          </button>
        </header>
        <main className="flex-1 overflow-hidden p-4 bg-slate-100/70 flex items-center justify-center">
          <div className="bg-white rounded-2xl p-6 max-w-md w-full text-center shadow-sm border border-slate-200/80 space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-amber-50 border border-amber-200 text-amber-600 flex items-center justify-center mx-auto">
              <Lock className="w-6 h-6" />
            </div>
            <div>
              <p className="font-bold text-slate-900 text-base">
                Akses Detail Terkunci (Status: Pending)
              </p>
              <p className="text-xs text-slate-500 mt-1.5 leading-relaxed">
                Dokumen pada batch{" "}
                <span className="font-mono font-semibold text-slate-700">#{batchId}</span>{" "}
                masih dalam proses ekstraksi OCR
                {pendingOcrDocs.length > 0
                  ? ` (${pendingOcrDocs.map((d: { name: string }) => d.name).join(", ")})`
                  : ""}
                . Akses detail pencocokan dan manipulasi data dikunci hingga seluruh dokumen selesai diproses menjadi{" "}
                <strong className="text-slate-700">Pending Validation</strong>.
              </p>
            </div>
            <div className="flex items-center justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-xl cursor-pointer transition-colors"
              >
                Kembali ke Daftar File
              </button>
              <button
                type="button"
                onClick={handleRefreshInPlace}
                disabled={isRefreshingInPlace}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 text-xs font-semibold rounded-xl cursor-pointer transition-colors disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isRefreshingInPlace ? "animate-spin" : ""}`} />
                <span>Cek Status OCR</span>
              </button>
            </div>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-100 flex flex-col overflow-hidden animate-in fade-in duration-150">
      {/* Main Areas (Split / Responsive Layout) */}
      <main className="flex-1 overflow-hidden p-2 sm:p-3 bg-slate-100/70">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 h-full overflow-y-auto lg:overflow-hidden">
          {/* LEFT AREA: DOCUMENT VIEWER (50% desktop split so right comparison panel stays wide & legible) */}
          <div
            className={
              isTableFullWidth
                ? "hidden"
                : "lg:col-span-6 xl:col-span-6 h-[500px] lg:h-full flex flex-col min-h-0"
            }
          >
            <ViewerErrorBoundary resetKey={`${batchId}-${currentDocCode}`}>
              <DocumentViewer
                pibDoc={batchModel.pib}
                supportingDocs={batchModel.supporting}
                currentDocCode={currentDocCode}
                onSelectDocCode={handleSelectDocCode}
                fields={allFields}
                activeFieldId={activeFieldId}
                onSelectField={setActiveFieldId}
                targetPage={viewerTargetPage}
                onBack={onClose}
                latestReportByDetailId={latestReportByDetailId}
                onFlagDocument={handleOpenReportFromViewer}
                className="h-full"
              />
            </ViewerErrorBoundary>
          </div>

          {/* RIGHT AREA: COMPARISON PANEL (50% desktop split) */}
          <div
            className={
              isTableFullWidth
                ? "lg:col-span-12 xl:col-span-12 h-[600px] lg:h-full flex flex-col min-h-0"
                : "lg:col-span-6 xl:col-span-6 h-[600px] lg:h-full flex flex-col min-h-0"
            }
          >
            <ComparisonPanel
              batchId={batchId}
              pibDoc={batchModel.pib}
              groups={comparisonGroups}
              stage1Rows={stage1Rows}
              stage1TableRows={stage1TableRows}
              stage1ItemRows={stage1ItemRows}
              stage1BlSummaryRows={stage1BlSummaryRows}
              isTableFullWidth={isTableFullWidth}
              onTableFullWidthChange={setIsTableFullWidth}
              stage1Kuncian={stage1Kuncian}
              equivalencyGroups={equivalencyGroups}
              onSelectKuncianSource={handleSelectKuncianSource}
              updatingKuncianKey={updatingKuncianKey}
              isStage1Mode={isStage1Mode}
              currentLoadedDoc={currentLoadedDoc}
              activeDocCode={activeTabCode}
              onSelectDocCode={handleSelectDocCode}
              activeFieldId={activeFieldId}
              onSelectField={(fieldId, docCode) => {
                setActiveFieldId(fieldId);
                if (docCode && currentDocCode.toUpperCase() !== docCode.toUpperCase()) {
                  setCurrentDocCode(docCode);
                }
              }}
              onLoadPibInViewer={handleLoadPibInViewer}
              onLoadSupportingInViewer={handleLoadSupportingInViewer}
              onNavigateToDoc={handleNavigateToDoc}
              onFieldUpdated={handleFieldUpdated}
              onManualMatchToggled={handleManualMatchToggled}
              onAddManualNote={handleAddManualNote}
              onEditManualNote={handleEditManualNote}
              onDeleteManualNote={handleDeleteManualNote}
              onManageDocuments={isDetailReadOnly ? undefined : () => setDocsModalOpen(true)}
              onRefreshDetail={handleRefreshInPlace}
              isRefreshingDetail={isRefreshingInPlace}
              onNotify={(msg, type) => showToast(msg, type || "info")}
              batchChangeLogs={batchChangeLogs}
              vendorReports={vendorReports}
              latestReportByDetailId={latestReportByDetailId}
              onOpenVendorReport={({ detailId, docCode, items, defaultMode }) => {
                const s1 = normalizeStage1DocCode(docCode);
                setReportModalTarget({
                  detailId,
                  docCode: s1 || docCode,
                  docLabel: (s1 && STAGE1_DOC_LABELS[s1]) || docCode,
                  initialItems: items,
                  defaultMode: defaultMode || "single",
                });
              }}
              onRetryVendorReport={handleRetryVendorReportFromLog}
              retryingReportId={retryingReportId}
              workflowStatus={workflowStatus}
              isReadOnly={isDetailReadOnly}
              className="h-full"
              footer={
                <div className="flex items-center justify-between w-full gap-3 flex-wrap">
                  <div className="flex items-center gap-2 min-w-0">
                    {isBatchExported ? (
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium text-sky-800 bg-sky-50 border border-sky-200">
                        <Archive className="w-3.5 h-3.5 text-sky-600" />
                        <span>
                          Status: Exported (Arsip Read-only)
                          {rawBatch?.approvedBy?.name ? ` • ${rawBatch.approvedBy.name}` : ""}
                        </span>
                      </span>
                    ) : isBatchApproved ? (
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200">
                        <Check className="w-3.5 h-3.5 text-emerald-600 stroke-[2.5]" />
                        <span>
                          Status: Approved
                          {rawBatch?.approvedBy?.name ? ` (${rawBatch.approvedBy.name})` : ""}
                        </span>
                      </span>
                    ) : totalBatchMismatchRemaining > 0 ? (
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700">
                          <span className="w-2 h-2 rounded-full bg-amber-500 shrink-0" />
                          <span>{totalBatchMismatchRemaining} mismatch</span>
                        </span>
                        {isStage1Mode && missingMismatchKuncianCount > 0 && (
                          <span
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-amber-50 text-amber-800 border border-amber-200"
                            title={`Pilih Patokan Kuncian pada ${missingMismatchKuncianCount} field Header yang Mismatch sebelum Approve`}
                          >
                            {missingMismatchKuncianCount} Kuncian Mismatch belum dipilih
                          </span>
                        )}
                      </div>
                    ) : totalBatchFields > 0 ? (
                      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
                        <Check className="w-3.5 h-3.5 text-emerald-600 stroke-[2.5]" />
                        <span>Semua tervalidasi ({totalBatchFields})</span>
                      </span>
                    ) : null}
                  </div>

                  <div className="flex items-center gap-2 shrink-0 ml-auto">
                    {!isDetailReadOnly && (
                      <button
                        type="button"
                        onClick={handleApproveActiveDoc}
                        disabled={isBulkApproving || isApproving || isAllDocMatched}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg transition-all ${
                          isAllDocMatched
                            ? "bg-slate-50 text-slate-400 border border-slate-200 opacity-60 cursor-not-allowed"
                            : "bg-emerald-50 hover:bg-emerald-100/90 active:bg-emerald-200 text-emerald-800 border border-emerald-300 hover:border-emerald-400 cursor-pointer shadow-2xs"
                        }`}
                        title={
                          isAllDocMatched
                            ? `Tidak ada field mismatch pada tab ${activeDocTitle}`
                            : `Menyetujui ${pendingCount} field mismatch pada tab ${activeDocTitle}`
                        }
                      >
                        {isBulkApproving ? (
                          <>
                            <RefreshCw className="w-3.5 h-3.5 animate-spin text-emerald-700" />
                            <span>Menyetujui...</span>
                          </>
                        ) : isAllDocMatched ? (
                          <>
                            <Check className="w-3.5 h-3.5 stroke-[2] text-slate-400" />
                            <span>{activeDocTitle} Cocok</span>
                          </>
                        ) : (
                          <>
                            <CheckCheck className="w-3.5 h-3.5 stroke-[2.2] text-emerald-600" />
                            <span>Setujui {activeDocTitle}</span>
                            <span className="ml-0.5 px-1.5 py-0.2 text-[10.5px] font-mono font-bold rounded-full bg-emerald-200/70 text-emerald-900 border border-emerald-300/60">
                              {pendingCount}
                            </span>
                          </>
                        )}
                      </button>
                    )}

                    {isBatchExported ? (
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-lg text-sky-800 bg-sky-50 border border-sky-200">
                          <Archive className="w-3.5 h-3.5 text-sky-600" />
                          <span>Exported</span>
                        </span>
                        {rollbackEligibility.canRevertToApproved && (
                          <button
                            type="button"
                            onClick={() => {
                              setRollbackNote("");
                              setRollbackModalTarget("APPROVED");
                            }}
                            disabled={isRollingBack}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 hover:text-slate-900 transition-colors cursor-pointer shadow-2xs disabled:opacity-50"
                            title="Kembalikan ke antrean Approved untuk export ulang"
                          >
                            <RotateCcw className="w-3.5 h-3.5 text-slate-500" />
                            <span>Ke Approved</span>
                          </button>
                        )}
                        {rollbackEligibility.canRevertToUser && (
                          <button
                            type="button"
                            onClick={() => {
                              setRollbackNote("");
                              setRollbackModalTarget("USER");
                            }}
                            disabled={isRollingBack}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 hover:text-slate-900 transition-colors cursor-pointer shadow-2xs disabled:opacity-50"
                            title={`Kembalikan ke workspace ${batchOwnerLabel} (Pending Validation)`}
                          >
                            <Undo2 className="w-3.5 h-3.5 text-slate-500" />
                            <span>Ke User</span>
                          </button>
                        )}
                      </div>
                    ) : isBatchApproved ? (
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-lg text-emerald-800 bg-emerald-50 border border-emerald-200">
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                          <span>Approved</span>
                        </span>
                        {rollbackEligibility.canRevertToUser && (
                          <button
                            type="button"
                            onClick={() => {
                              setRollbackNote("");
                              setRollbackModalTarget("USER");
                            }}
                            disabled={isRollingBack}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 hover:text-slate-900 transition-colors cursor-pointer shadow-2xs disabled:opacity-50"
                            title={`Kembalikan ke workspace ${batchOwnerLabel} (Pending Validation)`}
                          >
                            <Undo2 className="w-3.5 h-3.5 text-slate-500" />
                            <span>Kembalikan ke User</span>
                          </button>
                        )}
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={handleApproveBatch}
                        disabled={!canApproveBatch || isApproving || isBulkApproving}
                        className={`inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold rounded-lg transition-all shadow-2xs ${
                          canApproveBatch
                            ? "text-white bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 cursor-pointer hover:shadow-xs shadow-emerald-600/20"
                            : "bg-slate-200 text-slate-400 border border-slate-200 cursor-not-allowed"
                        }`}
                        title={
                          isStage1Mode && missingMismatchKuncianCount > 0
                            ? `Pilih Patokan Kuncian pada ${missingMismatchKuncianCount} field Mismatch terlebih dahulu sebelum Approve`
                            : !canApproveBatch
                            ? "Belum ada komponen pencocokan yang siap di-Approve"
                            : totalBatchMismatchRemaining > 0
                            ? `Approve dokumen (${totalBatchMismatchRemaining} field mismatch akan tetap tercatat apa adanya)`
                            : "Approve seluruh dokumen dan pindahkan ke tabel All Data"
                        }
                      >
                        {isApproving ? (
                          <>
                            <RefreshCw className="w-3.5 h-3.5 animate-spin text-white" />
                            <span>Menyimpan...</span>
                          </>
                        ) : (
                          <>
                            <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                            <span>{isStage1Mode ? "Approve & Kunci Stage 1" : "Approve"}</span>
                          </>
                        )}
                      </button>
                    )}
                  </div>
                </div>
              }
            />
          </div>
        </div>
      </main>

      {/* Manage / Add / Replace Documents Modal */}
      <BatchDocumentsModal
        batchId={batchId}
        isOpen={docsModalOpen}
        onClose={() => setDocsModalOpen(false)}
        onDocumentsChanged={(_id, newStatus) => {
          onStatusUpdate?.(batchId, newStatus || "PROSES");
          void Promise.all([loadBatch(true), loadVendorReports()]);
        }}
        onReturnToTable={() => {
          setDocsModalOpen(false);
          onClose();
        }}
      />

      {/* Confirm Approve with Remaining Source Mismatches */}
      <ConfirmDialog
        isOpen={approveConfirmOpen}
        onClose={() => {
          if (!isApproving) setApproveConfirmOpen(false);
        }}
        onConfirm={() => {
          void executeApproveBatch();
        }}
        title="Approve Dokumen dengan Mismatch?"
        description={
          <>
            Masih terdapat{" "}
            <strong className="text-slate-900">
              {totalBatchMismatchRemaining} field mismatch
            </strong>{" "}
            yang belum disamakan. Status field tersebut akan tetap tercatat sebagai{" "}
            <strong>Mismatch</strong> di All Data dan Excel{isStage1Mode ? ", serta Data Kuncian Stage 1 akan disimpan sebagai acuan Stage 3" : ""}. Yakin tetap Approve?
          </>
        }
        confirmText="Tetap Approve"
        cancelText="Batal"
        variant="warning"
        isLoading={isApproving}
      />

      {/* Confirm Rollback Status (Exported -> Approved / Approved -> User Pending Validation) */}
      <ConfirmDialog
        isOpen={Boolean(rollbackModalTarget)}
        onClose={() => {
          if (!isRollingBack) {
            setRollbackModalTarget(null);
            setRollbackNote("");
          }
        }}
        onConfirm={() => {
          void executeRollbackBatch();
        }}
        title={
          rollbackModalTarget === "APPROVED"
            ? "Kembalikan ke Status Approved?"
            : "Kembalikan ke Workspace User?"
        }
        description={
          <div className="space-y-2.5">
            <p>
              {rollbackModalTarget === "APPROVED" ? (
                <>
                  Batch <strong className="text-slate-900">#{batchId}</strong> akan
                  dikembalikan dari arsip <strong>Exported</strong> ke antrean{" "}
                  <strong>Approved</strong> untuk di-export ulang.
                </>
              ) : (
                <>
                  Batch <strong className="text-slate-900">#{batchId}</strong> akan
                  dikembalikan ke status <strong>Pending Validation</strong> pada workspace{" "}
                  <strong className="text-slate-900">{batchOwnerLabel}</strong> agar dapat
                  diedit atau divalidasi ulang.
                </>
              )}
            </p>
            <input
              type="text"
              value={rollbackNote}
              onChange={(e) => setRollbackNote(e.target.value)}
              placeholder="Alasan / catatan pengembalian (opsional)"
              className="w-full px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-slate-900 focus:bg-white"
            />
          </div>
        }
        confirmText={
          rollbackModalTarget === "APPROVED"
            ? "Kembalikan ke Approved"
            : "Kembalikan ke User"
        }
        cancelText="Batal"
        variant="info"
        isLoading={isRollingBack}
      />

      {/* Non-blocking Top-Right Light Toast & OCR Refresh Notifications */}
      <VendorReportModal
        isOpen={Boolean(reportModalTarget)}
        batchId={batchId}
        detailId={reportModalTarget?.detailId ?? null}
        docLabel={reportModalTarget?.docLabel}
        initialItems={reportModalTarget?.initialItems ?? []}
        availableItems={
          reportModalTarget && isStage1Mode
            ? buildAllDocCandidateItems({
                docCode: (normalizeStage1DocCode(reportModalTarget.docCode) ||
                  "Invoice") as Stage1DocCode,
                stage1Rows,
                stage1ItemRows,
                stage1BlSummaryRows,
                stage1Kuncian,
              })
            : []
        }
        stageDocuments={stage1ReportDocuments}
        defaultMode={reportModalTarget?.defaultMode ?? "single"}
        onClose={() => setReportModalTarget(null)}
        onReportSuccess={() => {
          void Promise.all([loadVendorReports(), loadBatch(true)]);
        }}
        onNotify={(msg, type) => showToast(msg, type || "info")}
      />

      <ToastNotification
        items={[ocrBannerItem, toast]}
        onClose={(id) => {
          if (id === OCR_NOTICE_TOAST_ID) {
            if (readyOcrUpdate) {
              setReadyOcrUpdate(null);
            } else {
              setDismissedPendingSig(pendingSignature);
            }
            return;
          }
          dismissToast();
        }}
      />
    </div>
  );
}
