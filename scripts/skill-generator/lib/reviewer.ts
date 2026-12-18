/**
 * Review and iteration logic for skills
 */

import { readFileSync, writeFileSync, existsSync, unlinkSync } from 'fs';
import { join } from 'path';
import type {
  ProviderConfig,
  Logger,
  PhaseResult,
  ReviewResult,
  ReviewIssue,
} from './types';
import { runReviewSkill, runFixIssues } from './cli';
import { runTests, runValidation } from './generator';

export interface ReviewAndIterateDeps {
  runReviewSkill: typeof runReviewSkill;
  runFixIssues: typeof runFixIssues;
  runTests: typeof runTests;
  runValidation: typeof runValidation;
}

const DEFAULT_DEPS: ReviewAndIterateDeps = {
  runReviewSkill,
  runFixIssues,
  runTests,
  runValidation,
};

/**
 * Thresholds for accepting a skill
 */
export const ACCEPTANCE_THRESHOLDS = {
  maxCritical: 0,    // No critical issues allowed
  maxMajor: 1,       // At most 1 major issue
  maxMinor: 2,       // At most 2 minor issues
  maxTotal: 5,       // At most 5 issues total
};

export interface ReviewAndIterateOptions {
  workingDir: string;
  logger: Logger;
  dryRun?: boolean;
  skipTests?: boolean;
  skipReview?: boolean;
  maxIterations: number;
  model?: string;
  cliTool?: string;
  parallel?: boolean;
}

export interface ReviewAndIterateResult {
  success: boolean;
  validation: PhaseResult;
  testing: PhaseResult;
  review: PhaseResult;
  iterations: number;
  issuesFound: number;
  issuesFixed: number;
  remainingIssues?: ReviewIssue[];
}

/**
 * Check if issues are within acceptance thresholds
 */
function issuesWithinThresholds(issues: ReviewIssue[]): boolean {
  const critical = issues.filter(i => i.severity === 'critical').length;
  const major = issues.filter(i => i.severity === 'major').length;
  const minor = issues.filter(i => i.severity === 'minor').length;
  const total = issues.length;
  
  return (
    critical <= ACCEPTANCE_THRESHOLDS.maxCritical &&
    major <= ACCEPTANCE_THRESHOLDS.maxMajor &&
    minor <= ACCEPTANCE_THRESHOLDS.maxMinor &&
    total <= ACCEPTANCE_THRESHOLDS.maxTotal
  );
}

/**
 * Read existing TODO.md from skill directory
 */
function readTodoFile(skillDir: string): string | null {
  const todoPath = join(skillDir, 'TODO.md');
  if (existsSync(todoPath)) {
    return readFileSync(todoPath, 'utf-8');
  }
  return null;
}

/**
 * Write TODO.md with remaining issues, or remove a stale TODO.md when none remain.
 */
export function writeTodoFile(
  skillDir: string, 
  issues: ReviewIssue[], 
  suggestions: string[],
  dryRun?: boolean
): void {
  const todoPath = join(skillDir, 'TODO.md');
  if (issues.length === 0 && suggestions.length === 0) {
    if (!dryRun && existsSync(todoPath)) {
      unlinkSync(todoPath);
    }
    return; // Nothing to write
  }
  
  const timestamp = new Date().toISOString().split('T')[0];
  
  let content = `# TODO - Known Issues and Improvements\n\n`;
  content += `*Last updated: ${timestamp}*\n\n`;
  content += `These items were identified during automated review but are acceptable for merge.\n`;
  content += `Contributions to address these items are welcome.\n\n`;
  
  if (issues.length > 0) {
    content += `## Issues\n\n`;
    
    const critical = issues.filter(i => i.severity === 'critical');
    const major = issues.filter(i => i.severity === 'major');
    const minor = issues.filter(i => i.severity === 'minor');
    
    if (critical.length > 0) {
      content += `### Critical\n\n`;
      for (const issue of critical) {
        content += `- [ ] **${issue.file}**: ${issue.description}\n`;
        if (issue.suggestedFix) {
          content += `  - Suggested fix: ${issue.suggestedFix}\n`;
        }
      }
      content += `\n`;
    }
    
    if (major.length > 0) {
      content += `### Major\n\n`;
      for (const issue of major) {
        content += `- [ ] **${issue.file}**: ${issue.description}\n`;
        if (issue.suggestedFix) {
          content += `  - Suggested fix: ${issue.suggestedFix}\n`;
        }
      }
      content += `\n`;
    }
    
    if (minor.length > 0) {
      content += `### Minor\n\n`;
      for (const issue of minor) {
        content += `- [ ] **${issue.file}**: ${issue.description}\n`;
        if (issue.suggestedFix) {
          content += `  - Suggested fix: ${issue.suggestedFix}\n`;
        }
      }
      content += `\n`;
    }
  }
  
  if (suggestions.length > 0) {
    content += `## Suggestions\n\n`;
    for (const suggestion of suggestions) {
      content += `- [ ] ${suggestion}\n`;
    }
    content += `\n`;
  }
  
  if (!dryRun) {
    writeFileSync(todoPath, content, 'utf-8');
  }
}

