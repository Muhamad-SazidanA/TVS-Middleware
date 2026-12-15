import { NextResponse } from "next/server";
import { db } from "~/server/db";
import { auth } from "~/server/auth";
import { createBatchLog } from "~/server/logger";
import {
  handleRetryVendorReport,
  type VendorReportDbClient,
} from "~/lib/vendorReportService";

export const dynamic = "force-dynamic";

export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await auth();
    const { id: reportId } = await params;

    const actor = session?.user
      ? {
          id: session.user.id || "",
          name: session.user.name || session.user.email || "Operator",
          role: session.user.role || "STAFF",
        }
      : null;

    const result = await handleRetryVendorReport({
      db: db as unknown as VendorReportDbClient,
      actor,
      reportId,
      createBatchLogFn: createBatchLog,
    });

    return NextResponse.json(result.body, { status: result.status });
  } catch (error: unknown) {
    console.error("[POST /api/vendor-reports/[id]/retry] error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Gagal mengirim ulang report vendor." },
      { status: 500 }
    );
  }
}
