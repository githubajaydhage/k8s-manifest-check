import { dump, loadAll } from './js-yaml.mjs';
import { LEVELS, check, harden, verdict } from './check.mjs';
const $ = id => document.getElementById(id), el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text) n.textContent = text; return n; };
const LAMP = { stop: 'bad', should: 'warn', tip: 'info' };
const EXAMPLE = `apiVersion: apps/v1
kind: Deployment
metadata:
  name: orders
spec:
  replicas: 3
  selector:
    matchLabels: { app: orders }
  template:
    metadata:
      labels: { app: orders }
    spec:
      containers:
        - name: api
          image: registry.example.com/orders
          ports:
            - containerPort: 8080
          env:
            - name: DB_PASSWORD
              value: hunter2
          livenessProbe:
            httpGet: { path: /health, port: 8080 }
---
apiVersion: v1
kind: Service
metadata:
  name: orders
spec:
  selector: { app: order }
  ports:
    - port: 80
      targetPort: 8080
---
apiVersion: policy/v1beta1
kind: PodDisruptionBudget
metadata:
  name: other
spec:
  minAvailable: 1
  selector:
    matchLabels: { app: other }
`;
function run() {
  const text = $('yaml').value; $('note').textContent = '';
  if (!text.trim()) { $('verdict').textContent = 'Nothing to check yet'; $('out').replaceChildren(); return; }
  let docs;
  try { docs = loadAll(text).filter(Boolean); if (docs.some(d => typeof d !== 'object')) throw new Error('this is not a Kubernetes object'); }
  catch (e) { $('verdict').textContent = 'This is not valid YAML yet'; $('out').replaceChildren(el('pre', '', e.message)); return; }
  const found = check(docs); $('verdict').textContent = verdict(found);
  $('out').replaceChildren(...Object.keys(LEVELS).filter(l => found.some(f => f.level === l)).map(l => {
    const s = el('section'), h = el('h3'), list = el('div', 'plate'); h.append(el('span', `lamp ${LAMP[l]}`), LEVELS[l]);
    for (const f of found.filter(x => x.level === l)) { const a = el('article'); a.append(el('span', 'where', f.where), el('b', '', f.message), el('p', '', f.why)); if (f.fix) { const d = el('details'); d.append(el('summary', '', 'Show the fix'), el('pre', '', f.fix)); a.append(d); } list.append(a); }
    s.append(h, list); return s;
  }));
}
let wait; $('yaml').addEventListener('input', () => { clearTimeout(wait); wait = setTimeout(run, 250); });
$('example').onclick = () => { $('yaml').value = EXAMPLE; run(); };
$('harden').onclick = () => { try { const docs = loadAll($('yaml').value).filter(Boolean); if (!docs.length) return; $('yaml').value = harden(docs).map(d => dump(d, { lineWidth: 120, noRefs: true })).join('---\n'); run(); $('note').textContent = 'Added security settings, zone spreading and a disruption budget. Test it: an image that needs root will not start any more.'; } catch { run(); } };
$('yaml').value = EXAMPLE; run();
