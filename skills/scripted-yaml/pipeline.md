# Checks in the test pipeline

A rule file that tests itself protects nothing until the pipeline runs it. When you add `$tests`, a
property or a formal spec to a project, wire it in the same change, and tell the user what you added.

## 1. One script

In `package.json`, beside the project's own tests (use the folder the rule files are in):

```json
"scripts": {
  "test:rules": "scripted-yaml validate rules/*.yml && scripted-yaml test rules/*.yml",
  "test": "npm run test:rules && vitest run"
}
```

- Both commands exit with 1 on an error or a failing test, so the step fails the build.
- `test` runs every kind at once: examples, properties (`holds!`), and every `$invariants` in every
  reachable state. A file without tests prints `no tests` and does not fail.
- Name the markers the files use, on both commands: `--markers sh`.
- Keep the existing `test` command; add to it, do not replace it. Read which runner the project uses.

## 2. CI

Most pipelines already run `npm test`: then step 1 is enough. Otherwise add a step after the install.
GitHub Actions:

```yaml
- run: npx scripted-yaml validate rules/*.yml
- run: npx scripted-yaml test rules/*.yml
```

GitLab CI, CircleCI and others: the same two commands in the job that runs the tests.

## 3. The application against its spec

`scripted-yaml test` checks the spec, not the code. For a formal spec, add a test to the project's own
suite that follows every path on the application (`formal-specs.md`, "Testing the application"):

```ts
const spec = (await new ScriptedYaml().load('rules/checkout.yml')).model();
test('every action in every state', () => {
  for (const path of spec.explore().paths) follow(path); // follow: does each action on both, compares
});
```

It runs with the other tests, so it needs no step of its own.

## 4. TLA+ (only when the user asks for it)

`scripted-yaml test` already walks every state, as TLC does. A team that wants TLC itself, or keeps
modules of its own beside the export (an "eventually", `EXTENDS checkout`), adds a job:

```yaml
tla:
  runs-on: ubuntu-latest
  steps:
    - uses: actions/checkout@v4
    - uses: actions/setup-node@v4
    - uses: actions/setup-java@v4
      with: { distribution: temurin, java-version: 21 }
    - run: npm ci
    - run: npx scripted-yaml export tla rules/checkout.yml --out specs/checkout.tla
    - run: curl -sSLo tla2tools.jar https://github.com/tlaplus/tlaplus/releases/latest/download/tla2tools.jar
    - run: java -cp ../tla2tools.jar tlc2.TLC checkout
      working-directory: specs
```

Export in the pipeline; do not commit the exported `.tla` and `.cfg` as if someone wrote them: the YAML
file is the source.
