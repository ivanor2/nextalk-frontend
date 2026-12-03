<?php
/**
 * NexTalk Messenger — Environment & Configuration Loader
 */

// Load .env file if available
$envFile = dirname(__DIR__) . '/.env';
if (file_exists($envFile)) {
    $lines = file($envFile, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES);
    foreach ($lines as $line) {
        $line = trim($line);
        if ($line === '' || strpos($line, '#') === 0)
            continue;
        list($key, $val) = explode('=', $line, 2) + [null, null];
        if ($key && $val !== null) {
            $k = trim($key);
            $v = trim($val);
            if (getenv($k) === false) {
                putenv("$k=$v");
                $_ENV[$k] = $v;
            }
        }
    }
}


// Service URLs
$isDocker = file_exists('/.dockerenv') || getenv('IS_DOCKER') !== false || getenv('DOCKER_CONTAINER') !== false;

$nodeApiUrl = getenv('NODE_API_URL') ?: 'http://localhost:3001';
$authApiUrl = getenv('AUTH_API_URL') ?: 'http://nextalk-auth';

if ($isDocker) {
    if (str_contains($nodeApiUrl, '127.0.0.1') || str_contains($nodeApiUrl, 'localhost') || str_contains($nodeApiUrl, 'host.docker.internal')) {
        $nodeApiUrl = 'http://nextalk-node:3001';
    }
    if (str_contains($authApiUrl, '127.0.0.1') || str_contains($authApiUrl, 'localhost') || str_contains($authApiUrl, 'host.docker.internal')) {
        $authApiUrl = 'http://nextalk-auth';
    }
}

if (!defined('NODE_API_URL'))
define('NODE_API_URL', $nodeApiUrl);
if (!defined('AUTH_API_URL'))
define('AUTH_API_URL', $authApiUrl);
if (!defined('APP_URL'))
    define('APP_URL', getenv('APP_URL') ?: 'http://messenger');

// Smart WebSocket URL resolution (detects HTTPS / LocalTunnel automatically)
$isTunnel = (isset($_SERVER['HTTP_HOST']) && str_ends_with($_SERVER['HTTP_HOST'], '.loca.lt'))
    || (getenv('API_MODE') === 'tunnel');

$isHttps = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off')
    || (!empty($_SERVER['HTTP_X_FORWARDED_PROTO']) && $_SERVER['HTTP_X_FORWARDED_PROTO'] === 'https');

$hostHeader = $_SERVER['HTTP_HOST'] ?? '';
$hostOnly = preg_replace('/:\d+$/', '', $hostHeader);
$isLocalDomain = in_array($hostOnly, ['', 'localhost', '127.0.0.1', 'nextalk-frontend'], true);

$tunnelWs = getenv('TUNNEL_WS_URL') ?: 'wss://nextalk-dev.loca.lt';
$defaultWsHost = $isLocalDomain ? ($isHttps ? 'localhost' : '127.0.0.1') : $hostOnly;
$localWs = getenv('WS_NODE_URL') ?: (($isHttps ? 'wss://' : 'ws://') . $defaultWsHost . ':3001');

if (!defined('WS_NODE_URL')) {
    define('WS_NODE_URL', $isTunnel ? $tunnelWs : $localWs);
}
