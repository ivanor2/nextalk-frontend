<?php
/**
 * NexTalk Messenger — передача E2EE-ключей на новое устройство (по кнопке)
 *
 * Схема (приватные ключи в открытом виде никогда не покидают устройства):
 *   1. Новое устройство (уже авторизовано по логину/паролю, но без ключей)
 *      вызывает ?action=create — генерируется одноразовая ECDH-пара, её публичная
 *      часть и токен сохраняются в ephemeral-хранилище auth-сервера
 *      (POST /key-transfer/create). Запрос живёт 15 минут.
 *   2. Авторизованное устройство получает список запросов (?action=list) и по
 *      кнопке «Передать ключи» шифрует identity + ratchet-состояния на общем
 *      секрете ECDH (клиентский код assets/js/crypto.js → prepareKeyBox) и
 *      загружает зашифрованный бокс сюда (?action=upload → PUT /key-transfer/upload).
 *   3. Новое устройство скачивает бокс (?action=get&token=...), расшифровывает
 *      своей ephemeral-парой (acceptKeyBox) и запрашивает удаление (?action=delete).
 *
 * Если у вашего nextalk-auth ещё нет эндпоинтов /key-transfer/*, используется
 * резервный вариант — локальное SQLite-хранилище этого фронтенда (data/keytransfer.db):
 * оно работает как для локального развёртывания, так и через общий туннель,
 * где оба устройства обращаются к одному экземпляру фронтенда.
 */
require_once __DIR__ . '/../src/Bootstrap.php';

header('Content-Type: application/json; charset=utf-8');

if (!Auth::check()) {
    Helpers::json(['ok' => false, 'error' => 'Не авторизован'], 401);
}

$userId = (int) Auth::userId();
$username = (string) Auth::username();
$action = $_GET['action'] ?? '';

// ── Резервное локальное хранилище (если auth-сервер не поддерживает эндпоинт) ──

