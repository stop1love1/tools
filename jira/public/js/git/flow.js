'use strict';

// Issue drawer: the "Git" block of a ticket — what to do next, where each repo stands (a stage × repo table) and the
// details of one cell at a time. The data comes from stageModel (steps.js); epics are drawn by epic.js.

function gitFlowBlock(issue, detail) {
  if (/epic/i.test(issue.type?.name || '')) return epicBlock(issue);
  if (detail) gitState.jiraMrs.set(issue.key, detail.links.filter((l) => l.kind === 'mr'));
  const box = h(
    'section',
    { class: 'block git-flow', id: 'git-flow' },
    h('h3', null, icon('branch'), 'Git'),
    h('div', { class: 'muted small' }, 'Reading git status…'),
  );
  // A story's work is usually on its subtasks' branches: they are listed under the story's own state.
  const children = detail ? Promise.resolve(detail.children || []) : getDetail(issue.key).then((d) => d.children || [], () => []);
  // A render error shows too (instead of "Reading git status…" forever).
  Promise.all([getFlow(issue.key), children])
    .then(([f, kids]) => fillFlow(box, issue, f, kids))
    .catch((e) => {
      console.error(e);
      box.replaceChildren(box.firstChild, h('div', { class: 'error-box' }, e.message));
    });
  return box;
}

