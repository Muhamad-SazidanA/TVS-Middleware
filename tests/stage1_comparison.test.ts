import assert from "node:assert/strict";
import test from "node:test";
import {
  adaptBatchToModel,
  buildComparisonFields,
  buildStage1ComparisonRows,
  evaluateBatchComparison,
  getStage1CellComparisonStatus,
  getStage1KuncianExplanation,
  matchesStage1HeaderSearch,
  matchesStage1StatusKeyword,
} from "../src/app/matching/_components/detailAdapter";
import {
  filterCategoryData,
  inferMultiPageCoordinates,
} from "../src/utils/nanonetsFilter";
import { STAGE1_FIELD_DEFS, STAGE1_TABLE_DEFS, getStage1TableColsForDoc } from "../src/utils/stage1Config";
import {
  buildBulkHeaderSourceOverrides,
  buildPersistedStage1LockPayload,
  getMissingMismatchKuncianFields,
  resolveStage1Kuncian,
} from "../src/utils/stageLocks";
import { STAGE3_CROSSWALK_PREVIEW } from "../src/utils/stagePipelineConfig";
import { hasIncompleteBatchDetails } from "../src/utils/workflowStatus";
import type { DbEquivalencyGroup } from "../src/utils/valueEquivalency";

test("STAGE1_FIELD_DEFS & STAGE1_TABLE_DEFS follow exact canonical specification (Invoice=19, PL=16, B/L=20, Total=29; Table=8)", () => {
  const invCount = STAGE1_FIELD_DEFS.filter((d) => d.docs.includes("Invoice")).length;
  const plCount = STAGE1_FIELD_DEFS.filter((d) => d.docs.includes("PL")).length;
  const blCount = STAGE1_FIELD_DEFS.filter((d) => d.docs.includes("BL")).length;

  assert.equal(invCount, 19);
  assert.equal(plCount, 16);
  assert.equal(blCount, 20);
  assert.equal(STAGE1_FIELD_DEFS.length, 29);

  assert.deepEqual(
    STAGE1_FIELD_DEFS.map((d) => d.fieldName),
    [
      "Shipper",
      "Identitas_Penjual",
      "Identitas_Pembeli",
      "Pelabuhan_Asal",
      "Pelabuhan_Tujuan",
      "Deskripsi_Barang",
      "Marks_Number",
      "Gross_Weight",
      "Net_Weight",
      "Jumlah_Coil",
      "No_Invoice",
      "Tanggal_Invoice",
      "No_SC_Order_No",
      "Negara_Asal",
      "Negara_Tujuan",
      "Section_Code",
      "Incoterms_Lokasi",
      "Mata_Uang",
      "Nilai_Total_Invoice",
      "Container_Number",
      "Freight_Term",
      "Measurement",
      "No_BL",
      "Notify_Party",
      "Original_or_Surrendered",
      "Seal_Number",
      "Tanggal_BL",
      "Vessel_Name",
      "Voyage_Number",
    ]
  );

  // Table columns strictly scoped per Stage 1 document (No_SC & PO_Number removed -> 8 columns total)
  assert.equal(STAGE1_TABLE_DEFS.length, 8);
  assert.deepEqual(getStage1TableColsForDoc("Invoice"), [
    "Spesifikasi",
    "Ukuran_Barang",
    "Harga_Satuan",
    "Jumlah_Coil_Table",
    "Gross_Weight",
    "Net_Weight",
    "Nama_Komoditi",
    "Nilai_Barang",
  ]);
  assert.deepEqual(getStage1TableColsForDoc("PL"), [
    "Spesifikasi",
    "Ukuran_Barang",
    "Jumlah_Coil_Table",
    "Gross_Weight",
    "Net_Weight",
    "Nama_Komoditi",
  ]);
  assert.deepEqual(getStage1TableColsForDoc("BL"), [
    "Jumlah_Coil_Table",
    "Gross_Weight",
    "Net_Weight",
    "Nama_Komoditi",
  ]);
});

test("Stage 1 aligns Invoice | Packing List | B/L side-by-side without PIB and marks single-doc fields as Info/NEUTRAL", () => {
  const equivalencyGroups: DbEquivalencyGroup[] = [
    {
      id: 1,
      name: "Identitas_Penjual",
      category: "umum",
      canonical: "MARUBENI-ITOCHU STEEL INC",
      values: ["Marubeni-Itochu Steel Inc."],
    },
  ];

  const rawBatch = {
    id: "1001",
    totalFile: 3,
    status: "MISMATCHING",
    details: [
      {
        id: 11,
        fileType: "Invoice",
        fileId: "Invoice.pdf",
        isi: JSON.stringify({
          ocrPending: false,
          fields: {
            Nama_Komoditi: "COLD ROLLED COIL",
            Jumlah_Coil: "118",
            Net_Weight: "1045.140",
            Gross_Weight: "1053.689",
            Marks_Number: "USC-001",
            Pelabuhan_Asal: "KWANGYANG",
            Pelabuhan_Tujuan: "TANJUNG PRIOK",
            No_Invoice: "4JV2X125",
            Tanggal_Invoice: "2025-03-18",
            No_SC_Order_No: "SC-881",
            Identitas_Penjual: "MARUBENI-ITOCHU STEEL INC",
            Identitas_Pembeli: "PT. UNITED STEEL CENTER INDONESIA",
            Moda: "SEA",
            Vessel_Name: "ASL TRINITY",
            Negara_Asal: "KOREA",
            Negara_Tujuan: "INDONESIA",
            Section_Code: "SEC-01",
            Mata_Uang: "USD",
            Nilai_Total_Invoice: "950000",
            Incoterms_Lokasi: "CIF JAKARTA",
            Syarat_Pembayaran: "L/C AT SIGHT",
          },
          table: [
            {
              Spesifikasi: "JSC270C",
              Ukuran_Barang: "1.0MM X 821MM X C",
              Harga_Satuan: "885.61",
              Jumlah_Coil_Item: "118",
              Gross_Weight: "1053.689",
              Net_Weight: "1045.140",
              Nama_Komoditi: "COLD ROLLED COIL",
              Nilai_Barang: "950000",
            },
          ],
        }),
      },
      {
        id: 12,
        fileType: "Packing List",
        fileId: "PL.pdf",
        isi: JSON.stringify({
          ocrPending: false,
          fields: {
            Nama_Komoditi: "COLD ROLLED COIL",
            Jumlah_Coil: "118",
            Net_Weight: "1045.140",
            Gross_Weight: "1053.689",
            Marks_Number: "USC-001",
            Pelabuhan_Asal: "KWANGYANG",
            Pelabuhan_Tujuan: "TANJUNG PRIOK",
            No_Invoice: "4JV2X125",
            Tanggal_Invoice: "2025-03-18",
            No_SC_Order_No: "SC-881",
            Identitas_Penjual: "Marubeni-Itochu Steel Inc.",
            Identitas_Pembeli: "PT. UNITED STEEL CENTER INDONESIA",
            Moda: "SEA",
            Vessel_Name: "ASL TRINITY",
            Negara_Asal: "KOREA",
            Negara_Tujuan: "INDONESIA",
            Section_Code: "SEC-01",
            Total_Jumlah_Berat: "1053.689",
            Tanda_Tangan: "SIGNED",
          },
          table: [
            {
              Spesifikasi: "JSC270C",
              Ukuran_Barang: "1.0MM X 821MM X C",
              Jumlah_Coil_Item: "118",
              Gross_Weight: "1053.689",
              Net_Weight: "1045.140",
              Nama_Komoditi: "COLD ROLLED COIL",
            },
          ],
        }),
      },
      {
        id: 13,
        fileType: "Bill of Lading",
        fileId: "BL.pdf",
        isi: JSON.stringify({
          ocrPending: false,
          fields: {
            Nama_Komoditi: "COLD ROLLED COIL",
            Jumlah_Coil: "118",
            Net_Weight: "999.000", // intentional mismatch on BL only
            Gross_Weight: "1053.689",
            Marks_Number: "USC-001",
            Pelabuhan_Asal: "KWANGYANG",
            Pelabuhan_Tujuan: "TANJUNG PRIOK",
            No_Invoice: "4JV2X125",
            No_BL: "WHKWJK25032203",
            Tanggal_BL: "2025-03-23",
            Shipper: "MARUBENI-ITOCHU",
            Consignee: "PT. UNITED STEEL CENTER INDONESIA",
            Notify_Party: "SAME AS CONSIGNEE",
            Vessel_Name: "ASL TRINITY",
            Voyage_Number: "V.025S",
            Container_Number: "CONT-001",
            Seal_Number: "SEAL-001",
            Freight_Term: "FREIGHT PREPAID",
            Measurement: "25.4 CBM",
            Original_or_Surrendered: "SURRENDERED",
          },
          table: [
            {
              Jumlah_Coil_Table: "118",
              Gross_Weight: "1053.689",
              Net_Weight: "1045.140",
              Nama_Komoditi: "COLD ROLLED COIL",
            },
          ],
        }),
      },
    ],
  };

  assert.equal(hasIncompleteBatchDetails(rawBatch), false);

  const model = adaptBatchToModel(rawBatch);
  assert.deepEqual(
    model.supporting.map((d) => d.code),
    ["Invoice", "PL", "BL"]
  );

  const rows = buildStage1ComparisonRows(model, equivalencyGroups);
  assert.equal(rows.length, 29);
  assert.equal(rows.find((r) => r.fieldName === "Moda"), undefined);
  assert.equal(rows.find((r) => r.fieldName === "Syarat_Pembayaran"), undefined);

  // Row 3: Identitas_Pembeli (Inv/PL) aligns with Consignee (B/L) across all 3 documents
  const buyerRow = rows.find((r) => r.fieldName === "Identitas_Pembeli");
  assert.equal(buyerRow?.number, "3");
  assert.equal(buyerRow?.isComparable, true);
  assert.equal(buyerRow?.status, "MATCH");
  assert.equal(buyerRow?.cells.BL.applicable, true);
  assert.equal(buyerRow?.cells.BL.value, "PT. UNITED STEEL CENTER INDONESIA");

  // Row 11: No_Invoice aligns across all 3 documents (Invoice | Packing List | B/L)
  const noInvRow = rows.find((r) => r.fieldName === "No_Invoice");
  assert.equal(noInvRow?.number, "11");
  assert.equal(noInvRow?.status, "MATCH");
  assert.equal(noInvRow?.cells.BL.value, "4JV2X125");

  // 3-doc shared matching field via Kamus / direct match
  const descRow = rows.find((r) => r.fieldName === "Deskripsi_Barang");
  assert.equal(descRow?.isComparable, true);
  assert.equal(descRow?.status, "MATCH");
  assert.equal(descRow?.cells.Invoice.value, "COLD ROLLED COIL");
  assert.equal(descRow?.cells.PL.value, "COLD ROLLED COIL");
  assert.equal(descRow?.cells.BL.value, "COLD ROLLED COIL");

  // Vessel_Name is aligned across all 3 documents (Invoice | Packing List | B/L)
  const vesselRow = rows.find((r) => r.fieldName === "Vessel_Name");
  assert.equal(vesselRow?.number, "28");
  assert.equal(vesselRow?.isComparable, true);
  assert.equal(vesselRow?.status, "MATCH");
  assert.equal(vesselRow?.cells.Invoice.value, "ASL TRINITY");
  assert.equal(vesselRow?.cells.PL.value, "ASL TRINITY");
  assert.equal(vesselRow?.cells.BL.value, "ASL TRINITY");

  // 2-doc Invoice + PL field: BL cell must be "-" (not applicable) and Kamus matches Identitas_Penjual
  const sellerRow = rows.find((r) => r.fieldName === "Identitas_Penjual");
  assert.equal(sellerRow?.isComparable, true);
  assert.equal(sellerRow?.status, "MATCH");
  assert.equal(sellerRow?.cells.BL.applicable, false);
  assert.equal(sellerRow?.cells.BL.value, "-");

  // Single-doc populated B/L & Invoice fields auto-MATCH (no comparator, never Info)
  const freightRow = rows.find((r) => r.fieldName === "Freight_Term");
  assert.equal(freightRow?.isComparable, false);
  assert.equal(freightRow?.status, "MATCH");
  assert.equal(freightRow?.cells.Invoice.value, "-");
  assert.equal(freightRow?.cells.PL.value, "-");
  assert.equal(freightRow?.cells.BL.value, "FREIGHT PREPAID");

  // Single-doc Invoice fields auto-MATCH when populated
  const mataUangRow = rows.find((r) => r.fieldName === "Mata_Uang");
  assert.equal(mataUangRow?.isComparable, false);
  assert.equal(mataUangRow?.status, "MATCH");
  assert.equal(mataUangRow?.cells.Invoice.value, "USD");
  assert.equal(mataUangRow?.cells.PL.value, "-");
  assert.equal(mataUangRow?.cells.BL.value, "-");

  // Single outlier mismatch in BL for Net_Weight across all 37 Stage 1 Header + Table items
  const evalResult = evaluateBatchComparison(rawBatch, equivalencyGroups);
  assert.equal(evalResult.isStage1Mode, true);
  assert.equal(evalResult.status, "Mismatching");
  assert.equal(evalResult.mismatchedFields, 1);
  assert.equal(evalResult.matchedFields, 36);
  assert.equal(evalResult.docStatuses.Invoice?.status, "Match");
  assert.equal(evalResult.docStatuses.Packing_List?.status, "Match");
  assert.equal(evalResult.docStatuses.Bill_of_Lading?.status, "Mismatch");

  // Raw Nanonets values stay intact for Excel export while manualEdits & manualMatches resolve status
  const manualBatch = structuredClone(rawBatch);
  manualBatch.details[2]!.isi = JSON.stringify({
    ...JSON.parse(manualBatch.details[2]!.isi),
    manualMatches: {
      stage1_Net_Weight: { confirmed: true, confirmedBy: "Operator A" },
    },
  });
  const afterManualEval = evaluateBatchComparison(manualBatch, equivalencyGroups);
  assert.equal(afterManualEval.status, "Matching");
  assert.equal(afterManualEval.mismatchedFields, 0);
  assert.equal(afterManualEval.docStatuses.Bill_of_Lading?.status, "Match");
  const nwRow = afterManualEval.stage1Rows?.find((r) => r.fieldName === "Net_Weight");
  assert.equal(nwRow?.cells.BL.rawValue, "999.000");
  assert.equal(nwRow?.status, "MATCH");
});

