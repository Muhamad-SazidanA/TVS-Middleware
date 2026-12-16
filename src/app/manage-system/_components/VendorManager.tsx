"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useSession } from "next-auth/react";
import {
  Building2,
  Mail,
  Plus,
  Search,
  Send,
  Trash2,
  Edit3,
  X,
  CheckCircle2,
  AlertCircle,
  Loader2,
} from "lucide-react";
import ToastNotification, { useToastState } from "@/app/_components/ui/ToastNotification";
import ConfirmDialog from "@/app/_components/ui/ConfirmDialog";
import { VendorListSkeleton } from "@/app/_components/ui/AppSkeletons";
import {
  DOC_CODES,
  DOC_CODE_LABELS,
  canManageVendors,
  isValidEmail,
  normalizeEmail,
  parseEmailList,
  type DocCode,
} from "~/lib/vendorReportConstants";

export interface VendorContactDto {
  id?: string;
  docCode: DocCode;
  email: string;
  ccEmails: string[];
  picName?: string | null;
}

export interface VendorDto {
  id: string;
  name: string;
  aliases: string[];
  isActive: boolean;
  contacts: VendorContactDto[];
  createdAt?: string;
  updatedAt?: string;
}

interface ContactFormRow {
  docCode: DocCode;
  email: string;
  ccRaw: string;
  picName: string;
}

function buildEmptyContactRows(): ContactFormRow[] {
  return DOC_CODES.map((docCode) => ({
    docCode,
    email: "",
    ccRaw: "",
    picName: "",
  }));
}

