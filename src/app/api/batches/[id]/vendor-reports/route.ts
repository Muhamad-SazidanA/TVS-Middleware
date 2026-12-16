import { NextResponse } from "next/server";
import { db } from "~/server/db";
import { auth } from "~/server/auth";
import {
  resolveStageVendorTargetSummary,
  type VendorReportDbClient,
} from "~/lib/vendorReportService";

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
    const detailIdsRaw = searchParams.get("detailIds");
    const resolveFlag = searchParams.get("resolve") === "1";
    const manualVendorId = searchParams.get("manualVendorId");

    let detailId: number | null = null;
    if (detailIdRaw) {
      if (!/^\d+$/.test(detailIdRaw)) {
        return NextResponse.json({ error: "detailId tidak valid." }, { status: 400 });
      }
      detailId = Number(detailIdRaw);
    }

    let detailIds: number[] = [];
    if (detailIdsRaw) {
      const parsed = detailIdsRaw
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      for (const p of parsed) {
        if (!/^\d+$/.test(p)) {
          return NextResponse.json({ error: "detailIds tidak valid." }, { status: 400 });
        }
        detailIds.push(Number(p));
      }
      detailIds = Array.from(new Set(detailIds)).slice(0, 6);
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

    const dbClient = db as unknown as VendorReportDbClient;
    let resolution: Record<string, unknown> | null = null;
    let resolutions: Record<number, Record<string, unknown>> | null = null;

    if (resolveFlag && detailId) {
      resolution = await resolveStageVendorTargetSummary({
        db: dbClient,
        batchId,
        detailId,
        manualVendorId,
      });
    }

    if (resolveFlag && detailIds.length > 0) {
      resolutions = {};
      await Promise.all(
        detailIds.map(async (id) => {
          resolutions![id] = await resolveStageVendorTargetSummary({
            db: dbClient,
            batchId,
            detailId: id,
            manualVendorId,
          });
        })
      );
      if (!resolution && detailIds[0] && resolutions[detailIds[0]]) {
        resolution = resolutions[detailIds[0]]!;
      }
    }

    return NextResponse.json({
      success: true,
      reports,
      ...(resolution ? { resolution } : {}),
      ...(resolutions ? { resolutions } : {}),
    });
  } catch (error: unknown) {
    console.error("[GET /api/batches/[id]/vendor-reports] error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Gagal memuat riwayat report vendor." },
      { status: 500 }
    );
  }
}
