<?php
require_once __DIR__ . '/../src/Bootstrap.php';
Auth::requireLogin();

header('Content-Type: application/json; charset=utf-8');

if ($_SERVER['REQUEST_METHOD'] !== 'POST' || empty($_FILES['file'])) {
    Helpers::json(['ok' => false, 'error' => 'Файл не передан'], 400);
}

$file = $_FILES['file'];

if ($file['error'] !== UPLOAD_ERR_OK) {
    Helpers::json(['ok' => false, 'error' => 'Ошибка загрузки файла (код: ' . $file['error'] . ')'], 400);
}

// 10 MB limit per TZ section 4.4 and 6.4
$maxBytes = 10 * 1024 * 1024;
if ($file['size'] > $maxBytes) {
    Helpers::json(['ok' => false, 'error' => 'Размер файла превышает лимит 10 МБ'], 400);
}

$uploadDir = dirname(__DIR__) . '/uploads/attachments';
if (!is_dir($uploadDir)) {
    mkdir($uploadDir, 0755, true);
}

$origName = basename($file['name']);

// Запрет системных, скрытых и конфигурационных файлов
if (str_starts_with($origName, '.') || preg_match('/(htaccess|htpasswd|user\.ini)/i', $origName)) {
    Helpers::json(['ok' => false, 'error' => 'Недопустимое имя файла'], 400);
}

$rawExt = strtolower(pathinfo($origName, PATHINFO_EXTENSION));

// Запрет исполняемых файлов и веб-скриптов
if (preg_match('/^(php[0-9]*|phtml|phar|phps|pht|cgi|pl|py|sh|bash|exe|bat|cmd|com|vbs|msi|jar|jsp|asp|aspx)$/i', $rawExt)) {
    Helpers::json(['ok' => false, 'error' => 'Исполняемые файлы и скрипты запрещены'], 400);
}

// Разрешаем расширение только из латиницы и цифр (1-10 символов)
$cleanExt = preg_match('/^[a-z0-9]{1,10}$/i', $rawExt) ? $rawExt : '';

$cleanName = preg_replace('/[^a-zA-Z0-9_\.-]/', '_', $origName);
$newFilename = 'att_' . bin2hex(random_bytes(8)) . '_' . time() . ($cleanExt ? '.' . $cleanExt : '');
$targetPath = $uploadDir . '/' . $newFilename;

if (move_uploaded_file($file['tmp_name'], $targetPath)) {
    $finfo = finfo_open(FILEINFO_MIME_TYPE);
    $mime = finfo_file($finfo, $targetPath);
    finfo_close($finfo);

    // Только безопасные растровые изображения отображаются inline (SVG исключён для предотвращения XSS)
    $safeImageExts = ['jpg', 'jpeg', 'png', 'gif', 'webp'];
    $safeImageMimes = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
    $isImage = in_array($cleanExt, $safeImageExts, true) && in_array($mime, $safeImageMimes, true);

    Helpers::json([
        'ok' => true,
        'attachment' => [
            'filename' => $origName,
            'url'      => 'uploads/attachments/' . $newFilename,
            'size'     => $file['size'],
            'mime'     => $mime,
            'is_image' => $isImage
        ]
    ]);
} else {
    Helpers::json(['ok' => false, 'error' => 'Не удалось сохранить файл на сервере'], 500);
}