function fillFlow(box, issue, f, kids = []) {
  const repos = gitRepos().filter((r) => f.repos[r]);
  const used = repos.filter((r) => f.repos[r].uat || f.repos[r].develop || f.repos[r].commits?.length);
  const redraw = () => box.isConnected && fillFlow(box, issue, f, kids);
  const subtasks = kids.length > 0 && subtaskBlock(kids, redraw);

  const manual = epicOverride(issue.key);
  const editEpic = async () => {
    const v = await promptPop(`Epic branch for ${issue.key}`, {
      value: manual === NO_EPIC ? NO_EPIC : manual || (f.noEpic ? '' : f.epic),
      prefix: 'epic/',
      hint: `Leave empty to decide automatically (Jira's parent Epic, or no epic when epic/${f.epic} doesn't exist but the ticket has branches). ${NO_EPIC} = no epic: the task branch goes straight to ${UAT()}.`,
      okLabel: 'Use',
      validate: (x) => (!x.trim() || x.trim().toUpperCase() === NO_EPIC || ISSUE_KEY_RE.test(x.trim().toUpperCase()) ? '' : `Expected a key like ${KEY()}-4718, or ${NO_EPIC}`),
    });
    if (v == null) return;
    const all = LS.get('gitEpic', {});
    const next = v.trim().toUpperCase();
    // Jira's own epic is stored too when the automatic choice was "no epic" — otherwise it would stay no epic.
    if (next && (next !== f.epic || f.noEpicAuto)) all[issue.key] = next;
    else delete all[issue.key];
    LS.set('gitEpic', all);
    refreshGit();
  };

  const head = h(
    'h3',
    null,
    icon('branch'),
    'Git',
    h('span', { class: 'spacer' }),
    f.noEpic
      ? h(
          'button',
          { class: 'gchip link', title: f.noEpicAuto ? `No epic: epic/${f.epic} (Jira's parent) doesn't exist and the ticket already has branches — click to change` : 'No epic, set by hand — click to change', onClick: editEpic },
          `no epic → ${UAT()}`,
          f.noEpicAuto ? ' (auto)' : ' (manual)',
        )
      : h('button', { class: 'gchip link', title: 'The epic branch this ticket goes into — click to change', onClick: editEpic }, `into epic/${f.epic}`, manual ? ' (manual)' : ''),
    h('button', { class: 'icon-btn sm', title: 'Reload git status', onClick: refreshGit }, icon('refresh')),
  );

  // Jira's parent Epic may not be the epic branch the work actually went into.
  // (Only commits an epic has of its own, not yet in uat — see repoFlow.)
  const elsewhere = [...new Set(repos.flatMap((x) => f.repos[x].epicsWithTicket || []))].filter((e) => f.noEpic || e !== f.epic);
  const onCurrent = !f.noEpic && repos.some((x) => (f.repos[x].epicsWithTicket || []).includes(f.epic));
  const useEpic = (e) => {
    LS.set('gitEpic', { ...LS.get('gitEpic', {}), [issue.key]: e });
    refreshGit();
  };
  // Short: one line, one or two buttons; more epics than that go into a picker instead of a wall of buttons.
  const where = f.noEpic ? 'set to no epic' : `not on epic/${f.epic}`;
  const picker = () => {
    const sel = h('select', { class: 'gin', 'aria-label': 'Epic to use' }, elsewhere.map((e) => h('option', { value: e }, `epic/${e}`)));
    return [sel, actEl(act('Use', () => useEpic(sel.value)), 'primary')];
  };
  const hint = elsewhere.length > 0 &&
    !onCurrent && {
      state: 'warn',
      title: elsewhere.length === 1 ? `Commits are on epic/${elsewhere[0]} — ${where}` : `Commits are on ${elsewhere.length} other epics — ${where}`,
      why: f.noEpic ? 'Follow the epic the work went into.' : 'Jira’s parent Epic isn’t where the work went.',
      ...(elsewhere.length <= 2
        ? { primary: act(`Use epic/${elsewhere[0]}`, () => useEpic(elsewhere[0])), secondary: elsewhere.slice(1).map((e) => act(`Use epic/${e}`, () => useEpic(e))) }
        : { els: picker() }),
    };

  const broken = used.filter((r) => f.repos[r].error).map((r) => h('div', { class: 'error-box' }, h('b', null, repoLabel(r)), ' — ', f.repos[r].error));
  const ok = used.filter((r) => !f.repos[r].error);
  if (!ok.length) {
    // A subtask with no branch of its own: the team's way is to work on the parent story's branch (commits
    // "<STORY>: … (<SUBTASK>)"). Show the story's flow, read-only, once it is read.
    const isSub = issue.type?.subtask || /sub-?task/i.test(issue.type?.name || '');
    const story = isSub && !broken.length && !subtasks && issue.parent && !/epic/i.test(issue.parent.type || '') ? issue.parent : null;
    if (story) {
      const sf = gitState.flowOf.get(story.key);
      if (!sf) {
        getFlow(story.key).then(redraw, redraw);
        box.replaceChildren(...[head, hint && nextBlock([hint]), h('div', { class: 'muted small' }, `Reading the git status of ${story.key}…`)].filter(Boolean));
        return;
      }
      const view = !sf.error && storyFlowView(issue, story, sf, redraw);
      if (view) {
        if (typeof setGitTabCount === 'function') setGitTabCount(0);
        box.replaceChildren(...[head, hint && nextBlock([hint]), ...view].filter(Boolean));
        return;
      }
    }
    // Nothing on the ticket itself: a story shows its subtasks (where the work is) and keeps starting its own branch at hand.
    const own = subtasks
      ? [
          subtasks,
          h('div', { class: 'gfooter' }, `${issue.key} itself has no branch — the work is on its subtasks.`, h('button', { class: 'link-btn', onClick: () => startTaskPop(issue) }, `Start a branch for ${issue.key}…`)),
        ]
      : startPanel(issue, f);
    box.replaceChildren(...[head, hint && nextBlock([hint]), ...broken, ...(broken.length ? [] : own)].filter(Boolean));
    return;
  }

  const models = ok.map((repo) => stageModel(issue, f, f.repos[repo], gitState.mrData[repo], redraw));
  // CI pipelines of the ticket's MRs: fetched behind the render; while one runs, look again every 10s.
  for (const m of models) {
    const iids = m.branches.filter((b) => b.mr).map((b) => b.mr.iid);
    const p = iids.length > 0 && getPipelines(m.repo, iids);
    if (p) p.then(redraw);
  }
  clearTimeout(box.pipeTimer);
  if (models.some((m) => m.branches.some((b) => b.mr && PIPE_LIVE.has(pipeOf(m.repo, b.mr.iid)?.status)))) box.pipeTimer = setTimeout(redraw, 10_000);
  const items = nextItems(models);
  if (hint) items.unshift(hint);
  const allDone = models.every((m) => Object.values(m.cells).every((c) => c.state === 'done'));
  const mineItems = items.filter((i) => i.state !== 'wait');
  if (typeof setGitTabCount === 'function') setGitTabCount(mineItems.length, mineItems.some((i) => i.state === 'warn'));

  const firstMine = items.find((i) => i.state !== 'wait' && i.cell)?.cell || null;
  const sel = gitState.sel.has(issue.key) ? gitState.sel.get(issue.key) : firstMine;
  const choose = (id) => {
    gitState.sel.set(issue.key, id === sel ? null : id);
    redraw();
  };
  const panel = panelFor(issue, models, sel);

  box.replaceChildren(
    ...[
      head,
      ...broken,
      nextBlock(items, { allDone, choose, mrOff: ok.some((r) => gitState.mrData[r]?.error) }),
      stageTable(models, sel, choose),
      stateLegend(),
      panel && stagePanel(panel, () => choose(sel)),
      flowFooter(issue, models, repos.filter((x) => !used.includes(x)), choose),
      mrUnavailable(ok, issue.key),
      subtasks,
    ].filter(Boolean),
  );
  // MR states arrive later (GitLab API); redraw once they're in.
  for (const repo of ok) {
    if (!gitState.mrData[repo] || !gitState.mrs.has(repo)) getMrs(repo).then(redraw);
  }
}

