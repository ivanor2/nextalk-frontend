<?php
/**
 * NexTalk Messenger — Forgot Password Proxy API
 */
require_once __DIR__ . '/../src/Bootstrap.php';

header('Content-Type: application/json; charset=utf-8');

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    Helpers::json(['ok' => false, 'error' => 'Метод не поддерживается'], 405);
}

$input = json_decode(file_get_contents('php://input'), true) ?? $_POST;
$email = trim($input['email'] ?? '');

if (!$email || !filter_var($email, FILTER_VALIDATE_EMAIL)) {
    Helpers::json(['ok' => false, 'error' => 'Введите корректный e-mail'], 400);
}

$response = callAuthApi('POST', '/auth/forgot-password', ['email' => $email], false, 15);

if (isset($response['ok']) && $response['ok']) {
    $out = [
        'ok' => true,
        'message' => $response['message'] ?? 'Если аккаунт с таким e-mail существует, инструкции отправлены.'
    ];
    if (!empty($response['dev_reset_url'])) {
        $out['dev_reset_url'] = $response['dev_reset_url'];
    }
    Helpers::json($out);
} else {
    $err = $response['error'] ?? 'Не удалось обработать запрос. Проверьте подключение к серверу авторизации.';
    Helpers::json(['ok' => false, 'error' => $err], 400);
}
