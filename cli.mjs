#!/usr/bin/env node
// k8s-manifest-check FILE... or: helm template . | k8s-manifest-check -
import { readFileSync } from 'node:fs';
import { loadAll } from 'js-yaml';
import { LEVELS, check, verdict } from './src/check.mjs';
const args = process.argv.slice(2), files = args.filter(a => !a.startsWith('--'));
if (!files.length) { console.error('Usage: k8s-manifest-check FILE... (or - for standard input) [--tips]'); process.exit(2); }
let docs;
try { docs = files.flatMap(f => loadAll(readFileSync(f === '-' ? 0 : f, 'utf8'))); } catch (e) { console.error(`Cannot read this: ${e.message}`); process.exit(2); }
const found = check(docs).filter(f => f.level !== 'tip' || args.includes('--tips'));
for (const f of found) console.log(`${LEVELS[f.level].padEnd(14)} ${f.where}\n  ${f.message} [${f.id}]\n  ${f.why}\n`);
console.log(verdict(found));
process.exit(found.some(f => f.level === 'stop') ? 1 : 0);
