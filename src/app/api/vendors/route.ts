import { NextResponse } from "next/server";
import { db } from "~/server/db";
import { auth } from "~/server/auth";
import { logSystemAudit } from "~/server/auditLogger";
import {
  canManageVendors,
  validateAndNormalizeVendorPayload,
} from "~/lib/vendorReportConstants";

export const dynamic = "force-dynamic";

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
