import type { Stage1DocCode } from "./stage1Config";

export type PipelineStageId = "STAGE_1" | "STAGE_2" | "STAGE_3";

export interface StagePipelineMeta {
  id: PipelineStageId;
  stepNumber: 1 | 2 | 3;
  shortTitle: string;
  title: string;
  subtitle: string;
  state: "ACTIVE" | "PREVIEW";
  docCodes: string[];
  description: string;
}

export const STAGE_PIPELINE_META: readonly StagePipelineMeta[] = [
  {
    id: "STAGE_1",
    stepNumber: 1,
    shortTitle: "Stage 1",
    title: "Dokumen Utama",
    subtitle: "Invoice | Packing List | B/L",
    state: "ACTIVE",
    docCodes: ["Invoice", "PL", "BL"],
    description:
      "Validasi sejajar 3 dokumen pengapalan untuk membentuk Data Kuncian Stage 1 (Golden Record).",
  },
  {
    id: "STAGE_2",
    stepNumber: 2,
    shortTitle: "Stage 2",
    title: "Kualitas & Kepabeanan",
    subtitle: "AK | WL | MS | PIB (Preview)",
    state: "PREVIEW",
    docCodes: ["AK", "WL", "MS", "PIB"],
    description:
      "Tahap berikutnya: validasi dokumen pendukung teknis & kepabeanan (Form AK, Weight List, Mill Sheet, PIB) untuk membentuk Data Kuncian Stage 2.",
  },
  {
    id: "STAGE_3",
    stepNumber: 3,
    shortTitle: "Stage 3",
    title: "Kuncian 1 vs Kuncian 2",
    subtitle: "Cross-Stage Final (Preview)",
    state: "PREVIEW",
    docCodes: ["STAGE_1_LOCK", "STAGE_2_LOCK"],
    description:
      "Tahap akhir: membandingkan Data Kuncian Stage 1 secara langsung dengan Data Kuncian Stage 2 sebelum persetujuan final.",
  },
];

export interface Stage2PreviewDocSpec {
  code: "AK" | "WL" | "MS" | "PIB";
  name: string;
  role: string;
  plannedFields: string[];
}

export const STAGE2_PREVIEW_DOCS: readonly Stage2PreviewDocSpec[] = [
  {
    code: "AK",
    name: "Form AK / COO",
    role: "Surat Keterangan Asal barang & preferensi tarif",
    plannedFields: [
      "No_Referensi / e-CO",
      "Identitas_Penjual / Exporter",
      "Identitas_Pembeli / Consignee",
      "Negara_Asal",
      "Pelabuhan_Asal",
      "Pelabuhan_Tujuan",
      "Gross_Weight",
      "Deskripsi_Barang",
    ],
  },
  {
    code: "WL",
    name: "Weight List (WL)",
    role: "Rincian berat bersih/kotor & coil list",
    plannedFields: [
      "No_Invoice",
      "Jumlah_Coil",
      "Net_Weight",
      "Gross_Weight",
      "Marks_Number",
      "Ukuran & Coil_No",
    ],
  },
  {
    code: "MS",
    name: "Mill Sheet / MTC (MS)",
    role: "Sertifikat spesifikasi material & heat number",
    plannedFields: [
      "Deskripsi_Barang",
      "Spesifikasi / Grade",
      "Ukuran / Dimensi",
      "Net_Weight",
      "Jumlah_Coil",
    ],
  },
  {
    code: "PIB",
    name: "PIB BC 2.0",
    role: "Pemberitahuan Impor Barang (Dokumen Pabean)",
    plannedFields: [
      "No_Invoice & Tanggal_Invoice",
      "No_BL & Tanggal_BL",
      "Identitas_Penjual & Pembeli",
      "Incoterms_Lokasi & Nilai_Total_Invoice",
      "Net_Weight & Gross_Weight",
      "Pelabuhan_Asal & Tujuan",
      "Vessel / Nama Kapal",
    ],
  },
];

export interface Stage3CrosswalkItem {
  stage1FieldName: string;
  stage1Label: string;
  stage2TargetDoc: string;
  stage2TargetField: string;
  comparisonRule: string;
}

/**
 * Planned Stage 3 comparison matrix pairing locked Stage 1 fields against locked Stage 2 targets.
 */
