#!/usr/bin/env node
/**
 * Proves the module is self-contained: every import in src/ must be a Node
 * builtin, a declared dependency, or a file inside src/ itself. Imports from
 * host-app/, frontend/ or any path above the module root fail the check.
 */
import { readdir, readFile } from 'node:fs/promises';
import { dirname, resolve, relative, isAbsolute, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const moduleRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const srcRoot = resolve(moduleRoot, 'src');
const allowedPackages = new Set(['zod', 'express', 'pg', 'node:*']);
const importPattern = /(?:from\s*|require\s*\(\s*|import\s*\(\s*)['"]([^'"]+)['"]/g;

async function listTypeScriptFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const fullPath = resolve(directory, entry.name);
    if (entry.isDirectory()) files.push(...(await listTypeScriptFiles(fullPath)));
    else if (entry.isFile() && entry.name.endsWith('.ts')) files.push(fullPath);
  }
  return files;
}

function isAllowedPackage(specifier) {
  if (specifier.startsWith('node:')) return true;
  if (specifier.startsWith('.')) return true;
  const packageName = specifier.startsWith('@')
    ? specifier.split('/').slice(0, 2).join('/')
    : specifier.split('/')[0];
  return allowedPackages.has(packageName);
}

function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

const problems = [];
for (const file of await listTypeScriptFiles(srcRoot)) {
  const source = stripComments(await readFile(file, 'utf8'));
  for (const match of source.matchAll(importPattern)) {
    const specifier = match[1];
    if (!specifier) continue;

    if (!isAllowedPackage(specifier)) {
      problems.push(
        `${relative(moduleRoot, file)} imports "${specifier}", which is not a declared dependency`,
      );
      continue;
    }

    if (specifier.startsWith('.')) {
      const target = resolve(dirname(file), specifier);
      const targetRelative = relative(srcRoot, target);
      if (targetRelative.startsWith('..') || isAbsolute(targetRelative)) {
        problems.push(`${relative(moduleRoot, file)} imports outside src/: "${specifier}"`);
      }
    }
  }
}

// Explicit guard for the demo folders named in COPY_CHECKLIST.md.
for (const forbidden of ['host-app', 'frontend']) {
  const pattern = new RegExp(`(?:from|require\\(|import\\()\\s*['"][^'"]*${forbidden}`, 'g');
  for (const file of await listTypeScriptFiles(srcRoot)) {
    const source = stripComments(await readFile(file, 'utf8'));
    if (pattern.test(source)) {
      problems.push(`${relative(moduleRoot, file)} imports from ${forbidden}/`);
    }
  }
}

if (problems.length > 0) {
  console.error('Isolation check failed:');
  for (const problem of problems) console.error(` - ${problem}`);
  process.exit(1);
}

const files = await listTypeScriptFiles(srcRoot);
console.error(`Isolation check passed: ${files.length} files under src/ are self-contained.`);
console.error(`Module root: ${moduleRoot}${sep}`);
