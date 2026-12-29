# Kubernetes manifest check

**Live: https://githubajaydhage.github.io/k8s-manifest-check/**

Finds what will hurt in a Kubernetes manifest before it reaches a cluster: missing readiness probes, floating image tags, secrets in plain text, API versions that newer clusters refuse, replicas that can all fail together. Every finding says why it matters and shows the fix.

## Three ways to use it

**In the browser.** Paste a manifest or the output of `helm template`. Nothing is uploaded.

**In a terminal**

```
npx github:githubajaydhage/k8s-manifest-check deploy.yaml
helm template ./chart | npx github:githubajaydhage/k8s-manifest-check -
```

It ends with an error only when something must be fixed first, so it can guard a pipeline.

**In GitHub Actions**

```yaml
- uses: githubajaydhage/k8s-manifest-check@main
  with:
    files: k8s/deploy.yaml k8s/service.yaml
```

## Design

- 26 rules in one file, `src/check.mjs`, shared by the page, the command and the action
- Each rule has a test that breaks a good manifest in one way and expects exactly that finding
- "Add the safe settings for me" adds security settings, zone spreading and a disruption budget. It leaves images, probes and sizes alone, because only the owner knows those

It looks at files, not at a running cluster. For rules enforced in the cluster, use Kyverno or Gatekeeper next to it.

```
npm install
npm test
```
