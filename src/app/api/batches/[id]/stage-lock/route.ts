import { NextResponse } from "next/server";
import { db } from "~/server/db";
import { auth } from "~/server/auth";
import { loadServerEquivalencyGroups } from "~/server/equivalencyLoader";
import { loadServerWorkflowSteps } from "~/server/workflowLoader";
import {
  adaptBatchToModel,
  buildStage1ComparisonRows,
  buildStage1TableRows,
} from "~/app/matching/_components/detailAdapter";
import { STAGE1_FIELD_DEFS, STAGE1_TABLE_DEFS, type Stage1DocCode } from "~/utils/stage1Config";
import {
  buildPersistedStage1LockPayload,
  parseStage1SnapshotRecord,
  resolveStage1Kuncian,
} from "~/utils/stageLocks";
import { getBatchMutationLock } from "~/server/batchGuards";
import { logSystemAudit } from "~/server/auditLogger";

export const dynamic = "force-dynamic";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: batchId } = await params;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const batch = await (db as any).batch.findUnique({
      where: { id: batchId },
      include: {
        details: true,
        stageSnapshots: true,
        actionLogs: { orderBy: { createdAt: "asc" } },
      },
    });
    if (!batch) {
      return NextResponse.json({ error: "Batch tidak ditemukan." }, { status: 404 });
    }

    const [serverGroups, serverDataActions] = await Promise.all([
      loadServerEquivalencyGroups(),
      loadServerWorkflowSteps(),
    ]);
    const model = adaptBatchToModel(batch, serverDataActions);
    const stage1Rows = [
      ...buildStage1ComparisonRows(model, serverGroups, serverDataActions),
      ...buildStage1TableRows(model, serverGroups, serverDataActions),
    ];
    const kuncian = resolveStage1Kuncian(stage1Rows, batch.stageSnapshots);

    return NextResponse.json({
      success: true,
      kuncian,
      stageSnapshots: batch.stageSnapshots || [],
    });
  } catch (error: unknown) {
    console.error("GET stage-lock error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Internal Server Error" },
      { status: 500 }
    );
  }
}

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: batchId } = await params;
    const lockCheck = await getBatchMutationLock(batchId);
    if (lockCheck.blocked) {
      return NextResponse.json({ error: lockCheck.error }, { status: lockCheck.httpStatus });
    }

    const body = await req.json();
    const {
      stage = "STAGE_1",
      action,
      fieldName,
      sourceDoc,
    } = body as {
      stage?: string;
      action?: string;
      fieldName?: string;
      sourceDoc?: Stage1DocCode;
    };

    if (String(stage).toUpperCase() !== "STAGE_1") {
      return NextResponse.json(
        { error: "Saat ini hanya Stage 1 yang aktif untuk Data Kuncian." },
        { status: 400 }
      );
    }

    if (action !== "set_source" && action !== "reset_source") {
      return NextResponse.json(
        { error: 'Action tidak valid (gunakan "set_source" atau "reset_source").' },
        { status: 400 }
      );
    }

    const fieldDef = STAGE1_FIELD_DEFS.find((d) => d.fieldName === fieldName);
    const tableDef = !fieldDef
      ? STAGE1_TABLE_DEFS.find((t) => t.lockFieldName === fieldName)
      : undefined;
    const def = fieldDef
      ? { fieldName: fieldDef.fieldName, label: fieldDef.label, docs: fieldDef.docs }
      : tableDef
      ? { fieldName: tableDef.lockFieldName, label: `Table: ${tableDef.label}`, docs: tableDef.docs }
      : undefined;
    if (!def) {
      return NextResponse.json(
        { error: `Field "${fieldName || "-"}" tidak terdaftar di Stage 1.` },
        { status: 400 }
      );
    }

    if (action === "set_source") {
      if (!sourceDoc || !def.docs.includes(sourceDoc)) {
        return NextResponse.json(
          {
            error: `Dokumen "${sourceDoc || "-"}" tidak berlaku untuk field ${def.fieldName}.`,
          },
          { status: 400 }
        );
      }
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const batch = await (db as any).batch.findUnique({
      where: { id: batchId },
      include: {
        details: true,
        stageSnapshots: true,
        actionLogs: { orderBy: { createdAt: "asc" } },
      },
    });
    if (!batch) {
      return NextResponse.json({ error: "Batch tidak ditemukan." }, { status: 404 });
    }

    const session = await auth();
    const actorName = session?.user?.name || session?.user?.email || "Operator";

    const { record: prevRecord, payload: prevPayload } = parseStage1SnapshotRecord(
      batch.stageSnapshots
    );
    const nextOverrides: Record<string, Stage1DocCode> = {
      ...prevPayload.sourceOverrides,
    };
    const prevSource = nextOverrides[def.fieldName] || "Prioritas Otomatis";

    if (action === "set_source" && sourceDoc) {
      nextOverrides[def.fieldName] = sourceDoc;
    } else {
      delete nextOverrides[def.fieldName];
    }

    const [serverGroups, serverDataActions] = await Promise.all([
      loadServerEquivalencyGroups(),
      loadServerWorkflowSteps(),
    ]);
    const model = adaptBatchToModel(batch, serverDataActions);
    const stage1Rows = [
      ...buildStage1ComparisonRows(model, serverGroups, serverDataActions),
      ...buildStage1TableRows(model, serverGroups, serverDataActions),
    ];
    const nextPayload = buildPersistedStage1LockPayload(stage1Rows, nextOverrides);

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const savedSnapshot = await (db as any).stageSnapshot.upsert({
      where: {
        batchId_stage: {
          batchId,
          stage: "STAGE_1",
        },
      },
      create: {
        batchId,
        stage: "STAGE_1",
        status: "DRAFT",
        lockedData: JSON.stringify(nextPayload),
        version: 1,
      },
      update: {
        status: prevRecord?.status === "LOCKED" ? "LOCKED" : "DRAFT",
        lockedData: JSON.stringify(nextPayload),
      },
    });

    const nextSourceLabel =
      action === "set_source" && sourceDoc ? sourceDoc : "Prioritas Otomatis";

    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await (db as any).actionLog.create({
        data: {
          batchId,
          docType: nextSourceLabel,
          docNumber: batchId,
          fieldName: def.fieldName,
          oldValue: prevSource,
          newValue: nextSourceLabel,
          notes: `[Patokan Kuncian] Sumber Kuncian Stage 1 "${def.label}" diatur ke ${nextSourceLabel} oleh ${actorName}`,
          actionBy: actorName,
        },
      });
    } catch (alErr) {
      console.warn("Failed recording stage-lock actionLog:", alErr);
    }

    await logSystemAudit({
      action: "UPDATE",
      category: "BATCH_DATA",
      title: `Patokan Kuncian Stage 1: ${def.fieldName}`,
      details: `${actorName} mengatur patokan Kuncian Stage 1 untuk "${def.fieldName}" menjadi ${nextSourceLabel} (Batch #${batchId}).`,
      metadata: {
        batchId,
        stage: "STAGE_1",
        fieldName: def.fieldName,
        sourceDoc: nextSourceLabel,
      },
      userName: actorName,
      userEmail: session?.user?.email || undefined,
      userId: session?.user?.id || undefined,
    }).catch((err) => console.warn("[Audit] Failed stage-lock audit:", err));

    const kuncian = resolveStage1Kuncian(stage1Rows, [savedSnapshot]);

    return NextResponse.json({
      success: true,
      message: `Patokan Kuncian Stage 1 untuk ${def.label} diperbarui (${nextSourceLabel}).`,
      kuncian,
      stageSnapshots: [savedSnapshot],
    });
  } catch (error: unknown) {
    console.error("POST stage-lock error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Internal Server Error" },
      { status: 500 }
    );
  }
}
