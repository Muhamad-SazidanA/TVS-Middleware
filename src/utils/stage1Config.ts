export type Stage1DocCode = "Invoice" | "PL" | "BL";
export type Stage1DocLabel = "Invoice" | "Packing List" | "B/L";

export const STAGE1_DOC_ORDER: readonly Stage1DocCode[] = ["Invoice", "PL", "BL"];

export const STAGE1_DOC_LABELS: Record<Stage1DocCode, Stage1DocLabel> = {
  Invoice: "Invoice",
  PL: "Packing List",
  BL: "B/L",
};

export const STAGE1_DOC_STATUS_KEYS: Record<
  Stage1DocCode,
  "Invoice" | "Packing_List" | "Bill_of_Lading"
> = {
  Invoice: "Invoice",
  PL: "Packing_List",
  BL: "Bill_of_Lading",
};

/**
 * Normalizes raw detail fileType strings into a Stage 1 document code ("Invoice" | "PL" | "BL"),
 * or null if the file is PIB or outside Stage 1 scope.
 */
export function normalizeStage1DocCode(fileType?: string | null): Stage1DocCode | null {
  const ft = String(fileType || "").trim().toLowerCase();
  if (!ft) return null;
  if (ft === "pib" || ft.includes("file acuan") || ft.startsWith("pib")) return null;
  if (
    ft === "pl" ||
    ft === "packing_list" ||
    ft === "packing list" ||
    ft.includes("packing")
  ) {
    return "PL";
  }
  if (
    ft === "bl" ||
    ft === "b/l" ||
    ft === "bill_of_lading" ||
    ft.includes("lading") ||
    ft.includes("ladding") ||
    ft.includes("waybill") ||
    (ft.includes("bl") && !ft.includes("wl"))
  ) {
    return "BL";
  }
  if (
    ft === "invoice" ||
    ft === "ci" ||
    ft === "commercial invoice" ||
    ft.includes("invoice")
  ) {
    return "Invoice";
  }
  return null;
}

export interface Stage1FieldDef {
  /** Exact field name requested by the user (also used as primary lookup key & Kamus Ekuivalensi field). */
  fieldName: string;
  /** Human-friendly label shown alongside fieldName. */
  label: string;
  /** Which Stage 1 documents contain this field. */
  docs: Stage1DocCode[];
  /** Shared fallback key aliases for OCR/manual extraction. */
  aliases: string[];
  /** Per-document extra key aliases if Nanonets uses a doc-specific label. */
  docAliases?: Partial<Record<Stage1DocCode, string[]>>;
  /**
   * Documents where this field only appears for specific suppliers (`SUPPLIER TERTENTU`).
   * If empty on an optional doc, it is skipped from mismatch errors; if populated, it still must match.
   */
  optionalDocs?: Stage1DocCode[];
  /** Semantic hint for UI or test inspection. */
  isNumeric?: boolean;
  isDate?: boolean;
}

/**
 * Stage 1 aligned field matrix following the canonical Stage 1 specification:
 * - 29 Header (`Field`) rows across Invoice (19) | Packing List (16) | B/L (20)
 * - Row 3 pairs Invoice/PL `Identitas_Pembeli` side-by-side with B/L `Consignee`
 * - Row 11 includes optional B/L `No_Invoice` (`SUPPLIER TERTENTU`) across all 3 documents
 * - `Negara_Asal`, `Negara_Tujuan`, and `Section_Code` are optional per `SUPPLIER TERTENTU`
 * - `Moda` and `Syarat_Pembayaran` removed; `Vessel_Name` aligned across Invoice | Packing List | B/L
 */
