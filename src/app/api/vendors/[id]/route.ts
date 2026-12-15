import { NextResponse } from "next/server";
import { db } from "~/server/db";
import { auth } from "~/server/auth";
import { logSystemAudit } from "~/server/auditLogger";
import { canManageVendors } from "~/lib/vendorReportConstants";
import { validateAndNormalizeVendorPayload } from "../route";

export const dynamic = "force-dynamic";

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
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

    const { id } = await params;
    if (!id) {
      return NextResponse.json({ error: "Vendor ID wajib diisi." }, { status: 400 });
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const existing = await (db as any).vendor.findUnique({
      where: { id },
      include: { contacts: true },
    });
    if (!existing) {
      return NextResponse.json({ error: "Vendor tidak ditemukan." }, { status: 404 });
    }

    const body = await req.json();
    const validated = validateAndNormalizeVendorPayload(body);
    if (validated.ok === false) {
      return NextResponse.json({ error: validated.error }, { status: 400 });
    }

    const nextDocCodes = validated.data.contacts.map((c) => c.docCode);

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const updated = await (db as any).$transaction(async (tx: any) => {
      await tx.vendorContact.deleteMany({
        where: {
          vendorId: id,
          ...(nextDocCodes.length > 0 ? { docCode: { notIn: nextDocCodes } } : {}),
        },
      });

      for (const c of validated.data.contacts) {
        await tx.vendorContact.upsert({
          where: {
            vendorId_docCode: {
              vendorId: id,
              docCode: c.docCode,
            },
          },
          update: {
            email: c.email,
            ccEmails: c.ccEmails,
            picName: c.picName,
          },
          create: {
            vendorId: id,
            docCode: c.docCode,
            email: c.email,
            ccEmails: c.ccEmails,
            picName: c.picName,
          },
        });
      }

      return tx.vendor.update({
        where: { id },
        data: {
          name: validated.data.name,
          aliases: validated.data.aliases,
          isActive: validated.data.isActive,
        },
        include: {
          contacts: { orderBy: { docCode: "asc" } },
        },
      });
    });

    await logSystemAudit({
      action: "UPDATE",
      category: "VENDOR_MASTER",
      title: `Update Vendor: ${updated.name}`,
      details: `Active: ${updated.isActive} | Aliases: ${updated.aliases.join(", ") || "-"}`,
    });

    return NextResponse.json({ success: true, vendor: updated });
  } catch (error: unknown) {
    console.error("[PATCH /api/vendors/[id]] error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Gagal memperbarui vendor." },
      { status: 500 }
    );
  }
}

export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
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

    const { id } = await params;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const existing = await (db as any).vendor.findUnique({ where: { id } });
    if (!existing) {
      return NextResponse.json({ error: "Vendor tidak ditemukan." }, { status: 404 });
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (db as any).vendor.delete({ where: { id } });

    await logSystemAudit({
      action: "DELETE",
      category: "VENDOR_MASTER",
      title: `Hapus Vendor: ${existing.name}`,
      details: `Vendor ID ${id} dihapus dari master data.`,
    });

    return NextResponse.json({ success: true });
  } catch (error: unknown) {
    console.error("[DELETE /api/vendors/[id]] error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Gagal menghapus vendor." },
      { status: 500 }
    );
  }
}