/**
 * Apply a parsed review verdict: update or remove TODO.md when accepted, or
 * signal that another fix pass is needed.
 */
function applyReviewOutcome(
  skillDir: string,
  result: ReviewResult,
  logger: Logger,
  dryRun?: boolean
): { reviewResult: PhaseResult; needsFix: boolean } {
  const issues = result.issues;
  const criticalIssues = issues.filter(i => i.severity === 'critical');
  const majorIssues = issues.filter(i => i.severity === 'major');
  const minorIssues = issues.filter(i => i.severity === 'minor');
  const issuesSummary = `${criticalIssues.length} critical, ${majorIssues.length} major, ${minorIssues.length} minor`;

  // Approval only short-circuits when there is nothing left to fix; an
  // "approved" verdict that still lists issues goes through the thresholds.
  if (result.approved && issues.length === 0) {
    if (existsSync(join(skillDir, 'TODO.md'))) {
      writeTodoFile(skillDir, [], result.suggestions, dryRun);
    }
    logger.success('Review passed!');
    return {
      reviewResult: {
        passed: true,
        details: `Approved with ${result.suggestions.length} suggestions`,
      },
      needsFix: false,
    };
  }

  // Check if issues are within acceptance thresholds
  if (issuesWithinThresholds(issues)) {
    writeTodoFile(skillDir, issues, result.suggestions, dryRun);
    logger.success(`Review accepted within thresholds: ${issuesSummary}`);
    logger.info(`Remaining issues written to TODO.md`);
    return {
      reviewResult: {
        passed: true,
        details: `Accepted within thresholds (${issuesSummary})`,
      },
      needsFix: false,
    };
  }

  logger.warn(`Review found issues: ${issuesSummary}`);
  for (const issue of issues) {
    logger.warn(`  [${issue.severity}] ${issue.file}: ${issue.description}`);
  }

  return {
    reviewResult: {
      passed: false,
      details: `Found ${issuesSummary} (exceeds thresholds)`,
    },
    needsFix: true,
  };
}

/**
 * Run tests and review with iteration loop
 */
