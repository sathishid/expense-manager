const test = require('node:test');
const assert = require('node:assert/strict');
const { TRANSCRIPTION_PROMPT, parseGeminiOutput } = require('../src/gemini');

test('prioritizes verbatim Tamil words over context-based substitutions', () => {
  assert.match(TRANSCRIPTION_PROMPT, /word-for-word transcription/);
  assert.match(TRANSCRIPTION_PROMPT, /காலை டிபன் 80 ரூபாய்.*காலை டிபன் 80 ரூபாய்/s);
  assert.match(TRANSCRIPTION_PROMPT, /காலை.*நைட்/);
});

test('parses a fenced Gemini JSON response and normalizes supported values', () => {
  const result = parseGeminiOutput(`\`\`\`json
{"transcript":"இருநூறு ரூபாய் உணவு","expense":{"amount":200,"category":"Food","description":"Lunch"}}
\`\`\``);

  assert.deepEqual(result, {
    transcript: 'இருநூறு ரூபாய் உணவு',
    expense: { amount: 200, category: 'Food', description: 'Lunch' },
  });
});

test('uses null for unsupported extracted amount and category', () => {
  const result = parseGeminiOutput('{"transcript":"Bought something","expense":{"amount":"unknown","category":"Shopping","description":7}}');
  assert.deepEqual(result, {
    transcript: 'Bought something',
    expense: { amount: null, category: null, description: '' },
  });
});

test('rejects malformed or incomplete Gemini output', () => {
  assert.throws(() => parseGeminiOutput('not JSON'), /JSON object/);
  assert.throws(() => parseGeminiOutput('{"transcript":"","expense":{}}'), /missing transcript/);
});
