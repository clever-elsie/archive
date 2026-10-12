const form = document.getElementById('browserForm');
const portInput = document.getElementById('browserPort');
const message = document.getElementById('browserMessage');

form?.addEventListener('submit', (event) => {
	event.preventDefault();
	if (!form.reportValidity()) return;

	const port = portInput.valueAsNumber;
	if (!Number.isInteger(port) || port < 1 || port > 65535) {
		message.textContent = '1〜65535のポート番号を入力してください。';
		message.classList.add('error');
		return;
	}

	window.location.assign(`/browser/${port}/`);
});
