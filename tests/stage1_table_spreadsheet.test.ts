import assert from "node:assert/strict";
import test from "node:test";
import {
  buildStage1SpreadsheetTables,
  computeSyncedScrollTarget,
  doesStage1ItemRowBelongToDoc,
  filterStage1BlSummaryRows,
  filterStage1ItemRows,
  matchesStage1TableColumnFilter,
  readStage1CellByFieldName,
} from "../src/app/matching/_components/Stage1LineItemsTables";
import { evaluateBatchComparison } from "../src/app/matching/_components/detailAdapter";

test("Stage 1 per-row spreadsheet tables stack Table 1 (Invoice) -> Table 2 (PL), hide empty Table 3 (BL), and scope columns per doc", () => {
  const batch = {
    id: "7001",
    totalFile: 3,
    details: [
      {
        id: 71,
        fileType: "Invoice",
        isi: JSON.stringify({
          ocrPending: false,
          fields: { Gross_Weight: "50.000" },
          table: [
            {
              Spesifikasi: "JSC270C",
              Jumlah_Coil_Table: "2",
              Gross_Weight: "18.504",
              Ukuran_Barang: "1.0MM X 821MM X C",
              Net_Weight: "18.360",
              No_SC: "BK089112",
              PO_Number: "PO-1",
              Nama_Komoditi: "COLD ROLLED COIL",
              Harga_Satuan: "850",
              Nilai_Barang: "15606",
            },
            {
              Spesifikasi: "JSC270D",
              Jumlah_Coil_Table: "3",
              Gross_Weight: "21.0000",
              Ukuran_Barang: "1.4MM X 945MM X C",
              Net_Weight: "21.280",
              No_SC: "BK089122",
              PO_Number: "PO-2",
              Nama_Komoditi: "COLD ROLLED COIL",
              Harga_Satuan: "890",
              Nilai_Barang: "18939",
            },
          ],
        }),
      },
      {
        id: 72,
        fileType: "Packing List",
        isi: JSON.stringify({
          ocrPending: false,
          fields: { Gross_Weight: "50.000" },
          table: [
            {
              Spesifikasi: "JSC270C",
              Jumlah_Coil_Table: "2",
              Gross_Weight: "18.504",
              Ukuran_Barang: "1.0MM X 821MM X C",
              Net_Weight: "18.360",
              No_SC: "BK089112",
              PO_Number: "PO-1",
              Nama_Komoditi: "COLD ROLLED COIL",
            },
            {
              Spesifikasi: "JSC270D",
              Jumlah_Coil_Table: "3",
              Gross_Weight: "21.476",
              Ukuran_Barang: "1.4MM X 945MM X C",
              Net_Weight: "21.280",
              No_SC: "BK089122",
              PO_Number: "PO-2",
              Nama_Komoditi: "COLD ROLLED COIL",
            },
          ],
        }),
      },
      {
        id: 73,
        fileType: "Bill of Lading",
        isi: JSON.stringify({
          ocrPending: false,
          fields: { Gross_Weight: "50.000" },
          table: [],
        }),
      },
    ],
  };

  const evalRes = evaluateBatchComparison(batch);
  assert.equal(evalRes.stage1ItemRows?.length, 2);
  assert.equal(evalRes.stage1ItemRows?.[0]?.status, "MATCH");
  assert.equal(evalRes.stage1ItemRows?.[1]?.status, "MISMATCH");
  assert.deepEqual(evalRes.stage1ItemRows?.[1]?.mismatchedFields, ["Gross_Weight"]);

  const built = buildStage1SpreadsheetTables({
    itemRows: evalRes.stage1ItemRows || [],
    blSummaryRows: evalRes.stage1BlSummaryRows || [],
    activeDocFilter: null,
    searchQuery: "",
  });

  // Table 3 (B/L) has 0 extracted rows, so it must NOT render in sections while emptyBlSummaryRow surfaces the honest mismatch
  assert.equal(built.sections.length, 2);
  assert.equal(built.sections[0]?.title, "Table 1");
  assert.equal(built.sections[0]?.docCode, "Invoice");
  assert.equal(built.sections[1]?.title, "Table 2");
  assert.equal(built.sections[1]?.docCode, "PL");
  assert.ok(built.emptyBlSummaryRow);
  assert.equal(built.emptyBlSummaryRow?.status, "MISMATCH");

  // Column scoping: Invoice has Harga_Satuan & Nilai_Barang (10 cols); Packing List omits them (8 cols)
  assert.equal(built.sections[0]?.columns.length, 10);
  assert.ok(built.sections[0]?.columns.some((c) => c.fieldName === "Harga_Satuan"));
  assert.ok(built.sections[0]?.columns.some((c) => c.fieldName === "Nilai_Barang"));
  assert.equal(built.sections[1]?.columns.length, 8);
  assert.ok(!built.sections[1]?.columns.some((c) => c.fieldName === "Harga_Satuan"));
  assert.ok(!built.sections[1]?.columns.some((c) => c.fieldName === "Nilai_Barang"));

  // Per-row mismatch is isolated to row #2
  assert.equal(built.sections[0]?.rows[0]?.status, "MATCH");
  assert.equal(built.sections[0]?.rows[1]?.status, "MISMATCH");
  assert.deepEqual(built.sections[0]?.rows[1]?.mismatchedFields, ["Gross_Weight"]);
  assert.equal(
    readStage1CellByFieldName(built.sections[0]!.rows[1]!.values, "Gross_Weight"),
    "21.0000"
  );
  assert.equal(
    readStage1CellByFieldName(built.sections[1]!.rows[1]!.values, "Gross_Weight"),
    "21.476"
  );
});

