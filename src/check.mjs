// The rules. Input: parsed Kubernetes objects. Output: findings with a level, a reason and a fix.
export const LEVELS = { stop: 'Fix first', should: 'Should fix', tip: 'Worth knowing' };
const WORKLOADS = ['Deployment', 'StatefulSet', 'DaemonSet', 'ReplicaSet', 'Job', 'CronJob', 'Pod'], SERVING = ['Deployment', 'StatefulSet', 'DaemonSet'];
// API versions that newer clusters refuse, and the release that dropped them
const GONE = [
  [/^extensions\/v1beta1$/, /./, '1.16 or 1.22', 'apps/v1 or networking.k8s.io/v1'], [/^apps\/v1beta[12]$/, /./, '1.16', 'apps/v1'],
  [/^networking\.k8s\.io\/v1beta1$/, /^Ingress(Class)?$/, '1.22', 'networking.k8s.io/v1'], [/^rbac\.authorization\.k8s\.io\/v1beta1$/, /./, '1.22', 'rbac.authorization.k8s.io/v1'],
  [/^apiextensions\.k8s\.io\/v1beta1$/, /./, '1.22', 'apiextensions.k8s.io/v1'], [/^batch\/v1beta1$/, /^CronJob$/, '1.25', 'batch/v1'], [/^policy\/v1beta1$/, /^PodDisruptionBudget$/, '1.25', 'policy/v1'],
  [/^policy\/v1beta1$/, /^PodSecurityPolicy$/, '1.25', 'Pod Security Standards'], [/^autoscaling\/v2beta1$/, /./, '1.25', 'autoscaling/v2'], [/^autoscaling\/v2beta2$/, /./, '1.26', 'autoscaling/v2'],
];
const nameOf = o => `${o.kind}/${o.metadata?.name || o.metadata?.generateName || 'unnamed'}`;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const covers = (selector, labels) => !!selector && Object.entries(selector).every(([k, v]) => labels?.[k] === v) && Object.keys(selector).length > 0;
export const template = o => o.kind === 'Pod' ? o : o.kind === 'CronJob' ? o.spec?.jobTemplate?.spec?.template : o.spec?.template;
const flat = docs => docs.filter(Boolean).flatMap(d => (d.kind === 'List' ? d.items || [] : [d]));

