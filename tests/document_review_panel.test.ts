import assert from "node:assert/strict";
import test from "node:test";
import {
  SAMPLE_REVIEW_FIELDS,
  SAMPLE_REVIEW_TABLES,
  normalizeVisibleReviewTables,
  orderReviewTableColumns,
  type ReviewTable,
  type ReviewTableColumn,
} from "../src/app/matching/_components/documentReviewSampleData";

test("normalizeVisibleReviewTables filters empty tables and enforces Invoice -> Packing list -> BL order", () => {
  const input: ReviewTable[] = [
    {
      id: "tbl-bl",
      title: "Table 3",
      sourceDoc: "BL",
      columns: [{ key: "Spesifikasi", label: "Spesifikasi" }],
      rows: [{ id: "r1", cells: { Spesifikasi: "JSC270C" } }],
    },
    {
      id: "tbl-pl",
      title: "Table 2",
      sourceDoc: "Packing list",
      columns: [{ key: "Spesifikasi", label: "Spesifikasi" }],
      rows: [],
    },
    {
      id: "tbl-inv",
      title: "Table 1",
      sourceDoc: "Invoice",
      columns: [{ key: "Spesifikasi", label: "Spesifikasi" }],
      rows: [{ id: "r2", cells: { Spesifikasi: "JSC270D" } }],
    },
  ];

  const result = normalizeVisibleReviewTables(input);
  assert.deepEqual(
    result.map((t) => t.sourceDoc),
    ["Invoice", "BL"]
  );
  assert.equal(result.length, 2);
});

test("orderReviewTableColumns prioritizes core 4 columns then preserves remaining columns", () => {
  const cols: ReviewTableColumn[] = [
    { key: "PO_Number", label: "PO_Number" },
    { key: "Ukuran_Barang", label: "Ukuran_Barang" },
    { key: "No_SC", label: "No_SC" },
    { key: "Gross_Weight", label: "Gross_Weight" },
    { key: "Spesifikasi", label: "Spesifikasi" },
    { key: "Jumlah_Coil_Item", label: "Jumlah_Coil_Item" },
  ];

  const ordered = orderReviewTableColumns(cols);
  assert.deepEqual(
    ordered.map((c) => c.key),
    [
      "Spesifikasi",
      "Jumlah_Coil_Item",
      "Gross_Weight",
      "Ukuran_Barang",
      "PO_Number",
      "No_SC",
    ]
  );
});

test("SAMPLE_REVIEW_FIELDS and SAMPLE_REVIEW_TABLES match required counts and empty BL omission", () => {
  assert.equal(SAMPLE_REVIEW_FIELDS.length, 11);

  const scField = SAMPLE_REVIEW_FIELDS.find(
    (f) => f.key.startsWith("No_SC_Order_No") || f.label?.startsWith("No_SC_Order_No")
  );
  assert.ok(scField, "Expected No_SC_Order_No field to exist in SAMPLE_REVIEW_FIELDS");
  assert.equal(scField.items?.length, 2);

  assert.equal(SAMPLE_REVIEW_TABLES.length, 3);
  const invRaw = SAMPLE_REVIEW_TABLES.find((t) => t.sourceDoc === "Invoice");
  const plRaw = SAMPLE_REVIEW_TABLES.find((t) => t.sourceDoc === "Packing list");
  const blRaw = SAMPLE_REVIEW_TABLES.find((t) => t.sourceDoc === "BL");

  assert.equal(invRaw?.rows.length, 10);
  assert.equal(plRaw?.rows.length, 6);
  assert.equal(blRaw?.rows.length, 0);

  const visibleSampleTables = normalizeVisibleReviewTables(SAMPLE_REVIEW_TABLES);
  assert.deepEqual(
    visibleSampleTables.map((t) => t.sourceDoc),
    ["Invoice", "Packing list"]
  );
});
