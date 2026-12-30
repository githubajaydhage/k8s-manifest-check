// The parts, the steps and the setup that arch.mjs shows
export default {
 "lead": "One file with 26 rules, used in three places. What you see on this page is exactly what your pipeline says.",
 "parts": {
  "tests": {
   "at": "3 1",
   "name": "Tests",
   "what": "Each rule has a test that breaks a good manifest in exactly one way and expects exactly this one finding.",
   "code": {
    "file": "test/check.test.mjs",
    "line": 25,
    "lines": 4,
    "text": "image: localhost:5000/web:1.2.3\nresources: { requests: { cpu: 100m, memory: 128Mi }, limits: { memory: 256Mi } }\nreadinessProbe: { httpGet: { path: /ready, port: 80 } }\nlivenessProbe: { httpGet: { path: /alive, port: 80 } }"
   },
   "try": "npm install && npm test",
   "where": "in your terminal"
  },
  "page": {
   "at": "4 1",
   "name": "This page",
   "what": "Checks while you type. Nothing is uploaded.",
   "code": {
    "file": "web/app.mjs",
    "line": 53,
    "lines": 1,
    "text": "const found = check(docs); $('verdict').textContent = verdict(found);"
   }
  },
  "manifest": {
   "at": "1 2",
   "name": "Your manifest",
   "what": "What you want to send to Kubernetes. The output of Helm and Kustomize works as well.",
   "try": "helm template ./chart > all.yaml",
   "where": "in your terminal"
  },
  "parser": {
   "at": "2 2",
   "name": "Parser",
   "what": "js-yaml, the only library in this project, turns the text into objects. A list of objects is taken apart.",
   "code": {
    "file": "src/check.mjs",
    "line": 15,
    "lines": 1,
    "text": "const flat = docs => docs.filter(Boolean).flatMap(d => (d.kind === 'List' ? d.items || [] : [d]));"
   }
  },
  "rules": {
   "at": "3 2",
   "name": "Rules",
   "what": "Each finding has a level, the place, a reason and a fix to copy. Some rules look at several objects together, such as a service that finds no pod.",
   "code": {
    "file": "src/check.mjs",
    "line": 61,
    "lines": 1,
    "text": "if (!c.readinessProbe) at('stop', 'no-readiness', 'no readiness probe', 'Traffic arrives before the app can answer, so every release drops requests.', 'readinessProb …"
   }
  },
  "command": {
   "at": "4 2",
   "name": "Command",
   "what": "Prints the findings and ends with an error only when something must be fixed first.",
   "code": {
    "file": "cli.mjs",
    "line": 13,
    "lines": 1,
    "text": "process.exit(found.some(f => f.level === 'stop') ? 1 : 0);"
   },
   "try": "npx github:githubajaydhage/k8s-manifest-check deploy.yaml",
   "where": "in your terminal"
  },
  "harden": {
   "at": "3 3",
   "name": "Safe settings",
   "what": "Adds what can be added without knowing the program: fewer rights, spreading over zones and a disruption budget. Images, probes and sizes are left to you.",
   "code": {
    "file": "src/check.mjs",
    "line": 77,
    "lines": 1,
    "text": "for (const c of [...(s.initContainers || []), ...(s.containers || [])]) if (!c.securityContext?.privileged) c.securityContext = { runAsNonRoot: true, allowPrivilegeE …"
   }
  },
  "action": {
   "at": "4 3",
   "name": "GitHub Action",
   "what": "Runs the command on every pull request.",
   "code": {
    "file": "action.yml",
    "line": 11,
    "lines": 6,
    "text": "- shell: bash\n  run: |\n    cd \"$GITHUB_ACTION_PATH\" && npm install --omit=dev --no-audit --no-fund --silent\n    cd \"$GITHUB_WORKSPACE\" && node \"$GITHUB_ACTION_PATH/cli.mjs\" $FILES\n  env:\n    FILES: ${{ inputs.files }}"
   }
  }
 },
 "links": [
  "manifest parser",
  "parser rules",
  "tests rules",
  "rules page",
  "rules command",
  "rules harden",
  "command action"
 ],
 "flows": [
  {
   "name": "Follow a manifest",
   "steps": [
    {
     "path": "manifest parser",
     "say": "You paste a deployment and a service. The parser makes two objects of them."
    },
    {
     "path": "parser rules",
     "say": "First, each object on its own: does a newer cluster still know this version of it?",
     "code": {
      "file": "src/check.mjs",
      "line": 25,
      "lines": 1,
      "text": "if (gone) say('stop', 'removed-api', o, `${o.apiVersion} was removed in Kubernetes ${gone[2]}`, 'A cluster on a newer version refuses this object, usually in the mid …"
     }
    },
    {
     "path": "rules",
     "say": "Then the pods: which image, which rights, how much memory, and how does Kubernetes know that the program is ready?",
     "code": {
      "file": "src/check.mjs",
      "line": 51,
      "lines": 1,
      "text": "else if (!tag || tag === 'latest') at('stop', 'floating-image', tag ? 'the image uses the tag latest' : 'the image has no tag, so it means latest', 'Two pods of one …"
     }
    },
    {
     "path": "rules",
     "say": "Then the objects together: does the service find any pod, and may all copies stop at once?",
     "code": {
      "file": "src/check.mjs",
      "line": 43,
      "lines": 1,
      "text": "if (!budgets.some(b => covers(b.spec?.selector?.matchLabels, t.metadata?.labels))) say('should', 'no-budget', o, 'There is no PodDisruptionBudget for it in this file …"
     }
    },
    {
     "path": "rules page",
     "say": "The worst comes first. Every finding says why it matters and shows the fix."
    },
    {
     "path": "rules harden page",
     "say": "One button adds the settings that are always right."
    }
   ]
  }
 ],
 "setup": [
  {
   "has": "manifest parser rules page",
   "say": "Paste your manifest at the top of this page. That is all."
  },
  {
   "has": "command",
   "say": "Or check files in the terminal, without installing anything.",
   "run": "npx github:githubajaydhage/k8s-manifest-check deploy.yaml\nhelm template ./chart | npx github:githubajaydhage/k8s-manifest-check -"
  },
  {
   "has": "action",
   "say": "Check every pull request with this step in your workflow.",
   "run": "- uses: githubajaydhage/k8s-manifest-check@main\n  with:\n    files: k8s/deploy.yaml k8s/service.yaml"
  },
  {
   "has": "tests harden",
   "say": "Want to change a rule? Get the code, change it, and let the tests tell you what else changed.",
   "run": "git clone https://github.com/githubajaydhage/k8s-manifest-check\ncd k8s-manifest-check\nnpm install\nnpm test"
  }
 ],
 "real": [
  "It looks at files and not at a running cluster. To refuse bad objects in the cluster itself, use Kyverno, Gatekeeper or a built-in admission policy.",
  "A clean result means none of the 26 rules was broken. It does not mean the program is healthy."
 ],
 "repo": "k8s-manifest-check",
 "commit": "6d81b0d815cd"
};
