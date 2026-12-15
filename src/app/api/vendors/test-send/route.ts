import { NextResponse } from "next/server";
import { auth } from "~/server/auth";
import { logSystemAudit } from "~/server/auditLogger";
import { canManageVendors } from "~/lib/vendorReportConstants";
import { getSmtpConfigFromEnv, sendMail } from "~/lib/mailer";

export const dynamic = "force-dynamic";

export async function POST() {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (!canManageVendors(session.user.role)) {
      return NextResponse.json(
        { error: "Akses ditolak: hanya role ADMIN atau APPROVER yang dapat mengirim Test Email." },
        { status: 403 }
      );
    }

    let config;
    try {
      config = getSmtpConfigFromEnv();
    } catch (err: unknown) {
      return NextResponse.json(
        { error: err instanceof Error ? err.message : "Konfigurasi SMTP belum lengkap." },
        { status: 400 }
      );
    }

    if (!config.overrideTo) {
      return NextResponse.json(
        {
          error:
            "Test Send diblokir demi keamanan: variabel environment EMAIL_OVERRIDE_TO harus diisi terlebih dahulu agar test email hanya dikirim ke alamat dev/testing.",
        },
        { status: 400 }
      );
    }

    const actor = session.user.name || session.user.email || "Admin";
    const result = await sendMail({
      to: config.overrideTo,
      subject: "[DocMatch] Test Email Konfigurasi Vendor & SMTP",
      text: `Halo,\n\nIni adalah email uji coba dari DocMatch (Manage System -> Vendor & Email) yang dipicu oleh ${actor}.\nTujuan override dev: ${config.overrideTo}\n\nJika email ini diterima, konfigurasi SMTP Anda sudah aktif.`,
      html: `<p>Halo,</p><p>Ini adalah email uji coba dari <strong>DocMatch (Manage System &rarr; Vendor &amp; Email)</strong> yang dipicu oleh <strong>${actor}</strong>.</p><p>Tujuan override dev: <code>${config.overrideTo}</code></p><p>Jika email ini diterima, konfigurasi SMTP Anda sudah aktif.</p>`,
    });

    await logSystemAudit({
      action: "CREATE",
      category: "SYSTEM_SETTING",
      title: "Test Send SMTP Vendor",
      details: `Email uji dikirim ke EMAIL_OVERRIDE_TO (${result.effectiveTo.join(", ")}) oleh ${actor}.`,
    });

    return NextResponse.json({
      success: true,
      message: `Email uji berhasil dikirim ke ${result.effectiveTo.join(", ")}.`,
      recipient: result.effectiveTo[0],
      messageId: result.messageId,
    });
  } catch (error: unknown) {
    console.error("[POST /api/vendors/test-send] error:", error);
    return NextResponse.json(
      {
        error: error instanceof Error ? `Gagal mengirim test email: ${error.message}` : "Gagal mengirim test email.",
      },
      { status: 502 }
    );
  }
}
