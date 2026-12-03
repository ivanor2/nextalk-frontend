<?php
require_once __DIR__ . '/src/Bootstrap.php';
requireLogin();

$userId = $_SESSION['user_id'];
$username = $_SESSION['username'];
$chatId = (int) ($_GET['id'] ?? 0);

// Проверка доступа к чату (с поддержкой локального кэша LocalStore)
$isNodeOffline = false;
$chatResponse = callNodeApi('GET', "/chats/$chatId");
if (isset($chatResponse['ok']) && $chatResponse['ok']) {
  $chat = $chatResponse['chat'];
} else {
  $cachedChat = LocalStore::getChat($chatId, $userId);
  if ($cachedChat) {
    $chat = $cachedChat;
    $isNodeOffline = true;
  } else {
    die('У вас нет доступа к этому чату или он не существует. <a href="index.php">Назад к чатам</a>');
  }
}
$isGroup = ($chat['type'] ?? 'private') === 'group';

// Отметить сообщения чата как прочитанные (только если узел на связи)
if (!$isNodeOffline) {
  callNodeApi('POST', "/chats/$chatId/read");
}

// POST: сохранить сообщение в БД (вызывается из JS)
if ($_SERVER['REQUEST_METHOD'] === 'POST' && !empty($_POST['message'])) {
  $content = trim($_POST['message']);
  if (mb_strlen($content) > 0 && mb_strlen($content) <= 20000) {
    $res = callNodeApi('POST', '/messages', [
      'chat_id' => $chatId,
      'content' => $content
    ]);

    if (!empty($_SERVER['HTTP_X_REQUESTED_WITH'])) {
      header('Content-Type: application/json');
      if (isset($res['ok']) && $res['ok']) {
        $msgId = (int)$res['id'];
        $timestamp = $res['timestamp'] ?? date('Y-m-d H:i:s');
        LocalStore::saveMessage($chatId, [
          'id' => $msgId,
          'sender_id' => $userId,
          'username' => $username,
          'content' => $content,
          'created_at' => $timestamp
        ]);
        echo json_encode(['ok' => true, 'id' => $msgId, 'timestamp' => $timestamp]);
      } else {
        echo json_encode(['ok' => false, 'error' => $res['error'] ?? 'Узел офлайн']);
      }
      exit;
    }
  }
  header("Location: chat.php?id=$chatId");
  exit;
}

// Имя и ID собеседника, загрузка профиля
$companionName = 'Чат';
$companionUsername = '';
$companionId = null;
$companionUser = null;
$companionAvatarUrl = null;
$companionBio = '';
$companionPublicKey = null;

if (!$isGroup) {
  $companionId = $chat['companion_id'] ?? null;
  $companionName = $chat['companion_name'] ?: 'Чат';
  $companionUsername = $chat['companion_username'] ?? $companionName;
  $companionAvatarUrl = $chat['companion_avatar_url'] ?? null;
  $companionBio = $chat['companion_bio'] ?? '';
  $companionPublicKey = $chat['companion_public_key'] ?? null;

  if ($companionId && !$isNodeOffline) {
    $userResp = callAuthApi('GET', "/users/$companionId", null, true);
    if (!empty($userResp['ok']) && !empty($userResp['user'])) {
      $companionUser = $userResp['user'];
      $companionUsername = $companionUser['username'] ?? $companionName;
      $companionName = $companionUser['display_name'] ?: $companionUsername;
      $companionAvatarUrl = Helpers::avatarUrl($companionUser['avatar_path'] ?? null);
      $companionBio = trim($companionUser['status_text'] ?? '');
      $companionPublicKey = $companionUser['public_key'] ?? null;
    }
  }
} else {
  $companionName = $chat['name'] ?: 'Групповой чат';
}

$rawMembers = $chat['members'] ?? [];
$members = [];
if ($isGroup && !empty($rawMembers)) {
  foreach ($rawMembers as $mem) {
    $mid = (int) $mem['user_id'];
    $mUname = $mem['username'] ?: '';
    $mDisp = $mem['display_name'] ?? $mUname;
    $mAvatar = $mem['avatar_path'] ?? null;
    $mBio = $mem['status_text'] ?? '';
    $mPubKey = $mem['public_key'] ?? null;

    if (!$isNodeOffline) {
      $mResp = callAuthApi('GET', "/users/$mid", null, true);
      if (!empty($mResp['ok']) && !empty($mResp['user'])) {
        $u = $mResp['user'];
        $mUname = $u['username'];
        $mDisp = $u['display_name'] ?: $mUname;
        $mAvatar = $u['avatar_path'] ?? null;
        $mBio = trim($u['status_text'] ?? '');
        $mPubKey = $u['public_key'] ?? null;
      }
    }

    $members[] = [
      'user_id' => $mid,
      'username' => $mUname,
      'display_name' => $mDisp,
      'avatar_path' => $mAvatar,
      'avatar_url' => Helpers::avatarUrl($mAvatar),
      'status_text' => $mBio,
      'public_key' => $mPubKey
    ];
  }
} else {
  $members = $rawMembers;
}

