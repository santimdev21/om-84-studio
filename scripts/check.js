#!/usr/bin/env node
'use strict';

/**
 * OM-84 Studio — Verificación única del repositorio (T17.1)
 *
 * Uso: node scripts/check.js
 *
 * Ejecuta en orden:
 *   1. `node --check` sobre todos los `.js` de scripts/, js/, tests/ y assets/.
 *   2. Validación JSON de los modelos en assets/models/.
 *   3. Todas las suites tests/*.test.js en orden alfabético.
 *
 * Sale con código 0 solo si todo pasa.
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const JS_ROOTS = ['scripts', 'js', 'tests', 'assets'];
const SKIP_DIRS = new Set(['node_modules', 'training', '.git']);
const JSON_MODELS = [
  'assets/models/om84-harmonics.json',
  'assets/models/om84-neural-weights.json',
];

function walkFiles(dir, predicate, out) {
  if (!fs.existsSync(dir)) return;
  const entries = fs.readdirSync(dir, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      walkFiles(path.join(dir, entry.name), predicate, out);
    } else if (entry.isFile() && predicate(entry.name)) {
      out.push(path.join(dir, entry.name));
    }
  }
}

function toRelative(absPath) {
  return path.relative(ROOT, absPath).split(path.sep).join('/');
}

function runCommand(args, options) {
  return spawnSync(process.execPath, args, Object.assign({
    cwd: ROOT,
    encoding: 'utf8',
  }, options || {}));
}

function main() {
  let failures = 0;

  // 1. Sintaxis JS (`node --check`)
  const jsFiles = [];
  for (const relRoot of JS_ROOTS) {
    walkFiles(path.join(ROOT, relRoot), (name) => name.endsWith('.js'), jsFiles);
  }
  jsFiles.sort((a, b) => toRelative(a).localeCompare(toRelative(b)));

  let syntaxFailed = 0;
  for (const file of jsFiles) {
    const result = runCommand(['--check', file]);
    if (result.status !== 0) {
      syntaxFailed += 1;
      failures += 1;
      console.error(`[FAIL] node --check ${toRelative(file)}`);
      if (result.stderr) console.error(result.stderr.trim());
    }
  }
  if (syntaxFailed === 0) {
    console.log(`[PASS] node --check ${jsFiles.length}/${jsFiles.length} archivos JS`);
  } else {
    console.log(`[FAIL] node --check ${jsFiles.length - syntaxFailed}/${jsFiles.length} archivos JS`);
  }

  // 2. Modelos JSON
  let jsonFailed = 0;
  for (const relFile of JSON_MODELS) {
    const absFile = path.join(ROOT, relFile);
    try {
      const parsed = JSON.parse(fs.readFileSync(absFile, 'utf8'));
      if (!parsed || typeof parsed !== 'object') throw new Error('contenido no objeto');
      console.log(`[PASS] JSON ${relFile}`);
    } catch (err) {
      jsonFailed += 1;
      failures += 1;
      console.error(`[FAIL] JSON ${relFile}: ${err.message}`);
    }
  }
  if (jsonFailed === 0) {
    console.log(`[PASS] JSON ${JSON_MODELS.length}/${JSON_MODELS.length} modelos`);
  }

  // 3. Suites de pruebas
  const testsDir = path.join(ROOT, 'tests');
  let suites = [];
  if (fs.existsSync(testsDir)) {
    suites = fs.readdirSync(testsDir)
      .filter((name) => name.endsWith('.test.js'))
      .sort((a, b) => a.localeCompare(b))
      .map((name) => path.join(testsDir, name));
  }

  let suitesFailed = 0;
  for (const suite of suites) {
    const relSuite = toRelative(suite);
    const result = spawnSync(process.execPath, [suite], {
      cwd: ROOT,
      stdio: 'inherit',
    });
    if (result.status === 0) {
      console.log(`[PASS] ${relSuite}`);
    } else {
      suitesFailed += 1;
      failures += 1;
      console.error(`[FAIL] ${relSuite} (exit ${result.status === null ? 'null' : result.status})`);
    }
  }

  if (suites.length === 0) {
    failures += 1;
    console.error('[FAIL] No se encontraron suites tests/*.test.js');
  } else if (suitesFailed === 0) {
    console.log(`[PASS] Suites ${suites.length}/${suites.length}`);
  } else {
    console.log(`[FAIL] Suites ${suites.length - suitesFailed}/${suites.length}`);
  }

  if (failures > 0) {
    console.error(`\nRESULTADO: FAIL (${failures} fallo${failures === 1 ? '' : 's'})`);
    process.exit(1);
  }
  console.log(`\nRESULTADO: PASS (${jsFiles.length} archivos JS, ${JSON_MODELS.length} modelos JSON, ${suites.length} suites)`);
}

main();
