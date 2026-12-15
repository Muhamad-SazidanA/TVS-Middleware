import {
  DOC_CODE_LABELS,
  MAX_REPORTED_ITEMS,
  MAX_REPORT_ITEM_FIELD_LENGTH,
  MAX_REPORT_ITEM_VALUE_LENGTH,
  MAX_USER_NOTE_LENGTH,
  canRetryVendorReport,
  canSendVendorReport,
  normalizeDocCode,
  type DocCode,
} from "./vendorReportConstants";
import {
  extractDocNumberFromIsi,
  extractFileMetaFromIsi,
  extractVendorOcrSourceText,
  matchVendorByOcrText,
  type VendorCandidate,
} from "./vendorMatching";
import { resolveBatchAttachmentPath } from "./vendorReportPath";
import {
  buildVendorReportEmail,
  type ReportedItemInput,
} from "./vendorReportTemplates";
import { sendMail, type MailTransporterLike, type SendMailInput } from "./mailer";

export interface ActorContext {
  id: string;
  name: string;
  role: string;
}

export interface VendorReportRequestBody {
  detailId?: unknown;
  reportedItems?: unknown;
  userNote?: unknown;
  lang?: unknown;
  manualVendorId?: unknown;
}

export interface VendorReportDbClient {
  detailBatch: {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    findUnique(args: any): Promise<any>;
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

  const ocrFieldValue = extractVendorOcrSourceText(detail.isi, docCode);
  const ocrMatch = matchVendorByOcrText(ocrFieldValue, activeVendors, docCode);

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
            : "Vendor tidak terdeteksi otomatis dari dokumen ini. Pilih vendor secara manual.",
        extra: {
          reason: ocrMatch.reason,
          docCode,
          ocrFieldName: ocrMatch.ocrFieldName,
          ocrFieldValue: ocrMatch.ocrFieldValue,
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

  const contact = await db.vendorContact.findUnique({
    where: {
      vendorId_docCode: {
        vendorId: selectedVendor.id,
        docCode,
      },
    },
  });

  if (!contact || !contact.email) {
    return {
      ok: false,
      status: 422,
      code: "no_contact_for_doc_type",
      error: `Vendor "${selectedVendor.name}" belum memiliki kontak email untuk dokumen ${DOC_CODE_LABELS[docCode]} (${docCode}).`,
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
    vendor: selectedVendor,
    contact: {
      id: contact.id,
      docCode,
      email: contact.email,
      ccEmails: Array.isArray(contact.ccEmails) ? contact.ccEmails : [],
      picName: contact.picName || null,
    },
  };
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

  const detailId = parsePositiveDetailId(body.detailId);
  if (!detailId) {
    return { status: 400, body: { error: "detailId wajib berupa angka positif yang valid." } };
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

  const itemsCheck = sanitizeReportedItems(body.reportedItems);
  if (itemsCheck.ok === false) {
    return { status: 400, body: { error: itemsCheck.error } };
  }

  const target = await resolveReportTarget({
    db,
    batchId,
    detailId,
    manualVendorId:
      typeof body.manualVendorId === "string" ? body.manualVendorId : undefined,
    baseDir,
  });

  if (target.ok === false) {
    return {
      status: target.status,
      body: {
        error: target.error,
        code: target.code,
        ...(target.extra || {}),
      },
    };
  }

  // Note (Step 4 & Step 5): Server always rebuilds subject, bodyText, and HTML-escaped bodyHtml
  // strictly from templates using validated reportedItems and plain-text userNote.
  const builtEmail = buildVendorReportEmail({
    lang,
    docCode: target.docCode,
    docNumber: target.docNumber,
    attachmentFileName: target.attachment.fileName,
    vendorName: target.vendor.name,
    picName: target.contact.picName,
    reportedItems: itemsCheck.items,
    userNote: trimmedNote || null,
  });

  const baseSnapshot = {
    batchId,
    detailId: target.detail.id,
    docCode: target.docCode,
    vendorId: target.vendor.id,
    recipientEmail: target.contact.email,
    ccEmails: target.contact.ccEmails,
    subject: builtEmail.subject,
    bodyText: builtEmail.bodyText,
    userNote: trimmedNote || null,
    reportedItemsJson: itemsCheck.items,
    attachmentFileName: target.attachment.fileName,
    attachmentPath: target.attachment.absolutePath,
    sentById: actor.id,
    sentByName: actor.name,
  };

  try {
    await doSendMail(
      {
        to: target.contact.email,
        cc: target.contact.ccEmails,
        subject: builtEmail.subject,
        text: builtEmail.bodyText,
        html: builtEmail.bodyHtml,
        attachments: [
          {
            filename: target.attachment.fileName,
            path: target.attachment.absolutePath,
            contentType: "application/pdf",
          },
        ],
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
        docType: target.detail.fileType,
        docNumber: target.docNumber || null,
        fieldName: "VENDOR_REPORT",
        oldValue: null,
        newValue: `FAILED -> ${target.contact.email}`,
        notes: `Gagal mengirim report vendor (${target.vendor.name}): ${errMsg}`,
        actionBy: actor.name,
      },
    });

    if (createBatchLogFn) {
      await createBatchLogFn({
        batchId,
        step: "VENDOR_REPORT",
        stepNumber: 4,
        level: "ERROR",
        title: `Gagal Report ke Vendor: ${DOC_CODE_LABELS[target.docCode]}`,
        message: `Email ke ${target.contact.email} (${target.vendor.name}) gagal dikirim: ${errMsg}`,
        fileType: target.detail.fileType,
        fileName: target.attachment.fileName,
        details: {
          reportId: failedReport.id,
          detailId: target.detail.id,
          docCode: target.docCode,
          vendorId: target.vendor.id,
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
      docType: target.detail.fileType,
      docNumber: target.docNumber || null,
      fieldName: "VENDOR_REPORT",
      oldValue: null,
      newValue: `SENT -> ${target.contact.email}`,
      notes: `Report terkirim ke ${target.vendor.name} (${target.contact.email}) — ${itemsCheck.items.length} item${trimmedNote ? ` | Catatan: ${trimmedNote}` : ""}`,
      actionBy: actor.name,
    },
  });

  if (createBatchLogFn) {
    await createBatchLogFn({
      batchId,
      step: "VENDOR_REPORT",
      stepNumber: 4,
      level: "SUCCESS",
      title: `Report Terkirim ke Vendor: ${DOC_CODE_LABELS[target.docCode]}`,
      message: `Email koreksi terkirim ke ${target.contact.email} (${target.vendor.name}) dengan lampiran "${target.attachment.fileName}".`,
      fileType: target.detail.fileType,
      fileName: target.attachment.fileName,
      details: {
        reportId: sentReport.id,
        detailId: target.detail.id,
        docCode: target.docCode,
        vendorId: target.vendor.id,
        recipientEmail: target.contact.email,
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
  const snapshotHtml = buildVendorReportEmail({
    lang: String(report.subject || "").includes("Koreksi") ? "id" : "en",
    docCode,
    docNumber,
    attachmentFileName: report.attachmentFileName,
    reportedItems: items,
    userNote: report.userNote,
  }).bodyHtml;

  const mailOptions: SendMailInput = {
    to: report.recipientEmail,
    cc: Array.isArray(report.ccEmails) ? report.ccEmails : [],
    subject: report.subject,
    text: report.bodyText,
    html: snapshotHtml,
    attachments: [
      {
        filename: report.attachmentFileName,
        path: attachmentCheck.absolutePath,
        contentType: "application/pdf",
      },
    ],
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