export default function VendorManager() {
  const { data: session } = useSession();
  const canEdit = canManageVendors(session?.user?.role);

  const [vendors, setVendors] = useState<VendorDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [testSending, setTestSending] = useState(false);

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingVendor, setEditingVendor] = useState<VendorDto | null>(null);
  const [formName, setFormName] = useState("");
  const [formAliases, setFormAliases] = useState<string[]>([]);
  const [aliasInput, setAliasInput] = useState("");
  const [formIsActive, setFormIsActive] = useState(true);
  const [formContacts, setFormContacts] = useState<ContactFormRow[]>(buildEmptyContactRows());
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<VendorDto | null>(null);
  const [deleting, setDeleting] = useState(false);

  const { toast, showToast, dismissToast } = useToastState();

  const fetchVendors = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/vendors");
      const data = await res.json();
      if (!res.ok) {
        showToast(data?.error || "Gagal memuat data vendor.", "error");
        return;
      }
      setVendors(Array.isArray(data.vendors) ? data.vendors : []);
    } catch {
      showToast("Terjadi kesalahan saat memuat data vendor.", "error");
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    fetchVendors();
  }, [fetchVendors]);

  const filteredVendors = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return vendors;
    return vendors.filter((v) => {
      if (v.name.toLowerCase().includes(q)) return true;
      if (v.aliases.some((a) => a.toLowerCase().includes(q))) return true;
      if (
        v.contacts.some(
          (c) =>
            c.email.toLowerCase().includes(q) ||
            (c.picName || "").toLowerCase().includes(q) ||
            c.ccEmails.some((cc) => cc.toLowerCase().includes(q))
        )
      ) {
        return true;
      }
      return false;
    });
  }, [vendors, search]);

  const openCreateModal = () => {
    setEditingVendor(null);
    setFormName("");
    setFormAliases([]);
    setAliasInput("");
    setFormIsActive(true);
    setFormContacts(buildEmptyContactRows());
    setFormError(null);
    setIsModalOpen(true);
  };

  const openEditModal = (vendor: VendorDto) => {
    setEditingVendor(vendor);
    setFormName(vendor.name);
    setFormAliases(Array.isArray(vendor.aliases) ? [...vendor.aliases] : []);
    setAliasInput("");
    setFormIsActive(Boolean(vendor.isActive));
    setFormContacts(
      DOC_CODES.map((docCode) => {
        const existing = vendor.contacts.find((c) => c.docCode === docCode);
        return {
          docCode,
          email: existing?.email || "",
          ccRaw: existing?.ccEmails?.join(", ") || "",
          picName: existing?.picName || "",
        };
      })
    );
    setFormError(null);
    setIsModalOpen(true);
  };

  const addAliasesFromInput = (rawText?: string) => {
    const source = rawText ?? aliasInput;
    const parts = source
      .split(/[,\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length === 0) return;

    setFormAliases((prev) => {
      const existingUpper = new Set(prev.map((p) => p.toUpperCase()));
      const next = [...prev];
      for (const p of parts) {
        if (!existingUpper.has(p.toUpperCase())) {
          existingUpper.add(p.toUpperCase());
          next.push(p);
        }
      }
      return next;
    });
    if (rawText === undefined) {
      setAliasInput("");
    }
  };

  const removeAlias = (index: number) => {
    setFormAliases((prev) => prev.filter((_, idx) => idx !== index));
  };

  const updateContactRow = (docCode: DocCode, patch: Partial<ContactFormRow>) => {
    setFormContacts((prev) =>
      prev.map((row) => (row.docCode === docCode ? { ...row, ...patch } : row))
    );
  };

  const handleSaveVendor = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const trimmedName = formName.trim();
    if (!trimmedName) {
      setFormError("Nama vendor wajib diisi.");
      return;
    }

    // Include any pending text typed into aliasInput even if user forgot to press Enter
    const finalAliases = [...formAliases];
    if (aliasInput.trim()) {
      const existingUpper = new Set(finalAliases.map((a) => a.toUpperCase()));
      for (const piece of aliasInput.split(/[,\n]+/).map((s) => s.trim()).filter(Boolean)) {
        if (!existingUpper.has(piece.toUpperCase())) {
          existingUpper.add(piece.toUpperCase());
          finalAliases.push(piece);
        }
      }
    }

    const contactsPayload: VendorContactDto[] = [];
    for (const row of formContacts) {
      const email = normalizeEmail(row.email);
      if (!email) continue;
      if (!isValidEmail(email)) {
        setFormError(`Format email untuk ${DOC_CODE_LABELS[row.docCode]} tidak valid.`);
        return;
      }
      const parsedCc = parseEmailList(row.ccRaw);
      if (parsedCc.invalid.length > 0) {
        setFormError(
          `Format CC untuk ${DOC_CODE_LABELS[row.docCode]} tidak valid: ${parsedCc.invalid.join(", ")}`
        );
        return;
      }
      contactsPayload.push({
        docCode: row.docCode,
        email,
        ccEmails: parsedCc.emails,
        picName: row.picName.trim() || null,
      });
    }

    setSaving(true);
    try {
      const url = editingVendor ? `/api/vendors/${editingVendor.id}` : "/api/vendors";
      const method = editingVendor ? "PATCH" : "POST";
      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: trimmedName,
          aliases: finalAliases,
          isActive: formIsActive,
          contacts: contactsPayload,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFormError(data?.error || "Gagal menyimpan vendor.");
        return;
      }

      showToast(
        editingVendor ? "Data vendor berhasil diperbarui." : "Vendor baru berhasil ditambahkan.",
        "success"
      );
      setIsModalOpen(false);
      await fetchVendors();
    } catch {
      setFormError("Terjadi kesalahan jaringan saat menyimpan vendor.");
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const res = await fetch(`/api/vendors/${deleteTarget.id}`, { method: "DELETE" });
      const data = await res.json();
      if (!res.ok) {
        showToast(data?.error || "Gagal menghapus vendor.", "error");
        return;
      }
      showToast(`Vendor "${deleteTarget.name}" dihapus.`, "success");
      setDeleteTarget(null);
      await fetchVendors();
    } catch {
      showToast("Terjadi kesalahan saat menghapus vendor.", "error");
    } finally {
      setDeleting(false);
    }
  };

  const handleTestSend = async () => {
    setTestSending(true);
    try {
      const res = await fetch("/api/vendors/test-send", { method: "POST" });
      const data = await res.json();
      if (!res.ok) {
        showToast(data?.error || "Gagal mengirim test email.", "error");
        return;
      }
      showToast(data?.message || "Test email berhasil dikirim ke EMAIL_OVERRIDE_TO.", "success");
    } catch {
      showToast("Terjadi kesalahan saat memanggil endpoint Test Send.", "error");
    } finally {
      setTestSending(false);
    }
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-3.5 w-full">
      <ToastNotification toast={toast} onClose={dismissToast} />

      {/* Header Action Card */}
      <div className="shrink-0 bg-white rounded-xl border border-slate-200 px-5 py-4 shadow-2xs flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">Vendor Master &amp; Routing Email</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Mapping alias OCR vendor (Identitas Penjual / Shipper) ke email tujuan berdasarkan jenis dokumen (Invoice, PL, B/L)
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari vendor, alias, atau email..."
              className="pl-8 pr-3 py-1.5 w-60 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-800 focus:outline-none focus:border-blue-600 focus:bg-white transition-all"
            />
          </div>

          {canEdit && (
            <>
              <button
                type="button"
                onClick={handleTestSend}
                disabled={testSending}
                title="Mengirim email uji coba ke EMAIL_OVERRIDE_TO saja"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 hover:border-slate-300 transition-colors disabled:opacity-50 cursor-pointer"
              >
                {testSending ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-600" />
                ) : (
                  <Send className="w-3.5 h-3.5 text-blue-600" />
                )}
                {testSending ? "Mengirim..." : "Test Send"}
              </button>

              <button
                type="button"
                onClick={openCreateModal}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-blue-600 text-white hover:bg-blue-700 transition-colors cursor-pointer shadow-2xs"
              >
                <Plus className="w-3.5 h-3.5" />
                Tambah Vendor
              </button>
            </>
          )}
        </div>
      </div>

      {!canEdit && (
        <div className="shrink-0 bg-amber-50 border border-amber-200 text-amber-800 rounded-xl px-4 py-2.5 text-xs flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 text-amber-600" />
          <span>
            Mode baca saja: hanya akun dengan role <strong>ADMIN</strong> atau{" "}
            <strong>APPROVER</strong> yang dapat menambah, mengubah, atau menghapus data vendor.
          </span>
        </div>
      )}

      {/* Vendor List */}
      <div className="flex-1 min-h-0 bg-white rounded-xl border border-slate-200 shadow-2xs overflow-auto p-5">
        {loading && vendors.length === 0 ? (
          <VendorListSkeleton count={3} />
        ) : filteredVendors.length === 0 ? (
          <div className="py-12 text-center">
            <Building2 className="w-8 h-8 text-slate-300 mx-auto mb-2" />
            <p className="text-xs font-medium text-slate-700">
              {vendors.length === 0 ? "Belum ada vendor terdaftar" : "Tidak ada vendor yang cocok"}
            </p>
            <p className="text-[11px] text-slate-400 mt-1">
              Tambahkan vendor beserta alias OCR dan kontak email per jenis dokumen.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3.5">
            {filteredVendors.map((vendor) => (
              <div
                key={vendor.id}
                className="rounded-xl border border-slate-200/90 p-4 hover:border-slate-300 transition-colors bg-white"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="text-sm font-semibold text-slate-900">{vendor.name}</h3>
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                          vendor.isActive
                            ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                            : "bg-slate-100 text-slate-500 border-slate-200"
                        }`}
                      >
                        {vendor.isActive ? "Aktif" : "Nonaktif"}
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5 flex-wrap mt-2">
                      <span className="text-[11px] font-medium text-slate-500">Alias OCR:</span>
                      {vendor.aliases.length > 0 ? (
                        vendor.aliases.map((alias, idx) => (
                          <span
                            key={`${alias}-${idx}`}
                            className="px-2 py-0.5 rounded-md bg-slate-100 border border-slate-200 text-[11px] font-mono text-slate-700"
                          >
                            {alias}
                          </span>
                        ))
                      ) : (
                        <span className="text-[11px] text-amber-600">
                          Belum ada alias (tidak akan terdeteksi otomatis)
                        </span>
                      )}
                    </div>
                  </div>

                  {canEdit && (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => openEditModal(vendor)}
                        className="p-1.5 rounded-lg text-slate-500 hover:text-blue-700 hover:bg-blue-50 transition-colors cursor-pointer"
                        title="Edit Vendor"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(vendor)}
                        className="p-1.5 rounded-lg text-slate-500 hover:text-rose-700 hover:bg-rose-50 transition-colors cursor-pointer"
                        title="Hapus Vendor"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>

                {/* Contact Grid per docCode */}
                <div className="mt-3 pt-3 border-t border-slate-100 grid grid-cols-1 md:grid-cols-3 gap-2.5">
                  {DOC_CODES.map((docCode) => {
                    const contact = vendor.contacts.find((c) => c.docCode === docCode);
                    return (
                      <div
                        key={docCode}
                        className={`rounded-lg border px-3 py-2 text-xs ${
                          contact
                            ? "border-slate-200 bg-slate-50/70"
                            : "border-dashed border-slate-200 bg-slate-50/30"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 mb-1">
                          <span className="text-[11px] font-semibold text-slate-700">
                            {DOC_CODE_LABELS[docCode]}
                          </span>
                          {contact ? (
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                          ) : (
                            <span className="text-[10px] text-slate-400">Belum diisi</span>
                          )}
                        </div>
                        {contact ? (
                          <div className="space-y-0.5 text-[11px]">
                            <div className="flex items-center gap-1 text-slate-800 font-medium break-all">
                              <Mail className="w-3 h-3 text-slate-400 shrink-0" />
                              {contact.email}
                            </div>
                            {contact.ccEmails.length > 0 && (
                              <div className="text-slate-500 break-all">
                                CC: {contact.ccEmails.join(", ")}
                              </div>
                            )}
                            {contact.picName && (
                              <div className="text-slate-500">PIC: {contact.picName}</div>
                            )}
                          </div>
                        ) : (
                          <p className="text-[11px] text-slate-400">
                            Report untuk {docCode} akan diblokir jika kontak kosong
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Create / Edit Vendor Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  {editingVendor ? `Edit Vendor: ${editingVendor.name}` : "Tambah Vendor Baru"}
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Isi nama vendor, alias keyword OCR, dan kontak email per jenis dokumen
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveVendor} className="flex-1 overflow-y-auto p-5 space-y-4">
              {formError && (
                <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{formError}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                <div className="sm:col-span-2 space-y-1">
                  <label className="text-xs font-semibold text-slate-700">Nama Vendor *</label>
                  <input
                    type="text"
                    required
                    value={formName}
                    onChange={(e) => setFormName(e.target.value)}
                    placeholder="cth: Marubeni-Itochu Steel Inc."
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-900 focus:outline-none focus:border-blue-600 focus:bg-white"
                  />
                </div>

                <label className="flex items-center gap-2 px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={formIsActive}
                    onChange={(e) => setFormIsActive(e.target.checked)}
                    className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                  />
                  <span className="text-xs font-medium text-slate-700">Vendor Aktif</span>
                </label>
              </div>

              {/* Aliases tag input */}
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-slate-700">
                  Aliases OCR Match Keywords
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={aliasInput}
                    onChange={(e) => setAliasInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === ",") {
                        e.preventDefault();
                        addAliasesFromInput();
                      }
                    }}
                    placeholder="Ketik alias (cth: MARUBENI-ITOCHU) lalu tekan Enter"
                    className="flex-1 px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-900 focus:outline-none focus:border-blue-600 focus:bg-white"
                  />
                  <button
                    type="button"
                    onClick={() => addAliasesFromInput()}
                    className="px-3 py-2 rounded-lg text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
                  >
                    Tambah Alias
                  </button>
                </div>
                {formAliases.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {formAliases.map((alias, idx) => (
                      <span
                        key={`${alias}-${idx}`}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-50 border border-blue-200 text-[11px] font-mono text-blue-800"
                      >
                        {alias}
                        <button
                          type="button"
                          onClick={() => removeAlias(idx)}
                          className="text-blue-500 hover:text-rose-600 cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {/* Contacts per docCode */}
              <div className="space-y-2.5 pt-1">
                <div className="text-xs font-semibold text-slate-700">
                  Kontak Email per Jenis Dokumen (Opsional per tipe)
                </div>
                {formContacts.map((row) => (
                  <div
                    key={row.docCode}
                    className="rounded-xl border border-slate-200 p-3 bg-slate-50/60 space-y-2"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-slate-800">
                        {DOC_CODE_LABELS[row.docCode]}{" "}
                        <span className="font-mono text-[10px] text-slate-500">({row.docCode})</span>
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div className="space-y-1">
                        <label className="text-[11px] font-medium text-slate-600">
                          Email Tujuan (To)
                        </label>
                        <input
                          type="email"
                          value={row.email}
                          onChange={(e) =>
                            updateContactRow(row.docCode, { email: e.target.value })
                          }
                          placeholder={`pic-${row.docCode.toLowerCase()}@vendor.com`}
                          className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-xs text-slate-800 focus:outline-none focus:border-blue-600"
                        />
                      </div>

                      <div className="space-y-1">
                        <label className="text-[11px] font-medium text-slate-600">
                          Nama PIC (Opsional)
                        </label>
                        <input
                          type="text"
                          value={row.picName}
                          onChange={(e) =>
                            updateContactRow(row.docCode, { picName: e.target.value })
                          }
                          placeholder="cth: Tanaka San"
                          className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-xs text-slate-800 focus:outline-none focus:border-blue-600"
                        />
                      </div>

                      <div className="sm:col-span-2 space-y-1">
                        <label className="text-[11px] font-medium text-slate-600">
                          CC Emails (pisahkan dengan koma, opsional)
                        </label>
                        <input
                          type="text"
                          value={row.ccRaw}
                          onChange={(e) =>
                            updateContactRow(row.docCode, { ccRaw: e.target.value })
                          }
                          placeholder="ops@vendor.com, cs@vendor.com"
                          className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-xs text-slate-800 focus:outline-none focus:border-blue-600"
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              <div className="pt-2 border-t border-slate-100 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-3.5 py-1.5 rounded-lg text-xs font-medium bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
                >
                  {saving ? "Menyimpan..." : editingVendor ? "Simpan Perubahan" : "Simpan Vendor"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmDialog
        isOpen={Boolean(deleteTarget)}
        title="Hapus Vendor"
        description={`Hapus vendor "${deleteTarget?.name || ""}" beserta seluruh kontak dokumennya? Riwayat report lama tetap tersimpan untuk audit.`}
        confirmText="Hapus Vendor"
        cancelText="Batal"
        variant="danger"
        isLoading={deleting}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
}