// Сохраняем свежие детали чата в LocalStore
LocalStore::saveChat($userId, array_merge($chat, [
  'companion_id' => $companionId,
  'companion_name' => $companionName,
  'companion_username' => $companionUsername,
  'companion_avatar_url' => $companionAvatarUrl,
  'companion_bio' => $companionBio,
  'companion_public_key' => $companionPublicKey,
  'members' => $members
]));

// Начальные сообщения (с fallback на LocalStore)
$messages = [];
if (!$isNodeOffline) {
  $msgResponse = callNodeApi('GET', "/messages?chat_id=$chatId&limit=100");
  if (isset($msgResponse['ok']) && $msgResponse['ok']) {
    $messages = $msgResponse['messages'] ?? [];
    LocalStore::saveMessages($chatId, $messages);
  } else {
    $messages = LocalStore::getMessages($chatId);
    $isNodeOffline = true;
  }
} else {
  $messages = LocalStore::getMessages($chatId);
}

$lastMessageId = !empty($messages) ? (int) end($messages)['id'] : 0;
$companionInit = mb_strtoupper(mb_substr($companionName, 0, 1));
$defaultNode = defined('WS_NODE_URL') ? WS_NODE_URL : 'ws://127.0.0.1:3001';

// Число непрочитанных в других диалогах
$otherChatsResp = callNodeApi('GET', '/chats');
$otherUnread = 0;
if (isset($otherChatsResp['ok']) && $otherChatsResp['ok']) {
  foreach ($otherChatsResp['chats'] ?? [] as $c) {
    if ((int) $c['id'] !== $chatId) {
      $otherUnread += (int) ($c['unread_count'] ?? 0);
    }
  }
}

