/**
 * Repository controls: CODEOWNERS, the pull request template's verdict gate, the
 * README "Repository controls" section, the shape of the actionlint workflow,
 * the verdict gate's required-checks input mirror, the every-workflow
 * uses: pin check, and the Dependabot Auto-merge workflow's
 * GITHUB_TOKEN-only shape.
 *
 * These are plain file assertions (no mocks): each test reads the real files in
 * the working tree, so deleting or weakening a control fails here.
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

const codeownersPath = join(repoRoot, '.github/CODEOWNERS');
const templatePath = join(repoRoot, '.github/PULL_REQUEST_TEMPLATE.md');
const workflowPath = join(repoRoot, '.github/workflows/actionlint.yml');
const readmePath = join(repoRoot, 'README.md');

/** The one account that owns every path in this repository. */
const owner = '@matthew-dresden';

/** Paths whose changes must always route to the owner through an explicit CODEOWNERS rule. */
const guardedPaths = [
  '/.github/',
  '/.gitleaks.toml',
  '/githooks/',
  '/scripts/security/',
  '/scripts/',
  '/ci/',
  '/package.json',
  '/package-lock.json',
  '/tsconfig.json',
  '/eslint.config.mjs',
];

const fillInLabels = ['Head sha:', 'CI run (exact head):', 'Panel started:', 'Judge session ids:'];
const judges = ['code', 'test', 'doc', 'security', 'changes-manifest'];

/** The merge requirement as process policy, worded identically in every doc that states it. */
const mergePolicy =
  'This is process policy: a merge needs a registered verdict-marker approval from an authorized actor plus green required checks, never green CI alone.';
const enforcementCaveat =
  "Which checks are required, and whether a verdict approval is technically enforced, is configured in the repository's branch protection settings, not by this repository's files.";

/** Docs and templates this change touches that state the merge requirement. */
const mergePolicyDocs = ['README.md', 'AGENTS.md', 'CONTRIBUTING.md', '.github/PULL_REQUEST_TEMPLATE.md'];

const workflowDir = join(repoRoot, '.github/workflows');

/** Repo-relative path of this test file, as the README and the CI wiring name it. */
const thisTestPath = 'tests/repo-controls/repo-controls.test.ts';

/** SHA-256 of the pinned actionlint v1.7.12 linux_amd64 release tarball. */
const actionlintSha256 = '8aca8db96f1b94770f1b0d72b6dddcb1ebb8123cb3712530b08cc387b349a3d8';

interface Rule {
  pattern: string;
  owners: string[];
}

/** Parses CODEOWNERS into ordered { pattern, owners } rules, skipping blanks and comments. */
function parseCodeowners(): Rule[] {
  return readFileSync(codeownersPath, 'utf8')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('#'))
    .map((line) => {
      const [pattern = '', ...owners] = line.split(/\s+/);
      return { pattern, owners };
    });
}

/** Returns the body of the heading section (`level` hashes, default 2) up to the next heading of the same or higher level. */
function section(markdown: string, heading: string, level = 2): string {
  const marker = '#'.repeat(level);
  const lines = markdown.split('\n');
  const start = lines.findIndex((line) => line.trim() === `${marker} ${heading}`);
  if (start === -1) return '';
  const isBoundary = (line: string): boolean => new RegExp(`^#{1,${level}} `).test(line);
  const end = lines.findIndex((line, index) => index > start && isBoundary(line));
  return lines.slice(start + 1, end === -1 ? undefined : end).join('\n');
}

/** Returns the checklist item (first line plus indented continuation lines) matching `opener`. */
function bullet(block: string, opener: RegExp): string {
  const lines = block.split('\n');
  const start = lines.findIndex((line) => opener.test(line));
  if (start === -1) return '';
  const end = lines.findIndex((line, index) => index > start && !/^\s+\S/.test(line));
  return lines.slice(start, end === -1 ? undefined : end).join('\n');
}

