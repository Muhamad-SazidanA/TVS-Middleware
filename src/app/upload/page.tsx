"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import ToastNotification, {
  useToastState,
} from "@/app/_components/ui/ToastNotification";

// Inline Icons
const UploadIcon = ({ className = "w-3.5 h-3.5" }: { className?: string }) => (
  <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" />
  </svg>
);

const PlusIcon = ({ className = "w-3 h-3" }: { className?: string }) => (
  <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
  </svg>
);

const XIcon = ({ className = "w-3.5 h-3.5" }: { className?: string }) => (
  <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
  </svg>
);

const FileCheckIcon = ({ className = "w-3.5 h-3.5" }: { className?: string }) => (
  <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
  </svg>
);

const RefreshCwIcon = ({ className = "w-4 h-4" }: { className?: string }) => (
  <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
  </svg>
);

const CheckCircleIcon = ({ className = "w-4 h-4" }: { className?: string }) => (
  <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
  </svg>
);

const LayersIcon = ({ className = "w-4 h-4" }: { className?: string }) => (
  <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10" />
  </svg>
);

interface FileSlot {
  id: string;
  name: string | null;
  file: File | null;
}

interface UploadCategory {
  num: number;
  title: string;
  stageGroup: 1 | 2;
  subtitle?: string;
  allowMultiple: boolean;
  slots: FileSlot[];
}

