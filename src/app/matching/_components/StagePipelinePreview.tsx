"use client";

import React, { useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  FileCheck2,
  KeyRound,
  Layers,
  Lock,
  ShieldCheck,
  X,
} from "lucide-react";
import {
  STAGE2_PREVIEW_DOCS,
  STAGE3_CROSSWALK_PREVIEW,
  type PipelineStageId,
} from "~/utils/stagePipelineConfig";
import type { Stage1KuncianResolutionResult } from "~/utils/stageLocks";

export interface StagePipelineStepperBarProps {
  activeStage: PipelineStageId;
  onSelectStage: (stage: PipelineStageId) => void;
  stage1Kuncian?: Stage1KuncianResolutionResult;
  onOpenKuncianModal: () => void;
}

export function StagePipelineStepperBar({
  activeStage,
  onSelectStage,
  stage1Kuncian,
  onOpenKuncianModal,
}: StagePipelineStepperBarProps) {
  const isLocked = Boolean(stage1Kuncian?.isLocked);
  const filled = stage1Kuncian?.summary.filledFields ?? 0;
  const total = stage1Kuncian?.summary.totalFields ?? 34;

  const steps: Array<{
    id: PipelineStageId;
    num: string;
    label: string;
    sub: string;
    badge: string;
    badgeStyle: string;
  }> = [
    {
      id: "STAGE_1",
      num: "1",
      label: "Stage 1 • Dokumen Utama",
      sub: "Invoice | PL | B/L",
      badge: isLocked ? "Terkunci ✓" : "Aktif",
      badgeStyle: isLocked
        ? "bg-emerald-50 text-emerald-700 border-emerald-200"
        : "bg-blue-50 text-blue-700 border-blue-200",
    },
    {
      id: "STAGE_2",
      num: "2",
      label: "Stage 2 • Kualitas & Pabean",
      sub: "AK | WL | MS | PIB",
      badge: "Preview",
      badgeStyle: "bg-slate-100 text-slate-600 border-slate-200",
    },
    {
      id: "STAGE_3",
      num: "3",
      label: "Stage 3 • Cross-Stage",
      sub: "Kuncian 1 vs Kuncian 2",
      badge: "Preview",
      badgeStyle: "bg-slate-100 text-slate-600 border-slate-200",
    },
  ];

  return (
    <div className="bg-white border-b border-slate-200/80 px-3 sm:px-4 py-1.5 flex items-center justify-between gap-2 flex-wrap shrink-0">
      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5">
        {steps.map((step, idx) => {
          const isCurrent = activeStage === step.id;
          return (
            <React.Fragment key={step.id}>
              {idx > 0 && (
                <ArrowRight className="w-3.5 h-3.5 text-slate-300 shrink-0 hidden sm:block" />
              )}
              <button
                type="button"
                onClick={() => onSelectStage(step.id)}
                className={`inline-flex items-center gap-2 px-2.5 py-1 rounded-lg border text-left transition-all cursor-pointer shrink-0 ${
                  isCurrent
                    ? "bg-slate-900 text-white border-slate-900 shadow-2xs"
                    : "bg-slate-50/80 text-slate-700 border-slate-200 hover:bg-slate-100"
                }`}
              >
                <span
                  className={`w-4 h-4 rounded-full text-[10px] font-bold flex items-center justify-center shrink-0 ${
                    isCurrent
                      ? "bg-white text-slate-900"
                      : step.id === "STAGE_1" && isLocked
                      ? "bg-emerald-600 text-white"
                      : "bg-slate-200 text-slate-700"
                  }`}
                >
                  {step.id === "STAGE_1" && isLocked ? (
                    <Check className="w-2.5 h-2.5 stroke-[2.5]" />
                  ) : (
                    step.num
                  )}
                </span>
                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] font-semibold whitespace-nowrap">
                    {step.label}
                  </span>
                  <span
                    className={`hidden md:inline text-[10px] ${
                      isCurrent ? "text-slate-300" : "text-slate-400"
                    }`}
                  >
                    ({step.sub})
                  </span>
                </div>
                <span
                  className={`text-[9.5px] font-semibold px-1.5 py-0.2 rounded-full border ${
                    isCurrent
                      ? "bg-white/15 text-white border-white/25"
                      : step.badgeStyle
                  }`}
                >
                  {step.badge}
                </span>
              </button>
            </React.Fragment>
          );
        })}
      </div>

      {stage1Kuncian && (
        <button
          type="button"
          onClick={onOpenKuncianModal}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-slate-50 hover:bg-slate-100 text-slate-800 border border-slate-200 transition-colors cursor-pointer shrink-0"
          title="Lihat ringkasan Data Kuncian Stage 1"
        >
          {isLocked ? (
            <Lock className="w-3.5 h-3.5 text-emerald-600" />
          ) : (
            <KeyRound className="w-3.5 h-3.5 text-slate-600" />
          )}
          <span>
            Kuncian S1 ({filled}/{total})
          </span>
        </button>
      )}
    </div>
  );
}