export const STAGE1_FIELD_DEFS: readonly Stage1FieldDef[] = [
  {
    fieldName: "Shipper",
    label: "Shipper",
    docs: ["BL"],
    aliases: ["Shipper"],
  },
  {
    fieldName: "Identitas_Penjual",
    label: "Identitas Penjual",
    docs: ["Invoice", "PL"],
    aliases: ["Identitas_Penjual"],
  },
  {
    fieldName: "Identitas_Pembeli",
    label: "Identitas Pembeli / Consignee",
    docs: ["Invoice", "PL", "BL"],
    aliases: ["Identitas_Pembeli"],
    docAliases: {
      BL: ["Consignee"],
    },
  },
  {
    fieldName: "Pelabuhan_Asal",
    label: "Pelabuhan Asal",
    docs: ["Invoice", "PL", "BL"],
    aliases: ["Pelabuhan_Asal"],
  },
  {
    fieldName: "Pelabuhan_Tujuan",
    label: "Pelabuhan Tujuan",
    docs: ["Invoice", "PL", "BL"],
    aliases: ["Pelabuhan_Tujuan"],
  },
  {
    fieldName: "Deskripsi_Barang",
    label: "Deskripsi Barang",
    docs: ["Invoice", "PL", "BL"],
    aliases: ["Deskripsi_Barang", "Nama_Komoditi"],
  },
  {
    fieldName: "Marks_Number",
    label: "Marks Number",
    docs: ["Invoice", "PL", "BL"],
    aliases: ["Marks_Number"],
  },
  {
    fieldName: "Gross_Weight",
    label: "Gross Weight",
    docs: ["Invoice", "PL", "BL"],
    aliases: ["Gross_Weight"],
    isNumeric: true,
  },
  {
    fieldName: "Net_Weight",
    label: "Net Weight",
    docs: ["Invoice", "PL", "BL"],
    aliases: ["Net_Weight"],
    isNumeric: true,
  },
  {
    fieldName: "Jumlah_Coil",
    label: "Jumlah Coil",
    docs: ["Invoice", "PL", "BL"],
    aliases: ["Jumlah_Coil"],
    isNumeric: true,
  },
  {
    fieldName: "No_Invoice",
    label: "No Invoice",
    docs: ["Invoice", "PL", "BL"],
    optionalDocs: ["BL"],
    aliases: ["No_Invoice"],
  },
  {
    fieldName: "Tanggal_Invoice",
    label: "Tanggal Invoice",
    docs: ["Invoice", "PL"],
    aliases: ["Tanggal_Invoice"],
    isDate: true,
  },
  {
    fieldName: "No_SC_Order_No",
    label: "No SC / Order No",
    docs: ["Invoice", "PL"],
    aliases: ["No_SC_Order_No"],
  },
  {
    fieldName: "Negara_Asal",
    label: "Negara Asal",
    docs: ["Invoice", "PL"],
    optionalDocs: ["Invoice", "PL"],
    aliases: ["Negara_Asal"],
  },
  {
    fieldName: "Negara_Tujuan",
    label: "Negara Tujuan",
    docs: ["Invoice", "PL"],
    optionalDocs: ["Invoice", "PL"],
    aliases: ["Negara_Tujuan"],
  },
  {
    fieldName: "Section_Code",
    label: "Section Code",
    docs: ["Invoice", "PL"],
    optionalDocs: ["Invoice", "PL"],
    aliases: ["Section_Code"],
  },
  {
    fieldName: "Incoterms_Lokasi",
    label: "Incoterms Lokasi",
    docs: ["Invoice"],
    aliases: ["Incoterms_Lokasi"],
  },
  {
    fieldName: "Mata_Uang",
    label: "Mata Uang",
    docs: ["Invoice"],
    aliases: ["Mata_Uang"],
  },
  {
    fieldName: "Nilai_Total_Invoice",
    label: "Nilai Total Invoice",
    docs: ["Invoice"],
    aliases: ["Nilai_Total_Invoice"],
    isNumeric: true,
  },
  {
    fieldName: "Container_Number",
    label: "Container Number",
    docs: ["BL"],
    aliases: ["Container_Number"],
  },
  {
    fieldName: "Freight_Term",
    label: "Freight Term",
    docs: ["BL"],
    aliases: ["Freight_Term"],
  },
  {
    fieldName: "Measurement",
    label: "Measurement",
    docs: ["BL"],
    aliases: ["Measurement"],
  },
  {
    fieldName: "No_BL",
    label: "No B/L",
    docs: ["BL"],
    aliases: ["No_BL"],
  },
  {
    fieldName: "Notify_Party",
    label: "Notify Party",
    docs: ["BL"],
    aliases: ["Notify_Party"],
  },
  {
    fieldName: "Original_or_Surrendered",
    label: "Original or Surrendered",
    docs: ["BL"],
    aliases: ["Original_or_Surrendered"],
  },
  {
    fieldName: "Seal_Number",
    label: "Seal Number",
    docs: ["BL"],
    aliases: ["Seal_Number"],
  },
  {
    fieldName: "Tanggal_BL",
    label: "Tanggal B/L",
    docs: ["BL"],
    aliases: ["Tanggal_BL"],
    isDate: true,
  },
  {
    fieldName: "Vessel_Name",
    label: "Vessel Name",
    docs: ["Invoice", "PL", "BL"],
    aliases: ["Vessel_Name"],
  },
  {
    fieldName: "Voyage_Number",
    label: "Voyage Number",
    docs: ["BL"],
    aliases: ["Voyage_Number"],
  },
];

