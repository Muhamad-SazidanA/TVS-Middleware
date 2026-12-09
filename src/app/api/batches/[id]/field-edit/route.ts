import { NextResponse } from "next/server";
import { db } from "~/server/db";
import { auth } from "~/server/auth";
import { createBatchLog } from "~/server/logger";
import { evaluateBatchComparison } from "~/app/matching/_components/detailAdapter";
import { loadServerEquivalencyGroups } from "~/server/equivalencyLoader";
import { loadServerWorkflowSteps } from "~/server/workflowLoader";
import { logSystemAudit } from "~/server/auditLogger";
import { FIELD_SYNONYMS } from "~/utils/documentRegistry";
import { getBatchMutationLock } from "~/server/batchGuards";

export const dynamic = "force-dynamic";

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: batchId } = await params;
    const body = await req.json();
    const { detailId, fieldName, newValue, oldValue, tableIndex, targetLevel } = body as {
      detailId?: number;
      fieldName?: string;
      newValue?: string;
      oldValue?: string;
      tableIndex?: number;
      targetLevel?: "field" | "table" | "table_cell";
    };

    if (!batchId || !detailId || !fieldName) {
      return NextResponse.json(
        { error: "Parameter batchId, detailId, dan fieldName wajib diisi." },
        { status: 400 }
      );
    }

    const lockCheck = await getBatchMutationLock(batchId);
    if (lockCheck.blocked) {
      return NextResponse.json({ error: lockCheck.error }, { status: lockCheck.httpStatus });
    }

    // 1. Fetch detailBatch
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const detail = await (db as any).detailBatch.findUnique({
      where: { id: Number(detailId) },
    });

    if (!detail || detail.batchId !== batchId) {
      return NextResponse.json(
        { error: "Dokumen detail tidak ditemukan dalam batch ini." },
        { status: 404 }
      );
    }

    // 2. Parse current isi
    let isiObj: {
      fields: Record<string, string>;
      table: Array<Record<string, string>>;
      manualEdits?: Record<string, { oldValue: string; newValue: string; editedAt: string; editedBy?: string }>;
      manualEditHistory?: Array<{
        fieldName: string;
        docType?: string;
        oldValue: string;
        newValue: string;
        editedAt: string;
        editedBy?: string;
      }>;
      dataActionOriginals?: Record<string, { rawValue: string; actionValue: string }>;
      [key: string]: unknown;
    } = { fields: {}, table: [] };

    try {
      if (detail.isi) {
        isiObj = typeof detail.isi === "string" ? JSON.parse(detail.isi) : detail.isi;
      }
    } catch {
      isiObj = { fields: {}, table: [] };
    }

    if (!isiObj.fields || typeof isiObj.fields !== "object") {
      isiObj.fields = {};
    }
    if (!Array.isArray(isiObj.table)) {
      isiObj.table = [];
    }
    if (!isiObj.manualEdits || typeof isiObj.manualEdits !== "object") {
      isiObj.manualEdits = {};
    }
    if (!Array.isArray(isiObj.manualEditHistory)) {
      isiObj.manualEditHistory = [];
    }
    if (!isiObj.dataActionOriginals || typeof isiObj.dataActionOriginals !== "object") {
      isiObj.dataActionOriginals = {};
    }

    const cleanNewVal = String(newValue ?? "").trim();
    const cleanOldVal = String(oldValue ?? "").trim();

    // Synonym map for cross-document / cross-field consistency
    const normKey = fieldName.toLowerCase().replace(/[^a-z0-9]/g, "");
    const synonymMap: Record<string, string[]> = {
      identitaspenjual: ["identitaspenjual", "namapenjual", "identitassupplier", "supplier", "exporter", "seller", "shipper"],
      namapenjual: ["identitaspenjual", "namapenjual", "identitassupplier", "supplier", "exporter", "seller", "shipper"],
      identitassupplier: ["identitaspenjual", "namapenjual", "identitassupplier", "supplier", "exporter", "seller", "shipper"],
      identitaspembeli: ["identitaspembeli", "namaimportir", "importir", "buyer", "consignee", "soldto", "customer", "pemilikbarang"],
      namaimportir: ["identitaspembeli", "namaimportir", "importir", "buyer", "consignee", "pemilikbarang"],
      pemilikbarang: ["identitaspembeli", "namaimportir", "importir", "buyer", "consignee", "pemilikbarang"],
      deskripsibarang: ["deskripsibarang", "uraianbarang", "description", "descriptionofgoods", "itemdescription"],
      uraianbarang: ["deskripsibarang", "uraianbarang", "description", "descriptionofgoods", "itemdescription"],
      spesifikasigrade: ["spesifikasigrade", "grade", "specification", "spesifikasi", "spekmaterial", "standard", "steelgrade"],
      spesifikasi: ["spesifikasigrade", "grade", "specification", "spesifikasi", "spekmaterial", "standard", "steelgrade"],
      spekmaterial: ["spesifikasigrade", "grade", "specification", "spesifikasi", "spekmaterial", "standard", "steelgrade"],
      ukuranbarang: ["ukuranbarang", "size", "dimension", "dimensions", "ukuran", "thickness", "ukurandimensi"],
      ukurandimensi: ["ukuranbarang", "size", "dimension", "dimensions", "ukuran", "thickness", "ukurandimensi"],
      jumlahcoil: ["jumlahcoil", "jumlahcoiltable", "jumlahcoilitem", "totalcoils", "coils", "qtycoil", "jumlah", "qty", "totalpackages", "jumlahkemasan", "jumlahsatuanbarang", "jumlahsatuanpackage"],
      jumlahcoiltable: ["jumlahcoil", "jumlahcoiltable", "jumlahcoilitem", "totalcoils", "coils", "qtycoil", "jumlah", "qty"],
      totalcoils: ["jumlahcoil", "jumlahcoiltable", "jumlahcoilitem", "totalcoils", "coils", "qtycoil", "jumlah", "qty", "totalpackages", "jumlahkemasan"],
      jumlahpackage: ["jumlahcoil", "totalcoils", "jumlah", "qty", "totalpackages", "jumlahkemasan", "jumlahpackage"],
      beratkotor: ["beratkotor", "grossweight", "totalgrossweight", "gw"],
      grossweight: ["beratkotor", "grossweight", "totalgrossweight", "gw"],
      beratbersih: ["beratbersih", "netweight", "totalnetweight", "nw"],
      netweight: ["beratbersih", "netweight", "totalnetweight", "nw"],
      totalberat: ["totalberat", "totalweight", "totalnetweight", "totalgrossweight", "beratbersih", "beratkotor"],
      jumlahberatmaterial: ["jumlahberatmaterial", "totalweight", "weight", "netweight", "totalnetweight", "beratbersih"],
      nilaitotalinvoice: ["nilaitotalinvoice", "total", "nilaitotal", "totalamount", "invoicetotal", "nilai", "nilaipabean"],
      nilaibarang: ["nilaibarang", "totalprice", "amount", "lineamount"],
      nilaipabean: ["nilaipabean", "nilaitotalinvoice", "total", "nilaitotal", "nilai"],
      postarif: ["postarif", "hscode", "hsnumber", "tariffcode", "tarifpos"],
      hscode: ["postarif", "hscode", "hsnumber", "tariffcode", "tarifpos"],
      hargasatuan: ["hargasatuan", "unitprice", "price", "rate"],
      nosc: ["nosc", "noscorderno", "scno", "salescontract"],
      ponumber: ["ponumber", "pono", "orderno"],
      namakomoditi: ["namakomoditi", "commodity", "comodity"],
      noinvoice: ["noinvoice", "invoicenumber", "nomorinvoice", "invnumber"],
      invoicenumber: ["noinvoice", "invoicenumber", "nomorinvoice", "invnumber"],
      tanggalinvoice: ["tanggalinvoice", "invoicedate"],
      invoicedate: ["tanggalinvoice", "invoicedate"],
      nobl: ["nobl", "nohousebl", "housebl", "nomasterbl", "masterbl", "blnumber"],
      tanggalbl: ["tanggalbl", "housebldate", "masterbldate", "dateofissue", "bldate"],
      noreferensi: ["noreferensi", "referenceno", "certificateno", "electroniccertificateoforigineco", "eco"],
      pelabuhanmuat: ["pelabuhanmuat", "pelabuhanasal", "portofloading"],
      pelabuhantujuan: ["pelabuhantujuan", "destination", "portofdischarge", "pelabuhanbongkar"],
      moda: ["moda", "shippedper", "vessel", "vesselname", "namakapal", "namasaranapengangkutan", "namavessel"],
      identitaspengirim: ["identitaspengirim", "namapengirim", "shipper", "pengirim", "exporter", "shippingmarks", "identitaspenjual", "namapenjual"],
      namapengirim: ["identitaspengirim", "namapengirim", "shipper", "pengirim", "exporter", "shippingmarks"],
      shipper: ["identitaspengirim", "namapengirim", "shipper", "pengirim", "exporter", "shippingmarks"],
    };

    const synSet = new Set<string>(synonymMap[normKey] || [normKey]);
    for (const [sk, sArr] of Object.entries(FIELD_SYNONYMS)) {
      const normSk = sk.toLowerCase().replace(/[^a-z0-9]/g, "");
      const normSArr = sArr.map((s) => s.toLowerCase().replace(/[^a-z0-9]/g, ""));
      if (normSk === normKey || normSArr.includes(normKey)) {
        synSet.add(normSk);
        for (const s of normSArr) synSet.add(s);
      }
    }
    const synonyms = Array.from(synSet);

    const session = await auth();
    const actionByName = session?.user?.name || session?.user?.email || "Operator";
    const editedAtIso = new Date().toISOString();
    let logFieldName = fieldName;

    if (targetLevel === "table") {
      const normalizedLines = String(newValue ?? "")
        .replace(/\r/g, "")
        .split("\n");
      const colActionKey = `${fieldName}_action`;

      if (isiObj.table.length === 0) {
        const nonEmptyLines = normalizedLines.filter((l) => l.trim() !== "");
        isiObj.table = nonEmptyLines.map((line) => ({
          [colActionKey]: line,
        }));
      } else {
        for (let idx = 0; idx < isiObj.table.length; idx++) {
          const row = isiObj.table[idx];
          if (!row) continue;
          if (idx < normalizedLines.length) {
            row[colActionKey] = normalizedLines[idx]!;
          }
        }
        if (normalizedLines.length > isiObj.table.length) {
          for (let extra = isiObj.table.length; extra < normalizedLines.length; extra++) {
            const extraVal = normalizedLines[extra] ?? "";
            if (extraVal.trim() !== "") {
              isiObj.table.push({ [colActionKey]: extraVal });
            }
          }
        }
      }

      const lockFieldKey = `Table_${fieldName}`;
      logFieldName = lockFieldKey;
      const editEntry = {
        oldValue: cleanOldVal || "-",
        newValue: String(newValue ?? ""),
        editedAt: editedAtIso,
        editedBy: actionByName,
      };
      isiObj.manualEdits[lockFieldKey] = editEntry;
      isiObj.manualEditHistory.push({
        fieldName: lockFieldKey,
        docType: detail.fileType,
        ...editEntry,
      });
    } else if (targetLevel === "table_cell" && tableIndex !== undefined) {
      const idx = Number(tableIndex);
      const targetRow = Number.isInteger(idx) && idx >= 0 ? isiObj.table[idx] : undefined;
      if (!targetRow) {
        return NextResponse.json(
          { error: "Baris tabel tidak ditemukan untuk diedit." },
          { status: 400 }
        );
      }

      targetRow[`${fieldName}_manual`] = cleanNewVal;
      for (const [colKey] of Object.entries(targetRow)) {
        const cleanCol = colKey.toLowerCase().replace(/[^a-z0-9]/g, "");
        if (
          synonyms.includes(cleanCol) &&
          !colKey.endsWith("_action") &&
          !colKey.endsWith("_manual")
        ) {
          targetRow[`${colKey}_manual`] = cleanNewVal;
        }
      }

      logFieldName = `Table[${idx + 1}].${fieldName}`;
      const editEntry = {
        oldValue: cleanOldVal || "-",
        newValue: cleanNewVal,
        editedAt: editedAtIso,
        editedBy: actionByName,
      };
      isiObj.manualEdits[`TableRow_${idx}_${fieldName}`] = editEntry;
      isiObj.manualEditHistory.push({
        fieldName: logFieldName,
        docType: detail.fileType,
        ...editEntry,
      });
    } else {
      // Preserve pre-edit Data Action snapshot if a Data Action originally transformed this field
      const existingRaw = isiObj.fields[fieldName];
      const existingAction = isiObj.fields[`${fieldName}_action`];
      if (
        !isiObj.dataActionOriginals[fieldName] &&
        existingRaw !== undefined &&
        existingAction !== undefined &&
        String(existingRaw).trim() !== "" &&
        String(existingAction).trim() !== "" &&
        String(existingRaw).trim() !== String(existingAction).trim()
      ) {
        isiObj.dataActionOriginals[fieldName] = {
          rawValue: String(existingRaw).trim(),
          actionValue: String(existingAction).trim(),
        };
      }

      // Preserve original key if not set yet
      if (isiObj.fields[fieldName] === undefined && cleanOldVal && cleanOldVal !== "-") {
        isiObj.fields[fieldName] = cleanOldVal;
      }
      // Set user-modified data action field
      isiObj.fields[`${fieldName}_action`] = cleanNewVal;

      // Also update any existing fields matching synonyms
      for (const [fk] of Object.entries(isiObj.fields)) {
        const cleanFk = fk.toLowerCase().replace(/[^a-z0-9]/g, "");
        if (synonyms.includes(cleanFk) && !fk.endsWith("_action")) {
          isiObj.fields[`${fk}_action`] = cleanNewVal;
        }
      }

      // Update matching table cell ONLY when explicitly requested via tableIndex or legacy unspecified targetLevel
      const updateTableRow = (row: Record<string, string>) => {
        row[`${fieldName}_action`] = cleanNewVal;
        for (const [colKey] of Object.entries(row)) {
          const cleanCol = colKey.toLowerCase().replace(/[^a-z0-9]/g, "");
          if (synonyms.includes(cleanCol) && !colKey.endsWith("_action")) {
            row[`${colKey}_action`] = cleanNewVal;
          }
        }
      };

      if (tableIndex !== undefined && Number(tableIndex) >= 0 && isiObj.table[Number(tableIndex)]) {
        const row = isiObj.table[Number(tableIndex)];
        if (row) updateTableRow(row);
      } else if (targetLevel !== "field" && isiObj.table.length > 0) {
        const firstRow = isiObj.table[0];
        if (firstRow) updateTableRow(firstRow);
      }

      // Record manual edit metadata & full chronological history
      const editEntry = {
        oldValue: cleanOldVal || "-",
        newValue: cleanNewVal,
        editedAt: editedAtIso,
        editedBy: actionByName,
      };
      isiObj.manualEdits[fieldName] = editEntry;
      for (const syn of synonyms) {
        isiObj.manualEdits[syn] = editEntry;
      }
      isiObj.manualEditHistory.push({
        fieldName,
        docType: detail.fileType,
        ...editEntry,
      });
    }

    const updatedIsiStr = JSON.stringify(isiObj);

    // 3. Update detailBatch in DB
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const updatedDetail = await (db as any).detailBatch.update({
      where: { id: Number(detailId) },
      data: { isi: updatedIsiStr },
    });

    // 4. Create Audit Log in batch_logs

    await createBatchLog({
      batchId,
      step: "MANUAL_OVERRIDE",
      stepNumber: 7,
      level: "INFO",
      title: `Koreksi Manual: ${logFieldName} (${detail.fileType})`,
      message: `${actionByName} mengoreksi field "${logFieldName}" pada dokumen "${detail.fileType}" dari "${cleanOldVal || "-"}" menjadi "${targetLevel === "table" ? String(newValue ?? "") : cleanNewVal}".`,
      fileType: detail.fileType,
      fileName: detail.fileId,
      details: {
        field: logFieldName,
        oldValue: cleanOldVal || "-",
        newValue: targetLevel === "table" ? String(newValue ?? "") : cleanNewVal,
        editedAt: editedAtIso,
      },
    });

    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await (db as any).actionLog.create({
        data: {
          batchId,
          docType: detail.fileType,
          docNumber: detail.nomorAju || detail.nomorInvoice || batchId,
          fieldName: logFieldName,
          oldValue: cleanOldVal || "-",
          newValue: targetLevel === "table" ? String(newValue ?? "") : cleanNewVal,
          notes: `[Edit Nilai] Koreksi nilai manual oleh ${actionByName}`,
          actionBy: actionByName,
        },
      });
    } catch (alErr) {
      console.warn("Failed recording actionLog:", alErr);
    }

    await logSystemAudit({
      action: "OVERRIDE",
      category: "BATCH_DATA",
      title: `Koreksi Manual: ${fieldName} (${detail.fileType})`,
      details: `Field "${fieldName}" diubah dari "${cleanOldVal || "-"}" menjadi "${cleanNewVal}". Dokumen: ${detail.fileType} (Batch #${batchId})`,
      metadata: {
        batchId,
        detailId,
        fileType: detail.fileType,
        fieldName,
        oldValue: cleanOldVal || "-",
        newValue: cleanNewVal,
      },
      userName: actionByName,
      userEmail: session?.user?.email || undefined,
      userId: session?.user?.id || undefined,
    }).catch((err) => console.warn("[Audit] Failed to log field-edit override:", err));

    // 5. Re-evaluate overall batch matching status
    const [serverGroups, serverDataActions] = await Promise.all([
      loadServerEquivalencyGroups(),
      loadServerWorkflowSteps(),
    ]);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const allDetails = await (db as any).detailBatch.findMany({
      where: { batchId },
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const batchRecord = await (db as any).batch.findUnique({
      where: { id: batchId },
    });

    const evalResult = evaluateBatchComparison(
      {
        ...batchRecord,
        details: allDetails,
      },
      serverGroups,
      serverDataActions
    );

    const dbStatusStr =
      evalResult.status === "Matching"
        ? "MATCHING"
        : evalResult.status === "Mismatching"
        ? "MISMATCHING"
        : "PROSES";

    if (batchRecord && batchRecord.status !== dbStatusStr) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await (db as any).batch.update({
        where: { id: batchId },
        data: { status: dbStatusStr },
      });
    }

    return NextResponse.json({
      success: true,
      message: `Field "${fieldName}" berhasil diperbarui.`,
      updatedDetail,
      batchStatus: evalResult.status,
      docStatuses: evalResult.docStatuses,
    });
  } catch (error: unknown) {
    console.error("Error updating field:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Internal Server Error" },
      { status: 500 }
    );
  }
}

