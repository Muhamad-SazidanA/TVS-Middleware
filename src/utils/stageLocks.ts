import type { Stage1AlignedRowModel, Stage1CellData } from "~/app/matching/_components/detailTypes";
import {
  STAGE1_DOC_LABELS,
  STAGE1_DOC_ORDER,
  STAGE1_FIELD_DEFS,
  STAGE1_TOTAL_FIELD_COUNT,
  type Stage1DocCode,
  type Stage1DocLabel,
} from "./stage1Config";

export type KuncianResolutionMode =
  | "USER_OVERRIDE"
  | "AUTO_MANUAL_EDIT"
  | "AUTO_MATCHED"
  | "AUTO_PRIORITY"
  | "AUTO_SINGLE_DOC"
  | "EMPTY";

export interface Stage1KuncianField {
  number: string;
  rowType?: "FIELD" | "TABLE";
  fieldName: string;
  displayFieldName?: string;
  label: string;
  value: string;
  rawValue: string;
  sourceDoc: Stage1DocCode | null;
  sourceDocLabel: Stage1DocLabel | "-";
  detailId?: number;
  page?: number;
  resolutionMode: KuncianResolutionMode;
  resolutionLabel: string;
  rowStatus: "MATCH" | "MISMATCH" | "NEUTRAL";
  isOverride: boolean;
  isPersistedLocked: boolean;
}

export interface PersistedStage1LockPayload {
  stage: "STAGE_1";
  sourceOverrides: Record<string, Stage1DocCode>;
  fields?: Record<
    string,
    {
      fieldName: string;
      label: string;
      value: string;
      rawValue: string;
      sourceDoc: Stage1DocCode | null;
      sourceDocLabel: string;
      detailId?: number;
      page?: number;
      resolutionMode: KuncianResolutionMode;
      resolutionLabel: string;
      rowStatus: "MATCH" | "MISMATCH" | "NEUTRAL";
    }
  >;
  summary?: {
    totalFields: number;
    filledFields: number;
    matchedCount: number;
    mismatchedCount: number;
    infoCount: number;
    overrideCount: number;
  };
}

export interface RawStageSnapshotRecord {
  id?: number;
  stage: string;
  status: string; // "DRAFT" | "LOCKED"
  lockedData?: string | null;
  version?: number;
  lockedById?: string | null;
  lockedByName?: string | null;
  lockedAt?: string | Date | null;
}

export interface Stage1KuncianResolutionResult {
  fields: Stage1KuncianField[];
  byFieldName: Record<string, Stage1KuncianField>;
  sourceOverrides: Record<string, Stage1DocCode>;
  isLocked: boolean;
  lockedAt?: string | null;
  lockedByName?: string | null;
  version: number;
  summary: {
    totalFields: number;
    filledFields: number;
    matchedCount: number;
    mismatchedCount: number;
    infoCount: number;
    overrideCount: number;
  };
}

function isRealValue(val?: string | null): boolean {
  if (!val) return false;
  const trimmed = String(val).trim();
  return (
    trimmed !== "" &&
    trimmed !== "-" &&
    trimmed !== "Tidak ada di dokumen ini" &&
    trimmed !== "Tidak ada di tabel ini" &&
    trimmed !== "Dokumen belum diunggah" &&
    trimmed !== "Memproses OCR..."
  );
}

/**
 * Parses a persisted StageSnapshot record safely.
 */
export function parseStage1SnapshotRecord(
  snapshots?: RawStageSnapshotRecord[] | null
): {
  record: RawStageSnapshotRecord | null;
  payload: PersistedStage1LockPayload;
} {
  const list = Array.isArray(snapshots) ? snapshots : [];
  const rec = list.find((s) => String(s?.stage || "").toUpperCase() === "STAGE_1") || null;
  const emptyPayload: PersistedStage1LockPayload = {
    stage: "STAGE_1",
    sourceOverrides: {},
  };
  if (!rec?.lockedData) {
    return { record: rec, payload: emptyPayload };
  }
  try {
    const parsed = JSON.parse(rec.lockedData) as Partial<PersistedStage1LockPayload>;
    const overrides: Record<string, Stage1DocCode> = {};
    if (parsed.sourceOverrides && typeof parsed.sourceOverrides === "object") {
      for (const [k, v] of Object.entries(parsed.sourceOverrides)) {
        if (v === "Invoice" || v === "PL" || v === "BL") {
          overrides[k] = v;
        }
      }
    }
    return {
      record: rec,
      payload: {
        stage: "STAGE_1",
        sourceOverrides: overrides,
        fields: parsed.fields,
        summary: parsed.summary,
      },
    };
  } catch {
    return { record: rec, payload: emptyPayload };
  }
}

