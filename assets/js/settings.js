/**
 * NexTalk Messenger — User Settings Scripts
 */

document.addEventListener('DOMContentLoaded', () => {
    // Theme options
    const currentTheme = localStorage.getItem('nt-theme') || 'dark';
    document.querySelectorAll('.theme-option').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.theme === currentTheme);
        btn.addEventListener('click', () => {
            let theme = btn.dataset.theme;
            if (theme === 'system') {
                theme = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
            }
            document.documentElement.setAttribute('data-theme', theme);
            localStorage.setItem('nt-theme', theme);
            document.querySelectorAll('.theme-option').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            const themeBtn = document.getElementById('themeToggleApp');
            if (themeBtn) themeBtn.textContent = theme === 'dark' ? '🌙' : '☀️';
        });
    });

    // Notification toggle
    const notifToggle = document.getElementById('notifToggle');
    if (notifToggle) {
        notifToggle.checked = localStorage.getItem('nt-notif') === 'true';
        notifToggle.addEventListener('change', async () => {
            if (notifToggle.checked) {
                const perm = await Notification.requestPermission();
                if (perm === 'granted') {
                    localStorage.setItem('nt-notif', 'true');
                    showToast('✅ Уведомления включены', 'success');
                } else {
                    notifToggle.checked = false;
                    showToast('❌ Уведомления заблокированы браузером', 'error');
                }
            } else {
                localStorage.setItem('nt-notif', 'false');
            }
        });
    }

    // Sound toggle
    const soundToggle = document.getElementById('soundToggle');
    if (soundToggle) {
        soundToggle.checked = localStorage.getItem('nt-sound') !== 'false';
        soundToggle.addEventListener('change', () => {
            localStorage.setItem('nt-sound', soundToggle.checked ? 'true' : 'false');
        });
    }

    // Preview toggle
    const previewToggle = document.getElementById('previewToggle');
    if (previewToggle) {
        previewToggle.checked = localStorage.getItem('nt-preview') !== 'false';
        previewToggle.addEventListener('change', () => {
            localStorage.setItem('nt-preview', previewToggle.checked ? 'true' : 'false');
        });
    }

    const username = (window.SETTINGS_CONFIG && window.SETTINGS_CONFIG.username) || '';

    async function refreshKeysStatus() {
        const st = document.getElementById('keysStatus');
        if (!st) return;
        const diag = window.E2EE && E2EE.diagnose ? E2EE.diagnose() : { ok: window.E2EE && E2EE.available() };
        if (!diag.ok) {
            if (diag.reason === 'insecure_context') {
                const httpsUrl = 'https://' + location.host + location.pathname;
                st.innerHTML = `
                    <div style="margin-top:10px; padding:12px; background:rgba(239,68,68,0.1); border:1px solid rgba(239,68,68,0.3); border-radius:8px; font-size:13px; line-height:1.5;">
                        <strong style="color:#ef4444;">⚠️ Браузер отключил Web Crypto API на HTTP</strong><br>
                        Все современные браузеры (Chrome, Edge, Firefox) требуют безопасный контекст (HTTPS или localhost) для работы криптографии.<br>
                        👉 <a href="${httpsUrl}" style="color:var(--accent); font-weight:600; text-decoration:underline;">Открыть страницу через HTTPS (${location.host})</a>
                        или добавьте адрес в <code>chrome://flags/#unsafely-treat-insecure-origin-as-secure</code>.
                    </div>
                `;
            } else {
                st.innerHTML = '<span class="text-danger">⚠️ Web Crypto API недоступен в этом браузере</span>';
            }
            return;
        }
        if (!username) return;
        try {
            await E2EE.ensureIdentity(username);
            const info = await E2EE.identityInfo(username);
            if (info && info.public_key) {
                let syncHint = '';
                try {
                    const syncResp = await fetch('api/sync_key.php', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ public_key: info.public_key })
                    });
                    const syncData = await syncResp.json();
                    if (syncData && syncData.status === 'mismatch') {
                        syncHint = `
                            <div class="keys-mismatch-warn" style="margin-top:8px; padding:10px 12px; background:rgba(245,158,11,0.12); border:1px solid rgba(245,158,11,0.35); border-radius:8px; font-size:12px; color:#FDE68A;">
                                ⚠️ Ключ этого устройства отличается от ключа в аккаунте (на сервере сохранён ключ с другого устройства). Импортируйте резервную копию или активируйте этот ключ.
                                <div style="margin-top:8px;">
                                    <button type="button" class="btn btn-primary btn-sm-action" id="forceActivateDeviceKeyBtn">🔑 Сделать ключ этого устройства основным</button>
                                </div>
                            </div>
                        `;
                    }
                } catch (e) {}

                st.innerHTML = `
                    <div class="keys-info-active">
                        <div class="keys-fp-row">
                            <span class="keys-fp-label">Отпечаток ключа (Fingerprint):</span>
                            <code class="keys-fp-val">${info.fingerprint}</code>
                        </div>
                        <div class="keys-desc-sub">
                            ✓ Ключи активны на этом устройстве (${diag.mode === 'js-fallback' ? 'Совместимый JS-режим HTTP' : 'ECDH P-256 + Double Ratchet'})
                        </div>
                        ${syncHint}
                    </div>
                `;

                document.getElementById('forceActivateDeviceKeyBtn')?.addEventListener('click', async () => {
                    if (!confirm('Сделать ключ этого устройства основным? Собеседники начнут шифровать новые сообщения для этого устройства.')) return;
                    const r = await fetch('api/sync_key.php', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ public_key: info.public_key, force: true })
                    });
                    const d = await r.json();
                    if (d && d.ok) {
                        sessionStorage.setItem('nt_pub_synced_' + username, info.public_key);
                        showToast('✅ Ключ устройства активирован', 'success');
                        refreshKeysStatus();
                    }
                });
            }
        } catch (e) {
            st.textContent = 'Ошибка загрузки статуса ключей: ' + e.message;
        }
    }

    refreshKeysStatus();

    // Export keys
    const exportBtn = document.getElementById('exportKeysBtn');
    if (exportBtn) {
        exportBtn.addEventListener('click', async () => {
            if (!window.E2EE || !username) return;
            try {
                const pass = prompt('Введите пароль для защиты файла ключей (или оставьте пустым для экспорта без пароля):');
                if (pass === null) return;

                const exported = await E2EE.exportIdentity(username, pass);
                const blob = new Blob([JSON.stringify(exported, null, 2)], { type: 'application/json' });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = `nextalk-keys-${username}-${Date.now()}.json`;
                a.click();
                URL.revokeObjectURL(url);
                showToast('✅ Ключи экспортированы' + (pass ? ' (зашифрованы паролем)' : ''), 'success');
            } catch (e) {
                showToast('❌ Ошибка экспорта: ' + e.message, 'error');
            }
        });
    }

    // Import keys
    const importBtn = document.getElementById('importKeysBtn');
    const importFile = document.getElementById('importKeysFile');
    if (importBtn && importFile) {
        importBtn.addEventListener('click', () => importFile.click());
        importFile.addEventListener('change', async e => {
            const file = e.target.files[0];
            if (!file) return;
            try {
                const text = await file.text();
                const json = JSON.parse(text);
                let pass = '';
                if (json.encrypted) {
                    pass = prompt('Файл защищен паролем. Введите пароль для расшифровки:');
                    if (pass === null) { importFile.value = ''; return; }
                }

                const res = await E2EE.importIdentity(json, pass);
                await fetch('api/sync_key.php', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ public_key: res.public_key, force: true })
                }).catch(() => {});

                showToast('✅ Ключи импортированы', 'success');
                await refreshKeysStatus();
            } catch (err) {
                showToast('❌ Ошибка импорта: ' + err.message, 'error');
            } finally {
                importFile.value = '';
            }
        });
    }

    // Generate keys
    const genBtn = document.getElementById('generateKeysBtn');
    if (genBtn) {
        genBtn.addEventListener('click', async () => {
            if (!window.E2EE || !username) return;
            if (!confirm('Сгенерировать новую пару ключей? Старые сообщения нельзя будет расшифровать!')) return;
            try {
                const fresh = await E2EE.regenerateIdentity(username);
                await fetch('api/sync_key.php', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ public_key: fresh.pub, force: true })
                }).catch(() => {});

                showToast('🔄 Новая пара ключей создана и сохранена', 'success');
                await refreshKeysStatus();
            } catch (e) {
                showToast('❌ Ошибка генерации: ' + e.message, 'error');
            }
        });
    }

    // ── Мультиаккаунтность: список аккаунтов с ключами на этом устройстве ────
    function refreshDeviceAccounts() {
        const list = document.getElementById('deviceAccountsList');
        if (!list || !window.E2EE || !E2EE.listAccounts) return;
        const accounts = E2EE.listAccounts();
        if (!accounts.length) {
            list.innerHTML = '<span class="text-muted-sm">На этом устройстве пока нет сохранённых ключей.</span>';
            return;
        }
        list.innerHTML = '';
        for (const a of accounts) {
            const isCurrent = a.username === username;
            const row = document.createElement('div');
            row.className = 'settings-toggle-item';
            row.innerHTML = `
                <div>
                    <div class="toggle-label">${isCurrent ? '🟢' : '⚪'} ${a.username}${isCurrent ? ' <span class="badge-status badge-active">Текущий</span>' : ''}</div>
                    <div class="toggle-desc">Ключи хранятся на этом устройстве${a.public_key ? ' • вход в этом браузере не затронет другие аккаунты' : ''}</div>
                </div>
                <button type="button" class="btn btn-ghost btn-sm-danger" data-forget="${a.username}">Забыть ключи</button>
            `;
            list.appendChild(row);
        }
        list.querySelectorAll('[data-forget]').forEach(btn => {
            btn.addEventListener('click', async () => {
                const target = btn.getAttribute('data-forget');
                if (target === username) { showToast('❌ Нельзя удалить ключи текущего аккаунта из этого сеанса', 'error'); return; }
                if (!confirm(`Удалить ключи аккаунта «${target}» с этого устройства? Сообщения, расшифрованные только ими, будут потеряны.`)) return;
                E2EE.forgetAccountKeys(target);
                showToast('✅ Ключи удалены', 'success');
                refreshDeviceAccounts();
            });
        });
    }
    refreshDeviceAccounts();

    // ── Передача ключей между устройствами ──────────────────────────────────
    const requestsBox = document.getElementById('keyTransferRequests');
    const requestKeysBtn = document.getElementById('requestKeysBtn');
    const requestKeysStatus = document.getElementById('requestKeysStatus');
    let keyPollTimer = null;

    function stopKeyPolling() {
        if (keyPollTimer) { clearInterval(keyPollTimer); keyPollTimer = null; }
    }

    function startKeyPolling() {
        stopKeyPolling();
        keyPollTimer = setInterval(async () => {
            try {
                const token = sessionStorage.getItem('nt_xfer_token_' + username);
                if (!token) { stopKeyPolling(); return; }
                const r = await fetch('api/key_transfer.php?action=get&token=' + encodeURIComponent(token));
                const d = await r.json();
                if (d && d.ok && d.ready && d.box) {
                    stopKeyPolling();
                    const res = await E2EE.acceptKeyBox(d.box, username);
                    fetch('api/key_transfer.php?action=delete&token=' + encodeURIComponent(token), { method: 'POST' }).catch(() => {});
                    sessionStorage.removeItem('nt_xfer_token_' + username);
                    if (res && res.public_key) {
                        await fetch('api/sync_key.php', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ public_key: res.public_key, force: true })
                        }).catch(() => {});
                        sessionStorage.setItem('nt_pub_synced_' + username, res.public_key);
                    }
                    if (requestKeysStatus) requestKeysStatus.innerHTML = '<span class="text-success">✅ Ключи получены и установлены!</span>';
                    showToast('✅ Ключи получены с другого устройства', 'success');
                    refreshKeysStatus();
                    refreshDeviceAccounts();
                } else if (d && !d.ok) {
                    stopKeyPolling();
                    sessionStorage.removeItem('nt_xfer_token_' + username);
                    if (requestKeysStatus) requestKeysStatus.innerHTML = '<span class="text-danger">⚠️ ' + (d.error || 'Передача не удалась') + '</span>';
                }
            } catch (e) { /* ждём дальше */ }
        }, 3000);
    }

    if (requestKeysBtn && username) {
        if (sessionStorage.getItem('nt_xfer_token_' + username)) {
            if (requestKeysStatus) requestKeysStatus.innerHTML = '⏳ Ожидание подтверждения на другом устройстве…';
            startKeyPolling();
        }
        requestKeysBtn.addEventListener('click', async () => {
            if (!window.E2EE || !E2EE.available()) {
                if (requestKeysStatus) requestKeysStatus.innerHTML = '<span class="text-danger">Web Crypto API недоступен</span>';
                return;
            }
            requestKeysBtn.disabled = true;
            if (requestKeysStatus) requestKeysStatus.innerHTML = 'Создаём одноразовый ключ запроса…';
            try {
                const material = await E2EE.beginKeyTransfer(username);
                const r = await fetch('api/key_transfer.php?action=create', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ ephemeral_public_key: material.ephemeral_public_key })
                });
                const d = await r.json();
                if (d && d.ok && d.token) {
                    sessionStorage.setItem('nt_xfer_token_' + username, d.token);
                    if (requestKeysStatus) {
                        requestKeysStatus.innerHTML = '⏳ Запрос создан! На другом устройстве откройте Настройки → «Передача ключей» и нажмите «🔑 Передать ключи».';
                    }
                    showToast('📡 Запрос ключей отправлен', 'info');
                    startKeyPolling();
                    refreshTransferRequests();
                } else {
                    throw new Error((d && d.error) || 'Не удалось создать запрос');
                }
            } catch (e) {
                if (requestKeysStatus) requestKeysStatus.innerHTML = '<span class="text-danger">❌ ' + e.message + '</span>';
                showToast('❌ ' + e.message, 'error');
            } finally {
                requestKeysBtn.disabled = false;
            }
        });
    }

    async function refreshTransferRequests() {
        if (!requestsBox) return;
        try {
            const r = await fetch('api/key_transfer.php?action=list');
            const d = await r.json();
            const reqs = (d && d.ok && Array.isArray(d.requests)) ? d.requests.filter(x => !x.has_box) : [];
            if (!reqs.length) {
                requestsBox.innerHTML = '<span class="text-muted-sm">Запросов нет. Создайте запрос на новом устройстве (Настройки → «Запросить ключи с другого устройства»).</span>';
                return;
            }
            requestsBox.innerHTML = '';
            for (const q of reqs) {
                const exp = q.expires_at ? new Date(q.expires_at) : null;
                const minsLeft = exp ? Math.max(0, Math.round((exp - Date.now()) / 60000)) : 15;
                const row = document.createElement('div');
                row.className = 'settings-toggle-item';
                row.innerHTML = `
                    <div>
                        <div class="toggle-label">📱 Новый запрос на получение ключей</div>
                        <div class="toggle-desc">Действует ещё ~${minsLeft} мин • токен ${String(q.token).substring(0, 8)}…</div>
                    </div>
                    <button type="button" class="btn btn-primary btn-sm-action" data-send="${q.token}" data-eph="${q.ephemeral_public_key}">🔑 Передать ключи</button>
                `;
                requestsBox.appendChild(row);
            }
            requestsBox.querySelectorAll('[data-send]').forEach(btn => {
                btn.addEventListener('click', async () => {
                    const token = btn.getAttribute('data-send');
                    const eph = btn.getAttribute('data-eph');
                    if (!confirm('Передать identity-ключи и сессии шифрования этого аккаунта на новое устройство?')) return;
                    btn.disabled = true;
                    btn.textContent = 'Шифрование…';
                    try {
                        const box = await E2EE.prepareKeyBox(username, eph);
                        const up = await fetch('api/key_transfer.php?action=upload&token=' + encodeURIComponent(token), {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ box })
                        });
                        const ud = await up.json();
                        if (ud && ud.ok) {
                            showToast('✅ Ключи переданы на новое устройство', 'success');
                            refreshTransferRequests();
                        } else {
                            throw new Error((ud && ud.error) || 'Сервер отклонил загрузку бокса');
                        }
                    } catch (e) {
                        showToast('❌ Ошибка передачи: ' + e.message, 'error');
                        btn.disabled = false;
                        btn.textContent = '🔑 Передать ключи';
                    }
                });
            });
        } catch (e) {
            requestsBox.innerHTML = '<span class="text-muted-sm">Не удалось получить список запросов.</span>';
        }
    }

    if (requestsBox) {
        refreshTransferRequests();
        setInterval(refreshTransferRequests, 5000);
    }

    // Скачивание бокса ключей (перенос файлом/носителем)
    const downloadBoxBtn = document.getElementById('downloadKeyBoxBtn');
    if (downloadBoxBtn) {
        downloadBoxBtn.addEventListener('click', async () => {
            if (!window.E2EE || !username) return;
            try {
                const pass = prompt('Пароль для защиты бокса (обязателен — в боксе приватные ключи). Пусто = без пароля:', '');
                if (pass === null) return;
                let box = E2EE.loadKeyBoxLocal && E2EE.loadKeyBoxLocal(username);
                if (!box) {
                    // Генерируем локальную ephemeral-пару: бокс сможет открыть только это же
                    // устройство по файлу (материал сохраняется в localStorage).
                    const material = await E2EE.beginKeyTransfer(username);
                    box = await E2EE.prepareKeyBox(username, material.ephemeral_public_key);
                }
                if (pass) {
                    const wrapped = await E2EE.exportIdentity(username, pass);
                    const blob = new Blob([JSON.stringify(wrapped, null, 2)], { type: 'application/json' });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = `nextalk-keys-${username}-${Date.now()}.json`;
                    a.click();
                    URL.revokeObjectURL(url);
                    showToast('✅ Резервная копия ключей скачана (зашифрована паролем)', 'success');
                } else {
                    const blob = new Blob([JSON.stringify(box, null, 2)], { type: 'application/json' });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = `nextalk-keybox-${username}-${Date.now()}.json`;
                    a.click();
                    URL.revokeObjectURL(url);
                    E2EE.saveKeyBoxLocal(username, box);
                    showToast('📦 Бокс ключей скачан. Откройте его на новом устройстве: Настройки → «Импорт из файла бокса»', 'success');
                }
            } catch (e) {
                showToast('❌ Ошибка: ' + e.message, 'error');
            }
        });
    }

    // Импорт бокса на этом же устройстве (например, другой браузер профиля)
    const importBoxBtn = document.getElementById('importKeyBoxFileBtn');
    const importBoxFile = document.getElementById('importKeyBoxFile');
    if (importBoxBtn && importBoxFile) {
        importBoxBtn.addEventListener('click', () => importBoxFile.click());
        importBoxFile.addEventListener('change', async e => {
            const file = e.target.files[0];
            if (!file) return;
            try {
                const json = JSON.parse(await file.text());
                if (json.schema === 'nextalk-e2e-keys-v1') {
                    const pass = json.encrypted ? prompt('Файл защищён паролем. Введите пароль:') : '';
                    if (json.encrypted && pass === null) { importBoxFile.value = ''; return; }
                    const res = await E2EE.importIdentity(json, pass || '');
                    await fetch('api/sync_key.php', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ public_key: res.public_key, force: true })
                    }).catch(() => {});
                    showToast('✅ Ключи восстановлены из резервной копии', 'success');
                } else {
                    const res = await E2EE.acceptKeyBox(json, username);
                    showToast(`✅ Ключи импортированы (отпечаток ${res.fingerprint})`, 'success');
                }
                refreshKeysStatus();
                refreshDeviceAccounts();
            } catch (err) {
                showToast('❌ Ошибка импорта бокса: ' + err.message, 'error');
            } finally {
                importBoxFile.value = '';
            }
        });
    }

    // Clear cache
    const clearBtn = document.getElementById('clearCacheBtn');
    if (clearBtn) {
        clearBtn.addEventListener('click', () => {
            if (!confirm('Очистить весь кэш NexTalk?')) return;
            ['nt-theme', 'nt-node', 'nt-jwt', 'nt-jwt-exp', 'nt-notif', 'nt-sound', 'nt-preview'].forEach(k => localStorage.removeItem(k));
            showToast('✅ Кэш очищен', 'success');
        });
    }
});
