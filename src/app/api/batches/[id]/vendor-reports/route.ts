import { NextResponse } from "next/server";
import { db } from "~/server/db";
import { auth } from "~/server/auth";
import {
  resolveReportTarget,
  type VendorReportDbClient,
} from "~/lib/vendorReportService";
import {
  extractDocNumberFromIsi,
  extractFileMetaFromIsi,
  extractVendorOcrSourceText,
  getOcrFieldForDocCode,
} from "~/lib/vendorMatching";
import { normalizeDocCode } from "~/lib/vendorReportConstants";

export const dynamic = "force-dynamic";

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id: batchId } = await params;
    const { searchParams } = new URL(req.url);
    const detailIdRaw = searchParams.get("detailId");
    const resolveFlag = searchParams.get("resolve") === "1";
    const manualVendorId = searchParams.get("manualVendorId");

    let detailId: number | null = null;
    if (detailIdRaw) {
      if (!/^\d+$/.test(detailIdRaw)) {
        return NextResponse.json({ error: "detailId tidak valid." }, { status: 400 });
      }
      detailId = Number(detailIdRaw);
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const reports = await (db as any).vendorReport.findMany({
      where: {
        batchId,
        ...(detailId ? { detailId } : {}),
      },
      include: {
        vendor: {
          select: { id: true, name: true },
        },
      },
      orderBy: { createdAt: "desc" },
    });

    let resolution: Record<string, unknown> | null = null;
    if (resolveFlag && detailId) {
      const dbClient = db as unknown as VendorReportDbClient;
      const target = await resolveReportTarget({
        db: dbClient,
        batchId,
        detailId,
        manualVendorId,
      });

      if (target.ok === true) {
        resolution = {
          status: "ready",
          docCode: target.docCode,
          docNumber: target.docNumber,
          attachmentFileName: target.attachment.fileName,
          ocrFieldName: target.ocrFieldName,
          ocrFieldValue: target.ocrFieldValue,
          vendor: target.vendor,
          contact: target.contact,
        };
      } else {
        const failedTarget = target as {
          ok: false;
          code: string;
          error: string;
          extra?: Record<string, unknown>;
        };
        const detail = await dbClient.detailBatch.findUnique({ where: { id: detailId } });
        const docCode = detail ? normalizeDocCode(detail.fileType) : null;
        const fileMeta = detail ? extractFileMetaFromIsi(detail.isi) : { fileUrl: null, originalFileName: null };
        resolution = {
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
    }

    return NextResponse.json({
      success: true,
      reports,
      ...(resolution ? { resolution } : {}),
    });
  } catch (error: unknown) {
    console.error("[GET /api/batches/[id]/vendor-reports] error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Gagal memuat riwayat report vendor." },
      { status: 500 }
    );
  }
}