$pageTitle = 'NexTalk — ' . $companionName;
$metaDescription = 'Безопасный E2E-чат в NexTalk';
require __DIR__ . '/templates/partials/head.php';
?>
<div class="app" id="app">

  <!-- SIDEBAR -->
  <aside class="sidebar" id="sidebar">
    <div class="sidebar-top">
      <div class="sidebar-user">
        <a href="index.php" class="icon-btn fs-20 text-decoration-none" title="К чатам (Esc)">←</a>
        <div class="sidebar-user-info">
          <div class="sidebar-username"><?= htmlspecialchars($_SESSION['display_name'] ?? $username) ?></div>
          <div class="sidebar-tag">@<?= htmlspecialchars($username) ?></div>
        </div>
        <button class="icon-btn" id="themeToggleApp" title="Тема">🌙</button>
        <a href="settings.php" class="icon-btn text-decoration-none" title="Настройки">⚙️</a>
        <button type="button" class="icon-btn mobile-only-btn" data-close-sidebar title="Закрыть меню">✕</button>
      </div>

      <div class="search-box mt-12" id="searchBox">
        <span class="search-icon">🔍</span>
        <input type="text" id="userSearch" placeholder="Поиск (Ctrl+K)..." autocomplete="off">
        <div class="search-dropdown" id="searchDropdown"></div>
      </div>
    </div>

    <div class="chat-list" id="chatList">
      <div class="chat-list-label">Текущий чат</div>
      <div class="chat-item active">
        <div class="avatar"><?= $companionInit ?></div>
        <div class="chat-item-body">
          <div class="chat-item-name"><?= htmlspecialchars($companionName) ?></div>
          <div class="chat-item-preview" id="sidebarStatus">
            <?= $isGroup ? (count($members) . ' участников') : 'Загрузка...' ?>
          </div>
        </div>
      </div>

      <div class="chat-list-label mt-16">Разделы</div>
      <a href="index.php" class="chat-item">
        <span class="chat-section-icon">💬</span>
        <div class="chat-item-body">
          <div class="chat-item-name flex-between">
            <span>Все диалоги</span>
            <span class="unread-badge sidebar-chats-badge <?= $otherUnread > 0 ? '' : 'd-none' ?>"
              id="sidebarChatsBadge"><?= $otherUnread ?></span>
          </div>
        </div>
      </a>
      <a href="contacts.php" class="chat-item">
        <span class="chat-section-icon">👥</span>
        <div class="chat-item-body">
          <div class="chat-item-name">Контакты</div>
        </div>
      </a>
      <a href="settings.php" class="chat-item">
        <span class="chat-section-icon">⚙️</span>
        <div class="chat-item-body">
          <div class="chat-item-name">Настройки</div>
        </div>
      </a>
    </div>

    <!-- Node status bar -->
    <div class="node-status-bar" id="nodeStatusBar">
      <div class="node-dot connecting" id="nodeStatusDot"></div>
      <span class="node-status-text" id="nodeStatusText">Подключение к узлу...</span>
      <button class="icon-btn icon-btn-sm" id="changeNodeBtn" title="Сменить узел">🔌</button>
    </div>

    <div class="sidebar-bottom">
      <button class="sidebar-action-btn" id="openNodesModal">🌐 Узлы сети</button>
      <a href="logout.php" class="sidebar-action-btn text-decoration-none">🚪 Выйти</a>
    </div>
  </aside>

  <!-- CHAT AREA -->
  <main class="chat-area" id="chatArea">
    <!-- Chat Header -->
    <div class="chat-header">
      <a href="index.php" class="icon-btn mobile-only-btn text-decoration-none mobile-back-btn" title="К чатам">←</a>
      <button type="button" class="icon-btn mobile-only-btn" data-toggle-sidebar title="Меню и настройки">☰</button>
      <div class="avatar cursor-pointer <?= $isGroup ? 'avatar-group-grad' : '' ?>" id="companionAvatar">
        <?php if ($companionAvatarUrl): ?>
          <img src="<?= htmlspecialchars($companionAvatarUrl) ?>" alt="<?= htmlspecialchars($companionName) ?>"
            class="avatar-img">
        <?php else: ?>
          <?= $companionInit ?>
        <?php endif; ?>
      </div>
      <div class="chat-header-info cursor-pointer" id="chatHeaderTitle">
        <div class="chat-header-name">
          <?= htmlspecialchars($companionName) ?>
          <?php if ($isGroup): ?>
            <span class="badge-status badge-active badge-group-tag">Группа</span>
          <?php endif; ?>
        </div>
        <div class="chat-header-status" id="chatStatus">
          <?php if ($isGroup): ?>
            <?= count($members) . ' участников' ?>
          <?php elseif (!empty($companionBio)): ?>
            <span class="chat-bio-badge" title="<?= htmlspecialchars($companionBio) ?>">💬
              <?= htmlspecialchars(mb_substr($companionBio, 0, 36)) ?>  <?= mb_strlen($companionBio) > 36 ? '…' : '' ?></span>
          <?php else: ?>
            Загрузка...
          <?php endif; ?>
        </div>
      </div>

      <div class="chat-header-actions">
        <div class="node-indicator" id="nodeIndicator" title="Сменить узел">
          <div class="node-dot connecting" id="nodeIndicatorDot"></div>
          <span id="nodeIndicatorText">Узел</span>
        </div>
        <?php if ($isGroup): ?>
          <button class="icon-btn" id="headerAddMemberBtn" title="Добавить участника в группу">➕</button>
        <?php endif; ?>
        <button class="icon-btn" id="refreshBtn" title="Обновить сообщения">↻</button>
        <a href="settings.php" class="icon-btn mobile-only-btn text-decoration-none" title="Настройки">⚙️</a>
        <button class="icon-btn" id="toggleInfoBtn" title="Информация о чате">ℹ️</button>
      </div>
    </div>

    <?php if ($isNodeOffline): ?>
      <div class="chat-offline-banner" id="chatOfflineBanner">
        <span class="offline-icon">💾</span>
        <span>Автономный режим: узел офлайн. Показана история сообщений из локального хранилища.</span>
      </div>
    <?php endif; ?>

    <!-- Messages container -->
    <div class="messages-wrap" id="messagesWrap">
      <?php if (empty($messages)): ?>
        <div class="empty-chat" id="emptyChat">
          <div class="chat-empty-icon">💬</div>
          <span>Нет сообщений. Напишите первым!</span>
        </div>
      <?php else: ?>
        <?php $prevDate = null;
        foreach ($messages as $msg):
          $date = date('Y-m-d', strtotime($msg['created_at']));
          $isMe = ($msg['sender_id'] == $userId); ?>

          <?php if ($date !== $prevDate):
            $prevDate = $date; ?>
            <div class="msg-day-divider"><span><?= date('d F Y', strtotime($msg['created_at'])) ?></span></div>
          <?php endif; ?>

          <div class="message <?= $isMe ? 'out' : 'in' ?>" data-id="<?= $msg['id'] ?>"
            data-content="<?= htmlspecialchars($msg['content'], ENT_QUOTES, 'UTF-8') ?>"
            data-sender="<?= htmlspecialchars($msg['username'] ?? '', ENT_QUOTES, 'UTF-8') ?>"
            data-sender-id="<?= (int) $msg['sender_id'] ?>">
            <?php if (!$isMe): ?>
              <div class="msg-author"><?= htmlspecialchars($msg['username']) ?></div>
            <?php endif; ?>
            <div class="msg-bubble"><?= Helpers::renderMessageBubble($msg['content']) ?></div>
            <div class="msg-footer">
              <span class="msg-time"><?= date('H:i', strtotime($msg['created_at'])) ?></span>
              <?php if ($isMe): ?><span class="msg-status">✓✓</span><?php endif; ?>
            </div>
          </div>
        <?php endforeach; ?>
      <?php endif; ?>

      <div class="typing-indicator" id="typingIndicator">
        <div class="typing-dot"></div>
        <div class="typing-dot"></div>
        <div class="typing-dot"></div>
      </div>
    </div>

    <!-- Input Box -->
    <div class="message-input-wrap">
      <div class="message-input-box">
        <!-- Paperclip attachment button -->
        <button class="attachment-btn" id="attachBtn" title="Прикрепить файл (до 10 МБ)">📎</button>
        <input type="file" id="attachmentInput" class="d-none">

        <textarea id="msgInput" placeholder="Сообщение... (Enter — отправить, Shift+Enter — перенос)" rows="1"
          maxlength="4000"></textarea>
        <button class="send-btn" id="sendBtn" title="Отправить (Enter)">➤</button>
      </div>
    </div>
  </main>

  <!-- RIGHT SIDEBAR: Chat Information Panel (раздел 6.3, 8.3) -->
  <aside class="chat-info-panel hidden" id="chatInfoPanel">
    <div class="info-panel-header">
      <span class="info-panel-title">Информация</span>
      <button class="icon-btn" id="closeInfoBtn" title="Закрыть">✕</button>
    </div>

    <div class="info-panel-profile">
      <div class="profile-avatar-large avatar-xl <?= $isGroup ? 'avatar-group-grad' : '' ?>">
        <?php if ($companionAvatarUrl): ?>
          <img src="<?= htmlspecialchars($companionAvatarUrl) ?>" alt="<?= htmlspecialchars($companionName) ?>">
        <?php else: ?>
          <?= $companionInit ?>
        <?php endif; ?>
      </div>
      <div class="info-panel-name"><?= htmlspecialchars($companionName) ?></div>
      <?php if (!$isGroup && $companionUsername): ?>
        <div class="info-panel-username">@<?= htmlspecialchars($companionUsername) ?></div>
      <?php endif; ?>
      <div class="info-panel-status" id="infoPanelStatus">
        <?= $isGroup ? 'Групповая беседа' : 'Собеседник' ?>
      </div>
    </div>

    <?php if (!$isGroup): ?>
      <!-- Profile Bio Section (Описание профиля собеседника) -->
      <div class="info-panel-section">
        <div class="info-section-title">О себе</div>
        <div class="info-bio-card">
          <?php if (!empty($companionBio)): ?>
            <div class="info-bio-text">“<?= htmlspecialchars($companionBio) ?>”</div>
          <?php else: ?>
            <div class="info-bio-text text-muted">Пользователь не указал информацию о себе</div>
          <?php endif; ?>
        </div>
      </div>
    <?php endif; ?>

    <div class="info-panel-section">
      <div class="info-section-title">Безопасность и шифрование</div>
      <div class="info-row">
        <span class="info-row-label">Шифрование:</span>
        <span class="info-row-val text-success" id="e2eStatusVal">🔐 E2EE (Active)</span>
      </div>
      <div class="info-row" id="e2eFingerprintRow">
        <span class="info-row-label">Fingerprint:</span>
        <span class="info-row-val" id="e2eFingerprintVal" style="font-family: monospace; font-size: 11px;">...</span>
      </div>
      <div class="info-row">
        <span class="info-row-label">Узел доставки:</span>
        <span class="info-row-val" id="infoPanelNode">node-local</span>
      </div>
    </div>

    <?php if ($isGroup): ?>
      <div class="info-panel-section">
        <div class="info-section-title flex-between">
          <span id="chatMembersCountTitle">Участники (<?= count($members) ?>)</span>
          <button class="btn btn-ghost btn-pill-xs" id="openAddMemberBtn" title="Добавить участника">➕ Добавить</button>
        </div>
        <div class="flex-col-gap-8" id="chatMembersList">
          <?php foreach ($members as $mem): ?>
            <div class="member-item-row" data-user-id="<?= $mem['user_id'] ?>"
              data-username="<?= htmlspecialchars($mem['username'] ?? '') ?>"
              data-display-name="<?= htmlspecialchars($mem['display_name'] ?? $mem['username'] ?? '') ?>"
              data-status="<?= htmlspecialchars($mem['status_text'] ?? '') ?>"
              data-avatar="<?= htmlspecialchars($mem['avatar_url'] ?? '') ?>" title="Нажмите, чтобы просмотреть профиль">
              <div class="avatar avatar-sm">
                <?php if (!empty($mem['avatar_url'])): ?>
                  <img src="<?= htmlspecialchars($mem['avatar_url']) ?>"
                    alt="<?= htmlspecialchars($mem['display_name'] ?? '') ?>" class="avatar-img">
                <?php else: ?>
                  <?= mb_strtoupper(mb_substr($mem['display_name'] ?? $mem['username'] ?? 'U', 0, 1)) ?>
                <?php endif; ?>
              </div>
              <div class="member-info-col">
                <div class="member-item-name-wrap">
                  <span
                    class="member-item-name"><?= htmlspecialchars($mem['display_name'] ?? $mem['username'] ?? 'Участник #' . $mem['user_id']) ?></span>
                  <?php if ($mem['user_id'] == $userId): ?>
                    <span class="badge-status badge-active badge-you">Вы</span>
                  <?php endif; ?>
                </div>
                <?php if (!empty($mem['status_text'])): ?>
                  <div class="member-item-status" title="<?= htmlspecialchars($mem['status_text']) ?>">
                    <?= htmlspecialchars(mb_substr($mem['status_text'], 0, 36)) ?>      <?= mb_strlen($mem['status_text']) > 36 ? '…' : '' ?>
                  </div>
                <?php endif; ?>
              </div>
            </div>
          <?php endforeach; ?>
        </div>
      </div>
    <?php endif; ?>

    <div class="info-panel-section">
      <div class="info-section-title">Быстрые действия</div>
      <div class="flex-col-gap-8">
        <a href="contacts.php" class="btn btn-ghost btn-info-action">
          👥 Открыть контакты
        </a>
        <button class="btn btn-ghost btn-info-action text-danger" id="clearViewBtn">
          🗑️ Очистить экран
        </button>
      </div>
    </div>
  </aside>