test("Stage 1 batch with manualEdit uses edited value for matching while keeping rawValue untouched", () => {
  const rawBatch = {
    id: "1002",
    totalFile: 3,
    details: [
      {
        id: 21,
        fileType: "Invoice",
        isi: JSON.stringify({
          ocrPending: false,
          fields: { No_Invoice: "INV-01" },
        }),
      },
      {
        id: 22,
        fileType: "Packing List",
        isi: JSON.stringify({
          ocrPending: false,
          fields: { No_Invoice: "INV 01" },
          manualEdits: {
            No_Invoice: { oldValue: "INV 01", newValue: "INV-01" },
          },
        }),
      },
      {
        id: 23,
        fileType: "BL",
        isi: JSON.stringify({
          ocrPending: false,
          fields: { No_BL: "BL-01", No_Invoice: "INV-01" },
        }),
      },
    ],
  };

  const res = evaluateBatchComparison(rawBatch);
  const invNoRow = res.stage1Rows?.find((r) => r.fieldName === "No_Invoice");
  assert.equal(invNoRow?.status, "MATCH");
  assert.equal(invNoRow?.cells.PL.value, "INV-01");
  assert.equal(invNoRow?.cells.PL.rawValue, "INV 01");
  assert.equal(invNoRow?.cells.PL.isManual, true);
});

test("Stage 1 Data Kuncian respects Edit Manual > Invoice > PL > BL priority, supports user overrides, and aligns with Stage 3 Crosswalk", () => {
  const stage1FieldSet = new Set(STAGE1_FIELD_DEFS.map((d) => d.fieldName));
  for (const item of STAGE3_CROSSWALK_PREVIEW) {
    assert.ok(
      stage1FieldSet.has(item.stage1FieldName),
      `Stage 3 crosswalk key "${item.stage1FieldName}" must exist in STAGE1_FIELD_DEFS`
    );
  }

  const rawBatch = {
    id: "1003",
    totalFile: 3,
    details: [
      {
        id: 31,
        fileType: "Invoice",
        isi: JSON.stringify({
          ocrPending: false,
          fields: {
            Net_Weight: "1045.140",
            Gross_Weight: "1053.689",
            No_Invoice: "INV-2026",
            Vessel_Name: "ASL TRINITY",
          },
        }),
      },
      {
        id: 32,
        fileType: "Packing List",
        isi: JSON.stringify({
          ocrPending: false,
          fields: {
            Net_Weight: "1045.140",
            Gross_Weight: "1055.000",
            No_Invoice: "INV-2026",
            Vessel_Name: "ASL TRINITY",
          },
          manualEdits: {
            Gross_Weight: { oldValue: "1055.000", newValue: "1054.200" },
          },
        }),
      },
      {
        id: 33,
        fileType: "Bill of Lading",
        isi: JSON.stringify({
          ocrPending: false,
          fields: {
            Net_Weight: "1046.000",
            Gross_Weight: "1053.689",
            No_BL: "BL-2026",
            Vessel_Name: "ASL TRINITY",
          },
        }),
      },
    ],
  };

  // 1. Default state: MATCH fields (3/3 same Vessel_Name, Inv/PL No_Invoice, 1-doc No_BL) auto-lock automatically;
  //    MISMATCH fields (Net_Weight, Gross_Weight) stay unselected until operator chooses Patokan
  const evalDefault = evaluateBatchComparison(rawBatch);
  assert.equal(evalDefault.stage1Kuncian?.byFieldName.Net_Weight?.sourceDoc, null);
  assert.equal(evalDefault.stage1Kuncian?.byFieldName.Net_Weight?.value, "-");
  assert.equal(evalDefault.stage1Kuncian?.byFieldName.Net_Weight?.resolutionMode, "EMPTY");
  assert.equal(evalDefault.stage1Kuncian?.byFieldName.Gross_Weight?.sourceDoc, null);
  assert.equal(evalDefault.stage1Kuncian?.byFieldName.Gross_Weight?.resolutionMode, "EMPTY");
  assert.equal(evalDefault.stage1Kuncian?.byFieldName.Vessel_Name?.sourceDoc, "Invoice");
  assert.equal(evalDefault.stage1Kuncian?.byFieldName.Vessel_Name?.value, "ASL TRINITY");
  assert.equal(evalDefault.stage1Kuncian?.byFieldName.Vessel_Name?.resolutionMode, "AUTO_MATCHED");
  assert.equal(evalDefault.stage1Kuncian?.byFieldName.Vessel_Name?.isOverride, false);
  assert.equal(evalDefault.stage1Kuncian?.byFieldName.No_Invoice?.sourceDoc, "Invoice");
  assert.equal(evalDefault.stage1Kuncian?.byFieldName.No_Invoice?.value, "INV-2026");
  assert.equal(evalDefault.stage1Kuncian?.byFieldName.No_Invoice?.resolutionMode, "AUTO_MATCHED");
  assert.equal(evalDefault.stage1Kuncian?.byFieldName.No_BL?.sourceDoc, "BL");
  assert.equal(evalDefault.stage1Kuncian?.byFieldName.No_BL?.value, "BL-2026");
  assert.equal(evalDefault.stage1Kuncian?.byFieldName.No_BL?.resolutionMode, "AUTO_SINGLE_DOC");
  assert.equal(evalDefault.stage1Kuncian?.byFieldName.No_BL?.isOverride, false);
  assert.equal(evalDefault.stage1Kuncian?.summary.filledFields, 3);

  // 2. User explicitly selects B/L for Net_Weight & PL for Gross_Weight -> persists cleanly into LOCKED StageSnapshot
  const overridePayload = buildPersistedStage1LockPayload(evalDefault.stage1Rows || [], {
    Net_Weight: "BL",
    Gross_Weight: "PL",
  });
  const resolvedLocked = resolveStage1Kuncian(evalDefault.stage1Rows || [], [
    {
      stage: "STAGE_1",
      status: "LOCKED",
      lockedData: JSON.stringify(overridePayload),
      lockedByName: "Reviewer 1",
      lockedAt: "2026-12-04T09:00:00.000Z",
    },
  ]);

  assert.equal(resolvedLocked.isLocked, true);
  assert.equal(resolvedLocked.lockedByName, "Reviewer 1");
  assert.equal(resolvedLocked.byFieldName.Net_Weight?.sourceDoc, "BL");
  assert.equal(resolvedLocked.byFieldName.Net_Weight?.value, "1046.000");
  assert.equal(resolvedLocked.byFieldName.Net_Weight?.isOverride, true);
  assert.equal(resolvedLocked.byFieldName.Net_Weight?.isPersistedLocked, true);
  assert.equal(resolvedLocked.byFieldName.Gross_Weight?.sourceDoc, "PL");
  assert.equal(resolvedLocked.byFieldName.Gross_Weight?.value, "1054.200");
  assert.equal(resolvedLocked.summary.overrideCount, 2);
});

