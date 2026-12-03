/** Ready-to-run start/stop/restart scripts written into the deploy directory. */
import type { ProjectConfig, ReleaseRecord } from './types.ts';
export interface GeneratedScript {
    name: string;
    path: string;
    mode: number;
    content: string;
}
/** Absolute directory holding the generated scripts. */
export declare function scriptDir(project: ProjectConfig): string;
/** Build the four operator scripts; empty commands are reported honestly, not silently skipped. */
export declare function renderScripts(project: ProjectConfig, release: ReleaseRecord): GeneratedScript[];
