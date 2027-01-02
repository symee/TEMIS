#!/usr/bin/env node
'use strict';
/**
 * Static regression gate for TEMIS frontend shells.
 * Fail CI if known-bad patterns return.
 *
 *   node scripts/frontend-security-gate.js
 */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const files = [
  'index.html',
  'exam-editor.html',
  'template-designer.html',
  'verify.html',
  'sw.js',
  'temis-shared.js'
];

const errors = [];
const warnings = [];

function read(rel) {
  const p = path.join(root, rel);
  if (!fs.existsSync(p)) {
    errors.push(`missing file: ${rel}`);
    return '';
  }
  return fs.readFileSync(p, 'utf8');
}

const sw = read('sw.js');
if (sw && !sw.includes('vendor/purify.min.js')) {
  errors.push('sw.js SHELL_ASSETS must include ./vendor/purify.min.js');
}
if (sw && !/CACHE_VERSION\s*=\s*'temis-shell-/.test(sw)) {
  warnings.push('sw.js CACHE_VERSION format unexpected');
}

const purifyPath = path.join(root, 'vendor/purify.min.js');
if (!fs.existsSync(purifyPath)) {
  errors.push('vendor/purify.min.js is missing');
}

for (const rel of ['index.html', 'exam-editor.html', 'template-designer.html']) {
  const t = read(rel);
  if (!t) continue;
  if (!t.includes('purify.min.js') && !t.includes('DOMPurify')) {
    errors.push(`${rel}: DOMPurify (purify.min.js) not referenced`);
  }
  // Access token must not be written to localStorage as primary store
  if (/localStorage\.setItem\(\s*["']temis\.apiToken["']/.test(t)) {
    errors.push(`${rel}: must not set temis.apiToken in localStorage`);
  }
}

const index = read('index.html');
if (index) {
  if (!index.includes('function clearAuthArtifacts')) {
    errors.push('index.html: clearAuthArtifacts() required');
  }
  if (!index.includes('function sanitizeHtml')) {
    errors.push('index.html: sanitizeHtml() required');
  }
  if (!index.includes('Idempotency-Key') && !index.includes('idempotency')) {
    warnings.push('index.html: Idempotency-Key helper not detected');
  }
  // ban classic dangerous pattern: onclick="fn('${...id}')" without jsStr nearby on same line
  const lines = index.split(/\n/);
  let hits = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/onclick\s*=\s*["'][^"']*\$\{[^}]*\.(id|studentId|schoolId)[^}]*\}/.test(line)
        && !line.includes('jsStr(')) {
      hits++;
      if (hits <= 5) {
        errors.push(`index.html:${i + 1}: onclick interpolates id without jsStr`);
      }
    }
  }
  if (hits > 5) errors.push(`index.html: ${hits - 5} more onclick id interpolation issues`);
}

if (warnings.length) {
  console.log('Warnings:');
  warnings.forEach((w) => console.log('  -', w));
}
if (errors.length) {
  console.error('Frontend security gate FAILED:');
  errors.forEach((e) => console.error('  -', e));
  process.exit(1);
}
console.log('Frontend security gate OK');
process.exit(0);