function ktDb(): ?PDO
{
    static $pdo = null;
    if ($pdo !== null) return $pdo;
    try {
        $dataDir = dirname(__DIR__) . '/data';
        if (!is_dir($dataDir)) @mkdir($dataDir, 0777, true);
        $pdo = new PDO('sqlite:' . $dataDir . '/keytransfer.db');
        $pdo->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
        $pdo->exec("
            CREATE TABLE IF NOT EXISTS key_transfer_requests (
                token TEXT PRIMARY KEY,
                user_id INTEGER NOT NULL,
                username TEXT NOT NULL,
                eph_pub TEXT NOT NULL,
                box_json TEXT,
                created_at INTEGER NOT NULL,
                expires_at INTEGER NOT NULL
            );
            DELETE FROM key_transfer_requests WHERE expires_at < strftime('%s','now');
        ");
    } catch (Throwable $e) {
        error_log('key_transfer db error: ' . $e->getMessage());
        return null;
    }
    return $pdo;
}

function ktProxy(string $method, string $endpoint, ?array $data = null): array
{
    // Пробуем auth-сервер; при отсутствии поддержки возвращаем ['ok'=>false,'unsupported'=>true]
    $resp = callAuthApi($method, $endpoint, $data, true, 6);
    $isUnsupported = empty($resp)
        || (!empty($resp['unsupported']))
        || (isset($resp['error']) && stripos((string)$resp['error'], 'not found') !== false)
        || (isset($resp['error']) && strpos((string)$resp['error'], '<!DOCTYPE') !== false)
        || (isset($resp['error']) && strpos((string)$resp['error'], '404') !== false)
        || (!isset($resp['ok']) && isset($resp['error']) && stripos((string)$resp['error'], 'route') !== false);
    if ($isUnsupported) {
        return ['ok' => false, 'unsupported' => true];
    }
    return $resp;
}

$input = json_decode(file_get_contents('php://input'), true) ?: [];

switch ($action) {

    // ── Новое устройство: создать запрос на получение ключей ──
    case 'create':
        $ephPub = trim($input['ephemeral_public_key'] ?? '');
        if (!preg_match('/^[A-Za-z0-9+\/=]{80,120}$/', $ephPub)) {
            Helpers::json(['ok' => false, 'error' => 'Некорректный одноразовый ключ'], 400);
        }
        $token = bin2hex(random_bytes(16));
        $ttl = 900; // 15 минут

        $proxy = ktProxy('POST', '/key-transfer/create', [
            'token' => $token,
            'ephemeral_public_key' => $ephPub,
            'ttl' => $ttl,
        ]);
        if (!empty($proxy['ok'])) {
            Helpers::json(['ok' => true, 'token' => $token, 'expires_in' => $ttl, 'storage' => 'auth']);
        }

        $db = ktDb();
        if (!$db) Helpers::json(['ok' => false, 'error' => 'Хранилище передачи ключей недоступно'], 500);
        $stmt = $db->prepare("INSERT INTO key_transfer_requests (token, user_id, username, eph_pub, created_at, expires_at)
                              VALUES (:t, :uid, :un, :eph, strftime('%s','now'), strftime('%s','now') + :ttl)");
        $stmt->execute([':t' => $token, ':uid' => $userId, ':un' => $username, ':eph' => $ephPub, ':ttl' => $ttl]);
        Helpers::json(['ok' => true, 'token' => $token, 'expires_in' => $ttl, 'storage' => 'local']);

    // ── Авторизованное устройство: список ожидающих запросов этого аккаунта ──
    case 'list':
        $proxy = ktProxy('GET', '/key-transfer/list');
        if (!empty($proxy['ok'])) {
            Helpers::json(['ok' => true, 'requests' => $proxy['requests'] ?? []]);
        }

        $db = ktDb();
        if (!$db) Helpers::json(['ok' => true, 'requests' => []]);
        $stmt = $db->prepare("SELECT token, eph_pub, box_json IS NOT NULL AS has_box,
                                     created_at, expires_at
                              FROM key_transfer_requests
                              WHERE user_id = :uid AND expires_at > strftime('%s','now')
                              ORDER BY created_at DESC LIMIT 10");
        $stmt->execute([':uid' => $userId]);
        $rows = $stmt->fetchAll() ?: [];
        $out = [];
        foreach ($rows as $r) {
            $out[] = [
                'token' => $r['token'],
                'ephemeral_public_key' => $r['eph_pub'],
                'has_box' => (bool) $r['has_box'],
                'created_at' => date('c', (int) $r['created_at']),
                'expires_at' => date('c', (int) $r['expires_at']),
            ];
        }
        Helpers::json(['ok' => true, 'requests' => $out]);

    // ── Авторизованное устройство: загрузить зашифрованный бокс ──
    case 'upload':
        $token = preg_replace('/[^a-f0-9]/', '', $_GET['token'] ?? $input['token'] ?? '');
        $box = $input['box'] ?? null;
        if (!$token || !is_array($box) || ($box['schema'] ?? '') !== 'nextalk-keybox-v1') {
            Helpers::json(['ok' => false, 'error' => 'Некорректный запрос загрузки бокса'], 400);
        }
        $boxJson = json_encode($box, JSON_UNESCAPED_UNICODE);
        if (strlen($boxJson) > 512 * 1024) {
            Helpers::json(['ok' => false, 'error' => 'Бокс слишком большой'], 413);
        }

        $proxy = ktProxy('PUT', "/key-transfer/upload", ['token' => $token, 'box' => $box]);
        if (!empty($proxy['ok'])) {
            Helpers::json(['ok' => true, 'status' => 'uploaded']);
        }

        $db = ktDb();
        if (!$db) Helpers::json(['ok' => false, 'error' => 'Хранилище недоступно'], 500);
        $stmt = $db->prepare("UPDATE key_transfer_requests SET box_json = :box
                              WHERE token = :t AND user_id = :uid AND expires_at > strftime('%s','now')");
        $stmt->execute([':box' => $boxJson, ':t' => $token, ':uid' => $userId]);
        if ($stmt->rowCount() === 0) {
            Helpers::json(['ok' => false, 'error' => 'Запрос на передачу не найден или истёк'], 404);
        }
        Helpers::json(['ok' => true, 'status' => 'uploaded']);

    // ── Новое устройство: получить свой бокс ──
    case 'get':
        $token = preg_replace('/[^a-f0-9]/', '', $_GET['token'] ?? '');
        if (!$token) Helpers::json(['ok' => false, 'error' => 'Не указан токен'], 400);

        $proxy = ktProxy('GET', "/key-transfer/get?token=" . urlencode($token));
        if (!empty($proxy['ok'])) {
            Helpers::json([
                'ok' => true,
                'ready' => !empty($proxy['box']),
                'box' => $proxy['box'] ?? null,
                'expires_at' => $proxy['expires_at'] ?? null,
            ]);
        }

        $db = ktDb();
        if (!$db) Helpers::json(['ok' => false, 'error' => 'Хранилище недоступно'], 500);
        $stmt = $db->prepare("SELECT box_json, expires_at FROM key_transfer_requests
                              WHERE token = :t AND user_id = :uid");
        $stmt->execute([':t' => $token, ':uid' => $userId]);
        $row = $stmt->fetch();
        if (!$row) Helpers::json(['ok' => false, 'error' => 'Запрос не найден или истёк'], 404);
        if ((int) $row['expires_at'] < time()) {
            $db->prepare("DELETE FROM key_transfer_requests WHERE token = :t")->execute([':t' => $token]);
            Helpers::json(['ok' => false, 'error' => 'Время передачи истекло — начните заново'], 410);
        }
        Helpers::json([
            'ok' => true,
            'ready' => !empty($row['box_json']),
            'box' => $row['box_json'] ? json_decode($row['box_json'], true) : null,
            'expires_at' => date('c', (int) $row['expires_at']),
        ]);

    // ── Новое устройство: удалить бокс после получения ──
    case 'delete':
        $token = preg_replace('/[^a-f0-9]/', '', $_GET['token'] ?? $input['token'] ?? '');
        if (!$token) Helpers::json(['ok' => false, 'error' => 'Не указан токен'], 400);

        ktProxy('DELETE', "/key-transfer/delete?token=" . urlencode($token));

        $db = ktDb();
        if ($db) {
            $stmt = $db->prepare("DELETE FROM key_transfer_requests WHERE token = :t AND user_id = :uid");
            $stmt->execute([':t' => $token, ':uid' => $userId]);
        }
        Helpers::json(['ok' => true, 'status' => 'deleted']);

    default:
        Helpers::json(['ok' => false, 'error' => 'Неизвестное действие'], 400);
}
