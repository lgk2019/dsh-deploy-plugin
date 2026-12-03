import { HarnessError } from '@deepseek-ai/dsh-error';
/** Stable, machine-routable codes for the deploy plugin. */
export const Codes = {
    CONFIG: 'DSH_DEPLOY_CONFIG',
    NOT_FOUND: 'DSH_DEPLOY_NOT_FOUND',
    VALIDATION: 'DSH_DEPLOY_VALIDATION',
    CONNECTION: 'DSH_DEPLOY_CONNECTION',
    COMMAND: 'DSH_DEPLOY_COMMAND',
    DEPLOY: 'DSH_DEPLOY_FAILED',
    TIMEOUT: 'DSH_DEPLOY_TIMEOUT',
    PERMISSION: 'DSH_DEPLOY_PERMISSION_DENIED',
};
/** One error class for the plugin domain, carrying a stable code and context. */
export class DeployError extends HarnessError {
    details;
    constructor(message, code, details = {}, options) {
        super(message, code, options);
        this.details = details;
    }
}
export function invalidArgs(message, details = {}) {
    return new DeployError(message, Codes.VALIDATION, details);
}
//# sourceMappingURL=errors.js.map