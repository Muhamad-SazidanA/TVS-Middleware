"use client";

import React, { useState, useMemo, useEffect, useId, useRef } from "react";
import {
  Check,
  ChevronDown,
  Maximize2,
  Minimize2,
  MoreVertical,
  PanelLeftOpen,
  Pencil,
  X,
} from "lucide-react";
import {
  normalizeVisibleReviewTables,
  orderReviewTableColumns,
  type ReviewField,
  type ReviewTable,
  type ReviewTableCell,
  type ReviewTableRow,
  type SelectedReviewCell,
} from "./documentReviewSampleData";

const FIELD_COLOR_PALETTE = [
  "#059669", // emerald-600
  "#0D9488", // teal-600
  "#0284C7", // sky-600
  "#06B6D4", // cyan-500
  "#7C3AED", // violet-600
  "#4F46E5", // indigo-600
  "#DB2777", // pink-600
  "#0F172A", // slate-900
  "#65A30D", // lime-600
  "#9333EA", // purple-600
  "#16A34A", // green-600
  "#D97706", // amber-600
];

type OpenSection = "fields" | "line-items" | null;

type ActiveMenu =
  | { type: "table"; tableId: string }
  | { type: "column"; tableId: string; columnKey: string }
  | { type: "row"; tableId: string; rowId: string }
  | null;

export interface DocumentReviewPanelProps {
  /** Extracted key-value fields shown in the "Fields" accordion section. */
  fields: ReviewField[];
  /** Extracted tables (`Invoice`, `Packing list`, `BL`). Empty tables are hidden automatically. */
  tables: ReviewTable[];
  /** Default open accordion section ("fields" by default per spec). */
  defaultOpenSection?: OpenSection;
  /** Controlled selected cell key (`tableId::rowId::columnKey`), if managed externally. */
  onSelectCell?: (cell: SelectedReviewCell | null) => void;
  /** Optional listener when any field verification state changes. */
  onVerifyFieldChange?: (fieldKey: string, itemId: string, verified: boolean) => void;
  /** Optional listener when any table cell verification state changes. */
  onVerifyCellChange?: (
    tableId: string,
    rowId: string,
    columnKey: string,
    verified: boolean
  ) => void;
  /** Optional listener when a table's "Full width" toggle changes. */
  onFullWidthChange?: (tableId: string, isFullWidth: boolean) => void;
  /** Label shown in mobile drawer toggle trigger on narrow screens. */
  mobileTriggerLabel?: string;
  className?: string;
}

function resolveCellValue(rawCell: string | ReviewTableCell | undefined): string {
  if (rawCell === undefined) return "-";
  if (typeof rawCell === "string") return rawCell;
  return rawCell.value || "-";
}

function resolveCellVerified(rawCell: string | ReviewTableCell | undefined): boolean {
  if (!rawCell || typeof rawCell === "string") return false;
  return Boolean(rawCell.verified);
}

function makeCellKey(tableId: string, rowId: string, columnKey: string): string {
  return `${tableId}::${rowId}::${columnKey}`;
}

