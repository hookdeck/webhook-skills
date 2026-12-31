/**
 * Generate and review prompts must keep the package-manager lookup authoritative.
 * A looked-up pin such as next@16.1.6 stays in the prompt, and the model is told
 * not to replace it from training data.
 */
import assert from 'node:assert/strict';
import { buildPromptReplacements, loadPrompt, setCachedVersions } from './lib/cli';

setCachedVersions({
  npm: { next: '16.1.6', express: '5.1.0' },
  pip: { fastapi: '0.115.6' },
});

const replacements = buildPromptReplacements({
  name: 'example',
  displayName: 'Example',
});
const generate = loadPrompt('generate-skill.md', replacements);
const review = loadPrompt('review-skill.md', replacements);

function assertKeepsLookedUpVersion(text: string, label: string): void {
  assert.ok(
    text.includes('| `next` | 16.1.6 |'),
    `${label} prompt dropped the looked-up next@16.1.6 pin`,
  );
}

assertKeepsLookedUpVersion(generate, 'generate');
assertKeepsLookedUpVersion(review, 'review');

assert.match(generate, /are AUTHORITATIVE/i);
assert.match(generate, /Do not override based on training data/i);
assert.match(generate, /re-query the package manager/i);

assert.match(
  review,
  /Do not flag a version that matches the lookup table/i,
);
assert.match(review, /training data/i);
assert.match(review, /re-query the package manager/i);
