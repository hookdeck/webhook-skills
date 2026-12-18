import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { reviewAndIterate, writeTodoFile } from './reviewer';
import type { Logger, ProviderConfig, ReviewIssue } from './types';

function createSilentLogger(): Logger {
  return {
    info: () => {},
    warn: () => {},
    error: () => {},
    success: () => {},
    debug: () => {},
  };
}

function createTempSkillWorkspace(providerName: string, initialTodo?: string): {
  rootDir: string;
  skillDir: string;
  todoPath: string;
  cleanup: () => void;
} {
  const rootDir = mkdtempSync(join(tmpdir(), 'webhook-skills-test-'));
  const skillDir = join(rootDir, 'skills', `${providerName}-webhooks`);
  mkdirSync(skillDir, { recursive: true });
  const todoPath = join(skillDir, 'TODO.md');
  if (initialTodo !== undefined) {
    writeFileSync(todoPath, initialTodo, 'utf-8');
  }
  return {
    rootDir,
    skillDir,
    todoPath,
    cleanup: () => rmSync(rootDir, { recursive: true, force: true }),
  };
}

function makeIssue(overrides: Partial<ReviewIssue> = {}): ReviewIssue {
  return {
    severity: 'critical',
    category: 'events',
    file: 'skills/postmark-webhooks/references/overview.md',
    description: 'Missing Inbound and SMTP API Error webhook event types',
    suggestedFix: 'Document Inbound and SMTP API Error events',
    ...overrides,
  };
}

const provider: ProviderConfig = {
  name: 'postmark',
  displayName: 'Postmark',
};

async function runTest(name: string, fn: () => Promise<void>): Promise<void> {
  await fn();
  console.log(`PASS: ${name}`);
}