test("Real Nanonets BL/PL/Invoice JSONs preserve raw OCR without silent normalization or fallbacks until UI Data Actions/Kamus apply", () => {
  const blRaw = [
    { label: "Pelabuhan_Tujuan", ocr_text: "JAKARTA INDONESIA", xmin: 690, xmax: 1008, ymin: 1262, ymax: 1287, type: "field" },
    { label: "Tanggal_BL", ocr_text: "MAR.23.2025", xmin: 1622, xmax: 1815, ymin: 2990, ymax: 3015, type: "field" },
    { label: "Vessel_Name", ocr_text: "ASL TRINITY", xmin: 132, xmax: 319, ymin: 1175, ymax: 1201, type: "field" },
    { label: "Freight_Term", ocr_text: "FREIGHT PREPAID", xmin: 1146, xmax: 1410, ymin: 2445, ymax: 2469, type: "field" },
    { label: "Jumlah_Coil", ocr_text: "118", xmin: 696, xmax: 746, ymin: 1478, ymax: 1506, type: "field" },
    { label: "Marks_Number", ocr_text: "PT . UNITED STEEL CENTER \nPOSCO \nGROSS WEIGHT***", xmin: 139, xmax: 523, ymin: 1547, ymax: 2291, type: "field" },
    { label: "Voyage_Number", ocr_text: "2501", xmin: 689, xmax: 758, ymin: 1178, ymax: 1202, type: "field" },
    { label: "Gross_Weight", ocr_text: "1,053.689 MT", xmin: 928, xmax: 1124, ymin: 1810, ymax: 1839, type: "field" },
    { label: "No_BL", ocr_text: "WHKWJK25032203", xmin: 1735, xmax: 2021, ymin: 317, ymax: 347, type: "field" },
    { label: "No_Invoice", ocr_text: "4JV2X125", xmin: 1600, xmax: 1750, ymin: 400, ymax: 430, type: "field" },
    { label: "Consignee", ocr_text: "PT.UNITED STEEL CENTER INDONESIA \nKAWASAN INDUSTRI MITRA KARAWANG **", xmin: 135, xmax: 1077, ymin: 564, ymax: 726, type: "field" },
    { label: "Shipper", ocr_text: "MARUBÉNI-ITOCHU STEEL, KOREA LTD.", xmin: 137, xmax: 1044, ymin: 294, ymax: 425, type: "field" },
    { label: "Pelabuhan_Asal", ocr_text: "KWANGYANG KOREA", xmin: 134, xmax: 464, ymin: 1256, ymax: 1290, type: "field" },
    { label: "Nama_Komoditi", ocr_text: "COLD ROLLED COIL \nHOT ROLLED STEEL SHEET IN COIL (PO COIL) \nGALVANNEALED COIL", xmin: 707, xmax: 1374, ymin: 1566, ymax: 1678, type: "field" },
    { label: "Net_Weight", ocr_text: "1,045.140 MT", xmin: 919, xmax: 1129, ymin: 1775, ymax: 1808, type: "field" },
    {
      label: "table",
      type: "table",
      xmin: 150,
      xmax: 1800,
      ymin: 1500,
      ymax: 1700,
      cells: [
        { row: 1, col: 1, label: "Nama_Komoditi", text: "COLD ROLLED COIL", xmin: 160, ymin: 1520, xmax: 450, ymax: 1550 },
        { row: 1, col: 2, label: "Jumlah_Coil_Table", text: "2", xmin: 550, ymin: 1520, xmax: 600, ymax: 1550 },
        { row: 1, col: 3, label: "Gross_Weight", text: "18.504", xmin: 800, ymin: 1520, xmax: 900, ymax: 1550 },
        { row: 1, col: 4, label: "Net_Weight", text: "18.360", xmin: 1000, ymin: 1520, xmax: 1100, ymax: 1550 },
        { row: 2, col: 1, label: "Nama_Komoditi", text: "HOT ROLLED STEEL SHEET IN COIL ( PO COIL )", xmin: 160, ymin: 1580, xmax: 450, ymax: 1610 },
        { row: 2, col: 2, label: "Jumlah_Coil_Table", text: "2", xmin: 550, ymin: 1580, xmax: 600, ymax: 1610 },
        { row: 2, col: 3, label: "Gross_Weight", text: "19.772", xmin: 800, ymin: 1580, xmax: 900, ymax: 1610 },
        { row: 2, col: 4, label: "Net_Weight", text: "19.620", xmin: 1000, ymin: 1580, xmax: 1100, ymax: 1610 },
      ],
    },
  ];

  const plRaw = [
    { label: "Pelabuhan_Asal", ocr_text: "KWANGYANG , KOREA", xmin: 369, xmax: 642, ymin: 1042, ymax: 1073, type: "field" },
    { label: "Pelabuhan_Tujuan", ocr_text: "JAKARTA , INDONESIA", xmin: 372, xmax: 679, ymin: 1114, ymax: 1145, type: "field" },
    { label: "Nama_Komoditi", ocr_text: "COLD ROLLED COIL \nHOT ROLLED STEEL SHEET IN COIL \n(PO COIL) \nGALVANNEALED COIL", xmin: 1036, xmax: 1579, ymin: 1289, ymax: 1433, type: "field" },
    { label: "No_Invoice", ocr_text: "4JV2X125", xmin: 1596, xmax: 1741, ymin: 284, ymax: 321, type: "field" },
    { label: "Tanggal_Invoice", ocr_text: "Mar. 18, 2025", xmin: 1506, xmax: 1704, ymin: 357, ymax: 392, type: "field" },
    { label: "Negara_Tujuan", ocr_text: "INDONESIA", xmin: 1908, xmax: 2068, ymin: 505, ymax: 535, type: "field" },
    { label: "Identitas_Penjual", ocr_text: "Marubeni-Itochu Steel Inc. \nNihonbashi 1-chome Bldg.\n4-1 Nihonbashi 1-chome, Chuo-ku, \nTokyo, 103-8247, Japan", xmin: 511, xmax: 2134, ymin: 122, ymax: 225, type: "field" },
    { label: "No_SC_Order_No", ocr_text: "BK089112 S2502PTAKFCR002 \nBK091113 S2503PTAKFCR003", xmin: 1418, xmax: 1866, ymin: 646, ymax: 936, type: "field" },
    { label: "No_SC_Order_No", ocr_text: "BK091123 S2503PTAKFCR003 \nBK092124 S2504PTAKFHR001", xmin: 204, xmax: 655, ymin: 2509, ymax: 2955, type: "field" },
    { label: "Marks_Number", ocr_text: "PT. UNITED STEEL CENTER \nPOSCO\nMADE IN KOREA", xmin: 244, xmax: 800, ymin: 1291, ymax: 1900, type: "field" },
    { label: "Section_Code", ocr_text: "BJV2", xmin: 2141, xmax: 2212, ymin: 286, ymax: 323, type: "field" },
    { label: "Vessel_Name", ocr_text: "ASL TRINITY", xmin: 280, xmax: 481, ymin: 1004, ymax: 1038, type: "field" },
    { label: "Identitas_Pembeli", ocr_text: "PT. UNITED STEEL CENTER INDONESIA\nKAWASAN INDUSTRI MITRA KARAWANG\nTAX ID: 002.047. 617. 2-431.000", xmin: 283, xmax: 1075, ymin: 466, ymax: 636, type: "field" },
    { label: "Negara_Asal", ocr_text: "KOREA", xmin: 1413, xmax: 1520, ymin: 496, ymax: 545, type: "field" },
    { label: "Net_Weight", ocr_text: "1,045.140", xmin: 1726, xmax: 1888, ymin: 1422, ymax: 1460, type: "field" },
    { label: "Gross_Weight", ocr_text: "1,053.689", xmin: 753, xmax: 917, ymin: 1419, ymax: 1461, type: "field" },
    { label: "Jumlah_Coil", ocr_text: "118", xmin: 538, xmax: 576, ymin: 1425, ymax: 1458, type: "field" },
    {
      label: "table",
      type: "table",
      xmin: 206,
      xmax: 1990,
      ymin: 448,
      ymax: 3161,
      cells: [
        { row: 1, col: 1, label: "Spesifikasi", text: "JSC270C", xmin: 205, ymin: 483, xmax: 338, ymax: 520 },
        { row: 1, col: 2, label: "Jumlah_Coil_Item", text: "2", xmin: 563, ymin: 558, xmax: 577, ymax: 584 },
        { row: 1, col: 3, label: "Gross_Weight", text: "18. 504", xmin: 800, ymin: 557, xmax: 907, ymax: 584 },
        { row: 1, col: 4, label: "Ukuran_Barang", text: "1.0MM X 821MM X C", xmin: 1122, ymin: 510, xmax: 1429, ymax: 549 },
        { row: 1, col: 5, label: "Net_Weight", text: "18. 360", xmin: 1772, ymin: 553, xmax: 1880, ymax: 585 },
        { row: 1, col: 6, label: "Nama_Komoditi", text: "COLD ROLLED COIL", xmin: 201, ymin: 443, xmax: 502, ymax: 479 },
        { row: 1, col: 7, label: "No_SC", text: "BK089112", xmin: 1500, ymin: 520, xmax: 1620, ymax: 550 },
        { row: 1, col: 8, label: "PO_Number", text: "S2502PTAKFCR002", xmin: 1630, ymin: 520, xmax: 1750, ymax: 550 },
      ],
    },
    {
      label: "table",
      type: "table",
      xmin: 218,
      xmax: 2028,
      ymin: 443,
      ymax: 1386,
      cells: [
        { row: 1, col: 1, label: "Spesifikasi", text: "JSH590R-P", xmin: 218, ymin: 453, xmax: 379, ymax: 489 },
        { row: 1, col: 2, label: "Jumlah_Coil_Item", text: "2", xmin: 556, ymin: 491, xmax: 594, ymax: 559 },
        { row: 1, col: 3, label: "Gross_Weight", text: "19. 772", xmin: 811, ymin: 527, xmax: 916, ymax: 555 },
        { row: 1, col: 4, label: "Ukuran_Barang", text: "2. OMM X 1160MM X C", xmin: 1133, ymin: 489, xmax: 1459, ymax: 521 },
        { row: 1, col: 5, label: "Net_Weight", text: "19. 620", xmin: 1781, ymin: 520, xmax: 1890, ymax: 560 },
        { row: 1, col: 6, label: "Nama_Komoditi", text: "HOT ROLLED STEEL SHEET IN COIL ( PO COIL )", xmin: 0, ymin: 0, xmax: 36, ymax: 38 },
        { row: 1, col: 7, label: "No_SC", text: "BK091013", xmin: 1500, ymin: 490, xmax: 1620, ymax: 520 },
        { row: 1, col: 8, label: "PO_Number", text: "S2503PTAKFHR003", xmin: 1630, ymin: 490, xmax: 1750, ymax: 520 },
      ],
    },
  ];

  const invRaw = [
    { label: "Identitas_Penjual", ocr_text: "Marubeni-Itochu Steel Inc. \nNihonbashi 1-chome Bldg. \n4-1 Nihonbashi 1-chome, Chuo-ku, \nTokyo, 103-8247, Japan", xmin: 482, xmax: 2154, ymin: 102, ymax: 199, type: "field" },
    { label: "Marks_Number", ocr_text: "PT. UNITED STEEL CENTER \nPOSCO\nMADE IN KOREA", xmin: 208, xmax: 796, ymin: 1309, ymax: 1945, type: "field" },
    { label: "Nama_Komoditi", ocr_text: "COLD ROLLED COIL \nHOT ROLLED STEEL SHEET IN COIL \n( PO COIL ) \nGALVANNEALED COIL", xmin: 1030, xmax: 1598, ymin: 1308, ymax: 1456, type: "field" },
    { label: "Negara_Asal", ocr_text: "KOREA", xmin: 1424, xmax: 1519, ymin: 491, ymax: 518, type: "field" },
    { label: "Tanggal_Invoice", ocr_text: "Mar. 18, 2025", xmin: 1517, xmax: 1723, ymin: 342, ymax: 371, type: "field" },
    { label: "No_SC_Order_No", ocr_text: "BK089112 S2502PTAKFCR002 \nBK091113 S2503PTAKFCR003", xmin: 1425, xmax: 1892, ymin: 639, ymax: 938, type: "field" },
    { label: "No_SC_Order_No", ocr_text: "BK091123 S2503PTAKFCR003 \nBK092124 S2504PTAKFHR001", xmin: 172, xmax: 647, ymin: 2570, ymax: 3025, type: "field" },
    { label: "Section_Code", ocr_text: "BJV2", xmin: 2174, xmax: 2248, ymin: 266, ymax: 297, type: "field" },
    { label: "Vessel_Name", ocr_text: "ASL TRINITY", xmin: 245, xmax: 451, ymin: 1012, ymax: 1045, type: "field" },
    { label: "Identitas_Pembeli", ocr_text: "PT. UNITED STEEL CENTER INDONESIA \nKAWASAN INDUSTRI MITRA KARAWANG \nTAX ID: 002. 047. 617. 2-431.000", xmin: 244, xmax: 1059, ymin: 452, ymax: 639, type: "field" },
    { label: "Incoterms_Lokasi", ocr_text: "CIF", xmin: 1947, xmax: 2006, ymin: 1349, ymax: 1378, type: "field" },
    { label: "Pelabuhan_Asal", ocr_text: "KWANGYANG, KOREA", xmin: 339, xmax: 622, ymin: 1050, ymax: 1085, type: "field" },
    { label: "Pelabuhan_Tujuan", ocr_text: "JAKARTA, INDONESIA", xmin: 342, xmax: 660, ymin: 1125, ymax: 1155, type: "field" },
    { label: "No_Invoice", ocr_text: "4JV2X125", xmin: 1609, xmax: 1758, ymin: 265, ymax: 295, type: "field" },
    { label: "Negara_Tujuan", ocr_text: "INDONESIA", xmin: 1934, xmax: 2100, ymin: 482, ymax: 524, type: "field" },
    { label: "Nilai_Total_Invoice", ocr_text: "919, 989. 49", xmin: 2190, xmax: 2379, ymin: 1639, ymax: 1673, type: "field" },
    { label: "Gross_Weight", ocr_text: "1,053.689", xmin: 735, xmax: 901, ymin: 1450, ymax: 1484, type: "field" },
    { label: "Jumlah_Coil", ocr_text: "118", xmin: 520, xmax: 558, ymin: 1459, ymax: 1486, type: "field" },
    { label: "Mata_Uang", ocr_text: "USD", xmin: 2122, xmax: 2175, ymin: 1640, ymax: 1673, type: "field" },
    { label: "Net_Weight", ocr_text: "1,045.140", xmin: 1745, xmax: 1912, ymin: 1452, ymax: 1485, type: "field" },
    {
      label: "table",
      type: "table",
      xmin: 170,
      xmax: 2456,
      ymin: 483,
      ymax: 3254,
      cells: [
        { row: 1, col: 1, label: "Spesifikasi", text: "JSC270C", xmin: 169, ymin: 486, xmax: 315, ymax: 518 },
        { row: 1, col: 2, label: "Jumlah_Coil_Item", text: "2", xmin: 540, ymin: 563, xmax: 558, ymax: 587 },
        { row: 1, col: 3, label: "Gross_Weight", text: "18. 504", xmin: 787, ymin: 562, xmax: 897, ymax: 589 },
        { row: 1, col: 4, label: "Ukuran_Barang", text: "1. 0MM X 821MM X C", xmin: 1123, ymin: 524, xmax: 1442, ymax: 554 },
        { row: 1, col: 5, label: "Net_Weight", text: "18. 360", xmin: 1797, ymin: 555, xmax: 1909, ymax: 590 },
        { row: 1, col: 6, label: "Harga_Satuan", text: "885. 61", xmin: 2089, ymin: 522, xmax: 2204, ymax: 553 },
        { row: 1, col: 7, label: "Nilai_Barang", text: "16 , 259. 80", xmin: 2211, ymin: 559, xmax: 2375, ymax: 592 },
        { row: 1, col: 8, label: "Nama_Komoditi", text: "COLD ROLLED COIL", xmin: 167, ymin: 438, xmax: 472, ymax: 480 },
        { row: 1, col: 9, label: "No_SC", text: "BK089112", xmin: 1500, ymin: 520, xmax: 1620, ymax: 550 },
        { row: 1, col: 10, label: "PO_Number", text: "S2502PTAKFCR002", xmin: 1630, ymin: 520, xmax: 1750, ymax: 550 },
        { row: 2, col: 1, label: "Spesifikasi", text: "JSH590R-P", xmin: 170, ymin: 800, xmax: 315, ymax: 830 },
        { row: 2, col: 2, label: "Jumlah_Coil_Item", text: "2", xmin: 540, ymin: 800, xmax: 558, ymax: 830 },
        { row: 2, col: 3, label: "Gross_Weight", text: "19. 772", xmin: 787, ymin: 800, xmax: 897, ymax: 830 },
        { row: 2, col: 4, label: "Ukuran_Barang", text: "2.0MM X 1160MM X C", xmin: 1123, ymin: 800, xmax: 1442, ymax: 830 },
        { row: 2, col: 5, label: "Net_Weight", text: "19. 620", xmin: 1797, ymin: 800, xmax: 1909, ymax: 830 },
        { row: 2, col: 6, label: "Harga_Satuan", text: "950.00", xmin: 2089, ymin: 800, xmax: 2204, ymax: 830 },
        { row: 2, col: 7, label: "Nilai_Barang", text: "18,639.00", xmin: 2211, ymin: 800, xmax: 2375, ymax: 830 },
        { row: 2, col: 8, label: "Nama_Komoditi", text: "HOT ROLLED STEEL SHEET IN COIL ( PO COIL )", xmin: 167, ymin: 750, xmax: 472, ymax: 790 },
        { row: 2, col: 9, label: "No_SC", text: "BK091013", xmin: 1500, ymin: 800, xmax: 1620, ymax: 830 },
        { row: 2, col: 10, label: "PO_Number", text: "S2503PTAKFHR003", xmin: 1630, ymin: 800, xmax: 1750, ymax: 830 },
      ],
    },
  ];

  const invFiltered = filterCategoryData(invRaw, "Invoice");
  const plFiltered = filterCategoryData(plRaw, "Packing List");
  const blFiltered = filterCategoryData(blRaw, "Bill of Lading");

  // 1. Split No_SC_Order_No merged cleanly (both blocks preserved)
  assert.ok(invFiltered.fields.No_SC_Order_No?.includes("BK089112"));
  assert.ok(invFiltered.fields.No_SC_Order_No?.includes("BK092124"));
  assert.ok(plFiltered.fields.No_SC_Order_No?.includes("BK089112"));
  assert.ok(plFiltered.fields.No_SC_Order_No?.includes("BK092124"));

  // 2. Both PL table #1 (page 0) and table #2 (page 1) captured with whitelisted PL columns; removed No_SC & PO_Number dropped
  assert.equal(plFiltered.table.length, 2);
  assert.equal(plFiltered.table[0]?.Jumlah_Coil_Item, "2");
  assert.equal(plFiltered.table[0]?.No_SC, undefined);
  assert.equal(plFiltered.table[0]?.PO_Number, undefined);
  assert.equal(plFiltered.table[0]?.Gross_Weight, "18. 504");
  assert.equal(plFiltered.table[1]?.Jumlah_Coil_Item, "2");
  assert.equal(plFiltered.tableCoordinates?.[0]?.Ukuran_Barang?.page, 0);
  assert.equal(plFiltered.tableCoordinates?.[1]?.Ukuran_Barang?.page, 1);
  assert.equal(plFiltered.tableCoordinates?.[1]?.Nama_Komoditi, undefined);

  // 3. Invoice & BL table columns whitelisted cleanly (Harga_Satuan, Nilai_Barang, Jumlah_Coil_Item for Inv; Jumlah_Coil_Table for BL)
  assert.equal(invFiltered.table.length, 2);
  assert.equal(invFiltered.table[0]?.Harga_Satuan, "885. 61");
  assert.equal(invFiltered.table[0]?.Nilai_Barang, "16 , 259. 80");
  assert.equal(invFiltered.table[0]?.Jumlah_Coil_Item, "2");
  assert.equal(invFiltered.table[0]?.No_SC, undefined);
  assert.equal(invFiltered.table[0]?.PO_Number, undefined);
  assert.equal(invFiltered.table[1]?.Jumlah_Coil_Item, "2");
  assert.equal(blFiltered.table.length, 2);
  assert.equal(blFiltered.table[0]?.Jumlah_Coil_Table, "2");
  assert.equal(blFiltered.table[1]?.Nama_Komoditi, "HOT ROLLED STEEL SHEET IN COIL ( PO COIL )");

  // 4. End-to-end strict Stage 1 evaluation BEFORE UI Data Actions/Kamus:
  //    exact strings match, while OCR spacing/unit differences & missing exact keys stay honest MISMATCH / NEUTRAL
  const realBatch = {
    id: "2001",
    totalFile: 3,
    details: [
      { id: 1, fileType: "Invoice", isi: JSON.stringify({ ...invFiltered, ocrPending: false }) },
      { id: 2, fileType: "Packing List", isi: JSON.stringify({ ...plFiltered, ocrPending: false }) },
      { id: 3, fileType: "Bill of Lading", isi: JSON.stringify({ ...blFiltered, ocrPending: false }) },
    ],
  };

  const evalStrict = evaluateBatchComparison(realBatch);
  assert.equal(evalStrict.isStage1Mode, true);

  const strictByField = Object.fromEntries((evalStrict.stage1Rows || []).map((r) => [r.fieldName, r]));
  // Exact-match headers pass cleanly
  assert.equal(strictByField.Vessel_Name?.status, "MATCH");
  assert.equal(strictByField.No_Invoice?.status, "MATCH");
  assert.equal(strictByField.Tanggal_Invoice?.status, "MATCH");
  assert.equal(strictByField.Jumlah_Coil?.status, "MATCH");
  assert.equal(strictByField.Negara_Asal?.status, "MATCH");
  assert.equal(strictByField.Negara_Tujuan?.status, "MATCH");
  assert.equal(strictByField.Section_Code?.status, "MATCH");
  assert.equal(strictByField.No_SC_Order_No?.status, "MATCH");

  // Deskripsi_Barang reads fallback Nama_Komoditi verbatim while keeping differing raw spacing MISMATCH until UI Data Actions/Kamus apply
  assert.equal(strictByField.Deskripsi_Barang?.status, "MISMATCH");
  assert.equal(strictByField.Deskripsi_Barang?.cells.Invoice.value, invFiltered.fields.Nama_Komoditi);
  assert.equal(strictByField.Deskripsi_Barang?.cells.PL.value, plFiltered.fields.Nama_Komoditi);
  assert.equal(strictByField.Deskripsi_Barang?.cells.BL.value, blFiltered.fields.Nama_Komoditi);

  // Identitas_Pembeli still pulls BL "Consignee" verbatim, and rejects differing raw text until resolved via UI
  assert.equal(strictByField.Identitas_Pembeli?.cells.BL.value, blFiltered.fields.Consignee);
  assert.equal(strictByField.Identitas_Pembeli?.status, "MISMATCH");

  // No silent unit/whitespace/punctuation/TAX-ID stripping in backend matching
  assert.equal(strictByField.Pelabuhan_Asal?.status, "MISMATCH");
  assert.equal(strictByField.Pelabuhan_Tujuan?.status, "MISMATCH");
  assert.equal(strictByField.Net_Weight?.status, "MISMATCH");
  assert.equal(strictByField.Gross_Weight?.status, "MISMATCH");
  assert.equal(strictByField.Identitas_Penjual?.status, "MISMATCH");
  assert.equal(strictByField.Marks_Number?.status, "MISMATCH");

  // Stage 1 Item rows preserve exact OCR formatting ("18. 504" vs "18.504") and map Invoice/PL Jumlah_Coil_Item -> Jumlah_Coil_Table
  assert.equal(evalStrict.stage1ItemRows?.length, 2);
  assert.equal(evalStrict.stage1ItemRows?.[0]?.status, "MISMATCH");
  assert.equal(evalStrict.stage1ItemRows?.[0]?.blApplicable, true);
  assert.equal(evalStrict.stage1ItemRows?.[0]?.bl.present, true);
  assert.equal(evalStrict.stage1ItemRows?.[0]?.invoice.values.grossWeight, "18. 504");
  assert.equal(evalStrict.stage1ItemRows?.[1]?.invoice.values.jumlahCoil, "2");
  assert.equal(evalStrict.stage1ItemRows?.[1]?.pl.values.jumlahCoil, "2");
  assert.equal(evalStrict.stage1ItemRows?.[1]?.pl.page, 2);

  // 5. Applying explicit UI Data Actions (_action keys) & Kamus Ekuivalensi resolves differences cleanly
  const invClean = structuredClone(invFiltered);
  invClean.fields.Pelabuhan_Asal_action = "KWANGYANG, KOREA";
  invClean.fields.Pelabuhan_Tujuan_action = "JAKARTA, INDONESIA";
  invClean.fields.Identitas_Penjual_action = plFiltered.fields.Identitas_Penjual;
  invClean.table[0]!.Gross_Weight_action = "18.504";
  invClean.table[0]!.Net_Weight_action = "18.360";
  invClean.table[0]!.Ukuran_Barang_action = "1.0MM X 821MM X C";

  const plClean = structuredClone(plFiltered);
  plClean.fields.Pelabuhan_Asal_action = "KWANGYANG, KOREA";
  plClean.fields.Pelabuhan_Tujuan_action = "JAKARTA, INDONESIA";
  plClean.table[0]!.Gross_Weight_action = "18.504";
  plClean.table[0]!.Net_Weight_action = "18.360";

  const blClean = structuredClone(blFiltered);
  blClean.fields.Pelabuhan_Asal_action = "KWANGYANG, KOREA";
  blClean.fields.Pelabuhan_Tujuan_action = "JAKARTA, INDONESIA";
  blClean.fields.Net_Weight_action = "1,045.140";
  blClean.fields.Gross_Weight_action = "1,053.689";

  const resolvedBatch = {
    id: "2001",
    totalFile: 3,
    details: [
      { id: 1, fileType: "Invoice", isi: JSON.stringify({ ...invClean, ocrPending: false }) },
      { id: 2, fileType: "Packing List", isi: JSON.stringify({ ...plClean, ocrPending: false }) },
      { id: 3, fileType: "Bill of Lading", isi: JSON.stringify({ ...blClean, ocrPending: false }) },
    ],
  };

  const resolvedEquiv: DbEquivalencyGroup[] = [
    {
      id: 99,
      name: "Consignee Equivalency",
      category: "umum",
      canonical: invFiltered.fields.Identitas_Pembeli,
      values: [blFiltered.fields.Consignee],
    },
  ];

  const evalUiResolved = evaluateBatchComparison(resolvedBatch, resolvedEquiv);
  const resolvedByField = Object.fromEntries((evalUiResolved.stage1Rows || []).map((r) => [r.fieldName, r]));
  assert.equal(resolvedByField.Pelabuhan_Asal?.status, "MATCH");
  assert.equal(resolvedByField.Pelabuhan_Tujuan?.status, "MATCH");
  assert.equal(resolvedByField.Net_Weight?.status, "MATCH");
  assert.equal(resolvedByField.Gross_Weight?.status, "MATCH");
  assert.equal(resolvedByField.Identitas_Penjual?.status, "MATCH");
  assert.equal(resolvedByField.Identitas_Pembeli?.status, "MATCH");
  assert.equal(resolvedByField.Marks_Number?.status, "MISMATCH");
  assert.equal(evalUiResolved.stage1ItemRows?.[0]?.status, "MATCH");
});

