import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { matchVendorByOcrText, type VendorCandidate } from "../src/lib/vendorMatching";
import { resolveBatchAttachmentPath } from "../src/lib/vendorReportPath";
import { buildStageVendorReportEmail, buildVendorReportEmail } from "../src/lib/vendorReportTemplates";
import { sendMail, type MailTransporterLike } from "../src/lib/mailer";
import {
  canManageVendors,
  canRetryVendorReport,
  canSendVendorReport,
} from "../src/lib/vendorReportConstants";
import {
  handleRetryVendorReport,
  handleSubmitVendorReport,
  type VendorReportDbClient,
} from "../src/lib/vendorReportService";
import {
  buildSingleFieldMismatchItem,
  buildSpreadsheetRowMismatchItems,
  buildStage1ReportDocumentOptions,
  indexLatestSentReportsByDetailId,
  isStage1FieldDocMismatch,
  pickTargetDocForStage1FieldRow,
  wasFieldReportedInRecord,
} from "../src/lib/vendorReportUiHelpers";
import { resolveStage1Kuncian } from "../src/utils/stageLocks";
import type { Stage1AlignedRowModel, Stage1BlSummaryRowModel } from "../src/app/matching/_components/detailTypes";
import type { Stage1SpreadsheetRow } from "../src/app/matching/_components/Stage1LineItemsTables";

const SAMPLE_VENDORS: VendorCandidate[] = [
  {
    id: "v_marubeni",
    name: "Marubeni-Itochu Steel Inc.",
    aliases: ["MARUBENI-ITOCHU", "MARUBENI ITOCHU"],
    isActive: true,
  },
  {
    id: "v_posco",
    name: "POSCO International",
    aliases: ["POSCO INTL", "POSCO INTERNATIONAL"],
    isActive: true,
  },
  {
    id: "v_inactive",
    name: "Legacy Steel Corp",
    aliases: ["MARUBENI"],
    isActive: false,
  },
];

test("vendorMatching: exact, normalized, zero match, and multiple match", () => {
  // Exact normalized match for INVOICE
  const exact = matchVendorByOcrText(
    "Marubeni-Itochu Steel Inc.\n4-1 Nihonbashi, Tokyo",
    SAMPLE_VENDORS,
    "INVOICE"
  );
  assert.equal(exact.status, "matched");
  if (exact.status === "matched") {
    assert.equal(exact.vendor.id, "v_marubeni");
    assert.equal(exact.ocrFieldName, "Identitas_Penjual");
  }

  // Punctuation/whitespace variation for BL Shipper
  const normalized = matchVendorByOcrText(
    "MARUBÉNI---ITOCHU   STEEL KOREA LTD.",
    SAMPLE_VENDORS,
    "BL"
  );
  assert.equal(normalized.status, "matched");
  if (normalized.status === "matched") {
    assert.equal(normalized.vendor.id, "v_marubeni");
    assert.equal(normalized.ocrFieldName, "Shipper");
  }

  // Zero match
  const zero = matchVendorByOcrText("SUMITOMO CORPORATION TOKYO", SAMPLE_VENDORS, "PL");
  assert.equal(zero.status, "unresolved");
  if (zero.status === "unresolved") {
    assert.equal(zero.reason, "no_match");
  }

  // Multiple active matches -> must remain unresolved
  const multi = matchVendorByOcrText(
    "MARUBENI-ITOCHU / POSCO INTERNATIONAL JOINT",
    SAMPLE_VENDORS,
    "INVOICE"
  );
  assert.equal(multi.status, "unresolved");
  if (multi.status === "unresolved") {
    assert.equal(multi.reason, "multiple_matches");
    assert.equal(multi.candidates.length, 2);
  }
});

