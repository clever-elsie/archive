import { displayName, groupLabel, mediaLabel } from './ordering.js?v=2026-12-05b';
import { contentUrl, createMediaElement, isTextMember } from './media.js?v=2026-12-05b';

const paginationNodesByContainer = new WeakMap();

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function setHidden(node, hidden) {
  if (node) node.hidden = Boolean(hidden);
}

function appendRuby(parent, entry, className = 'ruby-label') {
  const wrapper = element('span', className);
  const base = displayName(entry);
  if (entry?.display_name_ruby) {
    const ruby = document.createElement('ruby');
    ruby.append(document.createTextNode(base));
    const rt = document.createElement('rt');
    rt.textContent = entry.display_name_ruby;
    ruby.append(rt);
    wrapper.append(ruby);
  } else {
    wrapper.textContent = base;
  }
  parent.append(wrapper);
  return wrapper;
}

function createPreviewImage(src, alt) {
  const image = element('img', 'entry-preview');
  // 画像のHTTP応答が返る前もGrid行を0pxにしない。読み込み後は
  // naturalWidth/naturalHeightへ置き換え、実画像の比率で高さを確定する。
  image.style.aspectRatio = '4 / 3';
  image.alt = alt;
  image.loading = 'eager';
  image.decoding = 'async';
  const useNaturalRatio = () => {
    if (image.naturalWidth > 0 && image.naturalHeight > 0)
      image.style.aspectRatio = `${image.naturalWidth} / ${image.naturalHeight}`;
  };
  image.addEventListener('load', useNaturalRatio, { once: true });
  image.src = src;
  if (image.complete) useNaturalRatio();
  return image;
}

function createPreview(entry) {
  // edge（symlink由来の参照Entry）は、解決先のMemberをプレビューとして使う。
  // collectionは構築時の逆伝播で子孫の画像Memberをpreview_member_idに持つ。
  const previewKind = entry?.kind === 'work' || entry?.kind === 'media_set' ||
    entry?.kind === 'collection' || entry?.kind === 'edge';
  if (previewKind && entry.preview_member_id) {
    return createPreviewImage(
      `/req/viewer/content/${encodeURIComponent(entry.preview_member_id)}`,
      displayName(entry)
    );
  }
  if (entry?.kind === 'member' && entry.media_type === 'image') {
    return createPreviewImage(contentUrl(entry), displayName(entry));
  }
  return null;
}

function setEntryAction(button, entry, action, selected) {
  button.type = 'button';
  button.dataset.action = action;
  button.dataset.entryId = String(entry.id);
  if (entry.kind === 'member') button.dataset.memberId = String(entry.id);
  if (entry.kind === 'media_set') button.dataset.setId = String(entry.id);
  if (entry.kind === 'edge') {
    // 参照先のEntryを開く。解決できないリンク（正規Entryが存在しない）は押下しない。
    button.dataset.aliasOf = String(entry.alias_of || '');
    button.dataset.aliasKind = String(entry.alias_kind || '');
    if (!entry.alias_of || String(entry.alias_of) === '0') {
      button.disabled = true;
      button.title = 'リンク先のEntryが見つかりません';
    }
  }
  if (selected) button.classList.add('selected');
}

function createEntryButton(entry, action, { selected = false } = {}) {
  const button = element('button', 'entry-button');
  setEntryAction(button, entry, action, selected);
  appendRuby(button, entry, 'entry-button-name');
  return button;
}

function createEntryCard(entry, action, { selected = false } = {}) {
  const preview = createPreview(entry);
  if (!preview) return createEntryButton(entry, action, { selected });
  const card = element('button', 'entry-card');
  setEntryAction(card, entry, action, selected);
  card.append(preview);
  const details = element('span', 'entry-details');
  appendRuby(details, entry, 'entry-name');
  details.append(element('small', 'entry-type', `${groupLabel(entry)}${entry.media_types?.length ? ` · ${entry.media_types.map(mediaLabel).join('・')}` : ''}`));
  card.append(details);
  return card;
}

function entryAction(entry) {
  if (entry?.kind === 'work') return 'open-work';
  if (entry?.kind === 'collection') return 'open-collection';
  if (entry?.kind === 'media_set') return 'open-set';
  if (entry?.kind === 'member') return 'open-member';
  if (entry?.kind === 'edge') return 'open-edge';
  return 'open-entry';
}