/**
 * Resolves Stage 1 "Data Kuncian":
 * - Explicit user selection (`sourceOverrides[fieldName]`) always wins (`USER_OVERRIDE`).
 * - Fields whose status is `MATCH` (whether 3/3 matching, 2/2 matching, or single-doc populated)
 *   automatically resolve to the first populated applicable document in Invoice → PL → BL order
 *   (`AUTO_MATCHED` or `AUTO_SINGLE_DOC`).
 * - Optional/unpopulated fields remain `EMPTY` ("-"), and `MISMATCH` fields remain `EMPTY` until
 *   the operator explicitly picks a "Patokan" document.
 *
 * When a LOCKED StageSnapshot exists and field was captured in it, preserves locked metadata.
 */
export function resolveStage1Kuncian(
  stage1Rows: Stage1AlignedRowModel[],
  snapshots?: RawStageSnapshotRecord[] | null
): Stage1KuncianResolutionResult {
  const { record, payload } = parseStage1SnapshotRecord(snapshots);
  const isLocked = String(record?.status || "").toUpperCase() === "LOCKED";
  const overrides = payload.sourceOverrides;

  const fields: Stage1KuncianField[] = [];
  const byFieldName: Record<string, Stage1KuncianField> = {};

  for (const row of stage1Rows) {
    const lockKey = row.kuncianKey || row.fieldName;
    const persistedField = isLocked
      ? payload.fields?.[lockKey] ||
        (row.rowType !== "TABLE" ? payload.fields?.[row.fieldName] : undefined)
      : undefined;
    const overrideDoc = overrides[lockKey];

    let chosenCell: Stage1CellData | null = null;
    let resolutionMode: KuncianResolutionMode = "EMPTY";
    let isOverride = false;

    if (overrideDoc) {
      const overrideCell = row.cells[overrideDoc];
      if (overrideCell?.applicable && overrideCell.docPresent && isRealValue(overrideCell.value)) {
        chosenCell = overrideCell;
        resolutionMode = "USER_OVERRIDE";
        isOverride = true;
      }
    }

    if (!chosenCell && row.status === "MATCH") {
      for (const docCode of STAGE1_DOC_ORDER) {
        const cell = row.cells[docCode];
        if (cell?.applicable && cell.docPresent && isRealValue(cell.value)) {
          chosenCell = cell;
          resolutionMode =
            row.applicableDocs.length <= 1 ? "AUTO_SINGLE_DOC" : "AUTO_MATCHED";
          break;
        }
      }
    }

    const resolutionLabelMap: Record<KuncianResolutionMode, string> = {
      USER_OVERRIDE: "Patokan Dipilih",
      AUTO_MANUAL_EDIT: "Edit Manual",
      AUTO_MATCHED: "Kuncian Otomatis",
      AUTO_PRIORITY: "Prioritas Default",
      AUTO_SINGLE_DOC: "Otomatis (1 Dokumen)",
      EMPTY: "Belum Dipilih",
    };

    if (persistedField && isRealValue(persistedField.value)) {
      const item: Stage1KuncianField = {
        number: row.number,
        rowType: row.rowType,
        fieldName: lockKey,
        displayFieldName: row.fieldName,
        label: row.label,
        value: persistedField.value,
        rawValue: persistedField.rawValue || "-",
        sourceDoc: persistedField.sourceDoc,
        sourceDocLabel:
          persistedField.sourceDoc && STAGE1_DOC_LABELS[persistedField.sourceDoc]
            ? STAGE1_DOC_LABELS[persistedField.sourceDoc]
            : "-",
        detailId: persistedField.detailId,
        page: persistedField.page,
        resolutionMode: persistedField.resolutionMode,
        resolutionLabel: persistedField.resolutionLabel,
        rowStatus: persistedField.rowStatus,
        isOverride: persistedField.resolutionMode === "USER_OVERRIDE",
        isPersistedLocked: true,
      };
      fields.push(item);
      byFieldName[lockKey] = item;
      continue;
    }

    const item: Stage1KuncianField = {
      number: row.number,
      rowType: row.rowType,
      fieldName: lockKey,
      displayFieldName: row.fieldName,
      label: row.label,
      value: chosenCell ? chosenCell.value : "-",
      rawValue: chosenCell?.rawValue || "-",
      sourceDoc: chosenCell ? chosenCell.docCode : null,
      sourceDocLabel: chosenCell ? chosenCell.docLabel : "-",
      detailId: chosenCell?.detailId || row.primaryDetailId,
      page: chosenCell?.page,
      resolutionMode,
      resolutionLabel: resolutionLabelMap[resolutionMode],
      rowStatus: row.status,
      isOverride,
      isPersistedLocked: Boolean(persistedField),
    };
    fields.push(item);
    byFieldName[lockKey] = item;
  }

  const filledFields = fields.filter((f) => isRealValue(f.value)).length;
  const matchedCount = fields.filter((f) => f.rowStatus === "MATCH").length;
  const mismatchedCount = fields.filter((f) => f.rowStatus === "MISMATCH").length;
  const infoCount = fields.filter((f) => f.rowStatus === "NEUTRAL").length;
  const overrideCount = fields.filter((f) => f.isOverride).length;

  return {
    fields,
    byFieldName,
    sourceOverrides: overrides,
    isLocked,
    lockedAt: record?.lockedAt ? new Date(record.lockedAt).toISOString() : null,
    lockedByName: record?.lockedByName || null,
    version: Number(record?.version || 1),
    summary: {
      totalFields: fields.length || STAGE1_TOTAL_FIELD_COUNT || STAGE1_FIELD_DEFS.length,
      filledFields,
      matchedCount,
      mismatchedCount,
      infoCount,
      overrideCount,
    },
  };
}

