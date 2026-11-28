import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { config } from './config.js';
import type { CheckResult } from './types.js';

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const DEFAULT_LIMIT = 200;

function rotateIfLarge(file: string): void {
  if (!existsSync(file)) return;
  try {
    if (statSync(file).size >= MAX_FILE_BYTES) renameSync(file, `${file}.1`);
  } catch (error) {
    console.warn(`NetMon: could not rotate check log ${file}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/** Append one check result as a JSON line. Storage failures never break a probe. */
export function appendCheck(result: CheckResult, file = config.timeseriesFile): void {
  if (!file) return;
  try {
    mkdirSync(dirname(file), { recursive: true });
    rotateIfLarge(file);
    appendFileSync(file, `${JSON.stringify(result)}\n`, 'utf8');
  } catch (error) {
    console.warn(`NetMon: could not append check to ${file}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/** Return the most recent matching checks in chronological order. */
export function readChecks(
  options: { deviceId?: string; limit?: number } = {},
  file = config.timeseriesFile,
): CheckResult[] {
  if (!file || !existsSync(file)) return [];
  const limit = Math.min(Math.max(Math.trunc(options.limit ?? DEFAULT_LIMIT), 1), 1000);
  const lines = readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean);
  const matches: CheckResult[] = [];

  for (let index = lines.length - 1; index >= 0 && matches.length < limit; index -= 1) {
    try {
      const entry = JSON.parse(lines[index]!) as CheckResult;
      if (options.deviceId && entry.deviceId !== options.deviceId) continue;
      matches.push(entry);
    } catch {
      // Skip a corrupt line rather than losing every later result.
    }
  }
  return matches.reverse();
}

/** Remove every log entry for a deleted device. */
export function purgeChecks(deviceId: string, file = config.timeseriesFile): void {
  if (!file || !existsSync(file)) return;
  try {
    const kept = readFileSync(file, 'utf8')
      .split(/\r?\n/)
      .filter((line) => {
        if (!line) return false;
        try {
          return (JSON.parse(line) as CheckResult).deviceId !== deviceId;
        } catch {
          return true;
        }
      });
    writeFileSync(file, kept.map((line) => `${line}\n`).join(''), 'utf8');
  } catch (error) {
    console.warn(`NetMon: could not purge check log ${file}: ${error instanceof Error ? error.message : String(error)}`);
  }
}