export const STAGE3_CROSSWALK_PREVIEW: readonly Stage3CrosswalkItem[] = [
  {
    stage1FieldName: "Identitas_Penjual",
    stage1Label: "Identitas Penjual",
    stage2TargetDoc: "PIB / AK",
    stage2TargetField: "Identitas Penjual / Exporter",
    comparisonRule: "Exact / Kamus Ekuivalensi",
  },
  {
    stage1FieldName: "Identitas_Pembeli",
    stage1Label: "Identitas Pembeli",
    stage2TargetDoc: "PIB / AK",
    stage2TargetField: "Importir / Pemilik Barang",
    comparisonRule: "Exact / Kamus Ekuivalensi",
  },
  {
    stage1FieldName: "No_Invoice",
    stage1Label: "No Invoice",
    stage2TargetDoc: "PIB / WL",
    stage2TargetField: "Nomor Invoice",
    comparisonRule: "Exact String Match",
  },
  {
    stage1FieldName: "Tanggal_Invoice",
    stage1Label: "Tanggal Invoice",
    stage2TargetDoc: "PIB / WL",
    stage2TargetField: "Tanggal Invoice",
    comparisonRule: "Normalisasi Tanggal",
  },
  {
    stage1FieldName: "No_BL",
    stage1Label: "No B/L",
    stage2TargetDoc: "PIB",
    stage2TargetField: "Nomor B/L",
    comparisonRule: "Exact String Match",
  },
  {
    stage1FieldName: "Tanggal_BL",
    stage1Label: "Tanggal B/L",
    stage2TargetDoc: "PIB",
    stage2TargetField: "Tanggal B/L",
    comparisonRule: "Normalisasi Tanggal",
  },
  {
    stage1FieldName: "Deskripsi_Barang",
    stage1Label: "Deskripsi Barang",
    stage2TargetDoc: "PIB / MS / AK",
    stage2TargetField: "Uraian Barang & Grade",
    comparisonRule: "Kamus / Keyword Match",
  },
  {
    stage1FieldName: "Jumlah_Coil",
    stage1Label: "Jumlah Coil",
    stage2TargetDoc: "PIB / WL / MS",
    stage2TargetField: "Total Coil / Kemasan",
    comparisonRule: "Numeric Equality",
  },
  {
    stage1FieldName: "Net_Weight",
    stage1Label: "Net Weight",
    stage2TargetDoc: "PIB / WL / MS",
    stage2TargetField: "Berat Bersih",
    comparisonRule: "Numeric Equality",
  },
  {
    stage1FieldName: "Gross_Weight",
    stage1Label: "Gross Weight",
    stage2TargetDoc: "PIB / WL / AK",
    stage2TargetField: "Berat Kotor",
    comparisonRule: "Numeric Equality",
  },
  {
    stage1FieldName: "Pelabuhan_Asal",
    stage1Label: "Pelabuhan Asal",
    stage2TargetDoc: "PIB / AK",
    stage2TargetField: "Pelabuhan Muat",
    comparisonRule: "Exact / Kamus Ekuivalensi",
  },
  {
    stage1FieldName: "Pelabuhan_Tujuan",
    stage1Label: "Pelabuhan Tujuan",
    stage2TargetDoc: "PIB / AK",
    stage2TargetField: "Pelabuhan Tujuan / Bongkar",
    comparisonRule: "Exact / Kamus Ekuivalensi",
  },
  {
    stage1FieldName: "Negara_Asal",
    stage1Label: "Negara Asal",
    stage2TargetDoc: "PIB / AK",
    stage2TargetField: "Negara Asal Barang",
    comparisonRule: "Exact / Kamus Ekuivalensi",
  },
  {
    stage1FieldName: "Vessel_Name",
    stage1Label: "Vessel Name",
    stage2TargetDoc: "PIB",
    stage2TargetField: "Nama Sarana Pengangkut",
    comparisonRule: "Exact / Kamus Ekuivalensi",
  },
  {
    stage1FieldName: "Incoterms_Lokasi",
    stage1Label: "Incoterms Lokasi",
    stage2TargetDoc: "PIB",
    stage2TargetField: "Cara Penyerahan / Incoterms",
    comparisonRule: "Exact / Kamus Ekuivalensi",
  },
  {
    stage1FieldName: "Mata_Uang",
    stage1Label: "Mata Uang",
    stage2TargetDoc: "PIB",
    stage2TargetField: "Valuta",
    comparisonRule: "Exact Code Match",
  },
  {
    stage1FieldName: "Nilai_Total_Invoice",
    stage1Label: "Nilai Total Invoice",
    stage2TargetDoc: "PIB",
    stage2TargetField: "Nilai CIF / Nilai Pabean",
    comparisonRule: "Numeric Equality",
  },
];

export const STAGE1_DEFAULT_SOURCE_PRIORITY: readonly Stage1DocCode[] = [
  "Invoice",
  "PL",
  "BL",
];
