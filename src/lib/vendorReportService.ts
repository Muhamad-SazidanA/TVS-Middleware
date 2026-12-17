import {
  DOC_CODE_LABELS,
  MAX_REPORTED_ITEMS,
  MAX_REPORT_ITEM_FIELD_LENGTH,
  MAX_REPORT_ITEM_VALUE_LENGTH,
  MAX_USER_NOTE_LENGTH,
  canRetryVendorReport,
  canSendVendorReport,
  normalizeDocCode,
  normalizeEmail,
  type DocCode,
} from "./vendorReportConstants";
import {
  extractDocNumberFromIsi,
  extractFileMetaFromIsi,
  extractVendorOcrSourceText,
  getOcrFieldForDocCode,
  matchVendorByOcrText,
  type VendorCandidate,
} from "./vendorMatching";
import { resolveBatchAttachmentPath } from "./vendorReportPath";
import {
  buildStageVendorReportEmail,
  buildVendorReportEmail,
  type ReportedItemInput,
} from "./vendorReportTemplates";
import { sendMail, type MailAttachment, type MailTransporterLike, type SendMailInput } from "./mailer";

export interface ActorContext {
  id: string;
  name: string;
  role: string;
}

export interface StageReportDocumentInput {
  detailId?: unknown;
  reportedItems?: unknown;
}

export interface VendorReportRequestBody {
  mode?: unknown;
  detailId?: unknown;
  reportedItems?: unknown;
  documents?: unknown;
  userNote?: unknown;
  lang?: unknown;
  manualVendorId?: unknown;
}

export interface BundleAttachmentSnapshot {
  detailId: number;
  docCode: DocCode;
  docNumber: string;
  attachmentFileName: string;
  attachmentPath: string;
  reportedItems: ReportedItemInput[];
}

export interface VendorReportDbClient {
  detailBatch: {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    findUnique(args: any): Promise<any>;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    findMany?(args: any): Promise<any[]>;
  };
  vendor: {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    findMany(args: any): Promise<any[]>;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    findUnique(args: any): Promise<any>;
  };
  vendorContact: {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    findUnique(args: any): Promise<any>;
  };
  vendorReport: {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    create(args: any): Promise<any>;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    update(args: any): Promise<any>;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    findUnique(args: any): Promise<any>;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    findMany(args: any): Promise<any[]>;
  };
  actionLog: {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    create(args: any): Promise<any>;
  };
}

export interface ServiceResult {
  status: number;
  body: Record<string, unknown>;
}

export type BatchLogFn = (params: {
  batchId: string;
  step: string;
  stepNumber: number;
  level?: "INFO" | "SUCCESS" | "WARNING" | "ERROR";
  title: string;
  message: string;
  fileType?: string | null;
  fileName?: string | null;
  details?: Record<string, unknown> | string | null;
}) => Promise<void>;

export type SendMailFn = typeof sendMail;

function sanitizeReportedItems(raw: unknown): {
  ok: true;
  items: ReportedItemInput[];
} | { ok: false; error: string } {
  if (!Array.isArray(raw)) {
    return { ok: false, error: "reportedItems wajib berupa array." };
  }
  if (raw.length > MAX_REPORTED_ITEMS) {
    return {
      ok: false,
      error: `Jumlah item yang dilaporkan maksimal ${MAX_REPORTED_ITEMS} baris.`,
    };
  }

  const items: ReportedItemInput[] = [];
  for (let i = 0; i < raw.length; i++) {
    const entry = raw[i];
    if (!entry || typeof entry !== "object") {
      return { ok: false, error: `Format reportedItems[${i}] tidak valid.` };
    }
    const obj = entry as Record<string, unknown>;
    const field = String(obj.field ?? "").trim();
    const written = String(obj.written ?? "").trim();
    const expected = String(obj.expected ?? "").trim();

    if (!field) {
      return { ok: false, error: `Nama field pada item ke-${i + 1} wajib diisi.` };
    }
    if (field.length > MAX_REPORT_ITEM_FIELD_LENGTH) {
      return {
        ok: false,
        error: `Nama field item ke-${i + 1} melebihi batas ${MAX_REPORT_ITEM_FIELD_LENGTH} karakter.`,
      };
    }
    if (
      written.length > MAX_REPORT_ITEM_VALUE_LENGTH ||
      expected.length > MAX_REPORT_ITEM_VALUE_LENGTH
    ) {
      return {
        ok: false,
        error: `Nilai written/expected pada item ke-${i + 1} melebihi batas ${MAX_REPORT_ITEM_VALUE_LENGTH} karakter.`,
      };
    }
    items.push({ field, written, expected });
  }

  return { ok: true, items };
}