// The user's moves first (fixes, then todos), then what waits on someone else; stage order, then repo order.
function nextItems(models) {
  const rank = { warn: 0, todo: 1, wait: 2 };
  const out = [];
  for (const m of models) {
    for (const c of m.r.conflicts || []) {
      out.push({ state: 'warn', rank: -1, repo: m.label, title: `${c.op} stopped on a conflict`, why: `In ${c.dir}. Resolve the files in Cursor, then Continue.`, els: conflictActions(m.repo, c.dir, c.op) });
    }
    for (const s of m.stages || stages()) {
      const c = m.cells[s.id];
      if (!(c.state in rank) || c.quiet || !c.title) continue;
      out.push({
        state: c.state,
        rank: rank[c.state],
        repo: m.label,
        title: c.title,
        why: c.why,
        primary: c.detail.primary,
        secondary: c.secondary || c.detail.secondary,
        cell: `${m.repo}:${s.id}`,
      });
    }
  }
  return out.sort((a, b) => a.rank - b.rank);
}

const stateDot = (state) => h('span', { class: 'gdot', 'data-state': state, 'aria-hidden': 'true' }, state === 'done' ? icon('check') : state === 'warn' ? '!' : '');

function nextBlock(items, { choose } = {}) {
  const mine = items.filter((i) => i.state !== 'wait');
  // Only the user's moves. What waits on others (an MR in review / draft…) is already in the stage table and the
  // Branches row (MR + CI chips), so nothing for you = no block at all.
  if (!mine.length) return null;
  const head = `Next · ${mine.length} for you`;
  const item = (i) =>
    h(
      'div',
      { class: 'gnext-item', 'data-state': i.state },
      stateDot(i.state),
      h(
        'div',
        { class: 'gnext-body' },
        h('div', { class: 'gnext-title' }, i.repo && h('span', { class: 'grepo' }, i.repo), h('span', null, i.title)),
        i.why && h('div', { class: 'gnext-why' }, i.why),
        (i.primary || i.secondary?.length > 0 || i.els || (i.cell && choose)) &&
          h(
            'div',
            { class: 'gacts' },
            actEl(i.primary, 'primary'),
            (i.secondary || []).map((a) => actEl(a)),
            i.els,
            i.cell && choose && h('button', { class: 'link-btn small', onClick: () => choose(i.cell) }, 'Details'),
          ),
      ),
    );
  return h('div', { class: 'gnext mine' }, h('div', { class: 'gnext-head' }, head), mine.map(item));
}