test("Strict raw OCR preservation & whitelist enforcement: keeps untrimmed text, strips non-whitelisted columns, keeps Stage 1 B/L column visible, and no Legacy/PIB synthesis", () => {
  const customFiltered = filterCategoryData(
    [
      { label: "No_BL", ocr_text: "  BL-RAW-01  ", xmin: 1, xmax: 2, ymin: 3, ymax: 4, type: "field" },
      { label: "Moda", ocr_text: "SHOULD_DROP", xmin: 1, xmax: 2, ymin: 3, ymax: 4, type: "field" },
      {
        label: "table",
        type: "table",
        xmin: 10,
        xmax: 500,
        ymin: 100,
        ymax: 300,
        cells: [
          { row: 1, col: 1, label: "Custom_Column", text: " RAW CELL ", xmin: 11, xmax: 50, ymin: 110, ymax: 130 },
          { row: 1, col: 2, label: "Jumlah_Coil_Item", text: "SHOULD_DROP_ON_BL", xmin: 52, xmax: 58, ymin: 110, ymax: 130 },
          { row: 1, col: 3, label: "Jumlah_Coil_Table", text: " 5 ", xmin: 60, xmax: 80, ymin: 110, ymax: 130 },
          { row: 1, col: 4, label: "Nama_Komoditi", text: " COIL A ", xmin: 85, xmax: 140, ymin: 110, ymax: 130 },
        ],
      },
    ],
    "Bill of Lading"
  );

  // Leading/trailing whitespace is preserved verbatim while non-whitelisted Stage 1 labels are stripped
  assert.equal(customFiltered.fields.No_BL, "  BL-RAW-01  ");
  assert.equal(customFiltered.fields.Moda, undefined);
  assert.equal(customFiltered.table[0]?.Custom_Column, undefined);
  assert.equal(customFiltered.table[0]?.Jumlah_Coil_Item, undefined);
  assert.equal(customFiltered.table[0]?.Jumlah_Coil_Table, " 5 ");
  assert.equal(customFiltered.table[0]?.Nama_Komoditi, " COIL A ");

  // Empty BL table keeps B/L column visible in Stage 1 Tabel Item (blApplicable === true)
  const baseHeaderInvPl = {
    Identitas_Penjual: "SELLER A",
    Identitas_Pembeli: "BUYER A",
    Pelabuhan_Asal: "KWANGYANG",
    Pelabuhan_Tujuan: "JAKARTA",
    Nama_Komoditi: "COIL A",
    Marks_Number: "MK-1",
    Gross_Weight: "10.500",
    Net_Weight: "10.000",
    Jumlah_Coil: "1",
    No_Invoice: "INV-1",
    Tanggal_Invoice: "2025-03-18",
    No_SC_Order_No: "SC-1",
    Vessel_Name: "VESSEL A",
  };
  const batchWithoutBlTable = {
    id: "2002",
    totalFile: 3,
    details: [
      {
        id: 1,
        fileType: "Invoice",
        isi: JSON.stringify({
          ocrPending: false,
          fields: {
            ...baseHeaderInvPl,
            Incoterms_Lokasi: "CIF",
            Mata_Uang: "USD",
            Nilai_Total_Invoice: "1000",
          },
          table: [
            {
              Spesifikasi: "JSC270C",
              Ukuran_Barang: "1.0x800",
              Harga_Satuan: "900",
              Nama_Komoditi: "COIL A",
              Net_Weight: "10.000",
              Gross_Weight: "10.500",
              Jumlah_Coil_Item: "1",
              Nilai_Barang: "900",
            },
          ],
        }),
      },
      {
        id: 2,
        fileType: "Packing List",
        isi: JSON.stringify({
          ocrPending: false,
          fields: { ...baseHeaderInvPl },
          table: [
            {
              Spesifikasi: "JSC270C",
              Ukuran_Barang: "1.0x800",
              Nama_Komoditi: "COIL A",
              Net_Weight: "10.000",
              Gross_Weight: "10.500",
              Jumlah_Coil_Item: "1",
            },
          ],
        }),
      },
      {
        id: 3,
        fileType: "Bill of Lading",
        isi: JSON.stringify({
          ocrPending: false,
          fields: {
            Shipper: "SHIPPER A",
            Consignee: "BUYER A",
            Pelabuhan_Asal: "KWANGYANG",
            Pelabuhan_Tujuan: "JAKARTA",
            Nama_Komoditi: "COIL A",
            Marks_Number: "MK-1",
            Gross_Weight: "10.500",
            Net_Weight: "10.000",
            Jumlah_Coil: "1",
            No_Invoice: "INV-1",
            Freight_Term: "PREPAID",
            No_BL: "BL-1",
            Notify_Party: "BUYER A",
            Original_or_Surrendered: "SURRENDERED",
            Tanggal_BL: "2025-03-20",
            Vessel_Name: "VESSEL A",
            Voyage_Number: "V.1",
          },
          table: [],
        }),
      },
    ],
  };

  // Empty BL table keeps B/L honest: mandatory B/L table fields MISMATCH while Inv vs PL still MATCH and Net_Weight (BL optional) stays MATCH
  const noBlTableEval = evaluateBatchComparison(batchWithoutBlTable);
  assert.equal(noBlTableEval.stage1TableRows?.length, 8);
  const noBlTableByField = Object.fromEntries((noBlTableEval.stage1TableRows || []).map((r) => [r.fieldName, r]));
  assert.equal(noBlTableByField.Jumlah_Coil_Table?.status, "MISMATCH");
  assert.equal(noBlTableByField.Jumlah_Coil_Table?.cells.BL.value, "Tidak ada di tabel ini");
  assert.deepEqual(noBlTableByField.Jumlah_Coil_Table?.disagreeingDocs, ["BL"]);
  assert.equal(noBlTableByField.Gross_Weight?.status, "MISMATCH");
  assert.equal(noBlTableByField.Nama_Komoditi?.status, "MISMATCH");
  assert.equal(noBlTableByField.Net_Weight?.status, "MATCH");
  assert.equal(noBlTableByField.Harga_Satuan?.status, "MATCH");
  assert.equal(noBlTableByField.Nilai_Barang?.status, "MATCH");
  assert.equal(noBlTableEval.docStatuses.Invoice?.status, "Match");
  assert.equal(noBlTableEval.docStatuses.Packing_List?.status, "Match");
  assert.equal(noBlTableEval.docStatuses.Bill_of_Lading?.status, "Mismatch");

  // Legacy/PIB mode: adaptBatchToModel must NOT fabricate No_Dan_Tanggal_Invoice, map Negara_Pemasok -> Negara_Asal, or copy table[0] into fields
  const legacyBatch = {
    id: "3001",
    totalFile: 3,
    details: [
      {
        id: 11,
        fileType: "PIB",
        isi: JSON.stringify({
          ocrPending: false,
          fields: {
            No_Invoice: "INV-PIB-01",
            Tanggal_Invoice: "2025-03-18",
            Negara_Pemasok: "KOREA",
          },
          table: [{ Berat_Bersih_Item: "18.360", Spesifikasi: "JSC270C" }],
        }),
      },
      {
        id: 12,
        fileType: "Invoice",
        isi: JSON.stringify({
          ocrPending: false,
          fields: {
            No_Invoice: "INV-PIB-01",
            Total_Jumlah_Berat: "1053.689",
          },
          table: [{ Spesifikasi: "JSC270C" }],
        }),
      },
      {
        id: 13,
        fileType: "BL",
        isi: JSON.stringify({
          ocrPending: false,
          fields: {
            Notify_Party: "PT. NOTIFY TEST",
          },
        }),
      },
    ],
  };

  const legacyModel = adaptBatchToModel(legacyBatch);
  const pibRaw = (legacyModel.pib.rawIsi as { fields?: Record<string, string> } | undefined)?.fields || {};
  assert.equal(pibRaw.No_Dan_Tanggal_Invoice, undefined);
  assert.equal(pibRaw.Negara_Asal, undefined);
  assert.equal(pibRaw.Berat_Bersih_Item, undefined);
  assert.equal(pibRaw.Spesifikasi, undefined);

  const invDoc = legacyModel.supporting.find((s) => s.code === "Invoice");
  const blDoc = legacyModel.supporting.find((s) => s.code === "BL");
  assert.ok(invDoc);
  assert.ok(blDoc);

  const invFields = buildComparisonFields(legacyModel.pib, invDoc);
  const beratKotorRow = invFields.find((r) => r.fieldName === "Berat_Kotor");
  assert.equal(beratKotorRow?.supportingValue, "Tidak ada di dokumen ini");
  const spekRow = invFields.find((r) => r.fieldName === "Spesifikasi_Grade");
  assert.equal(spekRow?.supportingValue, "Tidak ada di dokumen ini");

  const blFields = buildComparisonFields(legacyModel.pib, blDoc);
  const pengirimRow = blFields.find((r) => r.fieldName === "Identitas_Pengirim");
  assert.equal(pengirimRow?.supportingValue, "Tidak ada di dokumen ini");
});