function parsePositiveDetailId(raw: unknown): number | null {
  if (typeof raw === "number") {
    return Number.isInteger(raw) && raw > 0 ? raw : null;
  }
  if (typeof raw === "string" && /^\d+$/.test(raw.trim())) {
    const num = Number(raw.trim());
    return Number.isSafeInteger(num) && num > 0 ? num : null;
  }
  return null;
}

export async function resolveReportTarget(params: {
  db: VendorReportDbClient;
  batchId: string;
  detailId: number;
  manualVendorId?: string | null;
  baseDir?: string;
}): Promise<
  | {
      ok: true;
      detail: { id: number; batchId: string; fileType: string; fileId: string; isi: unknown };
      docCode: DocCode;
      docNumber: string;
      attachment: { absolutePath: string; fileName: string };
      ocrFieldName: "Identitas_Penjual" | "Shipper";
      ocrFieldValue: string;
      inheritedFromDocCode?: DocCode | null;
      vendor: { id: string; name: string; matchedBy: "ocr" | "manual"; matchedAlias?: string };
      contact: { id: string; docCode: DocCode; email: string; ccEmails: string[]; picName: string | null };
    }
  | {
      ok: false;
      status: number;
      code: string;
      error: string;
      extra?: Record<string, unknown>;
    }