export async function reviewAndIterate(
  provider: ProviderConfig,
  options: ReviewAndIterateOptions,
  depsOverride?: Partial<ReviewAndIterateDeps>
): Promise<ReviewAndIterateResult> {
  const { workingDir, logger, dryRun, skipTests, skipReview, maxIterations, model, cliTool, parallel } = options;
  const deps: ReviewAndIterateDeps = { ...DEFAULT_DEPS, ...depsOverride };
  
  logger.info(`Starting review for ${provider.displayName || provider.name}`);
  logger.info(`Acceptance thresholds: critical=${ACCEPTANCE_THRESHOLDS.maxCritical}, major≤${ACCEPTANCE_THRESHOLDS.maxMajor}, minor≤${ACCEPTANCE_THRESHOLDS.maxMinor}, total≤${ACCEPTANCE_THRESHOLDS.maxTotal}`);
  
  // Check for existing TODO.md from previous runs
  const skillDir = join(workingDir, 'skills', `${provider.name}-webhooks`);
  let existingTodo = readTodoFile(skillDir);
  if (existingTodo) {
    logger.info(`Found existing TODO.md with issues from previous run`);
  }
  
  let iteration = 0;
  let iterationsRun = 0;  // `iteration` isn't incremented on a successful break
  let totalIssuesFound = 0;
  let totalIssuesFixed = 0;
  let validationResult: PhaseResult = { passed: false, details: 'Not run' };
  let testingResult: PhaseResult = { passed: true, details: 'Skipped' };
  let reviewResult: PhaseResult = { passed: true, details: 'Skipped' };
  let lastReviewIssues: ReviewIssue[] = [];
  let ranFixesSinceLastCheck = false;
  
  while (iteration < maxIterations) {
    logger.info(`--- Iteration ${iteration + 1}/${maxIterations} ---`);
    iterationsRun = iteration + 1;
    existingTodo = readTodoFile(skillDir);
    
    // Phase 0: Deterministic checks (the same ones CI runs on provider PRs):
    // required files, plus providers/<name>.yaml with testScenario and
    // catalog.summary.
    const validation = await deps.runValidation(provider, { workingDir, logger, dryRun });
    validationResult = {
      passed: validation.passed,
      details: validation.passed ? 'Passed' : `Failed: ${validation.errors.join('; ')}`,
    };
    
    if (!validation.passed) {
      logger.warn(`Validation failed: ${validation.errors.join('; ')}`);
      const validationIssues: ReviewIssue[] = validation.errors.map(error => ({
        severity: 'critical' as const,
        category: 'structure' as const,
        file: error.includes('providers/') ? `providers/${provider.name}.yaml` : `skills/${provider.name}-webhooks/`,
        description: `validate-provider.sh: ${error}`,
        suggestedFix: 'See AGENTS.md "Contributing a New Provider Skill" checklist. CI runs scripts/validate-provider.sh on every provider PR.',
      }));
      totalIssuesFound += validationIssues.length;
      
      await deps.runFixIssues(provider, JSON.stringify(validationIssues, null, 2), {
        workingDir,
        logger,
        dryRun,
        model,
        cliTool,
        parallel,
        existingTodo,
      });
      
      ranFixesSinceLastCheck = true;
      totalIssuesFixed += validationIssues.length; // Assume fixed, will verify next iteration
      iteration++;
      continue;
    }
    
    // Phase 1: Run tests
    if (!skipTests) {
      logger.info('Running tests...');
      const tests = await deps.runTests(provider, { workingDir, logger, dryRun });
      
      testingResult = {
        passed: tests.passed,
        details: tests.frameworks
          .map(f => `${f.framework}: ${f.passed ? 'PASS' : 'FAIL'}`)
          .join(', '),
      };
      
      if (!tests.passed) {
        // Tests failed - need to fix
        const failedTests = tests.frameworks.filter(f => !f.passed);
        
        logger.warn(`Tests failed: ${testingResult.details}`);
        
        // Create fix prompt for test failures
        const testIssues: ReviewIssue[] = failedTests.map(f => ({
          severity: 'critical' as const,
          category: 'code' as const,
          file: `examples/${f.framework}/`,
          description: `Test failure: ${f.error || 'See output'}`,
          suggestedFix: f.output,
        }));
        
        totalIssuesFound += testIssues.length;
        
        // Try to fix
        await deps.runFixIssues(provider, JSON.stringify(testIssues, null, 2), {
          workingDir,
          logger,
          dryRun,
          model,
          cliTool,
          parallel,
          existingTodo,
        });
        
        ranFixesSinceLastCheck = true;
        totalIssuesFixed += testIssues.length; // Assume fixed, will verify next iteration
        iteration++;
        continue;
      }
      
      logger.success('Tests passed!');
    }
    
    // Phase 2: Review content accuracy
    if (!skipReview) {
      logger.info('Reviewing content accuracy...');
      const review = await deps.runReviewSkill(provider, { workingDir, logger, dryRun, model, cliTool, parallel });
      
      if (!review.success) {
        reviewResult = { passed: false, details: 'Review failed to run' };
        iteration++;
        continue;
      }
      
      if (review.reviewResult) {
        lastReviewIssues = review.reviewResult.issues;
        totalIssuesFound += lastReviewIssues.length;
        ranFixesSinceLastCheck = false;
        
        const outcome = applyReviewOutcome(skillDir, review.reviewResult, logger, dryRun);
        reviewResult = outcome.reviewResult;
        if (!outcome.needsFix) {
          break;
        }
        
        // Try to fix
        await deps.runFixIssues(provider, JSON.stringify(lastReviewIssues, null, 2), {
          workingDir,
          logger,
          dryRun,
          model,
          cliTool,
          parallel,
          existingTodo,
        });
        
        ranFixesSinceLastCheck = true;
        totalIssuesFixed += lastReviewIssues.length; // Assume fixed, will verify next iteration
      } else {
        // Couldn't parse the verdict. Fail closed: an unreadable review is not
        // an approval. Retry on the next iteration.
        reviewResult = {
          passed: false,
          details: 'Review ran but its JSON verdict could not be parsed',
        };
        logger.warn('Could not parse review result - treating as not approved and retrying');
      }
    } else {
      // Review skipped
      ranFixesSinceLastCheck = false;
      break;
    }
    
    iteration++;
  }
  
  // Check if we exhausted iterations without success
  let success = validationResult.passed && testingResult.passed && reviewResult.passed;

  // If the final iteration ran fixes right before hitting maxIterations,
  // run one read-only verification pass so the final status and TODO.md
  // reflect the post-fix state rather than stale pre-fix issues.
  if (!success && iteration >= maxIterations && ranFixesSinceLastCheck) {
    logger.info('Running final verification pass after last fix iteration...');
    const finalValidation = await deps.runValidation(provider, { workingDir, logger, dryRun });
    validationResult = {
      passed: finalValidation.passed,
      details: finalValidation.passed ? 'Passed' : `Failed: ${finalValidation.errors.join('; ')}`,
    };

    if (finalValidation.passed && !skipTests) {
      const finalTests = await deps.runTests(provider, { workingDir, logger, dryRun });
      testingResult = {
        passed: finalTests.passed,
        details: finalTests.frameworks
          .map(f => `${f.framework}: ${f.passed ? 'PASS' : 'FAIL'}`)
          .join(', '),
      };
    }

    if (finalValidation.passed && testingResult.passed && !skipReview) {
      const finalReview = await deps.runReviewSkill(provider, { workingDir, logger, dryRun, model, cliTool, parallel });
      if (!finalReview.success) {
        reviewResult = { passed: false, details: 'Review failed to run' };
      } else if (finalReview.reviewResult) {
        lastReviewIssues = finalReview.reviewResult.issues;
        totalIssuesFound += lastReviewIssues.length;
        ranFixesSinceLastCheck = false;

        const outcome = applyReviewOutcome(skillDir, finalReview.reviewResult, logger, dryRun);
        reviewResult = outcome.reviewResult;
      } else {
        reviewResult = {
          passed: false,
          details: 'Review ran but its JSON verdict could not be parsed',
        };
      }
    } else if (skipReview) {
      ranFixesSinceLastCheck = false;
    }

    success = validationResult.passed && testingResult.passed && reviewResult.passed;
  }
  
  if (!success && iteration >= maxIterations) {
    logger.error(`Exhausted ${maxIterations} iterations without success`);
    
    // Write remaining issues to TODO.md even on failure, but avoid writing
    // unverified pre-fix issues if fixes ran after the last review.
    if (lastReviewIssues.length > 0 && !ranFixesSinceLastCheck) {
      writeTodoFile(skillDir, lastReviewIssues, [], dryRun);
      logger.info(`Remaining issues written to TODO.md for future reference`);
    }
  }
  
  return {
    success,
    validation: validationResult,
    testing: testingResult,
    review: reviewResult,
    iterations: iterationsRun,
    issuesFound: totalIssuesFound,
    issuesFixed: totalIssuesFixed,
    remainingIssues: lastReviewIssues,
  };
}

/**
 * Review an existing skill (for the review command)
 */
export async function reviewExistingSkill(
  provider: ProviderConfig,
  options: ReviewAndIterateOptions,
  depsOverride?: Partial<ReviewAndIterateDeps>
): Promise<ReviewAndIterateResult> {
  // Same logic as reviewAndIterate, but doesn't require generation phase
  return reviewAndIterate(provider, options, depsOverride);
}
