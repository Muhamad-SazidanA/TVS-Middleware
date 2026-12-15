import { DOC_CODE_LABELS, type DocCode } from "./vendorReportConstants";

export interface ReportedItemInput {
  field: string;
  written: string;
  expected: string;
}

export interface VendorReportEmailInput {
  lang: "en" | "id";
  docCode: DocCode;
  docNumber?: string | null;
  attachmentFileName: string;
  vendorName?: string | null;
  picName?: string | null;
  reportedItems: ReportedItemInput[];
  userNote?: string | null;
}

export interface BuiltVendorReportEmail {
  subject: string;
  bodyText: string;
  bodyHtml: string;
}

export function escapeHtml(raw: string): string {
  return String(raw || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatDocRef(docCode: DocCode, docNumber?: string | null): string {
  const label = DOC_CODE_LABELS[docCode] || docCode;
  const cleanNum = String(docNumber || "").trim();
  return cleanNum ? `${label} (${cleanNum})` : label;
}

/**
 * Rebuilds the vendor report subject, plain-text snapshot, and HTML-escaped body from EN/ID templates.
 * Server always calls this using validated items & plain-text userNote (never trusts client HTML).
 */
export function buildVendorReportEmail(input: VendorReportEmailInput): BuiltVendorReportEmail {
  const isId = input.lang === "id";
  const docRef = formatDocRef(input.docCode, input.docNumber);
  const cleanAttachment = String(input.attachmentFileName || "").trim() || "document.pdf";
  const cleanPic = String(input.picName || "").trim();
  const cleanVendor = String(input.vendorName || "").trim();
  const cleanNote = String(input.userNote || "").trim();

  const recipientGreeting = cleanPic
    ? isId
      ? `Yth. Bapak/Ibu ${cleanPic}${cleanVendor ? ` (${cleanVendor})` : ""},`
      : `Dear ${cleanPic}${cleanVendor ? ` (${cleanVendor})` : ""},`
    : cleanVendor
      ? isId
        ? `Yth. Tim ${cleanVendor},`
        : `Dear ${cleanVendor} Team,`
      : isId
        ? "Yth. Tim Vendor,"
        : "Dear Vendor Team,";

  const subject = isId
    ? `[DocMatch] Koreksi / Perbedaan Data pada ${docRef}`
    : `[DocMatch] Document Discrepancy Notice - ${docRef}`;

  const itemLinesText = input.reportedItems.length
    ? input.reportedItems
        .map((item, idx) => {
          const field = String(item.field || "-").trim();
          const written = String(item.written || "-").trim();
          const expected = String(item.expected || "-").trim();
          return isId
            ? `${idx + 1}. ${field}\n   - Tertulis di dokumen : ${written}\n   - Seharusnya (acuan)  : ${expected}`
            : `${idx + 1}. ${field}\n   - Written on document : ${written}\n   - Expected value      : ${expected}`;
        })
        .join("\n")
    : isId
      ? "- Tidak ada detail field khusus yang dilampirkan."
      : "- No specific field discrepancies listed.";

  const noteBlockText = cleanNote
    ? isId
      ? `\nCatatan Tambahan:\n${cleanNote}\n`
      : `\nAdditional Notes:\n${cleanNote}\n`
    : "";

  const bodyText = isId
    ? `${recipientGreeting}

Mohon bantuan untuk meninjau dan melakukan revisi pada dokumen ${docRef} terlampir (${cleanAttachment}) karena ditemukan perbedaan / kesalahan penulisan data sebagai berikut:

${itemLinesText}
${noteBlockText}
Dokumen PDF asli kami lampirkan pada email ini sebagai referensi perbaikan (${cleanAttachment}).

Terima kasih atas perhatian dan kerja samanya.

Hormat kami,
PT. United Steel Center Indonesia (DocMatch System)`
    : `${recipientGreeting}

Please review and issue a revised version of the attached ${docRef} document (${cleanAttachment}), as the following discrepancies / typos were identified during verification:

${itemLinesText}
${noteBlockText}
The original PDF document is attached to this email for your reference (${cleanAttachment}).

Thank you for your prompt assistance.

Best regards,
PT. United Steel Center Indonesia (DocMatch System)`;

  const rowsHtml = input.reportedItems.length
    ? input.reportedItems
        .map((item, idx) => {
          const field = escapeHtml(String(item.field || "-").trim());
          const written = escapeHtml(String(item.written || "-").trim()).replace(/\n/g, "<br />");
          const expected = escapeHtml(String(item.expected || "-").trim()).replace(/\n/g, "<br />");
          return `
            <tr>
              <td style="padding:8px 10px;border:1px solid #e2e8f0;color:#475569;vertical-align:top;">${idx + 1}</td>
              <td style="padding:8px 10px;border:1px solid #e2e8f0;font-weight:600;color:#0f172a;vertical-align:top;">${field}</td>
              <td style="padding:8px 10px;border:1px solid #e2e8f0;color:#b91c1c;background:#fef2f2;vertical-align:top;">${written}</td>
              <td style="padding:8px 10px;border:1px solid #e2e8f0;color:#047857;background:#ecfdf5;vertical-align:top;">${expected}</td>
            </tr>`;
        })
        .join("")
    : `<tr><td colspan="4" style="padding:8px 10px;border:1px solid #e2e8f0;color:#64748b;">${
        isId ? "Tidak ada detail field khusus yang dilampirkan." : "No specific field discrepancies listed."
      }</td></tr>`;

  const noteHtml = cleanNote
    ? `<div style="margin-top:16px;padding:12px;background:#f8fafc;border-left:3px solid #3b82f6;border-radius:4px;">
         <div style="font-size:12px;font-weight:600;color:#334155;margin-bottom:4px;">${
           isId ? "Catatan Tambahan" : "Additional Notes"
         }</div>
         <div style="font-size:13px;color:#1e293b;white-space:pre-wrap;">${escapeHtml(cleanNote)}</div>
       </div>`
    : "";

  const bodyHtml = `
    <div style="font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:1.55;color:#1e293b;max-width:720px;">
      <p>${escapeHtml(recipientGreeting)}</p>
      <p>${
        isId
          ? `Mohon bantuan untuk meninjau dan melakukan revisi pada dokumen <strong>${escapeHtml(docRef)}</strong> terlampir (<code>${escapeHtml(cleanAttachment)}</code>) karena ditemukan perbedaan / kesalahan penulisan data sebagai berikut:`
          : `Please review and issue a revised version of the attached <strong>${escapeHtml(docRef)}</strong> document (<code>${escapeHtml(cleanAttachment)}</code>), as the following discrepancies / typos were identified during verification:`
      }</p>
      <table style="border-collapse:collapse;width:100%;margin-top:12px;font-size:12px;">
        <thead>
          <tr style="background:#f1f5f9;text-align:left;">
            <th style="padding:8px 10px;border:1px solid #e2e8f0;width:36px;">#</th>
            <th style="padding:8px 10px;border:1px solid #e2e8f0;">${isId ? "Field / Item" : "Field / Item"}</th>
            <th style="padding:8px 10px;border:1px solid #e2e8f0;">${isId ? "Tertulis di Dokumen" : "Written Value"}</th>
            <th style="padding:8px 10px;border:1px solid #e2e8f0;">${isId ? "Seharusnya (Acuan)" : "Expected Value"}</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>
      ${noteHtml}
      <p style="margin-top:16px;font-size:12px;color:#475569;">${
        isId
          ? `Lampiran asli: <strong>${escapeHtml(cleanAttachment)}</strong>`
          : `Attached PDF: <strong>${escapeHtml(cleanAttachment)}</strong>`
      }</p>
      <p style="margin-top:18px;">${
        isId
          ? "Terima kasih atas perhatian dan kerja samanya.<br/><br/>Hormat kami,<br/><strong>PT. United Steel Center Indonesia (DocMatch System)</strong>"
          : "Thank you for your prompt assistance.<br/><br/>Best regards,<br/><strong>PT. United Steel Center Indonesia (DocMatch System)</strong>"
      }</p>
    </div>
  `.trim();

  return { subject, bodyText, bodyHtml };
}
