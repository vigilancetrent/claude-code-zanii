export const CHECK_KINDS = ['tests', 'build', 'lint', 'types'] as const
export type CheckKind = (typeof CHECK_KINDS)[number]

const LAUNCH_PREFIX =
  /^(?:(?:[A-Z_][A-Z0-9_]*=\S*|sudo|time|env|nohup|cross-env|timeout\s+(?:-\S+\s+)*\S+)\s+)+/
const DOES_NOT_RUN_CHECKS =
  /^(?:echo|printf|cat|bat|less|more|head|tail|grep|rg|ls|dir|find|fd|git|gh|sed|awk|cd|mkdir|touch|rm|cp|mv|chmod|which|where|type|command|wc|diff|open|code|vi|vim|nano|curl|wget|export|set|Get-\w+|Set-\w+|New-\w+|Remove-\w+|Select-\w+)\b/i
const INSTALLS_PACKAGES =
  /^(?:(?:npm|pnpm|yarn|bun|pip3?|uv|poetry|brew|apt(?:-get)?|cargo|go)\s+(?:-\S+\s+)*(?:install|add|i|ci|get|remove|uninstall)|python3?\s+-m\s+pip)\b/
const ONLY_ASKS_THE_TOOL = /\s(?:--version|-V|--help|--list|--listTests)\b/

const SCRIPT = String.raw`\b(?:npm|pnpm|yarn|bun|npx|bunx|just|make|task|nx|turbo|rake|composer)\s+(?:(?:run|run-script|exec|-\S+)\s+)*`

const CHECK_COMMANDS: Record<CheckKind, RegExp[]> = {
  tests: [
    new RegExp(`${SCRIPT}(?:[\\w:-]*:)?(?:tests?|t|e2e|spec)(?![\\w./])`),
    /\b(?:jest|vitest|mocha|ava|pytest|py\.test|tox|nox|rspec|phpunit|ctest|nextest|unittest|nosetests|cypress\s+run|playwright\s+test)\b/,
    /\b(?:go|cargo|dotnet|mvnw?|gradlew?|deno|swift|mix|flutter|sbt|rails)\s+(?:\S+\s+)*?(?:test|verify)\b/,
    /\bnode\s+(?:\S+\s+)*?--test\b/,
    /(?:^|[\s/\\])(?:run[-_]?)?tests?(?:[-_]\w+)*\.(?:sh|py|[cm]?[jt]s|rb|ps1)\b/i,
    /\.(?:test|spec)\.[cm]?[jt]sx?\b/,
    /_(?:test|spec)\.(?:py|rb|go|ts|js)\b/,
  ],
  build: [
    new RegExp(`${SCRIPT}(?:[\\w:-]*:)?(?:build|compile)(?![\\w./])`),
    /\b(?:go|cargo|dotnet|swift|flutter|docker|next|vite|nuxt|astro|gradlew?|mvnw?|docker\s+compose)\s+(?:\S+\s+)*?(?:build|buildx|compile|package|assemble)\b/,
    /^make(?:\s+-\S+|\s+all)*$/,
    /\b(?:webpack|rollup|esbuild|tsup|javac|gcc|g\+\+|clang|rustc|cmake\s+--build)(?=\s|$)/,
    /\btsc\b(?!.*--noEmit)/,
  ],
  lint: [
    new RegExp(`${SCRIPT}(?:[\\w:-]*:)?lint(?![\\w./])`),
    /\b(?:eslint|biome|ruff|flake8|pylint|golangci-lint|clippy|stylelint|rubocop|shellcheck|oxlint|hadolint|prettier|black|ktlint|detekt|swiftlint)\b/,
    /\bgo\s+vet\b/,
  ],
  types: [
    new RegExp(`${SCRIPT}\\S*(?:type-?check|check-?types|types|tsc)\\b`),
    /\b(?:tsc|vue-tsc|mypy|pyright|tsgo)\b/,
    /\b(?:cargo\s+check|go\s+(?:vet|build))\b/,
  ],
}