export function check(docs) {
  const all = flat(docs), out = [];
  const say = (level, id, o, message, why, fix = '') => out.push({ level, id, where: nameOf(o), message, why, fix });
  const budgets = all.filter(o => o.kind === 'PodDisruptionBudget'), workloads = all.filter(o => WORKLOADS.includes(o.kind));

  for (const o of all) {
    if (!o.kind || !o.apiVersion) { say('stop', 'not-kubernetes', { kind: o.kind || 'Object', metadata: o.metadata }, 'This is missing its kind or apiVersion', 'Kubernetes refuses an object without both.'); continue; }
    const gone = GONE.find(([v, k]) => v.test(o.apiVersion) && k.test(o.kind));
    if (gone) say('stop', 'removed-api', o, `${o.apiVersion} was removed in Kubernetes ${gone[2]}`, 'A cluster on a newer version refuses this object, usually in the middle of an upgrade.', `apiVersion: ${gone[3]}`);
    if (o.kind === 'Ingress' && !o.spec?.tls?.length) say('should', 'ingress-tls', o, 'The Ingress has no TLS', 'Logins and cookies would cross the network in clear text, unless TLS ends in front of it.', 'tls:\n  - hosts: [app.example.com]\n    secretName: app-tls');
    if (o.kind === 'Service') {
      if (o.spec?.type === 'NodePort') say('should', 'node-port', o, 'NodePort opens a port on every machine', 'Anyone who can reach a machine can reach this service, past your gateway.', 'type: ClusterIP');
      if (o.spec?.selector && workloads.length && !workloads.some(w => covers(o.spec.selector, template(w)?.metadata?.labels))) say('should', 'service-selects-nothing', o, 'No workload in this file has the labels this Service looks for', 'A Service without matching pods answers nothing. If the workload is in another file, ignore this.');
    }
    if (['Role', 'ClusterRole'].includes(o.kind)) for (const r of o.rules || []) if (r.verbs?.includes('*') || r.resources?.includes('*')) { say('stop', 'rbac-wildcard', o, 'This role allows everything with *', 'It also covers kinds that do not exist yet, and secrets.', 'verbs: [get, list, watch]\nresources: [configmaps]'); break; }
    if (/RoleBinding$/.test(o.kind) && o.roleRef?.name === 'cluster-admin') say('stop', 'cluster-admin', o, 'This gives away full control of the cluster', 'Whoever takes over this account owns every namespace.');
  }

  for (const o of workloads) {
    const t = template(o), s = t?.spec;
    if (!s) { say('stop', 'no-pod', o, 'There is no pod template', 'Nothing would run.'); continue; }
    const serving = SERVING.includes(o.kind), replicas = o.spec?.replicas ?? 1, pod = s.securityContext || {};
    for (const k of ['hostNetwork', 'hostPID', 'hostIPC']) if (s[k]) say('stop', 'host-namespace', o, `${k} is on`, 'The pod can see or reach things that belong to the machine and to other pods.', `${k}: false`);
    for (const v of s.volumes || []) if (v.hostPath) say('stop', 'host-path', o, `Volume ${v.name} mounts ${v.hostPath.path} from the machine`, 'A pod that can write there can take over the machine.', `- name: ${v.name}\n  emptyDir: {}`);
    if (o.kind === 'Deployment' && replicas < 2) say('should', 'one-replica', o, 'Only one replica runs', 'Every machine upgrade or crash means an outage.', 'replicas: 3');
    if (['Deployment', 'StatefulSet'].includes(o.kind) && replicas > 1) {
      if (!budgets.some(b => covers(b.spec?.selector?.matchLabels, t.metadata?.labels))) say('should', 'no-budget', o, 'There is no PodDisruptionBudget for it in this file', 'Draining machines may stop all replicas at the same time.', `apiVersion: policy/v1\nkind: PodDisruptionBudget\nmetadata:\n  name: ${o.metadata?.name}\nspec:\n  maxUnavailable: 1\n  selector:\n    matchLabels: ${JSON.stringify(o.spec?.selector?.matchLabels || t.metadata?.labels || {})}`);
      if (!s.topologySpreadConstraints?.length && !s.affinity?.podAntiAffinity) say('should', 'not-spread', o, 'Nothing spreads the replicas over zones or machines', 'All of them may land on one machine and fail together.', `topologySpreadConstraints:\n  - maxSkew: 1\n    topologyKey: topology.kubernetes.io/zone\n    whenUnsatisfiable: ScheduleAnyway\n    labelSelector:\n      matchLabels: ${JSON.stringify(t.metadata?.labels || {})}`);
    }
    if (s.automountServiceAccountToken !== false && !s.serviceAccountName) say('tip', 'default-token', o, 'It gets a token for the Kubernetes API', 'Most apps never call the API. Without the token, a break-in is worth less.', 'automountServiceAccountToken: false');
    for (const c of [...(s.initContainers || []), ...(s.containers || [])]) {
      const at = (level, id, message, why, fix) => say(level, id, o, `${c.name}: ${message}`, why, fix), sc = c.securityContext || {}, main = (s.containers || []).includes(c), image = c.image || '';
      const tag = image.includes('@') ? 'digest' : (image.split('/').pop().split(':')[1] || '');
      if (!image) at('stop', 'no-image', 'no image is set', 'The container cannot start.');
      else if (!tag || tag === 'latest') at('stop', 'floating-image', tag ? 'the image uses the tag latest' : 'the image has no tag, so it means latest', 'Two pods of one release may run different code, and there is nothing to roll back to.', `image: ${image.replace(/:latest$/, '')}:1.4.2`);
      if (sc.privileged) at('stop', 'privileged', 'it runs privileged', 'It has the same power as root on the machine.', 'securityContext:\n  privileged: false');
      if ((sc.runAsUser ?? pod.runAsUser) === 0) at('stop', 'root-user', 'it runs as root on purpose', 'A bug in the app becomes a bug with root rights.', 'securityContext:\n  runAsNonRoot: true\n  runAsUser: 10001');
      else if (!(sc.runAsNonRoot ?? pod.runAsNonRoot)) at('should', 'may-be-root', 'nothing stops it from running as root', 'Many images start as root unless told otherwise.', 'securityContext:\n  runAsNonRoot: true');
      if (!sc.privileged && sc.allowPrivilegeEscalation !== false) at('should', 'escalation', 'it may gain more rights while running', 'Programs with the setuid bit could become root.', 'securityContext:\n  allowPrivilegeEscalation: false\n  capabilities:\n    drop: [ALL]');
      if (sc.readOnlyRootFilesystem !== true) at('tip', 'writable-root', 'its own files can be changed', 'With a read-only file system, an attacker cannot leave tools behind. Mount an emptyDir where the app must write.', 'securityContext:\n  readOnlyRootFilesystem: true');
      const r = c.resources || {}, asks = ['cpu', 'memory'].filter(k => !(r.requests?.[k] ?? r.limits?.[k]));
      if (asks.length) at(main ? 'stop' : 'should', 'no-requests', `no ${asks.join(' and ')} request`, 'The scheduler guesses, packs machines too full, and this pod is among the first to be stopped when memory runs out.', 'resources:\n  requests:\n    cpu: 100m\n    memory: 128Mi\n  limits:\n    memory: 256Mi');
      else if (!r.limits?.memory) at('should', 'no-memory-limit', 'no memory limit', 'One leak can take down everything else on the machine.', `resources:\n  limits:\n    memory: ${r.requests.memory}`);
      if (serving && main) {
        if (!c.readinessProbe) at('stop', 'no-readiness', 'no readiness probe', 'Traffic arrives before the app can answer, so every release drops requests.', 'readinessProbe:\n  httpGet:\n    path: /ready\n    port: 8080\n  periodSeconds: 5');
        if (c.livenessProbe && same(c.livenessProbe, c.readinessProbe)) at('should', 'same-probes', 'liveness and readiness are the same probe', 'When a database is slow, Kubernetes restarts healthy pods and makes it worse.', 'livenessProbe:\n  httpGet:\n    path: /alive   # must not call anything outside the pod\n    port: 8080\n  failureThreshold: 6');
      }
      for (const e of c.env || []) if (typeof e.value === 'string' && e.value && /(passw|secret|token|api_?key|private_?key|credential)/i.test(e.name) && !/(_file|_path|_url|_name)$/i.test(e.name)) at('stop', 'secret-in-text', `${e.name} holds its value in plain text`, 'Everyone who can read this file, its Git history or the pod can read it.', `- name: ${e.name}\n  valueFrom:\n    secretKeyRef:\n      name: ${o.metadata?.name || 'app'}\n      key: ${e.name.toLowerCase()}`);
    }
  }
  const order = Object.keys(LEVELS);
  return out.sort((a, b) => order.indexOf(a.level) - order.indexOf(b.level));
}

