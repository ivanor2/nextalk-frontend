<?php
/**
 * NexTalk Messenger — Avatar Delivery & Proxy
 * Safely serves avatar images across localhost, LAN, and tunnels
 */
require_once __DIR__ . '/../src/Bootstrap.php';

$path = trim($_GET['path'] ?? '');
if (empty($path)) {
    http_response_code(404);
    exit('Avatar not specified');
}

// Security: Prevent directory traversal - only allow clean basename
$filename = basename($path);
$ext = strtolower(pathinfo($filename, PATHINFO_EXTENSION));
$allowedExts = [
    'jpg'  => 'image/jpeg',
    'jpeg' => 'image/jpeg',
    'png'  => 'image/png',
    'gif'  => 'image/gif',
    'webp' => 'image/webp'
];

if (!isset($allowedExts[$ext]) || !preg_match('/^[a-zA-Z0-9_\.-]+$/', $filename)) {
    http_response_code(400);
    exit('Invalid file type or filename');
}

$mime = $allowedExts[$ext];

// 1. Check local frontend uploads
$uploadDir = dirname(__DIR__) . '/uploads/avatars';
$localFrontendPath = $uploadDir . '/' . $filename;
if (file_exists($localFrontendPath)) {
    header("Content-Type: $mime");
    header("X-Content-Type-Options: nosniff");
    header("Cache-Control: public, max-age=86400");
    header("Content-Length: " . filesize($localFrontendPath));
    readfile($localFrontendPath);
    exit;
}

// 2. Check local sibling nextalk-auth uploads directory (if local disk deployment)
$siblingAuthPath = dirname(dirname(__DIR__)) . '/nextalk-auth/uploads/avatars/' . $filename;
if (file_exists($siblingAuthPath)) {
    if (!is_dir($uploadDir)) {
        @mkdir($uploadDir, 0755, true);
    }
    @copy($siblingAuthPath, $localFrontendPath);

    header("Content-Type: $mime");
    header("X-Content-Type-Options: nosniff");
    header("Cache-Control: public, max-age=86400");
    header("Content-Length: " . filesize($siblingAuthPath));
    readfile($siblingAuthPath);
    exit;
}

// 3. Fallback: fetch strictly by filename from AUTH_API_URL (avoiding path traversal/SSRF)
$authBase = rtrim(AUTH_API_URL, '/');
$remoteUrl = $authBase . '/uploads/avatars/' . rawurlencode($filename);

$context = stream_context_create([
    'http' => [
        'timeout'       => 5,
        'ignore_errors' => true
    ]
]);
$content = @file_get_contents($remoteUrl, false, $context);

if ($content !== false && !empty($content)) {
    if (!is_dir($uploadDir)) {
        @mkdir($uploadDir, 0755, true);
    }
    @file_put_contents($localFrontendPath, $content);

    header("Content-Type: $mime");
    header("X-Content-Type-Options: nosniff");
    header("Cache-Control: public, max-age=86400");
    header("Content-Length: " . strlen($content));
    echo $content;
    exit;
}

http_response_code(404);
exit('Avatar not found');
