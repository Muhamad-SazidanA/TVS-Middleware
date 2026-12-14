import type { BoundingBox, FieldMatchStatus } from "~/types/documentComparison";
import type { MatchedItemResult } from "~/utils/canonicalMatcher";

export interface NormalizedBbox extends BoundingBox {
  page: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ManualNote {
  id: string;
  targetType: "field" | "line_item";
  targetKey: string;
  docCode?: string;
  detailId?: number;
  text: string;
  author?: string;
  createdAt: string;
  updatedAt?: string;
}

export type ChangeEventCategory =
  | "DATA_ACTION"
  | "KAMUS"
  | "EDIT"
  | "SETUJUI_SATUAN"
  | "SETUJUI_ALL"
  | "SETUJUI_BERKAS"
  | "BATAL_SETUJUI"
  | "DOC_UPDATE";

export interface FieldChangeEvent {
  id: string;
  category: ChangeEventCategory;
  categoryLabel: string;
  docType: string;
  fieldName: string;
  fieldLabel?: string;
  oldValue: string;
  newValue: string;
  notes: string;
  actor: string;
  timestamp?: string;
}

export interface DocumentUpdateRecord {
  fileName: string;
  previousFileName?: string;
  updatedAt: string;
  updatedBy?: string;
}

export interface DocumentFieldData {
  value: string;
  originalValue?: string;
  isManual?: boolean;
  isDataAction?: boolean;
  dataActionNote?: string;
  page?: number;
  bbox?: NormalizedBbox;
}

export interface BatchDocumentModel {
  id: number;
  code: string; // "PIB", "Invoice", "PL", "BL", "AK", "WL", "MS"
  name: string; // "PIB (acuan)", "Commercial Invoice (CI)", etc.
  fileName: string;
  fileUrl: string;
  fields: Record<string, DocumentFieldData>;
  lineItems: Array<Record<string, unknown>>;
  manualNotes?: ManualNote[];
  updateHistory?: DocumentUpdateRecord[];
  ocrPending?: boolean;
  rawIsi?: unknown;
  rawActionLogs?: unknown[];
}

export interface ComparisonFieldModel {
  id: string;
  number: string;
  label: string;
  fieldName: string;
  docCode?: string; // "Invoice", "PL", "BL", "AK", "WL", "MS"
  status: FieldMatchStatus;
  isManualConfirmed?: boolean;
  manualConfirmedBy?: string;
  manualConfirmedAt?: string;
  pibValue: string;
  pibRawValue?: string;
  pibPage?: number;
  pibBbox?: NormalizedBbox;
  pibIsManual?: boolean;
  pibIsDataAction?: boolean;
  pibOriginalValue?: string;
  pibDataActionNote?: string;
  pibManualNotes?: ManualNote[];
  pibDetailId?: number;
  supportingValue: string;
  supportingRawValue?: string;
  supportingPage?: number;
  supportingBbox?: NormalizedBbox;
  supportingIsManual?: boolean;
  supportingIsDataAction?: boolean;
  supportingOriginalValue?: string;
  supportingDataActionNote?: string;
  supportingManualNotes?: ManualNote[];
  supportingDetailId?: number;
  matchReason?: string;
  kamusReason?: string;
  manualNotes?: ManualNote[];
  changeHistory?: FieldChangeEvent[];
}

export interface DocumentComparisonGroup {
  docCode: string; // "Invoice", "PL", "BL", "AK", "WL", "MS"
  docName: string; // "Invoice", "PL (Packing List)", "BL (Bill of Lading)", etc.
  supportingDoc: BatchDocumentModel;
  fields: ComparisonFieldModel[];
  matchedCount: number;
  mismatchedCount: number;
  lineItems: MatchedItemResult[];
  lineItemsMatchedCount: number;
  lineItemsMismatchedCount: number;
}

export interface Stage1CellData {
  docCode: "Invoice" | "PL" | "BL";
  docLabel: "Invoice" | "Packing List" | "B/L";
  detailId: number;
  applicable: boolean;
  docPresent: boolean;
  value: string;
  rawValue?: string;
  rowCount?: number;
  page?: number;
  bbox?: NormalizedBbox;
  isManual?: boolean;
  isDataAction?: boolean;
  originalValue?: string;
  dataActionNote?: string;
  manualNotes?: ManualNote[];
}

export interface Stage1AlignedRowModel {
  id: string;
  number: string;
  label: string;
  fieldName: string;
  /** Unique lock/override/note key (`Table_<fieldName>` for table cards; defaults to `fieldName` for header fields). */
  kuncianKey?: string;
  rowType?: "FIELD" | "TABLE";
  applicableDocs: Array<"Invoice" | "PL" | "BL">;
  optionalDocs?: Array<"Invoice" | "PL" | "BL">;
  disagreeingDocs?: Array<"Invoice" | "PL" | "BL">;
  cells: {
    Invoice: Stage1CellData;
    PL: Stage1CellData;
    BL: Stage1CellData;
  };
  isComparable: boolean;
  status: FieldMatchStatus;
  isManualConfirmed?: boolean;
  manualConfirmedBy?: string;
  manualConfirmedAt?: string;
  primaryDetailId?: number;
  primaryDocCode?: "Invoice" | "PL" | "BL";
  matchReason?: string;
  kamusReason?: string;
  manualNotes?: ManualNote[];
  changeHistory?: FieldChangeEvent[];
}

export interface Stage1ItemCellValues {
  namaKomoditi: string;
  spesifikasi: string;
  ukuranBarang: string;
  jumlahCoil: string;
  netWeight: string;
  grossWeight: string;
  noSc?: string;
  poNumber?: string;
  hargaSatuan?: string;
  nilaiBarang?: string;
}

export interface Stage1ItemDocSide {
  present: boolean;
  detailId: number;
  rowIndex?: number;
  page?: number;
  bbox?: NormalizedBbox;
  values: Stage1ItemCellValues;
  rawValues: Stage1ItemCellValues;
  manualFields?: Record<string, boolean>;
  dataActionFields?: Record<string, boolean>;
}

export interface Stage1AlignedItemRowModel {
  id: string;
  number: string;
  status: FieldMatchStatus;
  isManualConfirmed?: boolean;
  manualConfirmedBy?: string;
  manualConfirmedAt?: string;
  matchReason?: string;
  discrepancies: string[];
  mismatchedFields?: string[];
  cellDiscrepancies?: Record<string, string>;
  kamusReasons?: Record<string, string>;
  missingDocs?: Array<"Invoice" | "PL" | "BL">;
  disagreeingDocs?: Array<"Invoice" | "PL" | "BL">;
  invHasGrossWeightCol?: boolean;
  blHasNetWeightCol?: boolean;
  primaryDetailId?: number;
  primaryDocCode?: "Invoice" | "PL" | "BL";
  blApplicable?: boolean;
  invoice: Stage1ItemDocSide;
  pl: Stage1ItemDocSide;
  bl: Stage1ItemDocSide;
  manualNotes?: ManualNote[];
}

export interface Stage1BlSummaryRowModel {
  id: string;
  number: string;
  mode: "TOTAL" | "BY_COMMODITY";
  sourceRowCount: number;
  status: FieldMatchStatus;
  isManualConfirmed?: boolean;
  manualConfirmedBy?: string;
  manualConfirmedAt?: string;
  matchReason?: string;
  discrepancies: string[];
  mismatchedFields?: string[];
  cellDiscrepancies?: Record<string, string>;
  kamusReasons?: Record<string, string>;
  disagreeingDocs?: Array<"Invoice" | "PL" | "BL">;
  primaryDetailId?: number;
  primaryDocCode?: "Invoice" | "PL" | "BL";
  aggregated: {
    namaKomoditi: string;
    jumlahCoil: string;
    grossWeight: string;
    netWeight: string;
    grossWeightSource: "PL" | "Invoice" | "-";
  };
  bl: Stage1ItemDocSide;
  blHasNetWeight: boolean;
  manualNotes?: ManualNote[];
}

export interface Stage1TableColumnSummaryModel {
  id: string;
  number: string;
  fieldName: string;
  label: string;
  applicableDocs: Array<"Invoice" | "PL" | "BL">;
  optionalDocs: Array<"Invoice" | "PL" | "BL">;
  status: FieldMatchStatus;
  totalRows: number;
  matchedCount: number;
  mismatchedCount: number;
  sampleValues: {
    Invoice: string;
    PL: string;
    BL: string;
  };
  matchReason: string;
}

export interface BatchComparisonModel {
  id: string;
  nama: string;
  status: string;
  pib: BatchDocumentModel;
  supporting: BatchDocumentModel[];
  changeLogs?: FieldChangeEvent[];
}
