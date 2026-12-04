import { expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import sources from './SOURCES.json';
test('every builtin asset is tracked and matches the distributable source manifest', () => {
 const tracked=new Set(execFileSync('git',['ls-files','-z'],{cwd:import.meta.dir,encoding:'utf8'}).split('\0'));
 for(const [path,checksum] of Object.entries(sources.resources.fileChecksums)){
  expect(tracked.has(path)).toBe(true);
  expect(createHash('sha256').update(readFileSync(new URL(path,import.meta.url))).digest('hex')).toBe(checksum);
 }
});
