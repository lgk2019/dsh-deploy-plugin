import { HarnessError } from '@deepseek-ai/dsh-error';
/** Stable, machine-routable codes for the deploy plugin. */
export declare const Codes: {
    readonly CONFIG: "DSH_DEPLOY_CONFIG";
    readonly NOT_FOUND: "DSH_DEPLOY_NOT_FOUND";
    readonly VALIDATION: "DSH_DEPLOY_VALIDATION";
    readonly CONNECTION: "DSH_DEPLOY_CONNECTION";
    readonly COMMAND: "DSH_DEPLOY_COMMAND";
    readonly DEPLOY: "DSH_DEPLOY_FAILED";
    readonly TIMEOUT: "DSH_DEPLOY_TIMEOUT";
    readonly PERMISSION: "DSH_DEPLOY_PERMISSION_DENIED";
};
/** One error class for the plugin domain, carrying a stable code and context. */
export declare class DeployError extends HarnessError {
    readonly details: Record<string, unknown>;
    constructor(message: string, code: string, details?: Record<string, unknown>, options?: ErrorOptions);
}
export declare function invalidArgs(message: string, details?: Record<string, unknown>): DeployError;
