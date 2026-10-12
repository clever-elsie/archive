import { bindGlobalHandlers } from './runtime/globals.js';
import { installCtrlSHandler } from './runtime/shortcuts.js';
import { initSidebarSearch } from './sidebar/search.js';
import { loadMemos } from './sidebar/personal.js';
import { requireAuthentication, requestJson, logout as endSession, HttpError } from '../common/auth.js';
import { startApprovalNotice } from '../common/approval-notice.js';
import { initSharedMemoWorkspace } from './sidebar/shared.js';

export async function initMemoApp() {
	const app = document.querySelector('.memo-app');
	app?.classList.add('is-loading');
	let principal;
	try {
		principal = await requireAuthentication();
	} catch (error) {
		if (error instanceof HttpError) {
			const status = document.getElementById('memoStatus');
			if (status) status.textContent = error.message;
		}
		return;
	}
	if (!principal) return;
	const permissions = await requestJson('/req/user/permissions');
	const enabled = permissions?.enabled_functions || permissions?.data?.enabled_functions || [];
	if (!enabled.includes('memo')) {
		window.location.replace('/');
		return;
	}
	const isAdmin = principal.role === 'admin';
	startApprovalNotice(Boolean(isAdmin && enabled.includes('memo')));
	app?.classList.remove('is-loading');
	app?.classList.add('is-ready');
	const status = document.getElementById('memoStatus');
	if (status) status.textContent = '';
	bindGlobalHandlers();
	installCtrlSHandler();
	initSidebarSearch();
	bindMemoControls();
	await Promise.all([
		loadMemos(),
		initSharedMemoWorkspace(principal.username, isAdmin)
	]);
}

function bindMemoControls() {
	document.getElementById('searchButton')?.addEventListener('click', () => window.search_memos());
	document.getElementById('newMemoButton')?.addEventListener('click', () => window.new_memo());
	document.getElementById('newSharedMemoButton')?.addEventListener('click', () => window.new_shared_memo());
	document.getElementById('personalTabButton')?.addEventListener('click', () => window.switchSidebarTab('personal'));
	document.getElementById('sharedTabButton')?.addEventListener('click', () => window.switchSidebarTab('shared'));
	document.getElementById('saveActiveButton')?.addEventListener('click', () => window.save_active_tab());
	document.getElementById('logoutButton')?.addEventListener('click', async () => {
		try { await endSession(); } catch {}
		window.location.assign('/index.html');
	});
}

// memo.html から直接 main.js を読み込めるように self-bootstrap
if (document.readyState === 'loading') {
	document.addEventListener('DOMContentLoaded', initMemoApp);
} else {
	initMemoApp();
}