> {
  const { db, batchId, detailId, manualVendorId, baseDir } = params;

  const detail = await db.detailBatch.findUnique({ where: { id: detailId } });
  if (!detail || detail.batchId !== batchId) {
    return {
      ok: false,
      status: 404,
      code: "detail_not_found",
      error: "Dokumen detail tidak ditemukan dalam batch ini.",
    };
  }

  const docCode = normalizeDocCode(detail.fileType);
  if (!docCode) {
    return {
      ok: false,
      status: 400,
      code: "unsupported_doc_type",
      error: `Tipe dokumen "${detail.fileType}" tidak mendukung Report to Vendor (hanya Invoice, PL, dan B/L).`,
    };
  }

  const fileMeta = extractFileMetaFromIsi(detail.isi);
  const attachmentRes = resolveBatchAttachmentPath({
    batchId,
    fileUrl: fileMeta.fileUrl,
    fallbackFileName: fileMeta.originalFileName || detail.fileId,
    baseDir,
  });

  if (attachmentRes.ok === false) {
    return {
      ok: false,
      status: attachmentRes.code === "path_outside_batch_dir" ? 403 : 404,
      code: attachmentRes.code,
      error: attachmentRes.error,
    };
  }

  const activeVendors = (await db.vendor.findMany({
    where: { isActive: true },
    orderBy: { name: "asc" },
  })) as VendorCandidate[];

  // In Stage 1, PL & B/L follow the Invoice's vendor (Identitas_Penjual on the batch's Invoice)
  // so all 3 files in the batch share the exact same Vendor and recipient email.
  let vendorSourceDocCode: DocCode = docCode;
  let vendorSourceIsi: unknown = detail.isi;
  let inheritedFromDocCode: DocCode | null = null;

  if (docCode !== "INVOICE" && typeof db.detailBatch.findMany === "function") {
    const batchDetails = await db.detailBatch.findMany({
      where: { batchId },
    });
    const invoiceDetail = Array.isArray(batchDetails)
      ? batchDetails.find((d) => normalizeDocCode(d?.fileType) === "INVOICE")
      : null;
    if (invoiceDetail) {
      vendorSourceDocCode = "INVOICE";
      vendorSourceIsi = invoiceDetail.isi;
      inheritedFromDocCode = "INVOICE";
    }
  }

  let ocrFieldValue = extractVendorOcrSourceText(vendorSourceIsi, vendorSourceDocCode);
  let ocrMatch = matchVendorByOcrText(ocrFieldValue, activeVendors, vendorSourceDocCode);

  if (inheritedFromDocCode && ocrMatch.status !== "matched") {
    const ownOcrValue = extractVendorOcrSourceText(detail.isi, docCode);
    const ownOcrMatch = matchVendorByOcrText(ownOcrValue, activeVendors, docCode);
    if (ownOcrMatch.status === "matched") {
      ocrFieldValue = ownOcrValue;
      ocrMatch = ownOcrMatch;
      inheritedFromDocCode = null;
    }
  }

  let selectedVendor: {
    id: string;
    name: string;
    matchedBy: "ocr" | "manual";
    matchedAlias?: string;
  } | null = null;

  if (ocrMatch.status === "matched") {
    selectedVendor = {
      id: ocrMatch.vendor.id,
      name: ocrMatch.vendor.name,
      matchedBy: "ocr",
      matchedAlias: ocrMatch.matchedAlias,
    };
  } else {
    const cleanManualId = String(manualVendorId || "").trim();
    if (!cleanManualId) {
      return {
        ok: false,
        status: 422,
        code: "vendor_unresolved",
        error:
          ocrMatch.reason === "multiple_matches"
            ? "Lebih dari satu vendor cocok dengan hasil OCR dokumen ini. Pilih vendor secara manual."
            : "Vendor tidak terdeteksi otomatis dari dokumen Invoice/ini. Pilih vendor secara manual.",
        extra: {
          reason: ocrMatch.reason,
          docCode,
          ocrFieldName: ocrMatch.ocrFieldName,
          ocrFieldValue: ocrMatch.ocrFieldValue,
          inheritedFromDocCode,
          candidates: ocrMatch.candidates.map((c) => ({ id: c.id, name: c.name })),
        },
      };
    }

    const manualVendor = await db.vendor.findUnique({ where: { id: cleanManualId } });
    if (!manualVendor || !manualVendor.isActive) {
      return {
        ok: false,
        status: 400,
        code: "invalid_manual_vendor",
        error: "Vendor yang dipilih tidak ditemukan atau tidak aktif.",
      };
    }
    selectedVendor = {
      id: manualVendor.id,
      name: manualVendor.name,
      matchedBy: "manual",
    };
  }

  // Always follow the Vendor's Invoice (Stage 1) email contact first, with fallback to own docCode if legacy.
  const invoiceContact = await db.vendorContact.findUnique({
    where: {
      vendorId_docCode: {
        vendorId: selectedVendor.id,
        docCode: "INVOICE",
      },
    },
  });
  const ownContact =
    !invoiceContact?.email && docCode !== "INVOICE"
      ? await db.vendorContact.findUnique({
          where: {
            vendorId_docCode: {
              vendorId: selectedVendor.id,
              docCode,
            },
          },
        })
      : null;
  const contact = invoiceContact?.email ? invoiceContact : ownContact;

  if (!contact || !contact.email) {
    return {
      ok: false,
      status: 422,
      code: "no_contact_for_doc_type",
      error: `Vendor "${selectedVendor.name}" belum memiliki kontak email Stage 1 (Invoice).`,
      extra: {
        docCode,
        vendorId: selectedVendor.id,
        vendorName: selectedVendor.name,
      },
    };
  }

  const docNumber = extractDocNumberFromIsi(detail.isi, docCode, detail.nomorInvoice);

  return {
    ok: true,
    detail,
    docCode,
    docNumber,
    attachment: {
      absolutePath: attachmentRes.absolutePath,
      fileName: attachmentRes.fileName,
    },
    ocrFieldName: ocrMatch.ocrFieldName,
    ocrFieldValue,
    inheritedFromDocCode,
    vendor: selectedVendor,
    contact: {
      id: contact.id,
      docCode: (normalizeDocCode(contact.docCode) || docCode) as DocCode,
      email: contact.email,
      ccEmails: Array.isArray(contact.ccEmails) ? contact.ccEmails : [],
      picName: contact.picName || null,
    },
  };
}

export type ResolvedReportTargetSuccess = {
  ok: true;
  detail: { id: number; batchId: string; fileType: string; fileId: string; isi: unknown };
  docCode: DocCode;
  docNumber: string;
  attachment: { absolutePath: string; fileName: string };
  ocrFieldName: "Identitas_Penjual" | "Shipper";
  ocrFieldValue: string;
  inheritedFromDocCode?: DocCode | null;
  vendor: { id: string; name: string; matchedBy: "ocr" | "manual"; matchedAlias?: string };
  contact: { id: string; docCode: DocCode; email: string; ccEmails: string[]; picName: string | null };
};