// Adds what can be added without knowing the app. Images, probes and sizes are left alone, because only you know those.
export function harden(docs) {
  const copy = structuredClone(flat(docs)), extra = [];
  for (const o of copy.filter(x => WORKLOADS.includes(x.kind))) {
    const t = template(o), s = t?.spec; if (!s) continue;
    if (!s.serviceAccountName) s.automountServiceAccountToken ??= false;
    for (const c of [...(s.initContainers || []), ...(s.containers || [])]) if (!c.securityContext?.privileged) c.securityContext = { runAsNonRoot: true, allowPrivilegeEscalation: false, capabilities: { drop: ['ALL'] }, ...c.securityContext };
    const labels = o.spec?.selector?.matchLabels || t.metadata?.labels;
    if (['Deployment', 'StatefulSet'].includes(o.kind) && (o.spec.replicas ?? 1) > 1 && labels) {
      if (!s.topologySpreadConstraints && !s.affinity?.podAntiAffinity) s.topologySpreadConstraints = [{ maxSkew: 1, topologyKey: 'topology.kubernetes.io/zone', whenUnsatisfiable: 'ScheduleAnyway', labelSelector: { matchLabels: { ...labels } } }];
      if (!copy.some(b => b.kind === 'PodDisruptionBudget' && covers(b.spec?.selector?.matchLabels, t.metadata?.labels))) extra.push({ apiVersion: 'policy/v1', kind: 'PodDisruptionBudget', metadata: { name: o.metadata.name, ...(o.metadata.namespace && { namespace: o.metadata.namespace }) }, spec: { maxUnavailable: 1, selector: { matchLabels: { ...labels } } } });
    }
  }
  return [...copy, ...extra];
}
export const verdict = f => { const n = l => f.filter(x => x.level === l).length; return n('stop') ? `${n('stop')} ${n('stop') === 1 ? 'problem' : 'problems'} to fix first, ${n('should')} more to improve` : n('should') ? `Nothing that must stop it, ${n('should')} to improve` : 'Ready to ship'; };
