export type ReviewTableSourceDoc = "Invoice" | "Packing list" | "BL";

export interface ReviewFieldItem {
  id: string;
  value: string;
  verified?: boolean;
}

export interface ReviewField {
  key: string;
  /** Display label on the left; defaults to `key` (or `key (N)` when multiple items exist). */
  label?: string;
  /** Optional custom hex/CSS color for the vertical accent bar. */
  color?: string;
  /** Single string value (ignored when `items` is provided). */
  value?: string;
  /** Verified state for single-value fields. */
  verified?: boolean;
  /** Multi-occurrence values (e.g. `No_SC_Order_No (2)`), each with its own check toggle. */
  items?: ReviewFieldItem[];
}

export interface ReviewTableColumn {
  key: string;
  label: string;
  /** Optional custom hex/CSS color for the header accent bar. */
  color?: string;
  /** Whether cells in this column display a verified check toggle (defaults to true). */
  verifiable?: boolean;
}

export interface ReviewTableCell {
  value: string;
  verified?: boolean;
}

export interface ReviewTableRow {
  id: string;
  cells: Record<string, string | ReviewTableCell>;
}

export interface ReviewTable {
  id: string;
  title: string;
  sourceDoc: ReviewTableSourceDoc;
  columns: ReviewTableColumn[];
  rows: ReviewTableRow[];
}

export interface SelectedReviewCell {
  tableId: string;
  tableTitle: string;
  rowId: string;
  rowNumber: number;
  columnKey: string;
  columnLabel: string;
  value: string;
}

const FIXED_TABLE_ORDER: Record<ReviewTableSourceDoc, number> = {
  Invoice: 1,
  "Packing list": 2,
  BL: 3,
};

/**
 * Returns non-empty tables ordered strictly as:
 * 1. Table 1 (Invoice)
 * 2. Table 2 (Packing list)
 * 3. Table 3 (BL)
 */
export function normalizeVisibleReviewTables(tables: ReviewTable[]): ReviewTable[] {
  return tables
    .filter((table) => Array.isArray(table.rows) && table.rows.length > 0)
    .slice()
    .sort(
      (a, b) =>
        (FIXED_TABLE_ORDER[a.sourceDoc] ?? 99) - (FIXED_TABLE_ORDER[b.sourceDoc] ?? 99)
    );
}

/**
 * Orders table columns so the canonical core columns come first, followed by any remaining columns.
 */
export function orderReviewTableColumns(columns: ReviewTableColumn[]): ReviewTableColumn[] {
  const priorityOrder = [
    "Spesifikasi",
    "Jumlah_Coil_Item",
    "Gross_Weight",
    "Ukuran_Barang",
  ];
  const rankMap = new Map<string, number>(
    priorityOrder.map((key, idx) => [key, idx])
  );
  return columns.slice().sort((a, b) => {
    const rankA = rankMap.get(a.key) ?? 999;
    const rankB = rankMap.get(b.key) ?? 999;
    if (rankA !== rankB) return rankA - rankB;
    return 0;
  });
}

export const SAMPLE_REVIEW_FIELDS: ReviewField[] = [
  {
    key: "Gross_Weight",
    color: "#059669",
    value: "1,053.689",
  },
  {
    key: "Identitas_Pembeli",
    color: "#0D9488",
    value:
      "PT. UNITED STEEL CENTER INDONESIA\nKAWASAN INDUSTRI MITRA KARAWANG JL MITRA\nRAYA SELATAN II, F, 1, PARUNGMULYA, CIAMPEL, KAB. KARAWANG, JAWA BARAT, 41363 INDONESIA",
  },
  {
    key: "Identitas_Penjual",
    color: "#0284C7",
    value:
      "Marubeni-Itochu Steel Inc.\nNihonbashi 1-chome Bldg.\n4-1 Nihonbashi 1-chome, Chuo-ku, Tokyo, 103-8247, Japan",
  },
  {
    key: "Jumlah_Coil",
    color: "#06B6D4",
    value: "118",
  },
  {
    key: "Marks_Number",
    color: "#7C3AED",
    value: "PT. UNITED STEEL CENTER\nINDONESIA / IAMI\nINDONESIA\nJAKARTA",
  },
  {
    key: "Nama_Komoditi",
    color: "#4F46E5",
    value:
      "COLD ROLLED COIL\nHOT ROLLED STEEL SHEET IN COIL\n(PO COIL)\nGALVANNEALED COIL",
  },
  {
    key: "Negara_Asal",
    color: "#DB2777",
    value: "KOREA",
  },
  {
    key: "Negara_Tujuan",
    color: "#0F172A",
    value: "INDONESIA",
  },
  {
    key: "Net_Weight",
    color: "#65A30D",
    value: "1,045.140",
  },
  {
    key: "No_Invoice",
    color: "#9333EA",
    value: "4JV2X125",
  },
  {
    key: "No_SC_Order_No",
    label: "No_SC_Order_No (2)",
    color: "#16A34A",
    items: [
      {
        id: "sc_set_1",
        value:
          "BK089112 S2502PTAKFCR002\nBK089122 S2502PTAKFCR002\nBK089132 S2502PTAKFCR002\nBK089212 S2502PTAKFCR003",
      },
      {
        id: "sc_set_2",
        value:
          "BK091123 S2503PTAKFCR003\nBK091133 S2503PTAKFCR003\nBK091143 S2503PTAKFCR003\nBK091203 S2503PTAKFCR004",
      },
    ],
  },
];