// Rows are stages, columns are repos. A ticket's branch usually has the same name in every repo: one cell then.
function stageTable(models, sel, choose) {
  const cols = `--cols:${models.length}`;
  const row = (cls, ...kids) => h('div', { class: `gm-row${cls ? ' ' + cls : ''}`, style: cols }, kids);
  const label = (text, hint) => h('div', { class: 'gm-label' }, h('b', null, text), hint && h('span', null, hint));

  const chips = (list) => list.map((c) => gitChip(c.text, c.kind || '', c.title));
  // Each repo: the ticket's branches (task, -develop, epic), each with its MR and that MR's CI pipeline — the team's
  // CI runs on MR events, so the MR's pipeline is the branch's. The name copies; the chips open GitLab.
  const branchLine = (m, b, extra) => {
    const mrKnown = !!gitState.mrData[m.repo]?.byBranch;
    const p = b.mr && pipeOf(m.repo, b.mr.iid);
    return h(
      'div',
      { class: 'gbline' },
      h('span', { class: 'gbrole' }, b.role),
      // With an MR: the name opens it (copy sits next to it); without one, the name copies.
      b.mr
        ? [
            h('a', { class: 'gcode gbranch', href: b.mr.url, target: '_blank', rel: 'noopener', title: `${b.name}\nOpen MR !${b.mr.iid} on GitLab` }, b.name),
            h('button', { class: 'icon-btn sm gcopy', title: 'Copy branch name', 'aria-label': `Copy ${b.name}`, onClick: () => copyText(b.name, 'Branch name copied') }, icon('copy')),
          ]
        : h('button', { class: 'gcode gbranch', title: `${b.name}\nClick to copy`, onClick: () => copyText(b.name, 'Branch name copied') }, b.name),
      h(
        'span',
        { class: 'gchips' },
        b.mr && mrChip(b.mr),
        p
          ? pipeChip(p, `MR !${b.mr.iid}`)
          : b.mr && (gitState.pipes.has(`${m.repo}:mr:${b.mr.iid}`) ? h('span', { class: 'muted small', title: 'GitLab has no pipeline for this MR' }, 'no CI run') : h('span', { class: 'muted small' }, 'CI…')),
        !b.mr && b.pick && h('span', { class: 'muted small', title: 'Task branches reach the epic by cherry-pick: no MR, so no CI run' }, 'no CI'),
        !b.mr && !b.pick && mrKnown && h('span', { class: 'muted small' }, 'no MR yet'),
        extra,
      ),
    );
  };
  const branchRow = row(
    '',
    label('Branches', 'copy · CI'),
    models.map((m) => h('div', { class: 'gm-cell gm-branch gm-branches' }, (m.branches || []).map((b, i) => branchLine(m, b, i === 0 && b.name === m.branch ? chips(m.branchChips) : null)))),
  );

  const cell = (m, id) => {
    const c = m.cells[id];
    const pid = `${m.repo}:${id}`;
    const on = sel === pid;
    return h(
      'button',
      { class: `gm-cell${on ? ' on' : ''}`, 'data-state': c.state, 'aria-pressed': String(on), disabled: !choose, title: `${m.label} · ${id}: details`, onClick: choose && (() => choose(pid)) },
      stateDot(c.state),
      h('span', { class: 'gm-text' }, h('b', null, c.text), c.sub && h('span', null, c.sub)),
    );
  };

  return h(
    'div',
    { class: 'gmatrix' },
    row('gm-head', h('div', { class: 'gm-label' }, 'Stage'), models.map((m) => h('div', { class: 'gm-repo' }, m.label))),
    branchRow,
    (models[0]?.stages || stages()).map((s) => [
      s.fork && h('div', { class: 'gm-fork' }, icon('branch'), s.fork),
      row('', label(s.label, s.hint), models.map((m) => cell(m, s.id))),
    ]),
  );
}

const stateLegend = () =>
  h(
    'div',
    { class: 'glegend' },
    [
      ['done', 'done'],
      ['todo', 'your move'],
      ['warn', 'needs a fix'],
      ['wait', 'waiting on others'],
      ['na', 'not yet'],
    ].map(([s, t]) => h('span', null, stateDot(s), t)),
  );

// The open panel: a cell (`backend:epic`), or a repo's branch list / flow warnings (`backend:branches`, `backend:checks`).
function panelFor(issue, models, sel) {
  if (!sel) return null;
  const [repo, what] = sel.split(':');
  const m = models.find((x) => x.repo === repo);
  if (!m) return null;
  if (m.cells[what]) return m.cells[what].detail;
  if (what === 'branches') {
    return { title: `${m.label} · branches for ${issue.key}`, where: '', body: branchList(issue, m.r), note: 'The branch in use drives the table. “Use” pins another one for this ticket.', secondary: [], more: [] };
  }
  if (what === 'checks') {
    const checks = flowChecks(issue.key, m.r, gitState.mrData[repo]);
    return { title: `${m.label} · flow warnings`, where: '', body: h('ul', { class: 'gpanel-list' }, checks.map((c) => h('li', null, c))), secondary: [], more: [] };
  }
  return null;
}

