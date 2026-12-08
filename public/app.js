// ---------- Утилиты ----------
const $ = (id) => document.getElementById(id);
const api = (url, opts = {}) =>
  fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...opts,
  }).then(async (r) => {
    const data = await r.json().catch(() => ({}));
    if (!r.ok) {
      const err = new Error(data.error || 'Ошибка сервера');
      err.status = r.status;
      throw err;
    }
    return data;
  });

// localStorage может быть недоступен (приватный режим, запрет хранения)
const store = {
  get(key) {
    try { return localStorage.getItem(key); } catch (_) { return null; }
  },
  set(key, value) {
    try { localStorage.setItem(key, value); } catch (_) {}
  },
  remove(key) {
    try { localStorage.removeItem(key); } catch (_) {}
  },
};

const show = (id, visible) => $(id).classList.toggle('hidden', !visible);

// ---------- Состояние ----------
const state = {
  roomId: null,
  adminToken: null,
  participantToken: null,
  room: null,
  tab: 'participant',
};

function showScreen(id) {
  ['screen-home', 'screen-create', 'screen-room'].forEach((s) => show(s, s === id));
}

function showWarn(id, msg) {
  $(id).textContent = msg || '';
}

// ---------- Главная ----------
$('go-create').onclick = () => showScreen('screen-create');
$('create-back').onclick = () => showScreen('screen-home');
$('go-join').onclick = () => $('join-form').classList.toggle('hidden');

$('join-submit').onclick = () => {
  const raw = $('join-input').value.trim();
  if (!raw) return;
  let parts = [raw];
  try {
    parts = new URL(raw).pathname.split('/').filter(Boolean);
  } catch (_) {}
  const last = parts[parts.length - 1];
  if (!last) return;
  // Личная ссылка участника или ссылка на комнату
  if (parts[parts.length - 2] === 'me') {
    location.href = '/me/' + encodeURIComponent(last);
  } else {
    location.href = '/room/' + encodeURIComponent(last);
  }
};

// ---------- Создание комнаты ----------
$('create-submit').onclick = async () => {
  const name = $('create-name').value.trim();
  const description = $('create-desc').value.trim();
  if (!name) {
    showWarn('create-warn', 'Введите название команды');
    return;
  }
  $('create-submit').disabled = true;
  try {
    const res = await api('/api/rooms', {
      method: 'POST',
      body: JSON.stringify({ name, description }),
    });
    store.set('santa_admin_' + res.roomId, res.adminToken);
    history.pushState(null, '', '/room/' + res.roomId);
    await loadRoom(res.roomId, { adminToken: res.adminToken, tab: 'admin' });
  } catch (e) {
    showWarn('create-warn', e.message);
  } finally {
    $('create-submit').disabled = false;
  }
};

// ---------- Загрузка комнаты ----------
async function loadRoom(roomId, opts = {}) {
  try {
    state.room = await api('/api/rooms/' + encodeURIComponent(roomId));
    state.roomId = roomId;
    state.adminToken = opts.adminToken || store.get('santa_admin_' + roomId);
    state.participantToken = opts.participantToken || store.get('santa_participant_' + roomId);
    state.tab = opts.tab || (state.adminToken ? 'admin' : 'participant');

    showScreen('screen-room');
    renderRoom();
  } catch (e) {
    alert('Не удалось загрузить комнату: ' + e.message);
    showScreen('screen-home');
  }
}

async function reloadRoom() {
  state.room = await api('/api/rooms/' + state.roomId);
  renderRoom();
}

// ---------- Рендер комнаты ----------
function renderRoom() {
  const r = state.room;
  const isAdmin = !!state.adminToken;
  const tab = isAdmin ? state.tab : 'participant';

  $('room-title').textContent = r.name;
  $('room-desc').textContent = r.description || '';
  show('room-desc', !!r.description);

  show('tabs', isAdmin);
  $('tab-admin').classList.toggle('active', tab === 'admin');
  $('tab-participant').classList.toggle('active', tab === 'participant');
  show('admin-view', tab === 'admin');
  show('participant-view', tab === 'participant');

  // На вкладке организатора есть свой список с кнопками удаления
  show('public-participants', tab === 'participant' && !r.drawn);
  $('public-count').textContent = r.participants.length;
  renderList($('public-list'), r.participants);

  if (isAdmin) renderAdmin();
  renderParticipant();
}