test("pathContainment: accepts valid batch PDF and rejects traversal & cross-batch paths", () => {
  const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), "docmatch-path-test-"));
  try {
    const batchADir = path.join(tmpBase, "public", "uploads", "B001");
    const batchBDir = path.join(tmpBase, "public", "uploads", "B002");
    fs.mkdirSync(batchADir, { recursive: true });
    fs.mkdirSync(batchBDir, { recursive: true });

    const validPdf = path.join(batchADir, "invoice.pdf");
    const otherBatchPdf = path.join(batchBDir, "secret.pdf");
    const outsideFile = path.join(tmpBase, "outside.pdf");
    fs.writeFileSync(validPdf, "%PDF-1.4 valid");
    fs.writeFileSync(otherBatchPdf, "%PDF-1.4 other");
    fs.writeFileSync(outsideFile, "%PDF-1.4 outside");

    const okRes = resolveBatchAttachmentPath({
      batchId: "B001",
      fileUrl: "/uploads/B001/invoice.pdf",
      baseDir: tmpBase,
    });
    assert.equal(okRes.ok, true);
    if (okRes.ok) {
      assert.equal(okRes.absolutePath, validPdf);
      assert.equal(okRes.fileName, "invoice.pdf");
    }

    const traversalUrl = resolveBatchAttachmentPath({
      batchId: "B001",
      fileUrl: "/uploads/B001/../../outside.pdf",
      baseDir: tmpBase,
    });
    assert.equal(traversalUrl.ok, false);
    if (!traversalUrl.ok) {
      assert.equal(traversalUrl.code, "path_outside_batch_dir");
    }

    const crossBatchUrl = resolveBatchAttachmentPath({
      batchId: "B001",
      fileUrl: "/uploads/B002/secret.pdf",
      baseDir: tmpBase,
    });
    assert.equal(crossBatchUrl.ok, false);
    if (!crossBatchUrl.ok) {
      assert.equal(crossBatchUrl.code, "path_outside_batch_dir");
    }

    const encodedTraversal = resolveBatchAttachmentPath({
      batchId: "B001",
      fileUrl: "/uploads/B001/%2e%2e/B002/secret.pdf",
      baseDir: tmpBase,
    });
    assert.equal(encodedTraversal.ok, false);

    const storedOutside = resolveBatchAttachmentPath({
      batchId: "B001",
      storedAbsolutePath: otherBatchPdf,
      baseDir: tmpBase,
    });
    assert.equal(storedOutside.ok, false);
  } finally {
    fs.rmSync(tmpBase, { recursive: true, force: true });
  }
});

test("templates & mailer: escapes HTML in userNote and enforces EMAIL_OVERRIDE_TO", async () => {
  const built = buildVendorReportEmail({
    lang: "en",
    docCode: "INVOICE",
    docNumber: "4JV2X125",
    attachmentFileName: "Invoice.pdf",
    vendorName: "Marubeni-Itochu",
    reportedItems: [
      { field: "Gross_Weight", written: "1,053.000", expected: "1,053.689" },
    ],
    userNote: 'Check <script>alert("xss")</script> & confirm',
  });

  assert.equal(built.bodyHtml.includes("<script>"), false);
  assert.equal(built.bodyHtml.includes("&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;"), true);
  assert.equal(built.bodyText.includes('Check <script>alert("xss")</script> & confirm'), true);

  let sentPayload: Record<string, unknown> | null = null;
  const mockTransport: MailTransporterLike = {
    async sendMail(opts) {
      sentPayload = opts as unknown as Record<string, unknown>;
      return { messageId: "msg-123" };
    },
  };

  const result = await sendMail(
    {
      to: "vendor@example.com",
      cc: ["cc1@example.com"],
      subject: "Discrepancy Notice",
      text: built.bodyText,
      html: built.bodyHtml,
    },
    {
      envSource: {
        SMTP_HOST: "smtp.example.com",
        SMTP_PORT: "587",
        MAIL_FROM: "noreply@docmatch.id",
        EMAIL_OVERRIDE_TO: "dev-inbox@docmatch.id",
      },
      transporter: mockTransport,
    }
  );

  assert.equal(result.overridden, true);
  assert.deepEqual(result.effectiveTo, ["dev-inbox@docmatch.id"]);
  assert.deepEqual(result.effectiveCc, []);
  assert.equal(result.effectiveSubject, "[DEV -> vendor@example.com] Discrepancy Notice");
  assert.ok(sentPayload);
});

test("role helpers enforce ADMIN/APPROVER for vendors, STAFF/APPROVER/ADMIN for report, owner/admin for retry", () => {
  assert.equal(canManageVendors("ADMIN"), true);
  assert.equal(canManageVendors("APPROVER"), true);
  assert.equal(canManageVendors("STAFF"), false);

  assert.equal(canSendVendorReport("STAFF"), true);
  assert.equal(canSendVendorReport("APPROVER"), true);
  assert.equal(canSendVendorReport("ADMIN"), true);
  assert.equal(canSendVendorReport("VIEWER"), false);

  assert.equal(canRetryVendorReport({ id: "u1", role: "STAFF" }, { sentById: "u1" }), true);
  assert.equal(canRetryVendorReport({ id: "u2", role: "STAFF" }, { sentById: "u1" }), false);
  assert.equal(canRetryVendorReport({ id: "u2", role: "STAFF" }, { sentById: null }), false);
  assert.equal(canRetryVendorReport({ id: "u2", role: "ADMIN" }, { sentById: null }), true);
  assert.equal(canRetryVendorReport({ id: "u2", role: "APPROVER" }, { sentById: null }), true);
});

