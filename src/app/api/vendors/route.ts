import { NextResponse } from "next/server";
import { db } from "~/server/db";
import { auth } from "~/server/auth";
import { logSystemAudit } from "~/server/auditLogger";
import {
  DOC_CODES,
  canManageVendors,
  isValidEmail,
  normalizeEmail,
  parseEmailList,
  type DocCode,
} from "~/lib/vendorReportConstants";

export const dynamic = "force-dynamic";

interface VendorContactPayload {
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

  const rawContacts = Array.isArray(obj.contacts) ? (obj.contacts as VendorContactPayload[]) : [];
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
      // Allow omitted empty row in UI arrays without failing; skip blank email rows.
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

export async function GET(req: Request) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const activeOnly = searchParams.get("activeOnly") === "true";

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const vendors = await (db as any).vendor.findMany({
      where: activeOnly ? { isActive: true } : undefined,
      include: {
        contacts: {
          orderBy: { docCode: "asc" },
        },
      },
      orderBy: [{ isActive: "desc" }, { name: "asc" }],
    });

    return NextResponse.json({ success: true, vendors });
  } catch (error: unknown) {
    console.error("[GET /api/vendors] error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Gagal memuat data vendor." },
      { status: 500 }
    );
  }
}

export async function POST(req: Request) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (!canManageVendors(session.user.role)) {
      return NextResponse.json(
        { error: "Akses ditolak: hanya role ADMIN atau APPROVER yang dapat mengelola Vendor Master." },
        { status: 403 }
      );
    }

    const body = await req.json();
    const validated = validateAndNormalizeVendorPayload(body);
    if (validated.ok === false) {
      return NextResponse.json({ error: validated.error }, { status: 400 });
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const created = await (db as any).vendor.create({
      data: {
        name: validated.data.name,
        aliases: validated.data.aliases,
        isActive: validated.data.isActive,
        contacts: {
          create: validated.data.contacts.map((c) => ({
            docCode: c.docCode,
            email: c.email,
            ccEmails: c.ccEmails,
            picName: c.picName,
          })),
        },
      },
      include: {
        contacts: { orderBy: { docCode: "asc" } },
      },
    });

    await logSystemAudit({
      action: "CREATE",
      category: "VENDOR_MASTER",
      title: `Tambah Vendor: ${created.name}`,
      details: `Aliases: ${created.aliases.join(", ") || "-"} | Contacts: ${created.contacts.map((c: { docCode: string; email: string }) => `${c.docCode}=${c.email}`).join(", ") || "-"}`,
    });

    return NextResponse.json({ success: true, vendor: created }, { status: 201 });
  } catch (error: unknown) {
    console.error("[POST /api/vendors] error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Gagal menyimpan vendor baru." },
      { status: 500 }
    );
  }
}
