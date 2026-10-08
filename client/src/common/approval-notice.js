import { requestJson } from './auth.js';

export function startApprovalNotice(isAdmin) {
	if (!isAdmin || document.getElementById('approvalGlobalNotice')) return () => {};
	const notice = document.createElement('aside');
	notice.id = 'approvalGlobalNotice';
	notice.className = 'approval-global-notice';
	notice.hidden = true;
	notice.setAttribute('role', 'status');
	notice.setAttribute('aria-live', 'polite');
	const message = document.createElement('span');
	const link = document.createElement('a');
	link.href = '/user_register.html#sharedMemoApproval';
	link.textContent = '承認キューを開く';
	notice.append(message, link);
	document.body.prepend(notice);

	let running = false;
	let stopped = false;
	const refresh = async () => {
		if (running || stopped || document.hidden) return;
		running = true;
		try {
			const payload = await requestJson('/req/shared-memo/approvals/count', { method: 'GET' });
			const count = Number(payload?.data?.count ?? payload?.count ?? 0);
			if (count > 0) {
				message.textContent = `共用メモの承認待ちが ${count} 件あります。`;
				notice.hidden = false;
				document.body.classList.add('has-approval-notice');
			} else {
				notice.hidden = true;
				document.body.classList.remove('has-approval-notice');
			}
		} catch {
			// 認証状態や通信が戻れば次回の確認で表示を更新する。
		} finally {
			running = false;
		}
	};
	const timer = window.setInterval(refresh, 15000);
	document.addEventListener('visibilitychange', refresh);
	void refresh();
	return () => {
		stopped = true;
		window.clearInterval(timer);
		document.removeEventListener('visibilitychange', refresh);
		notice.remove();
		document.body.classList.remove('has-approval-notice');
	};
}