function createMockDb(options: {
  tmpBase: string;
  batchId: string;
  detailDocType: string;
  vendorContacts?: Array<{
    id: string;
    vendorId: string;
    docCode: string;
    email: string;
    ccEmails: string[];
    picName: string | null;
  }>;
}) {
  const uploadsDir = path.join(options.tmpBase, "public", "uploads", options.batchId);
  fs.mkdirSync(uploadsDir, { recursive: true });
  const pdfFileName = "Invoice_Sample.pdf";
  fs.writeFileSync(path.join(uploadsDir, pdfFileName), "%PDF-1.4 sample");

  const storedReports = new Map<string, Record<string, unknown>>();
  const actionLogs: Array<Record<string, unknown>> = [];
  const batchLogs: Array<Record<string, unknown>> = [];

  const contacts = options.vendorContacts ?? [
    {
      id: "vc_inv",
      vendorId: "v_marubeni",
      docCode: "INVOICE",
      email: "inv-pic@marubeni.test",
      ccEmails: ["ops@marubeni.test"],
      picName: "Tanaka",
    },
  ];

  const detailRecord = {
    id: 101,
    batchId: options.batchId,
    fileType: options.detailDocType,
    fileId: pdfFileName,
    nomorInvoice: "4JV2X125",
    isi: JSON.stringify({
      fileUrl: `/uploads/${options.batchId}/${pdfFileName}`,
      originalFileName: pdfFileName,
      fields: {
        Identitas_Penjual: { value: "Marubeni-Itochu Steel Inc., Tokyo" },
        Shipper: { value: "MARUBENI-ITOCHU STEEL KOREA LTD." },
        No_Invoice: { value: "4JV2X125" },
      },
    }),
  };

  let seq = 1;
  const db: VendorReportDbClient = {
    detailBatch: {
      async findUnique({ where }: { where: { id: number } }) {
        return where.id === 101 ? detailRecord : null;
      },
    },
    vendor: {
      async findMany() {
        return SAMPLE_VENDORS.filter((v) => v.isActive);
      },
      async findUnique({ where }: { where: { id: string } }) {
        return SAMPLE_VENDORS.find((v) => v.id === where.id) || null;
      },
    },
    vendorContact: {
      async findUnique({
        where,
      }: {
        where: { vendorId_docCode: { vendorId: string; docCode: string } };
      }) {
        const key = where.vendorId_docCode;
        return (
          contacts.find(
            (c) => c.vendorId === key.vendorId && c.docCode === key.docCode
          ) || null
        );
      },
    },
    vendorReport: {
      async create({ data }: { data: Record<string, unknown> }) {
        const id = `rep_${seq++}`;
        const rec = { id, createdAt: new Date(), ...data };
        storedReports.set(id, rec);
        return rec;
      },
      async update({ where, data }: { where: { id: string }; data: Record<string, unknown> }) {
        const existing = storedReports.get(where.id);
        if (!existing) throw new Error("Not found");
        const updated = { ...existing, ...data };
        storedReports.set(where.id, updated);
        return updated;
      },
      async findUnique({ where }: { where: { id: string } }) {
        return storedReports.get(where.id) || null;
      },
      async findMany() {
        return Array.from(storedReports.values());
      },
    },
    actionLog: {
      async create({ data }: { data: Record<string, unknown> }) {
        actionLogs.push(data);
        return data;
      },
    },
  };

  return {
    db,
    storedReports,
    actionLogs,
    batchLogs,
    async createBatchLogFn(entry: Record<string, unknown>) {
      batchLogs.push(entry);
    },
  };
}