test("Stage 1 SUPPLIER TERTENTU optional rules & per-doc Table scoping work accurately across Field and Table", () => {
  // Supplier batch where:
  // - No_Invoice omitted on B/L (`SUPPLIER TERTENTU`)
  // - Negara_Asal, Negara_Tujuan, Section_Code omitted on BOTH Inv & PL (auto-MATCH)
  // - Container_Number, Measurement, Seal_Number omitted on B/L (optional 1-doc B/L -> auto-MATCH)
  // - Table: Invoice omits Gross_Weight; B/L omits Net_Weight; raw PL includes Harga_Satuan & raw BL includes Spesifikasi (must NOT be pulled)
  const sharedSupHeader = {
    Identitas_Penjual: "MARUBENI",
    Identitas_Pembeli: "PT. USC",
    Pelabuhan_Asal: "KWANGYANG",
    Pelabuhan_Tujuan: "JAKARTA",
    Nama_Komoditi: "COLD ROLLED COIL",
    Marks_Number: "USC-01",
    Gross_Weight: "18.504",
    Net_Weight: "18.360",
    Jumlah_Coil: "2",
    No_Invoice: "INV-SUP-01",
    Tanggal_Invoice: "2025-03-18",
    No_SC_Order_No: "SC-01",
    Vessel_Name: "ASL TRINITY",
  };
  const supplierBatch = {
    id: "4001",
    totalFile: 3,
    details: [
      {
        id: 41,
        fileType: "Invoice",
        isi: JSON.stringify({
          ocrPending: false,
          fields: {
            ...sharedSupHeader,
            Incoterms_Lokasi: "CIF",
            Mata_Uang: "USD",
            Nilai_Total_Invoice: "16,259.80",
            Moda: "SEA",
            Syarat_Pembayaran: "T/T",
          },
          table: [
            {
              Spesifikasi: "JSC270C",
              Ukuran_Barang: "1.0MM X 821MM X C",
              Harga_Satuan: "885.61",
              Jumlah_Coil_Item: "2",
              Net_Weight: "18.360",
              Nama_Komoditi: "COLD ROLLED COIL",
              Nilai_Barang: "16,259.80",
            },
          ],
        }),
      },
      {
        id: 42,
        fileType: "Packing List",
        isi: JSON.stringify({
          ocrPending: false,
          fields: {
            ...sharedSupHeader,
            Moda: "SEA",
          },
          table: [
            {
              Spesifikasi: "JSC270C",
              Ukuran_Barang: "1.0MM X 821MM X C",
              Harga_Satuan: "SHOULD_NOT_BE_PULLED",
              Jumlah_Coil_Item: "2",
              Gross_Weight: "18.504",
              Net_Weight: "18.360",
              No_SC: "BK089112",
              PO_Number: "PO-001",
              Nama_Komoditi: "COLD ROLLED COIL",
              Nilai_Barang: "SHOULD_NOT_BE_PULLED",
            },
          ],
        }),
      },
      {
        id: 43,
        fileType: "Bill of Lading",
        isi: JSON.stringify({
          ocrPending: false,
          fields: {
            Shipper: "MARUBENI",
            Consignee: "PT. USC",
            Pelabuhan_Asal: "KWANGYANG",
            Pelabuhan_Tujuan: "JAKARTA",
            Nama_Komoditi: "COLD ROLLED COIL",
            Marks_Number: "USC-01",
            Gross_Weight: "18.504",
            Net_Weight: "18.360",
            Jumlah_Coil: "2",
            Freight_Term: "FREIGHT PREPAID",
            No_BL: "BL-SUP-01",
            Notify_Party: "PT. USC",
            Original_or_Surrendered: "SURRENDERED",
            Tanggal_BL: "2025-03-20",
            Vessel_Name: "ASL TRINITY",
            Voyage_Number: "V.01",
          },
          table: [
            {
              Spesifikasi: "SHOULD_NOT_BE_PULLED",
              Ukuran_Barang: "SHOULD_NOT_BE_PULLED",
              No_SC: "SHOULD_NOT_BE_PULLED",
              PO_Number: "SHOULD_NOT_BE_PULLED",
              Harga_Satuan: "SHOULD_NOT_BE_PULLED",
              Nilai_Barang: "SHOULD_NOT_BE_PULLED",
              Jumlah_Coil_Table: "2",
              Gross_Weight: "18.504",
              Nama_Komoditi: "COLD ROLLED COIL",
            },
          ],
        }),
      },
    ],
  };

  const evalSup = evaluateBatchComparison(supplierBatch);
  assert.equal(evalSup.status, "Matching");
  assert.equal(evalSup.mismatchedFields, 0);
  assert.equal(evalSup.matchedFields, 37);
  assert.equal(evalSup.docStatuses.Invoice?.status, "Match");
  assert.equal(evalSup.docStatuses.Packing_List?.status, "Match");
  assert.equal(evalSup.docStatuses.Bill_of_Lading?.status, "Match");

  const rows = Object.fromEntries((evalSup.stage1Rows || []).map((r) => [r.fieldName, r]));
  // Removed fields stay excluded even if present in OCR
  assert.equal(rows.Moda, undefined);
  assert.equal(rows.Syarat_Pembayaran, undefined);
  // Optional No_Invoice omitted on B/L still MATCHes Inv vs PL
  assert.equal(rows.No_Invoice?.status, "MATCH");
  // Empty optional 2-doc header fields (Negara_Asal/Tujuan/Section_Code) & empty optional B/L fields (Container/Measurement/Seal) auto-MATCH
  assert.equal(rows.Negara_Asal?.status, "MATCH");
  assert.equal(rows.Negara_Tujuan?.status, "MATCH");
  assert.equal(rows.Section_Code?.status, "MATCH");
  assert.equal(rows.Container_Number?.status, "MATCH");
  assert.equal(rows.Measurement?.status, "MATCH");
  assert.equal(rows.Seal_Number?.status, "MATCH");
  // Mandatory single-doc populated fields auto-MATCH (no Info pill anywhere)
  assert.equal(rows.Shipper?.status, "MATCH");
  assert.equal(rows.Incoterms_Lokasi?.status, "MATCH");
  assert.equal(getStage1CellComparisonStatus(rows.Shipper!, rows.Shipper!.cells.BL), "MATCH");
  assert.equal(getStage1CellComparisonStatus(rows.Shipper!, rows.Shipper!.cells.Invoice), "NEUTRAL");
  assert.equal(evalSup.stage1Kuncian?.byFieldName.Negara_Asal?.sourceDoc, null);
  assert.equal(evalSup.stage1Kuncian?.byFieldName.Section_Code?.sourceDoc, null);
  // Populated single-doc & matched header fields auto-lock cleanly
  assert.equal(evalSup.stage1Kuncian?.byFieldName.Shipper?.sourceDoc, "BL");
  assert.equal(evalSup.stage1Kuncian?.byFieldName.Shipper?.resolutionMode, "AUTO_SINGLE_DOC");
  assert.equal(evalSup.stage1Kuncian?.byFieldName.Vessel_Name?.sourceDoc, "Invoice");
  assert.equal(evalSup.stage1Kuncian?.byFieldName.Vessel_Name?.resolutionMode, "AUTO_MATCHED");
  // Empty optional B/L fields stay EMPTY ("-") even though their row status is MATCH
  assert.equal(evalSup.stage1Kuncian?.byFieldName.Container_Number?.sourceDoc, null);
  assert.equal(evalSup.stage1Kuncian?.byFieldName.Container_Number?.resolutionMode, "EMPTY");

  // Stage 1 Table strictly scopes per doc, passes supplier-optional Net/Gross weight rules, and single-doc Invoice columns auto-MATCH
  assert.equal(evalSup.stage1TableRows?.length, 8);
  const supTableByField = Object.fromEntries((evalSup.stage1TableRows || []).map((r) => [r.fieldName, r]));
  assert.equal(supTableByField.Spesifikasi?.status, "MATCH");
  assert.equal(supTableByField.Gross_Weight?.status, "MATCH");
  assert.equal(supTableByField.Gross_Weight?.kuncianKey, "Table_Gross_Weight");
  assert.equal(supTableByField.Net_Weight?.status, "MATCH");
  assert.equal(supTableByField.Net_Weight?.kuncianKey, "Table_Net_Weight");
  assert.equal(supTableByField.Harga_Satuan?.status, "MATCH");
  assert.equal(supTableByField.Harga_Satuan?.cells.PL.applicable, false);
  assert.equal(supTableByField.Nilai_Barang?.status, "MATCH");
  assert.equal(supTableByField.Nilai_Barang?.cells.PL.applicable, false);
  assert.equal(supTableByField.Spesifikasi?.cells.BL.applicable, false);
  assert.equal(evalSup.stage1Kuncian?.byFieldName.Table_Gross_Weight?.sourceDoc, "PL");
  assert.equal(evalSup.stage1Kuncian?.byFieldName.Table_Gross_Weight?.resolutionMode, "AUTO_MATCHED");
  assert.equal(evalSup.stage1Kuncian?.byFieldName.Table_Net_Weight?.sourceDoc, "Invoice");
  assert.equal(evalSup.stage1Kuncian?.byFieldName.Table_Net_Weight?.resolutionMode, "AUTO_MATCHED");

  const item0 = evalSup.stage1ItemRows?.[0];
  assert.ok(item0);
  assert.equal(item0.status, "MATCH");
  assert.equal(item0.invoice.values.hargaSatuan, "885.61");
  assert.equal(item0.invoice.values.nilaiBarang, "16,259.80");
  assert.equal(item0.pl.values.hargaSatuan, undefined);
  assert.equal(item0.pl.values.nilaiBarang, undefined);
  assert.equal(item0.bl.values.spesifikasi, "-");
  assert.equal(item0.bl.values.ukuranBarang, "-");
  assert.equal(item0.bl.values.hargaSatuan, undefined);
  assert.equal(item0.bl.values.nilaiBarang, undefined);

  // Contrast 1: When optional fields (Negara_Asal present in 1 doc, empty '-' in PL) or mandatory 1-doc field (No_BL) is missing, they MISMATCH
  const conflictBatch = structuredClone(supplierBatch);
  const baseBlConflict = JSON.parse(conflictBatch.details[2]!.isi);
  delete baseBlConflict.fields.No_BL; // mandatory 1-doc B/L field missing -> MISMATCH
  conflictBatch.details[2]!.isi = JSON.stringify({
    ...baseBlConflict,
    fields: { ...baseBlConflict.fields, No_Invoice: "INV-DIFF" },
    table: [
      {
        Jumlah_Coil_Table: "2",
        Gross_Weight: "18.504",
        Net_Weight: "19.000", // present on BL & wrong
        Nama_Komoditi: "COLD ROLLED COIL",
      },
    ],
  });
  const baseInvConflict = JSON.parse(conflictBatch.details[0]!.isi);
  conflictBatch.details[0]!.isi = JSON.stringify({
    ...baseInvConflict,
    fields: { ...baseInvConflict.fields, Section_Code: "BJV2" }, // present in Inv, missing in PL -> MISMATCH
  });
  const basePlConflict = JSON.parse(conflictBatch.details[1]!.isi);
  conflictBatch.details[1]!.isi = JSON.stringify({
    ...basePlConflict,
    fields: { ...basePlConflict.fields, Negara_Asal: "JAPAN" }, // present in PL, missing in Inv -> MISMATCH
  });
  const evalConflict = evaluateBatchComparison(conflictBatch);
  assert.equal(evalConflict.status, "Mismatching");
  const conflictRows = Object.fromEntries((evalConflict.stage1Rows || []).map((r) => [r.fieldName, r]));
  const conflictTableRows = Object.fromEntries((evalConflict.stage1TableRows || []).map((r) => [r.fieldName, r]));
  assert.equal(conflictRows.No_Invoice?.status, "MISMATCH");
  assert.equal(conflictRows.Negara_Asal?.status, "MISMATCH");
  assert.deepEqual(conflictRows.Negara_Asal?.disagreeingDocs, ["Invoice"]);
  assert.equal(conflictRows.Section_Code?.status, "MISMATCH");
  assert.deepEqual(conflictRows.Section_Code?.disagreeingDocs, ["PL"]);
  assert.equal(conflictRows.No_BL?.status, "MISMATCH");
  assert.deepEqual(conflictRows.No_BL?.disagreeingDocs, ["BL"]);
  assert.equal(getStage1CellComparisonStatus(conflictRows.No_BL!, conflictRows.No_BL!.cells.BL), "MISMATCH");
  assert.equal(conflictTableRows.Net_Weight?.status, "MISMATCH");

  // Contrast 2: Mandatory BL Table columns (Gross_Weight / Jumlah_Coil_Table / Nama_Komoditi) missing -> MISMATCH
  const missingBlMandatoryBatch = structuredClone(supplierBatch);
  missingBlMandatoryBatch.details[2]!.isi = JSON.stringify({
    ocrPending: false,
    fields: { No_BL: "BL-SUP-01", Vessel_Name: "ASL TRINITY" },
    table: [{ Jumlah_Coil_Table: "2", Nama_Komoditi: "COLD ROLLED COIL" }], // Gross_Weight missing in BL
  });
  const evalMissingGwBl = evaluateBatchComparison(missingBlMandatoryBatch);
  const missingGwTableRows = Object.fromEntries((evalMissingGwBl.stage1TableRows || []).map((r) => [r.fieldName, r]));
  assert.equal(missingGwTableRows.Gross_Weight?.status, "MISMATCH");
});