function stagePanel(d, close) {
  const more = (d.more || []).filter(Boolean);
  const c = d.commits;
  return h(
    'div',
    { class: 'gpanel' },
    h(
      'div',
      { class: 'gpanel-head' },
      h('div', { class: 'gpanel-title' }, h('b', null, d.title), d.where && h('span', { class: 'gpanel-where', title: d.where }, d.where)),
      h('button', { class: 'icon-btn sm', title: 'Close', 'aria-label': 'Close details', onClick: close }, icon('x')),
    ),
    d.steps?.length > 0 &&
      h(
        'ol',
        { class: 'gpanel-steps' },
        d.steps.map((s) => h('li', { 'data-state': s.state }, stateDot(s.state), h('span', { class: 'gpanel-step' }, h('span', null, s.text), s.chips))),
      ),
    c &&
      h(
        'div',
        { class: 'gpanel-commits' },
        h('div', { class: 'gpanel-label' }, c.label),
        h('ul', null, c.items.map((x) => h('li', null, h(x.box ? 'label' : 'span', { class: 'gcommit' }, x.box, h('span', { class: 'mono muted' }, x.short), h('span', { class: 'gsubj', title: x.subject }, x.subject))))),
        c.target && h('label', { class: 'gpanel-target' }, h('span', { class: 'muted small' }, 'Into'), c.target, c.targetHint && h('span', { class: 'muted small' }, c.targetHint)),
      ),
    d.body,
    d.note && h('div', { class: 'gpanel-note' }, d.note),
    (d.primary || d.secondary?.length > 0) && h('div', { class: 'gacts' }, actEl(d.primary, 'primary'), (d.secondary || []).map((a) => actEl(a))),
    more.length > 0 && h('div', { class: 'gpanel-more' }, h('span', { class: 'muted' }, 'Other options'), more.map((a) => actEl(a, 'more'))),
  );
}

function flowFooter(issue, models, unused, choose) {
  const many = models.length > 1;
  const items = [];
  for (const m of models) {
    const n = branchCount(m.r);
    if (n) items.push(h('button', { class: 'link-btn', onClick: () => choose(`${m.repo}:branches`) }, `${many ? `${m.label}: ` : ''}${n} branch${n > 1 ? 'es' : ''}`));
  }
  for (const m of models) {
    const n = flowChecks(issue.key, m.r, gitState.mrData[m.repo]).length;
    if (n) items.push(h('button', { class: 'link-btn warn-text', onClick: () => choose(`${m.repo}:checks`) }, `⚠ ${many ? `${m.label}: ` : ''}${n} flow warning${n > 1 ? 's' : ''}`));
  }
  const fetched = Math.min(...models.map((m) => m.r.fetchedAt || Infinity));
  if (Number.isFinite(fetched)) items.push(h('span', null, `Fetched ${rel(new Date(fetched).toISOString())}`));
  items.push(
    h(
      'button',
      {
        class: 'link-btn',
        onClick: async () => {
          for (const m of models) await gitAction({ action: 'fetch', repo: m.repo });
        },
      },
      'Fetch now',
    ),
  );
  if (models.some((m) => !gitState.mrData[m.repo])) items.push(h('span', null, 'loading MR status…'));
  const branch = models.find((m) => m.r.uat)?.r.uat.name;
  if (branch) {
    for (const x of unused) items.push(h('button', { class: 'link-btn', onClick: () => startTaskPop(issue, { repos: [x], preset: branch }) }, `+ Start in ${repoLabel(x)}`));
  }
  return h('div', { class: 'gfooter' }, items);
}

