import {
	fetchSharedAll,
	fetchSharedGet,
	createSharedMemo,
	saveSharedMemo,
	fetchMySharedMemoRequests,
	acknowledgeSharedMemoRequest,
	deleteSharedMemo
} from '../api/memos.js';
import {
	getSharedDraft,
	getSharedDrafts,
	expireSharedDrafts,
	removeSharedDraft,
	requestPersistentBrowserStorage,
	saveSharedDraft
} from '../api/drafts.js';
import { makeTabKey, openTabs } from '../tabs/state.js';
import { createEditorTab, activate_tab, closeTabsBy, mark_dirty } from '../tabs/tabs.js';
import { showError, showSuccess, showNotification } from '../ui/notifications.js';
import { makeButton, makeElement, appendText } from '../ui/dom.js';

let currentUsername = '';
let currentIsAdmin = false;
let requestPolling = null;
let requestSyncRunning = false;
const draftSaveTimers = new Map();

function randomId() {
	if (window.crypto?.randomUUID) return window.crypto.randomUUID();
	return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function formatDate(dateStr) {
	if (!dateStr) return '';
	const date = new Date(dateStr);
	return date.toLocaleString('ja-JP');
}

function localIdFor(entry) {
	if (entry.localDraftId) return entry.localDraftId;
	return entry.isNewShared ? `create:${entry.rawKey}` : `edit:${entry.sharedMemoId}`;
}

function setEntryPending(entry, pending) {
	entry.pendingApproval = pending;
	entry.readOnly = pending || entry.serverReadOnly;
	entry.textarea.readOnly = entry.readOnly;
	entry.textarea.classList.toggle('is-readonly', entry.readOnly);
	mark_dirty(entry.tabKey, pending ? false : entry.dirty);
}

function entryDraft(entry) {
	const localId = localIdFor(entry);
	const base = entry.draftRecord || { status: 'draft' };
	return {
		...base,
		local_id: localId,
		kind: entry.isNewShared ? 'create' : 'update',
		memo_id: entry.isNewShared ? '' : String(entry.sharedMemoId),
		title: entry.stem,
		body: entry.textarea.value
	};
}

async function persistEntryDraft(entry) {
	if (currentIsAdmin || !currentUsername || entry.serverReadOnly || entry.pendingApproval)
		return null;
	const record = entryDraft(entry);
	if (record.status === 'rejected') {
		record.status = 'draft';
		record.request_id = null;
		record.client_submission_id = null;
		record.last_handled_request_id = null;
	}
	entry.draftRecord = await saveSharedDraft(currentUsername, record.local_id, record);
	return entry.draftRecord;
}

function scheduleEntryDraftSave(entry) {
	if (currentIsAdmin || entry.serverReadOnly || entry.pendingApproval) return;
	const localId = localIdFor(entry);
	const previous = draftSaveTimers.get(localId);
	if (previous) window.clearTimeout(previous);
	const timer = window.setTimeout(() => {
		draftSaveTimers.delete(localId);
		void persistEntryDraft(entry).catch(error => {
			showError(error?.message || 'ブラウザーへの一時保存に失敗しました');
		});
	}, 350);
	draftSaveTimers.set(localId, timer);
}

function attachDraftPersistence(entry) {
	if (currentIsAdmin || entry.serverReadOnly) return;
	entry.textarea.addEventListener('input', () => scheduleEntryDraftSave(entry));
	entry.textarea.addEventListener('blur', () => {
		const localId = localIdFor(entry);
		const timer = draftSaveTimers.get(localId);
		if (timer) window.clearTimeout(timer);
		draftSaveTimers.delete(localId);
		void persistEntryDraft(entry).catch(error => {
			showError(error?.message || 'ブラウザーへの一時保存に失敗しました');
		});
	});
}

function removeLocalDraftItem(localId) {
	for (const item of document.querySelectorAll('[data-local-draft-id]')) {
		if (item.dataset.localDraftId === localId) item.remove();
	}
}

function addLocalDraftItem(record) {
	const list = document.getElementById('sharedMemoList');
	if (!list) return;
	for (const item of list.querySelectorAll('[data-local-draft-id]'))
		if (item.dataset.localDraftId === record.local_id) return;

	const item = makeElement('div', 'memo-item shared-memo-item local-shared-draft');
	item.dataset.localDraftId = record.local_id;
	const header = makeElement('div', 'memo-header');
	const titleRow = makeElement('div', 'memo-title-row2');
	const title = record.kind === 'delete'
		? `削除申請: ${record.title}`
		: record.title || '無題の共用メモ';
	appendText(titleRow, title, 'filename-text view-memo-title');
	const state = record.status === 'pending'
		? '承認待ち'
		: record.status === 'rejected' ? '却下・再編集可能'
			: record.kind === 'delete' ? '削除の下書き' : 'ブラウザー下書き';
	appendText(titleRow, state, 'author-badge draft-status-badge');
	header.appendChild(titleRow);
	appendText(header, `一時保存: ${formatDate(record.last_saved_at || record.saved_at)}`, 'draft-meta');
	item.appendChild(header);
	item.addEventListener('click', () => {
		if (record.kind === 'delete') {
			if (record.status !== 'pending') void retry_delete_draft(record);
		} else if (record.kind === 'create') open_local_shared_draft(record);
		else if (record.kind === 'update') open_shared_tab(record.memo_id);
	});
	list.appendChild(item);
}

export async function loadSharedMemos() {
	const sharedList = document.getElementById('sharedMemoList');
	if (sharedList) sharedList.replaceChildren();
	let drafts = [];
	if (currentUsername) {
		try {
			drafts = await getSharedDrafts(currentUsername);
		} catch (e) {
			console.error('ブラウザー下書きの取得に失敗しました:', e);
			showError('ブラウザー下書きを読み込めませんでした');
		}
	}
	try {
		const data = await fetchSharedAll();
		for (const item of Array.isArray(data) ? data : [])
			add_shared_memo_item(item.id, item.title, item.body, item.author, item.created_at, item.updated_at, item.can_edit !== false);
	} catch (e) {
		console.error('共用メモの取得に失敗しました:', e);
		showError('共用メモの取得に失敗しました');
	}
	drafts.forEach(addLocalDraftItem);
}

export function add_shared_memo_item(id, title, body, author, created_at, updated_at, canEdit = true) {
	const memoItem = document.createElement('div');
	memoItem.className = 'memo-item shared-memo-item';
	memoItem.dataset.id = id;

	const header = makeElement('div', 'memo-header');
	const titleRow = makeElement('div', 'memo-title-row2');
	const titleElement = appendText(titleRow, title, 'filename-text view-memo-title');
	titleElement.tabIndex = 0;
	appendText(titleRow, `by ${author}`, 'author-badge');
	header.appendChild(titleRow);

	if (canEdit) {
		const actions = makeElement('div', 'memo-actions-menu');
		const menuButton = makeButton('⋯', 'btn-menu');
		menuButton.setAttribute('aria-label', '共用メモ操作');
		const menu = makeElement('div', 'memo-popup-menu');
		menu.hidden = true;
		menu.append(
			makeButton('編集', 'btn-edit', () => edit_shared_memo(id)),
			makeButton('削除', 'btn-delete', () => delete_shared_memo(id))
		);
		const dates = makeElement('div', 'popup-meta-dates');
		appendText(dates, `作成: ${formatDate(created_at)}`, 'created-date');
		appendText(dates, `更新: ${formatDate(updated_at)}`, 'updated-date');
		menu.appendChild(dates);
		menuButton.addEventListener('click', event => {
			event.stopPropagation();
			document.querySelectorAll('.memo-popup-menu:not([hidden])').forEach(item => {
				if (item !== menu) item.hidden = true;
			});
			menu.hidden = !menu.hidden;
		});
		actions.append(menuButton, menu);
		header.appendChild(actions);
	}
	memoItem.appendChild(header);

	memoItem.addEventListener('click', function(e) {
		if (e.target.closest('.memo-actions-menu')) return;
		open_shared_tab(id);
	});
	titleElement.addEventListener('keydown', event => {
		if (event.key === 'Enter' || event.key === ' ') open_shared_tab(id);
	});

	document.getElementById('sharedMemoList')?.appendChild(memoItem);
}

export async function open_shared_tab(id) {
	const tabKey = makeTabKey('shared', id);
	if (openTabs.has(tabKey)) { activate_tab(tabKey); return; }
	try {
		const data = await fetchSharedGet(id);
		const localDraftId = `edit:${id}`;
		const draft = !currentIsAdmin && currentUsername
			? await getSharedDraft(currentUsername, localDraftId)
			: null;
		const entry = createEditorTab({
			tabKey,
			kind: 'shared',
			rawKey: id,
			stem: draft?.title ?? data.title,
			format: 'txt',
			badgeText: `by ${data.author}`,
			initialText: draft?.body ?? data.body ?? '',
			readOnly: data.can_edit === false || draft?.status === 'pending'
		});
		if (entry) {
			entry.sharedMemoId = String(id);
			entry.localDraftId = localDraftId;
			entry.isNewShared = false;
			entry.serverReadOnly = data.can_edit === false;
			entry.pendingApproval = draft?.status === 'pending';
			entry.draftRecord = draft;
			if (draft && draft.status !== 'pending') {
				entry.dirty = true;
				mark_dirty(tabKey, true);
			}
			attachDraftPersistence(entry);
			activate_tab(entry.tabKey);
		}
	} catch {
		const draft = !currentIsAdmin && currentUsername
			? await getSharedDraft(currentUsername, `edit:${id}`).catch(() => null)
			: null;
		if (draft) open_local_shared_draft(draft);
		else showError('共用メモの読み込みに失敗しました');
	}
}

function open_local_shared_draft(record) {
	const tabKey = makeTabKey('shared', `draft:${record.local_id}`);
	if (openTabs.has(tabKey)) { activate_tab(tabKey); return; }
	const entry = createEditorTab({
		tabKey,
		kind: 'shared',
		rawKey: record.local_id,
		stem: record.title,
		format: 'txt',
		badgeText: '下書き',
		initialText: record.body || '',
		readOnly: record.status === 'pending'
	});
	if (!entry) return;
	entry.localDraftId = record.local_id;
	entry.sharedMemoId = record.kind === 'create' ? '' : String(record.memo_id);
	entry.isNewShared = record.kind === 'create';
	entry.serverReadOnly = false;
	entry.pendingApproval = record.status === 'pending';
	entry.draftRecord = record;
	entry.dirty = record.status !== 'pending';
	attachDraftPersistence(entry);
	mark_dirty(tabKey, entry.dirty);
	activate_tab(tabKey);
}

export function edit_shared_memo(id) {
	open_shared_tab(id);
}

async function acknowledgeRequest(requestId) {
	try {
		await acknowledgeSharedMemoRequest(requestId);
		return true;
	} catch {
		return false;
	}
}

async function finishCompletedDraft(record, request) {
	const approvalRequired = request.approval_required !== false;
	const memoId = request.result_memo_id || request.memo_id || record.memo_id;
	await removeSharedDraft(currentUsername, record.local_id);
	removeLocalDraftItem(record.local_id);
	if (record.kind === 'create') {
		closeTabsBy(entry => entry.localDraftId === record.local_id);
		await loadSharedMemos();
		if (memoId) await open_shared_tab(memoId);
		showSuccess(approvalRequired ? '共用メモが承認されました' : '共用メモを保存しました');
	} else if (record.kind === 'update') {
		const entry = Array.from(openTabs.values()).find(item => item.localDraftId === record.local_id);
		if (entry) {
			entry.draftRecord = null;
			entry.pendingApproval = false;
			entry.readOnly = false;
			entry.textarea.readOnly = false;
			entry.textarea.classList.remove('is-readonly');
			entry.dirty = false;
			mark_dirty(entry.tabKey, false);
		}
		await loadSharedMemos();
		showSuccess(approvalRequired ? '共用メモの変更が承認されました' : '共用メモを保存しました');
	} else {
		closeTabsBy(entry => entry.kind === 'shared' && String(entry.sharedMemoId) === String(record.memo_id));
		await loadSharedMemos();
		showSuccess(approvalRequired ? '共用メモの削除が承認されました' : '共用メモを削除しました');
	}
	await acknowledgeRequest(request.request_id);
}

async function finishRejectedDraft(record, request) {
	if (record.kind === 'delete') {
		const shouldNotify = record.last_handled_request_id !== request.request_id;
		record.status = 'rejected';
		record.request_id = request.request_id;
		record.last_handled_request_id = request.request_id;
		await saveSharedDraft(currentUsername, record.local_id, record);
		await loadSharedMemos();
		if (shouldNotify)
			showNotification('共用メモの削除申請が却下されました', 'error');
		if (await acknowledgeRequest(request.request_id)) {
			record.request_id = null;
			record.client_submission_id = null;
			record.last_handled_request_id = null;
			await saveSharedDraft(currentUsername, record.local_id, record);
			removeLocalDraftItem(record.local_id);
			addLocalDraftItem(record);
		}
		return;
	}

	if (record.last_handled_request_id !== request.request_id) {
		record.status = 'rejected';
		record.request_id = request.request_id;
		record.last_handled_request_id = request.request_id;
		await saveSharedDraft(currentUsername, record.local_id, record);
		removeLocalDraftItem(record.local_id);
		addLocalDraftItem(record);
		const entry = Array.from(openTabs.values()).find(item => item.localDraftId === record.local_id);
		if (entry) {
			entry.draftRecord = record;
			entry.pendingApproval = false;
			entry.readOnly = !entry.serverReadOnly;
			entry.textarea.readOnly = entry.readOnly;
			entry.textarea.classList.toggle('is-readonly', entry.readOnly);
			entry.dirty = true;
			mark_dirty(entry.tabKey, true);
		}
		showNotification('申請が却下されました。下書きはブラウザーに残っています。', 'error');
	}
	if (await acknowledgeRequest(request.request_id)) {
		record.request_id = null;
		record.client_submission_id = null;
		record.last_handled_request_id = null;
		await saveSharedDraft(currentUsername, record.local_id, record);
	}
}

export async function syncMySharedMemoRequests() {
	if (!currentUsername || currentIsAdmin || requestSyncRunning) return;
	requestSyncRunning = true;
	try {
		const [requests, drafts] = await Promise.all([
			fetchMySharedMemoRequests(),
			getSharedDrafts(currentUsername)
		]);
		const draftBySubmission = new Map(
			drafts.filter(draft => draft.client_submission_id)
				.map(draft => [draft.client_submission_id, draft]));
		const found = new Set();
		for (const request of Array.isArray(requests) ? requests : []) {
			const record = draftBySubmission.get(request.client_submission_id);
			if (!record) {
				if (request.status !== 'pending') await acknowledgeRequest(request.request_id);
				continue;
			}
			found.add(record.local_id);
			if (request.status === 'pending') {
				record.status = 'pending';
				record.request_id = request.request_id;
				await saveSharedDraft(currentUsername, record.local_id, record);
				removeLocalDraftItem(record.local_id);
				addLocalDraftItem(record);
				const entry = Array.from(openTabs.values()).find(item => item.localDraftId === record.local_id);
				if (entry) {
					entry.draftRecord = record;
					setEntryPending(entry, true);
				}
			} else if (request.status === 'approved') {
				await finishCompletedDraft(record, request);
			} else if (request.status === 'rejected') {
				await finishRejectedDraft(record, request);
			}
		}

		for (const record of drafts) {
			if (!['pending', 'submitting'].includes(record.status) || found.has(record.local_id)) continue;
			const ageMs = Date.now() - Date.parse(record.last_saved_at || record.saved_at || '');
			if (Number.isFinite(ageMs) && ageMs < 30000) continue;
			record.status = 'draft';
			record.request_id = null;
			record.client_submission_id = null;
			record.last_handled_request_id = null;
			await saveSharedDraft(currentUsername, record.local_id, record);
			removeLocalDraftItem(record.local_id);
			addLocalDraftItem(record);
			const entry = Array.from(openTabs.values()).find(item => item.localDraftId === record.local_id);
			if (entry) {
				entry.draftRecord = record;
				setEntryPending(entry, false);
				entry.dirty = true;
				mark_dirty(entry.tabKey, true);
			}
			showNotification('承認待ち申請がサーバーにありません。ブラウザー下書きから再申請できます。', 'info');
		}
	} catch (error) {
		console.warn('共用メモ申請状況を同期できません:', error);
	} finally {
		requestSyncRunning = false;
	}
}

export async function initSharedMemoWorkspace(username, isAdmin) {
	currentUsername = username || '';
	currentIsAdmin = Boolean(isAdmin);
	if (!currentUsername) return;
	try {
		const result = await expireSharedDrafts();
		if (result.expired > 0)
			showNotification(`7日を過ぎたブラウザー下書きを${result.expired}件削除しました`, 'info');
	} catch (error) {
		console.warn('ブラウザー下書きの期限を確認できません:', error);
		showError('ブラウザー下書きの期限を確認できませんでした');
	}
	await requestPersistentBrowserStorage();
	await loadSharedMemos();
	if (!currentIsAdmin) {
		await syncMySharedMemoRequests();
		if (requestPolling) window.clearInterval(requestPolling);
		requestPolling = window.setInterval(syncMySharedMemoRequests, 5000);
	}
}

export async function saveSharedEditorEntry(entry) {
	if (entry.readOnly || entry.pendingApproval) return { status: 'pending' };
	if (currentIsAdmin) {
		if (entry.isNewShared) {
			const memo = await createSharedMemo({ title: entry.stem, body: entry.textarea.value });
			entry.rawKey = memo.id;
			entry.sharedMemoId = String(memo.id);
			entry.isNewShared = false;
			await loadSharedMemos();
			return { status: 'saved' };
		}
		await saveSharedMemo(entry.sharedMemoId, entry.stem, entry.textarea.value);
		return { status: 'saved' };
	}

	const localId = localIdFor(entry);
	const timer = draftSaveTimers.get(localId);
	if (timer) window.clearTimeout(timer);
	draftSaveTimers.delete(localId);
	let record = await persistEntryDraft(entry);
	if (!record) throw new Error('ブラウザーに下書きを保存できません');
	const submissionId = record.client_submission_id || randomId();
	record = {
		...record,
		client_submission_id: submissionId,
		status: 'submitting',
		request_id: null
	};
	entry.draftRecord = await saveSharedDraft(currentUsername, record.local_id, record);
	try {
		const result = entry.isNewShared
			? await createSharedMemo({
				title: entry.stem,
				body: entry.textarea.value,
				clientSubmissionId: submissionId
			})
			: await saveSharedMemo(
				entry.sharedMemoId,
				entry.stem,
				entry.textarea.value,
				submissionId);
		if (result?.status === 'pending') {
			record.status = 'pending';
			record.request_id = result.request_id;
			entry.draftRecord = await saveSharedDraft(currentUsername, record.local_id, record);
			setEntryPending(entry, true);
			removeLocalDraftItem(record.local_id);
			addLocalDraftItem(record);
			showSuccess('承認申請を送信しました。承認まで下書きを保持します');
			return { status: 'pending' };
		}
		if (result?.status === 'approved') {
			await finishCompletedDraft(record, result);
			return { status: 'completed' };
		}
		if (result?.status === 'rejected') {
			await finishRejectedDraft(record, result);
			return { status: 'rejected' };
		}
		await removeSharedDraft(currentUsername, record.local_id);
		entry.draftRecord = null;
		return { status: 'saved' };
	} catch (error) {
		if (error?.status >= 400 && error.status < 500) {
			record.status = 'draft';
			record.client_submission_id = null;
			entry.draftRecord = await saveSharedDraft(currentUsername, record.local_id, record);
		}
		throw error;
	}
}

export async function save_shared_memo(id) {
	// 保存はsavebar経由が基本。互換として残すだけ。
	const tabKey = makeTabKey('shared', id);
	const entry = openTabs.get(tabKey);
	if (!entry) return;
	try {
		const result = await saveSharedEditorEntry(entry);
		if (result.status === 'saved') {
			showSuccess('共用メモを保存しました');
			mark_dirty(tabKey, false);
		}
	} catch (e) {
		console.error('共用メモの保存に失敗しました:', e);
		showError('共用メモの保存に失敗しました');
	}
}

export async function new_shared_memo() {
	const title = prompt('共用メモのタイトルを入力してください:');
	if (!title || title.trim() === '') return;
	if (!currentIsAdmin) {
		const localId = `create:${randomId()}`;
		const record = {
			kind: 'create', memo_id: '', title: title.trim(), body: '', status: 'draft',
			client_submission_id: null, request_id: null
		};
		try {
			const saved = await saveSharedDraft(currentUsername, localId, record);
			addLocalDraftItem(saved);
			open_local_shared_draft(saved);
			showNotification('共用メモはブラウザーに一時保存されます。保存時に管理者へ申請します。', 'info');
		} catch (error) {
			showError(error?.message || 'ブラウザーに下書きを保存できません');
		}
		return;
	}
	try {
		const data = await createSharedMemo({ title: title.trim(), body: '' });
		add_shared_memo_item(data.id, data.title, data.body, data.author, data.created_at, data.updated_at, data.can_edit !== false);
		showSuccess('新しい共用メモを作成しました');
		open_shared_tab(data.id);
	} catch (e) {
		console.error('共用メモの作成に失敗しました:', e);
		showError('共用メモの作成に失敗しました');
	}
}

export async function delete_shared_memo(id) {
	if (!confirm(currentIsAdmin
		? 'この共用メモを削除しますか？この操作は取り消せません。'
		: 'この共用メモの削除を管理者へ申請しますか？')) return;
	try {
		if (currentIsAdmin) {
			await deleteSharedMemo(id);
			closeTabsBy(entry => entry.kind === 'shared' && String(entry.sharedMemoId) === String(id));
			await loadSharedMemos();
			showSuccess('共用メモを削除しました');
			return;
		}
		const item = Array.from(document.querySelectorAll('.shared-memo-item[data-id]'))
			.find(element => element.dataset.id === String(id));
		const title = item?.querySelector('.view-memo-title')?.textContent || '共用メモ';
		const localId = `delete:${id}`;
		const record = await saveSharedDraft(currentUsername, localId, {
			kind: 'delete', memo_id: String(id), title, body: '', status: 'submitting',
			client_submission_id: randomId(), request_id: null
		});
		await submitDeleteDraft(record);
	} catch (e) {
		console.error('共用メモの削除に失敗しました:', e);
		showError(e?.message || '共用メモの削除に失敗しました。下書きはブラウザーに保持します');
	}
}

async function submitDeleteDraft(record) {
	const submissionId = record.client_submission_id || randomId();
	record.client_submission_id = submissionId;
	record.request_id = null;
	record.status = 'submitting';
	await saveSharedDraft(currentUsername, record.local_id, record);
	try {
		const result = await deleteSharedMemo(record.memo_id, submissionId);
		if (result?.status === 'approved') {
			await finishCompletedDraft(record, result);
			return;
		}
		if (result?.status === 'rejected') {
			await finishRejectedDraft(record, result);
			return;
		}
		record.status = 'pending';
		record.request_id = result?.request_id || null;
		await saveSharedDraft(currentUsername, record.local_id, record);
		await loadSharedMemos();
		showSuccess('削除申請を管理者へ送りました');
	} catch (error) {
		if (error?.status >= 400 && error.status < 500) {
			record.status = 'draft';
			record.client_submission_id = null;
			record.request_id = null;
		}
		await saveSharedDraft(currentUsername, record.local_id, record);
		await loadSharedMemos();
		throw error;
	}
}

async function retry_delete_draft(record) {
	if (!confirm(`「${record.title}」の削除を管理者へ申請しますか？`)) return;
	try {
		await submitDeleteDraft(record);
	} catch (error) {
		showError(error?.message || '削除申請に失敗しました。下書きはブラウザーに保持します');
	}
}