test("Stage 1 B/L summary & commodity-grouped table comparison aggregates multiple Invoice/PL rows accurately", () => {
  const invRows = [
    { Spesifikasi: "JSC270C", Ukuran_Barang: "1.0x821", Harga_Satuan: "885", Jumlah_Coil_Item: "2", Net_Weight: "18.360", Nama_Komoditi: "COLD ROLLED COIL", Nilai_Barang: "16248" },
    { Spesifikasi: "JSC270D", Ukuran_Barang: "0.7x1455", Harga_Satuan: "919", Jumlah_Coil_Item: "3", Net_Weight: "21.730", Nama_Komoditi: "COLD ROLLED COIL", Nilai_Barang: "19969" },
    { Spesifikasi: "JAC270C", Ukuran_Barang: "0.8x725", Harga_Satuan: "900", Jumlah_Coil_Item: "2", Net_Weight: "19.620", Nama_Komoditi: "GALVANNEALED COIL", Nilai_Barang: "17658" },
  ];
  const plRows = [
    { Spesifikasi: "JSC270C", Ukuran_Barang: "1.0x821", Jumlah_Coil_Item: "2", Gross_Weight: "18.504", Net_Weight: "18.360", Nama_Komoditi: "COLD ROLLED COIL" },
    { Spesifikasi: "JSC270D", Ukuran_Barang: "0.7x1455", Jumlah_Coil_Item: "3", Gross_Weight: "21.961", Net_Weight: "21.730", Nama_Komoditi: "COLD ROLLED COIL" },
    { Spesifikasi: "JAC270C", Ukuran_Barang: "0.8x725", Jumlah_Coil_Item: "2", Gross_Weight: "19.772", Net_Weight: "19.620", Nama_Komoditi: "GALVANNEALED COIL" },
  ];
  const totalBaseHdr = {
    Identitas_Penjual: "MARUBENI",
    Identitas_Pembeli: "PT. USC",
    Pelabuhan_Asal: "KWANGYANG",
    Pelabuhan_Tujuan: "JAKARTA",
    Nama_Komoditi: "COLD ROLLED COIL\nGALVANNEALED COIL",
    Marks_Number: "USC-5001",
    Gross_Weight: "60.237",
    Net_Weight: "59.710",
    Jumlah_Coil: "7",
    No_Invoice: "INV-5001",
    Tanggal_Invoice: "2025-03-18",
    No_SC_Order_No: "SC-5001",
    Vessel_Name: "ASL TRINITY",
  };

  // 1. TOTAL summary (3 Inv/PL rows vs 1 B/L summary row, Invoice omits Gross_Weight, B/L omits Net_Weight)
  const batchBlTotal = {
    id: "5001",
    totalFile: 3,
    details: [
      { id: 51, fileType: "Invoice", isi: JSON.stringify({ ocrPending: false, fields: { ...totalBaseHdr, Incoterms_Lokasi: "CIF", Mata_Uang: "USD", Nilai_Total_Invoice: "53875" }, table: invRows }) },
      { id: 52, fileType: "Packing List", isi: JSON.stringify({ ocrPending: false, fields: { ...totalBaseHdr }, table: plRows }) },
      {
        id: 53,
        fileType: "Bill of Lading",
        isi: JSON.stringify({
          ocrPending: false,
          fields: {
            Shipper: "MARUBENI",
            Consignee: "PT. USC",
            Pelabuhan_Asal: "KWANGYANG",
            Pelabuhan_Tujuan: "JAKARTA",
            Nama_Komoditi: "COLD ROLLED COIL\nGALVANNEALED COIL",
            Marks_Number: "USC-5001",
            Gross_Weight: "60.237",
            Net_Weight: "59.710",
            Jumlah_Coil: "7",
            No_Invoice: "INV-5001",
            Freight_Term: "FREIGHT PREPAID",
            No_BL: "BL-5001",
            Notify_Party: "PT. USC",
            Original_or_Surrendered: "SURRENDERED",
            Tanggal_BL: "2025-03-20",
            Vessel_Name: "ASL TRINITY",
            Voyage_Number: "V.50",
          },
          table: [
            {
              Jumlah_Coil_Table: "7",
              Gross_Weight: "60.237",
              Nama_Komoditi: "COLD ROLLED COIL\nGALVANNEALED COIL",
            },
          ],
        }),
      },
    ],
  };

  const evalTotal = evaluateBatchComparison(batchBlTotal);
  assert.equal(evalTotal.status, "Matching");
  assert.equal(evalTotal.stage1Rows?.length, 29);
  assert.equal(evalTotal.stage1TableRows?.length, 8);
  const totalTableByField = Object.fromEntries((evalTotal.stage1TableRows || []).map((r) => [r.fieldName, r]));
  assert.equal(totalTableByField.Spesifikasi?.status, "MATCH");
  assert.equal(totalTableByField.Spesifikasi?.cells.Invoice.value, "JSC270C\nJSC270D\nJAC270C");
  assert.equal(totalTableByField.Jumlah_Coil_Table?.status, "MATCH");
  assert.equal(totalTableByField.Gross_Weight?.status, "MATCH");
  assert.equal(totalTableByField.Net_Weight?.status, "MATCH");
  assert.equal(totalTableByField.Nama_Komoditi?.status, "MATCH");
  assert.equal(totalTableByField.Harga_Satuan?.status, "MATCH");
  assert.equal(evalTotal.docStatuses.Bill_of_Lading?.status, "Match");

  // Uncleaned OCR noise ("18. 504") is rejected honestly (requires UI Data Action) rather than silently summed
  const dirtyPlBatch = structuredClone(batchBlTotal);
  const plDirty = JSON.parse(dirtyPlBatch.details[1]!.isi);
  plDirty.table[0].Gross_Weight = "18. 504";
  dirtyPlBatch.details[1]!.isi = JSON.stringify(plDirty);
  const evalDirty = evaluateBatchComparison(dirtyPlBatch);
  const dirtyTableByField = Object.fromEntries((evalDirty.stage1TableRows || []).map((r) => [r.fieldName, r]));
  assert.equal(dirtyTableByField.Gross_Weight?.status, "MISMATCH");
  assert.ok(dirtyTableByField.Gross_Weight?.matchReason?.includes("belum angka murni"));
  assert.equal(evalDirty.docStatuses.Bill_of_Lading?.status, "Mismatch");

  // 2. BY_COMMODITY summary (3 Inv/PL rows across 2 commodities vs 2 B/L commodity summary rows WITH Net_Weight)
  const batchBlByCommodity = structuredClone(batchBlTotal);
  const blTotalParsed = JSON.parse(batchBlByCommodity.details[2]!.isi);
  batchBlByCommodity.details[2]!.isi = JSON.stringify({
    ocrPending: false,
    fields: blTotalParsed.fields,
    table: [
      {
        Nama_Komoditi: "COLD ROLLED COIL",
        Jumlah_Coil_Table: "5",
        Gross_Weight: "40.465",
        Net_Weight: "40.090",
      },
      {
        Nama_Komoditi: "GALVANNEALED COIL",
        Jumlah_Coil_Table: "2",
        Gross_Weight: "19.772",
        Net_Weight: "19.620",
      },
    ],
  });

  const evalByKom = evaluateBatchComparison(batchBlByCommodity);
  assert.equal(evalByKom.status, "Matching");
  const byKomTable = Object.fromEntries((evalByKom.stage1TableRows || []).map((r) => [r.fieldName, r]));
  assert.equal(byKomTable.Nama_Komoditi?.status, "MATCH");
  assert.equal(byKomTable.Jumlah_Coil_Table?.status, "MATCH");
  assert.equal(byKomTable.Gross_Weight?.status, "MATCH");
  assert.equal(byKomTable.Net_Weight?.status, "MATCH");

  // 3. Header Gross_Weight/Net_Weight vs Table Gross_Weight/Net_Weight manualMatches & Kuncian overrides remain strictly isolated
  const isolatedBatch = structuredClone(batchBlTotal);
  isolatedBatch.details[0]!.isi = JSON.stringify({
    ocrPending: false,
    fields: { Gross_Weight: "100.000", Net_Weight: "99.000" },
    table: invRows,
    manualMatches: {
      stage1_table_Gross_Weight: { confirmed: true, confirmedBy: "Op" },
    },
  });
  isolatedBatch.details[1]!.isi = JSON.stringify({
    ocrPending: false,
    fields: { Gross_Weight: "105.000", Net_Weight: "99.000" },
    table: plRows,
  });
  const evalIso = evaluateBatchComparison(isolatedBatch);
  const isoHdrGw = evalIso.stage1Rows?.find((r) => r.fieldName === "Gross_Weight");
  const isoTblGw = evalIso.stage1TableRows?.find((r) => r.fieldName === "Gross_Weight");
  assert.equal(isoHdrGw?.status, "MISMATCH");
  assert.equal(isoTblGw?.status, "MATCH");
  assert.equal(isoTblGw?.isManualConfirmed, true);
  assert.equal(evalIso.stage1Kuncian?.byFieldName.Gross_Weight?.sourceDoc, null);
  assert.equal(evalIso.stage1Kuncian?.byFieldName.Table_Gross_Weight?.sourceDoc, "PL");
  assert.equal(evalIso.stage1Kuncian?.fields.length, 37);
});