</div>

<?php if ($isGroup): ?>
  <!-- Add member to group modal (positioned at root level for proper visibility) -->
  <div class="modal-overlay" id="addMemberModal">
    <div class="modal modal-max-sm">
      <h3>👥 Добавить участника в группу</h3>
      <button class="icon-btn modal-close" id="closeAddMemberModal">✕</button>
      <p class="card-desc-lg">
        Введите @username пользователя или выберите из найденных:
      </p>
      <form action="api/add_chat_member.php" method="POST" id="addMemberForm">
        <input type="hidden" name="chat_id" value="<?= (int) $chatId ?>">
        <input type="hidden" name="user_id" id="newMemberUserId" value="">
        <div class="field rel">
          <label for="newMemberUsername">Имя пользователя (@username)</label>
          <input type="text" id="newMemberUsername" name="username" placeholder="например: chel" required
            autocomplete="off">
          <div class="add-member-dropdown" id="addMemberDropdown"></div>
        </div>
        <button type="submit" class="btn-submit mt-12" id="submitAddMemberBtn">Добавить в группу</button>
      </form>
    </div>
  </div>

  <!-- Member Profile Modal (view group member profile on click) -->
  <div class="modal-overlay" id="memberProfileModal">
    <div class="modal modal-max-sm">
      <button class="icon-btn modal-close" id="closeMemberProfileModal">✕</button>
      <div class="user-profile-modal-body">
        <div class="profile-avatar-large avatar-xl" id="memberModalAvatar">U</div>
        <div class="info-panel-name mt-12" id="memberModalName">Имя</div>
        <div class="info-panel-username" id="memberModalUsername">@username</div>
        <div class="info-panel-section w-100 text-left mt-16">
          <div class="info-section-title">О себе</div>
          <div class="info-bio-card">
            <div class="info-bio-text" id="memberModalBio">Пользователь не указал информацию о себе</div>
          </div>
        </div>
        <button class="btn btn-primary w-100 mt-16" id="memberModalStartChatBtn">💬 Написать сообщение</button>
      </div>
    </div>
  </div>
