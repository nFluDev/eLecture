import { Injectable, Logger } from '@nestjs/common';
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'crypto';
import { config } from '../config/config';

/**
 * AES-256-GCM encryption for university DB connection URLs (project.md §3.2).
 * Payload format: base64(iv).base64(ciphertext).base64(authTag)
 */
@Injectable()
export class CryptoService {
  private readonly logger = new Logger(CryptoService.name);
  private readonly key: Buffer;

  constructor() {
    const hex = config.encryptionKey;
    if (/^[0-9a-fA-F]{64}$/.test(hex)) {
      this.key = Buffer.from(hex, 'hex');
    } else {
      // Dev fallback: derive a stable key so local boot works with empty .env.
      this.logger.warn(
        'ENCRYPTION_KEY 64 haneli hex değil — geliştirme anahtarı türetildi. Production için gerçek anahtar zorunludur.',
      );
      this.key = scryptSync(config.jwtSecret, 'akademiq-dev-salt', 32);
    }
  }

  encrypt(plaintext: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `${iv.toString('base64')}.${encrypted.toString('base64')}.${tag.toString('base64')}`;
  }

  decrypt(payload: string): string {
    const [ivB64, dataB64, tagB64] = payload.split('.');
    if (!ivB64 || !dataB64 || !tagB64) {
      throw new Error('Geçersiz şifreli veri biçimi.');
    }
    const decipher = createDecipheriv('aes-256-gcm', this.key, Buffer.from(ivB64, 'base64'));
    decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
    return Buffer.concat([
      decipher.update(Buffer.from(dataB64, 'base64')),
      decipher.final(),
    ]).toString('utf8');
  }
}
