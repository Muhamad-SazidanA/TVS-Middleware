"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckSquare,
  FileText,
  Flag,
  Loader2,
  Mail,
  Plus,
  RotateCcw,
  Send,
  Square,
  Trash2,
  X,
} from "lucide-react";
import { DOC_CODE_LABELS, MAX_USER_NOTE_LENGTH, type DocCode } from "~/lib/vendorReportConstants";
import { buildVendorReportEmail, type ReportedItemInput } from "~/lib/vendorReportTemplates";
import type { VendorReportRecord } from "~/lib/vendorReportUiHelpers";

interface ResolutionData {
  status: string;
  error?: string;
  reason?: string;
  docCode?: DocCode | null;
  docNumber?: string;
  attachmentFileName?: string;
  ocrFieldName?: string;
  ocrFieldValue?: string;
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

export interface VendorReportModalProps {
  isOpen: boolean;
  batchId: string;
  detailId: number | null;
  docLabel?: string;
  initialItems: ReportedItemInput[];
  /** All comparison/Kuncian items available on this document (read-only written & expected). */
  availableItems?: ReportedItemInput[];
  onClose: () => void;
  onReportSuccess: (report: VendorReportRecord) => void;
  onNotify?: (message: string, type?: "success" | "info" | "warning" | "error") => void;
}

function toChecklist(items: ReportedItemInput[]): ChecklistItem[] {
  return items.map((item, idx) => ({
    ...item,
    id: `init-${idx}-${item.field}`,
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
  onClose,
  onReportSuccess,
  onNotify,
}: VendorReportModalProps) {
  const [loadingResolution, setLoadingResolution] = useState(false);
  const [resolution, setResolution] = useState<ResolutionData | null>(null);
  const [activeVendors, setActiveVendors] = useState<ActiveVendorOption[]>([]);
  const [manualVendorId, setManualVendorId] = useState<string>("");

  const [checklist, setChecklist] = useState<ChecklistItem[]>([]);
  const [userNote, setUserNote] = useState<string>("");
  const [lang, setLang] = useState<"id" | "en">("id");

  const [addingCustom, setAddingCustom] = useState(false);
  const [selectedAddFieldIdx, setSelectedAddFieldIdx] = useState<string>("");

  const [sending, setSending] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [failedReportId, setFailedReportId] = useState<string | null>(null);

  const loadResolution = useCallback(
    async (chosenVendorId?: string) => {
      if (!isOpen || !batchId || !detailId) return;
      setLoadingResolution(true);
      setSubmitError(null);
      try {
        const qs = new URLSearchParams({
          detailId: String(detailId),
          resolve: "1",
        });
        if (chosenVendorId) {
          qs.set("manualVendorId", chosenVendorId);
        }
        const res = await fetch(`/api/batches/${encodeURIComponent(batchId)}/vendor-reports?${qs.toString()}`);
        const data = await res.json();
        if (data?.resolution) {
          setResolution(data.resolution as ResolutionData);
        } else if (!res.ok) {
          setResolution({
            status: "error",
            error: data?.error || "Gagal memverifikasi vendor dokumen.",
          });
        }
      } catch {
        setResolution({
          status: "error",
          error: "Gagal menghubungi server untuk resolve vendor.",
        });
      } finally {
        setLoadingResolution(false);
      }
    },
    [isOpen, batchId, detailId]
  );

  useEffect(() => {
    if (!isOpen || !detailId) return;
    setChecklist(toChecklist(initialItems));
    setUserNote("");
    setLang("id");
    setManualVendorId("");
    setAddingCustom(false);
    setSelectedAddFieldIdx("");
    setSubmitError(null);
    setFailedReportId(null);

    void loadResolution();
    fetch("/api/vendors?activeOnly=true")
      .then((r) => r.json())
      .then((d) => {
        if (Array.isArray(d?.vendors)) {
          setActiveVendors(d.vendors);
        }
      })
      .catch(() => undefined);
  }, [isOpen, detailId, initialItems, loadResolution]);

  const handleManualVendorChange = (nextVendorId: string) => {
    setManualVendorId(nextVendorId);
    setFailedReportId(null);
    setSubmitError(null);
    void loadResolution(nextVendorId || undefined);
  };

  const selectedItems = useMemo<ReportedItemInput[]>(
    () =>
      checklist
        .filter((item) => item.checked)
        .map(({ field, written, expected }) => ({ field, written, expected })),
    [checklist]
  );

  const previewEmail = useMemo(() => {
    const docCode = resolution?.docCode || "INVOICE";
    return buildVendorReportEmail({
      lang,
      docCode,
      docNumber: resolution?.docNumber || "",
      attachmentFileName: resolution?.attachmentFileName || "document.pdf",
      vendorName: resolution?.vendor?.name || undefined,
      picName: resolution?.contact?.picName || null,
      reportedItems: selectedItems,
      userNote: userNote.trim() || null,
    });
  }, [lang, resolution, selectedItems, userNote]);

  const handleResetTemplate = () => {
    setChecklist(toChecklist(initialItems));
    setUserNote("");
    setFailedReportId(null);
    setSubmitError(null);
  };

  const addableComparisonItems = useMemo(() => {
    const existingKeys = new Set(checklist.map((c) => `${c.field}::${c.written}`));
    return availableItems.filter((it) => !existingKeys.has(`${it.field}::${it.written}`));
  }, [availableItems, checklist]);

  const handleAddComparisonItem = () => {
    const idx = Number(selectedAddFieldIdx);
    if (!Number.isInteger(idx) || !addableComparisonItems[idx]) return;
    const chosen = addableComparisonItems[idx];
    setChecklist((prev) => [
      ...prev,
      {
        id: `cmp-${Date.now()}-${chosen.field}`,
        field: chosen.field,
        written: chosen.written,
        expected: chosen.expected,
        checked: true,
        isCustom: true,
      },
    ]);
    setSelectedAddFieldIdx("");
    setAddingCustom(false);
  };

  const isTargetReady =
    resolution?.status === "ready" &&
    Boolean(resolution?.contact?.email) &&
    Boolean(resolution?.attachmentFileName);

  const handleSend = async () => {
    if (!detailId || !isTargetReady || sending) return;
    setSending(true);
    setSubmitError(null);
    try {
      const res = await fetch(`/api/batches/${encodeURIComponent(batchId)}/report-vendor`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          detailId,
          reportedItems: selectedItems,
          userNote: userNote.trim(),
          lang,
          ...(manualVendorId ? { manualVendorId } : {}),
        }),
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
        `Report terkirim ke ${resolution?.contact?.email || "vendor"} dengan lampiran PDF asli.`,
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

  const isUnresolved = resolution?.status === "vendor_unresolved";
  const isNoContact = resolution?.status === "no_contact_for_doc_type";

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
                Report ke Vendor {docLabel ? `(${docLabel})` : ""}
              </h3>
              <p className="text-[11px] text-slate-500">
                Kirim email koreksi beserta lampiran PDF asli dokumen ini ke vendor terkait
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

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* 1. Confirmation Box (always rendered before Send) */}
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

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
              <div>
                <div className="text-[11px] text-slate-500 font-medium">Kirim ke / To</div>
                {resolution?.contact?.email ? (
                  <div className="mt-0.5 space-y-0.5">
                    <div className="font-semibold text-slate-900 inline-flex items-center gap-1.5 break-all">
                      <Mail className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      {resolution.contact.email}
                    </div>
                    {resolution.contact.ccEmails.length > 0 && (
                      <div className="text-[11px] text-slate-500 break-all">
                        CC: {resolution.contact.ccEmails.join(", ")}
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
                  Lampiran / Attachment
                </div>
                <div className="mt-0.5 font-semibold text-slate-900 inline-flex items-center gap-1.5 break-all">
                  <FileText className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                  {resolution?.attachmentFileName || "-"}
                </div>
              </div>
            </div>

            <div className="pt-2 border-t border-slate-200/80 text-xs space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="text-[11px] text-slate-500 font-medium">
                    Vendor terdeteksi dari / Detected from:{" "}
                  </span>
                  {resolution?.vendor?.matchedBy === "ocr" ? (
                    <span className="font-semibold text-slate-900">
                      {resolution.vendor.name}{" "}
                      <span className="text-[11px] font-normal text-slate-500">
                        ({resolution.ocrFieldName})
                      </span>
                    </span>
                  ) : (
                    <span className="font-semibold text-amber-700">
                      Pilih manual ({resolution?.ocrFieldName || "Identitas_Penjual"})
                    </span>
                  )}
                </div>

                {resolution?.docCode && (
                  <span className="px-2 py-0.5 rounded-md bg-white border border-slate-200 text-[10px] font-semibold text-slate-700">
                    {DOC_CODE_LABELS[resolution.docCode]}
                  </span>
                )}
              </div>

              {resolution?.ocrFieldValue && (
                <div className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 text-[11px] text-slate-600 font-mono whitespace-pre-wrap max-h-16 overflow-y-auto">
                  {resolution.ocrFieldValue}
                </div>
              )}

              {(isUnresolved || manualVendorId || isNoContact) && (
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
                      const hasContact = resolution?.docCode
                        ? v.contacts.some((c) => c.docCode === resolution.docCode)
                        : v.contacts.length > 0;
                      return (
                        <option key={v.id} value={v.id}>
                          {v.name} {hasContact ? "" : "(belum ada kontak untuk dokumen ini)"}
                        </option>
                      );
                    })}
                  </select>
                </div>
              )}

              {(isNoContact || (resolution && resolution.status !== "ready" && resolution.error)) && (
                <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                  <span>{resolution.error}</span>
                </div>
              )}
            </div>
          </div>

          {/* 2. Checklist of mismatched items + locked comparison add */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div>
                <span className="text-xs font-semibold text-slate-800 block">
                  Daftar Item / Kesalahan yang Dilaporkan ({selectedItems.length} dipilih)
                </span>
                <span className="text-[10.5px] text-slate-400">
                  Nilai Tertulis &amp; Seharusnya bersumber langsung dari pembanding/Kuncian (tidak dapat diedit manual).
                </span>
              </div>
              <button
                type="button"
                onClick={() => setAddingCustom((prev) => !prev)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer shrink-0"
              >
                <Plus className="w-3 h-3" />
                Tambah Item Dokumen
              </button>
            </div>

            {addingCustom && (
              <div className="rounded-xl border border-blue-200 bg-blue-50/50 p-3 space-y-2">
                {addableComparisonItems.length === 0 ? (
                  <p className="text-[11px] text-slate-600">
                    Seluruh field/baris dokumen ini sudah masuk dalam daftar atau tidak tersedia di hasil pembanding. Gunakan kolom <strong>Catatan Tambahan</strong> di bawah untuk penjelasan tambahan.
                  </p>
                ) : (
                  <>
                    <select
                      value={selectedAddFieldIdx}
                      onChange={(e) => setSelectedAddFieldIdx(e.target.value)}
                      className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-xs text-slate-800"
                    >
                      <option value="">-- Pilih field / baris dokumen untuk ditambahkan --</option>
                      {addableComparisonItems.map((it, idx) => (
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

            <div className="rounded-xl border border-slate-200 divide-y divide-slate-100 max-h-44 overflow-y-auto">
              {checklist.length === 0 ? (
                <div className="p-3 text-xs text-slate-400 text-center">
                  Belum ada item mismatch yang dipilih. Anda tetap bisa menulis catatan atau menambahkan item manual.
                </div>
              ) : (
                checklist.map((item) => (
                  <div
                    key={item.id}
                    onClick={() =>
                      setChecklist((prev) =>
                        prev.map((row) =>
                          row.id === item.id ? { ...row, checked: !row.checked } : row
                        )
                      )
                    }
                    className="px-3 py-2 flex items-start gap-2.5 hover:bg-slate-50 cursor-pointer text-xs"
                  >
                    <button
                      type="button"
                      className="mt-0.5 text-blue-600 shrink-0"
                      aria-label={`Toggle ${item.field}`}
                    >
                      {item.checked ? (
                        <CheckSquare className="w-4 h-4" />
                      ) : (
                        <Square className="w-4 h-4 text-slate-400" />
                      )}
                    </button>
                    <div className="flex-1 min-w-0">
                      <div className="font-semibold text-slate-800">{item.field}</div>
                      <div className="text-[11px] text-slate-500 mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5">
                        <span>
                          Tertulis:{" "}
                          <span className="font-mono text-rose-700">{item.written || "-"}</span>
                        </span>
                        <span>
                          Seharusnya:{" "}
                          <span className="font-mono text-emerald-700">{item.expected || "-"}</span>
                        </span>
                      </div>
                    </div>
                    {item.isCustom && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setChecklist((prev) => prev.filter((r) => r.id !== item.id));
                        }}
                        className="p-1 text-slate-400 hover:text-rose-600"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>

          {/* 3. Note Textarea */}
          <div className="space-y-1">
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

          {/* 4 & 5. Language toggle + Server Template Preview + Reset */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold text-slate-800">Bahasa &amp; Pratinjau Email</span>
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

            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2 text-xs">
              <div>
                <span className="text-[11px] font-semibold text-slate-500">Subject: </span>
                <span className="font-semibold text-slate-900">{previewEmail.subject}</span>
              </div>
              <pre className="whitespace-pre-wrap font-sans text-[11.5px] text-slate-700 leading-relaxed bg-white border border-slate-200/80 rounded-lg p-3 max-h-44 overflow-y-auto">
                {previewEmail.bodyText}
              </pre>
              <p className="text-[10.5px] text-slate-400">
                Pratinjau ini adalah output template server dari checklist dan catatan di atas (server merakit ulang email dari template untuk mencegah manipulasi isi).
              </p>
            </div>
          </div>

          {submitError && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
              <span>{submitError}</span>
            </div>
          )}
        </div>

        {/* Footer Buttons */}
        <div className="px-5 py-3.5 border-t border-slate-100 bg-slate-50/60 flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={sending}
            onClick={onClose}
            className="px-3.5 py-1.5 rounded-lg text-xs font-medium bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 cursor-pointer disabled:opacity-50"
          >
            Cancel
          </button>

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
              disabled={!isTargetReady || sending || loadingResolution}
              onClick={handleSend}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-xs font-semibold bg-rose-600 text-white hover:bg-rose-700 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
            >
              {sending ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Send className="w-3.5 h-3.5" />
              )}
              <span>{sending ? "Sending..." : "Send"}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
