"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  FileText,
  Files,
  Flag,
  Layers,
  Loader2,
  Mail,
  Plus,
  RotateCcw,
  Send,
  Square,
  Trash2,
  X,
} from "lucide-react";
import {
  DOC_CODE_LABELS,
  MAX_USER_NOTE_LENGTH,
  normalizeEmail,
  type DocCode,
} from "~/lib/vendorReportConstants";
import {
  buildStageVendorReportEmail,
  buildVendorReportEmail,
  type ReportedItemInput,
} from "~/lib/vendorReportTemplates";
import type {
  ReportDocumentOption,
  VendorReportRecord,
} from "~/lib/vendorReportUiHelpers";

interface ResolutionData {
  detailId?: number;
  status: string;
  error?: string;
  reason?: string;
  docCode?: DocCode | null;
  docNumber?: string;
  attachmentFileName?: string;
  ocrFieldName?: string;
  ocrFieldValue?: string;
  inheritedFromDocCode?: DocCode | null;
  vendor?: {
    id: string;
    name: string;
    matchedBy: "ocr" | "manual";
    matchedAlias?: string;
  };
  contact?: {
    id: string;
    docCode: DocCode;
    email: string;
    ccEmails: string[];
    picName: string | null;
  };
}

interface ActiveVendorOption {
  id: string;
  name: string;
  contacts: Array<{ docCode: string; email: string; ccEmails: string[]; picName?: string | null }>;
}

interface ChecklistItem extends ReportedItemInput {
  id: string;
  checked: boolean;
  isCustom?: boolean;
}

type WizardStep = 1 | 2 | 3;
type ReportMode = "single" | "stage1";

const ITEMS_PER_PAGE = 5;

export interface VendorReportModalProps {
  isOpen: boolean;
  batchId: string;
  detailId: number | null;
  docLabel?: string;
  initialItems: ReportedItemInput[];
  /** All comparison/Kuncian items available on this document (read-only written & expected). */
  availableItems?: ReportedItemInput[];
  /** Stage 1 documents available in this batch so user can report 1 file or Stage 1 (up to 3 files). */
  stageDocuments?: ReportDocumentOption[];
  /** Initial report mode when opening the modal. */
  defaultMode?: ReportMode;
  onClose: () => void;
  onReportSuccess: (report: VendorReportRecord) => void;
  onNotify?: (message: string, type?: "success" | "info" | "warning" | "error") => void;
}

function toChecklist(items: ReportedItemInput[], prefix: string): ChecklistItem[] {
  return items.map((item, idx) => ({
    ...item,
    id: `${prefix}-${idx}-${item.field}`,
    checked: true,
    isCustom: false,
  }));
}