export type ResolvedReportTargetFailure = {
  ok: false;
  status: number;
  code: string;
  error: string;
  extra?: Record<string, unknown>;
};

export async function resolveStageVendorTargetSummary(params: {
  db: VendorReportDbClient;
  batchId: string;
  detailId: number;
  manualVendorId?: string | null;
  baseDir?: string;
}): Promise<Record<string, unknown>> {
  const { db, batchId, detailId, manualVendorId, baseDir } = params;
  const target = await resolveReportTarget({
    db,
    batchId,
    detailId,
    manualVendorId,
    baseDir,
  });

  if (target.ok === true) {
    return {
      detailId,
      status: "ready",
      docCode: target.docCode,
      docNumber: target.docNumber,
      attachmentFileName: target.attachment.fileName,
      ocrFieldName: target.ocrFieldName,
      ocrFieldValue: target.ocrFieldValue,
      inheritedFromDocCode: target.inheritedFromDocCode || null,
      vendor: target.vendor,
      contact: target.contact,
    };
  }

  const failedTarget = target as ResolvedReportTargetFailure;
  const detail = await db.detailBatch.findUnique({ where: { id: detailId } });
  const docCode = detail ? normalizeDocCode(detail.fileType) : null;
  const fileMeta = detail ? extractFileMetaFromIsi(detail.isi) : { fileUrl: null, originalFileName: null };
  return {
    detailId,
    status: failedTarget.code,
    error: failedTarget.error,
    docCode,
    docNumber:
      detail && docCode
        ? extractDocNumberFromIsi(detail.isi, docCode, detail.nomorInvoice)
        : "",
    attachmentFileName: fileMeta.originalFileName || detail?.fileId || "",
    ocrFieldName: docCode ? getOcrFieldForDocCode(docCode) : "Identitas_Penjual",
    ocrFieldValue: detail && docCode ? extractVendorOcrSourceText(detail.isi, docCode) : "",
    ...(failedTarget.extra || {}),
  };
}

function dedupeEmails(lists: string[][]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const list of lists) {
    for (const raw of list) {
      const normalized = normalizeEmail(raw);
      if (!normalized || seen.has(normalized)) continue;
      seen.add(normalized);
      out.push(normalized);
    }
  }
  return out;
}

