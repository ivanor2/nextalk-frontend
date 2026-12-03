<?php
require_once __DIR__ . '/../src/Bootstrap.php';
header('Content-Type: application/json; charset=utf-8');

if (!Auth::check()) {
    Helpers::json([]);
}

$q = ltrim(trim($_GET['q'] ?? ''), '@');
if (mb_strlen($q) < 1) {
    Helpers::json([]);
}

$endpoint = '/users/search?q=' . urlencode($q) . '&limit=10';
$response = ApiClient::callNode('GET', $endpoint);

// Fallback напрямую на auth-сервер, если узел недоступен или вернул ошибку прокси
if (!isset($response['ok']) || !$response['ok']) {
    $response = ApiClient::callAuth('GET', $endpoint, null, true);
}

if (isset($response['ok']) && $response['ok']) {
    $myId = (int)Auth::userId();
    $users = array_values(array_filter($response['users'] ?? [], fn($u) => (int)($u['id'] ?? 0) !== $myId));
    Helpers::json($users);
} else {
    Helpers::json([]);
}