const DEFAULT_TABLE_COLUMNS: ReviewTableColumn[] = [
  { key: "Spesifikasi", label: "Spesifikasi", color: "#8B5CF6", verifiable: true },
  { key: "Jumlah_Coil_Item", label: "Jumlah_Coil_Item", color: "#EF4444", verifiable: true },
  { key: "Gross_Weight", label: "Gross_Weight", color: "#10B981", verifiable: true },
  { key: "Ukuran_Barang", label: "Ukuran_Barang", color: "#F59E0B", verifiable: true },
];

export const SAMPLE_REVIEW_TABLES: ReviewTable[] = [
  {
    id: "table-1-invoice",
    title: "Table 1",
    sourceDoc: "Invoice",
    columns: DEFAULT_TABLE_COLUMNS,
    rows: [
      {
        id: "inv-row-1",
        cells: {
          Spesifikasi: "JSC270C",
          Jumlah_Coil_Item: "2",
          Gross_Weight: "18.504",
          Ukuran_Barang: "1.0MM X 821MM X COIL",
        },
      },
      {
        id: "inv-row-2",
        cells: {
          Spesifikasi: "JSC270D",
          Jumlah_Coil_Item: "3",
          Gross_Weight: "21.961",
          Ukuran_Barang: "0.7MM X 1455MM X COIL",
        },
      },
      {
        id: "inv-row-3",
        cells: {
          Spesifikasi: "JSC270D",
          Jumlah_Coil_Item: "3",
          Gross_Weight: "21.476",
          Ukuran_Barang: "1.4MM X 945MM X COIL",
        },
      },
      {
        id: "inv-row-4",
        cells: {
          Spesifikasi: "JSC270D",
          Jumlah_Coil_Item: "2",
          Gross_Weight: "19.504",
          Ukuran_Barang: "1.4MM X 1040MM X COIL",
        },
      },
      {
        id: "inv-row-5",
        cells: {
          Spesifikasi: "JSC270D",
          Jumlah_Coil_Item: "3",
          Gross_Weight: "26.914",
          Ukuran_Barang: "1.4MM X 1236MM X COIL",
        },
      },
      {
        id: "inv-row-6",
        cells: {
          Spesifikasi: "JSC270E",
          Jumlah_Coil_Item: "2",
          Gross_Weight: "20.402",
          Ukuran_Barang: "2.0MM X 1296MM X COIL",
        },
      },
      {
        id: "inv-row-7",
        cells: {
          Spesifikasi: "JSC270D",
          Jumlah_Coil_Item: "2",
          Gross_Weight: "19.442",
          Ukuran_Barang: "0.8MM X 1275MM X COIL",
        },
      },
      {
        id: "inv-row-8",
        cells: {
          Spesifikasi: "JSH270C-P",
          Jumlah_Coil_Item: "4",
          Gross_Weight: "40.668",
          Ukuran_Barang: "1.6MM X 1056MM X COIL",
        },
      },
      {
        id: "inv-row-9",
        cells: {
          Spesifikasi: "JSH270C-P",
          Jumlah_Coil_Item: "2",
          Gross_Weight: "19.972",
          Ukuran_Barang: "1.6MM X 1160MM X COIL",
        },
      },
      {
        id: "inv-row-10",
        cells: {
          Spesifikasi: "JSH270C-P",
          Jumlah_Coil_Item: "3",
          Gross_Weight: "23.636",
          Ukuran_Barang: "2.0MM X 1309MM X COIL",
        },
      },
    ],
  },
  {
    id: "table-2-packing-list",
    title: "Table 2",
    sourceDoc: "Packing list",
    columns: DEFAULT_TABLE_COLUMNS,
    rows: [
      {
        id: "pl-row-1",
        cells: {
          Spesifikasi: "JSH590R-P",
          Jumlah_Coil_Item: "2",
          Gross_Weight: "19.772",
          Ukuran_Barang: "2.0MM X 1160MM X COIL",
        },
      },
      {
        id: "pl-row-2",
        cells: {
          Spesifikasi: "JSH440WN-P",
          Jumlah_Coil_Item: "2",
          Gross_Weight: "29.428",
          Ukuran_Barang: "3.2MM X 1219MM X COIL",
        },
      },
      {
        id: "pl-row-3",
        cells: {
          Spesifikasi: "JSC270C",
          Jumlah_Coil_Item: "8",
          Gross_Weight: "77.876",
          Ukuran_Barang: "1.0MM X 821MM X COIL",
        },
      },
      {
        id: "pl-row-4",
        cells: {
          Spesifikasi: "JSC270C",
          Jumlah_Coil_Item: "9",
          Gross_Weight: "79.243",
          Ukuran_Barang: "1.0MM X 1062MM X COIL",
        },
      },
      {
        id: "pl-row-5",
        cells: {
          Spesifikasi: "JSC270D",
          Jumlah_Coil_Item: "3",
          Gross_Weight: "23.051",
          Ukuran_Barang: "1.4MM X 945MM X COIL",
        },
      },
      {
        id: "pl-row-6",
        cells: {
          Spesifikasi: "JSC270D",
          Jumlah_Coil_Item: "3",
          Gross_Weight: "25.391",
          Ukuran_Barang: "1.4MM X 1040MM X COIL",
        },
      },
    ],
  },
  {
    id: "table-3-bl",
    title: "Table 3",
    sourceDoc: "BL",
    columns: DEFAULT_TABLE_COLUMNS,
    rows: [],
  },
];