const ALL_CHECKS = new RegExp(
  `${SCRIPT}(?:precheck|check|checks|verify|validate|ci|preflight|prepush|pre-push)(?:[:-]\\w+)?(?=\\s|$)|^pre-commit\\s+run\\b`,
)

const PUSH = /\bgit\s+(?:-[cC]\s+\S+\s+|-\S+\s+)*push\b(?!.*--dry-run)/
const DEPLOY =
  /\b(?:vercel(?!\s+(?:ls|env|logs|inspect|whoami))|(?:netlify|wrangler|fly|flyctl|firebase|serverless|sls|cdk|eb|gcloud|railway|amplify|deno)\s+(?:\S+\s+)*?(?:deploy|publish|up)|kubectl\s+(?:apply|rollout)|helm\s+(?:install|upgrade)|terraform\s+apply|docker\s+push|twine\s+upload|ansible-playbook|scp|rsync|docker\s+compose\s+up)\b|\b(?:npm|pnpm|yarn|bun|cargo)\s+publish\b/
const DEPLOY_SCRIPT = new RegExp(
  `${SCRIPT}\\S*(?:deploy|release|publish)|(?:^|[\\s/])\\S*deploy\\S*\\.(?:sh|py|[jt]s|ps1)\\b`,
)

const TEMPORARY_TARGET = /^(?:\/dev\/|\/tmp\/|\$TMP|NUL\b|&)|\.log$/i
const REDIRECTION = /(?:^|[^-=0-9>&])>{1,2}\s*(""|[^\s'"<>|;&]+)/g
const CHANGES_FILES =
  /^(?:(?:sed|perl)\s+(?:-\S+\s+)*-\w*i|tee\b|mv\b|cp\b|rm\b|touch\b|patch\b|truncate\b|git\s+(?:apply|checkout|restore|reset|stash|merge|pull|revert|cherry-pick|rm|mv)\b|Set-Content\b|Add-Content\b|Out-File\b|New-Item\b|Remove-Item\b|Move-Item\b|Copy-Item\b)|\s--(?:write|fix)\b/i

function withoutPrefix(step: string): string {
  return step.replace(/^\(\s*/, '').replace(LAUNCH_PREFIX, '')
}

function withoutQuotedText(step: string): string {
  return step.replace(/'[^']*'|"[^"]*"/g, '""')
}

export function checkKindsOf(step: string): {
  kinds: CheckKind[]
  isAllChecks: boolean
} {
  const command = withoutPrefix(step)
  const runsNoCheck =
    DOES_NOT_RUN_CHECKS.test(command) ||
    INSTALLS_PACKAGES.test(command) ||
    ONLY_ASKS_THE_TOOL.test(command)
  if (runsNoCheck) return { kinds: [], isAllChecks: false }
  return {
    kinds: CHECK_KINDS.filter(kind =>
      CHECK_COMMANDS[kind].some(pattern => pattern.test(command)),
    ),
    isAllChecks: ALL_CHECKS.test(command),
  }
}

export function isPushStep(step: string): boolean {
  return PUSH.test(withoutQuotedText(withoutPrefix(step)))
}

export function isDeployStep(step: string): boolean {
  const command = withoutPrefix(step)
  const readsOnly = DOES_NOT_RUN_CHECKS.test(command)
  const onlyTries = /\s--dry-run\b/.test(command)
  if (readsOnly || onlyTries) return false
  return DEPLOY.test(command) || DEPLOY_SCRIPT.test(command)
}

export function changesFiles(step: string): boolean {
  const command = withoutPrefix(step)
  if (CHANGES_FILES.test(command)) return true
  return [...withoutQuotedText(command).matchAll(REDIRECTION)].some(
    match => !TEMPORARY_TARGET.test(match[1]!),
  )
}
