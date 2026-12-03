<?php
/**
 * NexTalk Messenger — Application Bootstrap
 */

if (session_status() === PHP_SESSION_NONE) {
    ini_set('session.use_strict_mode', '1');
    $isSecure = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off')
        || (!empty($_SERVER['HTTP_X_FORWARDED_PROTO']) && $_SERVER['HTTP_X_FORWARDED_PROTO'] === 'https');

    session_set_cookie_params([
        'lifetime' => 0,
        'path'     => '/',
        'domain'   => '',
        'secure'   => $isSecure,
        'httponly' => true,
        'samesite' => 'Lax'
    ]);
    session_start();
}

if (empty($_SESSION['csrf_token'])) {
    $_SESSION['csrf_token'] = bin2hex(random_bytes(32));
}

require_once __DIR__ . '/Config.php';
require_once __DIR__ . '/ApiClient.php';
require_once __DIR__ . '/Auth.php';
require_once __DIR__ . '/Helpers.php';
require_once __DIR__ . '/LocalStore.php';

// ── Backward-Compatibility Procedural Functions ───────────

function callNodeApi(string $method, string $endpoint, ?array $data = null): array {
    return ApiClient::callNode($method, $endpoint, $data);
}

function callAuthApi(string $method, string $endpoint, ?array $data = null, bool $useToken = false, int $timeout = 5): array {
    return ApiClient::callAuth($method, $endpoint, $data, $useToken, $timeout);
}

function callAuthApiUpload(string $endpoint, array $files, bool $useToken = true): array {
    return ApiClient::callAuthUpload($endpoint, $files, $useToken);
}

function requireLogin(): void {
    Auth::requireLogin();
}

function requireGuest(): void {
    Auth::requireGuest();
}
