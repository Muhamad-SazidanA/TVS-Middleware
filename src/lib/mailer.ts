import nodemailer from "nodemailer";
import { normalizeEmail, isValidEmail } from "./vendorReportConstants";

export interface SmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  user?: string;
  pass?: string;
  from: string;
  replyTo?: string;
  overrideTo?: string;
}

export interface MailAttachment {
  filename: string;
  path?: string;
  content?: Buffer | string;
  contentType?: string;
}

export interface SendMailInput {
  to: string | string[];
  cc?: string[];
  subject: string;
  text: string;
  html?: string;
  attachments?: MailAttachment[];
}

export interface SendMailResult {
  messageId: string;
  effectiveTo: string[];
  effectiveCc: string[];
  effectiveSubject: string;
  overridden: boolean;
}

export interface MailTransporterLike {
  sendMail(mailOptions: {
    from: string;
    replyTo?: string;
    to: string[];
    cc?: string[];
    subject: string;
    text: string;
    html?: string;
    attachments?: MailAttachment[];
  }): Promise<{ messageId?: string }>;
}

export function getSmtpConfigFromEnv(envSource: Record<string, string | undefined> = process.env): SmtpConfig {
  const host = String(envSource.SMTP_HOST || "").trim();
  const portRaw = String(envSource.SMTP_PORT || "587").trim();
  const port = Number.parseInt(portRaw, 10) || 587;
  const secure = String(envSource.SMTP_SECURE || "").trim().toLowerCase() === "true" || port === 465;
  const user = String(envSource.SMTP_USER || "").trim() || undefined;
  const pass = envSource.SMTP_PASS ? String(envSource.SMTP_PASS) : undefined;
  const from = String(envSource.MAIL_FROM || user || "").trim();
  const replyTo = String(envSource.MAIL_REPLY_TO || "").trim() || undefined;
  const overrideRaw = String(envSource.EMAIL_OVERRIDE_TO || "").trim();
  const overrideTo = overrideRaw ? normalizeEmail(overrideRaw) : undefined;

  if (!host) {
    throw new Error("SMTP_HOST belum dikonfigurasi pada environment.");
  }
  if (!from) {
    throw new Error("MAIL_FROM atau SMTP_USER belum dikonfigurasi pada environment.");
  }
  if (overrideTo && !isValidEmail(overrideTo)) {
    throw new Error("EMAIL_OVERRIDE_TO tidak valid format email-nya.");
  }

  return {
    host,
    port,
    secure,
    user,
    pass,
    from,
    replyTo,
    overrideTo,
  };
}

export function createSmtpTransporter(config: SmtpConfig): MailTransporterLike {
  return nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.secure,
    ...(config.user
      ? {
          auth: {
            user: config.user,
            pass: config.pass || "",
          },
        }
      : {}),
  });
}

/**
 * Single gateway for all outgoing emails in DocMatch.
 * Applies EMAIL_OVERRIDE_TO in dev/test and never logs SMTP_PASS or attachment bytes.
 */
export async function sendMail(
  input: SendMailInput,
  deps?: {
    envSource?: Record<string, string | undefined>;
    transporter?: MailTransporterLike;
  }
): Promise<SendMailResult> {
  const config = getSmtpConfigFromEnv(deps?.envSource ?? process.env);

  const intendedTo = (Array.isArray(input.to) ? input.to : [input.to])
    .map((e) => normalizeEmail(e))
    .filter((e) => isValidEmail(e));

  if (intendedTo.length === 0) {
    throw new Error("Tidak ada alamat email tujuan yang valid.");
  }

  const intendedCc = (input.cc || [])
    .map((e) => normalizeEmail(e))
    .filter((e) => isValidEmail(e));

  let effectiveTo = intendedTo;
  let effectiveCc = intendedCc;
  let effectiveSubject = String(input.subject || "").trim();
  let overridden = false;

  if (config.overrideTo) {
    const originalTag = intendedTo[0];
    console.warn(
      `[mailer] EMAIL_OVERRIDE_TO active: redirecting mail from ${intendedTo.join(", ")} to ${config.overrideTo}`
    );
    effectiveTo = [config.overrideTo];
    effectiveCc = [];
    effectiveSubject = `[DEV -> ${originalTag}] ${effectiveSubject}`;
    overridden = true;
  }

  const transporter = deps?.transporter ?? createSmtpTransporter(config);
  const info = await transporter.sendMail({
    from: config.from,
    ...(config.replyTo ? { replyTo: config.replyTo } : {}),
    to: effectiveTo,
    ...(effectiveCc.length > 0 ? { cc: effectiveCc } : {}),
    subject: effectiveSubject,
    text: input.text,
    ...(input.html ? { html: input.html } : {}),
    ...(input.attachments && input.attachments.length > 0 ? { attachments: input.attachments } : {}),
  });

  return {
    messageId: String(info?.messageId || ""),
    effectiveTo,
    effectiveCc,
    effectiveSubject,
    overridden,
  };
}