test("endpoint integration: rejects when vendor has no contact email and follows Invoice contact for Stage 1 PL/BL", async () => {
  const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), "docmatch-nocontact-"));
  try {
    // 1. Vendor has no contacts at all -> 422 no_contact_for_doc_type
    const { db, createBatchLogFn } = createMockDb({
      tmpBase,
      batchId: "0042",
      detailDocType: "Packing List",
      vendorContacts: [],
    });

    let mailCalled = false;
    const res = await handleSubmitVendorReport({
      db,
      actor: { id: "user_a", name: "User A", role: "STAFF" },
      batchId: "0042",
      body: {
        detailId: 101,
        reportedItems: [{ field: "Gross_Weight", written: "100", expected: "105" }],
        userNote: "Tolong perbaiki",
        lang: "id",
      },
      baseDir: tmpBase,
      envSource: {
        SMTP_HOST: "smtp.example.com",
        MAIL_FROM: "noreply@docmatch.id",
      },
      transporter: {
        async sendMail() {
          mailCalled = true;
          return { messageId: "never" };
        },
      },
      createBatchLogFn,
    });

    assert.equal(mailCalled, false);
    assert.equal(res.status, 422);
    assert.equal(res.body.code, "no_contact_for_doc_type");

    // 2. When vendor has INVOICE contact, PL inherits it cleanly (1 Stage unified email)
    const { db: dbWithInvContact, createBatchLogFn: logFn2 } = createMockDb({
      tmpBase,
      batchId: "0043",
      detailDocType: "Packing List",
      vendorContacts: [
        {
          id: "vc_inv",
          vendorId: "v_marubeni",
          docCode: "INVOICE",
          email: "dummy.vendor@uti.co.id",
          ccEmails: [],
          picName: "PIC Invoice",
        },
      ],
    });
    const sentTo: Array<unknown> = [];
    const plInheritedRes = await handleSubmitVendorReport({
      db: dbWithInvContact,
      actor: { id: "user_a", name: "User A", role: "STAFF" },
      batchId: "0043",
      body: {
        detailId: 101,
        reportedItems: [{ field: "Gross_Weight", written: "100", expected: "105" }],
        userNote: "Tolong perbaiki PL",
        lang: "id",
      },
      baseDir: tmpBase,
      envSource: {
        SMTP_HOST: "smtp.example.com",
        MAIL_FROM: "noreply@docmatch.id",
      },
      transporter: {
        async sendMail(opts) {
          sentTo.push(opts.to);
          return { messageId: "ok-pl-inv" };
        },
      },
      createBatchLogFn: logFn2,
    });
    assert.equal(plInheritedRes.status, 200);
    assert.deepEqual(sentTo, [["dummy.vendor@uti.co.id"]]);
  } finally {
    fs.rmSync(tmpBase, { recursive: true, force: true });
  }
});

test("endpoint integration: success writes SENT + ActionLog/BatchLog; failure writes FAILED (502) and supports owner retry", async () => {
  const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), "docmatch-int-"));
  try {
    const { db, storedReports, actionLogs, batchLogs, createBatchLogFn } = createMockDb({
      tmpBase,
      batchId: "0055",
      detailDocType: "Commercial Invoice",
    });

    const smtpEnv = {
      SMTP_HOST: "smtp.example.com",
      SMTP_PORT: "587",
      MAIL_FROM: "noreply@docmatch.id",
    };

    // 1. Success path
    const sentMailCalls: Array<Record<string, unknown>> = [];
    const okRes = await handleSubmitVendorReport({
      db,
      actor: { id: "user_a", name: "User A", role: "STAFF" },
      batchId: "0055",
      body: {
        detailId: 101,
        reportedItems: [{ field: "Gross_Weight", written: "1,053.000", expected: "1,053.689" }],
        userNote: "Typo berat",
        lang: "en",
      },
      baseDir: tmpBase,
      envSource: smtpEnv,
      transporter: {
        async sendMail(opts) {
          sentMailCalls.push(opts as unknown as Record<string, unknown>);
          return { messageId: "sent-1" };
        },
      },
      createBatchLogFn,
    });

    assert.equal(okRes.status, 200);
    assert.equal(sentMailCalls.length, 1);
    assert.deepEqual(sentMailCalls[0]?.to, ["inv-pic@marubeni.test"]);
    assert.equal((okRes.body.report as Record<string, unknown>).status, "SENT");
    assert.equal(actionLogs.length, 1);
    assert.equal(batchLogs.length, 1);

    // 2. Failure path (SMTP throws) -> writes FAILED with userNote & reportedItems intact, returns 502
    const failRes = await handleSubmitVendorReport({
      db,
      actor: { id: "user_a", name: "User A", role: "STAFF" },
      batchId: "0055",
      body: {
        detailId: 101,
        reportedItems: [{ field: "Net_Weight", written: "1,040.000", expected: "1,045.140" }],
        userNote: "Keep this note for retry",
        lang: "id",
      },
      baseDir: tmpBase,
      envSource: smtpEnv,
      transporter: {
        async sendMail() {
          throw new Error("SMTP connection refused");
        },
      },
      createBatchLogFn,
    });

    assert.equal(failRes.status, 502);
    assert.equal(failRes.body.code, "smtp_failed");
    const failedRep = failRes.body.report as Record<string, unknown>;
    assert.equal(failedRep.status, "FAILED");
    assert.equal(failedRep.userNote, "Keep this note for retry");
    assert.equal(storedReports.size, 2);

    // 3. Another STAFF cannot retry User A's FAILED report
    const unauthorizedRetry = await handleRetryVendorReport({
      db,
      actor: { id: "user_b", name: "User B", role: "STAFF" },
      reportId: String(failedRep.id),
      baseDir: tmpBase,
      envSource: smtpEnv,
      transporter: {
        async sendMail() {
          return { messageId: "should-not-run" };
        },
      },
      createBatchLogFn,
    });
    assert.equal(unauthorizedRetry.status, 403);

    // 4. Owner User A retries -> succeeds and flips FAILED -> SENT
    const ownerRetry = await handleRetryVendorReport({
      db,
      actor: { id: "user_a", name: "User A", role: "STAFF" },
      reportId: String(failedRep.id),
      baseDir: tmpBase,
      envSource: smtpEnv,
      transporter: {
        async sendMail() {
          return { messageId: "retry-ok" };
        },
      },
      createBatchLogFn,
    });
    assert.equal(ownerRetry.status, 200);
    assert.equal((ownerRetry.body.report as Record<string, unknown>).status, "SENT");
  } finally {
    fs.rmSync(tmpBase, { recursive: true, force: true });
  }
});