export async function handleSubmitVendorReport(params: {
  db: VendorReportDbClient;
  actor: ActorContext | null;
  batchId: string;
  body: VendorReportRequestBody;
  baseDir?: string;
  sendMailFn?: SendMailFn;
  transporter?: MailTransporterLike;
  envSource?: Record<string, string | undefined>;
  createBatchLogFn?: BatchLogFn;
}): Promise<ServiceResult> {
  const { db, actor, batchId, body, baseDir, transporter, envSource, createBatchLogFn } = params;
  const doSendMail = params.sendMailFn ?? sendMail;

  if (!actor) {
    return { status: 401, body: { error: "Unauthorized: Silakan login terlebih dahulu." } };
  }
  if (!canSendVendorReport(actor.role)) {
    return {
      status: 403,
      body: { error: "Forbidden: Role Anda tidak diizinkan mengirim report ke vendor." },
    };
  }

  if (!batchId || !/^[a-zA-Z0-9_-]{1,64}$/.test(batchId)) {
    return { status: 400, body: { error: "Batch ID tidak valid." } };
  }

  const lang = body.lang === "id" ? "id" : body.lang === "en" ? "en" : null;
  if (!lang) {
    return { status: 400, body: { error: "lang wajib bernilai 'en' atau 'id'." } };
  }

  const rawNote = body.userNote === undefined || body.userNote === null ? "" : String(body.userNote);
  const trimmedNote = rawNote.trim();
  if (trimmedNote.length > MAX_USER_NOTE_LENGTH) {
    return {
      status: 400,
      body: { error: `userNote maksimal ${MAX_USER_NOTE_LENGTH} karakter.` },
    };
  }

  const manualVendorId = typeof body.manualVendorId === "string" ? body.manualVendorId : undefined;

  // Normalize either legacy single-document payload or multi-document Stage 1 payload
  const rawDocs: StageReportDocumentInput[] = Array.isArray(body.documents)
    ? (body.documents as StageReportDocumentInput[])
    : [{ detailId: body.detailId, reportedItems: body.reportedItems }];

  if (rawDocs.length === 0 || rawDocs.length > 3) {
    return {
      status: 400,
      body: { error: "Pilih minimal 1 dan maksimal 3 dokumen Stage 1 untuk dikirim." },
    };
  }

  const seenDetailIds = new Set<number>();
  const normalizedDocs: Array<{ detailId: number; reportedItems: ReportedItemInput[] }> = [];
  for (let i = 0; i < rawDocs.length; i++) {
    const entry = rawDocs[i];
    const parsedId = parsePositiveDetailId(entry?.detailId);
    if (!parsedId) {
      return {
        status: 400,
        body: { error: `detailId pada dokumen ke-${i + 1} wajib berupa angka positif yang valid.` },
      };
    }
    if (seenDetailIds.has(parsedId)) {
      return {
        status: 400,
        body: { error: "Dokumen yang sama tidak boleh dipilih lebih dari sekali." },
      };
    }
    seenDetailIds.add(parsedId);

    const itemsCheck = sanitizeReportedItems(entry?.reportedItems);
    if (itemsCheck.ok === false) {
      return { status: 400, body: { error: itemsCheck.error } };
    }
    normalizedDocs.push({ detailId: parsedId, reportedItems: itemsCheck.items });
  }

  const resolvedDocs: Array<{
    target: ResolvedReportTargetSuccess;
    reportedItems: ReportedItemInput[];
  }> = [];

  for (const docInput of normalizedDocs) {
    const target = await resolveReportTarget({
      db,
      batchId,
      detailId: docInput.detailId,
      manualVendorId,
      baseDir,
    });
    if (target.ok === false) {
      return {
        status: target.status,
        body: {
          error: target.error,
          code: target.code,
          detailId: docInput.detailId,
          ...(target.extra || {}),
        },
      };
    }
    resolvedDocs.push({ target, reportedItems: docInput.reportedItems });
  }

  const primary = resolvedDocs[0]!;
  const primaryVendorId = primary.target.vendor.id;
  const primaryEmail = normalizeEmail(primary.target.contact.email);

  for (const entry of resolvedDocs.slice(1)) {
    if (entry.target.vendor.id !== primaryVendorId) {
      return {
        status: 422,
        body: {
          error: `Dokumen ${DOC_CODE_LABELS[entry.target.docCode]} terdeteksi milik vendor berbeda ("${entry.target.vendor.name}" vs "${primary.target.vendor.name}"). Kirim secara terpisah per dokumen.`,
          code: "mixed_vendor_contact_conflict",
        },
      };
    }
    if (normalizeEmail(entry.target.contact.email) !== primaryEmail) {
      return {
        status: 422,
        body: {
          error: `Email tujuan ${DOC_CODE_LABELS[entry.target.docCode]} (${entry.target.contact.email}) berbeda dengan ${DOC_CODE_LABELS[primary.target.docCode]} (${primary.target.contact.email}). Kirim secara terpisah agar akurat.`,
          code: "mixed_vendor_contact_conflict",
        },
      };
    }
  }

  const mergedCcEmails = dedupeEmails(resolvedDocs.map((d) => d.target.contact.ccEmails));
  const isStageBundle = resolvedDocs.length > 1;
  const primaryDoc = primary.target;

  // Server always rebuilds subject, bodyText, and HTML-escaped bodyHtml strictly from templates.
  const builtEmail = isStageBundle
    ? buildStageVendorReportEmail({
        lang,
        docs: resolvedDocs.map((d) => ({
          docCode: d.target.docCode,
          docNumber: d.target.docNumber,
          attachmentFileName: d.target.attachment.fileName,
          reportedItems: d.reportedItems,
        })),
        vendorName: primaryDoc.vendor.name,
        picName: primaryDoc.contact.picName,
        userNote: trimmedNote || null,
      })
    : buildVendorReportEmail({
        lang,
        docCode: primaryDoc.docCode,
        docNumber: primaryDoc.docNumber,
        attachmentFileName: primaryDoc.attachment.fileName,
        vendorName: primaryDoc.vendor.name,
        picName: primaryDoc.contact.picName,
        reportedItems: primary.reportedItems,
        userNote: trimmedNote || null,
      });

  const bundleSnapshots: BundleAttachmentSnapshot[] = resolvedDocs.map((d) => ({
    detailId: d.target.detail.id,
    docCode: d.target.docCode,
    docNumber: d.target.docNumber,
    attachmentFileName: d.target.attachment.fileName,
    attachmentPath: d.target.attachment.absolutePath,
    reportedItems: d.reportedItems,
  }));

  const storedItems: ReportedItemInput[] = isStageBundle
    ? resolvedDocs.flatMap((d) =>
        d.reportedItems.map((it) => ({
          field: `[${DOC_CODE_LABELS[d.target.docCode]}] ${it.field}`,
          written: it.written,
          expected: it.expected,
        }))
      )
    : primary.reportedItems;

  const docLabelsSummary = resolvedDocs
    .map((d) => DOC_CODE_LABELS[d.target.docCode])
    .join(", ");
  const fileNamesSummary = resolvedDocs.map((d) => d.target.attachment.fileName).join(", ");

  const baseSnapshot = {
    batchId,
    detailId: primaryDoc.detail.id,
    docCode: isStageBundle ? "STAGE_1" : primaryDoc.docCode,
    vendorId: primaryDoc.vendor.id,
    recipientEmail: primaryDoc.contact.email,
    ccEmails: mergedCcEmails,
    subject: builtEmail.subject,
    bodyText: builtEmail.bodyText,
    userNote: trimmedNote || null,
    reportedItemsJson: storedItems,
    attachmentFileName: fileNamesSummary,
    attachmentPath: primaryDoc.attachment.absolutePath,
    ...(isStageBundle ? { bundleAttachmentsJson: bundleSnapshots } : {}),
    sentById: actor.id,
    sentByName: actor.name,
  };

  const mailAttachments: MailAttachment[] = resolvedDocs.map((d) => ({
    filename: d.target.attachment.fileName,
    path: d.target.attachment.absolutePath,
    contentType: "application/pdf",
  }));

  try {
    await doSendMail(
      {
        to: primaryDoc.contact.email,
        cc: mergedCcEmails,
        subject: builtEmail.subject,
        text: builtEmail.bodyText,
        html: builtEmail.bodyHtml,
        attachments: mailAttachments,
      },
      { envSource, transporter }
    );
  } catch (mailError: unknown) {
    const errMsg =
      mailError instanceof Error ? mailError.message : "Gagal mengirim email melalui SMTP.";

    const failedReport = await db.vendorReport.create({
      data: {
        ...baseSnapshot,
        status: "FAILED",
        sentAt: null,
        errorMessage: errMsg,
      },
    });

    await db.actionLog.create({
      data: {
        batchId,
        docType: isStageBundle ? "STAGE_1" : primaryDoc.detail.fileType,
        docNumber: primaryDoc.docNumber || null,
        fieldName: "VENDOR_REPORT",
        oldValue: null,
        newValue: `FAILED -> ${primaryDoc.contact.email}`,
        notes: `Gagal mengirim report vendor (${primaryDoc.vendor.name} | ${docLabelsSummary}): ${errMsg}`,
        actionBy: actor.name,
      },
    });

    if (createBatchLogFn) {
      await createBatchLogFn({
        batchId,
        step: "VENDOR_REPORT",
        stepNumber: 4,
        level: "ERROR",
        title: `Gagal Report ke Vendor: ${isStageBundle ? "Stage 1" : DOC_CODE_LABELS[primaryDoc.docCode]}`,
        message: `Email ke ${primaryDoc.contact.email} (${primaryDoc.vendor.name}) gagal dikirim: ${errMsg}`,
        fileType: isStageBundle ? "STAGE_1" : primaryDoc.detail.fileType,
        fileName: fileNamesSummary,
        details: {
          reportId: failedReport.id,
          detailId: primaryDoc.detail.id,
          docCode: baseSnapshot.docCode,
          vendorId: primaryDoc.vendor.id,
          status: "FAILED",
        },
      });
    }

    return {
      status: 502,
      body: {
        error: `Gagal mengirim email melalui SMTP: ${errMsg}`,
        code: "smtp_failed",
        report: failedReport,
      },
    };
  }

  const sentAt = new Date();
  const sentReport = await db.vendorReport.create({
    data: {
      ...baseSnapshot,
      status: "SENT",
      sentAt,
      errorMessage: null,
    },
  });

  await db.actionLog.create({
    data: {
      batchId,
      docType: isStageBundle ? "STAGE_1" : primaryDoc.detail.fileType,
      docNumber: primaryDoc.docNumber || null,
      fieldName: "VENDOR_REPORT",
      oldValue: null,
      newValue: `SENT -> ${primaryDoc.contact.email}`,
      notes: `Report (${docLabelsSummary}) terkirim ke ${primaryDoc.vendor.name} (${primaryDoc.contact.email}) — ${storedItems.length} item${trimmedNote ? ` | Catatan: ${trimmedNote}` : ""}`,
      actionBy: actor.name,
    },
  });

  if (createBatchLogFn) {
    await createBatchLogFn({
      batchId,
      step: "VENDOR_REPORT",
      stepNumber: 4,
      level: "SUCCESS",
      title: `Report Terkirim ke Vendor: ${isStageBundle ? `Stage 1 (${docLabelsSummary})` : DOC_CODE_LABELS[primaryDoc.docCode]}`,
      message: `Email koreksi terkirim ke ${primaryDoc.contact.email} (${primaryDoc.vendor.name}) dengan lampiran "${fileNamesSummary}".`,
      fileType: isStageBundle ? "STAGE_1" : primaryDoc.detail.fileType,
      fileName: fileNamesSummary,
      details: {
        reportId: sentReport.id,
        detailId: primaryDoc.detail.id,
        docCode: baseSnapshot.docCode,
        vendorId: primaryDoc.vendor.id,
        recipientEmail: primaryDoc.contact.email,
        status: "SENT",
      },
    });
  }

  return {
    status: 200,
    body: {
      success: true,
      report: sentReport,
    },
  };
}

