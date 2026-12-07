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
  /** Semantic hint for UI or test inspection. */
  isNumeric?: boolean;
  isDate?: boolean;
}

/**
 * Stage 1 aligned field matrix for side-by-side comparison of:
 * Invoice (20 fields) | Packing List (18 fields) | B/L (19 fields)
 *
 * Fields with identical fieldName sit horizontally on the same row.
 * Ordering:
 * 1. Shared across all 3 documents (8 fields, incl. Vessel_Name & Nama_Komoditi/Deskripsi_Barang)
 * 2. Shared across Invoice & Packing List (8 fields)
 * 3. Single-document fields (Invoice: 4, Packing List: 2, B/L: 11) -> rendered with Info/NEUTRAL status
 */
export const STAGE1_FIELD_DEFS: readonly Stage1FieldDef[] = [
  // =========================================================================
  // 1. SHARED ACROSS ALL 3 DOCUMENTS (Invoice | Packing List | B/L) - 8 fields
  // =========================================================================
  {
    fieldName: "Deskripsi_Barang",
    label: "Deskripsi Barang / Komoditi",
    docs: ["Invoice", "PL", "BL"],
    aliases: [
      "Nama_Komoditi",
      "Nama Komoditi",
      "Deskripsi_Barang",
      "Deskripsi barang",
      "Uraian_Barang",
      "Uraian barang",
      "Description",
      "Description of Goods",
    ],
    docAliases: {
      Invoice: ["Item Description"],
      PL: ["Goods Description"],
      BL: ["Description of Packages and Goods", "Particulars"],
    },
  },
  {
    fieldName: "Vessel_Name",
    label: "Vessel Name / Moda",
    docs: ["Invoice", "PL", "BL"],
    aliases: [
      "Vessel_Name",
      "Vessel Name",
      "Moda",
      "Mode of Transport",
      "Vessel",
      "Nama Kapal",
      "Shipped Per",
    ],
  },
  {
    fieldName: "Jumlah_Coil",
    label: "Jumlah Coil",
    docs: ["Invoice", "PL", "BL"],
    aliases: ["Jumlah_Coil", "Jumlah coil", "Total_Coils", "Total Coils", "Jumlah_Satuan_Coil", "Qty", "Quantity", "Total Packages"],
    isNumeric: true,
  },
  {
    fieldName: "Net_Weight",
    label: "Net Weight",
    docs: ["Invoice", "PL", "BL"],
    aliases: ["Net_Weight", "Net Weight", "Total_Net_Weight", "Total Net Weight", "Berat_Bersih", "Berat Bersih"],
    isNumeric: true,
  },
  {
    fieldName: "Gross_Weight",
    label: "Gross Weight",
    docs: ["Invoice", "PL", "BL"],
    aliases: ["Gross_Weight", "Gross Weight", "Total_Gross_Weight", "Total Gross Weight", "Berat_Kotor", "Berat Kotor"],
    isNumeric: true,
  },
  {
    fieldName: "Marks_Number",
    label: "Marks Number",
    docs: ["Invoice", "PL", "BL"],
    aliases: ["Marks_Number", "Marks Number", "Marks and Numbers", "Marks & Numbers", "Shipping Marks", "Marks"],
  },
  {
    fieldName: "Pelabuhan_Asal",
    label: "Pelabuhan Asal",
    docs: ["Invoice", "PL", "BL"],
    aliases: ["Pelabuhan_Asal", "Pelabuhan Asal", "Port of Loading", "Port_of_Loading", "Loading Port", "From"],
  },
  {
    fieldName: "Pelabuhan_Tujuan",
    label: "Pelabuhan Tujuan",
    docs: ["Invoice", "PL", "BL"],
    aliases: ["Pelabuhan_Tujuan", "Pelabuhan Tujuan", "Port of Discharge", "Port_of_Discharge", "Destination Port", "To", "Destination"],
  },

  // =========================================================================
  // 2. SHARED ACROSS INVOICE & PACKING LIST (2 documents) - 8 fields
  // =========================================================================
  {
    fieldName: "No_Invoice",
    label: "No Invoice",
    docs: ["Invoice", "PL"],
    aliases: ["No_Invoice", "No Invoice", "Nomor_Invoice", "Nomor Invoice", "Invoice_No", "Invoice No", "Invoice Number"],
  },
  {
    fieldName: "Tanggal_Invoice",
    label: "Tanggal Invoice",
    docs: ["Invoice", "PL"],
    aliases: ["Tanggal_Invoice", "Tanggal Invoice", "Invoice_Date", "Invoice Date", "Date"],
    isDate: true,
  },
  {
    fieldName: "No_SC_Order_No",
    label: "No SC / Order No",
    docs: ["Invoice", "PL"],
    aliases: ["No_SC_Order_No", "No SC Order No", "No_SC", "SC_No", "Order_No", "Contract_No", "Sales Contract"],
  },
  {
    fieldName: "Identitas_Penjual",
    label: "Identitas Penjual",
    docs: ["Invoice", "PL"],
    aliases: [
      "Identitas_Penjual",
      "Identitas Penjual",
      "Identitas_Supplier",
      "Identitas Supplier",
      "Identitas penjual / supplier",
      "Seller",
      "Supplier",
      "Exporter",
    ],
  },
  {
    fieldName: "Identitas_Pembeli",
    label: "Identitas Pembeli",
    docs: ["Invoice", "PL"],
    aliases: [
      "Identitas_Pembeli",
      "Identitas Pembeli",
      "Identitas_Buyer",
      "Identitas Buyer",
      "Buyer",
      "Pembeli",
      "Importer",
    ],
  },
  {
    fieldName: "Negara_Asal",
    label: "Negara Asal",
    docs: ["Invoice", "PL"],
    aliases: ["Negara_Asal", "Negara Asal", "Country of Origin", "Country_of_Origin", "Origin Country", "Origin"],
  },
  {
    fieldName: "Negara_Tujuan",
    label: "Negara Tujuan",
    docs: ["Invoice", "PL"],
    aliases: ["Negara_Tujuan", "Negara Tujuan", "Destination Country", "Country_of_Destination", "Destination"],
  },
  {
    fieldName: "Section_Code",
    label: "Section Code",
    docs: ["Invoice", "PL"],
    aliases: ["Section_Code", "Section Code"],
  },

  // =========================================================================
  // 3A. SINGLE-DOCUMENT FIELDS: INVOICE ONLY (4 fields -> Info / NEUTRAL)
  // =========================================================================
  {
    fieldName: "Mata_Uang",
    label: "Mata Uang",
    docs: ["Invoice"],
    aliases: ["Mata_Uang", "Mata Uang", "Valuta", "Currency", "Curr"],
  },
  {
    fieldName: "Nilai_Total_Invoice",
    label: "Nilai Total Invoice",
    docs: ["Invoice"],
    aliases: ["Nilai_Total_Invoice", "Nilai Total Invoice", "Nilai_Pabean", "Total Amount", "Invoice Total", "Total", "Amount"],
    isNumeric: true,
  },
  {
    fieldName: "Incoterms_Lokasi",
    label: "Incoterms Lokasi",
    docs: ["Invoice"],
    aliases: ["Incoterms_Lokasi", "Incoterms Lokasi", "Incoterms", "Terms of Delivery", "Delivery Terms"],
  },
  {
    fieldName: "Syarat_Pembayaran",
    label: "Syarat Pembayaran",
    docs: ["Invoice"],
    aliases: ["Syarat_Pembayaran", "Syarat Pembayaran", "Payment Terms", "Terms of Payment"],
  },

  // =========================================================================
  // 3B. SINGLE-DOCUMENT FIELDS: PACKING LIST ONLY (2 fields -> Info / NEUTRAL)
  // =========================================================================
  {
    fieldName: "Total_Jumlah_Berat",
    label: "Total Jumlah Berat",
    docs: ["PL"],
    aliases: ["Total_Jumlah_Berat", "Total Jumlah Berat", "Total Weight"],
    isNumeric: true,
  },
  {
    fieldName: "Tanda_Tangan",
    label: "Tanda Tangan",
    docs: ["PL"],
    aliases: ["Tanda_Tangan", "Tanda Tangan", "Signature", "Signed By", "Authorized Signature"],
  },

  // =========================================================================
  // 3C. SINGLE-DOCUMENT FIELDS: B/L ONLY (11 fields -> Info / NEUTRAL)
  // =========================================================================
  {
    fieldName: "No_BL",
    label: "No B/L",
    docs: ["BL"],
    aliases: ["No_BL", "No BL", "No B/L", "Nomor_BL", "Nomor BL", "BL Number", "B/L No", "Sea Waybill Number"],
  },
  {
    fieldName: "Tanggal_BL",
    label: "Tanggal B/L",
    docs: ["BL"],
    aliases: ["Tanggal_BL", "Tanggal BL", "Tanggal B/L", "BL Date", "Date of Issue", "Shipped on Board Date"],
    isDate: true,
  },
  {
    fieldName: "Shipper",
    label: "Shipper",
    docs: ["BL"],
    aliases: ["Shipper", "Identitas_Pengirim", "Identitas Pengirim", "Pengirim"],
  },
  {
    fieldName: "Consignee",
    label: "Consignee",
    docs: ["BL"],
    aliases: ["Consignee", "Pemilik_Barang", "Pemilik Barang"],
  },
  {
    fieldName: "Notify_Party",
    label: "Notify Party",
    docs: ["BL"],
    aliases: ["Notify_Party", "Notify Party"],
  },
  {
    fieldName: "Voyage_Number",
    label: "Voyage Number",
    docs: ["BL"],
    aliases: ["Voyage_Number", "Voyage Number", "Voyage No", "Voyage"],
  },
  {
    fieldName: "Container_Number",
    label: "Container Number",
    docs: ["BL"],
    aliases: ["Container_Number", "Container Number", "Container No", "No Container"],
  },
  {
    fieldName: "Seal_Number",
    label: "Seal Number",
    docs: ["BL"],
    aliases: ["Seal_Number", "Seal Number", "Seal No", "No Seal"],
  },
  {
    fieldName: "Freight_Term",
    label: "Freight Term",
    docs: ["BL"],
    aliases: ["Freight_Term", "Freight Term", "Freight Terms"],
  },
  {
    fieldName: "Measurement",
    label: "Measurement",
    docs: ["BL"],
    aliases: ["Measurement", "Volume", "CBM"],
  },
  {
    fieldName: "Original_or_Surrendered",
    label: "Original or Surrendered",
    docs: ["BL"],
    aliases: ["Original_or_Surrendered", "Original or Surrendered", "Original/Surrendered", "BL Type"],
  },
];

/**
 * Returns the extraction alias keys for a field in a specific Stage 1 document.
 */
export function getStage1AliasesForDoc(
  def: Stage1FieldDef,
  docCode: Stage1DocCode
): string[] {
  const docSpecific = def.docAliases?.[docCode] ?? [];
  const seen = new Set<string>();
  const merged: string[] = [];
  for (const key of [def.fieldName, ...def.aliases, ...docSpecific]) {
    if (!seen.has(key)) {
      seen.add(key);
      merged.push(key);
    }
  }
  return merged;
}