export default function VendorReportModal({
  isOpen,
  batchId,
  detailId,
  docLabel,
  initialItems,
  availableItems = [],
  stageDocuments = [],
  defaultMode = "single",
  onClose,
  onReportSuccess,
  onNotify,
}: VendorReportModalProps) {
  const [step, setStep] = useState<WizardStep>(1);
  const [mode, setMode] = useState<ReportMode>("single");

  const [singleTargetId, setSingleTargetId] = useState<number | null>(detailId);
  const [enabledByDetailId, setEnabledByDetailId] = useState<Record<number, boolean>>({});
  const [checklistsByDetailId, setChecklistsByDetailId] = useState<Record<number, ChecklistItem[]>>(
    {}
  );

  // Step 2 UI controls: per-doc tab & item pagination
  const [activeDocDetailId, setActiveDocDetailId] = useState<number | null>(detailId);
  const [itemPageByDetailId, setItemPageByDetailId] = useState<Record<number, number>>({});
  const [addingCustom, setAddingCustom] = useState(false);
  const [selectedAddFieldIdx, setSelectedAddFieldIdx] = useState<string>("");

  const [loadingResolution, setLoadingResolution] = useState(false);
  const [resolutionsByDetailId, setResolutionsByDetailId] = useState<
    Record<number, ResolutionData>
  >({});
  const [activeVendors, setActiveVendors] = useState<ActiveVendorOption[]>([]);
  const [manualVendorId, setManualVendorId] = useState<string>("");

  const [userNote, setUserNote] = useState<string>("");
  const [lang, setLang] = useState<"id" | "en">("id");

  const [sending, setSending] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [failedReportId, setFailedReportId] = useState<string | null>(null);

  const hasStageDocs = stageDocuments.length > 0;

  const allManagedDetailIds = useMemo(() => {
    const ids = stageDocuments.map((d) => d.detailId).filter((id) => id > 0);
    if (detailId && detailId > 0 && !ids.includes(detailId)) {
      ids.unshift(detailId);
    }
    return ids;
  }, [stageDocuments, detailId]);

  const loadResolutions = useCallback(
    async (chosenVendorId?: string) => {
      if (!isOpen || !batchId || allManagedDetailIds.length === 0) return;
      setLoadingResolution(true);
      setSubmitError(null);
      try {
        const qs = new URLSearchParams({
          resolve: "1",
          detailIds: allManagedDetailIds.join(","),
        });
        if (detailId && detailId > 0) {
          qs.set("detailId", String(detailId));
        }
        if (chosenVendorId) {
          qs.set("manualVendorId", chosenVendorId);
        }
        const res = await fetch(
          `/api/batches/${encodeURIComponent(batchId)}/vendor-reports?${qs.toString()}`
        );
        const data = await res.json();
        const nextMap: Record<number, ResolutionData> = {};
        if (data?.resolutions && typeof data.resolutions === "object") {
          for (const [k, v] of Object.entries(data.resolutions as Record<string, ResolutionData>)) {
            const numId = Number(k);
            if (numId > 0 && v) {
              nextMap[numId] = v;
            }
          }
        }
        if (data?.resolution && detailId && detailId > 0 && !nextMap[detailId]) {
          nextMap[detailId] = data.resolution as ResolutionData;
        }
        if (!res.ok && Object.keys(nextMap).length === 0 && detailId) {
          nextMap[detailId] = {
            detailId,
            status: "error",
            error: data?.error || "Gagal memverifikasi vendor dokumen.",
          };
        }
        setResolutionsByDetailId(nextMap);
      } catch {
        if (detailId) {
          setResolutionsByDetailId({
            [detailId]: {
              detailId,
              status: "error",
              error: "Gagal menghubungi server untuk resolve vendor.",
            },
          });
        }
      } finally {
        setLoadingResolution(false);
      }
    },
    [isOpen, batchId, allManagedDetailIds, detailId]
  );

  // Initialize state whenever modal opens
  useEffect(() => {
    if (!isOpen || !detailId) return;

    const initialMode: ReportMode =
      defaultMode === "stage1" && stageDocuments.length > 0 ? "stage1" : "single";

    setStep(1);
    setMode(initialMode);
    setSingleTargetId(detailId);

    const nextEnabled: Record<number, boolean> = {};
    const nextChecklists: Record<number, ChecklistItem[]> = {};
    const nextPages: Record<number, number> = {};

    for (const sDoc of stageDocuments) {
      const isPrimaryClicked = sDoc.detailId === detailId;
      const itemsForDoc = isPrimaryClicked && initialItems.length > 0 ? initialItems : sDoc.mismatchItems;
      nextChecklists[sDoc.detailId] = toChecklist(itemsForDoc, `doc-${sDoc.detailId}`);
      nextEnabled[sDoc.detailId] = sDoc.mismatchItems.length > 0;
      nextPages[sDoc.detailId] = 1;
    }

    // Fallback if detailId wasn't in stageDocuments (e.g. legacy non-Stage-1 doc)
    if (!nextChecklists[detailId]) {
      nextChecklists[detailId] = toChecklist(initialItems, `doc-${detailId}`);
      nextEnabled[detailId] = true;
      nextPages[detailId] = 1;
    }

    // Ensure if Stage 1 has 0 mismatched docs overall, at least the clicked primary doc stays checked
    if (
      stageDocuments.length > 0 &&
      !stageDocuments.some((d) => nextEnabled[d.detailId]) &&
      detailId
    ) {
      nextEnabled[detailId] = true;
    }

    setEnabledByDetailId(nextEnabled);
    setChecklistsByDetailId(nextChecklists);
    setItemPageByDetailId(nextPages);

    const firstStageEnabled =
      initialMode === "stage1"
        ? stageDocuments.find((d) => nextEnabled[d.detailId])?.detailId ?? detailId
        : detailId;
    setActiveDocDetailId(firstStageEnabled);

    setUserNote("");
    setLang("id");
    setManualVendorId("");
    setAddingCustom(false);
    setSelectedAddFieldIdx("");
    setSubmitError(null);
    setFailedReportId(null);

    void loadResolutions();
    fetch("/api/vendors?activeOnly=true")
      .then((r) => r.json())
      .then((d) => {
        if (Array.isArray(d?.vendors)) {
          setActiveVendors(d.vendors);
        }
      })
      .catch(() => undefined);
  }, [isOpen, detailId, initialItems, stageDocuments, defaultMode, loadResolutions]);

  const activeTargetDocs = useMemo<ReportDocumentOption[]>(() => {
    if (mode === "stage1" && stageDocuments.length > 0) {
      return stageDocuments.filter((d) => Boolean(enabledByDetailId[d.detailId]));
    }
    const chosenId = singleTargetId ?? detailId;
    if (!chosenId) return [];
    const found = stageDocuments.find((d) => d.detailId === chosenId);
    if (found) return [found];

    const fallbackRes = resolutionsByDetailId[chosenId];
    const fallbackCode = (fallbackRes?.docCode || "INVOICE") as DocCode;
    return [
      {
        detailId: chosenId,
        docCode: fallbackCode === "PL" ? "PL" : fallbackCode === "BL" ? "BL" : "Invoice",
        normalizedDocCode: fallbackCode,
        docLabel: docLabel || DOC_CODE_LABELS[fallbackCode] || "Dokumen",
        fileName: fallbackRes?.attachmentFileName || "document.pdf",
        mismatchItems: initialItems,
        candidateItems: availableItems,
      },
    ];
  }, [
    mode,
    stageDocuments,
    enabledByDetailId,
    singleTargetId,
    detailId,
    resolutionsByDetailId,
    docLabel,
    initialItems,
    availableItems,
  ]);

  // Keep activeDocDetailId valid whenever checked docs change
  useEffect(() => {
    if (activeTargetDocs.length === 0) return;
    if (!activeTargetDocs.some((d) => d.detailId === activeDocDetailId)) {
      setActiveDocDetailId(activeTargetDocs[0]!.detailId);
    }
  }, [activeTargetDocs, activeDocDetailId]);

  const handleManualVendorChange = (nextVendorId: string) => {
    setManualVendorId(nextVendorId);
    setFailedReportId(null);
    setSubmitError(null);
    void loadResolutions(nextVendorId || undefined);
  };

  // Validate resolution consistency across all activeTargetDocs
  const resolutionSummary = useMemo(() => {
    if (activeTargetDocs.length === 0) {
      return {
        ready: false,
        needsManualVendor: false,
        error: "Pilih minimal 1 dokumen untuk dilaporkan.",
        primaryResolution: detailId ? resolutionsByDetailId[detailId] || null : null,
        mergedCc: [] as string[],
      };
    }

    const firstDoc = activeTargetDocs[0]!;
    const firstRes = resolutionsByDetailId[firstDoc.detailId] || null;
    const anyUnresolved = activeTargetDocs.some(
      (d) => resolutionsByDetailId[d.detailId]?.status === "vendor_unresolved"
    );

    const blockingRes = activeTargetDocs
      .map((d) => ({ doc: d, res: resolutionsByDetailId[d.detailId] }))
      .find(({ res }) => !res || res.status !== "ready" || !res.contact?.email);

    if (blockingRes) {
      return {
        ready: false,
        needsManualVendor:
          anyUnresolved || blockingRes.res?.status === "no_contact_for_doc_type",
        error: blockingRes.res?.error || null,
        primaryResolution: firstRes,
        mergedCc: [] as string[],
      };
    }

    const primaryVendorId = firstRes?.vendor?.id || "";
    const primaryEmail = normalizeEmail(firstRes?.contact?.email || "");
    const ccSet = new Set<string>();
    const mergedCc: string[] = [];

    for (const doc of activeTargetDocs) {
      const r = resolutionsByDetailId[doc.detailId]!;
      if (r.vendor?.id !== primaryVendorId) {
        return {
          ready: false,
          needsManualVendor: true,
          error: `Dokumen ${doc.docLabel} terdeteksi milik vendor berbeda ("${r.vendor?.name}" vs "${firstRes?.vendor?.name}"). Pilih vendor secara manual atau laporkan 1 per 1.`,
          primaryResolution: firstRes,
          mergedCc: [],
        };
      }
      if (normalizeEmail(r.contact?.email || "") !== primaryEmail) {
        return {
          ready: false,
          needsManualVendor: false,
          error: `Email kontak ${doc.docLabel} (${r.contact?.email}) berbeda dengan ${firstDoc.docLabel} (${firstRes?.contact?.email}). Samakan kontak di Manage System atau kirim 1 per 1.`,
          primaryResolution: firstRes,
          mergedCc: [],
        };
      }
      for (const cc of r.contact?.ccEmails || []) {
        const norm = normalizeEmail(cc);
        if (norm && !ccSet.has(norm)) {
          ccSet.add(norm);
          mergedCc.push(cc);
        }
      }
    }

    return {
      ready: Boolean(firstRes?.contact?.email),
      needsManualVendor: false,
      error: null,
      primaryResolution: firstRes,
      mergedCc,
    };
  }, [activeTargetDocs, resolutionsByDetailId, detailId]);

  const selectedItemsByDetailId = useMemo<Record<number, ReportedItemInput[]>>(() => {
    const out: Record<number, ReportedItemInput[]> = {};
    for (const doc of activeTargetDocs) {
      const list = checklistsByDetailId[doc.detailId] || [];
      out[doc.detailId] = list
        .filter((it) => it.checked)
        .map(({ field, written, expected }) => ({ field, written, expected }));
    }
    return out;
  }, [activeTargetDocs, checklistsByDetailId]);

  const totalSelectedItemCount = useMemo(
    () =>
      activeTargetDocs.reduce(
        (sum, d) => sum + (selectedItemsByDetailId[d.detailId]?.length || 0),
        0
      ),
    [activeTargetDocs, selectedItemsByDetailId]
  );

  const previewEmail = useMemo(() => {
    const primaryRes = resolutionSummary.primaryResolution;
    const docsPayload = activeTargetDocs.map((d) => {
      const r = resolutionsByDetailId[d.detailId];
      return {
        docCode: r?.docCode || d.normalizedDocCode,
        docNumber: r?.docNumber || "",
        attachmentFileName: r?.attachmentFileName || d.fileName || "document.pdf",
        reportedItems: selectedItemsByDetailId[d.detailId] || [],
      };
    });

    if (docsPayload.length <= 1) {
      const single = docsPayload[0] || {
        docCode: "INVOICE" as DocCode,
        docNumber: "",
        attachmentFileName: "document.pdf",
        reportedItems: [],
      };
      return buildVendorReportEmail({
        lang,
        docCode: single.docCode,
        docNumber: single.docNumber,
        attachmentFileName: single.attachmentFileName,
        vendorName: primaryRes?.vendor?.name || undefined,
        picName: primaryRes?.contact?.picName || null,
        reportedItems: single.reportedItems,
        userNote: userNote.trim() || null,
      });
    }

    return buildStageVendorReportEmail({
      lang,
      docs: docsPayload,
      vendorName: primaryRes?.vendor?.name || undefined,
      picName: primaryRes?.contact?.picName || null,
      userNote: userNote.trim() || null,
    });
  }, [
    resolutionSummary.primaryResolution,
    activeTargetDocs,
    resolutionsByDetailId,
    selectedItemsByDetailId,
    lang,
    userNote,
  ]);

  const activeStep2Doc = useMemo(
    () =>
      activeTargetDocs.find((d) => d.detailId === activeDocDetailId) ||
      activeTargetDocs[0] ||
      null,
    [activeTargetDocs, activeDocDetailId]
  );

  const activeChecklist = useMemo(
    () => (activeStep2Doc ? checklistsByDetailId[activeStep2Doc.detailId] || [] : []),
    [activeStep2Doc, checklistsByDetailId]
  );

  const activeDocCandidates = useMemo(() => {
    if (!activeStep2Doc) return [];
    const rawPool =
      activeStep2Doc.candidateItems.length > 0 ? activeStep2Doc.candidateItems : availableItems;
    const existingKeys = new Set(activeChecklist.map((c) => `${c.field}::${c.written}`));
    return rawPool.filter((it) => !existingKeys.has(`${it.field}::${it.written}`));
  }, [activeStep2Doc, availableItems, activeChecklist]);

  const totalItemPages = Math.max(1, Math.ceil(activeChecklist.length / ITEMS_PER_PAGE));
  const rawItemPage = activeStep2Doc ? itemPageByDetailId[activeStep2Doc.detailId] || 1 : 1;
  const currentItemPage = Math.min(Math.max(1, rawItemPage), totalItemPages);
  const pagedChecklist = useMemo(() => {
    const start = (currentItemPage - 1) * ITEMS_PER_PAGE;
    return activeChecklist.slice(start, start + ITEMS_PER_PAGE);
  }, [activeChecklist, currentItemPage]);

  const handleSetDocItemPage = (targetDetailId: number, page: number) => {
    setItemPageByDetailId((prev) => ({ ...prev, [targetDetailId]: page }));
  };

  const handleAddComparisonItem = () => {
    if (!activeStep2Doc) return;
    const idx = Number(selectedAddFieldIdx);
    if (!Number.isInteger(idx) || !activeDocCandidates[idx]) return;
    const chosen = activeDocCandidates[idx]!;
    setChecklistsByDetailId((prev) => {
      const current = prev[activeStep2Doc.detailId] || [];
      const next = [
        ...current,
        {
          id: `cmp-${Date.now()}-${chosen.field}`,
          field: chosen.field,
          written: chosen.written,
          expected: chosen.expected,
          checked: true,
          isCustom: true,
        },
      ];
      const lastPage = Math.max(1, Math.ceil(next.length / ITEMS_PER_PAGE));
      setItemPageByDetailId((p) => ({ ...p, [activeStep2Doc.detailId]: lastPage }));
      return { ...prev, [activeStep2Doc.detailId]: next };
    });
    setSelectedAddFieldIdx("");
    setAddingCustom(false);
  };

  const handleToggleAllItemsInActiveDoc = (checked: boolean) => {
    if (!activeStep2Doc) return;
    setChecklistsByDetailId((prev) => ({
      ...prev,
      [activeStep2Doc.detailId]: (prev[activeStep2Doc.detailId] || []).map((row) => ({
        ...row,
        checked,
      })),
    }));
  };

  const handleResetTemplate = () => {
    const nextChecklists: Record<number, ChecklistItem[]> = {};
    const nextPages: Record<number, number> = {};
    for (const sDoc of stageDocuments) {
      const isPrimaryClicked = sDoc.detailId === detailId;
      const itemsForDoc = isPrimaryClicked && initialItems.length > 0 ? initialItems : sDoc.mismatchItems;
      nextChecklists[sDoc.detailId] = toChecklist(itemsForDoc, `doc-${sDoc.detailId}`);
      nextPages[sDoc.detailId] = 1;
    }
    if (detailId && !nextChecklists[detailId]) {
      nextChecklists[detailId] = toChecklist(initialItems, `doc-${detailId}`);
      nextPages[detailId] = 1;
    }
    setChecklistsByDetailId(nextChecklists);
    setItemPageByDetailId(nextPages);
    setUserNote("");
    setFailedReportId(null);
    setSubmitError(null);
  };

  const handleSend = async () => {
    if (!resolutionSummary.ready || sending || activeTargetDocs.length === 0) return;
    setSending(true);
    setSubmitError(null);
    try {
      const isBundle = mode === "stage1" && activeTargetDocs.length > 1;
      const payload = isBundle
        ? {
            mode: "stage1",
            documents: activeTargetDocs.map((d) => ({
              detailId: d.detailId,
              reportedItems: selectedItemsByDetailId[d.detailId] || [],
            })),
            userNote: userNote.trim(),
            lang,
            ...(manualVendorId ? { manualVendorId } : {}),
          }
        : {
            mode: "single",
            detailId: activeTargetDocs[0]!.detailId,
            reportedItems: selectedItemsByDetailId[activeTargetDocs[0]!.detailId] || [],
            userNote: userNote.trim(),
            lang,
            ...(manualVendorId ? { manualVendorId } : {}),
          };

      const res = await fetch(`/api/batches/${encodeURIComponent(batchId)}/report-vendor`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        if (res.status === 502 && data?.report?.id) {
          setFailedReportId(String(data.report.id));
        }
        setSubmitError(data?.error || "Gagal mengirim email ke vendor.");
        return;
      }

      if (data?.report) {
        onReportSuccess(data.report as VendorReportRecord);
      }
      onNotify?.(
        `Report terkirim ke ${resolutionSummary.primaryResolution?.contact?.email || "vendor"} dengan ${activeTargetDocs.length} lampiran PDF asli.`,
        "success"
      );
      onClose();
    } catch {
      setSubmitError("Terjadi kesalahan jaringan saat mengirim report ke vendor.");
    } finally {
      setSending(false);
    }
  };

  const handleRetryFailed = async () => {
    if (!failedReportId || sending) return;
    setSending(true);
    setSubmitError(null);
    try {
      const res = await fetch(`/api/vendor-reports/${encodeURIComponent(failedReportId)}/retry`, {
        method: "POST",
      });
      const data = await res.json();
      if (!res.ok) {
        setSubmitError(data?.error || "Retry pengiriman email tetap gagal.");
        return;
      }
      if (data?.report) {
        onReportSuccess(data.report as VendorReportRecord);
      }
      onNotify?.("Retry report berhasil terkirim ke vendor.", "success");
      onClose();
    } catch {
      setSubmitError("Terjadi kesalahan jaringan saat mencoba mengirim ulang report.");
    } finally {
      setSending(false);
    }
  };

  if (!isOpen || !detailId) return null;

  const primaryRes = resolutionSummary.primaryResolution;
  const activeStep2DocIdx = activeTargetDocs.findIndex(
    (d) => d.detailId === activeStep2Doc?.detailId
  );

  const canGoStep2 = resolutionSummary.ready && !loadingResolution;

  return (
    <div
      className="fixed inset-0 z-[70] bg-slate-900/55 backdrop-blur-[1px] flex items-center justify-center p-4"
      onClick={() => {
        if (!sending) onClose();
      }}
    >
      <div
        className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-3xl max-h-[92vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-rose-50 border border-rose-200 flex items-center justify-center shrink-0">
              <Flag className="w-4 h-4 text-rose-600" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-slate-900 truncate">
                Report ke Vendor{" "}
                {mode === "stage1" && activeTargetDocs.length > 1
                  ? `(Stage 1 • ${activeTargetDocs.length} File)`
                  : activeTargetDocs[0]
                    ? `(${activeTargetDocs[0].docLabel})`
                    : docLabel
                      ? `(${docLabel})`
                      : ""}
              </h3>
              <p className="text-[11px] text-slate-500">
                Ikuti 3 langkah untuk memeriksa tujuan, daftar kesalahan, dan pratinjau email sebelum dikirim
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={sending}
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 3-Step Wizard Stepper */}
        <div className="px-5 py-2.5 border-b border-slate-100 bg-slate-50/70 flex items-center gap-2 text-[11px]">
          {[
            { num: 1 as WizardStep, title: "1. Mode & Tujuan" },
            {
              num: 2 as WizardStep,
              title: `2. Item & Catatan (${totalSelectedItemCount})`,
            },
            { num: 3 as WizardStep, title: "3. Pratinjau & Submit" },
          ].map((s, idx) => {
            const isCurrent = step === s.num;
            const isDone = step > s.num;
            const clickable = s.num === 1 || canGoStep2;
            return (
              <React.Fragment key={s.num}>
                <button
                  type="button"
                  disabled={!clickable || sending}
                  onClick={() => {
                    if (clickable) setStep(s.num);
                  }}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg font-semibold transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                    isCurrent
                      ? "bg-slate-900 text-white"
                      : isDone
                        ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                        : "bg-white text-slate-500 border border-slate-200"
                  }`}
                >
                  {isDone && <Check className="w-3 h-3" />}
                  <span>{s.title}</span>
                </button>
                {idx < 2 && <ChevronRight className="w-3.5 h-3.5 text-slate-300 shrink-0" />}
              </React.Fragment>
            );
          })}
        </div>

        {/* Step Content Area */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {step === 1 && (
            <>
              {/* Mode Selector: 1 File vs Stage 1 (3 File) */}
              {hasStageDocs && (
                <div className="space-y-2.5">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Pilih Cakupan Report
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={() => {
                        setMode("single");
                        setFailedReportId(null);
                        setSubmitError(null);
                        if (singleTargetId) setActiveDocDetailId(singleTargetId);
                      }}
                      className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                        mode === "single"
                          ? "border-slate-900 bg-slate-900/5 ring-1 ring-slate-900/15"
                          : "border-slate-200 bg-white hover:bg-slate-50"
                      }`}
                    >
                      <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
                        <FileText className="w-4 h-4 text-blue-600" />
                        <span>Report 1 File</span>
                      </div>
                      <p className="text-[11px] text-slate-500 mt-1">
                        Kirim koreksi dan lampiran PDF untuk satu dokumen saja.
                      </p>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setMode("stage1");
                        setFailedReportId(null);
                        setSubmitError(null);
                        const firstChecked = stageDocuments.find(
                          (d) => enabledByDetailId[d.detailId]
                        );
                        if (firstChecked) setActiveDocDetailId(firstChecked.detailId);
                      }}
                      className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                        mode === "stage1"
                          ? "border-slate-900 bg-slate-900/5 ring-1 ring-slate-900/15"
                          : "border-slate-200 bg-white hover:bg-slate-50"
                      }`}
                    >
                      <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
                        <Layers className="w-4 h-4 text-rose-600" />
                        <span>Report Stage 1 ({stageDocuments.length} File)</span>
                      </div>
                      <p className="text-[11px] text-slate-500 mt-1">
                        Gabungkan Invoice, Packing List &amp; B/L yang bermasalah ke 1 email vendor.
                      </p>
                    </button>
                  </div>

                  {/* Document Picker per Mode */}
                  {mode === "single" ? (
                    <div className="flex flex-wrap items-center gap-1.5 pt-1">
                      <span className="text-[11px] text-slate-500 mr-1">File target:</span>
                      {stageDocuments.map((sDoc) => {
                        const isSelected = singleTargetId === sDoc.detailId;
                        return (
                          <button
                            key={sDoc.detailId}
                            type="button"
                            onClick={() => {
                              setSingleTargetId(sDoc.detailId);
                              setActiveDocDetailId(sDoc.detailId);
                              setFailedReportId(null);
                              setSubmitError(null);
                            }}
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer transition-colors ${
                              isSelected
                                ? "bg-blue-600 text-white border-blue-600"
                                : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50"
                            }`}
                          >
                            <span>{sDoc.docLabel}</span>
                            <span
                              className={`px-1.5 py-0 rounded-full text-[10px] ${
                                isSelected
                                  ? "bg-white/20 text-white"
                                  : sDoc.mismatchItems.length > 0
                                    ? "bg-rose-50 text-rose-700"
                                    : "bg-slate-100 text-slate-500"
                              }`}
                            >
                              {sDoc.mismatchItems.length}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="rounded-xl border border-slate-200 divide-y divide-slate-100 overflow-hidden">
                      {stageDocuments.map((sDoc) => {
                        const isChecked = Boolean(enabledByDetailId[sDoc.detailId]);
                        const docRes = resolutionsByDetailId[sDoc.detailId];
                        const hasMismatch = sDoc.mismatchItems.length > 0;
                        const docMissingContact =
                          isChecked &&
                          docRes &&
                          docRes.status !== "ready";
                        return (
                          <div
                            key={sDoc.detailId}
                            onClick={() => {
                              setEnabledByDetailId((prev) => ({
                                ...prev,
                                [sDoc.detailId]: !prev[sDoc.detailId],
                              }));
                              setFailedReportId(null);
                              setSubmitError(null);
                            }}
                            className={`px-3.5 py-2.5 flex items-center justify-between gap-3 cursor-pointer transition-colors ${
                              isChecked ? "bg-white hover:bg-slate-50/70" : "bg-slate-50/60 opacity-75 hover:opacity-100"
                            }`}
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <span className="text-blue-600 shrink-0">
                                {isChecked ? (
                                  <CheckSquare className="w-4 h-4" />
                                ) : (
                                  <Square className="w-4 h-4 text-slate-400" />
                                )}
                              </span>
                              <div className="min-w-0">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="text-xs font-bold text-slate-900">
                                    {sDoc.docLabel}
                                  </span>
                                  {hasMismatch ? (
                                    <span className="px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-rose-50 text-rose-700 border border-rose-200">
                                      {sDoc.mismatchItems.length} mismatch
                                    </span>
                                  ) : (
                                    <span className="px-1.5 py-0.5 rounded-full text-[10px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200">
                                      0 mismatch (opsional)
                                    </span>
                                  )}
                                  {docMissingContact && (
                                    <span className="px-1.5 py-0.5 rounded-full text-[10px] font-medium bg-amber-50 text-amber-700 border border-amber-200">
                                      Perlu cek kontak/vendor
                                    </span>
                                  )}
                                </div>
                                <div className="text-[11px] text-slate-500 truncate">
                                  Lampiran: {docRes?.attachmentFileName || sDoc.fileName}
                                  {docRes?.contact?.email ? ` • ${docRes.contact.email}` : ""}
                                </div>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* Confirmation Box (always rendered before Next/Send) */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Konfirmasi Pengiriman
                  </span>
                  {loadingResolution && (
                    <span className="inline-flex items-center gap-1 text-[11px] text-blue-600">
                      <Loader2 className="w-3 h-3 animate-spin" />
                      Mengecek tujuan...
                    </span>
                  )}
                </div>

                {loadingResolution && !primaryRes ? (
                  <div className="space-y-3 animate-pulse" aria-hidden="true">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="space-y-1.5">
                        <div className="h-3 w-20 rounded bg-slate-200/80" />
                        <div className="h-4 w-48 rounded bg-slate-200/80" />
                        <div className="h-3 w-32 rounded bg-slate-100" />
                      </div>
                      <div className="space-y-1.5">
                        <div className="h-3 w-28 rounded bg-slate-200/80" />
                        <div className="flex flex-wrap gap-1">
                          <div className="h-5 w-24 rounded-md bg-white border border-slate-200" />
                        </div>
                      </div>
                    </div>
                    <div className="pt-2 border-t border-slate-200/80 space-y-1.5">
                      <div className="h-3.5 w-52 rounded bg-slate-200/80" />
                      <div className="h-10 w-full rounded-lg bg-white border border-slate-200" />
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                      <div>
                        <div className="text-[11px] text-slate-500 font-medium">Kirim ke / To</div>
                        {primaryRes?.contact?.email ? (
                          <div className="mt-0.5 space-y-0.5">
                            <div className="font-semibold text-slate-900 inline-flex items-center gap-1.5 break-all">
                              <Mail className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                              {primaryRes.contact.email}
                            </div>
                            {resolutionSummary.mergedCc.length > 0 && (
                              <div className="text-[11px] text-slate-500 break-all">
                                CC: {resolutionSummary.mergedCc.join(", ")}
                              </div>
                            )}
                          </div>
                        ) : (
                          <div className="mt-0.5 text-rose-600 font-medium text-[11px]">
                            Belum ada email tujuan valid
                          </div>
                        )}
                      </div>

                      <div>
                        <div className="text-[11px] text-slate-500 font-medium">
                          Lampiran / Attachment ({activeTargetDocs.length} file)
                        </div>
                        <div className="mt-1 flex flex-wrap gap-1">
                          {activeTargetDocs.length === 0 ? (
                            <span className="text-[11px] text-slate-400">-</span>
                          ) : (
                            activeTargetDocs.map((d) => (
                              <span
                                key={d.detailId}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white border border-slate-200 text-[11px] font-semibold text-slate-800"
                              >
                                <FileText className="w-3 h-3 text-blue-600 shrink-0" />
                                {resolutionsByDetailId[d.detailId]?.attachmentFileName || d.fileName}
                              </span>
                            ))
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="pt-2 border-t border-slate-200/80 text-xs space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <span className="text-[11px] text-slate-500 font-medium">
                            Vendor terdeteksi dari:{" "}
                          </span>
                          {primaryRes?.vendor?.matchedBy === "ocr" ? (
                            <span className="font-semibold text-slate-900">
                              {primaryRes.vendor.name}{" "}
                              <span className="text-[11px] font-normal text-slate-500">
                                ({primaryRes.ocrFieldName}
                                {primaryRes.inheritedFromDocCode === "INVOICE"
                                  ? " pada Invoice"
                                  : ""}
                                )
                              </span>
                            </span>
                          ) : primaryRes?.vendor?.matchedBy === "manual" ? (
                            <span className="font-semibold text-blue-700">
                              {primaryRes.vendor.name} (Manual)
                            </span>
                          ) : (
                            <span className="font-semibold text-amber-700">
                              Pilih manual ({primaryRes?.ocrFieldName || "Identitas_Penjual"})
                            </span>
                          )}
                        </div>
                      </div>

                      {primaryRes?.ocrFieldValue && (
                        <div className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 text-[11px] text-slate-600 font-mono whitespace-pre-wrap max-h-16 overflow-y-auto">
                          {primaryRes.ocrFieldValue}
                        </div>
                      )}

                      {(resolutionSummary.needsManualVendor || manualVendorId) && (
                        <div className="space-y-1.5">
                          <label className="text-[11px] font-semibold text-slate-700 block">
                            Pilih Vendor Manual (Vendor Aktif)
                          </label>
                          <select
                            value={manualVendorId}
                            onChange={(e) => handleManualVendorChange(e.target.value)}
                            className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded-lg text-xs text-slate-800 focus:outline-none focus:border-blue-600"
                          >
                            <option value="">-- Pilih vendor aktif --</option>
                            {activeVendors.map((v) => {
                              const primaryEmail =
                                v.contacts.find((c) => c.docCode === "INVOICE")?.email ||
                                v.contacts[0]?.email;
                              return (
                                <option key={v.id} value={v.id}>
                                  {v.name} ({primaryEmail || "tanpa kontak"})
                                </option>
                              );
                            })}
                          </select>
                        </div>
                      )}

                      {resolutionSummary.error && (
                        <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-start gap-2">
                          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                          <span>{resolutionSummary.error}</span>
                        </div>
                      )}
                    </div>
                  </>
                )}
              </div>
            </>
          )}

          {step === 2 && activeStep2Doc && (
            <>
              {/* Document Sub-Navigation when Stage 1 has multiple checked documents */}
              {activeTargetDocs.length > 1 && (
                <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-2.5 flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {activeTargetDocs.map((d, idx) => {
                      const isCurrent = d.detailId === activeStep2Doc.detailId;
                      const count = selectedItemsByDetailId[d.detailId]?.length || 0;
                      return (
                        <button
                          key={d.detailId}
                          type="button"
                          onClick={() => {
                            setActiveDocDetailId(d.detailId);
                            setAddingCustom(false);
                            setSelectedAddFieldIdx("");
                          }}
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer transition-colors ${
                            isCurrent
                              ? "bg-slate-900 text-white border-slate-900"
                              : "bg-white text-slate-700 border-slate-200 hover:bg-slate-100"
                          }`}
                        >
                          <span>
                            {idx + 1}. {d.docLabel}
                          </span>
                          <span
                            className={`px-1.5 py-0 rounded-full text-[10px] ${
                              isCurrent ? "bg-white/20 text-white" : "bg-slate-100 text-slate-600"
                            }`}
                          >
                            {count}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={activeStep2DocIdx <= 0}
                      onClick={() => {
                        const prevDoc = activeTargetDocs[activeStep2DocIdx - 1];
                        if (prevDoc) setActiveDocDetailId(prevDoc.detailId);
                      }}
                      className="inline-flex items-center gap-0.5 px-2 py-1 rounded-lg text-[11px] font-medium bg-white border border-slate-200 text-slate-700 disabled:opacity-40 cursor-pointer"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                      <span>Dokumen Prev</span>
                    </button>
                    <button
                      type="button"
                      disabled={activeStep2DocIdx >= activeTargetDocs.length - 1}
                      onClick={() => {
                        const nextDoc = activeTargetDocs[activeStep2DocIdx + 1];
                        if (nextDoc) setActiveDocDetailId(nextDoc.detailId);
                      }}
                      className="inline-flex items-center gap-0.5 px-2 py-1 rounded-lg text-[11px] font-medium bg-white border border-slate-200 text-slate-700 disabled:opacity-40 cursor-pointer"
                    >
                      <span>Dokumen Next</span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}

              {/* Checklist Header & Actions */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div>
                    <span className="text-xs font-bold text-slate-900 block">
                      Checklist Item — {activeStep2Doc.docLabel} ({selectedItemsByDetailId[activeStep2Doc.detailId]?.length || 0} dari {activeChecklist.length} dipilih)
                    </span>
                    <span className="text-[10.5px] text-slate-400">
                      Nilai Tertulis &amp; Seharusnya bersumber dari pembanding/Kuncian (tidak dapat diubah manual).
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {activeChecklist.length > 0 && (
                      <>
                        <button
                          type="button"
                          onClick={() => handleToggleAllItemsInActiveDoc(true)}
                          className="px-2 py-1 rounded-lg text-[10.5px] font-medium bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
                        >
                          Pilih Semua
                        </button>
                        <button
                          type="button"
                          onClick={() => handleToggleAllItemsInActiveDoc(false)}
                          className="px-2 py-1 rounded-lg text-[10.5px] font-medium bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
                        >
                          Batal Semua
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => setAddingCustom((prev) => !prev)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 cursor-pointer shrink-0"
                    >
                      <Plus className="w-3 h-3" />
                      Tambah Item
                    </button>
                  </div>
                </div>

                {addingCustom && (
                  <div className="rounded-xl border border-blue-200 bg-blue-50/50 p-3 space-y-2">
                    {activeDocCandidates.length === 0 ? (
                      <p className="text-[11px] text-slate-600">
                        Seluruh field/baris dokumen ini sudah masuk dalam daftar. Gunakan <strong>Catatan Tambahan</strong> di bawah untuk detail lainnya.
                      </p>
                    ) : (
                      <>
                        <select
                          value={selectedAddFieldIdx}
                          onChange={(e) => setSelectedAddFieldIdx(e.target.value)}
                          className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-xs text-slate-800"
                        >
                          <option value="">-- Pilih field / baris dokumen untuk ditambahkan --</option>
                          {activeDocCandidates.map((it, idx) => (
                            <option key={`${it.field}-${idx}`} value={String(idx)}>
                              {it.field} | Tertulis: {it.written} | Acuan: {it.expected}
                            </option>
                          ))}
                        </select>
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setAddingCustom(false)}
                            className="px-2.5 py-1 text-[11px] text-slate-600 hover:text-slate-900 cursor-pointer"
                          >
                            Tutup
                          </button>
                          <button
                            type="button"
                            onClick={handleAddComparisonItem}
                            disabled={selectedAddFieldIdx === ""}
                            className="px-3 py-1 rounded-lg text-[11px] font-semibold bg-blue-600 text-white disabled:opacity-50 cursor-pointer"
                          >
                            Tambahkan ke Checklist
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                )}

                {/* Paginated Item Cards (5 per page so nothing crowds into 1 tiny card) */}
                {activeChecklist.length === 0 ? (
                  <div className="p-4 rounded-xl border border-dashed border-slate-200 text-xs text-slate-500 text-center bg-slate-50/50">
                    Tidak ada mismatch otomatis pada dokumen {activeStep2Doc.docLabel}. Anda dapat menambahkan item via tombol <strong>+ Tambah Item</strong> atau menulis penjelasan pada kolom catatan di bawah.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {pagedChecklist.map((item) => (
                      <div
                        key={item.id}
                        onClick={() =>
                          setChecklistsByDetailId((prev) => ({
                            ...prev,
                            [activeStep2Doc.detailId]: (prev[activeStep2Doc.detailId] || []).map(
                              (row) => (row.id === item.id ? { ...row, checked: !row.checked } : row)
                            ),
                          }))
                        }
                        className={`p-3 rounded-xl border flex items-start gap-2.5 cursor-pointer text-xs transition-colors ${
                          item.checked
                            ? "border-slate-300 bg-white hover:bg-slate-50/70"
                            : "border-slate-200 bg-slate-50/60 opacity-65 hover:opacity-100"
                        }`}
                      >
                        <span className="mt-0.5 text-blue-600 shrink-0">
                          {item.checked ? (
                            <CheckSquare className="w-4 h-4" />
                          ) : (
                            <Square className="w-4 h-4 text-slate-400" />
                          )}
                        </span>
                        <div className="flex-1 min-w-0 space-y-1">
                          <div className="font-semibold text-slate-900">{item.field}</div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px]">
                            <div className="px-2 py-1 rounded-md bg-rose-50/80 border border-rose-200/70 text-rose-800 break-words">
                              <span className="font-semibold">Tertulis: </span>
                              <span className="font-mono">{item.written || "-"}</span>
                            </div>
                            <div className="px-2 py-1 rounded-md bg-emerald-50/80 border border-emerald-200/70 text-emerald-800 break-words">
                              <span className="font-semibold">Seharusnya: </span>
                              <span className="font-mono">{item.expected || "-"}</span>
                            </div>
                          </div>
                        </div>
                        {item.isCustom && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setChecklistsByDetailId((prev) => ({
                                ...prev,
                                [activeStep2Doc.detailId]: (
                                  prev[activeStep2Doc.detailId] || []
                                ).filter((r) => r.id !== item.id),
                              }));
                            }}
                            className="p-1 text-slate-400 hover:text-rose-600"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    ))}

                    {totalItemPages > 1 && (
                      <div className="flex items-center justify-between pt-1 text-[11px] text-slate-600">
                        <span>
                          Menampilkan {(currentItemPage - 1) * ITEMS_PER_PAGE + 1}&ndash;
                          {Math.min(currentItemPage * ITEMS_PER_PAGE, activeChecklist.length)} dari{" "}
                          {activeChecklist.length} item
                        </span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={currentItemPage <= 1}
                            onClick={() =>
                              handleSetDocItemPage(activeStep2Doc.detailId, currentItemPage - 1)
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 cursor-pointer font-medium"
                          >
                            <ChevronLeft className="w-3.5 h-3.5" />
                            <span>Prev</span>
                          </button>
                          <span className="px-2 font-semibold text-slate-800">
                            Hal {currentItemPage} / {totalItemPages}
                          </span>
                          <button
                            type="button"
                            disabled={currentItemPage >= totalItemPages}
                            onClick={() =>
                              handleSetDocItemPage(activeStep2Doc.detailId, currentItemPage + 1)
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 cursor-pointer font-medium"
                          >
                            <span>Next</span>
                            <ChevronRight className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Note Textarea */}
              <div className="space-y-1 pt-2 border-t border-slate-100">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-slate-800">
                    Catatan Tambahan untuk Vendor (Opsional)
                  </label>
                  <span className="text-[11px] text-slate-400">
                    {userNote.length}/{MAX_USER_NOTE_LENGTH}
                  </span>
                </div>
                <textarea
                  rows={3}
                  maxLength={MAX_USER_NOTE_LENGTH}
                  value={userNote}
                  onChange={(e) => setUserNote(e.target.value)}
                  placeholder="Jelaskan kesalahan penulisan atau instruksi revisi yang perlu dilakukan vendor..."
                  className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs text-slate-800 focus:outline-none focus:border-blue-600"
                />
              </div>
            </>
          )}

          {step === 3 && (
            <>
              {/* Final Summary & Language Toggle */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                <div>
                  <div className="text-[10.5px] font-medium text-slate-500">Tujuan Email</div>
                  <div className="font-semibold text-slate-900 break-all mt-0.5">
                    {primaryRes?.contact?.email || "-"}
                  </div>
                  {resolutionSummary.mergedCc.length > 0 && (
                    <div className="text-[10.5px] text-slate-500 break-all">
                      CC: {resolutionSummary.mergedCc.join(", ")}
                    </div>
                  )}
                </div>
                <div>
                  <div className="text-[10.5px] font-medium text-slate-500">Dokumen &amp; Item</div>
                  <div className="font-semibold text-slate-900 mt-0.5">
                    {activeTargetDocs.map((d) => d.docLabel).join(", ")} ({totalSelectedItemCount} item)
                  </div>
                </div>
                <div>
                  <div className="text-[10.5px] font-medium text-slate-500">
                    Lampiran PDF ({activeTargetDocs.length})
                  </div>
                  <div className="mt-0.5 flex flex-wrap gap-1">
                    {activeTargetDocs.map((d) => (
                      <span
                        key={d.detailId}
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white border border-slate-200 text-[10.5px] font-medium text-slate-800"
                      >
                        <Files className="w-3 h-3 text-blue-600" />
                        {resolutionsByDetailId[d.detailId]?.attachmentFileName || d.fileName}
                      </span>
                    ))}
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-slate-800">
                      Bahasa &amp; Pratinjau Email
                    </span>
                    <div className="inline-flex rounded-lg border border-slate-200 p-0.5 bg-slate-100">
                      <button
                        type="button"
                        onClick={() => setLang("id")}
                        className={`px-2.5 py-0.5 rounded-md text-[11px] font-semibold cursor-pointer transition-colors ${
                          lang === "id" ? "bg-white text-slate-900 shadow-2xs" : "text-slate-500"
                        }`}
                      >
                        ID
                      </button>
                      <button
                        type="button"
                        onClick={() => setLang("en")}
                        className={`px-2.5 py-0.5 rounded-md text-[11px] font-semibold cursor-pointer transition-colors ${
                          lang === "en" ? "bg-white text-slate-900 shadow-2xs" : "text-slate-500"
                        }`}
                      >
                        EN
                      </button>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={handleResetTemplate}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                    Reset to template
                  </button>
                </div>

                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-2 text-xs">
                  <div>
                    <span className="text-[11px] font-semibold text-slate-500">Subject: </span>
                    <span className="font-semibold text-slate-900">{previewEmail.subject}</span>
                  </div>
                  <pre className="whitespace-pre-wrap font-sans text-[11.5px] text-slate-700 leading-relaxed bg-white border border-slate-200/80 rounded-lg p-3 max-h-64 overflow-y-auto">
                    {previewEmail.bodyText}
                  </pre>
                  <p className="text-[10.5px] text-slate-400">
                    Pratinjau ini adalah output template server dari dokumen, checklist, dan catatan yang Anda pilih.
                  </p>
                </div>
              </div>

              {submitError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                  <span>{submitError}</span>
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer Buttons */}
        <div className="px-5 py-3.5 border-t border-slate-100 bg-slate-50/60 flex items-center justify-between gap-2">
          <div>
            {step > 1 && (
              <button
                type="button"
                disabled={sending}
                onClick={() => setStep((prev) => (prev === 3 ? 2 : 1))}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 cursor-pointer disabled:opacity-50"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={sending}
              onClick={onClose}
              className="px-3.5 py-1.5 rounded-lg text-xs font-medium bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 cursor-pointer disabled:opacity-50"
            >
              Cancel
            </button>

            {step === 1 && (
              <button
                type="button"
                disabled={!canGoStep2}
                onClick={() => setStep(2)}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-xs font-semibold bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
              >
                <span>Next: Review Item</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}

            {step === 2 && (
              <button
                type="button"
                onClick={() => setStep(3)}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-xs font-semibold bg-slate-900 text-white hover:bg-slate-800 cursor-pointer"
              >
                <span>Next: Pratinjau Email</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}

            {step === 3 && (
              <>
                {failedReportId ? (
                  <button
                    type="button"
                    disabled={sending}
                    onClick={handleRetryFailed}
                    className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-xs font-semibold bg-rose-600 text-white hover:bg-rose-700 disabled:opacity-50 cursor-pointer"
                  >
                    {sending ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <RotateCcw className="w-3.5 h-3.5" />
                    )}
                    <span>{sending ? "Retrying..." : "Failed — Retry"}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={!resolutionSummary.ready || sending || loadingResolution}
                    onClick={handleSend}
                    className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-xs font-semibold bg-rose-600 text-white hover:bg-rose-700 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                  >
                    {sending ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Send className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {sending
                        ? "Sending..."
                        : mode === "stage1" && activeTargetDocs.length > 1
                          ? `Submit Report (${activeTargetDocs.length} File)`
                          : "Submit Report"}
                    </span>
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
