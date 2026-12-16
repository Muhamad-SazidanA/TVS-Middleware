"use client";

import React from "react";

export function MatchingTableRowsSkeleton({
  rows = 6,
  extraDocCols = 3,
}: {
  rows?: number;
  extraDocCols?: number;
}) {
  return (
    <>
      {Array.from({ length: rows }, (_, rowIdx) => (
        <tr key={rowIdx} className="animate-pulse" aria-hidden="true">
          {/* Checkbox */}
          <td className="py-3.5 px-3 text-center">
            <div className="w-4 h-4 rounded bg-slate-100 border border-slate-200 mx-auto" />
          </td>
          {/* No */}
          <td className="py-3.5 px-3 text-center">
            <div className="h-3 w-4 rounded bg-slate-100 mx-auto" />
          </td>
          {/* Preview Icon */}
          <td className="py-3.5 px-3 text-center">
            <div className="w-8 h-9 rounded-lg bg-slate-100 border border-slate-200/70 mx-auto" />
          </td>
          {/* Nama / No. Pengajuan */}
          <td className="py-3.5 px-4">
            <div className="space-y-1.5">
              <div className="h-3.5 w-36 rounded bg-slate-200/80" />
              <div className="h-2.5 w-20 rounded bg-slate-100" />
            </div>
          </td>
          {/* Status */}
          <td className="py-3.5 px-4 text-center">
            <div className="h-5 w-24 rounded-full bg-slate-100 border border-slate-200/70 mx-auto" />
          </td>
          {/* Ditugaskan ke */}
          <td className="py-3.5 px-4 text-center">
            <div className="h-4 w-20 rounded bg-slate-100 mx-auto" />
          </td>
          {/* Diunggah pada */}
          <td className="py-3.5 px-4 text-center">
            <div className="h-3 w-20 rounded bg-slate-100 mx-auto" />
          </td>
          {/* Doc columns (Invoice, Packing List, B/L, ...) */}
          {Array.from({ length: extraDocCols }, (__, colIdx) => (
            <td key={colIdx} className="py-3.5 px-4 text-center">
              <div className="h-5 w-16 rounded-full bg-slate-100 border border-slate-200/70 mx-auto" />
            </td>
          ))}
          {/* Frozen Action Column */}
          <td className="sticky right-0 z-10 py-3.5 px-4 bg-white border-l border-slate-100">
            <div className="flex items-center justify-center gap-1.5">
              <div className="w-7 h-7 rounded-lg bg-slate-100" />
              <div className="w-7 h-7 rounded-lg bg-slate-100" />
            </div>
          </td>
        </tr>
      ))}
    </>
  );
}

export function AllDataTableRowsSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <>
      {Array.from({ length: rows }, (_, rowIdx) => (
        <tr key={rowIdx} className="animate-pulse" aria-hidden="true">
          <td className="py-3.5 px-3 text-center">
            <div className="w-4 h-4 rounded bg-slate-100 border border-slate-200 mx-auto" />
          </td>
          <td className="py-3.5 px-2 text-center">
            <div className="h-3 w-4 rounded bg-slate-100 mx-auto" />
          </td>
          <td className="py-3.5 px-2 text-center">
            <div className="w-8 h-9 rounded-lg bg-slate-100 border border-slate-200/70 mx-auto" />
          </td>
          <td className="py-3.5 px-4">
            <div className="space-y-1.5">
              <div className="h-3.5 w-40 rounded bg-slate-200/80" />
              <div className="h-2.5 w-24 rounded bg-slate-100" />
            </div>
          </td>
          <td className="py-3.5 px-3">
            <div className="flex items-center gap-1">
              <div className="h-5 w-14 rounded-md bg-slate-100" />
              <div className="h-5 w-12 rounded-md bg-slate-100" />
              <div className="h-5 w-10 rounded-md bg-slate-100" />
            </div>
          </td>
          <td className="py-3.5 px-3">
            <div className="h-3.5 w-24 rounded bg-slate-100" />
          </td>
          <td className="py-3.5 px-3">
            <div className="h-3 w-20 rounded bg-slate-100" />
          </td>
          <td className="py-3.5 px-3 text-center">
            <div className="h-5 w-20 rounded-full bg-emerald-50 border border-emerald-200/70 mx-auto" />
          </td>
          <td className="py-3.5 px-4 text-right">
            <div className="flex items-center justify-end gap-1.5">
              <div className="h-7 w-16 rounded-lg bg-slate-100" />
              <div className="w-7 h-7 rounded-lg bg-slate-100" />
            </div>
          </td>
        </tr>
      ))}
    </>
  );
}

