import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SMART_JS = fs.readFileSync(path.join(ROOT, 'js', 'smart-inventory-importer.js'), 'utf8');

function section(startMarker, endMarker) {
    const start = SMART_JS.indexOf(startMarker);
    assert.ok(start >= 0, `missing marker: ${startMarker}`);
    if (!endMarker) return SMART_JS.slice(start);
    const end = SMART_JS.indexOf(endMarker, start);
    assert.ok(end > start, `missing end marker: ${endMarker}`);
    return SMART_JS.slice(start, end);
}

test('DFG1: duplicate file guard helpers exist', function () {
    assert.match(SMART_JS, /_hashFile\(file\)/, 'should define _hashFile');
    assert.match(SMART_JS, /_isDuplicateImportFile\(hash, scope\)/, 'should define _isDuplicateImportFile');
    assert.match(SMART_JS, /_markImportFileSaved\(hash, name, scope\)/, 'should define _markImportFileSaved');
    assert.match(SMART_JS, /_fileScopeKey\(scope\)/, 'should define _fileScopeKey');
});

test('DFG2: file fingerprint uses SHA-256 over file content', function () {
    const hashSection = section('async _hashFile(file)', '_isDuplicateImportFile');
    assert.match(hashSection, /arrayBuffer\(\)/, 'should read file bytes');
    assert.match(hashSection, /crypto\.subtle\.digest\('SHA-256'/, 'should use SHA-256 digest');
});

test('DFG3: imported file history is persisted in localStorage', function () {
    assert.match(SMART_JS, /_importedFilesKey:\s*'lesoul_imported_files_v1'/, 'should define storage key');
    assert.match(SMART_JS, /localStorage\.setItem\(this\._importedFilesKey/, 'should persist history');
});

test('DFG4: analysis is blocked when the same file was already saved', function () {
    const analysisSection = section('startAnalysis(target)', '_hydrateRemotePreview');
    const hashIdx = analysisSection.indexOf('await this._hashFile(file)');
    const dupIdx = analysisSection.indexOf("_isDuplicateImportFile(fileHash, 'smart:all')");
    const analyzeIdx = analysisSection.indexOf('this.analyze(data, file.name)');
    assert.ok(hashIdx >= 0, 'should hash the selected file');
    assert.ok(dupIdx > hashIdx, 'should check duplicate after hashing');
    assert.ok(analyzeIdx > dupIdx, 'should block before analysis when duplicate');
    assert.match(analysisSection, /이미 저장한 파일입니다/, 'should warn about duplicate file');
});

test('DFG5: save is blocked when the same file was already saved for the same target', function () {
    const saveSection = section('async savePreview(target)', '_setSaveButtonsDisabled(disabled)');
    const dupIdx = saveSection.indexOf('this._isDuplicateImportFile(previewHash, previewScope)');
    const execIdx = saveSection.indexOf('await this._executeSave(preview, target,');
    assert.ok(dupIdx >= 0, 'should check duplicate before saving');
    assert.ok(execIdx > dupIdx, 'duplicate check must run before _executeSave');
    assert.match(saveSection, /이미 저장한 파일입니다/, 'should warn about duplicate file');
});

test('DFG6: file is marked as saved only after a successful save', function () {
    const saveSection = section('async savePreview(target)', '_setSaveButtonsDisabled(disabled)');
    const execIdx = saveSection.indexOf('await this._executeSave(preview, target,');
    const markIdx = saveSection.indexOf('this._markImportFileSaved(previewHash, preview._fileName, previewScope)');
    assert.ok(execIdx >= 0, 'should call _executeSave');
    assert.ok(markIdx > execIdx, 'should mark file after _executeSave resolves');
    const between = saveSection.slice(execIdx, markIdx);
    assert.doesNotMatch(between, /catch\s*\(/, 'mark must not be inside the catch block');
    assert.match(between, /saveFailed/, 'mark must be skipped when the save reported errors');
});

test('DFG9: progress UI exposes percent and bar elements', function () {
    assert.match(SMART_JS, /id="smartImportProgress"/, 'should render progress container');
    assert.match(SMART_JS, /id="smartImportProgressBar"/, 'should render progress bar');
    assert.match(SMART_JS, /id="smartImportProgressPercent"/, 'should render percent label');
});

test('DFG10: progress is updated during analysis and save', function () {
    assert.match(SMART_JS, /_updateProgress\(percent, label\)/, 'should define _updateProgress');
    const analysisSection = section('startAnalysis(target)', 'readAsArrayBuffer(file);');
    assert.match(analysisSection, /_updateProgress\(10, '파일 읽는 중/, 'analysis should start progress at file read');
    assert.match(analysisSection, /_updateProgress\(100, '분석 완료'\)/, 'analysis should finish at 100%');
    const execSection = section('async _executeSave(preview, target, onProgress)', '_isRemoteMode()');
    assert.match(execSection, /progress\(10, '저장 준비 중/, 'save should report early progress');
    assert.match(execSection, /progress\(100, '저장 완료'\)/, 'save should finish at 100%');
});

test('DFG11: import history can be reset by the user', function () {
    assert.match(SMART_JS, /resetImportHistory\(\)/, 'should define resetImportHistory');
    const resetSection = section('resetImportHistory()', '_updateProgress(percent, label)');
    assert.match(resetSection, /localStorage\.removeItem\(this\._importedFilesKey\)/, 'reset should clear stored history');
});

test('DFG12: inventory apply runs in parallel batches with live progress', function () {
    const invStart = SMART_JS.indexOf('재고 반영 준비 중');
    assert.ok(invStart > 0, 'should announce inventory stage');
    const invSection = SMART_JS.slice(invStart, SMART_JS.indexOf('// Save customers', invStart));
    assert.match(invSection, /const concurrency = 8;/, 'should limit concurrency to 8');
    assert.match(invSection, /Promise\.allSettled\(/, 'should update products in parallel batches');
    assert.match(invSection, /progress\(percent, `재고 반영 중/, 'should report progress while applying inventory');
    assert.doesNotMatch(invSection, /for\s*\(const row of extractedData\.inventoryRows\)[\s\S]*await DB\.updateProductAsync/, 'must not await per row sequentially');
});

test('DFG7: guard scope is isolated per store', function () {
    const scopeSection = section('_fileScopeKey(scope)', '_readImportedFiles');
    assert.match(scopeSection, /activeMembership\?\.storeId/, 'scope should include active store id');
    assert.match(scopeSection, /@/, 'scope key should be composed with separator');
});

test('DFG8: guard never exposes tokens or full identifiers', function () {
    const guardSection = section('// ==================== Duplicate file guard', 'startAnalysis(target)');
    assert.doesNotMatch(guardSection, /service_role|apikey|access_token|password/i, 'guard must not reference secrets');
    assert.doesNotMatch(guardSection, /console\.log/, 'guard must not log file contents');
});
