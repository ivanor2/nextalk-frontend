<?php
require_once __DIR__ . '/src/Bootstrap.php';

if (isset($_SESSION['user_id'])) {
    header('Location: index.php');
    exit;
}

$token = trim($_GET['token'] ?? $_POST['token'] ?? '');
$error = '';
$success = '';

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    $password = $_POST['password'] ?? '';
    $confirm = $_POST['confirm_password'] ?? '';

    if (!$token) {
        $error = 'Отсутствует токен восстановления. Перейдите по ссылке из письма заново.';
    } elseif (strlen($password) < 10) {
        $error = 'Новый пароль должен содержать минимум 10 символов';
    } elseif (!preg_match('/[a-zA-Z]/', $password) || !preg_match('/[0-9]/', $password)) {
        $error = 'Пароль должен содержать латинские буквы и цифры';
    } elseif ($password !== $confirm) {
        $error = 'Пароли не совпадают';
    } else {
        $resp = callAuthApi('POST', '/auth/reset-password', [
            'token' => $token,
            'new_password' => $password,
        ]);

        if (!empty($resp['ok'])) {
            $success = $resp['message'] ?? 'Пароль успешно изменен! Теперь вы можете войти.';
        } else {
            $error = $resp['error'] ?? 'Ссылка недействительна или срок её действия истёк.';
        }
    }
} elseif (!$token) {
    $error = 'Неверная ссылка восстановления: отсутствует токен.';
}

$pageTitle = 'NexTalk — Сброс пароля';
$metaDescription = 'Задайте новый пароль для аккаунта NexTalk';
$bodyClass = 'auth-body';
require __DIR__ . '/templates/partials/head.php';
?>
<div class="auth-card">
    <div class="auth-logo">
        <div class="logo-icon">💬</div>
        <div class="logo-text">Nex<em>Talk</em></div>
    </div>

    <h2>Новый пароль</h2>
    <p class="auth-subtitle">Задайте надежный пароль для входа в аккаунт</p>

    <?php if ($error): ?>
        <div class="alert alert-error">⚠️ <?= htmlspecialchars($error) ?></div>
    <?php endif; ?>

    <?php if ($success): ?>
        <div class="alert alert-success">✅ <?= htmlspecialchars($success) ?></div>
        <a href="login.php" class="btn-submit" style="display:block;text-align:center;text-decoration:none;">Перейти ко входу</a>
    <?php elseif ($token): ?>
        <form method="POST" id="resetForm">
            <input type="hidden" name="token" value="<?= htmlspecialchars($token) ?>">

            <div class="field">
                <label for="password">Новый пароль</label>
                <div class="password-wrap">
                    <input type="password" id="password" name="password" required minlength="10"
                        placeholder="Минимум 10 символов" autocomplete="new-password">
                    <button type="button" class="password-toggle" tabindex="-1">👁</button>
                </div>
                <div class="strength-bar"><div class="strength-fill" id="strengthFill"></div></div>
                <div class="strength-label" id="strengthLabel"></div>
                <div class="field-hint">Минимум 10 символов, буквы и цифры</div>
            </div>

            <div class="field">
                <label for="confirm_password">Повторите пароль</label>
                <div class="password-wrap">
                    <input type="password" id="confirm_password" name="confirm_password" required minlength="10"
                        placeholder="Повторите новый пароль" autocomplete="new-password">
                    <button type="button" class="password-toggle" tabindex="-1">👁</button>
                </div>
            </div>

            <button type="submit" class="btn-submit">Сохранить пароль</button>
        </form>
    <?php endif; ?>

    <div class="auth-switch">
        <a href="login.php">← Вернуться ко входу</a>
    </div>
</div>

<script src="assets/js/app.js?v=<?= filemtime(__DIR__ . '/assets/js/app.js') ?>"></script>
<script src="assets/js/auth.js?v=<?= filemtime(__DIR__ . '/assets/js/auth.js') ?>"></script>
</body>
</html>
