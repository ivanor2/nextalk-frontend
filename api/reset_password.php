<?php
/**
 * NexTalk Messenger — Reset Password Proxy API
 */
require_once __DIR__ . '/../src/Bootstrap.php';

header('Content-Type: application/json; charset=utf-8');

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    Helpers::json(['ok' => false, 'error' => 'Метод не поддерживается'], 405);
}

$input = json_decode(file_get_contents('php://input'), true) ?? $_POST;
$token = trim($input['token'] ?? '');
$newPassword = $input['new_password'] ?? '';

if (!$token) {
    Helpers::json(['ok' => false, 'error' => 'Отсутствует токен сброса'], 400);
}
if (strlen($newPassword) < 10) {
    Helpers::json(['ok' => false, 'error' => 'Новый пароль: минимум 10 символов'], 400);
}

$response = callAuthApi('POST', '/auth/reset-password', [
    'token' => $token,
    'new_password' => $newPassword,
]);

if (isset($response['ok']) && $response['ok']) {
    Helpers::json([
        'ok' => true,
        'message' => $response['message'] ?? 'Пароль успешно изменен.'
    ]);
} else {
    $err = $response['error'] ?? 'Не удалось сбросить пароль';
    Helpers::json(['ok' => false, 'error' => $err], 400);
}