/**
 * Returns the exact extraction key(s) for a field in a specific Stage 1 document.
 * When `docAliases[docCode]` is configured (e.g. BL `Consignee`), only those per-document keys are used.
 */
export function getStage1AliasesForDoc(
  def: Stage1FieldDef,
  docCode: Stage1DocCode
): string[] {
  const docSpecific = def.docAliases?.[docCode];
  if (docSpecific && docSpecific.length > 0) {
    return [...docSpecific];
  }
  const seen = new Set<string>();
  const merged: string[] = [];
  for (const key of [def.fieldName, ...def.aliases]) {
    if (!seen.has(key)) {
      seen.add(key);
      merged.push(key);
    }
  }
  return merged;
}

export interface Stage1TableColDef {
  fieldName: string;
  /** Unique lock/confirm key (`Table_<fieldName>`) preventing collision with Header fields (e.g. Gross_Weight, Net_Weight). */
  lockFieldName: string;
  label: string;
  docs: Stage1DocCode[];
  /** Documents where this table column only exists for `SUPPLIER TERTENTU`. */
  optionalDocs?: Stage1DocCode[];
}

export const STAGE1_TABLE_DEFS: readonly Stage1TableColDef[] = [
  { fieldName: "Spesifikasi", lockFieldName: "Table_Spesifikasi", label: "Spesifikasi", docs: ["Invoice", "PL"] },
  { fieldName: "Ukuran_Barang", lockFieldName: "Table_Ukuran_Barang", label: "Ukuran Barang", docs: ["Invoice", "PL"] },
  { fieldName: "Harga_Satuan", lockFieldName: "Table_Harga_Satuan", label: "Harga Satuan", docs: ["Invoice"] },
  { fieldName: "Jumlah_Coil_Table", lockFieldName: "Table_Jumlah_Coil_Table", label: "Jumlah Coil", docs: ["Invoice", "PL", "BL"] },
  {
    fieldName: "Gross_Weight",
    lockFieldName: "Table_Gross_Weight",
    label: "Gross Weight",
    docs: ["Invoice", "PL", "BL"],
    optionalDocs: ["Invoice"],
  },
  {
    fieldName: "Net_Weight",
    lockFieldName: "Table_Net_Weight",
    label: "Net Weight",
    docs: ["Invoice", "PL", "BL"],
    optionalDocs: ["BL"],
  },
  { fieldName: "No_SC", lockFieldName: "Table_No_SC", label: "No SC", docs: ["Invoice", "PL"] },
  { fieldName: "PO_Number", lockFieldName: "Table_PO_Number", label: "PO Number", docs: ["Invoice", "PL"] },
  { fieldName: "Nama_Komoditi", lockFieldName: "Table_Nama_Komoditi", label: "Nama Komoditi", docs: ["Invoice", "PL", "BL"] },
  { fieldName: "Nilai_Barang", lockFieldName: "Table_Nilai_Barang", label: "Nilai Barang", docs: ["Invoice"] },
];

export const STAGE1_TOTAL_FIELD_COUNT = STAGE1_FIELD_DEFS.length + STAGE1_TABLE_DEFS.length;

export function isStage1DocOptional(
  def: { optionalDocs?: Stage1DocCode[] },
  docCode: Stage1DocCode
): boolean {
  return Boolean(def.optionalDocs?.includes(docCode));
}

export function getStage1TableColsForDoc(docCode: Stage1DocCode): string[] {
  return STAGE1_TABLE_DEFS.filter((c) => c.docs.includes(docCode)).map((c) => c.fieldName);
}
