import { NextResponse } from "next/server";
import { db } from "~/server/db";
import { auth } from "~/server/auth";
import { createBatchLog } from "~/server/logger";
import {
  handleSubmitVendorReport,
  type VendorReportDbClient,
  type VendorReportRequestBody,
} from "~/lib/vendorReportService";

export const dynamic = "force-dynamic";

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await auth();
    const { id: batchId } = await params;

    let body: VendorReportRequestBody;
    try {
      body = (await req.json()) as VendorReportRequestBody;
    } catch {
      return NextResponse.json({ error: "Payload JSON tidak valid." }, { status: 400 });
    }

    const actor = session?.user
      ? {
          id: session.user.id || "",
          name: session.user.name || session.user.email || "Operator",
          role: session.user.role || "STAFF",
        }
      : null;

    const result = await handleSubmitVendorReport({
      db: db as unknown as VendorReportDbClient,
      actor,
      batchId,
      body,
      createBatchLogFn: createBatchLog,
    });

    return NextResponse.json(result.body, { status: result.status });
  } catch (error: unknown) {
    console.error("[POST /api/batches/[id]/report-vendor] error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Gagal memproses report vendor." },
      { status: 500 }
    );
  }
}