test("Table 3 (B/L) renders when summary B/L rows exist, and single-cell _manual edit + per-row manualMatches stay isolated from Header", () => {
  const editedBatch = {
    id: "7002",
    totalFile: 3,
    details: [
      {
        id: 81,
        fileType: "Invoice",
        isi: JSON.stringify({
          ocrPending: false,
          fields: { Gross_Weight: "100.000" },
          table: [
            {
              Spesifikasi: "JSC270C",
              Jumlah_Coil_Table: "2",
              Gross_Weight: "21.0000",
              Gross_Weight_manual: "21.476",
              Ukuran_Barang: "1.0MM X 821MM X C",
              Net_Weight: "20.000",
              Nama_Komoditi: "COLD ROLLED COIL",
            },
          ],
          manualEdits: {
            TableRow_0_Gross_Weight: {
              oldValue: "21.0000",
              newValue: "21.476",
            },
          },
        }),
      },
      {
        id: 82,
        fileType: "Packing List",
        isi: JSON.stringify({
          ocrPending: false,
          fields: { Gross_Weight: "100.000" },
          table: [
            {
              Spesifikasi: "JSC270C",
              Jumlah_Coil_Table: "2",
              Gross_Weight: "21.476",
              Ukuran_Barang: "1.0MM X 821MM X C",
              Net_Weight: "20.000",
              Nama_Komoditi: "COLD ROLLED COIL",
            },
          ],
          manualMatches: {
            stage1_bl_summary_1: { confirmed: true, confirmedBy: "Tester" },
          },
        }),
      },
      {
        id: 83,
        fileType: "Bill of Lading",
        isi: JSON.stringify({
          ocrPending: false,
          fields: { Gross_Weight: "100.000" },
          table: [
            {
              Jumlah_Coil_Table: "2",
              Gross_Weight: "21.476",
              Nama_Komoditi: "COLD ROLLED COIL",
            },
          ],
        }),
      },
    ],
  };

  const evalRes = evaluateBatchComparison(editedBatch, [], []);
  // Header Gross_Weight remains untouched at "100.000" while cell[0] uses Gross_Weight_manual "21.476"
  const hdrGw = evalRes.stage1Rows?.find((r) => r.fieldName === "Gross_Weight");
  assert.equal(hdrGw?.cells.Invoice.value, "100.000");
  assert.equal(evalRes.stage1ItemRows?.[0]?.invoice.values.grossWeight, "21.476");
  assert.equal(evalRes.stage1ItemRows?.[0]?.invoice.rawValues.grossWeight, "21.0000");
  assert.equal(evalRes.stage1ItemRows?.[0]?.invoice.manualFields?.Gross_Weight, true);
  assert.equal(evalRes.stage1ItemRows?.[0]?.status, "MATCH");
  assert.equal(evalRes.status, "Matching");
  assert.ok(doesStage1ItemRowBelongToDoc(evalRes.stage1ItemRows![0]!, "Invoice"));

  const builtWithBl = buildStage1SpreadsheetTables({
    itemRows: evalRes.stage1ItemRows || [],
    blSummaryRows: evalRes.stage1BlSummaryRows || [],
    activeDocFilter: null,
    searchQuery: "",
  });

  // In this batch invPlPairCount (1) === blSides.length (1), so 1-to-1 BL applies & Table 3 renders
  assert.equal(builtWithBl.sections.length, 3);
  assert.equal(builtWithBl.sections[2]?.title, "Table 3");
  assert.equal(builtWithBl.sections[2]?.docCode, "BL");
  assert.equal(builtWithBl.emptyBlSummaryRow, null);

  // Per-row manualMatches (`stage1_item_1` + `stage1_bl_summary_1`) propagate to stage1TableRows & overall status
  const batchPerRowConfirm = {
    id: "7003",
    totalFile: 3,
    details: [
      {
        id: 91,
        fileType: "Invoice",
        isi: JSON.stringify({
          ocrPending: false,
          fields: { Gross_Weight: "40.000" },
          table: [
            { Spesifikasi: "JSC270C", Jumlah_Coil_Table: "2", Gross_Weight: "20.000", Ukuran_Barang: "1.0x800", Net_Weight: "19.500", Nama_Komoditi: "COIL A" },
            { Spesifikasi: "JSC270D", Jumlah_Coil_Table: "3", Gross_Weight: "20.000", Ukuran_Barang: "1.2x900", Net_Weight: "19.500", Nama_Komoditi: "COIL A" },
          ],
          manualMatches: {
            stage1_item_1: { confirmed: true, confirmedBy: "Tester" },
          },
        }),
      },
      {
        id: 92,
        fileType: "Packing List",
        isi: JSON.stringify({
          ocrPending: false,
          fields: { Gross_Weight: "40.000" },
          table: [
            { Spesifikasi: "JSC270C", Jumlah_Coil_Table: "2", Gross_Weight: "21.000", Ukuran_Barang: "1.0x800", Net_Weight: "19.500", Nama_Komoditi: "COIL A" },
            { Spesifikasi: "JSC270D", Jumlah_Coil_Table: "3", Gross_Weight: "20.000", Ukuran_Barang: "1.2x900", Net_Weight: "19.500", Nama_Komoditi: "COIL A" },
          ],
        }),
      },
      {
        id: 93,
        fileType: "Bill of Lading",
        isi: JSON.stringify({
          ocrPending: false,
          fields: { Gross_Weight: "40.000" },
          table: [
            { Jumlah_Coil_Table: "5", Gross_Weight: "99.999", Nama_Komoditi: "COIL A" },
          ],
          manualMatches: {
            stage1_bl_summary_1: { confirmed: true, confirmedBy: "Tester" },
          },
        }),
      },
    ],
  };

  const confirmEval = evaluateBatchComparison(batchPerRowConfirm, [], []);
  assert.equal(confirmEval.stage1ItemRows?.[0]?.status, "MATCH");
  assert.equal(confirmEval.stage1ItemRows?.[0]?.isManualConfirmed, true);
  assert.equal(confirmEval.stage1BlSummaryRows?.[0]?.status, "MATCH");
  assert.equal(confirmEval.stage1BlSummaryRows?.[0]?.isManualConfirmed, true);
  assert.equal(confirmEval.status, "Matching");

  const summaryTableBuilt = buildStage1SpreadsheetTables({
    itemRows: confirmEval.stage1ItemRows || [],
    blSummaryRows: confirmEval.stage1BlSummaryRows || [],
    activeDocFilter: null,
    searchQuery: "",
  });
  assert.equal(summaryTableBuilt.sections.length, 3);
  assert.equal(summaryTableBuilt.sections[2]?.rows.length, 1);
  assert.ok(summaryTableBuilt.sections[2]?.rows[0]?.summaryContextText?.includes("2 baris Inv/PL"));
});

