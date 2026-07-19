import { Injectable, Logger } from '@nestjs/common';
import * as nodemailer from 'nodemailer';
import { config } from '../config/config';

export interface MailPayload {
  to: string;
  subject: string;
  html: string;
  text?: string;
}

/** Thrown when the SMTP server rejects/fails a delivery — callers turn this
 * into a friendly 400 instead of a generic 500. */
export class MailDeliveryError extends Error {
  constructor(public readonly reason: string) {
    super(`Mail gönderilemedi: ${reason}`);
  }
}

/** Mail gövdesine gömülen dinamik değerler için HTML kaçışı. */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * SMTP mailer with a development fallback: when SMTP_HOST is empty,
 * mails are not sent — their content (including action links) is logged
 * to the console so local flows remain fully testable.
 */
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private readonly transporter: nodemailer.Transporter | null;

  constructor() {
    if (config.smtp.host) {
      this.transporter = nodemailer.createTransport({
        host: config.smtp.host,
        port: config.smtp.port,
        secure: config.smtp.secure,
        auth: config.smtp.user
          ? { user: config.smtp.user, pass: config.smtp.pass }
          : undefined,
      });
    } else {
      this.transporter = null;
      this.logger.warn('SMTP_HOST tanımlı değil — e-postalar konsola loglanacak (dev modu).');
    }
  }

  async send(payload: MailPayload): Promise<void> {
    if (!this.transporter) {
      this.logger.log(
        `\n===== MAIL (dev) =====\nTo: ${payload.to}\nSubject: ${payload.subject}\n${payload.text ?? payload.html}\n======================`,
      );
      return;
    }
    try {
      await this.transporter.sendMail({
        from: config.smtp.from,
        to: payload.to,
        subject: payload.subject,
        html: payload.html,
        text: payload.text,
      });
    } catch (e) {
      const raw = e instanceof Error ? e.message : String(e);
      this.logger.error(`SMTP gönderim hatası (${payload.to}): ${raw}`);
      // 5xx envelope hataları tipik olarak geçersiz alıcı adresidir.
      const friendly = /55\d|rejected|not found|no such user/i.test(raw)
        ? 'E-posta adresi geçersiz görünüyor veya posta sunucusu adresi reddetti.'
        : 'E-posta sunucusuna ulaşılamadı. Lütfen daha sonra tekrar deneyin.';
      throw new MailDeliveryError(friendly);
    }
  }

  private layout(title: string, bodyHtml: string): string {
    return `
<div style="font-family:Segoe UI,Arial,sans-serif;background:#f4f6f8;padding:32px">
  <div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:12px;padding:32px;border:1px solid #e2e8f0">
    <h2 style="margin:0 0 4px;color:#0f172a">${config.appName}</h2>
    <p style="margin:0 0 24px;color:#64748b;font-size:13px">${config.appDesc}</p>
    <h3 style="color:#0f172a">${title}</h3>
    ${bodyHtml}
    <p style="margin-top:32px;color:#94a3b8;font-size:12px">Bu e-posta ${config.appName} tarafından otomatik gönderilmiştir.</p>
  </div>
</div>`;
  }

  private button(url: string, label: string): string {
    return `<p style="margin:24px 0"><a href="${url}" style="background:#1d4ed8;color:#ffffff;padding:12px 24px;border-radius:8px;text-decoration:none;display:inline-block">${label}</a></p>
<p style="color:#64748b;font-size:13px">Buton çalışmıyorsa bağlantı: <br/><a href="${url}">${url}</a></p>`;
  }

  async sendVerificationMail(to: string, token: string): Promise<void> {
    const url = `${config.appUrl}/dogrulama?token=${token}`;
    await this.send({
      to,
      subject: `${config.appName} — E-posta Doğrulama`,
      html: this.layout(
        'E-posta adresinizi doğrulayın',
        `<p style="color:#334155">Hesabınızı etkinleştirmek için aşağıdaki bağlantıya tıklayın. Bağlantı 24 saat geçerlidir.</p>${this.button(url, 'E-postamı Doğrula')}`,
      ),
      text: `E-posta doğrulama bağlantınız: ${url}`,
    });
  }

  async sendPasswordResetMail(to: string, token: string): Promise<void> {
    const url = `${config.appUrl}/sifre-sifirla?token=${token}`;
    await this.send({
      to,
      subject: `${config.appName} — Şifre Sıfırlama`,
      html: this.layout(
        'Şifre sıfırlama talebi',
        `<p style="color:#334155">Şifrenizi sıfırlamak için aşağıdaki bağlantıya tıklayın. Bağlantı 1 saat geçerlidir. Bu talebi siz yapmadıysanız bu e-postayı yok sayabilirsiniz.</p>${this.button(url, 'Şifremi Sıfırla')}`,
      ),
      text: `Şifre sıfırlama bağlantınız: ${url}`,
    });
  }
}
