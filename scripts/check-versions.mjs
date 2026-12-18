#!/usr/bin/env node
// Fails when lib/versions.ts and the README version mentions drift apart.
import { readFileSync } from 'node:fs';

const versionsSrc = readFileSync('lib/versions.ts', 'utf8');
const readme = readFileSync('README.md', 'utf8');
const helmStack = readFileSync('lib/helm-stack.ts', 'utf8');

const found = [...versionsSrc.matchAll(/'([^']+)'/g)].map((m) => m[1]);
const missing = found.filter((v) => !readme.includes(v));

let failed = false;
if (missing.length > 0) {
  console.error(`README.md is missing version strings from lib/versions.ts: ${missing.join(', ')}`);
  failed = true;
}
if (!helmStack.includes('CHART_VERSIONS.')) {
  console.error('lib/helm-stack.ts must consume CHART_VERSIONS from lib/versions.ts');
  failed = true;
}

if (failed) {
  process.exit(1);
}
console.log(`Versions OK: ${found.length} pinned values present in README.md`);
