import assert from "node:assert/strict";
import test from "node:test";
import {
  adaptBatchToModel,
  buildStage1ComparisonRows,
  evaluateBatchComparison,
} from "../src/app/matching/_components/detailAdapter";
import { STAGE1_FIELD_DEFS } from "../src/utils/stage1Config";
import { hasIncompleteBatchDetails } from "../src/utils/workflowStatus";
import type { DbEquivalencyGroup } from "../src/utils/valueEquivalency";

test("STAGE1_FIELD_DEFS matches exact field counts (Invoice=20, PL=18, B/L=19, Total aligned=34)", () => {
  const invCount = STAGE1_FIELD_DEFS.filter((d) => d.docs.includes("Invoice")).length;
  const plCount = STAGE1_FIELD_DEFS.filter((d) => d.docs.includes("PL")).length;
  const blCount = STAGE1_FIELD_DEFS.filter((d) => d.docs.includes("BL")).length;

  assert.equal(invCount, 20);
  assert.equal(plCount, 18);
  assert.equal(blCount, 19);
  assert.equal(STAGE1_FIELD_DEFS.length, 34);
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
            Deskripsi_Barang: "COLD ROLLED COIL",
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
            Moda: "ASL TRINITY",
            Negara_Asal: "KOREA",
            Negara_Tujuan: "INDONESIA",
            Section_Code: "SEC-01",
            Mata_Uang: "USD",
            Nilai_Total_Invoice: "950000",
            Incoterms_Lokasi: "CIF JAKARTA",
            Syarat_Pembayaran: "L/C AT SIGHT",
          },
        }),
      },
      {
        id: 12,
        fileType: "Packing List",
        fileId: "PL.pdf",
        isi: JSON.stringify({
          ocrPending: false,
          fields: {
            Deskripsi_Barang: "COLD ROLLED COIL",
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
            Moda: "ASL TRINITY",
            Negara_Asal: "KOREA",
            Negara_Tujuan: "INDONESIA",
            Section_Code: "SEC-01",
            Total_Jumlah_Berat: "1053.689",
            Tanda_Tangan: "SIGNED",
          },
        }),
      },
      {
        id: 13,
        fileType: "Bill of Lading",
        fileId: "BL.pdf",
        isi: JSON.stringify({
          ocrPending: false,
          fields: {
            Deskripsi_Barang: "COLD ROLLED COIL",
            Jumlah_Coil: "118",
            Net_Weight: "999.000", // intentional mismatch on BL only
            Gross_Weight: "1053.689",
            Marks_Number: "USC-001",
            Pelabuhan_Asal: "KWANGYANG",
            Pelabuhan_Tujuan: "TANJUNG PRIOK",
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
  assert.equal(rows.length, 34);

  // 3-doc shared matching field via Kamus / direct match
  const descRow = rows.find((r) => r.fieldName === "Deskripsi_Barang");
  assert.equal(descRow?.isComparable, true);
  assert.equal(descRow?.status, "MATCH");
  assert.equal(descRow?.cells.Invoice.value, "COLD ROLLED COIL");
  assert.equal(descRow?.cells.PL.value, "COLD ROLLED COIL");
  assert.equal(descRow?.cells.BL.value, "COLD ROLLED COIL");

  // 2-doc Invoice + PL field: BL cell must be "-" (not applicable) and Kamus matches Identitas_Penjual
  const sellerRow = rows.find((r) => r.fieldName === "Identitas_Penjual");
  assert.equal(sellerRow?.isComparable, true);
  assert.equal(sellerRow?.status, "MATCH");
  assert.equal(sellerRow?.cells.BL.applicable, false);
  assert.equal(sellerRow?.cells.BL.value, "-");

  // Single-doc B/L fields must NEVER be marked MISMATCH (must stay Info/NEUTRAL)
  const vesselRow = rows.find((r) => r.fieldName === "Vessel_Name");
  assert.equal(vesselRow?.isComparable, false);
  assert.equal(vesselRow?.status, "NEUTRAL");
  assert.equal(vesselRow?.cells.Invoice.value, "-");
  assert.equal(vesselRow?.cells.PL.value, "-");
  assert.equal(vesselRow?.cells.BL.value, "ASL TRINITY");

  // Single-doc Invoice & PL fields also stay NEUTRAL
  const mataUangRow = rows.find((r) => r.fieldName === "Mata_Uang");
  assert.equal(mataUangRow?.isComparable, false);
  assert.equal(mataUangRow?.status, "NEUTRAL");
  assert.equal(mataUangRow?.cells.Invoice.value, "USD");
  assert.equal(mataUangRow?.cells.PL.value, "-");
  assert.equal(mataUangRow?.cells.BL.value, "-");

  const ttdRow = rows.find((r) => r.fieldName === "Tanda_Tangan");
  assert.equal(ttdRow?.isComparable, false);
  assert.equal(ttdRow?.status, "NEUTRAL");

  // Single outlier mismatch in BL for Net_Weight
  const evalResult = evaluateBatchComparison(rawBatch, equivalencyGroups);
  assert.equal(evalResult.isStage1Mode, true);
  assert.equal(evalResult.status, "Mismatching");
  assert.equal(evalResult.mismatchedFields, 1);
  assert.equal(evalResult.matchedFields, 15);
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
          fields: { No_BL: "BL-01" },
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
