'use strict';

// Issue detail drawer.

// ---------------------------------------------------------------------------
// Issue detail (in-app; any issue key, not only the listed ones)

async function openDetail(key) {
  if (!ISSUE_KEY_RE.test(key)) return;
  closeMenu();
  state.openKey = key;
  state.openIssue = state.issues.find((i) => i.key === key) || null;
  if (location.hash !== '#' + key) history.replaceState(null, '', '#' + key);
  
  state.recentlyViewed = [key, ...state.recentlyViewed.filter(k => k !== key)].slice(0, 10);
  LS.set('recentlyViewed', state.recentlyViewed);
  
  const drawer = $('#drawer');
  drawer.classList.toggle('wide', state.wide);
  drawer.classList.add('open');
  drawer.setAttribute('aria-hidden', 'false');
  $('#scrim').hidden = false;

  if (state.openIssue) renderDetail(state.openIssue, null);
  else drawer.replaceChildren(detailHead(null, key), h('div', { class: 'drawer-body' }, h('div', { class: 'muted' }, 'Loading…')));

  try {
    const d = await getDetail(key);
    if (state.openKey !== key) return;
    if (!state.openIssue) state.openIssue = d.issue;
    renderDetail(state.openIssue, d);
  } catch (e) {
    if (state.openKey !== key) return;
    const body = $('.drawer-body', drawer);
    body?.append(h('div', { class: 'error-box' }, e.message, e.login && h('a', { class: 'btn primary', href: '/oauth/login' }, 'Sign in to Atlassian')));
    $('[data-slot="loading"]', drawer)?.remove();
  }
}

function detailHead(issue, key) {
  const jiraUrl = issue?.url;
  return h(
    'div',
    { class: 'drawer-head' },
    h(
      'button',
      {
        class: 'icon-btn expand-toggle',
        title: state.wide ? 'Shrink' : 'Expand to full screen',
        onClick: () => {
          state.wide = !state.wide;
          LS.set('wide', state.wide);
          openDetail(key);
        },
      },
      icon(state.wide ? 'shrink' : 'expand'),
    ),
    issue && typeBadge(issue.type.name),
    h('span', { class: 'key' }, key),
    h('span', { id: 'drawer-status' }),
    h('span', { class: 'spacer' }),
    jiraUrl && h('button', { class: 'icon-btn', title: 'Copy Jira link', 'aria-label': 'Copy Jira link', onClick: () => copyText(jiraUrl, 'Link copied') }, icon('link')),
    issue &&
      h(
        'button',
        {
          class: 'icon-btn',
          title: 'Copy for AI: link, docs, MR, subtasks, description, comments (Markdown)',
          'aria-label': 'Copy for AI',
          onClick: async () => {
            const d = await getDetail(key).catch(() => null);
            copyText(issueMarkdown(issue, d), `Copied ${key} (with description) — paste into AI to read`);
          },
        },
        icon('copy'),
      ),
    issue &&
      (/epic/i.test(issue.type?.name || '')
        ? h(
            'button',
            { class: 'btn sm', title: 'Open a new Claude Code tab in Cursor with this epic', onClick: async () => sendToClaude(issue, await getDetail(key).catch(() => null)) },
            icon('ai'),
            h('span', { class: 'btn-label' }, 'Claude Code'),
          )
        : h('button', { class: 'btn sm primary', title: 'Start with Claude: choose repos / MRs, then open Claude Code in Cursor', onClick: () => startWithClaude(issue) }, icon('ai'), h('span', { class: 'btn-label' }, 'Claude'))),
    jiraUrl && h('a', { class: 'icon-btn', href: jiraUrl, target: '_blank', rel: 'noopener', title: 'Open in Jira' }, icon('ext')),
    h('button', { class: 'icon-btn', title: 'Close (Esc)', onClick: closeDrawer }, icon('x')),
  );
}