test("Synchronized table scroll clamps 1:1 vertical & horizontal offsets per peer axis without clobbering stationary axis", () => {
  // 1. Table 1 scrolls horizontally past Table 2 maxLeft -> Table 2 clamps cleanly
  const invToPlHoriz = computeSyncedScrollTarget(
    { top: 0, left: 820, syncVertical: false, syncHorizontal: true },
    { scrollTop: 90, scrollLeft: 100, scrollHeight: 1100, clientHeight: 180, scrollWidth: 1120, clientWidth: 540 }
  );
  assert.equal(invToPlHoriz.updateTop, false);
  assert.equal(invToPlHoriz.top, 90);
  assert.equal(invToPlHoriz.updateLeft, true);
  assert.equal(invToPlHoriz.left, 580);

  // 2. Table 2 later scrolls vertically only while Table 1 is further right -> Table 1 preserves left=820
  const plToInvVert = computeSyncedScrollTarget(
    { top: 240, left: 580, syncVertical: true, syncHorizontal: false },
    { scrollTop: 90, scrollLeft: 820, scrollHeight: 1100, clientHeight: 180, scrollWidth: 1360, clientWidth: 540 }
  );
  assert.equal(plToInvVert.updateTop, true);
  assert.equal(plToInvVert.top, 240);
  assert.equal(plToInvVert.updateLeft, false);
  assert.equal(plToInvVert.left, 820);

  // 3. Small Table 3 summary (no vertical/horizontal overflow) returns no-op updates
  const invToShortBl = computeSyncedScrollTarget(
    { top: 240, left: 400, syncVertical: true, syncHorizontal: true },
    { scrollTop: 0, scrollLeft: 0, scrollHeight: 90, clientHeight: 180, scrollWidth: 500, clientWidth: 540 }
  );
  assert.equal(invToShortBl.updateTop, false);
  assert.equal(invToShortBl.updateLeft, false);
});