$('tab-admin').onclick = () => {
  state.tab = 'admin';
  renderRoom();
};
$('tab-participant').onclick = () => {
  state.tab = 'participant';
  renderRoom();
};

function renderList(el, list) {
  if (!list.length) {
    el.innerHTML = '<div class="muted">Пока никого нет</div>';
    return;
  }
  el.innerHTML = list
    .map(
      (p) => `
      <div class="participant">
        <div style="flex:1">
          <div style="font-weight: 600;">${escapeHtml(p.name)}</div>
          ${p.description ? `<div class="small">${escapeHtml(p.description)}</div>` : ''}
        </div>
      </div>`
    )
    .join('');
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// ---------- Вкладка организатора ----------
const drafts = new Map(); // несохранённые правки пожеланий
let adminPeople = [];
let adminRequest = 0;

const personalLink = (token) => `${location.origin}/me/${token}`;

function renderAdmin() {
  const r = state.room;
  $('invite-link').textContent = `${location.origin}/room/${state.roomId}`;
  $('admin-count').textContent = r.participants.length;
  show('admin-add-form', !r.drawn);
  $('draw-btn').disabled = r.drawn || r.participants.length < 2;
  $('draw-btn').textContent = r.drawn ? '✅ Жеребьёвка проведена' : '🎲 Провести жеребьёвку';
  loadAdminList();
}

async function loadAdminList() {
  const request = ++adminRequest;
  try {
    const data = await api(`/api/rooms/${state.roomId}/admin/participants`, {
      method: 'POST',
      body: JSON.stringify({ adminToken: state.adminToken }),
    });
    if (request !== adminRequest) return;
    // id случайные, поэтому для удобства сортируем по имени
    adminPeople = data.participants.sort((x, y) => x.name.localeCompare(y.name, 'ru', { numeric: true }));
    renderAdminList();
  } catch (e) {
    showWarn('admin-warn', e.message);
  }
}

function renderAdminList() {
  const el = $('admin-participants');
  show('copy-all', adminPeople.length > 0);
  if (!adminPeople.length) {
    el.innerHTML = '<div class="muted">Пока никого нет</div>';
    return;
  }
  el.innerHTML = '';
  adminPeople.forEach((p, i) => {
    const link = personalLink(p.token);
    const card = document.createElement('div');
    card.className = 'person';
    card.innerHTML = `
      <div class="person-head">
        <span>${i + 1}. ${escapeHtml(p.name)}</span>
        ${state.room.drawn ? '' : '<button class="del-btn" title="Удалить">✕</button>'}
      </div>
      <textarea maxlength="1000" placeholder="Пожелания / о человеке"></textarea>
      <div class="person-actions">
        <button class="copy-btn save">Сохранить пожелания</button>
      </div>
      <div class="link-box">${escapeHtml(link)}</div>
      <div class="person-actions">
        <button class="copy-btn copy">Скопировать ссылку</button>
        <a href="${escapeHtml(link)}" target="_blank" rel="noopener">Открыть</a>
      </div>`;

    const area = card.querySelector('textarea');
    const save = card.querySelector('.save');
    area.value = drafts.has(p.id) ? drafts.get(p.id) : p.description || '';
    area.oninput = () => {
      drafts.set(p.id, area.value);
      save.textContent = 'Сохранить пожелания';
    };
    save.onclick = async () => {
      try {
        const res = await api(`/api/rooms/${state.roomId}/participants/${p.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ adminToken: state.adminToken, description: area.value }),
        });
        drafts.delete(p.id);
        p.description = res.description;
        const pub = state.room.participants.find((x) => x.id === p.id);
        if (pub) pub.description = res.description;
        save.textContent = '✓ Сохранено';
        showWarn('admin-warn', '');
      } catch (e) {
        alert(e.message);
      }
    };
    card.querySelector('.copy').onclick = () => copyText(link);

    const del = card.querySelector('.del-btn');
    if (del) {
      del.onclick = async () => {
        if (!confirm(`Удалить участника «${p.name}»?`)) return;
        try {
          await api(`/api/rooms/${state.roomId}/participants/${p.id}`, {
            method: 'DELETE',
            body: JSON.stringify({ adminToken: state.adminToken }),
          });
          drafts.delete(p.id);
          await reloadRoom();
        } catch (e) {
          alert(e.message);
        }
      };
    }
    el.appendChild(card);
  });
}

$('copy-all').onclick = () =>
  copyText(adminPeople.map((p) => `${p.name}: ${personalLink(p.token)}`).join('\n'));

async function addParticipant(name, description) {
  return api(`/api/rooms/${state.roomId}/participants`, {
    method: 'POST',
    body: JSON.stringify({ name, description }),
  });
}

$('admin-add-btn').onclick = async () => {
  const name = $('admin-add-name').value.trim();
  if (!name) {
    showWarn('admin-warn', 'Введите имя');
    return;
  }
  $('admin-add-btn').disabled = true;
  try {
    await addParticipant(name, $('admin-add-desc').value.trim());
    $('admin-add-name').value = '';
    $('admin-add-desc').value = '';
    showWarn('admin-warn', '');
    await reloadRoom();
  } catch (e) {
    showWarn('admin-warn', e.message);
  } finally {
    $('admin-add-btn').disabled = false;
  }
};

$('bulk-add-btn').onclick = async () => {
  const lines = $('bulk-input').value.split('\n').map((l) => l.trim()).filter(Boolean);
  if (!lines.length) {
    showWarn('admin-warn', 'Введите хотя бы одно имя');
    return;
  }
  $('bulk-add-btn').disabled = true;
  const failed = [];
  const errors = [];
  try {
    for (const line of lines) {
      const [name, ...rest] = line.split('|');
      try {
        await addParticipant(name.trim(), rest.join('|').trim());
      } catch (e) {
        failed.push(line);
        errors.push(`${name.trim() || line}: ${e.message}`);
      }
    }
    // Недобавленные строки остаются в поле
    $('bulk-input').value = failed.join('\n');
    showWarn('admin-warn', errors.join('; '));
    await reloadRoom();
  } catch (e) {
    showWarn('admin-warn', e.message);
  } finally {
    $('bulk-add-btn').disabled = false;
  }
};

$('draw-btn').onclick = async () => {
  if (!confirm('Провести жеребьёвку? После этого изменить список будет нельзя.')) return;
  $('draw-btn').disabled = true;
  try {
    await api(`/api/rooms/${state.roomId}/draw`, {
      method: 'POST',
      body: JSON.stringify({ adminToken: state.adminToken }),
    });
    showWarn('admin-warn', '');
    await reloadRoom();
    alert('Жеребьёвка проведена!');
  } catch (e) {
    showWarn('admin-warn', e.message);
    renderAdmin();
  }
};

// ---------- Вкладка участника ----------
function renderParticipant() {
  const token = state.participantToken;
  show('my-result', false);
  show('my-link-box', !!token);

  if (!token) {
    show('register-form', !state.room.drawn);
    showWarn('join-warn', state.room.drawn ? 'Жеребьёвка уже проведена. Откройте свою личную ссылку.' : '');
    return;
  }
  show('register-form', false);
  showWarn('join-warn', '');
  $('my-link').textContent = `${location.origin}/me/${token}`;
  loadMyResult(token);
}

$('join-participant-btn').onclick = async () => {
  const name = $('join-name').value.trim();
  const description = $('join-desc').value.trim();
  if (!name) {
    showWarn('join-warn', 'Введите имя');
    return;
  }
  $('join-participant-btn').disabled = true;
  try {
    const res = await addParticipant(name, description);
    state.participantToken = res.token;
    store.set('santa_participant_' + state.roomId, res.token);
    $('join-name').value = '';
    $('join-desc').value = '';
    await reloadRoom();
  } catch (e) {
    showWarn('join-warn', e.message);
  } finally {
    $('join-participant-btn').disabled = false;
  }
};

async function loadMyResult(token) {
  try {
    const data = await api('/api/participants/' + token);
    if (token !== state.participantToken) return;
    if (!data.drawn) {
      showWarn('join-warn', `${data.participant.name}, вы в списке. Ждём, когда организатор проведёт жеребьёвку.`);
      return;
    }
    $('my-receiver').textContent = data.receiver || '—';
    $('my-receiver-desc').innerHTML = data.receiverDescription
      ? `<strong>Пожелания:</strong> ${escapeHtml(data.receiverDescription)}`
      : '<em>Пожелания не указаны</em>';
    show('my-result', true);
  } catch (e) {
    // Участника удалили — даём зарегистрироваться заново
    if (e.status === 404 && token === state.participantToken) {
      store.remove('santa_participant_' + state.roomId);
      state.participantToken = null;
      renderParticipant();
      return;
    }
    showWarn('join-warn', e.message);
  }
}

// ---------- Статистика посещений и обратная связь ----------
async function trackVisit() {
  try {
    const data = await api('/api/visit', { method: 'POST' });
    $('visitor-count').textContent = data.uniqueVisitors;
  } catch (_) {
    $('visitor-count').textContent = '—';
  }
}

$('toggle-feedback').onclick = () => {
  $('feedback-box').classList.toggle('hidden');
  showWarn('fb-status', '');
};

$('fb-cancel').onclick = () => {
  show('feedback-box', false);
  showWarn('fb-status', '');
};

$('fb-submit').onclick = async () => {
  const author = $('fb-author').value.trim();
  const message = $('fb-message').value.trim();
  if (!message) {
    showWarn('fb-status', 'Пожалуйста, введите текст сообщения');
    return;
  }

  $('fb-submit').disabled = true;
  try {
    await api('/api/feedback', {
      method: 'POST',
      body: JSON.stringify({ author, message }),
    });
    $('fb-author').value = '';
    $('fb-message').value = '';
    showWarn('fb-status', '✅ Спасибо! Ваше сообщение отправлено.');
    setTimeout(() => show('feedback-box', false), 2000);
  } catch (e) {
    showWarn('fb-status', e.message);
  } finally {
    $('fb-submit').disabled = false;
  }
};

trackVisit();

// ---------- Копирование ----------
function copyText(text) {
  const fallback = () => prompt('Скопируйте ссылку:', text);
  if (!navigator.clipboard) return fallback();
  navigator.clipboard.writeText(text).then(() => alert('Скопировано: ' + text), fallback);
}
$('copy-invite').onclick = () => copyText($('invite-link').textContent);
$('copy-my-link').onclick = () => copyText($('my-link').textContent);

$('room-back').onclick = () => {
  location.href = '/';
};

// ---------- Автозагрузка по URL ----------
(async function init() {
  const roomMatch = location.pathname.match(/^\/room\/([\w-]+)\/?$/);
  if (roomMatch) {
    loadRoom(roomMatch[1]);
    return;
  }
  const meMatch = location.pathname.match(/^\/me\/([\w-]+)\/?$/);
  if (meMatch) {
    const token = meMatch[1];
    try {
      const data = await api('/api/participants/' + token);
      const key = 'santa_participant_' + data.roomId;
      // Не затираем свою регистрацию; организатору чужие ссылки не запоминаем
      if (!store.get(key) && !store.get('santa_admin_' + data.roomId)) store.set(key, token);
      await loadRoom(data.roomId, { participantToken: token, tab: 'participant' });
    } catch (e) {
      alert('Не удалось открыть личную ссылку: ' + e.message);
      location.href = '/';
    }
  }
})();