function renderDetail(issue, d) {
  const drawer = $('#drawer');
  const scroll = $('.drawer-body', drawer)?.scrollTop || 0;
  const p = issue.parent;
  const loading = h('div', { class: 'muted small', 'data-slot': 'loading' }, 'Loading detail…');

  const docs = [...(d?.issue?.docs || issue.docs), ...(d?.confluence || [])].filter(
    (x, idx, arr) => arr.findIndex((y) => (y.pageId || y.url) === (x.pageId || x.url)) === idx,
  );

  const block = (iconName, title, count, content) =>
    h('section', { class: 'block' }, h('h3', null, iconName && icon(iconName), title, count != null && h('span', { class: 'n' }, count)), content);
  // Reference lists (docs, subtasks): open by default (git has its own tab now); the heading folds them.
  const foldBlock = (iconName, title, count, content) =>
    h('details', { class: 'block fold', open: true }, h('summary', null, h('h3', null, icon('chevRight'), iconName && icon(iconName), title, count != null && h('span', { class: 'n' }, count))), content);

  // One compact line of facts; the drawer's space goes to git, description and comments.
  const fact = (label, ...value) => h('span', { class: 'fact' }, h('span', { class: 'fact-l' }, label), ...value);
  const meta = h(
    'div',
    { class: 'meta-line' },
    fact('Type', typeBadge(issue.type.name), issue.type.name),
    fact('Priority', prio(issue.priority), issue.priority || '—'),
    issue.storyPoints && fact('SP', String(issue.storyPoints)),
    issue.due && fact('Due', fmtDay(issue.due), dueBadge(issue)),
    d && fact('Assignee', d.assignee || '—'),
    d?.reporter && fact('Reporter', d.reporter),
    p && fact('Parent', h('a', { class: 'key', href: '#' + p.key, onClick: (e) => (e.preventDefault(), openDetail(p.key)) }, p.key), h('span', { class: 'fact-sum', title: p.summary }, p.summary)),
    // Older cached issue lists (localStorage) have no fixVersions yet.
    issue.fixVersions?.length > 0 &&
      fact('Fix version', issue.fixVersions.map((v) => h('span', { class: 'badge', title: v.releaseDate ? `${v.released ? 'Released' : 'Release date'} ${v.releaseDate}` : v.released ? 'Released' : 'Unreleased' }, v.name))),
    issue.labels.length > 0 && fact('Labels', issue.labels.map((l) => h('span', { class: 'badge' }, l))),
    h('span', { class: 'fact muted small' }, `Updated ${rel(issue.updated)} · created ${fmtDate(issue.created)}`),
  );

  const docsList = h(
    'ul',
    { class: 'link-list' },
    docs.length
      ? docs.map((x) =>
          h(
            'li',
            null,
            icon('doc'),
            h('a', { href: x.url, target: '_blank', rel: 'noopener', title: x.url }, docTitle(x)),
            x.from && x.from !== issue.key && h('span', { class: 'tag muted small' }, `from ${x.from}`),
            h('button', { class: 'icon-btn sm', title: 'Copy link', onClick: () => copyText(`${docTitle(x)}: ${x.url}`, 'Page link copied') }, icon('copy')),
          ),
        )
      : h('li', { class: 'muted' }, 'No linked Confluence pages.'),
  );

  const side = h(
    'div',
    { class: 'detail-side' },
    docs.length > 0 && foldBlock('doc', 'Confluence docs', docs.length, docsList),
    issue.attachments.length > 0 &&
      block(
        'clip',
        'Attachments',
        issue.attachments.length,
        h(
          'ul',
          { class: 'link-list' },
          issue.attachments.map((a) =>
            h(
              'li',
              null,
              icon('clip'),
              h(
                'a',
                {
                  href: a.url,
                  target: '_blank',
                  rel: 'noopener',
                  title: a.filename,
                  // Images open in the lightbox; a modified click still opens a tab.
                  onClick: (e) => /^image\//.test(a.mimeType || '') && !(e.metaKey || e.ctrlKey || e.shiftKey) && (e.preventDefault(), openLightbox(a.url, a.filename)),
                },
                a.filename,
              ),
              h('span', { class: 'tag muted small' }, fmtSize(a.size)),
            ),
          ),
        ),
      ),
    d?.children.length > 0 &&
      foldBlock(
        'tree',
        'Subtasks',
        d.children.length,
        h(
          'ul',
          { class: 'link-list' },
          d.children.map((c) =>
            h(
              'li',
              { class: 'child', onClick: () => openDetail(c.key) },
              typeBadge(c.type),
              h('span', { class: 'key' }, c.key),
              h('span', { class: 'child-summary', title: c.summary }, c.summary),
              h('span', { class: 'tag' }, statusButton(c)),
            ),
          ),
        ),
      ),
    // MRs and commits live in the Git block (with GitLab state); only other links are listed here.
    d?.links.some((l) => l.kind === 'other') && block('link', 'Links', null, renderLinks(d.links.filter((l) => l.kind === 'other'))),
  );

  const main = h(
    'div',
    { class: 'detail-main' },
    block(null, 'Description', null, d ? (d.descriptionHtml ? htmlFrame(d.descriptionHtml, siteOf(issue)) : h('div', { class: 'muted small' }, 'No description.')) : loading),
    d && block('chat', 'Comments', d.comments.length, d.comments.length ? htmlFrame(commentsHtml(d.comments), siteOf(issue)) : h('div', { class: 'muted small' }, 'No comments yet.')),
  );

  // Two tabs under the title: Overview (description, comments, docs, subtasks…) and Git. Both stay in the DOM (only
  // hidden): refreshGit() finds the git block by id to redraw it after a job, whichever tab is shown.
  const git = typeof gitFlowBlock === 'function' ? gitFlowBlock(issue, d) : null;
  const overview = h('div', { class: `detail-grid${side.childElementCount ? '' : ' no-side'}` }, side.childElementCount ? side : null, main);
  const panes = { overview: h('div', { class: 'detail-pane', id: 'pane-overview', role: 'tabpanel', 'aria-labelledby': 'tab-overview' }, overview) };
  if (git) panes.git = h('div', { class: 'detail-pane', id: 'pane-git', role: 'tabpanel', 'aria-labelledby': 'tab-git' }, git);
  const tabs = h(
    'div',
    { class: 'detail-tabs', role: 'tablist' },
    Object.keys(panes).map((id) =>
      h(
        'button',
        { class: 'detail-tab', id: `tab-${id}`, role: 'tab', 'aria-controls': `pane-${id}`, onClick: () => showDetailTab(id) },
        id === 'git' ? [icon('branch'), 'Git', h('span', { class: 'tab-n', id: 'git-tab-n', hidden: true })] : [icon('doc'), 'Overview'],
      ),
    ),
  );

  drawer.replaceChildren(
    detailHead(issue, issue.key),
    h(
      'div',
      { class: 'drawer-body' },
      h('h2', { class: 'detail-title' }, issue.summary),
      urgency(issue).reasons.length > 0 && h('div', { class: 'row-reasons' }, reasonChips(issue)),
      meta,
      git && tabs,
      Object.values(panes),
    ),
  );
  showDetailTab(LS.get('detailTab', 'overview'), { remember: false });
  refreshDrawerStatus();
  $('.drawer-body', drawer).scrollTop = scroll;
}