function renderList(container, entries, emptyText, actionFor, selectedId = '') {
  container.replaceChildren();
  if (!entries?.length) {
    container.append(element('p', 'empty-message', emptyText));
    return;
  }
  for (const entry of entries) {
    const action = actionFor(entry);
    const options = { selected: String(entry.id) === String(selectedId) };
    // Collectionはpreview_member_id（サーバー側の逆伝播で子孫の画像）があれば
    // カード化し、無ければcreateEntryCard内のフォールバックで従来通りボタン表示する。
    container.append(createEntryCard(entry, action, options));
  }
}

function renderPagination(container, listName, list) {
  let nodes = paginationNodesByContainer.get(container);
  if (!nodes || !container.contains(nodes.status)) {
    container.replaceChildren();
    const previous = element('span', 'pagination-slot');
    const pages = element('span', 'pagination-pages');
    const status = element('span', 'pagination-status');
    const pageInput = document.createElement('input');
    pageInput.type = 'number';
    pageInput.className = 'pagination-page-input';
    pageInput.min = '1';
    pageInput.step = '1';
    pageInput.dataset.action = 'page-input';
    pageInput.dataset.list = listName;
    pageInput.setAttribute('aria-label', 'ページ番号');
    const totalLabel = document.createTextNode('');
    status.append(pageInput, totalLabel);
    const next = element('span', 'pagination-slot');
    container.append(previous, pages, status, next);
    nodes = { previous, pages, status, pageInput, totalLabel, next };
    paginationNodesByContainer.set(container, nodes);
  }

  nodes.previous.replaceChildren();
  nodes.pages.replaceChildren();
  nodes.next.replaceChildren();
  const limit = Math.max(1, Number(list?.pageLimit ?? list?.limit) || 1);
  const total = Math.max(0, Number(list?.pageTotal ?? list?.total) || 0);
  const totalPages = Math.ceil(total / limit);
  const hasPagination = totalPages > 1;
  nodes.previous.hidden = !hasPagination;
  nodes.pages.hidden = !hasPagination;
  nodes.status.hidden = !hasPagination;
  nodes.next.hidden = !hasPagination;
  if (!hasPagination) return;
  const currentPage = Math.min(Math.max(0, Number(list?.page) || 0), totalPages - 1);

  if (currentPage > 0) {
    const button = element('button', 'button subtle', '← 前へ');
    button.type = 'button';
    button.dataset.action = 'page-previous';
    button.dataset.list = listName;
    nodes.previous.append(button);
  }

  const pages = new Set([0, totalPages - 1]);
  for (let page = currentPage - 2; page <= currentPage + 2; page += 1) {
    if (page >= 0 && page < totalPages) pages.add(page);
  }
  let previousPage = -1;
  for (const page of [...pages].sort((a, b) => a - b)) {
    if (page > previousPage + 1) nodes.pages.append(element('span', 'pagination-ellipsis', '…'));
    const button = element('button', `button subtle${page === currentPage ? ' primary' : ''}`, String(page + 1));
    button.type = 'button';
    button.dataset.action = 'page-select';
    button.dataset.list = listName;
    button.dataset.page = String(page);
    button.setAttribute('aria-label', `${page + 1}ページ目`);
    button.setAttribute('aria-current', page === currentPage ? 'page' : 'false');
    nodes.pages.append(button);
    previousPage = page;
  }

  nodes.pageInput.max = String(totalPages);
  if (document.activeElement !== nodes.pageInput)
    nodes.pageInput.value = String(currentPage + 1);
  nodes.totalLabel.data = ` / ${totalPages}`;
  if (currentPage < totalPages - 1) {
    const button = element('button', 'button subtle', '次へ →');
    button.type = 'button';
    button.dataset.action = 'page-next';
    button.dataset.list = listName;
    nodes.next.append(button);
  }
}