// A subtask without its own branch, whose story has one: the story's stage table, read-only (its actions live in the
// story's drawer, so nothing is offered twice or counted twice in "Next"), and the story commits that name the subtask
// ("VLEARN-4966: … (VLEARN-5188)"). null when the story has no branch either.
function storyFlowView(issue, story, sf, redraw) {
  const repos = gitRepos().filter((r) => sf.repos[r] && !sf.repos[r].error && (sf.repos[r].uat || sf.repos[r].develop || sf.repos[r].commits?.length));
  if (!repos.length) return null;
  const parent = { key: story.key, summary: story.summary, type: { name: story.type }, status: story.status };
  const models = repos.map((r) => stageModel(parent, sf, sf.repos[r], gitState.mrData[r]));
  for (const r of repos) if (!gitState.mrs.has(r)) getMrs(r).then(redraw);
  // The subtask's key as a whole word (VLEARN-51 must not match VLEARN-5188).
  const re = new RegExp(`\\b${issue.key}(?!\\d)`);
  const mine = repos.flatMap((r) => (sf.repos[r].commits || []).filter((c) => re.test(c.subject)).map((c) => ({ ...c, repo: r })));
  const open = (ev) => (ev.preventDefault(), openIssueChip(story.key));
  return [
    h(
      'div',
      { class: 'gnext' },
      h(
        'div',
        { class: 'gnext-item', 'data-state': 'done' },
        stateDot('na'),
        h(
          'div',
          { class: 'gnext-body' },
          h('div', { class: 'gnext-title' }, h('span', null, 'Work is on the story’s branch — ', h('a', { class: 'key', href: '#' + story.key, onClick: open }, story.key))),
          h(
            'div',
            { class: 'gnext-why' },
            mine.length
              ? `${mine.length} of its commits mention ${issue.key}. Actions (pick, MR) are in ${story.key}.`
              : `No commit mentions ${issue.key} yet — commit on the story branch as "${story.key}: <change> (${issue.key})". Actions are in ${story.key}.`,
          ),
          mine.length > 0 &&
            h('ul', { class: 'gpanel-commits' }, mine.map((c) => h('li', null, h('span', { class: 'gcommit' }, h('span', { class: 'mono muted' }, c.short), h('span', { class: 'gsubj', title: c.subject }, c.subject))))),
        ),
      ),
    ),
    stageTable(models, null, null),
    h(
      'div',
      { class: 'gfooter' },
      h('button', { class: 'link-btn', onClick: open }, `Open ${story.key}`),
      h('button', { class: 'link-btn', onClick: () => startTaskPop(issue) }, 'Start its own branch…'),
    ),
  ];
}

// Nothing in git yet: one button that does the whole setup the rule asks for, and the stages ahead (all "not yet").
function startPanel(issue, f) {
  const story = issue.type?.subtask || /sub-?task/i.test(issue.type?.name || '') ? (issue.parent && !/epic/i.test(issue.parent.type || '') ? issue.parent : null) : null;
  const epicReady = gitRepos().some((r) => f.repos[r]?.epic?.remote);
  const other = gitRepos().flatMap((r) => (f.repos[r]?.otherBranches || []).map((b) => [r, b]));
  const ghost = gitRepos()
    .filter((r) => f.repos[r])
    .map((repo) => ({
      repo,
      label: repoLabel(repo),
      branch: null,
      branchChips: [],
      stages: stages(f.noEpic),
      cells: Object.fromEntries(stages(f.noEpic).map((s) => [s.id, { state: 'na', text: '—', sub: '' }])),
    }));
  return [
    h(
      'div',
      { class: 'gnext mine' },
      h('div', { class: 'gnext-head' }, 'Next'),
      h(
        'div',
        { class: 'gnext-item', 'data-state': 'todo' },
        stateDot('todo'),
        h(
          'div',
          { class: 'gnext-body' },
          h('div', { class: 'gnext-title' }, h('span', null, 'Not started in git yet')),
          other.length > 0 &&
            h('div', { class: 'gnext-why' }, gitChip('check first', 'warn'), ` Branches naming ${issue.key} outside the flow: `, other.map(([r, b]) => [code(b), h('span', { class: 'muted small' }, ` (${repoLabel(r)}) `)])),
          h(
            'ol',
            { class: 'gplan' },
            ...(f.noEpic || epicOverride(issue.key) === NO_EPIC
              ? [h('li', null, 'Create ', code(`feature/${issue.key}-<short-description>-${UAT()}`), ` from ${UAT()} (no epic)`)]
              : [
                  h('li', null, epicReady ? ['Use ', code(`epic/${f.epic}`), ' (already on origin)'] : ['Create ', code(`epic/${f.epic}`), ` from ${UAT()}`]),
                  h('li', null, 'Create ', code(`feature/${issue.key}-<short-description>-${UAT()}`), ' from the epic'),
                ]),
            h('li', null, 'Stash your unfinished work and check the new branch out'),
          ),
          // A subtask: the team works on the story's branch — starting that one is the first choice.
          story &&
            h('div', { class: 'gnext-why' }, `Subtask of ${story.key}: usually done on the story’s branch, with commits "${story.key}: <change> (${issue.key})".`),
          h(
            'div',
            { class: 'gacts' },
            story && actEl(act(`Start on ${story.key} (story)`, () => startTaskPop({ key: story.key, summary: story.summary, type: { name: story.type }, status: story.status }), { icon: 'branch' }), 'primary'),
            actEl(act(story ? 'Start for this subtask only…' : 'Start…', () => startTaskPop(issue), { icon: 'branch' }), story ? 'secondary' : 'primary'),
            actEl(act('Start with Claude', () => startWithClaude(issue), { icon: 'ai' })),
          ),
        ),
      ),
    ),
    ghost.length > 0 && stageTable(ghost, null, null),
  ];
}