<?php endif; ?>

<!-- Node Connection Modal -->
<div class="modal-overlay" id="nodesModal">
  <div class="modal rel">
    <h3>🌐 Выбор узла передачи</h3>
    <button class="icon-btn modal-close" id="closeNodesModal">✕</button>
    <p class="modal-subtext mb-16">
      Сообщения передаются через выбранный WebSocket-узел. Выберите из каталога или укажите свой.
    </p>
    <div class="node-list" id="nodeListModal">
      <div class="text-center text-muted p-16 fs-13">⏳ Загрузка узлов...</div>
    </div>
    <div class="field mb-12">
      <label>Свой адрес WebSocket</label>
      <input type="text" id="customNodeInput" placeholder="ws://192.168.1.100:3001" class="w-100">
    </div>
    <button class="btn-submit mb-0" id="connectCustomNode">Подключиться</button>
  </div>
</div>

<!-- Command Palette Modal (Ctrl+K) -->
<div class="cmd-palette-overlay" id="cmdPaletteOverlay">
  <div class="cmd-palette">
    <div class="cmd-input-wrap">
      <span class="fs-18">🔍</span>
      <input type="text" id="cmdPaletteInput" placeholder="Поиск чатов, пользователей и команд...">
      <span class="cmd-badge-esc">ESC</span>
    </div>
    <div class="cmd-results" id="cmdPaletteResults">
      <div class="cmd-item" onclick="window.location.href='index.php'">
        <span>💬</span>
        <span>Все диалоги</span>
        <span class="cmd-badge">Перейти</span>
      </div>
      <div class="cmd-item" onclick="window.location.href='contacts.php'">
        <span>👥</span>
        <span>Контакты и поиск людей</span>
        <span class="cmd-badge">Перейти</span>
      </div>
      <div class="cmd-item" onclick="window.location.href='profile.php'">
        <span>👤</span>
        <span>Мой профиль</span>
        <span class="cmd-badge">Перейти</span>
      </div>
      <div class="cmd-item" onclick="window.location.href='settings.php'">
        <span>⚙️</span>
        <span>Настройки и ключи</span>
        <span class="cmd-badge">Перейти</span>
      </div>
      <div class="cmd-item" onclick="window.location.href='sessions.php'">
        <span>📱</span>
        <span>Сеансы и безопасность</span>
        <span class="cmd-badge">Перейти</span>
      </div>
    </div>
  </div>