/** Normalizes a CODEOWNERS pattern to the repo-relative path it names. */
function repoRelative(pattern: string): string {
  return pattern.replace(/^\//, '').replace(/\/$/, '');
}

/** Lines that are neither blank nor comments. */
function code(lines: string[]): string[] {
  return lines.filter((line) => line.trim() !== '' && !line.trim().startsWith('#'));
}

/** Lines of the top-level `key:` block of a workflow, up to the next top-level key. */
function topLevelBlock(workflow: string, key: string): string[] {
  const lines = workflow.split('\n');
  const start = lines.findIndex((line) => line.trimEnd() === `${key}:`);
  if (start === -1) return [];
  const end = lines.findIndex((line, index) => index > start && /^[^\s#]/.test(line));
  return lines.slice(start + 1, end === -1 ? undefined : end);
}

/** The text of a workflow file in .github/workflows. */
function readWorkflowFile(file: string): string {
  return readFileSync(join(workflowDir, file), 'utf8');
}

/** Splits one job's steps into their raw text blocks. */
function jobSteps(workflow: string, jobId: string): string[] {
  const body = (jobBlocks(workflow).get(jobId) ?? []).join('\n');
  const stepsAt = body.search(/^ {4}steps:\s*$/m);
  if (stepsAt === -1) return [];
  return body
    .slice(stepsAt)
    .split(/^ {6}- /m)
    .slice(1);
}

/** The job blocks of a workflow, keyed by job id, each as its lines below the id. */
function jobBlocks(workflow: string): Map<string, string[]> {
  const blocks = new Map<string, string[]>();
  let current: string | undefined;
  for (const line of topLevelBlock(workflow, 'jobs')) {
    const id = /^ {2}([A-Za-z0-9_-]+):\s*$/.exec(line)?.[1];
    if (id) {
      current = id;
      blocks.set(id, []);
    } else if (current) {
      blocks.get(current)?.push(line);
    }
  }
  return blocks;
}

/** The check name a job reports: its `name:` when set, else its id. */
function checkName(id: string, body: string[]): string {
  const explicit = /^ {4}name:\s*(.+?)\s*$/m.exec(body.join('\n'))?.[1];
  return explicit ? explicit.replace(/^(['"])(.*)\1$/, '$2') : id;
}

interface ReportedWorkflow {
  checks: string[];
  /** True when any job in the workflow carries a job-level `if:` and so can be skipped. */
  hasSkippableJob: boolean;
}

/** Workflow file -> the checks it reports, for every workflow triggered by pull_request. */
function pullRequestWorkflows(): Map<string, ReportedWorkflow> {
  const result = new Map<string, ReportedWorkflow>();
  for (const file of readdirSync(workflowDir).filter((name) => name.endsWith('.yml')).sort()) {
    const text = readWorkflowFile(file);
    if (!topLevelBlock(text, 'on').some((line) => /^ {2}pull_request(?:_target)?:/.test(line))) continue;
    const blocks = [...jobBlocks(text)];
    result.set(file, {
      checks: blocks.map(([id, body]) => checkName(id, body)),
      hasSkippableJob: blocks.some(([, body]) => body.some((line) => /^ {4}if:/.test(line))),
    });
  }
  return result;
}

/** The README's per-workflow bullets: workflow file -> the backticked check names listed on it. */
function readmeChecks(readmeSection: string): Map<string, string[]> {
  const result = new Map<string, string[]>();
  for (const line of readmeSection.split('\n')) {
    const match = /^\s+- `\.github\/workflows\/([\w.-]+\.yml)`: (.+)$/.exec(line);
    if (match?.[1] && match[2]) {
      result.set(match[1], [...match[2].matchAll(/`([^`]+)`/g)].map((token) => token[1] ?? ''));
    }
  }
  return result;
}

describe('this test file keeps one implementation of each helper', () => {
  const own = (): string => readFileSync(join(repoRoot, thisTestPath), 'utf8');
  /** Needles are built from parts so this file does not match its own search. */
  const occurrences = (needle: string): number => own().split(needle).length - 1;

  test('exactly one place splits a job into steps', () => {
    assert.equal(occurrences(['.split(/^ {6}', '- /m)'].join('')), 1);
  });

  test('exactly one place reads a workflow file by name', () => {
    assert.equal(occurrences(['readFileSync(join(workflow', 'Dir, '].join('')), 1);
  });
});

describe('CODEOWNERS routes every path, and the guarded baseline paths explicitly, to the owner', () => {
  test('the file exists', () => {
    assert.equal(existsSync(codeownersPath), true);
  });

  test('every rule has a pattern and at least one owner, and the only owner is the repository owner', () => {
    const rules = parseCodeowners();
    assert.ok(rules.length > 0);
    for (const rule of rules) {
      assert.ok(rule.owners.length > 0, `rule "${rule.pattern}" has no owner`);
      assert.deepEqual(
        rule.owners.filter((candidate) => candidate !== owner),
        [],
        `rule "${rule.pattern}" names an owner other than ${owner}`,
      );
    }
  });

  test('the default rule for * exists once and is the first rule, because the last match wins', () => {
    const rules = parseCodeowners();
    assert.equal(rules.filter((rule) => rule.pattern === '*').length, 1);
    assert.equal(rules[0]?.pattern, '*');
  });

  for (const guarded of guardedPaths) {
    test(`guarded path ${guarded} has an explicit rule`, () => {
      assert.ok(parseCodeowners().map((rule) => rule.pattern).includes(guarded));
    });
  }

  test('the comments say CODEOWNERS routes review requests and only blocks a merge when branch protection requires Code Owners review', () => {
    const text = readFileSync(codeownersPath, 'utf8').replace(/\n# /g, ' ');
    assert.match(text, /CODEOWNERS routes review requests to the owner/);
    assert.ok(text.includes("GitHub does not request a review from a pull request's own author"));
    assert.ok(
      text.includes(
        'It blocks a merge only when "Require review from Code Owners" is enabled in branch protection',
      ),
    );
    assert.doesNotMatch(text, /this (file|change) (does not|doesn't) (change|make)/i);
  });

  test('a broader path is listed before any narrower path inside it, because the last match wins', () => {
    const patterns = parseCodeowners()
      .map((rule) => rule.pattern)
      .filter((pattern) => pattern !== '*');
    const outOfOrder: string[] = [];
    patterns.forEach((narrow, narrowAt) => {
      patterns.forEach((broad, broadAt) => {
        const contains = broad.endsWith('/') && narrow !== broad && narrow.startsWith(broad);
        if (contains && broadAt > narrowAt) outOfOrder.push(`${broad} must come before ${narrow}`);
      });
    });
    assert.deepEqual(outOfOrder, []);
    assert.ok(patterns.indexOf('/scripts/') < patterns.indexOf('/scripts/security/'));
  });

  test('every explicit rule names a path that exists in the repository', () => {
    const missing = parseCodeowners()
      .filter((rule) => rule.pattern !== '*')
      .filter((rule) => !existsSync(join(repoRoot, repoRelative(rule.pattern))))
      .map((rule) => rule.pattern);
    assert.deepEqual(missing, []);
  });
});

describe('pull request template carries the verdict gate', () => {
  /** Read per test, unconditionally, so a missing template fails with a clear ENOENT. */
  const readTemplate = (): string => readFileSync(templatePath, 'utf8');
  const gate = (): string => section(readTemplate(), 'Verdict gate');

  test('the file exists', () => {
    assert.equal(existsSync(templatePath), true);
  });

  test('has the Verdict gate section', () => {
    assert.notEqual(gate(), '');
  });

  for (const judge of judges) {
    test(`the stays-draft item of the Verdict gate names the ${judge} judge`, () => {
      const draftItem = bullet(gate(), /stays draft/i);
      assert.notEqual(draftItem, '');
      assert.match(draftItem, new RegExp(`(?<![\\w-])${judge}(?![\\w-])`, 'i'));
    });
  }

  test('the stays-draft item says all five verdicts must cover the current head', () => {
    const draftItem = bullet(gate(), /stays draft/i);
    assert.match(draftItem, /stays draft until all five judge verdicts/i);
    assert.match(draftItem, /current head/i);
  });

  test('the Verdict gate states that any new commit voids prior verdicts', () => {
    const voidItem = bullet(gate(), /new commit voids/i);
    assert.notEqual(voidItem, '');
    assert.match(voidItem, /prior verdicts/i);
  });

  test('the Verdict gate states a merge needs a registered verdict-marker approval plus green required checks, never green CI alone', () => {
    const mergeItem = bullet(gate(), /verdict-marker approval/i);
    assert.notEqual(mergeItem, '');
    assert.match(mergeItem, /verdict-marker approval from an authorized actor/i);
    assert.match(mergeItem, /required checks/i);
    assert.match(mergeItem, /never green CI alone/i);
    assert.ok(
      mergeItem.includes(
        'The registry of markers and authorized actors is declared by the repository owner outside this repository.',
      ),
    );
    assert.doesNotMatch(mergeItem, /declared verdict-marker registry/i);
  });

  test('the Verdict gate states the merge requirement as process policy with the enforcement caveat', () => {
    const mergeItem = bullet(gate(), /verdict-marker approval/i);
    assert.ok(mergeItem.includes(mergePolicy), 'merge policy sentence missing or reworded');
    assert.ok(mergeItem.includes(enforcementCaveat), 'enforcement caveat missing or reworded');
  });

  for (const label of fillInLabels) {
    test(`the Verdict gate has the fill-in label ${label} as a bullet, so each renders on its own line`, () => {
      assert.ok(
        gate()
          .split('\n')
          .some((line) => line === `- ${label}` || line.startsWith(`- ${label} `)),
        `no "- ${label}" bullet in the Verdict gate`,
      );
    });
  }

  test('the Verdict gate is the last section, so the fill-in labels end the file', () => {
    const headings = readTemplate()
      .split('\n')
      .filter((line) => line.startsWith('## '));
    assert.equal(headings[headings.length - 1], '## Verdict gate');
  });

  test('does not invent a marker syntax', () => {
    const template = readTemplate();
    assert.notEqual(template, '');
    assert.ok(!template.includes('<!--'));
  });
});

describe('README documents the repository controls without overstating them', () => {
  const readmeSection = (): string => section(readFileSync(readmePath, 'utf8'), 'Repository controls');

  test('has a Repository controls section', () => {
    assert.notEqual(readmeSection(), '');
  });

  for (const guarded of guardedPaths) {
    test(`lists the guarded path ${guarded}`, () => {
      assert.ok(readmeSection().includes(`\`${guarded.replace(/^\//, '')}\``));
    });
  }

  test('says CODEOWNERS blocks a merge only when branch protection requires code-owner review, exactly', () => {
    assert.ok(
      readmeSection().includes(
        'It blocks a merge only when "Require review from Code Owners" is enabled in branch protection',
      ),
    );
  });

  test('does not claim the baseline can only change by reviewed pull request', () => {
    assert.notEqual(readmeSection(), '');
    assert.doesNotMatch(readmeSection(), /(may|can) only change by (a )?reviewed (pull request|PR)/i);
    assert.doesNotMatch(readmeSection(), /only change[s]? by (a )?reviewed (pull request|PR)/i);
  });

  test('names the full path of this test file', () => {
    assert.ok(readmeSection().includes('tests/repo-controls/repo-controls.test.ts'));
  });

  test('states the verdict gate needs a verdict-marker approval, never green CI alone', () => {
    const text = readmeSection();
    assert.match(text, /verdict-marker approval from an authorized actor/i);
    assert.match(text, /never green CI alone/i);
  });

  test('pins the README gate wording: process policy, the five judges, new commits void verdicts', () => {
    const text = readmeSection();
    assert.match(text, /This is process policy: a merge needs a registered verdict-marker approval/);
    const stays = /A PR stays draft until ([^.]*)\./.exec(text)?.[1] ?? '';
    assert.notEqual(stays, '', 'the stays-draft sentence is missing');
    for (const judge of judges) {
      assert.match(stays, new RegExp(`(?<![\\w-])${judge}(?![\\w-])`, 'i'), `${judge} judge missing`);
    }
    assert.match(stays, /judge verdicts all cover the current head$/);
    assert.ok(text.includes('Any new commit voids prior verdicts.'));
  });

  test('pins the merge-policy sentence and the enforcement caveat exactly', () => {
    const text = readmeSection();
    assert.ok(text.includes(mergePolicy));
    assert.ok(text.includes(enforcementCaveat));
  });

  test('does not say the required checks are listed, and never claims a verdict approval is enforced', () => {
    const text = readmeSection();
    assert.ok(text.includes('It does not say which of them are required;'));
    assert.equal((text.match(/technically enforced/g) ?? []).length, 1);
    assert.doesNotMatch(text, /(is|are|will be) (technically )?enforced by (branch protection|GitHub)/i);
  });

  test('makes no exhaustive claim about what branch protection enforces', () => {
    const text = readmeSection();
    assert.notEqual(text, '');
    assert.doesNotMatch(text, /enforces only/i);
    assert.doesNotMatch(text, /only enforces/i);
    assert.doesNotMatch(text, /enforces\s+(just|solely)/i);
  });

  test("says CODEOWNERS routes review requests and GitHub does not request a review from a PR's own author", () => {
    const text = readmeSection();
    assert.match(text, /CODEOWNERS routes review requests to the owner/);
    assert.ok(text.includes("GitHub does not request a review from a pull request's own author"));
    assert.match(text, /setting configured outside this repository's files/);
    assert.doesNotMatch(text, /this change (does not|doesn't) make/i);
  });

  test('lists, per workflow, exactly the checks that the pull request workflows define', () => {
    const derived = pullRequestWorkflows();
    assert.ok(derived.has('actionlint.yml'), 'actionlint.yml is not a pull request workflow');
    const documented = readmeChecks(readmeSection());
    assert.deepEqual([...documented.keys()].sort(), [...derived.keys()].sort());
    for (const [file, { checks }] of derived) {
      assert.deepEqual(
        [...(documented.get(file) ?? [])].sort(),
        [...checks].sort(),
        `README checks for ${file} differ from the job names in that workflow`,
      );
    }
  });

  test('marks every workflow that has a skippable job as skipped by design on its bullet', () => {
    const lines = readmeSection().split('\n');
    for (const [file, { hasSkippableJob }] of pullRequestWorkflows()) {
      const bulletLine = lines.find((line) => line.includes(`\`.github/workflows/${file}\`:`)) ?? '';
      assert.notEqual(bulletLine, '', `no README bullet for ${file}`);
      assert.equal(/skipped/i.test(bulletLine), hasSkippableJob, `skip note mismatch for ${file}`);
    }
  });

  test('says the list covers only checks defined in this repository\'s workflows and that some are skipped by design', () => {
    const text = readmeSection();
    assert.match(text, /only checks defined in this repository's workflows/);
    assert.match(text, /skipped by design/);
    assert.match(text, /draft/i);
    assert.match(text, /Dependabot/);
    assert.match(text, /release-bot/);
  });

  test("says which checks are required, and whether a verdict approval is technically enforced, is configured in branch protection settings", () => {
    assert.ok(
      readmeSection().includes(
        "Which checks are required, and whether a verdict approval is technically enforced, is configured in the repository's branch protection settings, not by this repository's files.",
      ),
    );
  });
});

describe('docs state the merge requirement only as process policy, and name no stale commands', () => {
  const read = (file: string): string => readFileSync(join(repoRoot, file), 'utf8');

  for (const file of mergePolicyDocs) {
    test(`${file} words the merge requirement as process policy with the enforcement caveat`, () => {
      const text = read(file);
      assert.ok(text.includes(mergePolicy), `${file} lacks the process-policy merge sentence`);
      assert.ok(text.includes(enforcementCaveat), `${file} lacks the enforcement caveat`);
    });

    test(`${file} never states the merge requirement without the process-policy qualifier`, () => {
      const text = read(file);
      const requirement = (text.match(/a merge needs a registered verdict-marker approval/gi) ?? []).length;
      const qualified = text.split(mergePolicy).length - 1;
      assert.ok(requirement > 0, `${file} does not state the merge requirement`);
      assert.equal(qualified, requirement, `${file} states the merge requirement as fact`);
    });
  }

  test('package.json has a compile script and no build script, so npm run build is stale', () => {
    const manifest = JSON.parse(read('package.json')) as { scripts: Record<string, string> };
    assert.ok(manifest.scripts.compile);
    assert.equal(manifest.scripts.build, undefined);
  });

  for (const file of [...mergePolicyDocs, '.github/workflows/actionlint.yml']) {
    test(`${file} does not reference npm run build`, () => {
      assert.doesNotMatch(read(file), /npm run build\b/);
    });
  }

  test('the AGENTS.md verification lists are numbered without gaps', () => {
    const lines = section(read('AGENTS.md'), 'Verification Before Completion').split('\n');
    const numbers = lines.map((line) => /^(\d+)\. /.exec(line)?.[1]).filter((n): n is string => !!n).map(Number);
    assert.ok(numbers.length > 0);
    assert.deepEqual(
      numbers,
      numbers.map((_, index) => index + 1),
    );
  });
});

describe('every GitHub App token step passes app-id and none passes client-id', () => {
  const appTokenSteps = (): { file: string; step: string }[] =>
    readdirSync(workflowDir)
      .filter((file) => file.endsWith('.yml'))
      .flatMap((file) => {
        const text = readWorkflowFile(file);
        return [...jobBlocks(text).keys()].flatMap((jobId) =>
          jobSteps(text, jobId)
            .filter((step) => /uses: actions\/create-github-app-token@/.test(step))
            .map((step) => ({ file, step })),
        );
      });

  test('there are GitHub App token steps to check', () => {
    assert.ok(appTokenSteps().length > 0);
  });

  test('each passes app-id from a secret and no client-id', () => {
    for (const { file, step } of appTokenSteps()) {
      assert.match(step, /^\s+app-id: \$\{\{ secrets\.GH_APP_ID \}\}$/m, `${file}: app-id missing`);
      assert.doesNotMatch(step, /client-id/, `${file}: still passes client-id`);
    }
  });

  test('no workflow mentions client-id at all', () => {
    for (const file of readdirSync(workflowDir).filter((name) => name.endsWith('.yml'))) {
      assert.doesNotMatch(readWorkflowFile(file), /client-id/, `${file} mentions client-id`);
    }
  });
});

describe('the Dependabot Auto-merge workflow runs on GITHUB_TOKEN alone', () => {
  const codeText = (): string => code(readWorkflowFile('dependabot-auto-merge.yml').split('\n')).join('\n');

  test('declares contents and pull-requests write, and nothing else', () => {
    assert.match(codeText(), /^permissions:\n {2}contents: write\n {2}pull-requests: write\n(?=\S|\n|$)/m);
  });

  test('mints no App token and reads no secret other than the workflow GITHUB_TOKEN', () => {
    const text = codeText();
    assert.doesNotMatch(text, /create-github-app-token/, 'an App mint reads secrets that are empty on a Dependabot-triggered run');
    assert.doesNotMatch(text, /app-token/, 'no App-token step may feed a command');
    const secretRefs = [...new Set([...text.matchAll(/secrets\.[A-Za-z_][A-Za-z0-9_]*/g)].map((match) => match[0]))];
    assert.deepEqual(secretRefs, ['secrets.GITHUB_TOKEN']);
  });
});

describe('AGENTS.md describes the CI jobs that the workflows really define', () => {
  const agentsCiSection = (): string =>
    section(readFileSync(join(repoRoot, 'AGENTS.md'), 'utf8'), 'CI Workflow (Automatic)', 3);

  test('names every check a pull request workflow defines', () => {
    const section = agentsCiSection();
    assert.notEqual(section, '');
    for (const { checks } of pullRequestWorkflows().values()) {
      for (const check of checks) {
        assert.ok(section.includes(`\`${check}\``), `AGENTS.md CI section does not name ${check}`);
      }
    }
  });

  test('does not describe publishing paths that no workflow has', () => {
    const allWorkflows = readdirSync(workflowDir)
      .map((file) => readWorkflowFile(file))
      .join('\n');
    const agents = readFileSync(join(repoRoot, 'AGENTS.md'), 'utf8');
    if (!/NPM_TOKEN/.test(allWorkflows)) assert.doesNotMatch(agents, /NPM_TOKEN/);
    if (!/--provenance|npmjs\.org/.test(allWorkflows)) {
      assert.doesNotMatch(agents, /npm with provenance/i);
    }
    if (!/release:\s*\n\s+types:/.test(allWorkflows)) {
      assert.doesNotMatch(agents, /GitHub release published/i);
    }
    assert.doesNotMatch(agents, /Node\.js versions \(18, 20, 22\)/);
  });
});

describe('the CI test command runs this test file', () => {
  const testScript = (): string => {
    const manifest = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8')) as {
      scripts: Record<string, string>;
    };
    return manifest.scripts.test ?? '';
  };

  test('this file is at the path the README names', () => {
    assert.equal(existsSync(join(repoRoot, thisTestPath)), true);
    assert.equal(basename(thisTestPath), 'repo-controls.test.ts');
  });

  test('the npm test script runs the node test runner over a find that returns this file', () => {
    const script = testScript();
    assert.match(script, /^tsx --test \$\(find tests -name '\*\.test\.ts' -type f\)$/);
    const findCommand = /\$\((find [^)]*)\)/.exec(script)?.[1];
    assert.ok(findCommand, 'no find command in the test script');
    const found = execFileSync('sh', ['-c', findCommand], { cwd: repoRoot, encoding: 'utf8' })
      .split('\n')
      .filter((line) => line !== '');
    assert.ok(found.includes(thisTestPath), `find (${findCommand}) does not return ${thisTestPath}`);
  });

  /** The `key:` lines directly under a job id (4-space indent). */
  const jobLevel = (file: string, jobId: string, key: RegExp): string[] =>
    (jobBlocks(readWorkflowFile(file)).get(jobId) ?? []).filter((line) => key.test(line));

  for (const [file, jobId] of [
    ['ci.yml', 'test'],
    ['main-validation.yml', 'validate'],
  ] as const) {
    test(`${file} job ${jobId} runs exactly npm test in a step with no if and no continue-on-error`, () => {
      const testStep = jobSteps(readWorkflowFile(file), jobId).find((step) =>
        /^\s+run: npm test\s*$/m.test(step),
      );
      assert.ok(testStep, `no npm test step in ${file} job ${jobId}`);
      assert.match(testStep, /^\s+shell: bash$/m);
      assert.doesNotMatch(testStep, /^\s*(if|continue-on-error):/m);
    });

    test(`${file} job ${jobId} has no continue-on-error`, () => {
      assert.deepEqual(jobLevel(file, jobId, /^ {4}continue-on-error:/), []);
    });
  }

  test('the ci.yml test job has no job-level if', () => {
    assert.deepEqual(jobLevel('ci.yml', 'test', /^ {4}if:/), []);
  });
});

describe('actionlint workflow reports on every pull request and runs a pinned, verified tool', () => {
  const readWorkflow = (): string => readFileSync(workflowPath, 'utf8');

  test('the file exists and is named actionlint', () => {
    assert.equal(existsSync(workflowPath), true);
    assert.match(readWorkflow(), /^name: actionlint\s*$/m);
  });

  test('pull_request is bare: no paths, branches, or types filter, so the check reports on every PR even if it is made required', () => {
    const onBlock = topLevelBlock(readWorkflow(), 'on');
    const at = onBlock.findIndex((line) => /^ {2}pull_request:\s*$/.test(line));
    assert.notEqual(at, -1, 'pull_request trigger missing or not bare');
    const next = code(onBlock.slice(at + 1))[0] ?? '';
    assert.match(next, /^ {2}[a-z_]+:/, 'pull_request must be followed by a sibling trigger, not a filter');
  });

  test('also runs on push to main and on workflow_dispatch', () => {
    const onText = topLevelBlock(readWorkflow(), 'on').join('\n');
    assert.match(onText, /^ {2}push:\s*\n {4}branches: \[main\]\s*$/m);
    assert.match(onText, /^ {2}workflow_dispatch: \{\}\s*$/m);
  });

  test('the trigger comment says a filter would matter if the check is made required, not that it already is', () => {
    const workflow = readWorkflow().replace(/\n\s*# /g, ' ');
    assert.ok(workflow.includes('if this check is made required in branch protection'));
    assert.doesNotMatch(workflow, /\b(is|are) (a )?required check/i);
  });

  test('never uses pull_request_target or workflow_run', () => {
    assert.doesNotMatch(readWorkflow(), /pull_request_target/);
    assert.doesNotMatch(readWorkflow(), /workflow_run/);
  });

  test('permissions are exactly contents: read, declared once at the top level', () => {
    const workflow = readWorkflow();
    assert.equal((workflow.match(/^\s*permissions:/gm) ?? []).length, 1);
    assert.deepEqual(
      code(topLevelBlock(workflow, 'permissions')).map((line) => line.trim()),
      ['contents: read'],
    );
  });

  test('the actionlint job has no job-level permissions key, so only the top-level contents: read applies', () => {
    const body = jobBlocks(readWorkflow()).get('actionlint') ?? [];
    assert.notEqual(body.length, 0, 'actionlint job missing');
    assert.equal(body.filter((line) => /^\s*permissions:/.test(line)).length, 0);
  });

  test('has exactly one job with id actionlint, with no name and no if', () => {
    const jobLines = topLevelBlock(readWorkflow(), 'jobs');
    const ids = jobLines.map((line) => /^ {2}([A-Za-z0-9_-]+):\s*$/.exec(line)?.[1]).filter(Boolean);
    assert.deepEqual(ids, ['actionlint']);
    assert.equal(jobLines.filter((line) => /^ {4}(name|if):/.test(line)).length, 0);
  });

  test('no step and no job is conditional or allowed to fail: no if and no continue-on-error anywhere', () => {
    const steps = jobSteps(readWorkflow(), 'actionlint');
    assert.ok(steps.length >= 3, 'expected checkout, install, and run steps');
    for (const step of steps) {
      assert.doesNotMatch(step, /^\s*(if|continue-on-error):/m, `conditional step: ${step.split('\n')[0]}`);
    }
    const jobBody = jobBlocks(readWorkflow()).get('actionlint') ?? [];
    assert.equal(jobBody.filter((line) => /^ {4}(if|continue-on-error):/.test(line)).length, 0);
    assert.doesNotMatch(readWorkflow(), /continue-on-error/);
  });

  test('runs on a GitHub-hosted ubuntu-latest runner', () => {
    const jobLines = topLevelBlock(readWorkflow(), 'jobs');
    assert.ok(jobLines.some((line) => /^ {4}runs-on: ubuntu-latest\s*$/.test(line)));
  });

  test('every uses: is pinned to a 40-hex commit SHA', () => {
    const uses = readWorkflow()
      .split('\n')
      .filter((line) => /\buses:/.test(line) && !line.trim().startsWith('#'));
    assert.ok(uses.length > 0);
    for (const line of uses) {
      assert.match(line, /uses:\s*[\w./-]+@[0-9a-f]{40}(\s|$)/, `unpinned action: ${line.trim()}`);
    }
  });

  test('checkout does not persist credentials', () => {
    const checkout = jobSteps(readWorkflow(), 'actionlint').find((step) => /uses: actions\/checkout@/.test(step));
    assert.ok(checkout, 'checkout step missing');
    assert.match(checkout, /persist-credentials: false/);
  });

  test('the install step uses shell: bash with set -euo pipefail and verifies the pinned sha256 before extracting', () => {
    const install = jobSteps(readWorkflow(), 'actionlint').find(
      (step) => /ACTIONLINT_SHA256/.test(step) && /sha256sum/.test(step),
    );
    assert.ok(install, 'install step missing');
    assert.match(install, /shell: bash/);
    assert.match(install, /set -euo pipefail/);
    assert.ok(
      install.split('\n').some((line) => line.trim() === `ACTIONLINT_SHA256: ${actionlintSha256}`),
      'pinned digest missing from install step env',
    );
    assert.match(install, /ACTIONLINT_VERSION: 1\.7\.12/);
    const lines = install.split('\n').map((line) => line.trim());
    const verifyAt = lines.indexOf('echo "${ACTIONLINT_SHA256}  actionlint.tgz" | sha256sum -c -');
    assert.notEqual(verifyAt, -1, 'sha256 verification line missing, or something is chained after it');
    const extractAt = lines.findIndex((line) => line.startsWith('tar '));
    assert.notEqual(extractAt, -1, 'extraction step missing');
    assert.ok(verifyAt < extractAt, 'digest must be verified before extraction');
  });

  test('the install step downloads from the actionlint releases and does not rely on a checksums file', () => {
    const install = jobSteps(readWorkflow(), 'actionlint').find((step) => /sha256sum/.test(step));
    assert.ok(install);
    assert.match(install, /https:\/\/github\.com\/rhysd\/actionlint\/releases\/download\//);
    assert.doesNotMatch(install, /checksums/i);
  });

  test('the last step runs ./actionlint -color with shell: bash', () => {
    const steps = jobSteps(readWorkflow(), 'actionlint');
    const last = steps[steps.length - 1] ?? '';
    assert.match(last, /shell: bash/);
    assert.match(last, /run: \.\/actionlint -color\s*$/);
  });
});

describe('the verdict gate\'s required-checks input mirrors the emitted checks minus the documented exclusions plus the CodeQL default-setup Analyze (...) contexts', () => {
  test('the gate requires exactly the emitted checks minus the documented exclusions plus the CodeQL default-setup Analyze (...) contexts', () => {
    const text = readWorkflowFile('verdict-gate.yml');
    const match = /^ *required-checks: "([^"]+)"/m.exec(text);
    assert.ok(match, 'verdict-gate.yml carries a quoted required-checks input');
    const gate = match![1]!.split(',').map((name) => name.trim()).filter((name) => name !== '');
    const emitted = new Set([...pullRequestWorkflows().values()].flatMap(({ checks }) => checks));
    // The gate cannot attest itself (its own run is in flight while it runs);
    // version-immutability is skipped by design for release-bot PRs; the
    // automerge enablement checks are not branch-protection required; the
    // release emission (AzDO #3249) acts only on a closed+merged Dependabot
    // pull request, so it is skipped on every open pull request - and the
    // gate refuses every conclusion but success, so a skipped conclusion
    // must never be required. The Analyze (...) contexts are platform-emitted
    // (no workflow file reports them) and are declared in the
    // codeqlRequiredChecks constant.
    const exclusions = new Set(['version-immutability', 'enable-automerge', 'dependabot-auto-merge', 'verdict-gate', 'emit-release-dispatch']);
    // CodeQL default setup emits these check runs from the platform's
    // configuration, not from a workflow file; main's branch protection
    // requires them, so the gate's verdict must attest them too. The CodeQL
    // summary check stays out: it concludes neutral on some release-bot pull
    // requests, and the gate action refuses every conclusion but success.
    const codeqlRequiredChecks = ['Analyze (actions)', 'Analyze (javascript-typescript)', 'Analyze (python)'];
    const reportedMinusExclusions = [...emitted].filter((name) => !exclusions.has(name));
    const expected = [...reportedMinusExclusions, ...codeqlRequiredChecks].sort();
    assert.deepEqual([...gate].sort(), expected);
  });

  test('the gate does not list the contexts it cannot attest by construction (itself, version-immutability, CodeQL)', () => {
    const text = readWorkflowFile('verdict-gate.yml');
    const match = /^ *required-checks: "([^"]+)"/m.exec(text);
    assert.ok(match, 'verdict-gate.yml carries a quoted required-checks input');
    const gate = match![1]!.split(',').map((name) => name.trim()).filter((name) => name !== '');
    for (const name of ['verdict-gate', 'version-immutability', 'CodeQL']) {
      assert.ok(!gate.includes(name), `the gate must not list ${name}`);
    }
  });

  test('the gate never skips: sole pull_request trigger with the labeled type, no issue_comment re-run, no job-level if', () => {
    const text = readWorkflowFile('verdict-gate.yml');
    assert.match(text, /^ {2}pull_request:\n {4}types: \[opened, synchronize, reopened, labeled\]$/m, 'the sole pull_request trigger with the labeled green-flip type is missing');
    assert.doesNotMatch(text, /^ {2}issue_comment:/m, 'the privileged issue_comment re-run is retired by the trigger redesign');
    assert.doesNotMatch(text, /^ {4}if:/m, 'the gate never skips: a job-level if would report Success while skipped');
  });
});

describe('every workflow action is pinned to a commit SHA (AzDO #3114)', () => {
  const PINNED_USES = /^\s*(?:- )?uses:\s*[\w./-]+@[0-9a-f]{40}\s+#\s+\S/;
  const USES_KEY = /(?:^|[{,\s])["']?uses["']?\s*:/;
  const TAG_REF = /[\w.-]+\/[\w./-]+@(?:v\d[\w.-]*|main|master)\b/;

  test('every uses: in every .yml and .yaml workflow is a block-style <action>@<40-hex sha> followed by a trailing comment, and no tag-form action reference remains', () => {
    const offenders: string[] = [];
    let examined = 0;
    for (const file of readdirSync(workflowDir).filter((name) => name.endsWith('.yml') || name.endsWith('.yaml')).sort()) {
      readWorkflowFile(file).split('\n').forEach((line, index) => {
        if (line.trimStart().startsWith('#')) return;
        const code = line.replace(/\s+#.*$/, '');
        if (USES_KEY.test(code)) {
          examined += 1;
          if (!PINNED_USES.test(line)) offenders.push(`${file}:${index + 1}: ${line.trim()}`);
        }
        if (TAG_REF.test(code)) offenders.push(`${file}:${index + 1}: tag-form action reference: ${line.trim()}`);
      });
    }
    assert.ok(examined > 0, 'no uses: lines found under .github/workflows');
    assert.deepEqual(offenders, []);
  });
});
