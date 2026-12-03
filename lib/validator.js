import { DeployError, Codes } from "./errors.js";
const ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/;
const HOST_RE = /^[A-Za-z0-9._-]+$/;
const FORBIDDEN_PATHS = new Set([
    '/', '/bin', '/boot', '/dev', '/etc', '/lib', '/lib64', '/proc', '/root',
    '/sbin', '/sys', '/usr', '/var', 'c:\\', 'c:/',
]);
const DANGEROUS = /(rm\s+-[a-zA-Z]*[rRfF][a-zA-Z]*\s+(\/|"|'|$)|mkfs\b|dd\s+if=|(shutdown|reboot|halt)\b|chmod\s+-R\s+777\s+\/)/i;
export function checkCommandSafety(command, field) {
    if (command && DANGEROUS.test(command)) {
        throw new DeployError(`Command in '${field}' matches a destructive pattern and was rejected.`, Codes.VALIDATION, { field });
    }
}
function isHost(value) {
    if (!value || value.length > 253)
        return false;
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(value)) {
        return value.split('.').every(part => Number(part) >= 0 && Number(part) <= 255);
    }
    return HOST_RE.test(value) && !value.includes('..');
}
export function validateServer(config) {
    const errors = [];
    if (!ID_RE.test(config.id ?? ''))
        errors.push('id must match ^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$');
    if (!isHost(config.host ?? ''))
        errors.push('host must be a valid IP address or hostname');
    if (!Number.isInteger(config.port) || config.port < 1 || config.port > 65535)
        errors.push('port must be 1-65535');
    if (!config.username || !/^[A-Za-z0-9._-]{1,64}$/.test(config.username))
        errors.push('username must be a valid account name');
    if (!config.password)
        errors.push('password is required for password-based SSH auth');
    if (!Number.isInteger(config.timeout) || config.timeout < 1 || config.timeout > 300)
        errors.push('timeout must be 1-300 seconds');
    if (errors.length)
        throw new DeployError('Server configuration is invalid', Codes.VALIDATION, { errors, id: config.id });
    return errors;
}
export function validateProject(config, servers) {
    const errors = [];
    if (!ID_RE.test(config.id ?? ''))
        errors.push('id must match ^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$');
    if (!config.name || config.name.length > 80)
        errors.push('name is required and must be <= 80 chars');
    if (!config.serverId)
        errors.push('serverId is required');
    else if (!servers.some(server => server.id === config.serverId))
        errors.push(`serverId '${config.serverId}' does not reference an existing server`);
    if (!['git', 'upload'].includes(config.codeSource))
        errors.push('codeSource must be git or upload');
    if (config.codeSource === 'git' && !config.repoUrl)
        errors.push('repoUrl is required when codeSource is git');
    const remote = (config.remotePath ?? '').trim();
    if (!remote.startsWith('/'))
        errors.push('remotePath must be an absolute POSIX path');
    else if (FORBIDDEN_PATHS.has(remote.replace(/\/$/, '')) || remote.split('/').length < 3) {
        errors.push('remotePath is too close to filesystem root; use a dedicated directory');
    }
    if (remote.split('/').includes('..'))
        errors.push('remotePath must not contain .. segments');
    if (!['shell', 'systemd', 'pm2', 'none'].includes(config.serviceManager))
        errors.push('serviceManager must be shell/systemd/pm2/none');
    if (['systemd', 'pm2'].includes(config.serviceManager) && !config.serviceName)
        errors.push('serviceName is required for systemd or pm2');
    if (config.serviceManager === 'shell') {
        for (const field of ['startCommand', 'stopCommand', 'restartCommand']) {
            if (!config[field])
                errors.push(`${field} is required when serviceManager is shell`);
        }
    }
    if (!Number.isInteger(config.port) || config.port < 0 || config.port > 65535)
        errors.push('port must be 0-65535');
    if (!Number.isInteger(config.keepReleases) || config.keepReleases < 1 || config.keepReleases > 50)
        errors.push('keepReleases must be 1-50');
    if (!['http', 'command', 'tcp', 'none'].includes(config.healthCheck.type))
        errors.push('healthCheck.type must be http/command/tcp/none');
    if (config.healthCheck.type === 'http' && !config.healthCheck.path.startsWith('/'))
        errors.push('healthCheck.path must start with /');
    if (config.healthCheck.type === 'command' && !config.healthCheck.command)
        errors.push('healthCheck.command is required');
    for (const field of ['installCommand', 'buildCommand', 'startCommand', 'stopCommand', 'restartCommand',
        'preDeployCommand', 'postDeployCommand']) {
        try {
            checkCommandSafety(config[field], field);
        }
        catch (error) {
            errors.push(error.message);
        }
    }
    try {
        checkCommandSafety(config.healthCheck.command, 'healthCheck.command');
    }
    catch (error) {
        errors.push(error.message);
    }
    if (errors.length)
        throw new DeployError('Project configuration is invalid', Codes.VALIDATION, { errors, id: config.id });
    return errors;
}
//# sourceMappingURL=validator.js.map