function renderListControls(root, name, list) {
  const controls = root.querySelector(`[data-list-controls="${name}"]`);
  if (!controls) return;
  const values = {
    'sort-key': list.sort.key,
    direction: list.sort.direction,
    grouping: list.sort.grouping,
    filter: list.filter,
    'page-rows': list.pageRows || '0'
  };
  for (const [key, value] of Object.entries(values)) {
    const input = controls.querySelector(`[data-control="${key}"]`);
    if (input) input.value = value;
  }
}

function renderTags(refs, entry, isAdmin) {
  const canEdit = Boolean(isAdmin && entry?.capabilities?.edit_tags);
  const visible = Boolean(entry && !entry.attached_media &&
    (entry.kind === 'work' || entry.kind === 'collection'));
  setHidden(refs.tagPanel, !visible);
  setHidden(refs.tagForm, !canEdit);
  refs.tagList.replaceChildren();
  if (!visible || !entry?.tags?.length) {
    if (visible) refs.tagList.append(element('span', 'muted', 'タグはありません'));
    return;
  }
  for (const tag of entry.tags) {
    const chip = element('span', 'tag-chip');
    chip.append(element('span', '', tag));
    if (canEdit) {
      const remove = element('button', 'tag-remove', '×');
      remove.type = 'button';
      remove.title = `${tag}を削除`;
      remove.dataset.action = 'remove-tag';
      remove.dataset.tag = tag;
      chip.append(remove);
    }
    refs.tagList.append(chip);
  }
}

function renderDiagnostics(refs, state) {
  setHidden(refs.diagnosticsPanel, !state.isAdmin);
  const aliases = state.isAdmin ? (state.hiddenAliases || []) : [];
  refs.hiddenAliasCount.textContent = `${aliases.length}件`;
  refs.hiddenAliasList.replaceChildren();
  if (!aliases.length) {
    refs.hiddenAliasList.append(element('span', 'muted', '隠蔽されたEntryはありません'));
    return;
  }
  for (const alias of aliases) {
    const item = element('div', 'diagnostic-item');
    item.append(element('strong', '', alias.source_path || '(パスなし)'));
    item.append(element('small', 'muted', `→ ${alias.canonical_path || alias.alias_of || '(参照先なし)'}`));
    refs.hiddenAliasList.append(item);
  }
}

function renderTextStatus(stage, state) {
  if (state.memberError) stage.append(element('p', 'empty-message', state.memberError.message || 'メディアを取得できません'));
  else if (state.memberLoading || (isTextMember(state.activeMember) && state.memberContent === null))
    stage.append(element('p', 'empty-message', '読み込み中…'));
}

function browseLocationId(state) {
  if (state.search?.mode || state.browseContext?.mode !== 'directory') return null;
  if (state.browseContext.kind === 'root') return '0';
  return state.browseContext.id == null ? null : String(state.browseContext.id);
}

function isImageWork(entry) {
  return Boolean(entry && entry.kind === 'work' && !entry.attached_media &&
    Array.isArray(entry.media_types) && entry.media_types.length === 1 &&
    entry.media_types[0] === 'image');
}

function imageMediaSets(state) {
  const sets = Array.isArray(state.mediaSets.allItems)
    ? state.mediaSets.allItems
    : (state.mediaSets.items || []);
  return sets.filter(item => item.media_type === 'image');
}

function imageWorks(state) {
  // 画像Workの前後 navigationはページング前の全兄弟を対象にする。
  // 表示一覧がページ分割されても、移動範囲が現在ページに閉じないため。
  const works = Array.isArray(state.collection.allItems)
    ? state.collection.allItems
    : (state.collection.items || []);
  return works.filter(isImageWork);
}