export default function DocumentReviewPanel({
  fields,
  tables,
  defaultOpenSection = "fields",
  onSelectCell,
  onVerifyFieldChange,
  onVerifyCellChange,
  onFullWidthChange,
  mobileTriggerLabel = "Data Ekstraksi",
  className = "",
}: DocumentReviewPanelProps) {
  const fieldsHeadingId = useId();
  const fieldsContentId = useId();
  const lineItemsHeadingId = useId();
  const lineItemsContentId = useId();

  // Mutual-exclusive accordion state (`"fields"` open by default; clicking active closes both)
  const [openSection, setOpenSection] = useState<OpenSection>(defaultOpenSection);
  const [drawerOpen, setDrawerOpen] = useState<boolean>(false);

  // Header pencil edit mode toggles per section
  const [editMode, setEditMode] = useState<{ fields: boolean; lineItems: boolean }>({
    fields: false,
    lineItems: false,
  });

  // Inline edited local overrides (when pencil edit mode is active)
  const [editedFieldValues, setEditedFieldValues] = useState<Record<string, string>>({});
  const [editedCellValues, setEditedCellValues] = useState<Record<string, string>>({});
  const [inlineEditingTarget, setInlineEditingTarget] = useState<string | null>(null);
  const [inlineDraftValue, setInlineDraftValue] = useState<string>("");

  // Verified state per field entry (`fieldKey::itemId`) and per table cell (`tableId::rowId::colKey`)
  const [verifiedFields, setVerifiedFields] = useState<Record<string, boolean>>(() => {
    const initial: Record<string, boolean> = {};
    for (const f of fields) {
      if (Array.isArray(f.items) && f.items.length > 0) {
        for (const item of f.items) {
          if (item.verified) initial[`${f.key}::${item.id}`] = true;
        }
      } else if (f.verified) {
        initial[`${f.key}::single`] = true;
      }
    }
    return initial;
  });

  const [verifiedCells, setVerifiedCells] = useState<Record<string, boolean>>(() => {
    const initial: Record<string, boolean> = {};
    for (const table of tables) {
      for (const row of table.rows || []) {
        for (const [colKey, cellVal] of Object.entries(row.cells || {})) {
          if (resolveCellVerified(cellVal)) {
            initial[makeCellKey(table.id, row.id, colKey)] = true;
          }
        }
      }
    }
    return initial;
  });

  // Per-table Full Width toggle state & selected cell highlight
  const [fullWidthTables, setFullWidthTables] = useState<Record<string, boolean>>({});
  const [selectedCellKey, setSelectedCellKey] = useState<string | null>(null);
  const [activeMenu, setActiveMenu] = useState<ActiveMenu>(null);
  const menuContainerRef = useRef<HTMLDivElement | null>(null);

  // Filter out empty tables and preserve fixed order (Invoice -> Packing list -> BL)
  const visibleTables = useMemo(() => normalizeVisibleReviewTables(tables), [tables]);

  useEffect(() => {
    if (!drawerOpen) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDrawerOpen(false);
    };
    window.addEventListener("keydown", handleEsc);
    return () => window.removeEventListener("keydown", handleEsc);
  }, [drawerOpen]);

  useEffect(() => {
    if (!activeMenu) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (
        menuContainerRef.current &&
        !menuContainerRef.current.contains(e.target as Node)
      ) {
        setActiveMenu(null);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setActiveMenu(null);
    };
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleEsc);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleEsc);
    };
  }, [activeMenu]);

  const toggleSection = (section: "fields" | "line-items") => {
    setActiveMenu(null);
    setOpenSection((prev) => (prev === section ? null : section));
  };

  const handleToggleFieldVerify = (fieldKey: string, itemId: string) => {
    const mapKey = `${fieldKey}::${itemId}`;
    setVerifiedFields((prev) => {
      const nextVal = !prev[mapKey];
      onVerifyFieldChange?.(fieldKey, itemId, nextVal);
      return { ...prev, [mapKey]: nextVal };
    });
  };

  const handleToggleCellVerify = (
    tableId: string,
    rowId: string,
    columnKey: string
  ) => {
    const key = makeCellKey(tableId, rowId, columnKey);
    setVerifiedCells((prev) => {
      const nextVal = !prev[key];
      onVerifyCellChange?.(tableId, rowId, columnKey, nextVal);
      return { ...prev, [key]: nextVal };
    });
  };

  const handleBulkVerifyTable = (table: ReviewTable, nextState: boolean) => {
    const cols = orderReviewTableColumns(table.columns).filter(
      (c) => c.verifiable !== false
    );
    setVerifiedCells((prev) => {
      const next = { ...prev };
      for (const row of table.rows) {
        for (const col of cols) {
          next[makeCellKey(table.id, row.id, col.key)] = nextState;
          onVerifyCellChange?.(table.id, row.id, col.key, nextState);
        }
      }
      return next;
    });
    setActiveMenu(null);
  };

  const handleBulkVerifyColumn = (
    table: ReviewTable,
    columnKey: string,
    nextState: boolean
  ) => {
    setVerifiedCells((prev) => {
      const next = { ...prev };
      for (const row of table.rows) {
        next[makeCellKey(table.id, row.id, columnKey)] = nextState;
        onVerifyCellChange?.(table.id, row.id, columnKey, nextState);
      }
      return next;
    });
    setActiveMenu(null);
  };

  const handleBulkVerifyRow = (
    table: ReviewTable,
    row: ReviewTableRow,
    nextState: boolean
  ) => {
    const cols = orderReviewTableColumns(table.columns).filter(
      (c) => c.verifiable !== false
    );
    setVerifiedCells((prev) => {
      const next = { ...prev };
      for (const col of cols) {
        next[makeCellKey(table.id, row.id, col.key)] = nextState;
        onVerifyCellChange?.(table.id, row.id, col.key, nextState);
      }
      return next;
    });
    setActiveMenu(null);
  };

  const copyTextSafe = (text: string) => {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text).catch(() => {});
    }
    setActiveMenu(null);
  };

  const handleToggleFullWidth = (tableId: string) => {
    setFullWidthTables((prev) => {
      const nextVal = !prev[tableId];
      onFullWidthChange?.(tableId, nextVal);
      return { ...prev, [tableId]: nextVal };
    });
  };

  const commitInlineFieldEdit = (fieldMapKey: string) => {
    setEditedFieldValues((prev) => ({ ...prev, [fieldMapKey]: inlineDraftValue }));
    setInlineEditingTarget(null);
  };

  const commitInlineCellEdit = (cellMapKey: string) => {
    setEditedCellValues((prev) => ({ ...prev, [cellMapKey]: inlineDraftValue }));
    setInlineEditingTarget(null);
  };

  const isFieldsOpen = openSection === "fields";
  const isLineItemsOpen = openSection === "line-items";

  const renderCheckButton = (params: {
    verified: boolean;
    label: string;
    onClick: (e: React.MouseEvent) => void;
    compact?: boolean;
  }) => (
    <button
      type="button"
      aria-pressed={params.verified}
      aria-label={params.label}
      onClick={params.onClick}
      className={`${
        params.compact ? "w-5 h-5" : "w-5.5 h-5.5"
      } rounded-full border inline-flex items-center justify-center shrink-0 transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/30 ${
        params.verified
          ? "bg-emerald-600 border-emerald-600 text-white shadow-2xs hover:bg-emerald-700"
          : "bg-white border-slate-300 text-slate-400 hover:border-emerald-400 hover:text-emerald-600 hover:bg-emerald-50/50"
      }`}
      title={params.verified ? "Terverifikasi (klik untuk batal)" : "Tandai terverifikasi"}
    >
      <Check
        className={`${params.compact ? "w-3 h-3" : "w-3.5 h-3.5"} ${
          params.verified ? "stroke-[2.5]" : "stroke-[1.75]"
        }`}
      />
    </button>
  );

  const renderPanelContent = (isInsideDrawer: boolean) => (
    <div
      ref={isInsideDrawer ? undefined : menuContainerRef}
      className="flex flex-col h-full w-full bg-white text-slate-800 overflow-hidden"
    >
      {/* Mobile Drawer Top Header Bar */}
      {isInsideDrawer && (
        <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200/80 bg-slate-50/80 shrink-0">
          <span className="text-xs font-bold uppercase tracking-wider text-slate-700">
            Review Dokumen Ekstraksi
          </span>
          <button
            type="button"
            onClick={() => setDrawerOpen(false)}
            aria-label="Tutup panel review"
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-200/60 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Vertically Scrollable Accordion Body (never scrolls horizontally) */}
      <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden flex flex-col divide-y divide-slate-200/80">
        {/* SECTION 1: FIELDS */}
        <section aria-labelledby={fieldsHeadingId} className="shrink-0">
          <div className="sticky top-0 z-20 flex items-center justify-between px-4 py-2.5 bg-white/95 backdrop-blur-xs border-b border-slate-200/80">
            <div className="flex items-center gap-1.5 min-w-0">
              <button
                id={fieldsHeadingId}
                type="button"
                aria-expanded={isFieldsOpen}
                aria-controls={fieldsContentId}
                onClick={() => toggleSection("fields")}
                className="text-left text-[13px] font-semibold text-slate-900 hover:text-slate-700 py-0.5 px-1 -ml-1 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900/15 cursor-pointer"
              >
                Fields
              </button>
              <button
                type="button"
                aria-label="Toggle edit mode Fields"
                aria-pressed={editMode.fields}
                onClick={() =>
                  setEditMode((prev) => ({ ...prev, fields: !prev.fields }))
                }
                title={editMode.fields ? "Nonaktifkan mode edit Fields" : "Aktifkan mode edit Fields"}
                className={`p-1 rounded-md transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900/15 ${
                  editMode.fields
                    ? "bg-slate-100 text-slate-900 ring-1 ring-slate-300"
                    : "text-slate-400 hover:text-slate-700 hover:bg-slate-100"
                }`}
              >
                <Pencil className="w-3.5 h-3.5" />
              </button>
            </div>

            <button
              type="button"
              aria-expanded={isFieldsOpen}
              aria-controls={fieldsContentId}
              aria-label={isFieldsOpen ? "Tutup bagian Fields" : "Buka bagian Fields"}
              onClick={() => toggleSection("fields")}
              className="flex-1 flex items-center justify-end py-0.5 text-slate-500 hover:text-slate-800 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900/15 rounded"
            >
              <ChevronDown
                className={`w-4 h-4 transition-transform duration-200 ease-out ${
                  isFieldsOpen ? "rotate-0" : "-rotate-90"
                }`}
              />
            </button>
          </div>

          <div
            id={fieldsContentId}
            role="region"
            aria-labelledby={fieldsHeadingId}
            aria-hidden={!isFieldsOpen}
            className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out ${
              isFieldsOpen ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"
            }`}
          >
            <div className="overflow-hidden min-h-0">
              <div className="divide-y divide-slate-200/60 bg-white">
                {fields.map((field, fIdx) => {
                  const barColor =
                    field.color || FIELD_COLOR_PALETTE[fIdx % FIELD_COLOR_PALETTE.length]!;
                  const displayLabel =
                    field.label ||
                    (field.items && field.items.length > 1
                      ? `${field.key} (${field.items.length})`
                      : field.key);

                  const fieldEntries =
                    field.items && field.items.length > 0
                      ? field.items
                      : [{ id: "single", value: field.value ?? "-", verified: field.verified }];

                  return (
                    <div
                      key={field.key}
                      className="px-4 py-2.5 flex flex-col sm:flex-row sm:items-start gap-2 sm:gap-3 hover:bg-slate-50/60 transition-colors"
                    >
                      {/* Left column: thin accent bar + muted field key */}
                      <div className="flex items-center sm:items-stretch gap-2.5 sm:w-[155px] md:w-[165px] shrink-0 min-w-0">
                        <span
                          aria-hidden="true"
                          className="w-[3px] min-h-[18px] rounded-full shrink-0"
                          style={{ backgroundColor: barColor }}
                        />
                        <span className="text-[11.5px] font-medium text-slate-500 break-words leading-snug pt-0.5">
                          {displayLabel}
                        </span>
                      </div>

                      {/* Right column: single or stacked multi-item values + independent check buttons */}
                      <div className="flex-1 min-w-0 divide-y divide-slate-100">
                        {fieldEntries.map((entry, entryIdx) => {
                          const mapKey = `${field.key}::${entry.id}`;
                          const currentValue =
                            editedFieldValues[mapKey] !== undefined
                              ? editedFieldValues[mapKey]!
                              : entry.value;
                          const isVerified = Boolean(verifiedFields[mapKey]);
                          const isInlineEditing = inlineEditingTarget === `field::${mapKey}`;

                          return (
                            <div
                              key={entry.id}
                              className={`flex items-start justify-between gap-2.5 ${
                                entryIdx > 0 ? "pt-2.5 mt-2.5" : ""
                              }`}
                            >
                              <div className="flex-1 min-w-0">
                                {isInlineEditing ? (
                                  <div className="space-y-1.5">
                                    <textarea
                                      value={inlineDraftValue}
                                      onChange={(e) => setInlineDraftValue(e.target.value)}
                                      onKeyDown={(e) => {
                                        if (e.key === "Escape") setInlineEditingTarget(null);
                                        if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                                          commitInlineFieldEdit(mapKey);
                                        }
                                      }}
                                      rows={Math.min(6, Math.max(2, inlineDraftValue.split("\n").length))}
                                      className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-800 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
                                      autoFocus
                                    />
                                    <div className="flex items-center gap-1.5">
                                      <button
                                        type="button"
                                        onClick={() => commitInlineFieldEdit(mapKey)}
                                        className="px-2 py-0.5 rounded text-[10.5px] font-semibold bg-slate-900 text-white hover:bg-slate-800 cursor-pointer"
                                      >
                                        Simpan
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setInlineEditingTarget(null)}
                                        className="px-2 py-0.5 rounded text-[10.5px] font-medium text-slate-600 hover:bg-slate-100 cursor-pointer"
                                      >
                                        Batal
                                      </button>
                                    </div>
                                  </div>
                                ) : (
                                  <div
                                    onClick={() => {
                                      if (!editMode.fields) return;
                                      setInlineEditingTarget(`field::${mapKey}`);
                                      setInlineDraftValue(currentValue);
                                    }}
                                    className={`text-xs text-slate-800 whitespace-pre-line break-words leading-relaxed ${
                                      editMode.fields
                                        ? "cursor-text rounded px-1.5 py-0.5 -mx-1.5 hover:bg-slate-100 border border-dashed border-slate-300"
                                        : ""
                                    }`}
                                    title={editMode.fields ? "Klik untuk mengedit nilai" : undefined}
                                  >
                                    {currentValue}
                                  </div>
                                )}
                              </div>

                              <div className="pt-0.5 shrink-0">
                                {renderCheckButton({
                                  verified: isVerified,
                                  label: `Verifikasi ${displayLabel}${
                                    fieldEntries.length > 1 ? ` grup ${entryIdx + 1}` : ""
                                  }`,
                                  onClick: (e) => {
                                    e.stopPropagation();
                                    handleToggleFieldVerify(field.key, entry.id);
                                  },
                                })}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </section>

        {/* SECTION 2: LINE ITEMS */}
        <section aria-labelledby={lineItemsHeadingId} className="shrink-0">
          <div className="sticky top-0 z-20 flex items-center justify-between px-4 py-2.5 bg-white/95 backdrop-blur-xs border-b border-slate-200/80">
            <div className="flex items-center gap-1.5 min-w-0">
              <button
                id={lineItemsHeadingId}
                type="button"
                aria-expanded={isLineItemsOpen}
                aria-controls={lineItemsContentId}
                onClick={() => toggleSection("line-items")}
                className="text-left text-[13px] font-semibold text-slate-900 hover:text-slate-700 py-0.5 px-1 -ml-1 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900/15 cursor-pointer"
              >
                Line items
              </button>
              <button
                type="button"
                aria-label="Toggle edit mode Line items"
                aria-pressed={editMode.lineItems}
                onClick={() =>
                  setEditMode((prev) => ({ ...prev, lineItems: !prev.lineItems }))
                }
                title={
                  editMode.lineItems
                    ? "Nonaktifkan mode edit Line items"
                    : "Aktifkan mode edit Line items"
                }
                className={`p-1 rounded-md transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900/15 ${
                  editMode.lineItems
                    ? "bg-slate-100 text-slate-900 ring-1 ring-slate-300"
                    : "text-slate-400 hover:text-slate-700 hover:bg-slate-100"
                }`}
              >
                <Pencil className="w-3.5 h-3.5" />
              </button>
            </div>

            <button
              type="button"
              aria-expanded={isLineItemsOpen}
              aria-controls={lineItemsContentId}
              aria-label={isLineItemsOpen ? "Tutup bagian Line items" : "Buka bagian Line items"}
              onClick={() => toggleSection("line-items")}
              className="flex-1 flex items-center justify-end py-0.5 text-slate-500 hover:text-slate-800 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900/15 rounded"
            >
              <ChevronDown
                className={`w-4 h-4 transition-transform duration-200 ease-out ${
                  isLineItemsOpen ? "rotate-0" : "-rotate-90"
                }`}
              />
            </button>
          </div>

          <div
            id={lineItemsContentId}
            role="region"
            aria-labelledby={lineItemsHeadingId}
            aria-hidden={!isLineItemsOpen}
            className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out ${
              isLineItemsOpen ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"
            }`}
          >
            <div className="overflow-hidden min-h-0">
              <div className="p-3 sm:p-4 space-y-6 bg-slate-50/40">
                {visibleTables.map((table) => {
                  const orderedCols = orderReviewTableColumns(table.columns);
                  const isFullWidth = Boolean(fullWidthTables[table.id]);
                  const isTableMenuOpen =
                    activeMenu?.type === "table" && activeMenu.tableId === table.id;

                  return (
                    <div key={table.id} className="space-y-2 min-w-0">
                      {/* Per-Table Heading Row: Title + Kebab on left, Full Width toggle on right */}
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 relative">
                          <span className="text-xs font-semibold text-slate-900">
                            {table.title}
                          </span>
                          <span className="text-[10px] font-medium text-slate-500 bg-slate-100 border border-slate-200/80 px-1.5 py-0.2 rounded">
                            {table.sourceDoc}
                          </span>
                          <button
                            type="button"
                            aria-haspopup="menu"
                            aria-expanded={isTableMenuOpen}
                            aria-label={`Menu opsi ${table.title}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              setActiveMenu(
                                isTableMenuOpen ? null : { type: "table", tableId: table.id }
                              );
                            }}
                            className="p-1 rounded-md border border-slate-200/80 bg-white text-slate-500 hover:text-slate-800 hover:bg-slate-50 transition-colors cursor-pointer"
                          >
                            <MoreVertical className="w-3.5 h-3.5" />
                          </button>

                          {isTableMenuOpen && (
                            <div
                              role="menu"
                              className="absolute left-0 top-full mt-1 z-30 w-44 rounded-xl border border-slate-200 bg-white shadow-lg py-1 text-[11.5px]"
                            >
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => handleBulkVerifyTable(table, true)}
                                className="w-full text-left px-3 py-1.5 text-slate-700 hover:bg-slate-50 cursor-pointer"
                              >
                                Verifikasi semua sel
                              </button>
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => handleBulkVerifyTable(table, false)}
                                className="w-full text-left px-3 py-1.5 text-slate-700 hover:bg-slate-50 cursor-pointer"
                              >
                                Reset verifikasi tabel
                              </button>
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                  const headerLine = orderedCols.map((c) => c.label).join("\t");
                                  const bodyLines = table.rows.map((r) =>
                                    orderedCols
                                      .map((c) =>
                                        editedCellValues[makeCellKey(table.id, r.id, c.key)] ??
                                        resolveCellValue(r.cells[c.key])
                                      )
                                      .join("\t")
                                  );
                                  copyTextSafe([headerLine, ...bodyLines].join("\n"));
                                }}
                                className="w-full text-left px-3 py-1.5 text-slate-700 hover:bg-slate-50 cursor-pointer"
                              >
                                Salin tabel (TSV)
                              </button>
                            </div>
                          )}
                        </div>

                        <button
                          type="button"
                          aria-pressed={isFullWidth}
                          onClick={() => handleToggleFullWidth(table.id)}
                          className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-lg text-[11px] font-medium border transition-colors cursor-pointer ${
                            isFullWidth
                              ? "bg-slate-900 text-white border-slate-900"
                              : "bg-white text-slate-600 hover:text-slate-900 border-slate-200/90 hover:bg-slate-50"
                          }`}
                          title={isFullWidth ? "Kembalikan lebar natural tabel" : "Perluas tabel mengisi lebar panel"}
                        >
                          {isFullWidth ? (
                            <Minimize2 className="w-3 h-3" />
                          ) : (
                            <Maximize2 className="w-3 h-3" />
                          )}
                          <span>Full width</span>
                        </button>
                      </div>

                      {/* Own Horizontal Scroll Wrapper (bottom thin scrollbar, panel never scrolls sideways) */}
                      <div className="w-full overflow-x-auto rounded-xl border border-slate-200/90 bg-white shadow-2xs">
                        <table
                          className={`${
                            isFullWidth ? "w-full table-auto" : "w-max min-w-full"
                          } text-left border-collapse text-xs`}
                        >
                          <thead>
                            <tr className="sticky top-0 z-10 bg-slate-50/95 backdrop-blur-xs border-b border-slate-200 text-[11.5px] font-semibold text-slate-700">
                              <th className="py-2 px-2.5 w-10 text-center text-slate-500 border-r border-slate-200/70 select-none">
                                #
                              </th>
                              {orderedCols.map((col, colIdx) => {
                                const colColor =
                                  col.color ||
                                  FIELD_COLOR_PALETTE[(colIdx + 4) % FIELD_COLOR_PALETTE.length]!;
                                const isColMenuOpen =
                                  activeMenu?.type === "column" &&
                                  activeMenu.tableId === table.id &&
                                  activeMenu.columnKey === col.key;

                                return (
                                  <th
                                    key={col.key}
                                    className="py-2 px-2.5 border-r border-slate-200/70 last:border-r-0 relative whitespace-nowrap"
                                  >
                                    <div className="flex items-center justify-between gap-2">
                                      <div className="flex items-center gap-1.5 min-w-0">
                                        <span
                                          aria-hidden="true"
                                          className="w-[3px] h-3.5 rounded-full shrink-0"
                                          style={{ backgroundColor: colColor }}
                                        />
                                        <span className="truncate">{col.label}</span>
                                      </div>

                                      <button
                                        type="button"
                                        aria-haspopup="menu"
                                        aria-expanded={isColMenuOpen}
                                        aria-label={`Menu kolom ${col.label}`}
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          setActiveMenu(
                                            isColMenuOpen
                                              ? null
                                              : {
                                                  type: "column",
                                                  tableId: table.id,
                                                  columnKey: col.key,
                                                }
                                          );
                                        }}
                                        className="p-0.5 rounded text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 transition-colors cursor-pointer shrink-0"
                                      >
                                        <MoreVertical className="w-3.5 h-3.5" />
                                      </button>
                                    </div>

                                    {isColMenuOpen && (
                                      <div
                                        role="menu"
                                        className="absolute right-1 top-full mt-1 z-30 w-40 rounded-xl border border-slate-200 bg-white shadow-lg py-1 font-normal text-[11px]"
                                      >
                                        {col.verifiable !== false && (
                                          <>
                                            <button
                                              type="button"
                                              role="menuitem"
                                              onClick={() =>
                                                handleBulkVerifyColumn(table, col.key, true)
                                              }
                                              className="w-full text-left px-3 py-1.5 text-slate-700 hover:bg-slate-50 cursor-pointer"
                                            >
                                              Verifikasi kolom
                                            </button>
                                            <button
                                              type="button"
                                              role="menuitem"
                                              onClick={() =>
                                                handleBulkVerifyColumn(table, col.key, false)
                                              }
                                              className="w-full text-left px-3 py-1.5 text-slate-700 hover:bg-slate-50 cursor-pointer"
                                            >
                                              Reset kolom
                                            </button>
                                          </>
                                        )}
                                        <button
                                          type="button"
                                          role="menuitem"
                                          onClick={() => {
                                            const colText = table.rows
                                              .map(
                                                (r) =>
                                                  editedCellValues[
                                                    makeCellKey(table.id, r.id, col.key)
                                                  ] ?? resolveCellValue(r.cells[col.key])
                                              )
                                              .join("\n");
                                            copyTextSafe(colText);
                                          }}
                                          className="w-full text-left px-3 py-1.5 text-slate-700 hover:bg-slate-50 cursor-pointer"
                                        >
                                          Salin kolom
                                        </button>
                                      </div>
                                    )}
                                  </th>
                                );
                              })}
                            </tr>
                          </thead>

                          <tbody className="divide-y divide-slate-100">
                            {table.rows.map((row, rIdx) => {
                              const rowNumber = rIdx + 1;
                              const isRowMenuOpen =
                                activeMenu?.type === "row" &&
                                activeMenu.tableId === table.id &&
                                activeMenu.rowId === row.id;

                              return (
                                <tr
                                  key={row.id}
                                  className="group/row hover:bg-slate-50/70 transition-colors"
                                >
                                  {/* Row # with subtle hover kebab trigger (as shown in reference image row 3) */}
                                  <td className="py-2 px-2 w-10 text-center font-mono text-[11px] text-slate-500 border-r border-slate-100 relative select-none">
                                    <span className="group-hover/row:hidden">{rowNumber}</span>
                                    <button
                                      type="button"
                                      aria-haspopup="menu"
                                      aria-expanded={isRowMenuOpen}
                                      aria-label={`Menu baris ${rowNumber}`}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setActiveMenu(
                                          isRowMenuOpen
                                            ? null
                                            : { type: "row", tableId: table.id, rowId: row.id }
                                        );
                                      }}
                                      className="hidden group-hover/row:inline-flex items-center justify-center w-6 h-5 rounded bg-slate-100 text-slate-600 hover:bg-slate-200 cursor-pointer"
                                    >
                                      <MoreVertical className="w-3 h-3" />
                                    </button>

                                    {isRowMenuOpen && (
                                      <div
                                        role="menu"
                                        className="absolute left-1 top-full mt-0.5 z-30 w-36 rounded-xl border border-slate-200 bg-white shadow-lg py-1 font-sans text-left text-[11px]"
                                      >
                                        <button
                                          type="button"
                                          role="menuitem"
                                          onClick={() => handleBulkVerifyRow(table, row, true)}
                                          className="w-full text-left px-3 py-1.5 text-slate-700 hover:bg-slate-50 cursor-pointer"
                                        >
                                          Verifikasi baris #{rowNumber}
                                        </button>
                                        <button
                                          type="button"
                                          role="menuitem"
                                          onClick={() => handleBulkVerifyRow(table, row, false)}
                                          className="w-full text-left px-3 py-1.5 text-slate-700 hover:bg-slate-50 cursor-pointer"
                                        >
                                          Reset baris
                                        </button>
                                        <button
                                          type="button"
                                          role="menuitem"
                                          onClick={() => {
                                            const line = orderedCols
                                              .map(
                                                (c) =>
                                                  editedCellValues[
                                                    makeCellKey(table.id, row.id, c.key)
                                                  ] ?? resolveCellValue(row.cells[c.key])
                                              )
                                              .join("\t");
                                            copyTextSafe(line);
                                          }}
                                          className="w-full text-left px-3 py-1.5 text-slate-700 hover:bg-slate-50 cursor-pointer"
                                        >
                                          Salin baris
                                        </button>
                                      </div>
                                    )}
                                  </td>

                                  {orderedCols.map((col) => {
                                    const rawCell = row.cells[col.key];
                                    const cKey = makeCellKey(table.id, row.id, col.key);
                                    const displayVal =
                                      editedCellValues[cKey] !== undefined
                                        ? editedCellValues[cKey]!
                                        : resolveCellValue(rawCell);
                                    const isVerified = Boolean(verifiedCells[cKey]);
                                    const isSelected = selectedCellKey === cKey;
                                    const canVerify = col.verifiable !== false;
                                    const isEditingCell =
                                      inlineEditingTarget === `cell::${cKey}`;

                                    return (
                                      <td
                                        key={cKey}
                                        onClick={() => {
                                          if (isEditingCell) return;
                                          setSelectedCellKey(cKey);
                                          onSelectCell?.({
                                            tableId: table.id,
                                            tableTitle: table.title,
                                            rowId: row.id,
                                            rowNumber,
                                            columnKey: col.key,
                                            columnLabel: col.label,
                                            value: displayVal,
                                          });
                                          if (editMode.lineItems) {
                                            setInlineEditingTarget(`cell::${cKey}`);
                                            setInlineDraftValue(displayVal);
                                          }
                                        }}
                                        title={displayVal}
                                        className={`py-2 px-2.5 border-r border-slate-100 last:border-r-0 relative group/cell cursor-pointer transition-colors ${
                                          isSelected
                                            ? "ring-2 ring-inset ring-blue-500 bg-blue-50/30"
                                            : "hover:bg-slate-50"
                                        }`}
                                      >
                                        <div className="flex items-center justify-between gap-2 min-w-0">
                                          {isEditingCell ? (
                                            <input
                                              type="text"
                                              value={inlineDraftValue}
                                              onChange={(e) => setInlineDraftValue(e.target.value)}
                                              onBlur={() => commitInlineCellEdit(cKey)}
                                              onKeyDown={(e) => {
                                                if (e.key === "Enter") commitInlineCellEdit(cKey);
                                                if (e.key === "Escape") setInlineEditingTarget(null);
                                              }}
                                              className="w-full min-w-[90px] px-1.5 py-0.5 text-xs bg-white border border-blue-400 rounded text-slate-900 focus:outline-none"
                                              autoFocus
                                              onClick={(e) => e.stopPropagation()}
                                            />
                                          ) : (
                                            <span
                                              className={`truncate block text-xs text-slate-800 ${
                                                isFullWidth
                                                  ? "max-w-[260px]"
                                                  : "max-w-[135px] sm:max-w-[155px]"
                                              }`}
                                            >
                                              {displayVal}
                                            </span>
                                          )}

                                          {canVerify &&
                                            renderCheckButton({
                                              verified: isVerified,
                                              compact: true,
                                              label: `Verifikasi sel baris ${rowNumber} kolom ${col.label}`,
                                              onClick: (e) => {
                                                e.stopPropagation();
                                                handleToggleCellVerify(
                                                  table.id,
                                                  row.id,
                                                  col.key
                                                );
                                              },
                                            })}
                                        </div>

                                        {/* Lightweight hover tooltip with full unwrapped cell text */}
                                        {!isEditingCell && displayVal.length > 14 && (
                                          <div
                                            role="tooltip"
                                            className="pointer-events-none opacity-0 group-hover/cell:opacity-100 transition-opacity duration-150 absolute left-2 bottom-full mb-1 z-30 max-w-[260px] px-2.5 py-1.5 rounded-lg bg-slate-900 text-white text-[11px] font-medium shadow-lg whitespace-normal break-words"
                                          >
                                            {displayVal}
                                          </div>
                                        )}
                                      </td>
                                    );
                                  })}
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </section>
      </div>
    </div>
  );

  return (
    <>
      {/* Responsive Mobile Trigger Bar (< md) */}
      <div className="md:hidden flex items-center justify-between px-3.5 py-2.5 bg-white border-b border-slate-200/90 shrink-0">
        <button
          type="button"
          onClick={() => setDrawerOpen(true)}
          className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-semibold bg-slate-900 text-white hover:bg-slate-800 transition-colors cursor-pointer"
        >
          <PanelLeftOpen className="w-3.5 h-3.5" />
          <span>{mobileTriggerLabel}</span>
        </button>
        <span className="text-[11px] text-slate-500">
          {fields.length} fields • {visibleTables.length} tabel
        </span>
      </div>

      {/* Narrow Screen Drawer (< md) */}
      {drawerOpen && (
        <div
          className="md:hidden fixed inset-0 z-50 flex"
          role="dialog"
          aria-modal="true"
          aria-label="Panel Review Dokumen"
        >
          <div
            className="fixed inset-0 bg-slate-900/40 backdrop-blur-[1px] transition-opacity duration-200"
            onClick={() => setDrawerOpen(false)}
          />
          <div
            ref={menuContainerRef}
            className="relative z-10 w-[min(92vw,420px)] h-full bg-white shadow-2xl border-r border-slate-200 flex flex-col"
          >
            {renderPanelContent(true)}
          </div>
        </div>
      )}

      {/* Desktop Left Sidebar Panel (>= md) */}
      <aside
        aria-label="Document Review Sidebar"
        className={`hidden md:flex flex-col h-full bg-white border-r border-slate-200/90 ${className}`}
      >
        {renderPanelContent(false)}
      </aside>
    </>
  );
}