test("Stage 1 Field sub-card status highlights 2 matching green + 1 differing red, all 3 red, all 3 green on manual match, and neutral on Info", () => {
  const batch = {
    id: "9001",
    totalFile: 3,
    details: [
      {
        id: 101,
        fileType: "Invoice",
        isi: JSON.stringify({
          ocrPending: false,
          fields: {
            Vessel_Name: "ASL TRINITY",
            Pelabuhan_Asal: "KWANGYANG KOREA",
            Pelabuhan_Tujuan: "JAKARTA",
            Gross_Weight: "100.000",
            Mata_Uang: "USD",
            No_Invoice: "INV-01",
          },
          table: [],
        }),
      },
      {
        id: 102,
        fileType: "Packing_List",
        isi: JSON.stringify({
          ocrPending: false,
          fields: {
            Vessel_Name: "ASL TRINITY",
            Pelabuhan_Asal: "KWANGYANG KOREA",
            Pelabuhan_Tujuan: "SURABAYA",
            Gross_Weight: "200.000",
            No_Invoice: "INV-01",
          },
          table: [],
        }),
      },
      {
        id: 103,
        fileType: "BL",
        isi: JSON.stringify({
          ocrPending: false,
          fields: {
            Vessel_Name: "ASL TRINITY",
            Pelabuhan_Asal: "BUSAN KOREA",
            Pelabuhan_Tujuan: "SEMARANG",
            Gross_Weight: "300.000",
          },
          table: [],
        }),
      },
    ],
  };

  const evalRes = evaluateBatchComparison(batch);
  const byField = Object.fromEntries((evalRes.stage1Rows || []).map((r) => [r.fieldName, r]));

  // 1. All 3 match -> all 3 green
  assert.equal(getStage1CellComparisonStatus(byField.Vessel_Name!, byField.Vessel_Name!.cells.Invoice), "MATCH");
  assert.equal(getStage1CellComparisonStatus(byField.Vessel_Name!, byField.Vessel_Name!.cells.PL), "MATCH");
  assert.equal(getStage1CellComparisonStatus(byField.Vessel_Name!, byField.Vessel_Name!.cells.BL), "MATCH");

  // 2. 2 match (Invoice & PL) + 1 differs (BL) before Kuncian chosen -> 2 green + 1 red + specific matchReason
  assert.equal(getStage1CellComparisonStatus(byField.Pelabuhan_Asal!, byField.Pelabuhan_Asal!.cells.Invoice), "MATCH");
  assert.equal(getStage1CellComparisonStatus(byField.Pelabuhan_Asal!, byField.Pelabuhan_Asal!.cells.PL), "MATCH");
  assert.equal(getStage1CellComparisonStatus(byField.Pelabuhan_Asal!, byField.Pelabuhan_Asal!.cells.BL), "MISMATCH");
  assert.equal(byField.Pelabuhan_Asal!.matchReason, "B/L berbeda (Invoice & Packing List sesuai)");

  // 2b. When user picks C (BL) as Kuncian on Pelabuhan_Asal (A==B!=C):
  //     C (BL) turns green (MATCH), A & B turn red (MISMATCH), while overall card status stays MISMATCH
  assert.equal(getStage1CellComparisonStatus(byField.Pelabuhan_Asal!, byField.Pelabuhan_Asal!.cells.Invoice, "BL"), "MISMATCH");
  assert.equal(getStage1CellComparisonStatus(byField.Pelabuhan_Asal!, byField.Pelabuhan_Asal!.cells.PL, "BL"), "MISMATCH");
  assert.equal(getStage1CellComparisonStatus(byField.Pelabuhan_Asal!, byField.Pelabuhan_Asal!.cells.BL, "BL"), "MATCH");
  assert.equal(byField.Pelabuhan_Asal!.status, "MISMATCH");
  assert.equal(
    getStage1KuncianExplanation(byField.Pelabuhan_Asal!, "BL"),
    "Patokan Kuncian B/L: Invoice, Packing List berbeda"
  );

  // 2c. Approve guard: missing Kuncian on Mismatch fields blocks Approve, and clearing them unlocks Approve
  const missingInitial = getMissingMismatchKuncianFields(evalRes.stage1Rows || [], evalRes.stage1Kuncian);
  assert.ok(missingInitial.some((r) => r.fieldName === "Pelabuhan_Asal"));
  const { nextOverrides: allBlOverrides } = buildBulkHeaderSourceOverrides(evalRes.stage1Rows || [], "BL");
  const snapWithOverrides = {
    stage: "STAGE_1",
    status: "DRAFT",
    lockedData: JSON.stringify({ stage: "STAGE_1", sourceOverrides: allBlOverrides }),
  };
  const resolvedWithBl = resolveStage1Kuncian(evalRes.stage1Rows || [], [snapWithOverrides]);
  const missingAfterBl = getMissingMismatchKuncianFields(evalRes.stage1Rows || [], resolvedWithBl);
  assert.equal(missingAfterBl.length, 0);

  // 3. All 3 differ -> all 3 red
  assert.equal(getStage1CellComparisonStatus(byField.Pelabuhan_Tujuan!, byField.Pelabuhan_Tujuan!.cells.Invoice), "MISMATCH");
  assert.equal(getStage1CellComparisonStatus(byField.Pelabuhan_Tujuan!, byField.Pelabuhan_Tujuan!.cells.PL), "MISMATCH");
  assert.equal(getStage1CellComparisonStatus(byField.Pelabuhan_Tujuan!, byField.Pelabuhan_Tujuan!.cells.BL), "MISMATCH");
  assert.equal(byField.Pelabuhan_Tujuan!.matchReason, "Nilai berbeda antara Invoice, Packing List, B/L");

  // 4. Single-doc populated field (Mata_Uang) auto-MATCHes on Invoice while '-' cells stay NEUTRAL;
  //    optional empty B/L (No_Invoice, Container_Number) stay NEUTRAL on B/L sub-card
  assert.equal(getStage1CellComparisonStatus(byField.Mata_Uang!, byField.Mata_Uang!.cells.Invoice), "MATCH");
  assert.equal(getStage1CellComparisonStatus(byField.Mata_Uang!, byField.Mata_Uang!.cells.PL), "NEUTRAL");
  assert.equal(getStage1CellComparisonStatus(byField.Container_Number!, byField.Container_Number!.cells.BL), "NEUTRAL");
  assert.equal(byField.Container_Number!.status, "MATCH");
  assert.equal(getStage1CellComparisonStatus(byField.No_Invoice!, byField.No_Invoice!.cells.Invoice), "MATCH");
  assert.equal(getStage1CellComparisonStatus(byField.No_Invoice!, byField.No_Invoice!.cells.PL), "MATCH");
  assert.equal(getStage1CellComparisonStatus(byField.No_Invoice!, byField.No_Invoice!.cells.BL), "NEUTRAL");

  // 5. Manual confirmation turns all compared cards green
  const confirmedBatch = structuredClone(batch);
  confirmedBatch.details[0]!.isi = JSON.stringify({
    ...JSON.parse(confirmedBatch.details[0]!.isi),
    manualMatches: {
      stage1_Pelabuhan_Tujuan: { confirmed: true, confirmedBy: "Tester" },
    },
  });
  const evalConfirmed = evaluateBatchComparison(confirmedBatch);
  const confirmedRow = (evalConfirmed.stage1Rows || []).find((r) => r.fieldName === "Pelabuhan_Tujuan")!;
  assert.equal(confirmedRow.isManualConfirmed, true);
  assert.equal(getStage1CellComparisonStatus(confirmedRow, confirmedRow.cells.Invoice), "MATCH");
  assert.equal(getStage1CellComparisonStatus(confirmedRow, confirmedRow.cells.PL), "MATCH");
  assert.equal(getStage1CellComparisonStatus(confirmedRow, confirmedRow.cells.BL), "MATCH");
});

test("Stage 1 search matches status keywords without match/mismatch collision and searches metadata", () => {
  assert.equal(matchesStage1StatusKeyword("MATCH", "match"), true);
  assert.equal(matchesStage1StatusKeyword("MISMATCH", "match"), false);
  assert.equal(matchesStage1StatusKeyword("NEUTRAL", "match"), false);
  assert.equal(matchesStage1StatusKeyword("MATCH", "cocok"), true);
  assert.equal(matchesStage1StatusKeyword("MISMATCH", "mismatch"), true);
  assert.equal(matchesStage1StatusKeyword("MATCH", "mismatch"), false);
  assert.equal(matchesStage1StatusKeyword("MISMATCH", "tidak cocok"), true);
  assert.equal(matchesStage1StatusKeyword("NEUTRAL", "info"), true);
  assert.equal(matchesStage1StatusKeyword("MATCH", "info"), false);

  const rawBatch = {
    id: "8801",
    totalFile: 3,
    details: [
      {
        id: 1,
        fileType: "Invoice",
        isi: JSON.stringify({
          ocrPending: false,
          fields: {
            Pelabuhan_Asal: "KWANGYANG KOREA",
            Pelabuhan_Asal_action: "KWANGYANG",
            Gross_Weight: "900.000",
            Gross_Weight_manual: "1,000.000",
          },
          manualEdits: {
            Gross_Weight: { oldValue: "900.000", newValue: "1,000.000" },
          },
          manualNotes: [
            {
              id: "n1",
              targetType: "field",
              targetKey: "Gross_Weight",
              text: "Sudah cek timbangan pelabuhan",
              author: "Rina",
              createdAt: "2026-01-01T00:00:00Z",
            },
          ],
          table: [],
        }),
      },
      {
        id: 2,
        fileType: "Packing List",
        isi: JSON.stringify({
          ocrPending: false,
          fields: {
            Pelabuhan_Asal: "KWANGYANG, KOREA",
            Gross_Weight: "1,000.000",
            Tanggal_Invoice: "2026-01-10",
            Moda: "SEA",
          },
          table: [],
        }),
      },
      {
        id: 3,
        fileType: "Bill of Lading",
        isi: JSON.stringify({
          ocrPending: false,
          fields: {
            Pelabuhan_Asal: "BUSAN KOREA",
            Gross_Weight: "1,000.000",
            No_BL: "BL-8801",
          },
          table: [],
        }),
      },
    ],
  };

  const evalRes = evaluateBatchComparison(rawBatch, []);
  const rows = evalRes.stage1Rows || [];
  const rowPort = rows.find((r) => r.fieldName === "Pelabuhan_Asal");
  const rowGw = rows.find((r) => r.fieldName === "Gross_Weight");
  const rowBl = rows.find((r) => r.fieldName === "No_BL");

  assert.ok(rowPort && rowGw && rowBl);
  assert.equal(rowPort.status, "MISMATCH");
  assert.equal(rowGw.status, "MATCH");
  assert.equal(rowBl.status, "MATCH");

  // Status keyword isolation
  assert.equal(matchesStage1HeaderSearch(rowGw, "match"), true);
  assert.equal(matchesStage1HeaderSearch(rowPort, "match"), false);
  assert.equal(matchesStage1HeaderSearch(rowPort, "mismatch"), true);
  assert.equal(matchesStage1HeaderSearch(rowGw, "mismatch"), false);
  assert.equal(matchesStage1HeaderSearch(rowBl, "match"), true);
  assert.equal(matchesStage1HeaderSearch(rowGw, "info"), false);

  // Metadata search: original OCR value, edit manual badge, data action badge, note text/author, kuncian value
  assert.equal(matchesStage1HeaderSearch(rowGw, "900.000"), true);
  assert.equal(matchesStage1HeaderSearch(rowGw, "edit manual"), true);
  assert.equal(matchesStage1HeaderSearch(rowGw, "timbangan pelabuhan"), true);
  assert.equal(matchesStage1HeaderSearch(rowGw, "rina"), true);
  assert.equal(matchesStage1HeaderSearch(rowPort, "data action"), true);
  assert.equal(matchesStage1HeaderSearch(rowBl, "kunci-khusus", "kunci-khusus"), true);
});

