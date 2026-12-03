/** Append-only progress ledger so a deploy can be watched live from the Web panel. */
import { appendFile, mkdir, readFile, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { now } from "./store.js";
/**
 * One JSONL file per release under `<dataDir>/progress/`.
 * Writes are best-effort: a progress failure must never abort a deploy.
 */
export class ProgressLedger {
    dir;
    constructor(dataDir) {
        this.dir = join(dataDir, 'progress');
    }
    async init() {
        await mkdir(this.dir, { recursive: true });
    }
    file(releaseId) {
        return join(this.dir, `${releaseId.replace(/[^A-Za-z0-9_.-]/g, '_')}.jsonl`);
    }
    async append(event) {
        const row = { ts: event.ts ?? now(), ...event };
        try {
            await appendFile(this.file(row.releaseId), `${JSON.stringify(row)}\n`, 'utf8');
        }
        catch {
            /* progress is advisory */
        }
    }
    async read(releaseId) {
        let text = '';
        try {
            text = await readFile(this.file(releaseId), 'utf8');
        }
        catch {
            return [];
        }
        const rows = [];
        for (const line of text.split('\n')) {
            if (!line.trim())
                continue;
            try {
                rows.push(JSON.parse(line));
            }
            catch {
                /* skip a torn line */
            }
        }
        return rows;
    }
    /** Newest-first list of ledger files. */
    async list(limit = 40) {
        let names = [];
        try {
            names = await readdir(this.dir);
        }
        catch {
            return [];
        }
        const rows = [];
        for (const name of names) {
            if (!name.endsWith('.jsonl'))
                continue;
            const path = join(this.dir, name);
            try {
                const info = await stat(path);
                rows.push({ releaseId: name.slice(0, -6), updatedAt: info.mtime.toISOString(), events: 0, mtime: info.mtimeMs });
            }
            catch {
                /* raced with cleanup */
            }
        }
        rows.sort((a, b) => b.mtime - a.mtime);
        return rows.slice(0, Math.max(1, Math.min(limit, 200)))
            .map(row => ({ releaseId: row.releaseId, updatedAt: row.updatedAt, events: row.events }));
    }
    /** Fold one ledger into a snapshot the Web panel can render directly. */
    async summarize(releaseId) {
        const events = await this.read(releaseId);
        if (!events.length)
            return null;
        const steps = [];
        let projectId = '';
        let startedAt = events[0].ts;
        let updatedAt = events[0].ts;
        let status = 'running';
        let currentStep = '';
        let lastMessage = '';
        for (const event of events) {
            projectId = event.projectId || projectId;
            updatedAt = event.ts;
            if (event.type === 'step') {
                steps.push({ step: String(event.step), ok: Boolean(event.ok), duration: Number(event.duration ?? 0) });
                currentStep = String(event.step);
                lastMessage = event.ok ? '' : String(event.output ?? '');
            }
            else if (event.type === 'log') {
                lastMessage = String(event.message ?? '');
            }
            else if (event.type === 'job') {
                status = 'running';
                startedAt = event.ts;
            }
            else if (event.type === 'done') {
                status = String(event.status ?? (event.ok ? 'success' : 'failed'));
                currentStep = '';
            }
        }
        return { releaseId, projectId, status, startedAt, updatedAt, currentStep, steps, lastMessage: lastMessage.slice(-400) };
    }
    /** Recent ledgers, newest first, already folded. */
    async recent(limit = 20) {
        const files = await this.list(limit);
        const out = [];
        for (const file of files) {
            const summary = await this.summarize(file.releaseId);
            if (summary)
                out.push(summary);
        }
        return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, limit);
    }
}
//# sourceMappingURL=progress.js.map