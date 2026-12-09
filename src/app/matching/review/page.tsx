"use client";

import React, { useCallback, useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  CheckCircle2,
  Eye,
  EyeOff,
  FileSpreadsheet,
  Layers,
  Table2,
} from "lucide-react";
import DocumentReviewPanel from "../_components/DocumentReviewPanel";
import {
  SAMPLE_REVIEW_FIELDS,
  SAMPLE_REVIEW_TABLES,
  normalizeVisibleReviewTables,
  type ReviewTable,
  type SelectedReviewCell,
} from "../_components/documentReviewSampleData";

const SAMPLE_BL_EXTRA_ROW = {
  id: "bl-row-1",
  cells: {
    Spesifikasi: { value: "COLD ROLLED COIL / HOT ROLLED STEEL SHEET IN COIL", verified: true },
    Jumlah_Coil_Item: { value: "118" },
    Gross_Weight: { value: "1,053.689 MT", verified: true },
    Ukuran_Barang: { value: "-" },
  },
};

export default function DocumentReviewPreviewPage() {
  const [includeBlSample, setIncludeBlSample] = useState(false);
  const [selectedCell, setSelectedCell] = useState<SelectedReviewCell | null>(null);
  const [verifiedFieldState, setVerifiedFieldState] = useState<Record<string, boolean>>({});
  const [verifiedCellState, setVerifiedCellState] = useState<Record<string, boolean>>({});
  const [fullWidthTableIds, setFullWidthTableIds] = useState<Record<string, boolean>>({});
  const [lastActivity, setLastActivity] = useState<string>("Belum ada perubahan verifikasi");

  const tables = useMemo<ReviewTable[]>(() => {
    if (!includeBlSample) {
      return SAMPLE_REVIEW_TABLES;
    }

    return SAMPLE_REVIEW_TABLES.map((table) =>
      table.sourceDoc === "BL"
        ? { ...table, rows: [SAMPLE_BL_EXTRA_ROW] }
        : table
    );
  }, [includeBlSample]);

  const visibleTables = useMemo(
    () => normalizeVisibleReviewTables(tables),
    [tables]
  );

  const hasExpandedTable = useMemo(
    () =>
      visibleTables.some((table) => Boolean(fullWidthTableIds[table.id])),
    [fullWidthTableIds, visibleTables]
  );

  const handleVerifyFieldChange = useCallback(
    (fieldKey: string, itemId: string, verified: boolean) => {
      const compositeKey = `${fieldKey}::${itemId}`;
      setVerifiedFieldState((prev) => ({ ...prev, [compositeKey]: verified }));
      setLastActivity(
        `Field ${fieldKey} (${itemId}) ditandai ${verified ? "terverifikasi" : "belum terverifikasi"}`
      );
    },
    []
  );

  const handleVerifyCellChange = useCallback(
    (tableId: string, rowId: string, columnKey: string, verified: boolean) => {
      const compositeKey = `${tableId}::${rowId}::${columnKey}`;
      setVerifiedCellState((prev) => ({ ...prev, [compositeKey]: verified }));
      setLastActivity(
        `Sel ${columnKey} (${tableId} / ${rowId}) ditandai ${verified ? "terverifikasi" : "belum terverifikasi"}`
      );
    },
    []
  );

  const handleFullWidthChange = useCallback(
    (tableId: string, isFullWidth: boolean) => {
      setFullWidthTableIds((prev) => ({ ...prev, [tableId]: isFullWidth }));
    },
    []
  );

  const checkedFieldToggleCount = useMemo(
    () => Object.values(verifiedFieldState).filter(Boolean).length,
    [verifiedFieldState]
  );

  const checkedCellToggleCount = useMemo(
    () => Object.values(verifiedCellState).filter(Boolean).length,
    [verifiedCellState]
  );

  const expandedTableCount = useMemo(
    () =>
      visibleTables.filter((table) => Boolean(fullWidthTableIds[table.id])).length,
    [fullWidthTableIds, visibleTables]
  );

  return (
    <div className="flex h-full min-h-0 flex-col md:flex-row overflow-hidden bg-slate-50 text-slate-800">
      <div
        className={`shrink-0 md:h-full transition-[width] duration-200 ease-out ${
          hasExpandedTable
            ? "md:w-[680px] lg:w-[820px] xl:w-[920px]"
            : "md:w-[420px] lg:w-[460px]"
        }`}
      >
        <DocumentReviewPanel
          fields={SAMPLE_REVIEW_FIELDS}
          tables={tables}
          defaultOpenSection="fields"
          onSelectCell={setSelectedCell}
          onVerifyFieldChange={handleVerifyFieldChange}
          onVerifyCellChange={handleVerifyCellChange}
          onFullWidthChange={handleFullWidthChange}
          mobileTriggerLabel="Review Dokumen (Fields & Line Items)"
        />
      </div>

      <section className="flex-1 min-w-0 h-full overflow-y-auto p-5 md:p-7">
        <div className="mx-auto max-w-4xl space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200/90 bg-white px-5 py-4 shadow-sm">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-xs font-medium text-blue-700">
                <Layers className="h-3.5 w-3.5" />
                <span>Document Review Sidebar Preview</span>
              </div>
              <h1 className="text-lg font-semibold text-slate-900">
                Stage 1 Extraction Review &amp; Verification
              </h1>
              <p className="text-xs text-slate-500">
                Struktur panel kiri dengan akordeon saling eksklusif untuk{" "}
                <span className="font-medium text-slate-700">Fields</span> dan{" "}
                <span className="font-medium text-slate-700">Line items</span>.
              </p>
            </div>

            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setIncludeBlSample((prev) => !prev)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium transition-colors cursor-pointer ${
                  includeBlSample
                    ? "border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100/70"
                    : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                }`}
              >
                {includeBlSample ? (
                  <>
                    <EyeOff className="h-3.5 w-3.5" />
                    <span>Sembunyikan Table 3 (BL)</span>
                  </>
                ) : (
                  <>
                    <Eye className="h-3.5 w-3.5" />
                    <span>Uji Tampilkan Table 3 (BL)</span>
                  </>
                )}
              </button>

              <Link
                href="/matching"
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>Kembali ke Matching</span>
              </Link>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="rounded-xl border border-slate-200/90 bg-white p-4 shadow-sm">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Total Fields</span>
                <FileSpreadsheet className="h-4 w-4 text-blue-600" />
              </div>
              <div className="mt-2 text-2xl font-semibold text-slate-900">
                {SAMPLE_REVIEW_FIELDS.length}
              </div>
              <p className="mt-1 text-xs text-slate-500">
                Toggle terverifikasi sesi ini: {checkedFieldToggleCount}
              </p>
            </div>

            <div className="rounded-xl border border-slate-200/90 bg-white p-4 shadow-sm">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Tabel Aktif (Line items)</span>
                <Table2 className="h-4 w-4 text-emerald-600" />
              </div>
              <div className="mt-2 text-2xl font-semibold text-slate-900">
                {visibleTables.length} / {tables.length}
              </div>
              <p className="mt-1 text-xs text-slate-500">
                {includeBlSample
                  ? "Table 1, 2, dan 3 aktif ditampilkan"
                  : "Table 3 (BL) kosong — otomatis disembunyikan"}
              </p>
            </div>

            <div className="rounded-xl border border-slate-200/90 bg-white p-4 shadow-sm">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Mode Full Width</span>
                <CheckCircle2 className="h-4 w-4 text-indigo-600" />
              </div>
              <div className="mt-2 text-2xl font-semibold text-slate-900">
                {expandedTableCount}
              </div>
              <p className="mt-1 text-xs text-slate-500">
                Sel diperiksa sesi ini: {checkedCellToggleCount}
              </p>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200/90 bg-white p-5 shadow-sm">
            <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Selected Cell Inspector
                </h2>
                <p className="text-xs text-slate-500">
                  Klik sel mana saja pada tabel di bagian Line items untuk memeriksa detailnya.
                </p>
              </div>
              <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-medium text-slate-600">
                {lastActivity}
              </span>
            </div>

            {selectedCell ? (
              <dl className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="rounded-lg border border-slate-100 bg-slate-50/70 p-3">
                  <dt className="text-[11px] font-medium uppercase tracking-wide text-slate-400">
                    Tabel &amp; Baris
                  </dt>
                  <dd className="mt-1 text-sm font-medium text-slate-800">
                    {selectedCell.tableTitle} — Baris #{selectedCell.rowNumber}
                  </dd>
                </div>

                <div className="rounded-lg border border-slate-100 bg-slate-50/70 p-3">
                  <dt className="text-[11px] font-medium uppercase tracking-wide text-slate-400">
                    Kolom
                  </dt>
                  <dd className="mt-1 text-sm font-medium text-slate-800">
                    {selectedCell.columnLabel}{" "}
                    <span className="text-xs font-normal text-slate-400">
                      ({selectedCell.columnKey})
                    </span>
                  </dd>
                </div>

                <div className="rounded-lg border border-blue-100 bg-blue-50/40 p-3 sm:col-span-2">
                  <dt className="text-[11px] font-medium uppercase tracking-wide text-blue-600">
                    Nilai Lengkap Sel
                  </dt>
                  <dd className="mt-1 break-words whitespace-pre-wrap font-mono text-sm text-slate-900">
                    {selectedCell.value || "—"}
                  </dd>
                </div>
              </dl>
            ) : (
              <div className="mt-4 rounded-lg border border-dashed border-slate-200 bg-slate-50/60 px-4 py-6 text-center text-xs text-slate-500">
                Belum ada sel yang dipilih. Buka bagian{" "}
                <span className="font-semibold text-slate-700">Line items</span>{" "}
                di panel kiri lalu klik salah satu sel tabel.
              </div>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