test("UI helpers route exact detailId per docCode and resolve B/L summary expected values", () => {
  const row: Stage1AlignedRowModel = {
    id: "f_pelabuhan",
    number: "4",
    label: "Pelabuhan Asal",
    fieldName: "Pelabuhan_Asal",
    applicableDocs: ["Invoice", "PL", "BL"],
    disagreeingDocs: ["BL"],
    isComparable: true,
    status: "MISMATCH",
    primaryDetailId: 11,
    primaryDocCode: "Invoice",
    cells: {
      Invoice: { docCode: "Invoice", docLabel: "Invoice", detailId: 11, applicable: true, docPresent: true, value: "KWANGYANG, KOREA" },
      PL: { docCode: "PL", docLabel: "Packing List", detailId: 22, applicable: true, docPresent: true, value: "KWANGYANG, KOREA" },
      BL: { docCode: "BL", docLabel: "B/L", detailId: 33, applicable: true, docPresent: true, value: "BUSAN KOREA" },
    },
  };

  // Without Kuncian & without doc filter, targets disagreeing BL doc (detailId 33) and pulls expected from Invoice/PL
  const targetDoc = pickTargetDocForStage1FieldRow(row, null);
  assert.equal(targetDoc, "BL");
  assert.equal(row.cells[targetDoc].detailId, 33);
  const item = buildSingleFieldMismatchItem(row, targetDoc);
  assert.equal(item.written, "BUSAN KOREA");
  assert.equal(item.expected, "KWANGYANG, KOREA");

  // When user picks C (BL) as Kuncian: Invoice & PL become red mismatch vs BL, and BL is no longer flagged
  const blKuncian = resolveStage1Kuncian([row], [
    {
      stage: "STAGE_1",
      status: "DRAFT",
      lockedData: JSON.stringify({ stage: "STAGE_1", sourceOverrides: { Pelabuhan_Asal: "BL" } }),
    },
  ]);
  assert.equal(isStage1FieldDocMismatch(row, "BL", blKuncian), false);
  assert.equal(isStage1FieldDocMismatch(row, "Invoice", blKuncian), true);
  assert.equal(isStage1FieldDocMismatch(row, "PL", blKuncian), true);
  const kuncianTarget = pickTargetDocForStage1FieldRow(row, null, blKuncian);
  assert.equal(kuncianTarget, "Invoice");
  const kuncianItem = buildSingleFieldMismatchItem(row, kuncianTarget, blKuncian);
  assert.equal(kuncianItem.written, "KWANGYANG, KOREA");
  assert.equal(kuncianItem.expected, "BUSAN KOREA");

  // Table 3 B/L summary row computes aggregated expected values accurately
  const blSummary: Stage1BlSummaryRowModel = {
    id: "bl_sum_1",
    number: "1",
    mode: "TOTAL",
    sourceRowCount: 37,
    status: "MISMATCH",
    discrepancies: ["Jumlah_Coil_Table"],
    mismatchedFields: ["Jumlah_Coil_Table"],
    aggregated: {
      namaKomoditi: "COLD ROLLED COIL",
      jumlahCoil: "118",
      grossWeight: "1,053.689",
      netWeight: "1,045.140",
      grossWeightSource: "PL",
    },
    bl: {
      present: true,
      detailId: 33,
      values: {
        namaKomoditi: "COLD ROLLED COIL",
        spesifikasi: "-",
        ukuranBarang: "-",
        jumlahCoil: "117",
        netWeight: "1,045.140",
        grossWeight: "1,053.689",
      },
      rawValues: {
        namaKomoditi: "COLD ROLLED COIL",
        spesifikasi: "-",
        ukuranBarang: "-",
        jumlahCoil: "117",
        netWeight: "1,045.140",
        grossWeight: "1,053.689",
      },
    },
    blHasNetWeight: true,
  };

  const blSheetRow = {
    rowId: "bl_sum_1",
    number: "1",
    status: "MISMATCH",
    isManualConfirmed: false,
    discrepancies: ["Jumlah_Coil_Table"],
    mismatchedFields: ["Jumlah_Coil_Table"],
    cellDiscrepancies: {},
    docCode: "BL",
    docPresent: true,
    detailId: 33,
    docOwnDetailId: 33,
    values: blSummary.bl.values,
    rawValues: blSummary.bl.rawValues,
    manualFields: {},
    dataActionFields: {},
  } as Stage1SpreadsheetRow;

  const blItems = buildSpreadsheetRowMismatchItems(blSheetRow, [], [blSummary]);
  assert.equal(blItems.length, 1);
  assert.equal(blItems[0]?.written, "117");
  assert.equal(blItems[0]?.expected, "118");
});

