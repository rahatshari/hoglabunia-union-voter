import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clearMemoryPdfCacheForTest,
  encodePdfCloudKey,
  hasValidPdfHeader,
  joinBase64ChunksToBytes,
  loadOfflinePdfFile,
  resolvePdfForVoter,
  saveOfflinePdfFile,
  splitBytesIntoBase64Chunks,
} from './offlinePdfStore';
import { sanitizeVoterForCloud } from './cloudVillageStore';

test('offlinePdfStore validates %PDF- headers and round-trips base64 chunks cleanly', () => {
  const samplePdfBytes = new TextEncoder().encode('%PDF-1.7\n%Sample EC Voter PDF content 1234567890\n%%EOF');
  assert.equal(hasValidPdfHeader(samplePdfBytes), true);

  const htmlFallback = new TextEncoder().encode('<!DOCTYPE html><html><body>SPA</body></html>');
  assert.equal(hasValidPdfHeader(htmlFallback), false);

  const chunks = splitBytesIntoBase64Chunks(samplePdfBytes, 16);
  assert.ok(chunks.length >= 2);
  const restored = joinBase64ChunksToBytes(chunks);
  assert.deepEqual(Array.from(restored), Array.from(samplePdfBytes));

  assert.equal(encodePdfCloudKey('pdf/123.45#a$b[0]'), 'pdf_123_45_a_b_0_');
});

test('resolvePdfForVoter returns cached offline PDF immediately and sanitizeVoterForCloud preserves PDF box coordinates', async () => {
  clearMemoryPdfCacheForTest();

  const pdfBytes = new TextEncoder().encode('%PDF-1.4\nTestPage\n%%EOF');
  const blob = new Blob([pdfBytes], { type: 'application/pdf' });
  await saveOfflinePdfFile('pdf_hogla_male_01', 'hogla_male.pdf', blob, 'local');

  const localHit = await loadOfflinePdfFile('pdf_hogla_male_01');
  assert.ok(localHit);
  assert.equal(localHit.fileName, 'hogla_male.pdf');

  const sanitized = sanitizeVoterForCloud(
    {
      serialNo: '০০১',
      name: 'মোঃ করিম',
      gender: 'পুরুষ',
      _pdfFileId: 'pdf_hogla_male_01',
      _pdfFileName: 'hogla_male.pdf',
      _pdfPageNum: 4,
      _pdfBox: { x: 0.123456, y: 0.234567, w: 0.31234, h: 0.14567 },
      _pdfUrl: './pdfs/hogla_male.pdf',
    },
    'হোগলাবুনিয়া',
    '০৪'
  );

  assert.equal(sanitized._pdfFileId, 'pdf_hogla_male_01');
  assert.equal(sanitized._pdfFileName, 'hogla_male.pdf');
  assert.equal(sanitized._pdfPageNum, 4);
  assert.equal(sanitized._pdfUrl, './pdfs/hogla_male.pdf');
  assert.deepEqual(sanitized._pdfBox, { x: 0.1235, y: 0.2346, w: 0.3123, h: 0.1457 });

  const resolved = await resolvePdfForVoter(sanitized);
  assert.ok(resolved);
  assert.equal(resolved.fileId, 'pdf_hogla_male_01');
  assert.equal(resolved.source, 'local');
});