test("Stage 1 table search and column filter support match/mismatch and row metadata", () => {
  const sampleBatch = {
    id: "7004",
    totalFile: 3,
    details: [
      {
        id: 101,
        fileType: "Invoice",
        isi: JSON.stringify({
          ocrPending: false,
          fields: {},
          table: [
            {
              Spesifikasi: "JSC270C",
              Jumlah_Coil_Table: "2",
              Gross_Weight: "21.0000",
              Gross_Weight_manual: "21.476",
              Ukuran_Barang: "1.0MM X 821MM X C",
              Net_Weight: "20.000",
              Nama_Komoditi: "COLD ROLLED COIL",
            },
            {
              Spesifikasi: "JSC270D",
              Jumlah_Coil_Table: "3",
              Gross_Weight: "25.000",
              Ukuran_Barang: "1.2MM X 900MM X C",
              Net_Weight: "24.500",
              Nama_Komoditi: "COLD ROLLED COIL",
            },
          ],
          manualEdits: {
            TableRow_0_Gross_Weight: { oldValue: "21.0000", newValue: "21.476" },
          },
          manualNotes: [
            {
              id: "tn1",
              targetType: "table_row",
              targetKey: "stage1_item_1",
              text: "Cek berat baris pertama",
              author: "Andi",
              createdAt: "2026-01-01T00:00:00Z",
            },
          ],
        }),
      },
      {
        id: 102,
        fileType: "Packing List",
        isi: JSON.stringify({
          ocrPending: false,
          fields: {},
          table: [
            {
              Spesifikasi: "JSC270C",
              Jumlah_Coil_Table: "2",
              Gross_Weight: "21.476",
              Ukuran_Barang: "1.0MM X 821MM X C",
              Net_Weight: "20.000",
              Nama_Komoditi: "COLD ROLLED COIL",
            },
            {
              Spesifikasi: "JSC270D",
              Jumlah_Coil_Table: "3",
              Gross_Weight: "26.000",
              Ukuran_Barang: "1.2MM X 900MM X C",
              Net_Weight: "24.500",
              Nama_Komoditi: "COLD ROLLED COIL",
            },
          ],
        }),
      },
      {
        id: 103,
        fileType: "Bill of Lading",
        isi: JSON.stringify({
          ocrPending: false,
          fields: {},
          table: [
            {
              Jumlah_Coil_Table: "5",
              Gross_Weight: "47.476",
              Nama_Komoditi: "COLD ROLLED COIL",
            },
          ],
        }),
      },
    ],
  };

  const evalRes = evaluateBatchComparison(sampleBatch, [], []);
  const itemRows = evalRes.stage1ItemRows || [];
  const blSummaryRows = evalRes.stage1BlSummaryRows || [];
  assert.equal(itemRows.length, 2);
  assert.equal(itemRows[0]?.status, "MATCH");
  assert.equal(itemRows[1]?.status, "MISMATCH");

  // filterStage1ItemRows status keyword isolation & metadata search
  assert.deepEqual(
    filterStage1ItemRows(itemRows, null, "match").map((r) => r.number),
    ["1"]
  );
  assert.deepEqual(
    filterStage1ItemRows(itemRows, null, "mismatch").map((r) => r.number),
    ["2"]
  );
  assert.deepEqual(
    filterStage1ItemRows(itemRows, null, "21.0000").map((r) => r.number),
    ["1"]
  );
  assert.deepEqual(
    filterStage1ItemRows(itemRows, null, "edit manual").map((r) => r.number),
    ["1"]
  );
  assert.deepEqual(
    filterStage1ItemRows(itemRows, null, "andi").map((r) => r.number),
    ["1"]
  );

  // filterStage1BlSummaryRows status keyword support
  assert.equal(blSummaryRows.length, 1);
  assert.equal(blSummaryRows[0]?.status, "MATCH");
  assert.equal(filterStage1BlSummaryRows(blSummaryRows, null, "match").length, 1);
  assert.equal(filterStage1BlSummaryRows(blSummaryRows, null, "mismatch").length, 0);

  // matchesStage1TableColumnFilter for both MATCH and MISMATCH modes
  const built = buildStage1SpreadsheetTables({
    itemRows,
    blSummaryRows,
    activeDocFilter: null,
    searchQuery: "",
  });
  const invRows = built.sections.find((s) => s.docCode === "Invoice")?.rows || [];
  assert.equal(invRows.length, 2);
  assert.equal(matchesStage1TableColumnFilter(invRows[0]!, "Gross_Weight", "MATCH"), true);
  assert.equal(matchesStage1TableColumnFilter(invRows[0]!, "Gross_Weight", "MISMATCH"), false);
  assert.equal(matchesStage1TableColumnFilter(invRows[1]!, "Gross_Weight", "MATCH"), false);
  assert.equal(matchesStage1TableColumnFilter(invRows[1]!, "Gross_Weight", "MISMATCH"), true);
});