test("Stage 1 template & UI helpers support multi-file bundle indexing and badge matching", () => {
  const email = buildStageVendorReportEmail({
    lang: "id",
    vendorName: "Marubeni-Itochu Steel Inc.",
    picName: "Tanaka",
    docs: [
      {
        docCode: "INVOICE",
        docNumber: "4JV2X125",
        attachmentFileName: "Invoice.pdf",
        reportedItems: [{ field: "Pelabuhan Asal", written: "KWANGYANG", expected: "BUSAN" }],
      },
      {
        docCode: "BL",
        docNumber: "WHKWJK25032203",
        attachmentFileName: "BL.pdf",
        reportedItems: [{ field: "Jumlah Coil", written: "117", expected: "118" }],
      },
    ],
    userNote: "<script>alert('xss')</script> Cek revisi kedua file",
  });

  assert.match(email.subject, /Stage 1/);
  assert.match(email.subject, /Invoice \(4JV2X125\)/);
  assert.match(email.subject, /Bill of Lading \(B\/L\) \(WHKWJK25032203\)/);
  assert.match(email.bodyText, /Invoice\.pdf, BL\.pdf/);
  assert.equal(email.bodyHtml.includes("<script>"), false);
  assert.equal(email.bodyHtml.includes("&lt;script&gt;"), true);

  const bundleIndex = indexLatestSentReportsByDetailId([
    {
      id: "rep_stage_1",
      batchId: "0099",
      detailId: 101,
      docCode: "STAGE_1",
      recipientEmail: "vendor@test.id",
      ccEmails: [],
      subject: email.subject,
      bodyText: email.bodyText,
      reportedItemsJson: [{ field: "[Invoice] Pelabuhan Asal", written: "KWANGYANG", expected: "BUSAN" }],
      attachmentFileName: "Invoice.pdf, BL.pdf",
      attachmentPath: "/tmp/Invoice.pdf",
      bundleAttachmentsJson: [
        {
          detailId: 101,
          docCode: "INVOICE",
          attachmentFileName: "Invoice.pdf",
          reportedItems: [{ field: "Pelabuhan Asal", written: "KWANGYANG", expected: "BUSAN" }],
        },
        {
          detailId: 103,
          docCode: "BL",
          attachmentFileName: "BL.pdf",
          reportedItems: [{ field: "Jumlah Coil", written: "117", expected: "118" }],
        },
      ],
      status: "SENT",
      sentByName: "Operator",
      sentAt: "2026-12-16T00:00:00Z",
      createdAt: "2026-12-16T00:00:00Z",
    },
  ]);

  assert.equal(Boolean(bundleIndex[101]), true);
  assert.equal(Boolean(bundleIndex[103]), true);
  assert.equal(wasFieldReportedInRecord(bundleIndex[101], "Invoice", "Pelabuhan Asal", "Pelabuhan_Asal"), true);
  assert.equal(wasFieldReportedInRecord(bundleIndex[103], "BL", "Jumlah Coil", "Jumlah_Coil"), true);
  assert.equal(wasFieldReportedInRecord(bundleIndex[103], "BL", "Pelabuhan Asal", "Pelabuhan_Asal"), false);

  const stageRow: Stage1AlignedRowModel = {
    id: "f_pelabuhan",
    number: "4",
    label: "Pelabuhan Asal",
    fieldName: "Pelabuhan_Asal",
    applicableDocs: ["Invoice", "PL", "BL"],
    disagreeingDocs: ["BL"],
    isComparable: true,
    status: "MISMATCH",
    primaryDetailId: 101,
    primaryDocCode: "Invoice",
    cells: {
      Invoice: { docCode: "Invoice", docLabel: "Invoice", detailId: 101, applicable: true, docPresent: true, value: "KWANGYANG" },
      PL: { docCode: "PL", docLabel: "Packing List", detailId: 102, applicable: true, docPresent: true, value: "KWANGYANG" },
      BL: { docCode: "BL", docLabel: "B/L", detailId: 103, applicable: true, docPresent: true, value: "BUSAN" },
    },
  };
  const stageOpts = buildStage1ReportDocumentOptions({
    stageDocs: [
      { detailId: 101, docCode: "Invoice", fileName: "Invoice.pdf" },
      { detailId: 102, docCode: "PL", fileName: "Packing List.pdf" },
      { detailId: 103, docCode: "BL", fileName: "BL.pdf" },
    ],
    stage1Rows: [stageRow],
    stage1ItemRows: [],
    stage1BlSummaryRows: [],
  });
  assert.equal(stageOpts.length, 3);
  assert.equal(stageOpts[0]?.mismatchItems.length, 0);
  assert.equal(stageOpts[2]?.mismatchItems.length, 1);
});