</div>

<div class="toasts" id="toasts"></div>

<script>
  window.CHAT_CONFIG = {
    userId: <?= (int) $userId ?>,
    username: <?= json_encode($username) ?>,
    chatId: <?= (int) $chatId ?>,
    isGroup: <?= $isGroup ? 'true' : 'false' ?>,
    companionName: <?= json_encode($companionName) ?>,
    companionUsername: <?= json_encode($companionUsername) ?>,
    companionBio: <?= json_encode($companionBio) ?>,
    companionAvatarUrl: <?= json_encode($companionAvatarUrl) ?>,
    companionId: <?= json_encode($companionId) ?>,
    companionPublicKey: <?= json_encode($companionPublicKey) ?>,
    members: <?= json_encode($members) ?>,
    lastMessageId: <?= (int) $lastMessageId ?>,
    defaultNode: <?= json_encode($defaultNode) ?>,
    token: <?= json_encode($_SESSION['jwt_token'] ?? '') ?>,
    offline: <?= $isNodeOffline ? 'true' : 'false' ?>
  };
</script>
<script src="assets/js/app.js?v=<?= filemtime(__DIR__ . '/assets/js/app.js') ?>"></script>
<script src="assets/js/chat.js?v=<?= filemtime(__DIR__ . '/assets/js/chat.js') ?>"></script>
<?php if (!empty($_GET['error'])): ?>
  <script>
    document.addEventListener('DOMContentLoaded', () => {
      if (typeof showToast === 'function') {
        showToast(<?= json_encode($_GET['error']) ?>, 'error');
      }
    });
  </script>
<?php endif; ?>
</body>

</html>