import { defaultForm, getPartition, getPreset, instanceStyle, presetsFor, usableWith } from './lib/presets';
import { generateLines, generateScript } from './lib/generate';
import { validate } from './lib/validate';
import { decodeForm, encodeForm } from './lib/share';
import { describeMinutes, parseSlurmTime } from './lib/time';
import { explainScript, type ExplainedScript } from './lib/parse';
import type { Format, JobForm, MailType, ScriptLine, Warning } from './lib/types';
import APP_HTML from './app.html?raw';

export type View = 'write' | 'explain';

export interface StartOptions {
  /** The view to open first. Without it, the page opens Explain my script when the address ends in #explain. */
  view?: View;
  /** false hides the Write and Explain tabs, for a host page that shows one view and links to the other. */
  tabs?: boolean;
  /**
   * The address of the host's Write a script page. When it is set, "Edit it in the form" opens that page with
   * the pasted script's settings in the address, in place of switching tabs.
   */
  writeUrl?: string;
}

/** Draws the app into root and wires it up. Call it once per page. */
/** The example behind "Try an example": a script with several common mistakes. */
const EXAMPLE = `#!/bin/bash
#SBATCH --job-name=analysis
#SBATCH --partition=bsudfq
#SBATCH --ntasks=8
#SBATCH --mem=4
#SBATCH --time=2:00
#SBATCH --output=logs/%x-%j.out

python analyse.py
#SBATCH --mail-type=END
`;