test("Stage 1 bundle endpoint sends 1 email with 3 PDF attachments and retries failed bundle cleanly", async () => {
  const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), "docmatch-stage-bundle-"));
  try {
    const batchId = "0088";
    const batchDir = path.join(tmpBase, "public", "uploads", batchId);
    fs.mkdirSync(batchDir, { recursive: true });
    fs.writeFileSync(path.join(batchDir, "Invoice.pdf"), "%PDF-inv");
    fs.writeFileSync(path.join(batchDir, "Packing List.pdf"), "%PDF-pl");
    fs.writeFileSync(path.join(batchDir, "BL.pdf"), "%PDF-bl");

    const detailsMap = new Map<number, Record<string, unknown>>([
      [
        201,
        {
          id: 201,
          batchId,
          fileType: "Invoice",
          fileId: "Invoice.pdf",
          nomorInvoice: "INV-01",
          isi: JSON.stringify({
            fileUrl: `/uploads/${batchId}/Invoice.pdf`,
            originalFileName: "Invoice.pdf",
            fields: { Identitas_Penjual: { value: "Marubeni-Itochu Steel Inc." } },
          }),
        },
      ],
      [
        202,
        {
          id: 202,
          batchId,
          fileType: "Packing List",
          fileId: "Packing List.pdf",
          nomorInvoice: "PL-01",
          isi: JSON.stringify({
            fileUrl: `/uploads/${batchId}/Packing List.pdf`,
            originalFileName: "Packing List.pdf",
            fields: { Identitas_Penjual: { value: "Marubeni-Itochu Steel Inc." } },
          }),
        },
      ],
      [
        203,
        {
          id: 203,
          batchId,
          fileType: "Bill of Lading",
          fileId: "BL.pdf",
          nomorInvoice: "BL-01",
          isi: JSON.stringify({
            fileUrl: `/uploads/${batchId}/BL.pdf`,
            originalFileName: "BL.pdf",
            // Even when B/L Shipper is a shipping line/forwarder, Stage 1 follows Invoice's Vendor & Email
            fields: { Shipper: { value: "WOOHYUN SHIPPING CO., LTD." } },
          }),
        },
      ],
    ]);

    const storedReports = new Map<string, Record<string, unknown>>();
    const actionLogs: Array<Record<string, unknown>> = [];
    const batchLogs: Array<Record<string, unknown>> = [];
    let seq = 1;
    const db: VendorReportDbClient = {
      detailBatch: {
        async findUnique({ where }: { where: { id: number } }) {
          return detailsMap.get(where.id) || null;
        },
        async findMany({ where }: { where: { batchId: string } }) {
          return Array.from(detailsMap.values()).filter((d) => d.batchId === where.batchId);
        },
      },
      vendor: {
        async findMany() {
          return SAMPLE_VENDORS.filter((v) => v.isActive);
        },
        async findUnique({ where }: { where: { id: string } }) {
          return SAMPLE_VENDORS.find((v) => v.id === where.id) || null;
        },
      },
      vendorContact: {
        async findUnique({ where }: { where: { vendorId_docCode: { vendorId: string; docCode: string } } }) {
          if (where.vendorId_docCode.vendorId !== "v_marubeni") return null;
          // Only INVOICE contact is defined (simulating unified Stage 1 email setup)
          if (where.vendorId_docCode.docCode !== "INVOICE") return null;
          return {
            id: "vc_inv_stage1",
            vendorId: "v_marubeni",
            docCode: "INVOICE",
            email: "dummy.vendor@uti.co.id",
            ccEmails: ["ops@marubeni.test"],
            picName: "Tanaka",
          };
        },
      },
      vendorReport: {
        async create({ data }: { data: Record<string, unknown> }) {
          const id = `rep_stage_${seq++}`;
          const rec = { id, createdAt: new Date(), ...data };
          storedReports.set(id, rec);
          return rec;
        },
        async update({ where, data }: { where: { id: string }; data: Record<string, unknown> }) {
          const existing = storedReports.get(where.id);
          if (!existing) throw new Error("Not found");
          const updated = { ...existing, ...data };
          storedReports.set(where.id, updated);
          return updated;
        },
        async findUnique({ where }: { where: { id: string } }) {
          return storedReports.get(where.id) || null;
        },
        async findMany() {
          return Array.from(storedReports.values());
        },
      },
      actionLog: {
        async create({ data }: { data: Record<string, unknown> }) {
          actionLogs.push(data);
          return data;
        },
      },
    };

    const smtpEnv = {
      SMTP_HOST: "smtp.example.com",
      SMTP_PORT: "587",
      SMTP_SECURE: "false",
      MAIL_FROM: "docmatch@example.com",
    };

    const sentPayloads: Array<{ to?: string[]; attachments?: Array<{ filename: string; path?: string }> }> = [];
    // Single-file report on B/L (203) also follows Invoice's Vendor & Email
    const singleBlRes = await handleSubmitVendorReport({
      db,
      actor: { id: "user_1", name: "Operator", role: "STAFF" },
      batchId,
      body: {
        detailId: 203,
        reportedItems: [{ field: "Jumlah Coil", written: "117", expected: "118" }],
        userNote: "Cek B/L ikut vendor Invoice",
        lang: "id",
      },
      baseDir: tmpBase,
      envSource: smtpEnv,
      transporter: {
        async sendMail(mailOptions) {
          sentPayloads.push(mailOptions);
          return { messageId: "bl-follow-inv" };
        },
      },
    });
    assert.equal(singleBlRes.status, 200);
    assert.deepEqual(sentPayloads[0]?.to, ["dummy.vendor@uti.co.id"]);
    assert.deepEqual(
      sentPayloads[0]?.attachments?.map((a) => a.filename),
      ["BL.pdf"]
    );

    sentPayloads.length = 0;
    const okRes = await handleSubmitVendorReport({
      db,
      actor: { id: "user_1", name: "Operator", role: "STAFF" },
      batchId,
      body: {
        mode: "stage1",
        documents: [
          { detailId: 201, reportedItems: [{ field: "Pelabuhan Asal", written: "A", expected: "B" }] },
          { detailId: 202, reportedItems: [{ field: "Pelabuhan Asal", written: "A", expected: "B" }] },
          { detailId: 203, reportedItems: [{ field: "Jumlah Coil", written: "117", expected: "118" }] },
        ],
        userNote: "Tolong revisi Stage 1",
        lang: "id",
      },
      baseDir: tmpBase,
      envSource: smtpEnv,
      transporter: {
        async sendMail(mailOptions) {
          sentPayloads.push(mailOptions);
          return { messageId: "stage-bundle-1" };
        },
      },
      createBatchLogFn: async (entry) => {
        batchLogs.push(entry);
      },
    });

    assert.equal(okRes.status, 200);
    assert.equal(sentPayloads.length, 1);
    assert.deepEqual(
      sentPayloads[0]?.attachments?.map((a) => a.filename),
      ["Invoice.pdf", "Packing List.pdf", "BL.pdf"]
    );
    const saved = okRes.body.report as Record<string, unknown>;
    assert.equal(saved.docCode, "STAGE_1");
    assert.equal((saved.bundleAttachmentsJson as unknown[]).length, 3);

    // Failed bundle + Retry preserves all 3 attachments
    const failRes = await handleSubmitVendorReport({
      db,
      actor: { id: "user_1", name: "Operator", role: "STAFF" },
      batchId,
      body: {
        mode: "stage1",
        documents: [
          { detailId: 201, reportedItems: [{ field: "Pelabuhan Asal", written: "A", expected: "B" }] },
          { detailId: 203, reportedItems: [{ field: "Jumlah Coil", written: "117", expected: "118" }] },
        ],
        userNote: "Retry check",
        lang: "en",
      },
      baseDir: tmpBase,
      envSource: smtpEnv,
      transporter: {
        async sendMail() {
          throw new Error("SMTP temp error");
        },
      },
    });
    assert.equal(failRes.status, 502);
    const failedBundle = failRes.body.report as Record<string, unknown>;

    const retrySent: Array<{ attachments?: Array<{ filename: string }> }> = [];
    const retryRes = await handleRetryVendorReport({
      db,
      actor: { id: "user_1", name: "Operator", role: "STAFF" },
      reportId: String(failedBundle.id),
      baseDir: tmpBase,
      envSource: smtpEnv,
      transporter: {
        async sendMail(mailOptions) {
          retrySent.push(mailOptions);
          return { messageId: "stage-bundle-retry" };
        },
      },
    });
    assert.equal(retryRes.status, 200);
    assert.deepEqual(
      retrySent[0]?.attachments?.map((a) => a.filename),
      ["Invoice.pdf", "BL.pdf"]
    );
  } finally {
    fs.rmSync(tmpBase, { recursive: true, force: true });
  }
});