export function Stage2PreviewPanel({
  rawDetails = [],
  onBackToStage1,
  onGoToStage3,
}: {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  rawDetails?: any[];
  onBackToStage1: () => void;
  onGoToStage3: () => void;
}) {
  const findUploadedFileName = (docCode: string): string | null => {
    const codeLower = docCode.toLowerCase();
    const matched = rawDetails.find((d) => {
      const ft = String(d?.fileType || "").trim().toLowerCase();
      if (codeLower === "pib") return ft === "pib" || ft.startsWith("pib") || ft.includes("file acuan");
      if (codeLower === "ak") return ft === "ak" || ft.includes("coo") || ft.includes("form ak");
      if (codeLower === "wl") return ft === "wl" || ft.includes("weight");
      if (codeLower === "ms") return ft === "ms" || ft === "mtc" || ft.includes("mill");
      return false;
    });
    if (!matched) return null;
    try {
      const p = typeof matched.isi === "string" ? JSON.parse(matched.isi) : matched.isi;
      return p?.originalFileName || matched.fileId || matched.fileType;
    } catch {
      return matched.fileId || matched.fileType;
    }
  };

  return (
    <div className="flex flex-col h-full bg-white rounded-2xl border border-slate-200/90 shadow-xs overflow-hidden">
      <div className="p-4 border-b border-slate-200/80 flex items-center justify-between gap-3 flex-wrap shrink-0">
        <div>
          <div className="flex items-center gap-2">
            <h3 className="font-bold text-sm text-slate-900">
              Gambaran Stage 2 — Kualitas & Kepabeanan
            </h3>
            <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 text-slate-600 border border-slate-200">
              Preview Tahap Berikutnya
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Stage 2 akan membandingkan dokumen pendukung teknis & pabean (AK, WL, MS, PIB) dan dikunci menjadi{" "}
            <strong className="text-slate-700">Data Kuncian Stage 2</strong> untuk dibandingkan di Stage 3.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onBackToStage1}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-800 transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Kembali ke Stage 1</span>
          </button>
          <button
            type="button"
            onClick={onGoToStage3}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white transition-colors cursor-pointer"
          >
            <span>Lihat Preview Stage 3</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 bg-slate-50/40 space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {STAGE2_PREVIEW_DOCS.map((doc) => {
            const uploadedName = findUploadedFileName(doc.code);
            return (
              <div
                key={doc.code}
                className="bg-white rounded-xl border border-slate-200/90 p-3.5 shadow-2xs space-y-2.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 rounded bg-slate-900 text-white text-[10px] font-bold font-mono">
                        {doc.code}
                      </span>
                      <h4 className="text-xs font-bold text-slate-900">{doc.name}</h4>
                    </div>
                    <p className="text-[11px] text-slate-500 mt-1">{doc.role}</p>
                  </div>
                  {uploadedName ? (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">
                      <FileCheck2 className="w-3 h-3" />
                      <span>Terlampir</span>
                    </span>
                  ) : (
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-slate-100 text-slate-500 border border-slate-200 shrink-0">
                      Menunggu Stage 2
                    </span>
                  )}
                </div>

                {uploadedName && (
                  <div className="px-2.5 py-1.5 rounded-lg bg-emerald-50/60 border border-emerald-200/70 text-[11px] text-emerald-900 font-medium truncate">
                    File tersimpan: {uploadedName}
                  </div>
                )}

                <div className="pt-1 border-t border-slate-100">
                  <div className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider mb-1.5">
                    Rencana Parameter Stage 2
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {doc.plannedFields.map((f) => (
                      <span
                        key={f}
                        className="px-2 py-0.5 rounded-md bg-slate-50 border border-slate-200/80 text-[10.5px] font-mono text-slate-700"
                      >
                        {f}
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        <div className="bg-white rounded-xl border border-dashed border-slate-300 p-3.5 text-xs text-slate-600 flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-slate-500 shrink-0" />
            <span>
              Alur kerja Stage 2 nantinya sama seperti Stage 1: validasi sejajar antar dokumen (AK | WL | MS | PIB) lalu dikunci menjadi{" "}
              <strong className="text-slate-900">Kuncian Stage 2</strong>.
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

export function Stage3PreviewPanel({
  batchId,
  stage1Kuncian,
  onBackToStage1,
  onJumpToSourceDoc,
}: {
  batchId: string;
  stage1Kuncian?: Stage1KuncianResolutionResult;
  onBackToStage1: () => void;
  onJumpToSourceDoc?: (docCode: string, page?: number) => void;
}) {
  const [showAll34Fields, setShowAll34Fields] = useState(false);

  const isLocked = Boolean(stage1Kuncian?.isLocked);
  const byField = stage1Kuncian?.byFieldName || {};

  return (
    <div className="flex flex-col h-full bg-white rounded-2xl border border-slate-200/90 shadow-xs overflow-hidden">
      <div className="p-4 border-b border-slate-200/80 space-y-3 shrink-0">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="font-bold text-sm text-slate-900">
                Gambaran Stage 3 — Perbandingan Data Kuncian
              </h3>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 text-slate-600 border border-slate-200">
                Preview Cross-Stage (Batch #{batchId})
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-1">
              Menampilkan data real <strong className="text-slate-800">Kuncian Stage 1</strong> batch ini di kolom kiri, dipasangkan dengan perkiraan{" "}
              <strong className="text-slate-800">Kuncian Stage 2</strong> di kolom kanan.
            </p>
          </div>
          <button
            type="button"
            onClick={onBackToStage1}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white transition-colors cursor-pointer shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Kembali ke Stage 1</span>
          </button>
        </div>

        {/* Side-by-Side Stage Lock Status Summary */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
          <div className="p-3 rounded-xl border border-slate-200 bg-slate-50/80 flex items-center justify-between gap-2">
            <div>
              <div className="text-[10.5px] font-semibold text-slate-500">
                SUMBER KIRI • KUNCIAN STAGE 1
              </div>
              <div className="text-xs font-bold text-slate-900 mt-0.5">
                {stage1Kuncian?.summary.filledFields ?? 0}/{stage1Kuncian?.summary.totalFields ?? 34} Field Kuncian Terisi
              </div>
              {isLocked && stage1Kuncian?.lockedByName && (
                <div className="text-[10px] text-slate-500 mt-0.5">
                  Dikunci oleh {stage1Kuncian.lockedByName}
                </div>
              )}
            </div>
            <span
              className={`px-2.5 py-1 rounded-full text-[10.5px] font-semibold border shrink-0 ${
                isLocked
                  ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                  : "bg-blue-50 text-blue-700 border-blue-200"
              }`}
            >
              {isLocked ? "Terkunci ✓" : "Preview Live"}
            </span>
          </div>

          <div className="p-3 rounded-xl border border-dashed border-slate-300 bg-slate-50/40 flex items-center justify-between gap-2">
            <div>
              <div className="text-[10.5px] font-semibold text-slate-400">
                SUMBER KANAN • KUNCIAN STAGE 2
              </div>
              <div className="text-xs font-bold text-slate-600 mt-0.5">
                AK | WL | MS | PIB (Menunggu Stage 2)
              </div>
              <div className="text-[10px] text-slate-400 mt-0.5">
                Aktif otomatis saat Kuncian Stage 2 dikunci
              </div>
            </div>
            <span className="px-2.5 py-1 rounded-full text-[10.5px] font-medium bg-slate-100 text-slate-500 border border-slate-200 shrink-0">
              Preview
            </span>
          </div>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 bg-slate-50/40 space-y-3">
        <div className="space-y-2">
          {STAGE3_CROSSWALK_PREVIEW.map((item, idx) => {
            const kField = byField[item.stage1FieldName];
            const val = kField?.value || "-";
            const hasVal = val !== "-";
            return (
              <div
                key={item.stage1FieldName}
                className="bg-white rounded-xl border border-slate-200/90 p-3 shadow-2xs space-y-2"
              >
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs font-bold text-slate-900">
                      {idx + 1}. {item.stage1Label}
                    </span>
                    <span className="text-[10px] font-mono text-slate-500 bg-slate-100 px-1.5 py-0.2 rounded border border-slate-200/80">
                      {item.stage1FieldName}
                    </span>
                  </div>
                  <span className="text-[10px] font-medium text-slate-500 bg-slate-50 border border-slate-200 px-2 py-0.5 rounded-full">
                    {item.comparisonRule}
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  {/* Left: Authentic Stage 1 Kuncian Value */}
                  <div
                    onClick={() => {
                      if (kField?.sourceDoc) {
                        onJumpToSourceDoc?.(kField.sourceDoc, kField.page || 1);
                      }
                    }}
                    className={`rounded-lg border border-slate-200 p-2.5 bg-white ${
                      kField?.sourceDoc ? "cursor-pointer hover:border-blue-400" : ""
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1 mb-1">
                      <span className="text-[10px] font-semibold text-slate-500">
                        Kuncian Stage 1 {kField?.sourceDocLabel && kField.sourceDocLabel !== "-" ? `• ${kField.sourceDocLabel}` : ""}
                      </span>
                      {kField && (
                        <span className="text-[9.5px] font-medium px-1.5 py-0.2 rounded bg-slate-100 text-slate-700 border border-slate-200">
                          {kField.resolutionLabel}
                        </span>
                      )}
                    </div>
                    <div
                      className={`text-xs break-words ${
                        hasVal ? "font-semibold text-slate-900" : "text-slate-400 italic"
                      }`}
                    >
                      {hasVal ? val : "Belum terisi di Stage 1"}
                    </div>
                  </div>

                  {/* Right: Planned Stage 2 Target */}
                  <div className="rounded-lg border border-dashed border-slate-300 p-2.5 bg-slate-50/60">
                    <div className="flex items-center justify-between gap-1 mb-1">
                      <span className="text-[10px] font-semibold text-slate-500">
                        Kuncian Stage 2 • {item.stage2TargetDoc}
                      </span>
                      <span className="text-[9.5px] font-medium text-slate-400">
                        Menunggu Stage 2
                      </span>
                    </div>
                    <div className="text-xs text-slate-500">
                      Target: <span className="font-mono">{item.stage2TargetField}</span>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {/* Full 34-field Data Kuncian Stage 1 collapsible inspection */}
        {stage1Kuncian && (
          <div className="bg-white rounded-xl border border-slate-200/90 overflow-hidden">
            <button
              type="button"
              onClick={() => setShowAll34Fields((v) => !v)}
              className="w-full px-3.5 py-2.5 flex items-center justify-between text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              <span>
                Seluruh Data Kuncian Stage 1 ({stage1Kuncian.fields.length} field)
              </span>
              <ChevronDown
                className={`w-4 h-4 text-slate-400 transition-transform ${
                  showAll34Fields ? "rotate-180" : ""
                }`}
              />
            </button>
            {showAll34Fields && (
              <div className="border-t border-slate-100 divide-y divide-slate-100">
                {stage1Kuncian.fields.map((f) => (
                  <div
                    key={f.fieldName}
                    className="px-3.5 py-2 flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0">
                      <span className="font-semibold text-slate-800">
                        {f.number}. {f.label}
                      </span>{" "}
                      <span className="font-mono text-[10px] text-slate-400">
                        {f.fieldName}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0 max-w-[55%]">
                      <span className="font-mono text-[11px] text-slate-800 truncate">
                        {f.value}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-slate-100 text-[10px] font-medium text-slate-600 border border-slate-200 shrink-0">
                        {f.sourceDocLabel}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export function Stage1KuncianSummaryModal({
  isOpen,
  onClose,
  batchId,
  stage1Kuncian,
  onOpenStage3Preview,
  onJumpToSourceDoc,
}: {
  isOpen: boolean;
  onClose: () => void;
  batchId: string;
  stage1Kuncian?: Stage1KuncianResolutionResult;
  onOpenStage3Preview?: () => void;
  onJumpToSourceDoc?: (docCode: string, page?: number) => void;
}) {
  if (!isOpen || !stage1Kuncian) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-2xl max-w-3xl w-full max-h-[85vh] flex flex-col shadow-2xl border border-slate-200 animate-in fade-in zoom-in-95 duration-150"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-100">
          <div>
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-slate-800" />
              <h4 className="font-bold text-sm text-slate-900">
                Data Kuncian Stage 1 — Batch #{batchId}
              </h4>
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                  stage1Kuncian.isLocked
                    ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                    : "bg-blue-50 text-blue-700 border-blue-200"
                }`}
              >
                {stage1Kuncian.isLocked ? "Terkunci (Saved)" : "Preview Live (Siap Dikunci)"}
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Nilai final pilihan Stage 1 ({stage1Kuncian.summary.filledFields}/{stage1Kuncian.summary.totalFields} field terisi) yang menjadi acuan di Stage 3.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
          {stage1Kuncian.fields.map((f) => (
            <div
              key={f.fieldName}
              className="px-5 py-2.5 flex items-center justify-between gap-4 hover:bg-slate-50/70"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="text-xs font-semibold text-slate-900">
                    {f.number}. {f.label}
                  </span>
                  <span className="text-[10px] font-mono text-slate-500 bg-slate-100 px-1.5 py-0.2 rounded">
                    {f.fieldName}
                  </span>
                </div>
                <div className="text-[11px] font-mono text-slate-700 mt-0.5 break-words">
                  {f.value}
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <span className="text-[10px] font-medium px-2 py-0.5 rounded-md bg-slate-50 border border-slate-200 text-slate-600">
                  {f.resolutionLabel}
                </span>
                {f.sourceDoc ? (
                  <button
                    type="button"
                    onClick={() => {
                      onJumpToSourceDoc?.(f.sourceDoc!, f.page || 1);
                      onClose();
                    }}
                    className="text-[10.5px] font-semibold px-2 py-0.5 rounded-md bg-slate-900 text-white hover:bg-slate-800 cursor-pointer"
                    title={`Buka dokumen ${f.sourceDocLabel}`}
                  >
                    {f.sourceDocLabel}
                  </button>
                ) : (
                  <span className="text-[10.5px] text-slate-400 px-2">-</span>
                )}
              </div>
            </div>
          ))}
        </div>

        <div className="px-5 py-3 border-t border-slate-100 flex items-center justify-between gap-2 bg-slate-50/70 rounded-b-2xl">
          <span className="text-[11px] text-slate-500">
            Kuncian otomatis aktif untuk field Match &amp; 1-Dokumen (Invoice → PL → B/L); field Mismatch dipilih manual via Patokan.
          </span>
          <div className="flex items-center gap-2 shrink-0">
            {onOpenStage3Preview && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenStage3Preview();
                }}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-white border border-slate-200 hover:bg-slate-100 text-slate-800 cursor-pointer"
              >
                Preview Stage 3
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white cursor-pointer"
            >
              Tutup
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