// Shows one tab of the drawer (overview | git); the choice is remembered for the next drawer.
function showDetailTab(id, { remember = true } = {}) {
  const drawer = $('#drawer');
  if (!$(`#pane-${id}`, drawer)) id = 'overview';
  for (const pane of drawer.querySelectorAll('.detail-pane')) pane.hidden = pane.id !== `pane-${id}`;
  for (const tab of drawer.querySelectorAll('.detail-tab')) tab.setAttribute('aria-selected', String(tab.id === `tab-${id}`));
  if (remember) LS.set('detailTab', id);
}

// The Git tab's badge: how many "Next" items are the user's move (warn: one of them needs a fix). Called by the git
// block once it has read the flow.
function setGitTabCount(n, warn = false) {
  const badge = $('#git-tab-n');
  if (!badge) return;
  badge.hidden = !n;
  badge.textContent = n ? String(n) : '';
  badge.classList.toggle('warn', warn);
}

function commentsHtml(comments) {
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  return comments
    .map((c) => `<div class="c"><div class="c-head"><b>${esc(c.author)}</b> · ${esc(fmtDate(c.created))}</div>${c.html}</div>`)
    .join('');
}

function refreshDrawerStatus() {
  const slot = $('#drawer-status');
  const issue = state.issues.find((i) => i.key === state.openKey) || state.openIssue;
  if (slot && issue && issue.key === state.openKey) slot.replaceChildren(statusButton(issue));
}

function renderLinks(links) {
  if (!links.length) return h('div', { class: 'muted small' }, 'No links.');
  const item = (l) =>
    h(
      'li',
      null,
      icon(l.kind === 'mr' ? 'mr' : l.kind === 'commit' ? 'commit' : 'link'),
      h('a', { href: l.url, target: '_blank', rel: 'noopener', title: l.url }, l.title),
      l.source && h('span', { class: 'tag muted small' }, l.source),
    );
  const mrs = links.filter((l) => l.kind === 'mr');
  const other = links.filter((l) => l.kind === 'other');
  const commits = links.filter((l) => l.kind === 'commit');
  return h(
    'div',
    null,
    mrs.length + other.length > 0 && h('ul', { class: 'link-list' }, [...mrs, ...other].map(item)),
    commits.length > 0 && h('details', null, h('summary', null, `${commits.length} commit`), h('ul', { class: 'link-list' }, commits.map(item))),
  );
}

