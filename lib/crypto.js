/** AES-256-GCM secret box. Key lives in the plugin data dir with 0600 mode. */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { chmod, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DeployError, Codes } from "./errors.js";
const SENSITIVE_KEY = /(password|secret|token|api[_-]?key|authorization|credential|private[_-]?key)/i;
export function mask(value) {
    if (value === undefined || value === null || value === '')
        return '<unset>';
    const text = String(value);
    if (text.startsWith('enc:v1:'))
        return '<encrypted>';
    if (text.length <= 4)
        return '*'.repeat(text.length);
    return `${text.slice(0, 2)}${'*'.repeat(Math.min(8, text.length - 4))}${text.slice(-2)}`;
}
/** Recursively mask values whose key looks sensitive. */
export function redact(value) {
    if (Array.isArray(value))
        return value.map(redact);
    if (value && typeof value === 'object') {
        const out = {};
        for (const [key, item] of Object.entries(value)) {
            out[key] = SENSITIVE_KEY.test(key) && typeof item === 'string' && item ? mask(item) : redact(item);
        }
        return out;
    }
    return value;
}
export class SecretBox {
    key;
    keyPath;
    constructor(dataDir) {
        this.keyPath = join(dataDir, '.master.key');
    }
    async init() {
        try {
            this.key = await readFile(this.keyPath);
        }
        catch (error) {
            if (error.code !== 'ENOENT')
                throw error;
            this.key = randomBytes(32);
            await writeFile(this.keyPath, this.key, { mode: 0o600, flag: 'wx' });
        }
        if (this.key.length !== 32) {
            throw new DeployError('Encryption key file is corrupt; remove .master.key and reconfigure servers.', Codes.CONFIG);
        }
        await chmod(this.keyPath, 0o600).catch(() => undefined);
    }
    encrypt(plaintext) {
        if (!plaintext)
            return '';
        const iv = randomBytes(12);
        const cipher = createCipheriv('aes-256-gcm', this.key, iv);
        const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
        const tag = cipher.getAuthTag();
        return `enc:v1:${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`;
    }
    decrypt(token) {
        if (!token)
            return '';
        if (!token.startsWith('enc:v1:')) {
            throw new DeployError('Unrecognised secret format in config store.', Codes.CONFIG);
        }
        const [ivPart, tagPart, dataPart] = token.slice(7).split('.');
        try {
            const decipher = createDecipheriv('aes-256-gcm', this.key, Buffer.from(ivPart, 'base64url'));
            decipher.setAuthTag(Buffer.from(tagPart, 'base64url'));
            return Buffer.concat([decipher.update(Buffer.from(dataPart, 'base64url')), decipher.final()]).toString('utf8');
        }
        catch (error) {
            throw new DeployError('Secret integrity check failed; config store may be tampered with.', Codes.CONFIG, {}, { cause: error });
        }
    }
}
//# sourceMappingURL=crypto.js.map