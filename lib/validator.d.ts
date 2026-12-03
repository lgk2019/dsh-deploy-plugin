import type { ProjectConfig, ServerConfig } from './types.ts';
export declare function checkCommandSafety(command: string, field: string): void;
export declare function validateServer(config: ServerConfig): string[];
export declare function validateProject(config: ProjectConfig, servers: ServerConfig[]): string[];
