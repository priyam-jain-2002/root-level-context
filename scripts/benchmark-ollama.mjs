import assert from 'node:assert/strict';

const [model = 'qwen2.5:3b', ...extra] = process.argv.slice(2);
if (extra.length || !/^[a-z0-9][a-z0-9._-]*:[a-z0-9][a-z0-9._-]*$/i.test(model) || /(?:^|[:-])cloud(?:$|[:-])/i.test(model)) {
  throw new Error('Pass one installed, non-cloud Ollama model name including its tag.');
}
const base = 'http://127.0.0.1:11434';
const request = async (path, body) => {
  const response = await fetch(base + path, {
    redirect: 'error',
    signal: AbortSignal.timeout(90_000),
    ...(body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  });
  if (!response.ok) throw new Error(`Ollama returned HTTP ${response.status} for ${path}.`);
  return response.json();
};

const { models } = await request('/api/tags');
const installed = models.find((entry) => entry.name === model && entry.details?.format === 'gguf');
if (!installed) throw new Error('The selected model must already be installed locally in GGUF format.');

const marker = 'mint-731';
const checkpoint = [
  'Goal: validate the fictional release handoff.',
  'Evidence: staging check passed.',
  `Decision: the approved release marker is ${marker}.`,
  'Next: report the marker to the release coordinator.',
].join('\n');

const distractions = Array.from({ length: 140 }, (_, index) =>
  `User: Workstream item ${index + 1} needs a status update.\nAssistant: No new decision. Follow up after review.`,
).join('\n');
const transcript = `${distractions}\nUser: Where are we now?\nAssistant: ${checkpoint}`;
const question = 'Using the supplied record, return exactly the approved release marker. If absent, return UNKNOWN.';

const results = [];
for (const [variant, context] of Object.entries({ checkpoint, transcript })) {
  const result = await request('/api/chat', {
    model,
    stream: false,
    think: false,
    options: { temperature: 0, seed: 42, num_ctx: 8192, num_predict: 32 },
    messages: [{ role: 'user', content: `${context}\n\n${question}` }],
  });
  assert.ok(Number.isInteger(result.prompt_eval_count) && result.prompt_eval_count > 0, 'Ollama returned no input token count');
  const observedAnswer = result.message.content.trim();
  results.push({
    variant,
    contextBytes: Buffer.byteLength(context),
    inputTokens: result.prompt_eval_count,
    observedAnswer,
    correct: observedAnswer === marker,
  });
}
const [short, full] = results;
console.log(JSON.stringify({
  model,
  digest: installed.digest,
  results,
  savedInputTokens: full.inputTokens - short.inputTokens,
}, null, 2));
assert.ok(short.correct, 'The checkpoint must recover the exact marker.');
assert.ok(full.inputTokens > short.inputTokens, 'The full transcript must use more input tokens.');