export function createRenderer(root = document, callbacks = {}) {
  const refs = {
    status: root.querySelector('#status-panel'),
    statusTitle: root.querySelector('#status-title'),
    statusMessage: root.querySelector('#status-message'),
    content: root.querySelector('#viewer-content'),
    entryTitle: root.querySelector('#entry-title'),
    entryKind: root.querySelector('#entry-kind'),
    entryCounter: root.querySelector('#entry-counter'),
    currentDirectory: root.querySelector('#current-directory-button'),
    viewStatus: root.querySelector('#view-status'),
    back: root.querySelector('#back-button'),
    reload: root.querySelector('#reload-button'),
    reloadNotice: root.querySelector('#reload-notice'),
    reloadMessage: root.querySelector('#reload-message'),
    tagPanel: root.querySelector('#tag-panel'),
    tagForm: root.querySelector('#tag-form'),
    tagList: root.querySelector('#tag-list'),
    mediaWorkspace: root.querySelector('#media-workspace'),
    drawerHandles: root.querySelector('.drawer-handles'),
    setsContainer: root.querySelector('#media-sets-container'),
    setsList: root.querySelector('#media-sets-list'),
    setsPagination: root.querySelector('#media-sets-pagination'),
    membersContainer: root.querySelector('#media-members-container'),
    membersHandle: root.querySelector('#members-drawer-handle'),
    membersList: root.querySelector('#media-members-list'),
    mainMediaContainer: root.querySelector('#main-media-container'),
    mediaStage: root.querySelector('#media-stage'),
    mediaTitle: root.querySelector('#media-title'),
    mediaCounter: root.querySelector('#media-counter'),
    mediaNavigationTop: root.querySelector('#media-navigation-top'),
    mediaNavigation: root.querySelector('#media-navigation'),
    collectionSection: root.querySelector('#collection-section'),
    collectionList: root.querySelector('#collection-list'),
    collectionCount: root.querySelector('#collection-count'),
    collectionPagination: root.querySelector('#collection-pagination'),
    browseSection: root.querySelector('#browse-section'),
    browseList: root.querySelector('#thumbnail-container'),
    browseCount: root.querySelector('#browse-count'),
    browsePagination: root.querySelector('#browse-pagination'),
    searchSection: root.querySelector('#search-section'),
    searchTitle: root.querySelector('#search-title'),
    searchList: root.querySelector('#search-list'),
    searchCount: root.querySelector('#search-count'),
    searchPagination: root.querySelector('#search-pagination'),
    random: root.querySelector('#random-button'),
    pageMode: root.querySelector('#page-mode-button'),
    playbackToggle: root.querySelector('#playback-mode-toggle'),
    diagnosticsPanel: root.querySelector('#diagnostics-panel'),
    hiddenAliasList: root.querySelector('#hidden-alias-list'),
    hiddenAliasCount: root.querySelector('#hidden-alias-count')
  };
  let renderedTextContent = null;

  function syncDockHeight() {
    if (!refs.mainMediaContainer || refs.mediaWorkspace.hidden) return;
    const height = refs.mainMediaContainer.getBoundingClientRect().height;
    if (height > 0) refs.mediaWorkspace.style.setProperty('--dock-height', `${Math.ceil(height)}px`);
  }

  const resizeObserver = typeof ResizeObserver === 'function'
    ? new ResizeObserver(syncDockHeight)
    : null;
  resizeObserver?.observe(refs.mainMediaContainer);

  function clearMediaStage() {
    refs.mediaStage.querySelectorAll('.media-player').forEach(player => player.destroy?.());
    refs.mediaStage.replaceChildren();
    renderedTextContent = null;
  }

  function renderStatus(state) {
    const hasView = Boolean(state.entry);
    const showStatus = !hasView && state.phase !== 'ready';
    setHidden(refs.status, !showStatus);
    setHidden(refs.content, !hasView && state.phase !== 'ready');
    if (!showStatus) return;
    refs.statusTitle.textContent = state.phase === 'loading'
      ? 'Viewerを準備しています'
      : state.phase === 'unavailable' ? 'Viewerは一時停止中です' : 'Viewerを読み込めません';
    refs.statusMessage.textContent = state.phase === 'loading'
      ? 'データ構造を構築しています。'
      : state.error?.message || 'しばらくしてから再試行してください。';
  }

  function renderHeader(state) {
    const selected = state.selectedWork || state.activeSet || state.entry;
    refs.entryTitle.replaceChildren();
    if (selected) appendRuby(refs.entryTitle, selected);
    else refs.entryTitle.textContent = 'Viewer';
    refs.entryKind.textContent = selected ? groupLabel(selected) : '';
    const memberItems = state.mediaMembers.items || [];
    const playableItems = state.activeSet
      ? memberItems.filter(member => state.activeSet.media_type === 'image'
        ? member.media_type === 'image'
        : member.media_type === state.activeSet.media_type)
      : memberItems;
    const index = state.activeMember
      ? playableItems.findIndex(item => String(item.id) === String(state.activeMember.id))
      : -1;
    refs.entryCounter.textContent = index >= 0 ? `${index + 1} / ${playableItems.length}` : '';
    const context = state.browseContext;
    const currentDirectoryId = context?.mode === 'directory'
      ? context.kind === 'root' || context.id == null ? '0' : String(context.id)
      : null;
    const currentDirectory = currentDirectoryId != null && state.browseEntry &&
      String(state.browseEntry.id) === currentDirectoryId
      ? state.browseEntry
      : null;
    refs.back.hidden = !currentDirectory || currentDirectoryId === '0';
    refs.reload.hidden = !state.isAdmin;
    refs.currentDirectory.replaceChildren();
    refs.currentDirectory.hidden = !currentDirectory || currentDirectoryId === '0';
    if (currentDirectory) appendRuby(refs.currentDirectory, currentDirectory, 'current-directory-label');
  }

  function renderReload(state) {
    const visible = state.reload.state === 'reloading';
    setHidden(refs.reloadNotice, !visible);
    if (visible) refs.reloadMessage.textContent = state.reload.message || 'Viewerを更新しています…';
  }

  function renderMedia(state) {
    const work = state.selectedWork;
    const set = state.activeSet;
    const allMembers = (state.mediaMembers.items || []).filter(member =>
      !set || set.media_type === 'image' ? member.media_type === 'image' : member.media_type === set.media_type);
    const members = state.mediaMembers.filter === 'all'
      ? allMembers
      : allMembers.filter(member => member.media_type === state.mediaMembers.filter);
    const playableMembers = allMembers;
    const hasWorkspace = Boolean(work && set && state.activeMember);
    setHidden(refs.mediaWorkspace, !hasWorkspace);
    if (!hasWorkspace) {
      refs.mediaWorkspace.style.removeProperty('--dock-height');
      clearMediaStage();
      delete refs.mediaStage.dataset.mediaId;
      delete refs.mediaStage.dataset.mediaType;
      delete refs.mediaStage.dataset.mediaSetId;
      delete refs.mediaStage.dataset.mediaMembersKey;
      setHidden(refs.drawerHandles, true);
      setHidden(refs.membersHandle, true);
      refs.setsPagination?.replaceChildren();
      return;
    }

    const allSets = Array.isArray(state.mediaSets.allItems)
      ? state.mediaSets.allItems
      : (state.mediaSets.items || []);
    const visibleSetCount = state.mediaSets.filter === 'all'
      ? allSets.length
      : allSets.filter(item => item.media_type === state.mediaSets.filter).length;
    const showSets = visibleSetCount > 1;
    const showMembers = set.media_type !== 'image'
      && Math.max(state.mediaMembers.total || 0, allMembers.length) > 1;
    const portraitLayout = typeof window.matchMedia === 'function'
      ? window.matchMedia('(orientation: portrait)').matches
      : window.innerHeight > window.innerWidth;
    const membersOpen = !portraitLayout || state.ui.membersOpen;
    const showDrawerHandle = portraitLayout && showMembers;
    setHidden(refs.drawerHandles, !showDrawerHandle);
    // MediaSetsは横のドロワーではなく、メイン表示の下段に固定する。
    setHidden(refs.setsContainer, !showSets);
    setHidden(refs.membersContainer, !showMembers || !membersOpen);
    setHidden(refs.membersHandle, !portraitLayout || !showMembers);
    refs.setsContainer.classList.remove('is-closed');
    refs.membersContainer.classList.remove('is-closed');
    refs.membersHandle.setAttribute('aria-expanded', String(membersOpen));
    refs.membersHandle.textContent = membersOpen ? 'Member (閉じる)' : 'Member';
    const visibleSets = state.mediaSets.filter === 'all'
      ? state.mediaSets.items
      : state.mediaSets.items.filter(item => item.media_type === state.mediaSets.filter);
    renderList(refs.setsList, visibleSets, 'MediaSetはありません', () => 'open-set', state.activeSet?.id);
    if (showSets) renderPagination(refs.setsPagination, 'mediaSets', state.mediaSets);
    else refs.setsPagination?.replaceChildren();
    renderList(refs.membersList, members, 'Memberはありません', () => 'open-member', state.activeMember?.id);

    refs.mediaNavigation.replaceChildren();
    refs.mediaNavigationTop?.replaceChildren();
    const appendNavigationButton = createButton => {
      for (const container of [refs.mediaNavigationTop, refs.mediaNavigation].filter(Boolean))
        container.append(createButton());
    };
    const activeIndex = playableMembers.findIndex(member => String(member.id) === String(state.activeMember.id));
    refs.mediaCounter.textContent = activeIndex >= 0 ? `${activeIndex + 1} / ${playableMembers.length}` : '';
    const mediaType = state.activeMember.media_type;
    refs.mediaTitle.replaceChildren();
    // 動画のMediaSetは動画葉ディレクトリそのものなので、親Workではなく
    // 動画葉のディレクトリ名をメディア見出しに表示する。
    const mediaTitle = mediaType === 'video'
      ? set || work || state.activeMember
      : work || set || state.activeMember;
    appendRuby(refs.mediaTitle, mediaTitle);
    const playableMembersKey = playableMembers.map(member => String(member.id)).join(',');
    const playbackLoop = state.ui.playbackMode === 'loop';
    const preservesPlayback = !state.memberError && !state.memberLoading
      && (mediaType === 'audio' || mediaType === 'video')
      && refs.mediaStage.dataset.mediaId === String(state.activeMember.id)
      && refs.mediaStage.dataset.mediaType === mediaType
      && Boolean(refs.mediaStage.querySelector(mediaType));
    const preservesImageGallery = !state.memberError && !state.memberLoading
      && set.media_type === 'image'
      && mediaType === 'image'
      && refs.mediaStage.dataset.mediaSetId === String(set.id)
      && refs.mediaStage.dataset.mediaMembersKey === playableMembersKey
      && Boolean(refs.mediaStage.querySelector('.image-gallery'));
    const preservesText = !state.memberError && !state.memberLoading
      && isTextMember(state.activeMember)
      && state.memberContent !== null
      && refs.mediaStage.dataset.mediaId === String(state.activeMember.id)
      && refs.mediaStage.dataset.mediaType === 'text'
      && renderedTextContent === state.memberContent
      && Boolean(refs.mediaStage.querySelector('.text-content'));

    if (!preservesPlayback && !preservesImageGallery && !preservesText) {
      clearMediaStage();
      delete refs.mediaStage.dataset.mediaId;
      delete refs.mediaStage.dataset.mediaType;
      delete refs.mediaStage.dataset.mediaSetId;
      delete refs.mediaStage.dataset.mediaMembersKey;
      renderTextStatus(refs.mediaStage, state);
      if (!state.memberError && !state.memberLoading && !(isTextMember(state.activeMember) && state.memberContent === null)) {
        if (set.media_type === 'image') {
          const gallery = element('div', 'image-gallery');
          for (const member of playableMembers) {
            const figure = element('figure', 'gallery-item');
            figure.dataset.action = 'image-navigate';
            figure.dataset.memberId = String(member.id);
            figure.title = '上半分: 前の画像 / 下半分: 次の画像';
            const image = createMediaElement(member, null, {
              autoScroll: state.ui.autoScroll && String(member.id) === String(state.activeMember.id)
            });
            figure.append(image);
            gallery.append(figure);
          }
          refs.mediaStage.append(gallery);
          refs.mediaStage.dataset.mediaType = 'image';
          refs.mediaStage.dataset.mediaSetId = String(set.id);
          refs.mediaStage.dataset.mediaMembersKey = playableMembersKey;
        } else {
          const media = createMediaElement(state.activeMember, state.memberContent, {
            autoScroll: state.ui.autoScroll,
            volume: state.ui.volume,
            loop: playbackLoop,
            playbackRate: state.ui.playbackRate,
            onEnded: () => callbacks.onMediaEnded?.(state.activeMember),
            onVolumeChange: value => callbacks.onVolumeChange?.(value),
            onPlaybackRateChange: value => callbacks.onPlaybackRateChange?.(value)
          });
          refs.mediaStage.append(media);
          if (isTextMember(state.activeMember)) {
            renderedTextContent = state.memberContent;
            refs.mediaStage.dataset.mediaId = String(state.activeMember.id);
            refs.mediaStage.dataset.mediaType = 'text';
          } else if (mediaType === 'audio' || mediaType === 'video') {
            refs.mediaStage.dataset.mediaId = String(state.activeMember.id);
            refs.mediaStage.dataset.mediaType = mediaType;
          }
        }
      }
    }
    const currentPlayback = refs.mediaStage.querySelector('video, audio');
    if (currentPlayback) {
      currentPlayback.loop = playbackLoop;
      currentPlayback.defaultPlaybackRate = state.ui.playbackRate;
      currentPlayback.playbackRate = state.ui.playbackRate;
    }
    const playbackRateSelect = refs.mediaStage.querySelector('.media-rate-select');
    if (playbackRateSelect) playbackRateSelect.value = String(state.ui.playbackRate);
    if (set.media_type === 'image') {
      // 画像のprev/nextは個別Memberではなく画像葉を移動する。画像葉が
      // 同じWork内にある場合はMediaSet間を、Workの境界では親Collection
      // の画像Work間を移動する。葉を開いた直後は常に先頭画像を表示する。
      const imageSets = imageMediaSets(state);
      const activeImageSetIndex = imageSets.findIndex(item => String(item.id) === String(state.activeSet.id));
      const imageWorkItems = imageWorks(state);
      const activeImageWorkIndex = imageWorkItems.findIndex(item => String(item.id) === String(work.id));
      const appendSetButton = (setId, label) => {
        appendNavigationButton(() => {
          const button = element('button', 'button subtle', label);
          button.type = 'button';
          button.dataset.action = 'open-set';
          button.dataset.setId = String(setId);
          button.dataset.memberEdge = 'first';
          return button;
        });
      };
      const appendWorkButton = (entry, edge, label) => {
        appendNavigationButton(() => {
          const button = element('button', 'button subtle', label);
          button.type = 'button';
          button.dataset.action = 'open-work';
          button.dataset.entryId = String(entry.id);
          button.dataset.setMediaType = 'image';
          button.dataset.setEdge = edge;
          return button;
        });
      };

      if (activeImageSetIndex > 0) {
        appendSetButton(imageSets[activeImageSetIndex - 1].id, '← 前へ');
      } else if (activeImageWorkIndex > 0) {
        appendWorkButton(imageWorkItems[activeImageWorkIndex - 1], 'last', '← 前へ');
      }
      if (activeImageSetIndex >= 0 && activeImageSetIndex < imageSets.length - 1) {
        appendSetButton(imageSets[activeImageSetIndex + 1].id, '次へ →');
      } else if (activeImageWorkIndex >= 0 && activeImageWorkIndex < imageWorkItems.length - 1) {
        appendWorkButton(imageWorkItems[activeImageWorkIndex + 1], 'first', '次へ →');
      }
    } else {
      const activeSetIndex = visibleSets.findIndex(item => String(item.id) === String(state.activeSet.id));
      if (activeIndex > 0) {
        appendNavigationButton(() => {
          const prev = element('button', 'button subtle', '← 前へ');
          prev.type = 'button';
          prev.dataset.action = 'open-member';
          prev.dataset.memberId = String(playableMembers[activeIndex - 1].id);
          return prev;
        });
      } else if (activeSetIndex > 0) {
        appendNavigationButton(() => {
          const prev = element('button', 'button subtle', '← 前へ');
          prev.type = 'button';
          prev.dataset.action = 'open-set';
          prev.dataset.setId = String(visibleSets[activeSetIndex - 1].id);
          prev.dataset.memberEdge = 'last';
          return prev;
        });
      }
      if (activeIndex >= 0 && activeIndex < playableMembers.length - 1) {
        appendNavigationButton(() => {
          const next = element('button', 'button subtle', '次へ →');
          next.type = 'button';
          next.dataset.action = 'open-member';
          next.dataset.memberId = String(playableMembers[activeIndex + 1].id);
          return next;
        });
      } else if (activeSetIndex >= 0 && activeSetIndex < visibleSets.length - 1) {
        appendNavigationButton(() => {
          const next = element('button', 'button subtle', '次へ →');
          next.type = 'button';
          next.dataset.action = 'open-set';
          next.dataset.setId = String(visibleSets[activeSetIndex + 1].id);
          next.dataset.memberEdge = 'first';
          return next;
        });
      }
    }
    window.requestAnimationFrame(syncDockHeight);
  }

  function render(state) {
    renderStatus(state);
    renderReload(state);
    renderHeader(state);
    refs.random.hidden = !state.isAdmin;
    if (refs.pageMode) refs.pageMode.hidden = !state.isAdmin;
    const pageMode = state.browseContext?.mode === 'page';
    if (refs.pageMode) {
      refs.pageMode.textContent = pageMode ? 'ディレクトリへ' : 'ページング';
      refs.pageMode.setAttribute('aria-pressed', String(pageMode));
    }
    const playbackLabels = { loop: 'ループ', advance: '自動遷移', none: '何もしない' };
    const playbackMode = playbackLabels[state.ui.playbackMode] ? state.ui.playbackMode : 'advance';
    refs.playbackToggle.textContent = `終了時: ${playbackLabels[playbackMode]}`;
    renderListControls(root, 'browse', state.browse);
    renderListControls(root, 'collection', state.collection);
    renderListControls(root, 'mediaSets', state.mediaSets);
    renderListControls(root, 'mediaMembers', state.mediaMembers);
    if (!state.entry) return;

    renderTags(refs, state.entry, state.isAdmin);
    renderDiagnostics(refs, state);
    // Work自身は、Workを開く前のディレクトリ一覧ですでに表示されている。
    // CollectionContainerではWorkの親Collectionを表示し、選択中のWork自身を
    // 除いて兄弟要素だけを残す。Graphの親子関係を表示都合で変更することはない。
    const collectionItems = state.selectedWork
      ? state.collection.items.filter(item => String(item.id) !== String(state.selectedWork.id))
      : [];
    // ページング済みの値はmain.jsのcollectionPageDataで確定済み。ここで
    // limit=全件 lengthへ上書きすると表示制限が消えるため、状態をそのまま使う。
    // 選択中Work除外の保険（旧経路）はitems側だけにかける。
    const collectionView = {
      ...state.collection,
      items: collectionItems
    };
    const workParentId = state.selectedWork?.parent_id == null ? '0' : String(state.selectedWork.parent_id);
    const collectionIsAlreadyContent = browseLocationId(state) === workParentId;
    const showCollection = Boolean(state.selectedWork && state.collection.total && !collectionIsAlreadyContent);
    setHidden(refs.collectionSection, !showCollection);
    if (showCollection) {
      refs.collectionCount.textContent = `${state.collection.total}件`;
      renderList(refs.collectionList, collectionItems, 'Collectionの内容はありません', entry => entry.kind === 'work' ? 'open-work' : 'open-collection');
      renderPagination(refs.collectionPagination, 'collection', collectionView);
    } else {
      refs.collectionList.replaceChildren();
      refs.collectionPagination.replaceChildren();
    }

    const searching = Boolean(state.search.mode);
    setHidden(refs.browseSection, searching);
    setHidden(refs.searchSection, !searching);
    if (searching) {
      refs.searchTitle.textContent = state.search.mode === 'random' ? 'ランダム作品' : '検索結果';
      refs.searchCount.textContent = state.search.loading ? '読み込み中…' : `${state.search.total}件`;
      renderList(refs.searchList, state.search.items, state.search.error ? '検索に失敗しました' : '該当する作品はありません', entryAction);
      if (state.search.mode === 'search') renderPagination(refs.searchPagination, 'search', state.search);
      else refs.searchPagination.replaceChildren();
    } else {
      refs.browseCount.textContent = `${state.browse.total}件`;
      renderList(refs.browseList, state.browse.items, '表示できる内容はありません', entryAction);
      if (pageMode || state.browseContext?.mode === 'directory')
        renderPagination(refs.browsePagination, 'browse', state.browse);
      else refs.browsePagination.replaceChildren();
    }
    renderMedia(state);
    refs.viewStatus.textContent = state.reload.state === 'reloading' ? '更新中…' : '';
  }

  return { render };
}
