/** AES-256-GCM secret box. Key lives in the plugin data dir with 0600 mode. */
export declare function mask(value: unknown): string;
/** Recursively mask values whose key looks sensitive. */
export declare function redact(value: unknown): unknown;
export declare class SecretBox {
    private key;
    private readonly keyPath;
    constructor(dataDir: string);
    init(): Promise<void>;
    encrypt(plaintext: string): string;
    decrypt(token: string): string;
}