export async function handleRetryVendorReport(params: {
  db: VendorReportDbClient;
  actor: ActorContext | null;
  reportId: string;
  baseDir?: string;
  sendMailFn?: SendMailFn;
  transporter?: MailTransporterLike;
  envSource?: Record<string, string | undefined>;
  createBatchLogFn?: BatchLogFn;
}): Promise<ServiceResult> {
  const { db, actor, reportId, baseDir, transporter, envSource, createBatchLogFn } = params;
  const doSendMail = params.sendMailFn ?? sendMail;

  if (!actor) {
    return { status: 401, body: { error: "Unauthorized: Silakan login terlebih dahulu." } };
  }

  if (!reportId) {
    return { status: 400, body: { error: "Report ID wajib diisi." } };
  }

  const report = await db.vendorReport.findUnique({ where: { id: reportId } });
  if (!report) {
    return { status: 404, body: { error: "Riwayat report vendor tidak ditemukan." } };
  }

  if (!canRetryVendorReport({ id: actor.id, role: actor.role }, { sentById: report.sentById })) {
    return {
      status: 403,
      body: {
        error:
          "Akses ditolak: hanya pengirim asli atau role ADMIN/APPROVER yang dapat mengirim ulang report ini.",
      },
    };
  }

  if (report.status !== "FAILED") {
    return {
      status: 400,
      body: { error: `Hanya report berstatus FAILED yang dapat di-retry (status saat ini: ${report.status}).` },
    };
  }

  const bundleRaw = Array.isArray(report.bundleAttachmentsJson)
    ? (report.bundleAttachmentsJson as BundleAttachmentSnapshot[])
    : [];

  let mailAttachments: MailAttachment[] = [];
  let snapshotHtml = "";
  const isLangId = String(report.subject || "").includes("Koreksi");

  if (bundleRaw.length > 0) {
    const validatedDocs: Array<{
      docCode: DocCode;
      docNumber: string;
      attachmentFileName: string;
      reportedItems: ReportedItemInput[];
    }> = [];

    for (const att of bundleRaw) {
      const check = resolveBatchAttachmentPath({
        batchId: report.batchId,
        storedAbsolutePath: att.attachmentPath,
        fallbackFileName: att.attachmentFileName,
        baseDir,
      });
      if (check.ok === false) {
        return {
          status: check.code === "path_outside_batch_dir" ? 403 : 404,
          body: { error: check.error, code: check.code },
        };
      }
      mailAttachments.push({
        filename: att.attachmentFileName,
        path: check.absolutePath,
        contentType: "application/pdf",
      });
      validatedDocs.push({
        docCode: normalizeDocCode(att.docCode) || "INVOICE",
        docNumber: att.docNumber || "",
        attachmentFileName: att.attachmentFileName,
        reportedItems: Array.isArray(att.reportedItems) ? att.reportedItems : [],
      });
    }

    snapshotHtml = buildStageVendorReportEmail({
      lang: isLangId ? "id" : "en",
      docs: validatedDocs,
      userNote: report.userNote,
    }).bodyHtml;
  } else {
    const attachmentCheck = resolveBatchAttachmentPath({
      batchId: report.batchId,
      storedAbsolutePath: report.attachmentPath,
      fallbackFileName: report.attachmentFileName,
      baseDir,
    });

    if (attachmentCheck.ok === false) {
      return {
        status: attachmentCheck.code === "path_outside_batch_dir" ? 403 : 404,
        body: { error: attachmentCheck.error, code: attachmentCheck.code },
      };
    }

    const detail = await db.detailBatch.findUnique({ where: { id: report.detailId } });
    const docCode = normalizeDocCode(report.docCode) || "INVOICE";
    const docNumber = detail ? extractDocNumberFromIsi(detail.isi, docCode, detail.nomorInvoice) : "";
    const items = Array.isArray(report.reportedItemsJson)
      ? (report.reportedItemsJson as ReportedItemInput[])
      : [];

    // Re-build safe HTML only for multipart HTML parity while strictly using snapshot subject & text
    snapshotHtml = buildVendorReportEmail({
      lang: isLangId ? "id" : "en",
      docCode,
      docNumber,
      attachmentFileName: report.attachmentFileName,
      reportedItems: items,
      userNote: report.userNote,
    }).bodyHtml;

    mailAttachments = [
      {
        filename: report.attachmentFileName,
        path: attachmentCheck.absolutePath,
        contentType: "application/pdf",
      },
    ];
  }

  const detail = await db.detailBatch.findUnique({ where: { id: report.detailId } });
  const docCode = normalizeDocCode(report.docCode) || (bundleRaw.length > 1 ? "INVOICE" : "INVOICE");
  const docNumber = detail ? extractDocNumberFromIsi(detail.isi, docCode, detail.nomorInvoice) : "";

  const mailOptions: SendMailInput = {
    to: report.recipientEmail,
    cc: Array.isArray(report.ccEmails) ? report.ccEmails : [],
    subject: report.subject,
    text: report.bodyText,
    html: snapshotHtml,
    attachments: mailAttachments,
  };

  try {
    await doSendMail(mailOptions, { envSource, transporter });
  } catch (mailError: unknown) {
    const errMsg =
      mailError instanceof Error ? mailError.message : "Gagal mengirim ulang email melalui SMTP.";

    const updatedFail = await db.vendorReport.update({
      where: { id: report.id },
      data: {
        status: "FAILED",
        errorMessage: errMsg,
      },
    });

    if (createBatchLogFn) {
      await createBatchLogFn({
        batchId: report.batchId,
        step: "VENDOR_REPORT",
        stepNumber: 4,
        level: "ERROR",
        title: `Retry Report Gagal (${docCode})`,
        message: `Retry pengiriman ke ${report.recipientEmail} tetap gagal: ${errMsg}`,
        fileType: detail?.fileType || report.docCode,
        fileName: report.attachmentFileName,
      });
    }

    return {
      status: 502,
      body: {
        error: `Retry gagal mengirim email: ${errMsg}`,
        code: "smtp_failed",
        report: updatedFail,
      },
    };
  }

  const updatedSuccess = await db.vendorReport.update({
    where: { id: report.id },
    data: {
      status: "SENT",
      sentAt: new Date(),
      errorMessage: null,
    },
  });

  await db.actionLog.create({
    data: {
      batchId: report.batchId,
      docType: detail?.fileType || report.docCode,
      docNumber: docNumber || null,
      fieldName: "VENDOR_REPORT",
      oldValue: "FAILED",
      newValue: `SENT -> ${report.recipientEmail}`,
      notes: `Retry report berhasil dikirim ke ${report.recipientEmail} oleh ${actor.name}`,
      actionBy: actor.name,
    },
  });

  if (createBatchLogFn) {
    await createBatchLogFn({
      batchId: report.batchId,
      step: "VENDOR_REPORT",
      stepNumber: 4,
      level: "SUCCESS",
      title: `Retry Report Berhasil (${docCode})`,
      message: `Report berhasil dikirim ulang ke ${report.recipientEmail} dengan lampiran "${report.attachmentFileName}".`,
      fileType: detail?.fileType || report.docCode,
      fileName: report.attachmentFileName,
    });
  }

  return {
    status: 200,
    body: {
      success: true,
      report: updatedSuccess,
    },
  };
}