// How many task branches a repo has for the ticket, when it is worth listing them (several, or an old-style name).
function branchCount(r) {
  const list = [...(r.branches?.uat || []), ...(r.branches?.develop || [])];
  return list.length >= 2 || list.some((b) => b.legacy) ? list.length : 0;
}

// All the ticket's task branches in a repo (a ticket can have several), with what each still carries.
// The primary one drives the table; "Use" pins another one for this ticket.
function branchList(issue, r) {
  const list = [...(r.branches?.uat || []), ...(r.branches?.develop || [])];
  const primary = [r.uat?.name, r.develop?.name];
  const pinned = branchPins(issue.key)[r.repo];
  const open = (b) => (b.open > 0 ? gitChip(`${b.open} not in ${b.track === 'uat' ? UAT() : DEV()}`, b.superseded ? '' : 'warn', `${b.open} ${issue.key} commit(s) on this branch are not in ${b.track === 'uat' ? `the epic / ${UAT()}` : DEV()} (copies counted as in)`) : null);
  const row = (b) =>
    h(
      'li',
      { class: primary.includes(b.name) ? 'on' : '' },
      h('button', { class: 'gcode gbranch', title: `${b.name}\nClick to copy`, onClick: () => copyText(b.name, 'Branch name copied') }, b.name),
      h(
        'span',
        { class: 'gchips' },
        primary.includes(b.name) && gitChip(b.name === pinned ? 'in use · pinned' : 'in use', 'accent'),
        b.name === r.current && gitChip('checked out', 'accent'),
        b.track === 'develop' && gitChip(DEV()),
        b.mergedToEpic ? gitChip('merged → epic', 'ok', b.mergedToEpic.subject) : b.mergedToUat ? gitChip(`merged → ${UAT()}`, 'ok', b.mergedToUat.subject) : b.open === 0 && gitChip('nothing left', 'ok', 'All its commits are in the target already'),
        open(b),
        b.superseded && gitChip('older', '', `A newer branch covers the same tickets: ${b.superseded}`),
        !b.remote && gitChip('not pushed', 'warn'),
      ),
      h('span', { class: 'muted small' }, b.date ? rel(new Date(b.date * 1000).toISOString()) : ''),
      h(
        'span',
        { class: 'gstep-act' },
        b.track === 'uat' && !primary.includes(b.name) && actBtn('Use', () => pinBranch(issue.key, r.repo, b.name), { title: 'Make this the branch the table works on, for this ticket' }),
        b.name === pinned && actBtn('Auto', () => pinBranch(issue.key, r.repo, null), { title: 'Go back to picking the branch automatically' }),
        b.name !== r.current && !b.worktree && actBtn('Checkout', () => checkoutBranch(r.repo, b.name, r.dirty), { iconName: 'branch', iconOnly: true }),
      ),
    );
  return h('ul', { class: 'gpanel-branches' }, list.map(row));
}

// GitLab unreachable (VPN off…): say so once for the repos concerned, offer a retry, and fall back to the MR links
// recorded on Jira.
function mrUnavailable(repos, key) {
  const off = repos.filter((r) => gitState.mrData[r]?.error);
  if (!off.length) return null;
  const error = gitState.mrData[off[0]].error;
  const jira = (key && gitState.jiraMrs.get(key)) || [];
  const retry = () => {
    for (const repo of off) {
      gitState.mrs.delete(repo);
      gitState.mrStale.add(repo);
      delete gitState.mrData[repo];
    }
    refreshGit();
  };
  return h(
    'div',
    { class: 'gmr-off' },
    h(
      'div',
      { class: 'gstep-note' },
      h('span', { class: 'warn-text' }, `MR status unavailable${repos.length > 1 ? ` (${off.map(repoLabel).join(', ')})` : ''}`),
      h('span', { class: 'muted', title: error }, `(${error})`),
      h('button', { class: 'link-btn', onClick: retry }, 'Retry'),
    ),
    jira.length > 0 &&
      h('ul', { class: 'link-list compact' }, jira.map((l) => h('li', null, icon('mr'), h('a', { href: l.url, target: '_blank', rel: 'noopener', title: l.url }, l.title.replace(/^Merge request - /, '')), h('span', { class: 'tag muted small' }, 'from Jira')))),
  );
}

