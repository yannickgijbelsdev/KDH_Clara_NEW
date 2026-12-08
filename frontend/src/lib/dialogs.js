// Promise-based replacements for window.confirm / window.prompt, rendered by <DialogHost />.
let push = null;
const queue = [];

export function registerDialogHost(fn) {
  push = fn;
  while (queue.length) push(queue.shift());
  return () => { if (push === fn) push = null; };
}

function open(request) {
  return new Promise((resolve) => {
    const item = { ...request, resolve };
    if (push) push(item);
    else queue.push(item);
  });
}

const DANGER = /\b(delete|remove|disconnect|deactivate|unpublish|discard|empty|wipe|reset|revoke)\b/i;

function normalise(input) {
  const opts = typeof input === 'string' ? { message: input } : { ...input };
  if (opts.message && !opts.title) {
    const msg = String(opts.message).trim();
    let [first, ...rest] = msg.split(/\n\s*\n/);
    // "Delete X? This cannot be undone." → question as title, the rest underneath
    const q = first.indexOf('? ');
    if (!rest.length && q > 0 && q < first.length - 2) {
      rest = [first.slice(q + 2)];
      first = first.slice(0, q + 1);
    }
    opts.title = first.trim();
    opts.description = opts.description ?? (rest.join('\n\n').trim() || undefined);
  }
  if (!opts.confirmLabel) {
    const verb = (opts.title || '').match(DANGER)?.[1];
    opts.confirmLabel = verb ? verb[0].toUpperCase() + verb.slice(1).toLowerCase() : 'Continue';
  }
  if (!opts.tone) opts.tone = DANGER.test(opts.title || '') || DANGER.test(opts.confirmLabel) ? 'danger' : 'default';
  return opts;
}

/** Resolves true (confirm), false (cancel button) or null (closed). */
export function confirmAction(input) {
  return open({ kind: 'confirm', ...normalise(input) });
}

/** Resolves the entered text, or null when cancelled. */
export function promptText(input) {
  const opts = typeof input === 'string' ? { title: input } : input;
  return open({ kind: 'prompt', confirmLabel: 'Save', tone: 'default', ...opts });
}