test("Nanonets filter and detailAdapter infer multi-page table coordinates when webhook omits page metadata", () => {
  // 1. Flat Nanonets webhook payload (single result, no page key on fields/cells) where
  //    table rows 1..28 collide with Page-1 header fields and row 29..30 wrap vertically to Page 3.
  const page1Headers = [
    { label: "Identitas_Penjual", ocr_text: "Marubeni", xmin: 482, xmax: 2154, ymin: 102, ymax: 199, type: "field" },
    { label: "Identitas_Pembeli", ocr_text: "PT USC", xmin: 244, xmax: 1059, ymin: 452, ymax: 639, type: "field" },
    { label: "Vessel_Name", ocr_text: "ASL TRINITY", xmin: 245, xmax: 451, ymin: 1012, ymax: 1045, type: "field" },
    { label: "Marks_Number", ocr_text: "USC MARK", xmin: 208, xmax: 796, ymin: 1309, ymax: 1945, type: "field" },
    { label: "Incoterms_Lokasi", ocr_text: "CIF", xmin: 1947, xmax: 2006, ymin: 1349, ymax: 1378, type: "field" },
    { label: "Jumlah_Coil", ocr_text: "118", xmin: 520, xmax: 558, ymin: 1459, ymax: 1486, type: "field" },
    { label: "Gross_Weight", ocr_text: "1,053.689", xmin: 735, xmax: 901, ymin: 1450, ymax: 1484, type: "field" },
    { label: "Net_Weight", ocr_text: "1,045.140", xmin: 1745, xmax: 1912, ymin: 1452, ymax: 1485, type: "field" },
    { label: "Mata_Uang", ocr_text: "USD", xmin: 2122, xmax: 2175, ymin: 1640, ymax: 1673, type: "field" },
    { label: "Nilai_Total_Invoice", ocr_text: "919,989.49", xmin: 2190, xmax: 2379, ymin: 1639, ymax: 1673, type: "field" },
  ];
  const cells: Array<Record<string, unknown>> = [];
  for (let r = 1; r <= 37; r++) {
    const isPage3Row = r >= 29;
    const yPx = isPage3Row ? 450 + (r - 29) * 105 : 486 + (r - 1) * 90;
    cells.push(
      { row: r, col: 1, label: "Spesifikasi", text: `SPEC-${r}`, xmin: 169, xmax: 315, ymin: yPx, ymax: yPx + 35 },
      { row: r, col: 2, label: "Jumlah_Coil_Table", text: "3", xmin: 540, xmax: 558, ymin: yPx, ymax: yPx + 35 },
      { row: r, col: 3, label: "Gross_Weight", text: `${10 + r}.000`, xmin: 787, xmax: 897, ymin: yPx, ymax: yPx + 35 },
      { row: r, col: 4, label: "Net_Weight", text: `${9 + r}.500`, xmin: 1797, xmax: 1909, ymin: yPx, ymax: yPx + 35 },
      { row: r, col: 5, label: "Nilai_Barang", text: "10,000.00", xmin: 2211, xmax: 2375, ymin: yPx, ymax: yPx + 35 },
      { row: r, col: 6, label: "Nama_Komoditi", text: "COLD ROLLED COIL", xmin: 167, xmax: 472, ymin: 438, ymax: 480 }
    );
  }
  const flatWebhook = {
    result: {
      request_file_id: "req-flat-multipage",
      prediction: [...page1Headers, { label: "table", type: "table", xmin: 167, xmax: 2379, ymin: 438, ymax: 3254, cells }],
    },
  };

  const filtered = filterCategoryData(flatWebhook, "Invoice");
  assert.equal(filtered.table.length, 37);
  // Rows 0..27 -> Page 2 (0-based 1), Rows 28..36 -> Page 3 (0-based 2)
  assert.equal(filtered.tableCoordinates?.[0]?.Spesifikasi?.page, 1);
  assert.equal(filtered.tableCoordinates?.[27]?.Spesifikasi?.page, 1);
  assert.equal(filtered.tableCoordinates?.[28]?.Spesifikasi?.page, 2);
  assert.equal(filtered.tableCoordinates?.[36]?.Spesifikasi?.page, 2);
  // Post-table summary header fields move to Page 3 (0-based 2) while Page-1 headers stay at Page 1 (0)
  assert.equal(filtered.coordinates?.Gross_Weight?.page, 2);
  assert.equal(filtered.coordinates?.Net_Weight?.page, 2);
  assert.equal(filtered.coordinates?.Jumlah_Coil?.page, 2);
  assert.equal(filtered.coordinates?.Mata_Uang?.page, 2);
  assert.equal(filtered.coordinates?.Nilai_Total_Invoice?.page, 2);
  assert.equal(filtered.coordinates?.Incoterms_Lokasi?.page, 0);
  assert.equal(filtered.coordinates?.Marks_Number?.page, 0);
  assert.equal(filtered.coordinates?.Identitas_Pembeli?.page, 0);

  // 2. Legacy saved DB batch whose coordinates & tableCoordinates were flattened to page: 0 recovers Hal. 2 & Hal. 3 at runtime
  const flattenedCoords = Object.fromEntries(
    Object.entries(filtered.coordinates || {}).map(([k, v]) => [k, { ...v, page: 0 }])
  );
  const legacySavedBatch = {
    id: "9906",
    totalFile: 3,
    details: [
      {
        id: 1,
        fileType: "Invoice",
        isi: JSON.stringify({
          ocrPending: false,
          fields: filtered.fields,
          table: filtered.table,
          coordinates: flattenedCoords,
          tableCoordinates: (filtered.tableCoordinates || []).map((row) =>
            Object.fromEntries(
              Object.entries(row).map(([k, v]) => [k, { ...v, page: 0 }])
            )
          ),
        }),
      },
      {
        id: 2,
        fileType: "Packing List",
        isi: JSON.stringify({
          ocrPending: false,
          fields: filtered.fields,
          table: filtered.table,
          coordinates: flattenedCoords,
          tableCoordinates: (filtered.tableCoordinates || []).map((row) =>
            Object.fromEntries(
              Object.entries(row).map(([k, v]) => [k, { ...v, page: 0 }])
            )
          ),
        }),
      },
      { id: 3, fileType: "Bill of Lading", isi: JSON.stringify({ ocrPending: false, fields: {}, table: [] }) },
    ],
  };
  const evalLegacy = evaluateBatchComparison(legacySavedBatch, [], []);
  assert.equal(evalLegacy.stage1ItemRows?.[0]?.invoice.page, 2);
  assert.equal(evalLegacy.stage1ItemRows?.[28]?.invoice.page, 3);
  assert.equal(evalLegacy.stage1ItemRows?.[28]?.invoice.bbox?.page, 3);
  const legacyHdrByField = Object.fromEntries((evalLegacy.stage1Rows || []).map((r) => [r.fieldName, r]));
  assert.equal(legacyHdrByField.Gross_Weight?.cells.Invoice.page, 3);
  assert.equal(legacyHdrByField.Gross_Weight?.cells.PL.page, 3);
  assert.equal(legacyHdrByField.Net_Weight?.cells.Invoice.page, 3);
  assert.equal(legacyHdrByField.Jumlah_Coil?.cells.Invoice.page, 3);
  assert.equal(legacyHdrByField.Nilai_Total_Invoice?.cells.Invoice.page, 3);
  assert.equal(legacyHdrByField.Incoterms_Lokasi?.cells.Invoice.page, 1);
  assert.equal(legacyHdrByField.Marks_Number?.cells.Invoice.page, 1);

  // 3. In-page table start (no header collision) stays Page 1 (0) before Y-wrap, then moves to Page 2 (1)
  const akCoords = {
    Nama_Exporter_Shipper: { xmin: 0.08, ymin: 0.13, xmax: 0.48, ymax: 0.17, page: 0 },
    Nama_Consignee: { xmin: 0.08, ymin: 0.24, xmax: 0.45, ymax: 0.29, page: 0 },
    Nama_Pelabuhan_Bongkar: { xmin: 0.20, ymin: 0.40, xmax: 0.33, ymax: 0.41, page: 0 },
  };
  const akTableCoords = [
    { HS_Code: { xmin: 0.35, ymin: 0.49, xmax: 0.40, ymax: 0.50, page: 0 } },
    { HS_Code: { xmin: 0.35, ymin: 0.58, xmax: 0.40, ymax: 0.59, page: 0 } },
    { HS_Code: { xmin: 0.35, ymin: 0.26, xmax: 0.40, ymax: 0.27, page: 0 } },
  ];
  const akInferred = inferMultiPageCoordinates(akCoords, akTableCoords);
  assert.equal(akInferred.inferred, true);
  assert.equal(akInferred.tableCoordinates[0]?.HS_Code?.page, 0);
  assert.equal(akInferred.tableCoordinates[1]?.HS_Code?.page, 0);
  assert.equal(akInferred.tableCoordinates[2]?.HS_Code?.page, 1);

  // 4. Explicit page_no metadata in result/prediction is preserved untouched
  const explicitPayload = {
    result: [
      { page_no: 2, prediction: [{ label: "No_SC_Order_No", type: "field", ocr_text: "SC-9", xmin: 100, xmax: 300, ymin: 400, ymax: 440 }] },
    ],
  };
  const explicitRes = filterCategoryData(explicitPayload, "Invoice");
  assert.equal(explicitRes.coordinates?.No_SC_Order_No?.page, 2);
});

test("filterCategoryData extracts multi-table Nanonets blocks and cells in strict reading order", () => {
  // 1. Out-of-order multi-page result[] entries + same-page bottom table before top table
  const outOfOrderResultPayload = {
    result: [
      {
        page: 2,
        prediction: [
          {
            type: "table",
            label: "table",
            xmin: 150,
            ymin: 450,
            xmax: 2000,
            ymax: 900,
            cells: [
              { row: 1, col: 1, label: "Spesifikasi", text: "ROW-P3-1", xmin: 150, ymin: 460, xmax: 350, ymax: 500 },
            ],
          },
        ],
      },
      {
        page: 0,
        prediction: [
          {
            type: "table",
            label: "table",
            xmin: 150,
            ymin: 1800,
            xmax: 2000,
            ymax: 2400,
            cells: [
              { row: 1, col: 1, label: "Spesifikasi", text: "ROW-P1-BOTTOM", xmin: 150, ymin: 1820, xmax: 350, ymax: 1860 },
            ],
          },
          {
            type: "table",
            label: "table",
            xmin: 150,
            ymin: 500,
            xmax: 2000,
            ymax: 1100,
            cells: [
              { row: 1, col: 1, label: "Spesifikasi", text: "ROW-P1-TOP", xmin: 150, ymin: 520, xmax: 350, ymax: 560 },
            ],
          },
        ],
      },
      {
        page: 1,
        prediction: [
          {
            type: "table",
            label: "table",
            xmin: 150,
            ymin: 450,
            xmax: 2000,
            ymax: 900,
            cells: [
              { row: 1, col: 1, label: "Spesifikasi", text: "ROW-P2-1", xmin: 150, ymin: 460, xmax: 350, ymax: 500 },
            ],
          },
        ],
      },
    ],
  };
  const orderedMultiPage = filterCategoryData(outOfOrderResultPayload, "Invoice");
  assert.deepEqual(
    orderedMultiPage.table.map((r) => r.Spesifikasi),
    ["ROW-P1-TOP", "ROW-P1-BOTTOM", "ROW-P2-1", "ROW-P3-1"]
  );

  // 2. Numbered table blocks (table_2 before table_1 without page metadata) follow 1, 2, 3 order
  const numberedTablesPayload = {
    result: {
      prediction: [
        {
          type: "table",
          label: "table_2",
          cells: [{ row: 1, label: "Spesifikasi", text: "FROM-TABLE-2" }],
        },
        {
          type: "table",
          label: "table_1",
          cells: [{ row: 1, label: "Spesifikasi", text: "FROM-TABLE-1" }],
        },
        {
          type: "table",
          label: "table_3",
          cells: [{ row: 1, label: "Spesifikasi", text: "FROM-TABLE-3" }],
        },
      ],
    },
  };
  const orderedNumbered = filterCategoryData(numberedTablesPayload, "Packing List");
  assert.deepEqual(
    orderedNumbered.table.map((r) => r.Spesifikasi),
    ["FROM-TABLE-1", "FROM-TABLE-2", "FROM-TABLE-3"]
  );

  // 3. Reused cell.row across cell.page inside one table + out-of-Y-order cell.row on same page
  const singleBlockMixedCells = {
    result: {
      prediction: [
        {
          type: "table",
          label: "table",
          cells: [
            { row: 1, page: 1, label: "Spesifikasi", text: "PAGE2-ROW1", xmin: 150, ymin: 480, xmax: 350, ymax: 520 },
            { row: 1, page: 0, label: "Spesifikasi", text: "JSC270D", xmin: 150, ymin: 550, xmax: 350, ymax: 590 },
            { row: 1, page: 0, label: "Gross_Weight", text: "25.000", xmin: 800, ymin: 1200, xmax: 900, ymax: 1230 },
            { row: 2, page: 0, label: "Spesifikasi", text: "JSC270D", xmin: 150, ymin: 550, xmax: 350, ymax: 590 },
            { row: 2, page: 0, label: "Gross_Weight", text: "15.000", xmin: 800, ymin: 600, xmax: 900, ymax: 630 },
          ],
        },
      ],
    },
  };
  const orderedMixedCells = filterCategoryData(singleBlockMixedCells, "Invoice");
  assert.deepEqual(
    orderedMixedCells.table.map((r) => r.Gross_Weight ?? r.Spesifikasi),
    ["15.000", "25.000", "PAGE2-ROW1"]
  );
  assert.equal(orderedMixedCells.tableCoordinates?.[0]?.Gross_Weight?.page, 0);
  assert.equal(orderedMixedCells.tableCoordinates?.[1]?.Gross_Weight?.page, 0);
  assert.equal(orderedMixedCells.tableCoordinates?.[2]?.Spesifikasi?.page, 1);

  // 4. Flattened multi-block webhook where every block carries placeholder page: 0
  //    (e.g. Hal.2 block ymin:480..3161 followed by Hal.3 block ymin:400..1386) must NOT invert order
  const flattenedPage0MultiBlock = {
    result: {
      prediction: [
        { type: "field", label: "Identitas_Pembeli", ocr_text: "PT USC", xmin: 283, ymin: 466, xmax: 1075, ymax: 636, page: 0 },
        { type: "field", label: "Vessel_Name", ocr_text: "ASL TRINITY", xmin: 280, ymin: 1004, xmax: 481, ymax: 1038, page: 0 },
        { type: "field", label: "Pelabuhan_Asal", ocr_text: "KWANGYANG , KOREA", xmin: 369, ymin: 1042, xmax: 642, ymax: 1073, page: 0 },
        { type: "field", label: "Pelabuhan_Tujuan", ocr_text: "JAKARTA , INDONESIA", xmin: 372, ymin: 1114, xmax: 679, ymax: 1145, page: 0 },
        { type: "field", label: "Marks_Number", ocr_text: "USC MARK", xmin: 244, ymin: 1291, xmax: 800, ymax: 1900, page: 0 },
        {
          type: "table",
          label: "table",
          xmin: 206,
          ymin: 480,
          xmax: 1990,
          ymax: 3161,
          page: 0,
          cells: [
            { row: 1, label: "Spesifikasi", text: "HAL2-ROW1", xmin: 205, ymin: 500, xmax: 340, ymax: 540 },
            { row: 1, label: "Gross_Weight", text: "18.504", xmin: 800, ymin: 520, xmax: 907, ymax: 560 },
            { row: 2, label: "Spesifikasi", text: "HAL2-ROW8", xmin: 205, ymin: 1040, xmax: 410, ymax: 1080 },
            { row: 2, label: "Pelabuhan_Dummy", text: "X", xmin: 380, ymin: 1042, xmax: 620, ymax: 1073 },
            { row: 3, label: "Spesifikasi", text: "HAL2-ROW15", xmin: 205, ymin: 1500, xmax: 500, ymax: 1550 },
            { row: 3, label: "Jumlah_Coil_Item", text: "2", xmin: 560, ymin: 1510, xmax: 580, ymax: 1550 },
            { row: 4, label: "Spesifikasi", text: "HAL2-ROW28", xmin: 205, ymin: 2820, xmax: 400, ymax: 2850 },
            { row: 4, label: "Jumlah_Coil_Item", text: "3", xmin: 560, ymin: 3060, xmax: 580, ymax: 3100 },
          ],
        },
        {
          type: "table",
          label: "table",
          xmin: 218,
          ymin: 400,
          xmax: 2028,
          ymax: 1386,
          page: 0,
          cells: [
            { row: 1, label: "Spesifikasi", text: "HAL3-ROW29", xmin: 218, ymin: 420, xmax: 380, ymax: 460 },
            { row: 1, label: "Jumlah_Coil_Item", text: "8", xmin: 556, ymin: 430, xmax: 594, ymax: 470 },
          ],
        },
      ],
    },
  };
  const orderedFlattened = filterCategoryData(flattenedPage0MultiBlock, "Packing List");
  assert.deepEqual(
    orderedFlattened.table.map((r) => r.Spesifikasi),
    ["HAL2-ROW1", "HAL2-ROW8", "HAL2-ROW15", "HAL2-ROW28", "HAL3-ROW29"]
  );
  assert.equal(orderedFlattened.tableCoordinates?.[0]?.Spesifikasi?.page, 1);
  assert.equal(orderedFlattened.tableCoordinates?.[4]?.Spesifikasi?.page, 2);
});