export default function UploadPage() {
  const router = useRouter();
  const [isProcessing, setIsProcessing] = useState(false);
  const [showStage2Preview, setShowStage2Preview] = useState(false);
  const { toast, showToast, dismissToast } = useToastState();

  // Stage 1 Active (Invoice, Packing List, Bill of Lading) + Stage 2 Preview (AK, WL, MS, PIB)
  const [categories, setCategories] = useState<UploadCategory[]>([
    { num: 1, title: "Invoice", stageGroup: 1, subtitle: "Commercial Invoice", allowMultiple: true, slots: [{ id: "inv-1", name: null, file: null }] },
    { num: 2, title: "Packing List", stageGroup: 1, subtitle: "Rincian Packing & Berat", allowMultiple: true, slots: [{ id: "pkg-1", name: null, file: null }] },
    { num: 3, title: "Bill of Lading", stageGroup: 1, subtitle: "Master / House B/L", allowMultiple: false, slots: [{ id: "bl-1", name: null, file: null }] },
    { num: 4, title: "AK", stageGroup: 2, subtitle: "Form AK / Certificate of Origin", allowMultiple: false, slots: [{ id: "ak-1", name: null, file: null }] },
    { num: 5, title: "WL", stageGroup: 2, subtitle: "Weight List", allowMultiple: false, slots: [{ id: "wl-1", name: null, file: null }] },
    { num: 6, title: "MS", stageGroup: 2, subtitle: "Mill Test Certificate", allowMultiple: false, slots: [{ id: "ms-1", name: null, file: null }] },
    { num: 7, title: "PIB (File Acuan)", stageGroup: 2, subtitle: "Pemberitahuan Impor Barang BC 2.0", allowMultiple: false, slots: [{ id: "pib-1", name: null, file: null }] },
  ]);

  const handleFileChange = (catNum: number, slotId: string, fileObj: File) => {
    setCategories((prev) =>
      prev.map((cat) => {
        if (cat.num === catNum) {
          return {
            ...cat,
            slots: cat.slots.map((slot) => (slot.id === slotId ? { ...slot, name: fileObj.name, file: fileObj } : slot)),
          };
        }
        return cat;
      })
    );
  };

  const addSlot = (catNum: number) => {
    setCategories((prev) =>
      prev.map((cat) => {
        if (cat.num === catNum && cat.allowMultiple) {
          const newSlotId = `${cat.title.toLowerCase().replace(/\s+/g, "_")}-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
          return {
            ...cat,
            slots: [...cat.slots, { id: newSlotId, name: null, file: null }],
          };
        }
        return cat;
      })
    );
  };

  const removeSlot = (catNum: number, slotId: string) => {
    setCategories((prev) =>
      prev.map((cat) => {
        if (cat.num === catNum) {
          if (cat.slots.length > 1) {
            return {
              ...cat,
              slots: cat.slots.filter((slot) => slot.id !== slotId),
            };
          } else {
            return {
              ...cat,
              slots: cat.slots.map((slot) => (slot.id === slotId ? { ...slot, name: null, file: null } : slot)),
            };
          }
        }
        return cat;
      })
    );
  };

  const totalUploadedFiles = categories.reduce(
    (acc, cat) => acc + cat.slots.filter((s) => s.name !== null).length,
    0
  );

  const handleSubmitBatch = async () => {
    if (totalUploadedFiles === 0 || isProcessing) return;

    setIsProcessing(true);
    try {
      const formData = new FormData();
      categories.forEach((cat) => {
        cat.slots.forEach((slot) => {
          if (slot.file) {
            formData.append("files", slot.file, slot.file.name);
            formData.append("categories", cat.title);
          }
        });
      });

      const res = await fetch("/api/upload-batch", {
        method: "POST",
        body: formData,
      });

      const data = await res.json();
      if (res.ok && data.success) {
        router.push("/matching");
      } else {
        showToast(data.error || "Gagal memproses batch ke Nanonets OCR.", "error");
      }
    } catch (err: unknown) {
      console.error("Batch submit error:", err);
      showToast("Terjadi kesalahan saat mengirim file ke Nanonets server.", "error");
    } finally {
      setIsProcessing(false);
    }
  };

  const stage1Categories = categories.filter((c) => c.stageGroup === 1);
  const stage2Categories = categories.filter((c) => c.stageGroup === 2);
  const stage1UploadedFiles = stage1Categories.reduce(
    (acc, cat) => acc + cat.slots.filter((s) => s.name !== null).length,
    0
  );
  const stage2UploadedFiles = stage2Categories.reduce(
    (acc, cat) => acc + cat.slots.filter((s) => s.name !== null).length,
    0
  );

  const renderCategoryCard = (cat: UploadCategory) => {
    const uploadedCount = cat.slots.filter((s) => s.name !== null).length;
    return (
      <div
        key={cat.num}
        className="bg-white border border-slate-200/90 rounded-xl p-3.5 shadow-xs hover:border-blue-300 transition-all duration-150 space-y-3 min-w-0 overflow-hidden"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-5 h-5 rounded-full bg-blue-950 text-white font-bold text-[10px] flex items-center justify-center shadow-xs shrink-0">
              {cat.num}
            </span>
            <div className="min-w-0">
              <h4 className="text-xs font-bold text-blue-950 truncate">{cat.title}</h4>
              {cat.subtitle && (
                <p className="text-[10px] text-slate-400 truncate">{cat.subtitle}</p>
              )}
            </div>
          </div>
          {cat.allowMultiple ? (
            <span className="text-[9px] font-bold text-blue-900 bg-blue-50 border border-blue-200/80 px-2 py-0.5 rounded-full shrink-0">
              Multi-file {uploadedCount > 0 ? `(${uploadedCount})` : ""}
            </span>
          ) : (
            <span className="text-[9px] font-medium text-slate-400 bg-slate-100/80 px-2 py-0.5 rounded-full shrink-0">
              Single File
            </span>
          )}
        </div>

        <div className="space-y-1.5 min-w-0">
          {cat.slots.map((slot, index) => (
            <div key={slot.id} className="flex items-center gap-1 min-w-0">
              {slot.name ? (
                <div className="flex-1 min-w-0 bg-emerald-50/70 border border-emerald-200/80 p-2 rounded-lg flex items-center justify-between text-xs">
                  <div className="flex items-center gap-1.5 min-w-0 pr-1.5">
                    <FileCheckIcon className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    <span className="font-bold text-slate-800 truncate text-[11px] min-w-0 block" title={slot.name}>
                      {slot.name}
                    </span>
                  </div>
                  <button
                    onClick={() => removeSlot(cat.num, slot.id)}
                    className="text-slate-400 hover:text-rose-600 transition-colors p-0.5 focus:outline-none shrink-0"
                    title="Hapus file"
                  >
                    <XIcon className="w-3.5 h-3.5 text-rose-500" />
                  </button>
                </div>
              ) : (
                <div className="flex-1 flex items-center gap-1">
                  <label
                    onDragOver={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      if (e.dataTransfer.files?.[0]) {
                        handleFileChange(cat.num, slot.id, e.dataTransfer.files[0]);
                      }
                    }}
                    className="flex-1 border border-dashed border-slate-300 hover:border-blue-950 bg-slate-50/60 hover:bg-blue-50/50 py-2.5 px-3 rounded-lg text-center cursor-pointer block transition-all group"
                  >
                    <div className="flex items-center justify-center gap-1.5 text-slate-500 group-hover:text-blue-950">
                      <UploadIcon className="w-3.5 h-3.5 text-slate-400 group-hover:text-blue-950" />
                      <span className="text-[11px] font-semibold">
                        Drag & Drop / Pilih PDF {cat.allowMultiple && cat.slots.length > 1 ? `#${index + 1}` : ""}
                      </span>
                    </div>
                    <input
                      type="file"
                      accept="application/pdf,.pdf"
                      className="hidden"
                      onChange={(e) => {
                        if (e.target.files?.[0]) {
                          handleFileChange(cat.num, slot.id, e.target.files[0]);
                        }
                        e.target.value = "";
                      }}
                    />
                  </label>
                  {cat.allowMultiple && cat.slots.length > 1 && (
                    <button
                      onClick={() => removeSlot(cat.num, slot.id)}
                      className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors focus:outline-none"
                      title="Hapus kolom ini"
                    >
                      <XIcon className="w-3.5 h-3.5 text-rose-500" />
                    </button>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>

        {cat.allowMultiple && (
          <button
            onClick={() => addSlot(cat.num)}
            className="w-full py-1.5 rounded-lg border border-dashed border-blue-900/30 text-[11px] font-bold text-blue-950 bg-blue-50/30 hover:bg-blue-50 transition-colors flex items-center justify-center gap-1 focus:outline-none"
          >
            <PlusIcon className="w-3 h-3 text-blue-950" />
            <span>Tambah Upload {cat.title}</span>
          </button>
        )}
      </div>
    );
  };

  return (
    <div className="flex-1 min-h-0 h-full flex flex-col overflow-hidden w-full">
      {/* Fixed Page Header (Full-Width) */}
      <div className="shrink-0 px-4 sm:px-5 pt-4 sm:pt-5 pb-3 bg-slate-50/90">
        <div className="w-full flex items-center justify-between gap-3 flex-wrap pb-3 border-b border-slate-200">
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-base font-bold text-slate-900">Upload Dokumen</h1>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-900 text-white">
                Stage 1 Aktif
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Unggah berkas Stage 1 (<strong>Invoice, Packing List, Bill of Lading</strong>) untuk validasi sejajar & Data Kuncian Stage 1.
            </p>
          </div>
          <div className="hidden md:flex items-center gap-1.5 text-[11px]">
            <span className="px-2.5 py-1 rounded-lg bg-slate-900 text-white font-semibold">
              1. Stage 1 (Aktif)
            </span>
            <span className="text-slate-300">→</span>
            <span className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-600 border border-slate-200 font-medium">
              2. Stage 2: AK/WL/MS/PIB (Preview)
            </span>
            <span className="text-slate-300">→</span>
            <span className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-600 border border-slate-200 font-medium">
              3. Stage 3: Kuncian 1 vs 2 (Preview)
            </span>
          </div>
        </div>
      </div>

      {/* Scrollable Upload Body (Full-Width) */}
      <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-5 pb-5 pt-1">
        <div className="w-full">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 items-start">
        {/* LEFT COLUMN: Stage 1 Active + Collapsible Stage 2 Preview */}
        <div className="lg:col-span-9 space-y-4">
          {/* STAGE 1 PRIMARY SECTION */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="px-2 py-0.5 rounded bg-slate-900 text-white text-[10px] font-bold uppercase tracking-wider">
                  Stage 1
                </span>
                <h2 className="text-xs font-bold text-slate-900">
                  Dokumen Utama (Invoice • Packing List • Bill of Lading)
                </h2>
              </div>
              <span className="text-[11px] font-medium text-slate-500">
                {stage1UploadedFiles} file terlampir
              </span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-start">
              {stage1Categories.map(renderCategoryCard)}
            </div>
          </div>

          {/* STAGE 2 PREVIEW COLLAPSIBLE SECTION */}
          <div className="bg-white border border-slate-200/90 rounded-xl overflow-hidden shadow-2xs">
            <button
              type="button"
              onClick={() => setShowStage2Preview((v) => !v)}
              className="w-full px-4 py-3 flex items-center justify-between gap-3 hover:bg-slate-50/70 transition-colors cursor-pointer text-left"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200 text-[10px] font-bold uppercase tracking-wider shrink-0">
                  Stage 2 • Preview
                </span>
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-slate-800 truncate">
                    Dokumen Kualitas & Kepabeanan (AK, WL, MS, PIB)
                  </div>
                  <div className="text-[10.5px] text-slate-500 truncate">
                    Disiapkan untuk validasi Stage 2 & perbandingan Data Kuncian di Stage 3 (klik untuk membuka slot opsional).
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {stage2UploadedFiles > 0 && (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                    {stage2UploadedFiles} File
                  </span>
                )}
                <span className="text-[11px] font-medium text-slate-500">
                  {showStage2Preview ? "Tutup" : "Lihat / Lampirkan"}
                </span>
              </div>
            </button>

            {showStage2Preview && (
              <div className="p-3.5 pt-2 border-t border-slate-100 bg-slate-50/50 space-y-3">
                <p className="text-[11px] text-slate-500">
                  Berkas Stage 2 yang dilampirkan tetap tersimpan aman di database untuk kelengkapan arsip & persiapan Stage 2/3 nanti, sementara pencocokan aktif berfokus pada Stage 1.
                </p>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 items-start">
                  {stage2Categories.map(renderCategoryCard)}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* RIGHT COLUMN: Summary & Action Panel Card */}
        <div className="lg:col-span-3 space-y-3 lg:sticky lg:top-0">
          <div className="bg-white border border-slate-200/90 rounded-xl p-3 shadow-xs space-y-3">
            {/* Panel Title */}
            <div className="border-b border-slate-100 pb-2 flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <LayersIcon className="w-3.5 h-3.5 text-blue-950" />
                <h4 className="text-[11px] font-bold text-blue-950">Ringkasan Stage 1</h4>
              </div>
              <span className="text-[9px] font-bold bg-blue-50 text-blue-950 px-1.5 py-0.5 rounded-full border border-blue-200/80">
                {totalUploadedFiles} File
              </span>
            </div>

            {/* Stage 1 Checklist */}
            <div className="space-y-1.5">
              {stage1Categories.map((cat) => {
                const count = cat.slots.filter((s) => s.name !== null).length;
                return (
                  <div
                    key={cat.num}
                    className="flex items-center justify-between p-1.5 rounded-md bg-slate-50/60 border border-slate-100 text-[10px]"
                  >
                    <div className="flex items-center gap-1.5 min-w-0 pr-1">
                      <span className="w-3.5 h-3.5 rounded-full bg-blue-950 text-white font-bold text-[8px] flex items-center justify-center shrink-0">
                        {cat.num}
                      </span>
                      <span className="font-semibold text-slate-700 truncate">{cat.title}</span>
                    </div>
                    {count > 0 ? (
                      <span className="font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-1.5 py-0.2 rounded-full text-[8.5px] flex items-center gap-0.5 shrink-0">
                        <CheckCircleIcon className="w-2.5 h-2.5 text-emerald-600" />
                        {count}
                      </span>
                    ) : (
                      <span className="font-medium text-slate-400 bg-slate-100 px-1.5 py-0.2 rounded-full text-[8.5px] shrink-0">
                        -
                      </span>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Pipeline Gambaran Stage 2 & 3 */}
            <div className="p-2 bg-slate-50 border border-slate-200/80 rounded-lg text-[10px] text-slate-600 space-y-1">
              <div className="font-bold text-slate-800">Alur Kuncian Bertahap</div>
              <div className="text-[9.5px] leading-snug text-slate-500 space-y-0.5">
                <div><strong>1. Stage 1:</strong> Invoice | PL | B/L → Kuncian S1</div>
                <div><strong>2. Stage 2:</strong> AK | WL | MS | PIB (Tahap Berikutnya)</div>
                <div><strong>3. Stage 3:</strong> Kuncian 1 vs Kuncian 2</div>
              </div>
            </div>

            {/* OCR Processing Notice */}
            <div className="p-2 bg-blue-50/50 border border-blue-100 rounded-lg text-[10px] text-slate-600 space-y-0.5">
              <div className="font-bold text-blue-950 flex items-center gap-1">
                <FileCheckIcon className="w-3 h-3 text-blue-950" />
                <span>Nanonets OCR</span>
              </div>
              <p className="text-[9.5px] leading-tight text-slate-500">
                Mengekstrak & membandingkan 3 dokumen Stage 1 sejajar untuk Data Kuncian Stage 1.
              </p>
            </div>

            {/* Action Button inside Right Card */}
            <button
              onClick={handleSubmitBatch}
              disabled={isProcessing || totalUploadedFiles === 0}
              className={`w-full py-2.5 rounded-lg font-bold text-[11px] shadow-2xs flex items-center justify-center gap-1.5 transition-all focus:outline-none ${
                totalUploadedFiles > 0
                  ? "bg-blue-950 hover:bg-blue-900 text-white cursor-pointer"
                  : "bg-slate-200 text-slate-400 cursor-not-allowed"
              }`}
            >
              {isProcessing ? (
                <>
                  <RefreshCwIcon className="w-3.5 h-3.5 animate-spin text-white" />
                  Memproses...
                </>
              ) : (
                <>
                  <CheckCircleIcon className="w-3.5 h-3.5" />
                  Submit ({totalUploadedFiles})
                </>
              )}
            </button>
          </div>
        </div>
          </div>
        </div>
      </div>

      {/* Top-Right Light Toast Notification */}
      <ToastNotification toast={toast} onClose={dismissToast} />
    </div>
  );
}
