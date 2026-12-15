import fs from "fs";
import path from "path";

const BATCH_ID_REGEX = /^[a-zA-Z0-9_-]{1,64}$/;

export function getUploadsRoot(baseDir?: string): string {
  return path.resolve(baseDir || process.cwd(), "public", "uploads");
}

/**
 * Verifies targetPath is strictly inside parentDir (not equal to parentDir, no '..' escape).
 * Also checks realpathSync when both paths exist on disk to prevent symlink escapes.
 */
export function isPathStrictlyInsideDir(targetPath: string, parentDir: string): boolean {
  if (!targetPath || !parentDir || targetPath.includes("\0") || parentDir.includes("\0")) {
    return false;
  }

  const resolvedParent = path.resolve(parentDir);
  const resolvedTarget = path.resolve(targetPath);
  const relative = path.relative(resolvedParent, resolvedTarget);

  if (
    !relative ||
    relative === "." ||
    relative === ".." ||
    relative.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relative)
  ) {
    return false;
  }

  try {
    if (fs.existsSync(resolvedParent) && fs.existsSync(resolvedTarget)) {
      const realParent = fs.realpathSync(resolvedParent);
      const realTarget = fs.realpathSync(resolvedTarget);
      const realRel = path.relative(realParent, realTarget);
      if (
        !realRel ||
        realRel === "." ||
        realRel === ".." ||
        realRel.startsWith(`..${path.sep}`) ||
        path.isAbsolute(realRel)
      ) {
        return false;
      }
    }
  } catch {
    return false;
  }

  return true;
}

export type AttachmentResolution =
  | {
      ok: true;
      absolutePath: string;
      fileName: string;
      batchDir: string;
    }
  | {
      ok: false;
      code: "invalid_batch_id" | "missing_file_path" | "path_outside_batch_dir" | "file_not_found";
      error: string;
    };

/**
 * Resolves the attachment path strictly inside `public/uploads/<batchId>/`.
 * Never trusts client input — derives path from DB DetailBatch record or saved snapshot.
 */
export function resolveBatchAttachmentPath(params: {
  batchId: string;
  fileUrl?: string | null;
  storedAbsolutePath?: string | null;
  fallbackFileName?: string | null;
  baseDir?: string;
}): AttachmentResolution {
  const batchId = String(params.batchId || "").trim();
  if (!batchId || !BATCH_ID_REGEX.test(batchId)) {
    return {
      ok: false,
      code: "invalid_batch_id",
      error: "Format Batch ID tidak valid.",
    };
  }

  const uploadsRoot = getUploadsRoot(params.baseDir);
  const batchDir = path.resolve(uploadsRoot, batchId);

  if (!isPathStrictlyInsideDir(batchDir, uploadsRoot)) {
    return {
      ok: false,
      code: "path_outside_batch_dir",
      error: "Direktori batch berada di luar root uploads.",
    };
  }

  let candidatePath: string | null = null;

  if (params.storedAbsolutePath) {
    const rawStored = String(params.storedAbsolutePath).trim();
    if (rawStored.includes("\0")) {
      return {
        ok: false,
        code: "path_outside_batch_dir",
        error: "Path lampiran tidak valid.",
      };
    }
    candidatePath = path.resolve(rawStored);
  } else if (params.fileUrl) {
    const rawUrl = String(params.fileUrl).trim();
    if (!rawUrl || rawUrl.includes("\0")) {
      return {
        ok: false,
        code: "path_outside_batch_dir",
        error: "URL file lampiran tidak valid.",
      };
    }

    let decoded = rawUrl;
    try {
      decoded = decodeURIComponent(rawUrl);
    } catch {
      return {
        ok: false,
        code: "path_outside_batch_dir",
        error: "Encoding URL file lampiran tidak valid.",
      };
    }

    const normalizedUrl = decoded.replace(/\\/g, "/");
    if (normalizedUrl.includes("..")) {
      return {
        ok: false,
        code: "path_outside_batch_dir",
        error: "Path traversal ('..') tidak diizinkan pada lampiran.",
      };
    }

    const expectedPrefix = `/uploads/${batchId}/`;
    const publicRoot = path.resolve(params.baseDir || process.cwd(), "public");
    if (!normalizedUrl.startsWith(expectedPrefix)) {
      return {
        ok: false,
        code: "path_outside_batch_dir",
        error: "File lampiran berada di luar folder batch yang sesuai.",
      };
    }

    const relFromPublic = normalizedUrl.replace(/^\/+/, "");
    candidatePath = path.resolve(publicRoot, relFromPublic);
  }

  if (!candidatePath) {
    return {
      ok: false,
      code: "missing_file_path",
      error: "Path file PDF dokumen tidak ditemukan pada record database.",
    };
  }

  if (!isPathStrictlyInsideDir(candidatePath, batchDir)) {
    return {
      ok: false,
      code: "path_outside_batch_dir",
      error: "File lampiran berada di luar direktori batch yang diizinkan.",
    };
  }

  try {
    if (!fs.existsSync(candidatePath) || !fs.statSync(candidatePath).isFile()) {
      return {
        ok: false,
        code: "file_not_found",
        error: "File PDF lampiran tidak ditemukan di server.",
      };
    }
  } catch {
    return {
      ok: false,
      code: "file_not_found",
      error: "Gagal mengakses file PDF lampiran di server.",
    };
  }

  const fallback = String(params.fallbackFileName || "").trim();
  const safeDisplayName =
    fallback && !fallback.includes("/") && !fallback.includes("\\") && !fallback.includes("..")
      ? fallback
      : path.basename(candidatePath);

  return {
    ok: true,
    absolutePath: candidatePath,
    fileName: safeDisplayName,
    batchDir,
  };
}