/**
 * Serializes a canonical Stage 1 snapshot payload ready for persistence in `stage_snapshots.lockedData`.
 */
export function buildPersistedStage1LockPayload(
  stage1Rows: Stage1AlignedRowModel[],
  sourceOverrides: Record<string, Stage1DocCode> = {}
): PersistedStage1LockPayload {
  const syntheticSnapshot: RawStageSnapshotRecord = {
    stage: "STAGE_1",
    status: "DRAFT",
    lockedData: JSON.stringify({ stage: "STAGE_1", sourceOverrides }),
  };
  const resolved = resolveStage1Kuncian(stage1Rows, [syntheticSnapshot]);
  const fieldsMap: NonNullable<PersistedStage1LockPayload["fields"]> = {};
  for (const f of resolved.fields) {
    fieldsMap[f.fieldName] = {
      fieldName: f.fieldName,
      label: f.label,
      value: f.value,
      rawValue: f.rawValue,
      sourceDoc: f.sourceDoc,
      sourceDocLabel: f.sourceDocLabel,
      detailId: f.detailId,
      page: f.page,
      resolutionMode: f.resolutionMode,
      resolutionLabel: f.resolutionLabel,
      rowStatus: f.rowStatus,
    };
  }
  return {
    stage: "STAGE_1",
    sourceOverrides,
    fields: fieldsMap,
    summary: {
      totalFields: resolved.summary.totalFields,
      filledFields: resolved.summary.filledFields,
      matchedCount: resolved.summary.matchedCount,
      mismatchedCount: resolved.summary.mismatchedCount,
      infoCount: resolved.summary.infoCount,
      overrideCount: resolved.summary.overrideCount,
    },
  };
}

/**
 * Returns Stage 1 Header Mismatch fields that do not yet have a user-selected Kuncian ("Patokan").
 * Approval of Stage 1 requires every Header Mismatch field to have an explicit Kuncian sourceDoc.
 */
export function getMissingMismatchKuncianFields(
  stage1Rows: Stage1AlignedRowModel[],
  kuncian?: Stage1KuncianResolutionResult
): Stage1AlignedRowModel[] {
  return stage1Rows.filter((row) => {
    if (row.rowType === "TABLE") return false;
    if (row.status !== "MISMATCH") return false;
    const hasSelectableCell = STAGE1_DOC_ORDER.some((c) => {
      const cell = row.cells[c];
      return cell?.applicable && cell.docPresent && isRealValue(cell.value);
    });
    if (!hasSelectableCell) return false;
    const lockKey = row.kuncianKey || row.fieldName;
    const kf = kuncian?.byFieldName?.[lockKey];
    return !kf?.sourceDoc;
  });
}

/**
 * Builds bulk Stage 1 Header source overrides pointing every applicable, populated field
 * to the chosen document (`Invoice`, `PL`, or `BL`).
 */
export function buildBulkHeaderSourceOverrides(
  stage1Rows: Stage1AlignedRowModel[],
  sourceDoc: Stage1DocCode,
  existingOverrides: Record<string, Stage1DocCode> = {}
): { nextOverrides: Record<string, Stage1DocCode>; appliedCount: number } {
  const nextOverrides: Record<string, Stage1DocCode> = { ...existingOverrides };
  let appliedCount = 0;

  for (const row of stage1Rows) {
    if (row.rowType === "TABLE") continue;
    const cell = row.cells[sourceDoc];
    if (!cell?.applicable || !cell.docPresent || !isRealValue(cell.value)) {
      continue;
    }
    const lockKey = row.kuncianKey || row.fieldName;
    nextOverrides[lockKey] = sourceDoc;
    appliedCount++;
  }

  return { nextOverrides, appliedCount };
}