export function VendorListSkeleton({ count = 3 }: { count?: number }) {
  return (
    <div className="grid grid-cols-1 gap-3.5 animate-pulse" aria-hidden="true">
      {Array.from({ length: count }, (_, idx) => (
        <div
          key={idx}
          className="rounded-xl border border-slate-200/90 p-4 bg-white space-y-3"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-2 flex-1">
              <div className="flex items-center gap-2">
                <div className="h-4 w-48 rounded bg-slate-200/80" />
                <div className="h-4.5 w-12 rounded-full bg-emerald-50 border border-emerald-200/70" />
              </div>
              <div className="flex items-center gap-1.5 flex-wrap">
                <div className="h-3 w-16 rounded bg-slate-100" />
                <div className="h-5 w-28 rounded-md bg-slate-100 border border-slate-200/70" />
                <div className="h-5 w-24 rounded-md bg-slate-100 border border-slate-200/70" />
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <div className="h-7 w-16 rounded-lg bg-slate-100" />
              <div className="h-7 w-7 rounded-lg bg-slate-100" />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-2 border-t border-slate-100">
            {[0, 1, 2].map((c) => (
              <div
                key={c}
                className="rounded-lg border border-slate-200/70 bg-slate-50/70 p-2.5 space-y-1.5"
              >
                <div className="h-3 w-16 rounded bg-slate-200/80" />
                <div className="h-3 w-36 rounded bg-slate-100" />
                <div className="h-2.5 w-24 rounded bg-slate-100" />
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

export function EquivalencyGridSkeleton({ count = 4 }: { count?: number }) {
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 animate-pulse" aria-hidden="true">
      {Array.from({ length: count }, (_, idx) => (
        <div
          key={idx}
          className="bg-white rounded-xl border border-slate-200/90 p-4 space-y-3 shadow-2xs"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="space-y-1.5">
              <div className="flex items-center gap-2">
                <div className="h-4 w-36 rounded bg-slate-200/80" />
                <div className="h-4.5 w-16 rounded-full bg-blue-50 border border-blue-100" />
              </div>
              <div className="h-3 w-48 rounded bg-slate-100" />
            </div>
            <div className="flex items-center gap-1">
              <div className="w-7 h-7 rounded-lg bg-slate-100" />
              <div className="w-7 h-7 rounded-lg bg-slate-100" />
            </div>
          </div>
          <div className="flex flex-wrap gap-1.5 pt-2 border-t border-slate-100">
            <div className="h-6 w-28 rounded-md bg-slate-100" />
            <div className="h-6 w-32 rounded-md bg-slate-100" />
            <div className="h-6 w-24 rounded-md bg-slate-100" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function AuditFeedSkeleton({ count = 6 }: { count?: number }) {
  return (
    <div className="divide-y divide-slate-100 animate-pulse" aria-hidden="true">
      {Array.from({ length: count }, (_, idx) => (
        <div key={idx} className="p-4 flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 flex-1 min-w-0">
            <div className="w-8 h-8 rounded-full bg-slate-200/80 shrink-0" />
            <div className="space-y-2 flex-1 min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <div className="h-4 w-16 rounded-md bg-slate-100 border border-slate-200/70" />
                <div className="h-3.5 w-48 rounded bg-slate-200/80" />
              </div>
              <div className="h-3 w-3/4 rounded bg-slate-100" />
            </div>
          </div>
          <div className="space-y-1.5 flex flex-col items-end shrink-0">
            <div className="h-3 w-24 rounded bg-slate-100" />
            <div className="h-2.5 w-16 rounded bg-slate-100" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function MatchingPageRouteSkeleton() {
  return (
    <div className="h-screen flex flex-col bg-slate-50/70 overflow-hidden" aria-hidden="true">
      {/* Header */}
      <div className="h-14 bg-white border-b border-slate-200 px-5 flex items-center justify-between shrink-0 animate-pulse">
        <div className="space-y-1.5">
          <div className="h-4 w-36 rounded bg-slate-200/80" />
          <div className="h-2.5 w-52 rounded bg-slate-100" />
        </div>
        <div className="flex items-center gap-2">
          <div className="h-8 w-24 rounded-lg bg-slate-100" />
          <div className="h-8 w-28 rounded-lg bg-slate-200/70" />
        </div>
      </div>

      {/* Tabs & Search Toolbar */}
      <div className="p-4 sm:p-5 flex-1 min-h-0 flex flex-col gap-3.5 overflow-hidden">
        <div className="bg-white rounded-2xl border border-slate-200 p-3 flex flex-wrap items-center justify-between gap-2.5 animate-pulse">
          <div className="flex items-center gap-1.5">
            <div className="h-7 w-14 rounded-lg bg-slate-900/15" />
            <div className="h-7 w-28 rounded-lg bg-slate-100" />
            <div className="h-7 w-20 rounded-lg bg-slate-100" />
            <div className="h-7 w-20 rounded-lg bg-slate-100" />
          </div>
          <div className="flex items-center gap-2">
            <div className="h-8 w-56 rounded-xl bg-slate-100" />
            <div className="h-8 w-24 rounded-xl bg-slate-100" />
          </div>
        </div>

        {/* Table Shell */}
        <div className="flex-1 min-h-0 bg-white rounded-2xl border border-slate-200 overflow-hidden">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 animate-pulse">
                <th className="py-3.5 px-3 w-11"><div className="h-3 w-4 rounded bg-slate-200/80 mx-auto" /></th>
                <th className="py-3.5 px-3 w-12"><div className="h-3 w-5 rounded bg-slate-200/80 mx-auto" /></th>
                <th className="py-3.5 px-3 w-14"><div className="h-3 w-10 rounded bg-slate-200/80 mx-auto" /></th>
                <th className="py-3.5 px-4"><div className="h-3 w-28 rounded bg-slate-200/80" /></th>
                <th className="py-3.5 px-4"><div className="h-3 w-16 rounded bg-slate-200/80 mx-auto" /></th>
                <th className="py-3.5 px-4"><div className="h-3 w-20 rounded bg-slate-200/80 mx-auto" /></th>
                <th className="py-3.5 px-4"><div className="h-3 w-20 rounded bg-slate-200/80 mx-auto" /></th>
                <th className="py-3.5 px-4"><div className="h-3 w-16 rounded bg-slate-200/80 mx-auto" /></th>
                <th className="py-3.5 px-4"><div className="h-3 w-20 rounded bg-slate-200/80 mx-auto" /></th>
                <th className="py-3.5 px-4"><div className="h-3 w-12 rounded bg-slate-200/80 mx-auto" /></th>
                <th className="py-3.5 px-4"><div className="h-3 w-12 rounded bg-slate-200/80 mx-auto" /></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              <MatchingTableRowsSkeleton rows={7} extraDocCols={3} />
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

export function AllDataPageRouteSkeleton() {
  return (
    <div className="h-screen flex flex-col bg-slate-50/70 overflow-hidden" aria-hidden="true">
      <div className="h-14 bg-white border-b border-slate-200 px-5 flex items-center justify-between shrink-0 animate-pulse">
        <div className="space-y-1.5">
          <div className="h-4 w-44 rounded bg-slate-200/80" />
          <div className="h-2.5 w-60 rounded bg-slate-100" />
        </div>
        <div className="flex items-center gap-2">
          <div className="h-8 w-24 rounded-lg bg-slate-100" />
          <div className="h-8 w-36 rounded-lg bg-emerald-100" />
        </div>
      </div>

      <div className="bg-white border-b border-slate-200 px-5 py-3 flex flex-wrap items-center justify-between gap-3 animate-pulse">
        <div className="flex items-center gap-2.5 flex-wrap">
          <div className="h-8 w-52 rounded-xl bg-slate-100" />
          <div className="h-8 w-64 rounded-xl bg-slate-100" />
          <div className="h-8 w-60 rounded-xl bg-slate-100" />
        </div>
        <div className="h-4 w-40 rounded bg-slate-100" />
      </div>

      <div className="flex-1 overflow-hidden p-4 sm:p-6">
        <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 animate-pulse">
                <th className="py-3 px-3 w-11"><div className="h-3 w-4 rounded bg-slate-200/80 mx-auto" /></th>
                <th className="py-3 px-2 w-10"><div className="h-3 w-5 rounded bg-slate-200/80 mx-auto" /></th>
                <th className="py-3 px-2 w-14"><div className="h-3 w-10 rounded bg-slate-200/80 mx-auto" /></th>
                <th className="py-3 px-4"><div className="h-3 w-28 rounded bg-slate-200/80" /></th>
                <th className="py-3 px-3"><div className="h-3 w-28 rounded bg-slate-200/80" /></th>
                <th className="py-3 px-3"><div className="h-3 w-20 rounded bg-slate-200/80" /></th>
                <th className="py-3 px-3"><div className="h-3 w-24 rounded bg-slate-200/80" /></th>
                <th className="py-3 px-3"><div className="h-3 w-24 rounded bg-slate-200/80 mx-auto" /></th>
                <th className="py-3 px-4"><div className="h-3 w-12 rounded bg-slate-200/80 ml-auto" /></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              <AllDataTableRowsSkeleton rows={7} />
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

export function ManageSystemRouteSkeleton() {
  return (
    <div className="h-screen flex flex-col bg-slate-50/70 p-4 sm:p-5 gap-3.5 overflow-hidden" aria-hidden="true">
      <div className="shrink-0 space-y-3 animate-pulse">
        <div className="pb-3 border-b border-slate-200 flex items-center justify-between">
          <div className="space-y-1.5">
            <div className="h-5 w-44 rounded bg-slate-200/80" />
            <div className="h-3 w-72 rounded bg-slate-100" />
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          {[0, 1, 2, 3, 4].map((t) => (
            <div key={t} className="h-8 w-28 rounded-lg bg-white border border-slate-200" />
          ))}
        </div>
      </div>

      <div className="flex-1 min-h-0 flex flex-col gap-3.5 animate-pulse">
        <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
          <div className="h-4 w-48 rounded bg-slate-200/80" />
          <div className="h-3 w-72 rounded bg-slate-100" />
          <div className="h-9 max-w-xl rounded-lg bg-slate-100" />
        </div>
        <div className="flex-1 bg-white rounded-xl border border-slate-200 p-5">
          <EquivalencyGridSkeleton count={4} />
        </div>
      </div>
    </div>
  );
}

export function UploadPageRouteSkeleton() {
  return (
    <div className="flex-1 min-h-0 h-screen flex flex-col overflow-hidden bg-slate-50/70" aria-hidden="true">
      <div className="shrink-0 px-4 sm:px-5 pt-4 sm:pt-5 pb-3 animate-pulse">
        <div className="flex items-center justify-between gap-3 pb-3 border-b border-slate-200">
          <div className="space-y-1.5">
            <div className="h-5 w-40 rounded bg-slate-200/80" />
            <div className="h-3 w-80 max-w-full rounded bg-slate-100" />
          </div>
          <div className="hidden md:flex items-center gap-1.5">
            <div className="h-7 w-28 rounded-lg bg-slate-200/80" />
            <div className="h-7 w-44 rounded-lg bg-slate-100" />
            <div className="h-7 w-40 rounded-lg bg-slate-100" />
          </div>
        </div>
      </div>

      <div className="flex-1 min-h-0 px-4 sm:px-5 pb-5 pt-1 animate-pulse">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 items-start">
          <div className="lg:col-span-9 grid grid-cols-1 md:grid-cols-3 gap-3">
            {[0, 1, 2].map((card) => (
              <div key={card} className="bg-white rounded-xl border border-slate-200 p-3.5 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="h-4 w-28 rounded bg-slate-200/80" />
                  <div className="h-4 w-12 rounded-full bg-slate-100" />
                </div>
                <div className="h-24 rounded-lg border-2 border-dashed border-slate-200 bg-slate-50/70" />
              </div>
            ))}
          </div>
          <div className="lg:col-span-3 bg-white rounded-xl border border-slate-200 p-3.5 space-y-3">
            <div className="h-4 w-32 rounded bg-slate-200/80" />
            <div className="space-y-2">
              {[0, 1, 2].map((r) => (
                <div key={r} className="h-7 rounded-lg bg-slate-100" />
              ))}
            </div>
            <div className="h-16 rounded-lg bg-slate-50 border border-slate-200/70" />
            <div className="h-9 rounded-lg bg-slate-200/80" />
          </div>
        </div>
      </div>
    </div>
  );
}
