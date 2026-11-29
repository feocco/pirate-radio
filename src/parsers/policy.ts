export interface PolicyIssue {
  path: string;
  message: string;
}

export const GENERATED_REGISTRY_PATH = "src/parsers/generated/registry.ts";

export const GENERATION_DENIED_ENV = [
  "XAI_API_KEY",
  "X_API_BEARER_TOKEN",
  "HA_LONG_LIVED_TOKEN",
  "HOMELAB_FUNCTIONS_TOKEN",
  "HA_URL",
  "DATABASE_URL",
  "PIRATE_RADIO_OIDC_CLIENT_SECRET",
  "PWR_PROFILE_DIR",
  "PIRATE_RADIO_SERVICE_TOKEN",
] as const;

export const REQUIRED_CI_JOBS = ["test", "qa", "image"] as const;

const CODE_BEARING: ReadonlyArray<{ label: string; pattern: RegExp }> = [
  { label: "eval", pattern: /\beval\s*\(/ },
  { label: "Function", pattern: /\bnew\s+Function\b|\bFunction\s*\(/ },
  { label: "dynamic import", pattern: /\bimport\s*\(/ },
  { label: "require", pattern: /\brequire\s*\(/ },
  { label: "child_process", pattern: /\bchild_process\b/ },
  { label: "node:fs", pattern: /\bnode:fs\b/ },
  { label: "node:http", pattern: /\bnode:https?\b/ },
  { label: "node:net", pattern: /\bnode:net\b/ },
  { label: "node:vm", pattern: /\bnode:vm\b/ },
  { label: "process.env", pattern: /\bprocess\s*\.\s*env\b/ },
  { label: "fetch", pattern: /\bfetch\s*\(/ },
  { label: "XMLHttpRequest", pattern: /\bXMLHttpRequest\b/ },
  { label: "WebSocket", pattern: /\bWebSocket\b/ },
];

const PARSER_JSON = /^src\/parsers\/domains\/[a-z0-9]+(?:-[a-z0-9]+)*\/parser\.json$/;
const ALLOWED_GENERATED_FILE =
  /^src\/parsers\/domains\/[a-z0-9]+(?:-[a-z0-9]+)*\/(?:parser\.json|criteria\.json|fixtures\/[0-9a-f]{64}\.html)$/;

const RUNTIME_HOT_LOAD = [
  /from\s+["'][^"']*parsers\//,
  /import\s*\(\s*["'][^"']*parsers/,
  /\bcompileDomainFiles\s*\(/,
  /\breadDomainFiles\s*\(/,
  /\bgenerateRegistry\s*\(/,
  /readFile(?:Sync)?\([^)]*parsers\/domains/,
  /readdir(?:Sync)?\([^)]*parsers\/domains/,
];

const PARSER_MODULE_FORBIDDEN = [
  "node:fs",
  "node:http",
  "node:https",
  "node:net",
  "node:child_process",
  "node:vm",
  "eval(",
  "new Function",
  "fetch(",
  "require(",
  "import(",
];

const PINNED_ACTION = /^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/;
const PIN_COMMENT = /#\s*v\d+\.\d+\.\d+\s*$/;

export function codeBearingIssues(value: unknown, path = "$"): PolicyIssue[] {
  const issues: PolicyIssue[] = [];
  walkStrings(value, path, issues);
  return issues;
}

export function generatedParserDiffIssues(changedPaths: readonly string[]): PolicyIssue[] {
  const paths = changedPaths.map(normalizeRepoPath).filter(Boolean);
  if (!paths.some((path) => PARSER_JSON.test(path))) return [];
  return paths
    .filter((path) => path !== GENERATED_REGISTRY_PATH && !ALLOWED_GENERATED_FILE.test(path))
    .map((path) => ({
      path,
      message:
        "a generated parser pull request may only change parser.json, criteria.json, fixtures/<sha256>.html, and src/parsers/generated/registry.ts",
    }));
}

export function runtimeHotLoadIssues(files: readonly { path: string; text: string }[]): PolicyIssue[] {
  const issues: PolicyIssue[] = [];
  for (const file of files) {
    const path = normalizeRepoPath(file.path);
    if (!path.startsWith("src/") || path.startsWith("src/parsers/") || !path.endsWith(".ts")) continue;
    if (!RUNTIME_HOT_LOAD.some((pattern) => pattern.test(file.text))) continue;
    issues.push({
      path,
      message: "the running service loads parsers from the compiled registry after review",
    });
  }
  return issues;
}

export function parserModuleIssues(files: readonly { path: string; text: string }[]): PolicyIssue[] {
  const issues: PolicyIssue[] = [];
  for (const file of files) {
    const path = normalizeRepoPath(file.path);
    if (!path.startsWith("src/parsers/") || !path.endsWith(".ts") || path === "src/parsers/policy.ts") continue;
    for (const token of PARSER_MODULE_FORBIDDEN) {
      if (!file.text.includes(token)) continue;
      issues.push({ path, message: `parser modules cannot contain ${token}` });
    }
    if (path !== "src/parsers/criteria.ts" && file.text.includes("node:crypto")) {
      issues.push({ path, message: "only criteria.ts may import node:crypto" });
    }
  }
  return issues;
}

export function generationCloudIssues(cloud: {
  autoCreatePR?: boolean;
  skipReviewerRequest?: boolean;
  envVars?: Record<string, string>;
}): PolicyIssue[] {
  const issues: PolicyIssue[] = [];
  if (cloud.autoCreatePR !== true) {
    issues.push({ path: "cloud.autoCreatePR", message: "the generator opens a pull request and does not merge it" });
  }
  if (cloud.skipReviewerRequest === true) {
    issues.push({ path: "cloud.skipReviewerRequest", message: "a generated parser needs a human review" });
  }
  for (const name of Object.keys(cloud.envVars ?? {})) {
    if (isGenerationSecretName(name)) {
      issues.push({ path: `cloud.envVars.${name}`, message: "the generation fetch cannot receive runtime secrets" });
    }
  }
  return issues;
}

export function isGenerationSecretName(name: string): boolean {
  return (
    (GENERATION_DENIED_ENV as readonly string[]).includes(name) ||
    /TOKEN|SECRET|PASSWORD|_KEY|PROFILE/i.test(name)
  );
}

export function unpinnedActionIssues(text: string, path: string): PolicyIssue[] {
  const issues: PolicyIssue[] = [];
  const lines = text.split("\n");
  for (let index = 0; index < lines.length; index += 1) {
    const match = (lines[index] ?? "").match(/^\s*(?:-\s*)?uses:\s*(\S+)(.*)$/);
    if (!match) continue;
    const uses = match[1] ?? "";
    const rest = match[2] ?? "";
    if (PINNED_ACTION.test(uses) && PIN_COMMENT.test(rest)) continue;
    issues.push({
      path: `${path}:${index + 1}`,
      message: `pin ${uses || "the action"} to a full commit SHA with a version comment`,
    });
  }
  return issues;
}

export function workflowAutoMergeIssues(text: string, path: string): PolicyIssue[] {
  if (/\bgh\s+pr\s+merge\b/.test(text) || /enable-pull-request-automerge/.test(text) || /auto_merge:\s*true/.test(text)) {
    return [{ path, message: "workflows must not merge pull requests" }];
  }
  return [];
}

export function ciWorkflowIssues(text: string): PolicyIssue[] {
  const issues: PolicyIssue[] = [];
  const path = ".github/workflows/ci.yml";
  for (const command of ["npm test", "npm run build", "npm run qa", "npm run parsers:check"]) {
    if (!text.includes(command)) issues.push({ path, message: `CI must run ${command}` });
  }
  if (!text.includes("push: false")) issues.push({ path, message: "the CI image build must not push" });
  if (text.includes("push: true")) issues.push({ path, message: "CI must not push an image" });
  for (const name of REQUIRED_CI_JOBS) {
    if (!text.includes(`name: ${name}`)) issues.push({ path, message: `CI must name the ${name} job` });
  }
  return issues;
}

export function containerWorkflowIssues(text: string): PolicyIssue[] {
  const issues: PolicyIssue[] = [];
  const path = ".github/workflows/container.yml";
  const required = [
    "workflow_run:",
    'workflows: ["CI"]',
    "types: [completed]",
    "type=sha",
    "enable={{is_default_branch}}",
    "push: true",
    "scripts/ci/publish-gate.mjs",
    "github.event.workflow_run.event == 'push'",
    "github.event.workflow_run.head_branch == 'main'",
  ];
  for (const snippet of required) {
    if (!text.includes(snippet)) issues.push({ path, message: `image publish must keep ${snippet}` });
  }
  if (/^ {2}push:/m.test(text)) {
    issues.push({ path, message: "a push to main must not start the image publish by itself" });
  }
  return issues;
}

function walkStrings(value: unknown, path: string, issues: PolicyIssue[]) {
  if (typeof value === "string") {
    const label = CODE_BEARING.find((entry) => entry.pattern.test(value))?.label;
    if (label) issues.push({ path, message: `value contains executable code (${label})` });
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => walkStrings(item, `${path}[${index}]`, issues));
    return;
  }
  if (!isPlainRecord(value)) return;
  for (const [key, child] of Object.entries(value)) {
    walkStrings(child, path === "$" ? key : `${path}.${key}`, issues);
  }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function normalizeRepoPath(path: string): string {
  return path.replaceAll("\\", "/").replace(/^\.\//, "");
}