// A story's subtasks, where its work usually is: their next actions, then one row per subtask with a column per repo
// (the four stages as dots, plus what is up next). A row's key opens the subtask.
function subtaskBlock(kids, redraw) {
  const label = h('div', { class: 'gpanel-label' }, `Subtasks · ${kids.length}`);
  const unread = kids.filter((k) => !gitState.flowOf.has(k.key));
  if (unread.length) {
    // getFlow records each result in flowOf first, so the redraw finds them all read (no loop).
    Promise.allSettled(unread.map((k) => getFlow(k.key))).then(redraw);
    return h('div', { class: 'gsub' }, label, h('div', { class: 'muted small' }, 'Reading the subtasks’ git status…'));
  }

  const rows = kids.map((k) => {
    const f = gitState.flowOf.get(k.key);
    const kid = { key: k.key, summary: k.summary, type: { name: k.type }, status: k.status };
    const repos = f?.repos ? gitRepos().filter((r) => f.repos[r] && !f.repos[r].error && (f.repos[r].uat || f.repos[r].develop || f.repos[r].commits?.length)) : [];
    return { k, kid, f, models: repos.map((r) => stageModel(kid, f, f.repos[r], gitState.mrData[r])) };
  });
  const cols = gitRepos().filter((r) => rows.some((x) => x.models.some((m) => m.repo === r)));
  for (const r of cols) if (!gitState.mrs.has(r)) getMrs(r).then(redraw);

  const items = rows
    .flatMap(({ k, models }) => nextItems(models).map((i) => ({ ...i, repo: `${k.key} · ${i.repo}`, cell: k.key })))
    .sort((a, b) => a.rank - b.rank);

  // What a repo column says about a subtask: a fix first, then the user's move, then what waits on others.
  const focus = (m) => {
    const all = m.stages || stages();
    const s = ['warn', 'todo', 'wait'].map((st) => all.find((x) => m.cells[x.id].state === st)).find(Boolean) || all.find((x) => m.cells[x.id].state !== 'done');
    return s ? { state: m.cells[s.id].state, text: `${s.label}: ${m.cells[s.id].text}` } : { state: 'done', text: 'Done' };
  };
  const cell = (m) => {
    if (!m) return h('div', { class: 'gs-cell muted' }, '—');
    const x = focus(m);
    return h(
      'div',
      { class: 'gs-cell' },
      h('span', { class: 'gs-dots' }, (m.stages || stages()).map((s) => h('span', { title: `${s.label}: ${m.cells[s.id].text}` }, stateDot(m.cells[s.id].state)))),
      h('span', { class: `gs-focus s-${x.state}` }, x.text),
    );
  };
  const row = ({ k, kid, f, models }) => {
    const done = k.status?.category === 'done';
    const branch = models.map((m) => m.branch).find(Boolean);
    return h(
      'div',
      { class: `gs-row${done ? ' gs-done' : ''}`, style: `--cols:${cols.length}` },
      h(
        'div',
        { class: 'gs-ticket' },
        h('div', { class: 'gs-title' }, h('a', { class: 'key', href: '#' + k.key, onClick: (ev) => (ev.preventDefault(), openIssueChip(k.key)) }, k.key), h('span', { class: 'gsubj', title: k.summary }, k.summary)),
        f?.error
          ? h('span', { class: 'warn-text small' }, f.error)
          : branch
            ? h('button', { class: 'gcode gbranch', title: `${branch}\nClick to copy`, onClick: () => copyText(branch, 'Branch name copied') }, branch)
            : h('span', { class: 'muted small' }, 'No branch yet ', !done && h('button', { class: 'link-btn', onClick: () => startTaskPop(kid) }, 'Start…')),
      ),
      cols.map((r) => cell(models.find((m) => m.repo === r))),
    );
  };

  return h(
    'div',
    { class: 'gsub' },
    label,
    items.length > 0 && nextBlock(items, { choose: (key) => openIssueChip(key) }),
    h(
      'div',
      { class: 'gs-table' },
      cols.length > 0 && h('div', { class: 'gs-row gs-head', style: `--cols:${cols.length}` }, h('div', null, 'Subtask'), cols.map((r) => h('div', null, repoLabel(r)))),
      rows.map(row),
    ),
  );
}
