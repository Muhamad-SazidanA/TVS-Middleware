export const DOC_CODES = ["INVOICE", "PL", "BL"] as const;
export type DocCode = (typeof DOC_CODES)[number];

export const REPORT_STATUS = ["SENT", "FAILED", "RESOLVED"] as const;
export type ReportStatus = (typeof REPORT_STATUS)[number];

export const VENDOR_ADMIN_ROLES = ["ADMIN", "APPROVER"] as const;
export const REPORT_ALLOWED_ROLES = ["STAFF", "APPROVER", "ADMIN"] as const;

export const MAX_USER_NOTE_LENGTH = 1000;
export const MAX_REPORTED_ITEMS = 100;
export const MAX_REPORT_ITEM_FIELD_LENGTH = 120;
export const MAX_REPORT_ITEM_VALUE_LENGTH = 500;

export const DOC_CODE_LABELS: Record<DocCode, string> = {
  INVOICE: "Invoice",
  PL: "Packing List",
  BL: "Bill of Lading (B/L)",
};

const EMAIL_REGEX = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;

export function normalizeEmail(raw: string): string {
  return String(raw || "").trim().toLowerCase();
}

export function isValidEmail(raw: string): boolean {
  const email = normalizeEmail(raw);
  if (!email || email.length > 254 || /[\r\n]/.test(email)) {
    return false;
  }
  return EMAIL_REGEX.test(email);
}

export function parseEmailList(raw: unknown): { emails: string[]; invalid: string[] } {
  const items: string[] = Array.isArray(raw)
    ? raw.map((v) => String(v ?? ""))
    : typeof raw === "string"
      ? raw.split(/[,\n;]+/)
      : [];

  const seen = new Set<string>();
  const emails: string[] = [];
  const invalid: string[] = [];

  for (const item of items) {
    const trimmed = normalizeEmail(item);
    if (!trimmed) continue;
    if (!isValidEmail(trimmed)) {
      invalid.push(trimmed);
      continue;
    }
    if (!seen.has(trimmed)) {
      seen.add(trimmed);
      emails.push(trimmed);
    }
  }

  return { emails, invalid };
}

export function normalizeDocCode(input: unknown): DocCode | null {
  const val = String(input || "")
    .trim()
    .toUpperCase()
    .replace(/[.\-_/]+/g, " ")
    .replace(/\s+/g, " ");

  if (val === "INVOICE" || val === "COMMERCIAL INVOICE" || val === "CI" || val === "INV") {
    return "INVOICE";
  }
  if (val === "PL" || val === "PACKING LIST") {
    return "PL";
  }
  if (val === "BL" || val === "B L" || val === "BILL OF LADING" || val === "BOL") {
    return "BL";
  }
  return null;
}

export function isValidReportStatus(status: unknown): status is ReportStatus {
  return typeof status === "string" && (REPORT_STATUS as readonly string[]).includes(status);
}

export function canManageVendors(role?: string | null): boolean {
  const normalized = String(role || "").trim().toUpperCase();
  return normalized === "ADMIN" || normalized === "APPROVER";
}

export function canSendVendorReport(role?: string | null): boolean {
  const normalized = String(role || "").trim().toUpperCase();
  return normalized === "STAFF" || normalized === "APPROVER" || normalized === "ADMIN";
}

export function canRetryVendorReport(
  user: { id?: string | null; role?: string | null },
  report: { sentById?: string | null }
): boolean {
  if (canManageVendors(user.role)) {
    return true;
  }
  if (!report.sentById || !user.id) {
    return false;
  }
  return report.sentById === user.id;
}

export interface VendorContactInputPayload {
  docCode: string;
  email: string;
  ccEmails?: string[] | string;
  picName?: string | null;
}

export function validateAndNormalizeVendorPayload(body: unknown):
  | {
      ok: true;
      data: {
        name: string;
        aliases: string[];
        isActive: boolean;
        contacts: Array<{
          docCode: DocCode;
          email: string;
          ccEmails: string[];
          picName: string | null;
        }>;
      };
    }
  | { ok: false; error: string } {
  if (!body || typeof body !== "object") {
    return { ok: false, error: "Payload vendor tidak valid." };
  }
  const obj = body as Record<string, unknown>;
  const name = String(obj.name || "").trim();
  if (!name || name.length > 160) {
    return { ok: false, error: "Nama vendor wajib diisi (maksimal 160 karakter)." };
  }

  const rawAliases = Array.isArray(obj.aliases)
    ? obj.aliases.map((a) => String(a ?? "").trim())
    : typeof obj.aliases === "string"
      ? obj.aliases.split(/[\n,]+/).map((a) => a.trim())
      : [];

  const seenAliases = new Set<string>();
  const aliases: string[] = [];
  for (const a of rawAliases) {
    if (!a) continue;
    const key = a.toUpperCase();
    if (!seenAliases.has(key)) {
      seenAliases.add(key);
      aliases.push(a);
    }
  }

  const isActive = typeof obj.isActive === "boolean" ? obj.isActive : true;

  const rawContacts = Array.isArray(obj.contacts)
    ? (obj.contacts as VendorContactInputPayload[])
    : [];
  const contacts: Array<{
    docCode: DocCode;
    email: string;
    ccEmails: string[];
    picName: string | null;
  }> = [];
  const seenDocCodes = new Set<string>();

  for (const contact of rawContacts) {
    if (!contact || typeof contact !== "object") continue;
    const docCode = String(contact.docCode || "").trim().toUpperCase();
    if (!(DOC_CODES as readonly string[]).includes(docCode)) {
      return { ok: false, error: `docCode "${docCode}" tidak valid (harus INVOICE, PL, atau BL).` };
    }
    const email = normalizeEmail(String(contact.email || ""));
    if (!email) {
      continue;
    }
    if (!isValidEmail(email)) {
      return { ok: false, error: `Format email untuk ${docCode} tidak valid: "${contact.email}".` };
    }
    if (seenDocCodes.has(docCode)) {
      return { ok: false, error: `Kontak untuk ${docCode} tidak boleh duplikat.` };
    }
    seenDocCodes.add(docCode);

    const parsedCc = parseEmailList(contact.ccEmails ?? []);
    if (parsedCc.invalid.length > 0) {
      return {
        ok: false,
        error: `Format email CC untuk ${docCode} tidak valid: ${parsedCc.invalid.join(", ")}.`,
      };
    }

    const picNameRaw = String(contact.picName || "").trim();
    contacts.push({
      docCode: docCode as DocCode,
      email,
      ccEmails: parsedCc.emails,
      picName: picNameRaw ? picNameRaw.slice(0, 120) : null,
    });
  }

  return {
    ok: true,
    data: {
      name,
      aliases,
      isActive,
      contacts,
    },
  };
}