export function start(root: HTMLElement, options: StartOptions = {}): void {
  root.innerHTML = APP_HTML;

  const $ = <T extends HTMLElement>(sel: string) => root.querySelector(sel) as T;
  const formEl = $<HTMLFormElement>('#job-form');
  const clusterSelect = $<HTMLSelectElement>('#cluster');
  const formatSelect = $<HTMLSelectElement>('#format');
  const partitionSelect = $<HTMLSelectElement>('#partition-select');
  const partitionText = $<HTMLInputElement>('#partition-text');
  const gpuTypeField = $<HTMLElement>('#gpu-type-field');
  const gpuTypeSelect = $<HTMLSelectElement>('#gpu-type-select');
  const gpuTypeText = $<HTMLInputElement>('#gpu-type-text');
  const scriptEl = $<HTMLDivElement>('#script');
  const explainEl = $<HTMLDivElement>('#explain');
  const warningsEl = $<HTMLDivElement>('#warnings');
  const statusEl = $<HTMLParagraphElement>('#status');

  let form: JobForm = decodeForm(location.hash) ?? defaultForm();
  let lines: ScriptLine[] = [];
  let pinned: number | null = null;

  const field = <T extends HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(name: string) =>
    formEl.querySelector(`[name="${name}"]`) as T | null;

  // ---------- Filling the form from state ----------

  /** Offers the presets that fit the chosen scheduler. Explain my script reads Slurm scripts, so it lists the Slurm ones. */
  function fillClusterOptions(format: Format = 'slurm'): void {
    const options = presetsFor(format);
    clusterSelect.replaceChildren(...options.map((p) => new Option(p.name, p.id)));
    clusterSelect.disabled = options.length < 2;
    const explainSelect = $<HTMLSelectElement>('#explain-cluster');
    if (!explainSelect.options.length) explainSelect.replaceChildren(...presetsFor('slurm').map((p) => new Option(p.name, p.id)));
  }

  function fillPartitionControl(): void {
    const preset = getPreset(form.cluster);
    const hasList = preset.partitions.length > 0;
    partitionSelect.hidden = !hasList;
    partitionSelect.disabled = !hasList;
    partitionText.hidden = hasList;
    partitionText.disabled = hasList;
    if (hasList) {
      const options = preset.partitions.map((p) => {
        const label = p.label
          ? `${p.label}${p.preemptable ? ' (can be stopped)' : ''}`
          : `${p.name}  (${p.kind === 'gpu' ? 'GPU' : 'CPU'}${p.preemptable ? ', can be stopped' : ''})`;
        return new Option(label, p.name);
      });
      if (form.partition && !getPartition(preset, form.partition)) options.push(new Option(`${form.partition} (not in preset)`, form.partition));
      partitionSelect.replaceChildren(...options);
      partitionSelect.value = form.partition;
    } else {
      partitionText.value = form.partition;
      partitionText.placeholder = preset.aws || preset.cloud ? 'name from sinfo, or empty for the default' : 'such as compute or gpu';
    }
  }

  function fillGpuTypeControl(): void {
    const preset = getPreset(form.cluster);
    const partition = getPartition(preset, form.partition);
    const generic = preset.partitions.length === 0;
    const types = partition?.gpuTypes ?? [];
    const showSelect = types.length > 0;
    const showText = generic;
    gpuTypeField.hidden = form.gpus <= 0 || (!showSelect && !showText);
    gpuTypeSelect.hidden = !showSelect;
    gpuTypeSelect.disabled = !showSelect;
    gpuTypeText.hidden = !showText || showSelect;
    gpuTypeText.disabled = !showText || showSelect;
    if (showSelect) {
      gpuTypeSelect.replaceChildren(new Option('any type', ''), ...types.map((t) => new Option(t, t)));
      if (form.gpuType && !types.includes(form.gpuType)) gpuTypeSelect.append(new Option(`${form.gpuType} (not here)`, form.gpuType));
      gpuTypeSelect.value = form.gpuType;
    } else if (showText) {
      gpuTypeText.value = form.gpuType;
    }
  }

  function fillForm(): void {
    formatSelect.value = form.format;
    fillClusterOptions(form.format);
    clusterSelect.value = form.cluster;
    fillPartitionControl();
    fillGpuTypeControl();
    const setValue = (name: keyof JobForm) => {
      const el = field<HTMLInputElement>(name);
      if (el) el.value = String(form[name]);
    };
    (['jobName', 'account', 'nodes', 'ntasks', 'cpusPerTask', 'memGB', 'memMode', 'gpus', 'days', 'hours', 'minutes',
      'arraySpec', 'output', 'error', 'mailUser', 'modules', 'condaEnv', 'command', 'extraDirectives', 'instanceType', 's3Input', 's3Output', 's3Results'] as (keyof JobForm)[]).forEach(setValue);
    (['exclusive', 'arrayEnabled', 'commentLines', 's3Enabled'] as const).forEach((name) => {
      const el = document.querySelector(`[name="${name}"]`) as HTMLInputElement;
      el.checked = form[name];
    });
    formEl.querySelectorAll<HTMLInputElement>('[name="mailTypes"]').forEach((el) => {
      el.checked = form.mailTypes.includes(el.value as MailType);
    });
    updateOutputPlaceholder();
    renderPresetInfo();
    renderFormatInfo();
  }

  // ---------- Reading the form into state ----------

  /** A number field. Empty or unreadable counts as zero, which the checks then report. */
  function num(name: string): number {
    const value = field<HTMLInputElement>(name)?.value.trim() ?? '';
    const n = Number(value);
    return value !== '' && Number.isFinite(n) ? n : 0;
  }

  function readForm(): JobForm {
    const text = (name: string) => field<HTMLInputElement>(name)?.value ?? '';
    const checked = (name: string) => (document.querySelector(`[name="${name}"]`) as HTMLInputElement).checked;
    const format = (['slurm', 'pbs', 'lsf'].includes(formatSelect.value) ? formatSelect.value : 'slurm') as Format;
    // Each preset belongs to one scheduler. Under another one the plain preset applies.
    const chosen = getPreset(clusterSelect.value);
    const preset = usableWith(chosen, format) ? chosen : getPreset('generic');
    const partition = preset.partitions.length ? partitionSelect.value : partitionText.value;
    const gpuType = !gpuTypeSelect.disabled ? gpuTypeSelect.value : !gpuTypeText.disabled ? gpuTypeText.value : '';
    return {
      format,
      cluster: preset.id,
      jobName: text('jobName'),
      account: text('account'),
      partition,
      nodes: num('nodes'),
      ntasks: num('ntasks'),
      cpusPerTask: num('cpusPerTask'),
      memMode: text('memMode') === 'per-cpu' ? 'per-cpu' : 'per-node',
      memGB: num('memGB'),
      gpus: num('gpus'),
      gpuType,
      days: num('days'),
      hours: num('hours'),
      minutes: num('minutes'),
      exclusive: checked('exclusive'),
      arrayEnabled: checked('arrayEnabled'),
      arraySpec: text('arraySpec'),
      output: text('output'),
      error: text('error'),
      mailTypes: [...formEl.querySelectorAll<HTMLInputElement>('[name="mailTypes"]:checked')].map((el) => el.value as MailType),
      mailUser: text('mailUser'),
      modules: text('modules'),
      condaEnv: text('condaEnv'),
      command: text('command'),
      extraDirectives: text('extraDirectives'),
      instanceType: text('instanceType'),
      s3Enabled: checked('s3Enabled'),
      s3Input: text('s3Input'),
      s3Output: text('s3Output'),
      s3Results: text('s3Results'),
      commentLines: checked('commentLines'),
    };
  }

  // ---------- Rendering ----------

  function renderPresetInfo(): void {
    const preset = getPreset(form.cluster);
    const box = $<HTMLDivElement>('#preset-info');
    box.replaceChildren();
    if (preset.notes) box.append(el('p', {}, preset.notes));
    const meta = el('p', { class: 'meta' });
    meta.append(`Checked ${preset.checked}. Source: `);
    preset.sources.forEach((src, i) => {
      if (i) meta.append(', ');
      meta.append(el('a', { href: src, target: '_blank', rel: 'noopener' }, new URL(src).pathname.replace(/^\/en\/latest\//, '').replace(/\/$/, '') || new URL(src).host));
    });
    meta.append('.');
    if (preset.reportUrl) {
      meta.append(' ');
      meta.append(el('a', { href: preset.reportUrl, target: '_blank', rel: 'noopener' }, 'Report an outdated preset'));
      meta.append('.');
    }
    box.append(meta);

    const hints = $<HTMLDivElement>('#module-hints');
    hints.replaceChildren(
      ...preset.moduleHints.map((m) => {
        const b = el('button', { type: 'button', class: 'chip' }, `+ ${m}`) as HTMLButtonElement;
        b.addEventListener('click', () => {
          const area = field<HTMLTextAreaElement>('modules')!;
          const current = area.value.split(/\s+/).filter(Boolean);
          if (!current.includes(m)) area.value = [...current, m].join('\n');
          update();
        });
        return b;
      }),
    );
    $<HTMLElement>('#account-hint').textContent = preset.accountRequired ? '(required on this cluster)' : '(if your cluster uses one)';
  }

  function renderPartitionInfo(): void {
    const preset = getPreset(form.cluster);
    const p = getPartition(preset, form.partition);
    const info = $<HTMLParagraphElement>('#partition-info');
    if (!p) {
      const how = { slurm: 'Run sinfo on the cluster to see its partitions.', pbs: 'Run qstat -Q on the cluster to see its queues.', lsf: 'Run bqueues on the cluster to see its queues.' };
      info.textContent = preset.partitions.length ? '' : how[form.format];
      return;
    }
    const facts: string[] = [];
    if (p.coresPerNode) {
      const tpc = p.threadsPerCore ?? 1;
      facts.push(`${p.mixedNodes ? 'up to ' : ''}${tpc > 1 ? `${p.coresPerNode} CPUs (${p.coresPerNode / tpc} cores)` : `${p.coresPerNode} cores`}`);
    }
    if (p.memPerNodeGB) facts.push(`${p.mixedNodes ? 'up to ' : ''}${p.memPerNodeGB} GB`);
    if (p.gpusPerNode) facts.push(`${p.mixedNodes ? 'up to ' : ''}${p.gpusPerNode} GPUs per node`);
    const max = parseSlurmTime(p.maxTime);
    if (max !== null) facts.push(`${describeMinutes(max)} at most`);
    if (p.maxNodesPerUser !== null) facts.push(`${p.maxNodesPerUser} ${p.maxNodesPerUser === 1 ? 'node' : 'nodes'} per user`);
    info.textContent = `${p.notes ?? ''} ${facts.length ? `Limits: ${facts.join(', ')}.` : ''}`.trim();
  }

  const SCHEDULER = {
    slurm: { submit: 'sbatch job.sh', status: 'squeue --me', queue: 'Partition', out: ['slurm-%j.out', 'slurm-%A_%a.out'] },
    pbs: { submit: 'qsub job.sh', status: 'qstat -u $USER', queue: 'Queue', out: ['named after the job', 'named after the job'] },
    lsf: { submit: 'bsub < job.sh', status: 'bjobs', queue: 'Queue', out: ['lsf-%J.out', 'lsf-%J_%I.out'] },
  } as const;

  function renderFormatInfo(): void {
    const info = SCHEDULER[form.format];
    $<HTMLElement>('#partition-label').textContent = info.queue;
    const presetCount = presetsFor(form.format).length;
    $<HTMLElement>('#cluster-field').hidden = presetCount < 2;
    $<HTMLElement>('#preset-info').hidden = presetCount < 2;
    $<HTMLElement>('#submit-cmd').textContent = info.submit;
    $<HTMLElement>('#status-cmd').textContent = info.status;
    $<HTMLElement>('#format-info').textContent =
      form.format === 'slurm'
        ? ''
        : form.format === 'pbs'
          ? form.cluster === 'generic'
            ? 'The form stays the same and the script uses PBS Pro lines. Pick a PBS cluster such as Aurora from the cluster menu, or type your queue name and check its limits in your local docs.'
            : ''
          : `The form stays the same and the script uses LSF lines. Cluster presets are for Slurm and PBS, so type your queue name and check its limits in your local docs. Submit with bsub < job.sh, and keep the < sign.`;
    $<HTMLElement>('#preview-title').textContent = `Your ${form.format === 'slurm' ? 'Slurm' : form.format === 'pbs' ? 'PBS' : 'LSF'} script`;
  }

  function updateOutputPlaceholder(): void {
    $<HTMLInputElement>('#output-input').placeholder = SCHEDULER[form.format].out[form.arrayEnabled ? 1 : 0];
    $<HTMLElement>('#array-details').hidden = !form.arrayEnabled;
    $<HTMLElement>('#s3-details').hidden = !form.s3Enabled;
    const style = form.format === 'slurm' ? instanceStyle(getPreset(form.cluster)) : null;
    $<HTMLElement>('#instance-field').hidden = !style;
    $<HTMLElement>('#instance-label').textContent = style === 'azure' ? 'VM size' : 'EC2 instance type';
    $<HTMLInputElement>('[name="instanceType"]').placeholder = style === 'azure' ? 'such as Standard_F4s_v2' : 'such as c6i.2xlarge or g5.xlarge';
  }

  function el(tag: string, attrs: Record<string, string> = {}, text?: string): HTMLElement {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    if (text !== undefined) node.textContent = text;
    return node;
  }

  /** Splits one script line into coloured pieces. Text only, never HTML. */
  function highlight(line: ScriptLine): HTMLElement[] {
    const span = (cls: string, text: string) => el('span', { class: cls }, text);
    if (line.kind === 'shebang' || line.kind === 'comment') return [span('tok-comment', line.text)];
    if (line.kind === 'directive') {
      const m = /^(#SBATCH)(\s+)(--[\w-]+)(=?)(.*)$/.exec(line.text);
      if (m) return [span('tok-sbatch', m[1]), span('', m[2]), span('tok-flag', m[3]), span('tok-punct', m[4]), span('tok-value', m[5])];
    }
    const parts = line.text.split(/("[^"]*")/);
    return parts.filter(Boolean).map((p) => (p.startsWith('"') ? span('tok-string', p) : span('', p)));
  }

  function renderScript(): void {
    scriptEl.replaceChildren(
      ...lines.map((line, i) => {
        const row = el('div', { class: `line kind-${line.kind}${line.explain ? ' has-explain' : ''}`, role: 'listitem', 'data-i': String(i) });
        const num = el('span', { class: 'ln', 'aria-hidden': 'true' }, String(i + 1));
        const code = el('code', {});
        code.append(...highlight(line));
        if (!line.text) code.append('\u00a0');
        row.append(num, code);
        if (line.explain) {
          row.tabIndex = 0;
          row.setAttribute('aria-describedby', 'explain');
          row.title = line.explain;
        }
        if (pinned === i) row.classList.add('active');
        return row;
      }),
    );
    showExplain(pinned);
  }

  function showExplain(i: number | null): void {
    explainEl.replaceChildren();
    const line = i === null ? undefined : lines[i];
    if (!line?.explain) {
      explainEl.append(el('p', { class: 'explain-empty' }, 'Hover over a line, or tap it, to see what it does.'));
      return;
    }
    const head = el('p', { class: 'explain-line' });
    head.append(el('span', { class: 'explain-num' }, `Line ${i! + 1}`), ' ', el('code', {}, line.text));
    explainEl.append(head, el('p', {}, line.explain));
  }

  function renderWarnings(list: Warning[]): void {
    renderWarningList(warningsEl, list, true);
  }

  function renderWarningList(target: HTMLElement, list: Warning[], linkFields: boolean): void {
    target.replaceChildren();
    if (!list.length) {
      target.append(el('p', { class: 'ok' }, 'No problems found. Check the limits on your cluster if it is not in the presets.'));
      return;
    }
    const labels = { error: 'Will fail', warning: 'Check this', note: 'Good to know' } as const;
    const ul = el('ul', {});
    for (const w of list) {
      const li = el('li', { class: `w-${w.severity}`, 'data-id': w.id });
      li.append(el('span', { class: 'badge' }, labels[w.severity]), ' ', el('span', {}, w.message));
      if (linkFields && w.field) {
        li.classList.add('clickable');
        li.addEventListener('click', () => {
          const target = formEl.querySelector<HTMLElement>(`[name="${w.field}"]:not([disabled]):not([hidden])`);
          target?.focus();
          target?.scrollIntoView({ block: 'center', behavior: 'smooth' });
        });
      }
      ul.append(li);
    }
    target.append(ul);
  }

  function update(): void {
    const previous = form;
    form = readForm();
    if (previous.format !== form.format) {
      fillClusterOptions(form.format);
      clusterSelect.value = form.cluster;
      renderFormatInfo();
    }
    if (previous.cluster !== form.cluster) {
      // A new cluster means new partitions, so start from its defaults for those.
      form.partition = getPreset(form.cluster).defaultPartition;
      form.gpuType = '';
      fillPartitionControl();
      renderPresetInfo();
      renderFormatInfo();
    }
    const preset = getPreset(form.cluster);
    if (previous.partition !== form.partition && preset.partitions.length) {
      // Keep the GPU type only when the new partition offers it.
      if (!getPartition(preset, form.partition)?.gpuTypes.includes(form.gpuType)) form.gpuType = '';
    }
    fillGpuTypeControl();
    updateOutputPlaceholder();
    renderPartitionInfo();
    lines = generateLines(form);
    if (pinned !== null && pinned >= lines.length) pinned = null;
    renderScript();
    renderWarnings(validate(form, preset));
  }

  function flash(message: string): void {
    statusEl.textContent = message;
    window.setTimeout(() => {
      if (statusEl.textContent === message) statusEl.textContent = '';
    }, 3000);
  }

  async function copyText(text: string, done: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      flash(done);
    } catch {
      flash('Your browser blocked copying. Select the text and copy it by hand.');
    }
  }

  // ---------- Events ----------

  formEl.addEventListener('input', update);
  formEl.addEventListener('change', update);
  formEl.addEventListener('submit', (e) => e.preventDefault());
  // The comments switch sits beside the preview, outside the form element.
  root.querySelector('[name="commentLines"]')!.addEventListener('change', update);

  scriptEl.addEventListener('mouseover', (e) => {
    const row = (e.target as HTMLElement).closest<HTMLElement>('.line.has-explain');
    if (row && pinned === null) showExplain(Number(row.dataset.i));
  });
  scriptEl.addEventListener('mouseleave', () => showExplain(pinned));
  scriptEl.addEventListener('focusin', (e) => {
    const row = (e.target as HTMLElement).closest<HTMLElement>('.line.has-explain');
    if (row) showExplain(Number(row.dataset.i));
  });
  scriptEl.addEventListener('click', (e) => {
    const row = (e.target as HTMLElement).closest<HTMLElement>('.line.has-explain');
    if (!row) return;
    const i = Number(row.dataset.i);
    pinned = pinned === i ? null : i;
    scriptEl.querySelectorAll('.line.active').forEach((n) => n.classList.remove('active'));
    if (pinned !== null) row.classList.add('active');
    showExplain(i);
  });
  scriptEl.addEventListener('keydown', (e) => {
    const row = (e.target as HTMLElement).closest<HTMLElement>('.line.has-explain');
    if (!row) return;
    const rows = [...scriptEl.querySelectorAll<HTMLElement>('.line.has-explain')];
    const at = rows.indexOf(row);
    if (e.key === 'ArrowDown' && at < rows.length - 1) {
      e.preventDefault();
      rows[at + 1].focus();
    } else if (e.key === 'ArrowUp' && at > 0) {
      e.preventDefault();
      rows[at - 1].focus();
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      row.click();
    }
  });

  $<HTMLButtonElement>('#copy').addEventListener('click', () => copyText(generateScript(form), 'Script copied.'));

  $<HTMLButtonElement>('#download').addEventListener('click', () => {
    const blob = new Blob([generateScript(form)], { type: 'text/x-shellscript' });
    const url = URL.createObjectURL(blob);
    const a = el('a', { href: url, download: 'job.sh' }) as HTMLAnchorElement;
    document.body.append(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    flash('Downloaded job.sh.');
  });

  $<HTMLButtonElement>('#share').addEventListener('click', () => {
    const hash = encodeForm(form);
    history.replaceState(null, '', hash);
    copyText(location.href, 'Link copied. It holds these settings and nothing is saved anywhere else.');
  });

  $<HTMLButtonElement>('#reset').addEventListener('click', () => {
    form = defaultForm(form.cluster);
    pinned = null;
    history.replaceState(null, '', location.pathname + location.search);
    fillForm();
    update();
    flash('Back to the defaults.');
  });

  $<HTMLButtonElement>('#use-array-example').addEventListener('click', () => {
    field<HTMLTextAreaElement>('command')!.value = 'FILE=$(sed -n "${SLURM_ARRAY_TASK_ID}p" files.txt)\npython analyse.py "$FILE"';
    update();
  });

  window.addEventListener('hashchange', () => {
    const next = decodeForm(location.hash);
    if (next) {
      form = next;
      fillForm();
      update();
    }
  });

  // ---------- Explain my script ----------

  const pasteEl = $<HTMLTextAreaElement>('#paste');
  const explainCluster = $<HTMLSelectElement>('#explain-cluster');
  const editButton = $<HTMLButtonElement>('#explain-edit');
  let explained: ExplainedScript | null = null;


  function renderExplained(): void {
    const text = pasteEl.value;
    const list = $<HTMLOListElement>('#explain-lines');
    const warn = $<HTMLDivElement>('#explain-warnings');
    if (!text.trim()) {
      explained = null;
      editButton.disabled = true;
      warn.replaceChildren(el('p', { class: 'explain-empty' }, 'Paste a script on the left, or try the example, to see each line explained.'));
      list.replaceChildren();
      return;
    }
    explained = explainScript(text, explainCluster.value);
    editButton.disabled = explained.scheduler !== 'slurm';
    renderWarningList(warn, explained.warnings, false);
    list.replaceChildren(
      ...explained.lines.map((line, i) => {
        const li = el('li', { class: `explained-line kind-${line.kind}` });
        const code = el('code', { class: 'explained-code' });
        code.append(el('span', { class: 'ln', 'aria-hidden': 'true' }, String(i + 1)), ...highlight(line));
        if (!line.text) code.append('\u00a0');
        li.append(code);
        if (line.explain) li.append(el('p', { class: 'explained-text' }, line.explain));
        return li;
      }),
    );
  }

  let explainTimer = 0;
  pasteEl.addEventListener('input', () => {
    window.clearTimeout(explainTimer);
    explainTimer = window.setTimeout(renderExplained, 150);
  });
  explainCluster.addEventListener('change', () => {
    explainCluster.dataset.touched = 'yes';
    renderExplained();
  });
  $<HTMLButtonElement>('#explain-example').addEventListener('click', () => {
    pasteEl.value = EXAMPLE;
    renderExplained();
  });
  editButton.addEventListener('click', () => {
    if (!explained) return;
    form = { ...explained.form, commentLines: form.commentLines };
    pinned = null;
    if (options.writeUrl) {
      location.assign(options.writeUrl + encodeForm(form));
      return;
    }
    fillForm();
    update();
    selectTab('write');
    flash('The script is in the form now. Changes show up in the preview.');
  });

  // ---------- Tabs ----------

  const tabs = { write: $<HTMLButtonElement>('#tab-write'), explain: $<HTMLButtonElement>('#tab-explain') };
  function selectTab(which: 'write' | 'explain'): void {
    for (const [name, tab] of Object.entries(tabs)) {
      const on = name === which;
      tab.setAttribute('aria-selected', String(on));
      tab.tabIndex = on ? 0 : -1;
      $<HTMLElement>(`#view-${name}`).hidden = !on;
    }
    if (which === 'explain') {
      // Check pasted scripts against the cluster picked in the form, until the visitor picks another.
      if (!explainCluster.dataset.touched && form.format === 'slurm') explainCluster.value = form.cluster;
      renderExplained();
    }
  }
  tabs.write.addEventListener('click', () => selectTab('write'));
  tabs.explain.addEventListener('click', () => selectTab('explain'));
  for (const tab of Object.values(tabs)) {
    tab.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      const next = tab === tabs.write ? tabs.explain : tabs.write;
      next.focus();
      next.click();
    });
  }

  // ---------- Start ----------

  if (options.tabs === false) $<HTMLElement>('.tabs').hidden = true;
  fillClusterOptions(form.format);
  fillForm();
  update();
  const first = options.view ?? (location.hash === '#explain' ? 'explain' : 'write');
  if (first === 'explain') selectTab('explain');
}