async function main(): Promise<void> {
  await runTest('writeTodoFile removes stale TODO.md when no issues or suggestions remain', async () => {
    const ws = createTempSkillWorkspace('postmark', '# TODO\n\n- [ ] Old issue\n');
    try {
      assert.equal(existsSync(ws.todoPath), true);
      writeTodoFile(ws.skillDir, [], [], false);
      assert.equal(existsSync(ws.todoPath), false);
    } finally {
      ws.cleanup();
    }
  });

  await runTest('writeTodoFile respects dryRun when cleaning up TODO.md', async () => {
    const ws = createTempSkillWorkspace('postmark', '# TODO\n\n- [ ] Old issue\n');
    try {
      writeTodoFile(ws.skillDir, [], [], true);
      assert.equal(existsSync(ws.todoPath), true);
    } finally {
      ws.cleanup();
    }
  });

  await runTest('approved review with 0 issues removes stale TODO.md', async () => {
    const ws = createTempSkillWorkspace('postmark', '# TODO\n\n- [ ] Old resolved issue\n');
    try {
      const result = await reviewAndIterate(
        provider,
        {
          workingDir: ws.rootDir,
          logger: createSilentLogger(),
          maxIterations: 3,
          skipTests: true,
        },
        {
          runValidation: async () => ({ passed: true, errors: [] }),
          runReviewSkill: async () => ({
            success: true,
            output: '',
            reviewResult: { approved: true, issues: [], suggestions: [] },
          }),
          runFixIssues: async () => ({ success: true, output: '' }),
        }
      );

      assert.equal(result.success, true);
      assert.equal(existsSync(ws.todoPath), false);
    } finally {
      ws.cleanup();
    }
  });

  await runTest('approved review with 0 issues and suggestions replaces stale TODO.md issues', async () => {
    const ws = createTempSkillWorkspace('postmark', '# TODO\n\n- [ ] Old resolved issue\n');
    try {
      const result = await reviewAndIterate(
        provider,
        {
          workingDir: ws.rootDir,
          logger: createSilentLogger(),
          maxIterations: 3,
          skipTests: true,
        },
        {
          runValidation: async () => ({ passed: true, errors: [] }),
          runReviewSkill: async () => ({
            success: true,
            output: '',
            reviewResult: {
              approved: true,
              issues: [],
              suggestions: ['Consider adding rate limiting notes'],
            },
          }),
          runFixIssues: async () => ({ success: true, output: '' }),
        }
      );

      assert.equal(result.success, true);
      assert.equal(existsSync(ws.todoPath), true);
      const todo = readFileSync(ws.todoPath, 'utf-8');
      assert.equal(todo.includes('Old resolved issue'), false);
      assert.equal(todo.includes('Consider adding rate limiting notes'), true);
    } finally {
      ws.cleanup();
    }
  });

  await runTest('approved review without pre-existing TODO.md does not create TODO.md for suggestions', async () => {
    const ws = createTempSkillWorkspace('postmark');
    try {
      const result = await reviewAndIterate(
        provider,
        {
          workingDir: ws.rootDir,
          logger: createSilentLogger(),
          maxIterations: 3,
          skipTests: true,
        },
        {
          runValidation: async () => ({ passed: true, errors: [] }),
          runReviewSkill: async () => ({
            success: true,
            output: '',
            reviewResult: {
              approved: true,
              issues: [],
              suggestions: ['Optional improvement'],
            },
          }),
          runFixIssues: async () => ({ success: true, output: '' }),
        }
      );

      assert.equal(result.success, true);
      assert.equal(existsSync(ws.todoPath), false);
    } finally {
      ws.cleanup();
    }
  });

  await runTest('runs final verification pass after last fix iteration so resolved issues are omitted from TODO.md', async () => {
    const ws = createTempSkillWorkspace('postmark');
    let reviewCall = 0;
    let fixCalls = 0;
    const resolvedIssue = makeIssue({
      severity: 'major',
      description: 'Missing Inbound and SMTP API Error events',
    });
    const secondMajor = makeIssue({
      severity: 'major',
      file: 'skills/postmark-webhooks/references/setup.md',
      description: 'Outdated setup screenshot step',
    });
    const remainingMinor = makeIssue({
      severity: 'minor',
      file: 'skills/postmark-webhooks/examples/nextjs/package.json',
      description: 'Next.js version can be updated',
    });

    try {
      const result = await reviewAndIterate(
        provider,
        {
          workingDir: ws.rootDir,
          logger: createSilentLogger(),
          maxIterations: 1,
          skipTests: true,
        },
        {
          runValidation: async () => ({ passed: true, errors: [] }),
          runFixIssues: async () => {
            fixCalls++;
            return { success: true, output: '' };
          },
          runReviewSkill: async () => {
            reviewCall++;
            if (reviewCall === 1) {
              return {
                success: true,
                output: '',
                reviewResult: {
                  approved: false,
                  issues: [resolvedIssue, secondMajor, remainingMinor],
                  suggestions: [],
                },
              };
            }
            // Post-fix verification pass: both major issues were fixed; only minor remains
            return {
              success: true,
              output: '',
              reviewResult: {
                approved: false,
                issues: [remainingMinor],
                suggestions: [],
              },
            };
          },
        }
      );

      assert.equal(fixCalls, 1);
      assert.equal(reviewCall, 2);
      assert.equal(result.success, true);
      assert.deepEqual(result.remainingIssues, [remainingMinor]);
      const todo = readFileSync(ws.todoPath, 'utf-8');
      assert.equal(todo.includes('Missing Inbound and SMTP API Error events'), false);
      assert.equal(todo.includes('Outdated setup screenshot step'), false);
      assert.equal(todo.includes('Next.js version can be updated'), true);
    } finally {
      ws.cleanup();
    }
  });

  await runTest('final verification pass deletes stale TODO.md if last fix resolved all issues', async () => {
    const ws = createTempSkillWorkspace('postmark', '# TODO\n\n- [ ] Old issue\n');
    let reviewCall = 0;
    const resolvedIssue1 = makeIssue({ severity: 'critical', description: 'Critical issue' });

    try {
      const result = await reviewAndIterate(
        provider,
        {
          workingDir: ws.rootDir,
          logger: createSilentLogger(),
          maxIterations: 1,
          skipTests: true,
        },
        {
          runValidation: async () => ({ passed: true, errors: [] }),
          runFixIssues: async () => ({ success: true, output: '' }),
          runReviewSkill: async () => {
            reviewCall++;
            if (reviewCall === 1) {
              return {
                success: true,
                output: '',
                reviewResult: {
                  approved: false,
                  issues: [resolvedIssue1],
                  suggestions: [],
                },
              };
            }
            return {
              success: true,
              output: '',
              reviewResult: {
                approved: true,
                issues: [],
                suggestions: [],
              },
            };
          },
        }
      );

      assert.equal(reviewCall, 2);
      assert.equal(result.success, true);
      assert.equal(existsSync(ws.todoPath), false);
    } finally {
      ws.cleanup();
    }
  });

  await runTest('final verification pass writes only still-unfixed issues when thresholds still fail', async () => {
    const ws = createTempSkillWorkspace('postmark');
    let reviewCall = 0;
    const fixedIssue = makeIssue({ severity: 'critical', description: 'Fixed critical issue' });
    const unfixedIssue1 = makeIssue({ severity: 'critical', description: 'Still unfixed issue 1' });
    const unfixedIssue2 = makeIssue({ severity: 'critical', description: 'Still unfixed issue 2' });

    try {
      const result = await reviewAndIterate(
        provider,
        {
          workingDir: ws.rootDir,
          logger: createSilentLogger(),
          maxIterations: 1,
          skipTests: true,
        },
        {
          runValidation: async () => ({ passed: true, errors: [] }),
          runFixIssues: async () => ({ success: true, output: '' }),
          runReviewSkill: async () => {
            reviewCall++;
            if (reviewCall === 1) {
              return {
                success: true,
                output: '',
                reviewResult: {
                  approved: false,
                  issues: [fixedIssue, unfixedIssue1, unfixedIssue2],
                  suggestions: [],
                },
              };
            }
            return {
              success: true,
              output: '',
              reviewResult: {
                approved: false,
                issues: [unfixedIssue1, unfixedIssue2],
                suggestions: [],
              },
            };
          },
        }
      );

      assert.equal(reviewCall, 2);
      assert.equal(result.success, false);
      assert.deepEqual(result.remainingIssues, [unfixedIssue1, unfixedIssue2]);
      const todo = readFileSync(ws.todoPath, 'utf-8');
      assert.equal(todo.includes('Fixed critical issue'), false);
      assert.equal(todo.includes('Still unfixed issue 1'), true);
      assert.equal(todo.includes('Still unfixed issue 2'), true);
    } finally {
      ws.cleanup();
    }
  });

  console.log('All reviewer tests passed!');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