// Jira-rendered HTML goes into a sandboxed iframe (no scripts), styled with our theme tokens.
function htmlFrame(html, site) {
  const css = getComputedStyle(document.documentElement);
  const v = (name) => css.getPropertyValue(name).trim();
  const frame = h('iframe', {
    class: 'desc',
    title: 'Content',
    sandbox: 'allow-same-origin allow-popups allow-popups-to-escape-sandbox',
  });
  const base = h('base', { href: site + '/', target: '_blank' }).outerHTML;
  // Embedded attachments point at Jira itself (needs a Jira browser session we don't have): load them through our
  // attachment proxy instead. Absolute URL, since <base> sends relative ones to Jira.
  html = proxyAttachmentImages(html, site);
  frame.srcdoc = `<!doctype html><html><head>${base}<style>
    body{margin:0;padding:12px 14px;font:13.5px/1.6 system-ui,sans-serif;color:${v('--text')};background:${v('--surface')};word-wrap:break-word}
    a{color:${v('--accent')}} img{max-width:100%;height:auto}
    code,pre{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:12.5px;background:${v('--surface-2')};border-radius:4px}
    code{padding:1px 4px} pre{padding:10px;overflow:auto}
    table{border-collapse:collapse} td,th{border:1px solid ${v('--border')};padding:4px 8px}
    h1,h2,h3,h4{margin:1em 0 .4em;line-height:1.3} h2{font-size:16px} h3{font-size:14.5px}
    p{margin:.4em 0} ul,ol{padding-left:1.4em}
    .c{padding:10px 0;border-bottom:1px solid ${v('--border')}} .c:last-child{border:0} .c-head{color:${v('--muted')};font-size:12.5px;margin-bottom:4px}
  </style></head><body>${html}</body></html>`;
  frame.addEventListener('load', () => {
    const doc = frame.contentDocument;
    if (!doc) return;
    // Fit the frame to its content — and again whenever that changes: it may load while its tab is hidden (no layout,
    // height 0), images arrive later, the drawer gets wider / narrower. The body's own box (not the document's
    // scrollHeight, which never drops below the frame) so it can shrink too.
    const fit = () => {
      const hgt = Math.ceil(doc.body.getBoundingClientRect().height);
      if (hgt > 0) frame.style.height = hgt + 2 + 'px';
    };
    fit();
    new frame.contentWindow.ResizeObserver(fit).observe(doc.body);
    // Images open in the lightbox instead of following the link Jira wraps them in.
    doc.addEventListener('click', (e) => {
      const img = e.target.closest?.('img');
      if (!img || img.width < 24) return; // emoji and icons stay inline
      e.preventDefault();
      // Jira embeds a small thumbnail of an attachment: show the original through the attachment proxy instead.
      const id = (img.currentSrc || img.src).match(/\/attachment\/(?:thumbnail|content)\/(\d+)/)?.[1];
      const name = img.getAttribute('data-attachment-name') || img.alt || 'image';
      openLightbox(id ? `/api/attachments/${id}/${encodeURIComponent(name)}` : img.currentSrc || img.src, name);
    });
    for (const img of doc.querySelectorAll('img')) img.style.cursor = 'zoom-in';
  });
  return frame;
}

function proxyAttachmentImages(html, site) {
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const src = new RegExp(
    `\\bsrc="(?:${esc(site)})?/(?:rest/api/[23]/attachment/(?:content|thumbnail)/(\\d+)[^"]*|secure/(?:attachment|thumbnail)/(\\d+)/[^"]*)"`,
    'i',
  );
  return String(html || '').replace(/<img\b[^>]*>/gi, (tag) => {
    const m = tag.match(src);
    if (!m) return tag;
    const name = tag.match(/\balt="([^"]*)"/i)?.[1] || 'image';
    return tag.replace(src, `src="${location.origin}/api/attachments/${m[1] || m[2]}/${encodeURIComponent(name)}"`);
  });
}

// One image over the page: fitted to the window at first, click it for its full size (scroll to pan), Esc or a click
// outside closes it.
function openLightbox(src, alt) {
  const img = h('img', { src, alt: alt || '', class: 'lightbox-img' });
  const box = h(
    'div',
    { class: 'lightbox', role: 'dialog', 'aria-modal': 'true', 'aria-label': alt || 'Image' },
    h(
      'div',
      { class: 'lightbox-bar' },
      h('a', { href: src, target: '_blank', rel: 'noopener', class: 'btn sm' }, icon('ext'), 'Open original'),
      h('button', { class: 'btn sm', title: 'Close (Esc)', onClick: () => close() }, icon('x')),
    ),
    h('div', { class: 'lightbox-stage' }, img),
  );
  const onKey = (e) => {
    if (e.key !== 'Escape') return;
    e.stopPropagation(); // keep the drawer open under it
    close();
  };
  function close() {
    document.removeEventListener('keydown', onKey, true);
    box.remove();
  }
  box.addEventListener('click', (e) => {
    if (e.target === img) box.classList.toggle('full');
    else if (!e.target.closest('.lightbox-bar')) close();
  });
  document.addEventListener('keydown', onKey, true);
  document.body.append(box);
}

function closeDrawer() {
  state.openKey = null;
  state.openIssue = null;
  const drawer = $('#drawer');
  drawer.classList.remove('open');
  drawer.setAttribute('aria-hidden', 'true');
  $('#scrim').hidden = true;
  if (location.hash) history.replaceState(null, '', location.pathname + location.search);
}
