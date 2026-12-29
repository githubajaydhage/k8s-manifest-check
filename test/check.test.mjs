import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dump, loadAll } from 'js-yaml';
import { check, harden, verdict } from '../src/check.mjs';

const good = `
apiVersion: apps/v1
kind: Deployment
metadata: { name: web }
spec:
  replicas: 3
  selector: { matchLabels: { app: web } }
  template:
    metadata: { labels: { app: web } }
    spec:
      automountServiceAccountToken: false
      securityContext: { runAsNonRoot: true }
      topologySpreadConstraints: [{ maxSkew: 1, topologyKey: topology.kubernetes.io/zone, whenUnsatisfiable: ScheduleAnyway, labelSelector: { matchLabels: { app: web } } }]
      containers:
        - name: web
          image: localhost:5000/web:1.2.3
          resources: { requests: { cpu: 100m, memory: 128Mi }, limits: { memory: 256Mi } }
          readinessProbe: { httpGet: { path: /ready, port: 80 } }
          livenessProbe: { httpGet: { path: /alive, port: 80 } }
          securityContext: { allowPrivilegeEscalation: false, readOnlyRootFilesystem: true }
          env: [{ name: DB_PASSWORD, valueFrom: { secretKeyRef: { name: web, key: db } } }, { name: TOKEN_FILE, value: /run/token }]
---
apiVersion: policy/v1
kind: PodDisruptionBudget
metadata: { name: web }
spec: { maxUnavailable: 1, selector: { matchLabels: { app: web } } }
---
apiVersion: v1
kind: Service
metadata: { name: web }
spec: { selector: { app: web }, ports: [{ port: 80 }] }
`;
const docs = () => loadAll(good), ids = d => check(d).map(f => f.id);
const change = f => { const d = docs(); f(d[0].spec.template.spec, d[0].spec.template.spec.containers[0], d); return ids(d); };

test('a good manifest has no findings', () => { assert.deepEqual(ids(docs()), []); assert.equal(verdict([]), 'Ready to ship'); });
const cases = {
  'no-image': (s, c) => { delete c.image; },  'floating-image': (s, c) => { c.image = 'localhost:5000/web'; }, 'no-requests': (s, c) => { delete c.resources; }, 'no-memory-limit': (s, c) => { delete c.resources.limits; },
  'no-readiness': (s, c) => { delete c.readinessProbe; }, 'same-probes': (s, c) => { c.livenessProbe = structuredClone(c.readinessProbe); }, 'secret-in-text': (s, c) => { c.env.push({ name: 'API_KEY', value: 'abc' }); },
  'may-be-root': s => { delete s.securityContext; }, 'root-user': s => { s.securityContext.runAsUser = 0; }, privileged: (s, c) => { c.securityContext = { privileged: true, readOnlyRootFilesystem: true }; },
  escalation: (s, c) => { delete c.securityContext.allowPrivilegeEscalation; }, 'writable-root': (s, c) => { delete c.securityContext.readOnlyRootFilesystem; }, 'host-path': s => { s.volumes = [{ name: 'x', hostPath: { path: '/' } }]; },
  'host-namespace': s => { s.hostNetwork = true; }, 'default-token': s => { delete s.automountServiceAccountToken; }, 'not-spread': s => { delete s.topologySpreadConstraints; },
  'no-budget': (s, c, d) => { d[1].spec.selector.matchLabels.app = 'other'; }, 'one-replica': (s, c, d) => { d[0].spec.replicas = 1; }, 'service-selects-nothing': (s, c, d) => { d[2].spec.selector.app = 'wbe'; },
  'node-port': (s, c, d) => { d[2].spec.type = 'NodePort'; }, 'removed-api': (s, c, d) => { d[1].apiVersion = 'policy/v1beta1'; },
  'rbac-wildcard': (s, c, d) => { d.push({ apiVersion: 'rbac.authorization.k8s.io/v1', kind: 'Role', metadata: { name: 'r' }, rules: [{ verbs: ['*'], resources: ['pods'] }] }); },
  'cluster-admin': (s, c, d) => { d.push({ apiVersion: 'rbac.authorization.k8s.io/v1', kind: 'ClusterRoleBinding', metadata: { name: 'r' }, roleRef: { name: 'cluster-admin' } }); },
  'ingress-tls': (s, c, d) => { d.push({ apiVersion: 'networking.k8s.io/v1', kind: 'Ingress', metadata: { name: 'r' }, spec: {} }); }, 'not-kubernetes': (s, c, d) => { d.push({ name: 'x' }); },
};
for (const [id, f] of Object.entries(cases)) test(`finds ${id}, and nothing else`, () => assert.deepEqual(change(f), [id]));

test('every finding says why, and the fixes are valid YAML', () => {
  for (const f of Object.values(cases)) { const d = docs(); f(d[0].spec.template.spec, d[0].spec.template.spec.containers[0], d); for (const x of check(d)) { assert.ok(x.why.length > 15 && x.where); if (x.fix) assert.doesNotThrow(() => loadAll(x.fix), x.fix); } }
});
test('adding safe settings solves what it can and keeps the rest', () => {
  const plain = loadAll('apiVersion: apps/v1\nkind: Deployment\nmetadata: {name: a, namespace: n}\nspec: {replicas: 2, selector: {matchLabels: {app: a}}, template: {metadata: {labels: {app: a}}, spec: {containers: [{name: a, image: a}]}}}');
  const before = JSON.stringify(plain), after = harden(plain);
  assert.equal(JSON.stringify(plain), before);
  assert.deepEqual(ids(loadAll(after.map(d => dump(d, { noRefs: true })).join('---\n'))).sort(), ['floating-image', 'no-readiness', 'no-requests', 'writable-root']);
  assert.equal(after[1].metadata.namespace, 'n');
});
test('finds a workload without a pod', () => assert.deepEqual(ids([{ apiVersion: 'apps/v1', kind: 'Deployment', metadata: { name: 'x' }, spec: {} }]), ['no-pod']));
test('reads lists and jobs', () => {
  const list = { kind: 'List', apiVersion: 'v1', items: [{ apiVersion: 'batch/v1', kind: 'CronJob', metadata: { name: 'c' }, spec: { jobTemplate: { spec: { template: { spec: { containers: [{ name: 'c', image: 'a:latest' }] } } } } } }] };
  const found = ids([list]); assert.ok(found.includes('floating-image')); assert.ok(!found.includes('no-readiness'));
});
test('the command fails only for problems that must be fixed', () => {
  const dir = mkdtempSync(join(tmpdir(), 'k8s-')), ok = join(dir, 'ok.yaml'), bad = join(dir, 'bad.yaml');
  writeFileSync(ok, good); writeFileSync(bad, good.replace(':1.2.3', ':latest'));
  assert.match(execFileSync('node', ['cli.mjs', ok], { encoding: 'utf8' }), /Ready to ship/);
  assert.equal(spawnSync('node', ['cli.mjs', bad]).status, 1);
  assert.equal(spawnSync('node', ['cli.mjs', '-'], { input: 'a: b: c' }).status, 2);
});
