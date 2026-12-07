/**
 * NexTalk Messenger — Authentication Scripts (Login & Register)
 */

document.addEventListener('DOMContentLoaded', () => {
    // ── Password Visibility Toggle ─────────────────────────────
    document.querySelectorAll('.password-toggle, #togglePass').forEach(btn => {
        btn.addEventListener('click', () => {
            const wrap = btn.closest('.password-wrap');
            const input = wrap ? wrap.querySelector('input') : document.getElementById('password');
            if (input) {
                input.type = input.type === 'password' ? 'text' : 'password';
            }
        });
    });

    // ── Forgot Password Modal ──────────────────────────────────
    const forgotModal = document.getElementById('forgotModal');
    const forgotLink = document.getElementById('forgotLink');
    const closeForgot = document.getElementById('closeForgot');
    const forgotSubmit = document.getElementById('forgotSubmit');

    if (forgotLink && forgotModal) {
        forgotLink.addEventListener('click', e => {
            e.preventDefault();
            forgotModal.classList.add('open');
        });
    }

    if (closeForgot && forgotModal) {
        closeForgot.addEventListener('click', () => {
            forgotModal.classList.remove('open');
        });
        forgotModal.addEventListener('click', e => {
            if (e.target === forgotModal) forgotModal.classList.remove('open');
        });
    }

    if (forgotSubmit) {
        forgotSubmit.addEventListener('click', async () => {
            const emailInput = document.getElementById('forgotEmail');
            const resultEl = document.getElementById('forgotResult');
            const email = emailInput ? emailInput.value.trim() : '';
            if (!email) {
                if (resultEl) resultEl.innerHTML = '<span class="text-danger">Введите e-mail</span>';
                return;
            }

            forgotSubmit.disabled = true;
            const origText = forgotSubmit.textContent;
            forgotSubmit.textContent = 'Отправка...';
            if (resultEl) resultEl.innerHTML = '';

            try {
                const resp = await fetch('api/forgot_password.php', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ email })
                });
                const data = await resp.json();

                if (data.ok) {
                    const msgSpan = document.createElement('span');
                    msgSpan.className = 'text-success';
                    msgSpan.textContent = '✅ ' + (data.message || 'Инструкции отправлены.');
                    resultEl.innerHTML = '';
                    resultEl.appendChild(msgSpan);

                    if (data.dev_reset_url) {
                        const devBox = document.createElement('div');
                        devBox.style.marginTop = '10px';
                        devBox.style.wordBreak = 'break-all';
                        const link = document.createElement('a');
                        link.href = data.dev_reset_url;
                        link.textContent = '🔗 Перейти к сбросу пароля (Dev Preview)';
                        link.style.color = '#60a5fa';
                        devBox.appendChild(link);
                        resultEl.appendChild(devBox);
                    }
                } else {
                    const errSpan = document.createElement('span');
                    errSpan.className = 'text-danger';
                    errSpan.textContent = '⚠️ ' + (data.error || 'Ошибка отправки запроса');
                    resultEl.innerHTML = '';
                    resultEl.appendChild(errSpan);
                }
            } catch (e) {
                if (resultEl) resultEl.innerHTML = '<span class="text-danger">Ошибка сети. Попробуйте позже.</span>';
            } finally {
                forgotSubmit.disabled = false;
                forgotSubmit.textContent = origText;
            }
        });
    }

    // ── Password Strength Meter (Register) ─────────────────────
    const passInput = document.getElementById('password');
    const strengthFill = document.getElementById('strengthFill');
    const strengthLabel = document.getElementById('strengthLabel');

    if (passInput && strengthFill && strengthLabel) {
        passInput.addEventListener('input', () => {
            const val = passInput.value;
            let score = 0;
            if (val.length >= 10) score++;
            if (val.length >= 14) score++;
            if (/[a-z]/.test(val) && /[A-Z]/.test(val)) score++;
            if (/[0-9]/.test(val)) score++;
            if (/[^a-zA-Z0-9]/.test(val)) score++;

            const pct = Math.min(score * 20, 100);
            const colors = ['#F87171', '#F87171', '#FBBF24', '#4ADE80', '#4ADE80', '#4ADE80'];
            const labels = ['', 'Слабый', 'Средний', 'Хороший', 'Сильный', 'Отличный'];

            strengthFill.style.width = pct + '%';
            strengthFill.style.background = colors[score];
            strengthLabel.textContent = val.length > 0 ? labels[score] : '';
            strengthLabel.style.color = colors[score];
        });
    }

    // ── Register Form Validation ───────────────────────────────
    const regForm = document.getElementById('registerForm');
    if (regForm) {
        regForm.addEventListener('submit', function(e) {
            const username = document.getElementById('username').value.trim();
            const displayName = document.getElementById('display_name').value.trim();
            const pass = document.getElementById('password').value;
            const passConfirm = document.getElementById('password_confirm').value;
            const agree = document.getElementById('agree').checked;

            let hasError = false;
            document.querySelectorAll('.field-error-js').forEach(el => el.remove());

            function showError(fieldId, msg) {
                const field = document.getElementById(fieldId);
                if (!field) return;
                field.classList.add('error-input');
                const div = document.createElement('div');
                div.className = 'field-error field-error-js';
                div.textContent = msg;
                field.parentElement.appendChild(div);
                hasError = true;
            }

            if (!/^[a-zA-Z0-9_]{3,32}$/.test(username)) {
                showError('username', '3–32 символа: латиница, цифры, _');
            }
            if (displayName.length < 1) {
                showError('display_name', 'Обязательное поле');
            }
            if (pass.length < 10) {
                showError('password', 'Минимум 10 символов');
            } else if (!/[a-zA-Z]/.test(pass) || !/[0-9]/.test(pass)) {
                showError('password', 'Буквы + цифры');
            }
            if (pass !== passConfirm) {
                showError('password_confirm', 'Пароли не совпадают');
            }
            if (!agree) {
                showError('agree', 'Примите правила');
            }

            if (hasError) {
                e.preventDefault();
            } else if (window.E2EE && E2EE.available()) {
                const pubInput = document.getElementById('registerPublicKey');
                if (pubInput && !pubInput.value) {
                    e.preventDefault();
                    E2EE.ensureIdentity(username).then(id => {
                        if (id && id.pub) pubInput.value = id.pub;
                        regForm.submit();
                    }).catch(() => {
                        regForm.submit();
                    });
                }
            }
        });
    }

    // Clear validation error on input focus
    document.querySelectorAll('.field input, .field select').forEach(input => {
        input.addEventListener('focus', () => {
            input.classList.remove('error-input');
            const err = input.parentElement.querySelector('.field-error-js');
            if (err) err.remove();
        });
    });

    // ── Новое устройство: запрос и получение ключей (мультиаккаунтность) ────
    const loginForm = document.getElementById('loginForm');
    const keyPanel = document.getElementById('keyReceivePanel');
    const requestBtn = document.getElementById('requestKeysBtn');
    const requestStatus = document.getElementById('requestKeysStatus');
    const importBackupLink = document.getElementById('importBackupLink');
    const loginImportFile = document.getElementById('loginImportFile');

    function loginUsername() {
        const u = document.getElementById('username');
        return u ? u.value.trim() : '';
    }

    function renderKeyPanel() {
        if (!keyPanel || !loginForm) return;
        const uname = loginUsername();
        const hasKeys = uname && window.E2EE && E2EE.identityInfo
            && localStorage.getItem('nt-e2e-identity-v1')
            && JSON.parse(localStorage.getItem('nt-e2e-identity-v1') || '{}')[uname];
        if (window.E2EE && E2EE.available() && uname && !hasKeys) {
            keyPanel.style.display = 'block';
        } else {
            keyPanel.style.display = 'none';
        }
    }

    const unameInput = document.getElementById('username');
    if (unameInput) unameInput.addEventListener('input', renderKeyPanel);
    renderKeyPanel();

    let pollTimer = null;

    async function startKeyPolling(uname) {
        stopKeyPolling();
        pollTimer = setInterval(async () => {
            try {
                const token = sessionStorage.getItem('nt_xfer_token_' + uname);
                if (!token) { stopKeyPolling(); return; }
                const r = await fetch('api/key_transfer.php?action=get&token=' + encodeURIComponent(token));
                const d = await r.json();
                if (d && d.ok && d.ready && d.box) {
                    stopKeyPolling();
                    await E2EE.acceptKeyBox(d.box, uname);
                    fetch('api/key_transfer.php?action=delete&token=' + encodeURIComponent(token), { method: 'POST' }).catch(() => {});
                    sessionStorage.removeItem('nt_xfer_token_' + uname);
                    if (requestStatus) requestStatus.innerHTML = '<span class="text-success">✅ Ключи получены! Вход выполняется…</span>';
                    setTimeout(() => loginForm.submit(), 700);
                } else if (d && !d.ok) {
                    stopKeyPolling();
                    sessionStorage.removeItem('nt_xfer_token_' + uname);
                    if (requestStatus) requestStatus.innerHTML = '<span class="text-danger">⚠️ ' + (d.error || 'Передача не удалась') + '</span>';
                }
            } catch (e) { /* сети нет — продолжаем ждать */ }
        }, 3000);
    }

    function stopKeyPolling() {
        if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
    }

    if (requestBtn) {
        requestBtn.addEventListener('click', async () => {
            const uname = loginUsername();
            if (!uname) { if (requestStatus) requestStatus.innerHTML = '<span class="text-danger">Сначала введите логин</span>'; return; }
            if (!window.E2EE || !E2EE.available()) { if (requestStatus) requestStatus.innerHTML = '<span class="text-danger">Web Crypto API недоступен</span>'; return; }
            requestBtn.disabled = true;
            if (requestStatus) requestStatus.innerHTML = 'Создаём одноразовый ключ запроса…';
            try {
                const material = await E2EE.beginKeyTransfer(uname);
                const r = await fetch('api/key_transfer.php?action=create', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ ephemeral_public_key: material.ephemeral_public_key })
                });
                const d = await r.json();
                if (d && d.ok && d.token) {
                    sessionStorage.setItem('nt_xfer_token_' + uname, d.token);
                    if (requestStatus) requestStatus.innerHTML =
                        '⏳ Ожидание подтверждения на авторизованном устройстве… ' +
                        'Теперь <strong>войдите в аккаунт</strong> (форма ниже) — ключи придут автоматически, ' +
                        'или подождите на этой странице.';
                    startKeyPolling(uname);
                } else {
                    throw new Error((d && d.error) || 'Сервер не создал запрос');
                }
            } catch (e) {
                if (requestStatus) requestStatus.innerHTML = '<span class="text-danger">❌ ' + e.message + '</span>';
            } finally {
                requestBtn.disabled = false;
            }
        });
    }

    if (importBackupLink && loginImportFile) {
        importBackupLink.addEventListener('click', () => loginImportFile.click());
        loginImportFile.addEventListener('change', async e => {
            const file = e.target.files[0];
            if (!file) return;
            try {
                const text = await file.text();
                const json = JSON.parse(text);
                let pass = '';
                if (json.schema === 'nextalk-keybox-v1') {
                    const res = await E2EE.acceptKeyBox(json, loginUsername());
                    if (res && res.username) sessionStorage.setItem('nt_pending_pub_' + res.username, res.public_key);
                } else {
                    if (json.encrypted) {
                        pass = prompt('Файл защищён паролем. Введите пароль:');
                        if (pass === null) { loginImportFile.value = ''; return; }
                    }
                    const res = await E2EE.importIdentity(json, pass);
                    if (res && res.username) sessionStorage.setItem('nt_pending_pub_' + res.username, res.public_key);
                }
                if (requestStatus) requestStatus.innerHTML = '<span class="text-success">✅ Ключи установлены — войдите в аккаунт</span>';
                renderKeyPanel();
            } catch (err) {
                if (requestStatus) requestStatus.innerHTML = '<span class="text-danger">❌ ' + err.message + '</span>';
            } finally {
                loginImportFile.value = '';
            }
        });
    }

    // После успешного входа с ожиданием передачи / импортом — синхронизируем публичный ключ
    if (loginForm) {
        loginForm.addEventListener('submit', () => {
            const uname = loginUsername();
            const pendingPub = uname ? sessionStorage.getItem('nt_pending_pub_' + uname) : null;
            if (pendingPub) {
                navigator.sendBeacon && navigator.sendBeacon('api/sync_key.php?force=1', new Blob([JSON.stringify({
                    public_key: pendingPub, force: true
                })], { type: 'application/json' }));
                sessionStorage.removeItem('nt_pending_pub_' + uname);
                sessionStorage.removeItem('nt_xfer_token_' + uname);
            }
        });
    }
});
