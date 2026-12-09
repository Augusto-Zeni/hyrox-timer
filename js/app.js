/*
 * app.js
 * Liga a interface aos módulos: configurações, cronômetro, sons,
 * armazenamento e sequência de dias.
 */
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };

  var PHASE_LABELS = {
    idle: 'Pronto',
    prepare: 'Preparação',
    work: 'Exercício',
    rest: 'Descanso',
    setRest: 'Descanso entre séries',
    done: 'Concluído'
  };

  var NEXT_LABELS = {
    prepare: 'Preparação',
    work: 'Exercício',
    rest: 'Descanso',
    setRest: 'Descanso entre séries'
  };

  var RECENT_LIMIT = 10;

  /* ------------------------------------------------------------- estado */

  var loaded = AppStorage.load();
  var state = {
    settings: loaded.settings,
    soundEnabled: loaded.soundEnabled,
    activities: loaded.activities,
    showAllActivities: false
  };
  var today = Streak.todayKey();

  Sounds.setEnabled(state.soundEnabled);

  var timer = new IntervalTimer({
    onSound: function (names) { Sounds.playSequence(names); },
    onChange: function () { renderTimer(); }
  });

  var uiInterval = null;
  var wakeLock = null;

  /* -------------------------------------------------------- persistência */

  function persist() {
    var ok = AppStorage.save({
      settings: state.settings,
      soundEnabled: state.soundEnabled,
      activities: state.activities
    });
    if (!ok) showStorageWarning('unavailable');
  }

  function showStorageWarning(kind) {
    var el = $('storage-warning');
    if (kind === 'unavailable') {
      el.textContent = '⚠️ Armazenamento do navegador indisponível (ex.: navegação privada). O app funciona normalmente, mas seus dados não serão salvos.';
    } else if (kind === 'corrupted') {
      el.textContent = '⚠️ Os dados salvos estavam corrompidos e foram redefinidos para os valores padrão.';
    }
    el.hidden = false;
  }

  /* ------------------------------------------------------------ formatos */

  function formatClock(ms) {
    var total = Math.max(0, Math.ceil(ms / 1000 - 1e-6));
    var h = Math.floor(total / 3600);
    var m = Math.floor((total % 3600) / 60);
    var s = total % 60;
    var mm = (m < 10 ? '0' : '') + m;
    var ss = (s < 10 ? '0' : '') + s;
    return h > 0 ? h + ':' + mm + ':' + ss : mm + ':' + ss;
  }

  function formatElapsed(ms) {
    return formatClock(Math.floor(ms / 1000) * 1000);
  }

  function plural(n, one, many) {
    return n === 1 ? one : many;
  }

  /* ----------------------------------------------------------- confirmação */

  var confirmResolve = null;
  var confirmReturnFocus = null;

  function confirmDialog(message, okLabel) {
    if (confirmResolve) confirmResolve(false);
    $('confirm-text').textContent = message;
    $('confirm-ok').textContent = okLabel || 'Confirmar';
    confirmReturnFocus = document.activeElement;
    $('confirm-modal').hidden = false;
    $('confirm-ok').focus();
    return new Promise(function (resolve) { confirmResolve = resolve; });
  }

  function closeConfirm(result) {
    $('confirm-modal').hidden = true;
    var resolve = confirmResolve;
    confirmResolve = null;
    if (confirmReturnFocus && confirmReturnFocus.focus) confirmReturnFocus.focus();
    if (resolve) resolve(result);
  }

  $('confirm-ok').addEventListener('click', function () { closeConfirm(true); });
  $('confirm-cancel').addEventListener('click', function () { closeConfirm(false); });
  $('confirm-modal').addEventListener('click', function (e) {
    if (e.target === $('confirm-modal')) closeConfirm(false);
  });

  /* ---------------------------------------------------------------- toast */

  var toastTimer = null;
  function toast(message) {
    var el = $('toast');
    el.textContent = message;
    el.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('is-visible'); }, 2600);
  }

  /* -------------------------------------------------------- configurações */

  function fillSettingsForm() {
    AppStorage.SETTING_NAMES.forEach(function (name) {
      $('cfg-' + name).value = state.settings[name];
    });
    renderTotalDuration();
  }

  function commitSetting(name) {
    var input = $('cfg-' + name);
    var value = AppStorage.sanitizeSetting(name, input.value);
    input.value = value;
    if (state.settings[name] !== value) {
      state.settings[name] = value;
      persist();
    }
    renderTotalDuration();
    if (timer.state === 'idle') renderTimer();
  }

  function readAllSettings() {
    AppStorage.SETTING_NAMES.forEach(commitSetting);
  }

  function renderTotalDuration() {
    var plan = IntervalTimer.buildPlan(state.settings);
    $('total-duration').textContent = formatClock(IntervalTimer.planTotalSeconds(plan) * 1000);
  }

  $('settings-form').addEventListener('change', function (e) {
    if (e.target && e.target.name) commitSetting(e.target.name);
  });
  $('settings-form').addEventListener('submit', function (e) { e.preventDefault(); });
  $('settings-form').addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && e.target.name) {
      e.preventDefault();
      commitSetting(e.target.name);
    }
  });

  $('settings-form').addEventListener('click', function (e) {
    var btn = e.target.closest('button[data-step]');
    if (!btn) return;
    var name = btn.getAttribute('data-target');
    var rule = AppStorage.SETTING_RULES[name];
    var input = $('cfg-' + name);
    var current = Number(input.value);
    if (!isFinite(current) || input.value === '') current = state.settings[name];
    var next = Math.round(current) + Number(btn.getAttribute('data-step'));
    next = Math.min(rule.max, Math.max(rule.min, next));
    input.value = next;
    commitSetting(name);
  });

  $('settings-reset').addEventListener('click', function () {
    state.settings = AppStorage.defaultSettings();
    persist();
    fillSettingsForm();
    if (timer.state === 'idle') renderTimer();
    toast('Configurações padrão restauradas');
  });

  /* ------------------------------------------------------------------ som */

  function renderSoundToggle() {
    var btn = $('sound-toggle');
    btn.textContent = state.soundEnabled ? 'Som ligado' : 'Som desligado';
    btn.setAttribute('aria-pressed', String(state.soundEnabled));
  }

  $('sound-toggle').addEventListener('click', function () {
    state.soundEnabled = !state.soundEnabled;
    Sounds.setEnabled(state.soundEnabled);
    persist();
    renderSoundToggle();
    if (state.soundEnabled) {
      Sounds.unlock();
      Sounds.play('tick');
    }
  });

  if (!Sounds.isSupported()) {
    $('sound-toggle').textContent = 'Áudio não suportado';
    $('sound-toggle').disabled = true;
  }

  /* ------------------------------------------------------------ cronômetro */

  function setWakeLock(on) {
    if (!('wakeLock' in navigator)) return;
    if (on && !wakeLock && document.visibilityState === 'visible') {
      navigator.wakeLock.request('screen').then(function (lock) {
        wakeLock = lock;
        lock.addEventListener('release', function () { wakeLock = null; });
      }).catch(function () { /* sem permissão: tudo bem */ });
    } else if (!on && wakeLock) {
      wakeLock.release().catch(function () {});
      wakeLock = null;
    }
  }

  function startUiLoop() {
    if (uiInterval === null) uiInterval = setInterval(renderClockOnly, 100);
  }

  function stopUiLoop() {
    if (uiInterval !== null) {
      clearInterval(uiInterval);
      uiInterval = null;
    }
  }

  function idlePreview() {
    var plan = IntervalTimer.buildPlan(state.settings);
    var first = plan[0];
    return {
      phase: 'idle',
      remainingMs: first ? first.duration * 1000 : 0,
      round: 0,
      rounds: state.settings.rounds,
      set: 0,
      sets: state.settings.sets,
      progress: 0,
      elapsedTotalMs: 0,
      totalMs: IntervalTimer.planTotalSeconds(plan) * 1000,
      next: null
    };
  }

  function currentView() {
    return timer.state === 'idle' ? idlePreview() : timer.snapshot();
  }

  /** Atualização leve (chamada várias vezes por segundo). */
  function renderClockOnly() {
    var snap = currentView();
    var clockText = formatClock(snap.remainingMs);
    var clock = $('clock');
    if (clock.textContent !== clockText) clock.textContent = clockText;
    var pct = Math.min(100, Math.max(0, snap.progress * 100));
    $('progress-bar').style.width = pct.toFixed(2) + '%';
    $('progress').setAttribute('aria-valuenow', String(Math.round(pct)));
    $('progress-elapsed').textContent = formatElapsed(snap.elapsedTotalMs);
    $('progress-total').textContent = formatClock(snap.totalMs);

    if (timer.state === 'running' || timer.state === 'paused') {
      document.title = clockText + ' ' + PHASE_LABELS[snap.phase];
    } else if (timer.state === 'finished') {
      document.title = 'Treino concluído!';
    } else {
      document.title = 'Cronômetro de Treino Intervalado';
    }
  }

  /** Atualização completa (mudança de fase ou de estado). */
  function renderTimer() {
    var snap = currentView();
    var st = timer.state;
    var active = st === 'running' || st === 'paused';

    document.body.setAttribute('data-phase', snap.phase);
    document.body.classList.toggle('is-active', active);
    document.body.classList.toggle('is-paused', st === 'paused');

    $('phase-label').textContent = PHASE_LABELS[snap.phase];
    $('paused-badge').hidden = st !== 'paused';

    if (st === 'idle') {
      $('round-label').textContent = plural(snap.rounds, 'Rodada', 'Rodadas');
      $('set-label').textContent = plural(snap.sets, 'Série', 'Séries');
      $('round-value').textContent = snap.rounds;
      $('set-value').textContent = snap.sets;
      $('next-label').textContent = '';
    } else {
      $('round-label').textContent = 'Rodada';
      $('set-label').textContent = 'Série';
      $('round-value').textContent = snap.round + ' de ' + snap.rounds;
      $('set-value').textContent = snap.set + ' de ' + snap.sets;
      if (st === 'finished') {
        $('next-label').textContent = '';
      } else if (snap.next) {
        var nextText = 'Depois: ' + NEXT_LABELS[snap.next.phase].toLowerCase();
        if (snap.next.phase === 'work') {
          nextText += ', rodada ' + snap.next.round + (snap.sets > 1 ? ' da série ' + snap.next.set : '');
        }
        $('next-label').textContent = nextText;
      } else {
        $('next-label').textContent = 'Última rodada!';
      }
    }

    $('done-panel').hidden = st !== 'finished';
    // Só aparecem os botões que fazem sentido agora.
    $('btn-start').hidden = active;
    $('btn-start').textContent = st === 'finished' ? 'Treinar de novo' : 'Iniciar';
    $('btn-pause').hidden = !active;
    $('btn-pause').textContent = st === 'paused' ? 'Continuar' : 'Pausar';
    $('btn-restart').hidden = !active;
    $('btn-stop').hidden = st === 'idle';
    $('btn-stop').textContent = st === 'finished' ? 'Fechar' : 'Encerrar';
    $('settings-fieldset').disabled = active;
    $('settings-reset').disabled = active;

    if (st === 'running') startUiLoop();
    else stopUiLoop();
    setWakeLock(st === 'running');

    renderClockOnly();
    renderMarkButtons();
  }

  function startWorkout() {
    readAllSettings();
    Sounds.unlock();
    if (timer.start(state.settings)) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }

  $('btn-start').addEventListener('click', startWorkout);

  $('btn-pause').addEventListener('click', function () {
    Sounds.unlock();
    timer.togglePause();
  });

  $('btn-restart').addEventListener('click', function () {
    if (timer.state === 'finished') {
      startWorkout();
      return;
    }
    confirmDialog('Reiniciar o treino do começo?', 'Reiniciar').then(function (ok) {
      if (!ok) return;
      readAllSettings();
      Sounds.unlock();
      timer.restart(state.settings);
    });
  });

  $('btn-stop').addEventListener('click', function () {
    if (timer.state === 'finished') {
      timer.stop();
      return;
    }
    confirmDialog('Encerrar o treino agora?', 'Encerrar').then(function (ok) {
      if (ok) timer.stop();
    });
  });

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && !$('confirm-modal').hidden) {
      closeConfirm(false);
      return;
    }
    if (e.code !== 'Space' && e.key !== ' ') return;
    if (!$('confirm-modal').hidden) return;
    var tag = e.target && e.target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON' || (e.target && e.target.isContentEditable)) return;
    e.preventDefault();
    if (timer.state === 'idle' || timer.state === 'finished') startWorkout();
    else {
      Sounds.unlock();
      timer.togglePause();
    }
  });

  /* -------------------------------------------------------- sequência/dias */

  function refreshToday() {
    var t = Streak.todayKey();
    if (t === today) return false;
    var dateInput = $('act-date');
    var wasToday = dateInput.value === today || dateInput.value === '';
    today = t;
    dateInput.max = today;
    if (wasToday) dateInput.value = today;
    renderStreak();
    return true;
  }

  function renderMarkButtons() {
    var marked = Streak.hasTimerActivity(state.activities, today);
    document.querySelectorAll('[data-mark-today]').forEach(function (btn) {
      btn.classList.toggle('is-done', marked);
      btn.setAttribute('aria-pressed', String(marked));
      btn.innerHTML = marked
        ? 'Treino de hoje registrado ✓ <span class="btn-sub">desfazer</span>'
        : 'Marcar treino de hoje como feito';
    });
  }

  function renderStreak() {
    var sum = Streak.summary(state.activities, today);

    var count = $('streak-count');
    $('streak-number').textContent = sum.current;
    $('streak-unit').textContent = plural(sum.current, 'dia seguido', 'dias seguidos');
    count.classList.toggle('is-zero', sum.current === 0);

    var status = $('streak-status');
    status.textContent = sum.todayActive ? 'Treino de hoje registrado ✓' : 'Hoje ainda sem treino';
    status.classList.toggle('is-done', sum.todayActive);

    $('streak-warning').hidden = !sum.pending;
    $('stat-best').textContent = sum.longest;
    $('stat-total').textContent = sum.totalDays;

    renderCalendar();
    renderActivityList();
    renderMarkButtons();
  }

  function renderCalendar() {
    var cal = $('calendar');
    var days = Streak.lastNDays(state.activities, today, 30);
    var frag = document.createDocumentFragment();
    ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'].forEach(function (d) {
      var h = document.createElement('span');
      h.className = 'cal-head';
      h.textContent = d;
      h.setAttribute('aria-hidden', 'true');
      frag.appendChild(h);
    });
    // Espaços vazios para alinhar o primeiro dia ao dia da semana correto.
    for (var i = 0; i < days[0].weekday; i++) {
      var blank = document.createElement('span');
      blank.className = 'cal-blank';
      frag.appendChild(blank);
    }
    days.forEach(function (d) {
      var cell = document.createElement('span');
      cell.className = 'cal-day' + (d.active ? ' is-active' : '') + (d.isToday ? ' is-today' : '');
      cell.textContent = d.day;
      var label = Streak.formatShortDate(d.date) + (d.isToday ? ' (hoje)' : '') + ': ' +
        (d.active ? d.count + ' ' + plural(d.count, 'atividade', 'atividades') : 'sem atividade');
      cell.title = label;
      cell.setAttribute('aria-label', label);
      frag.appendChild(cell);
    });
    cal.innerHTML = '';
    cal.appendChild(frag);
  }

  function renderActivityList() {
    var list = $('activity-list');
    var sorted = Streak.sortActivities(state.activities);
    var shown = state.showAllActivities ? sorted : sorted.slice(0, RECENT_LIMIT);
    var frag = document.createDocumentFragment();

    shown.forEach(function (a) {
      var li = document.createElement('li');
      li.className = 'activity';

      var date = document.createElement('span');
      date.className = 'activity-date';
      date.textContent = Streak.formatDateLabel(a.date, today);

      var body = document.createElement('div');
      var title = document.createElement('span');
      title.className = 'activity-title';
      title.textContent = Streak.ACTIVITY_TYPES[a.type];
      body.appendChild(title);
      if (a.note) {
        var note = document.createElement('span');
        note.className = 'activity-note';
        note.textContent = a.note;
        body.appendChild(note);
      }

      var remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'activity-remove';
      remove.setAttribute('data-remove-id', a.id);
      remove.setAttribute('aria-label', 'Remover ' + Streak.ACTIVITY_TYPES[a.type] + ' de ' + Streak.formatDateLabel(a.date, today));
      remove.textContent = 'Remover';

      li.appendChild(date);
      li.appendChild(body);
      li.appendChild(remove);
      frag.appendChild(li);
    });

    list.innerHTML = '';
    list.appendChild(frag);
    $('activity-empty').hidden = sorted.length > 0;
    var more = $('activity-more');
    more.hidden = sorted.length <= RECENT_LIMIT;
    more.textContent = state.showAllActivities ? 'Mostrar menos' : 'Ver todas (' + sorted.length + ')';
  }

  function onMarkToday() {
    refreshToday();
    if (Streak.hasTimerActivity(state.activities, today)) {
      confirmDialog('Desfazer o registro do treino de hoje?', 'Desfazer').then(function (ok) {
        if (!ok) return;
        refreshToday();
        state.activities = Streak.unmarkTimerDay(state.activities, today);
        persist();
        renderStreak();
        toast('Registro de hoje desfeito');
      });
      return;
    }
    var res = Streak.markTimerDay(state.activities, today);
    if (res.added) {
      state.activities = res.activities;
      persist();
      toast('Treino de hoje registrado');
    }
    renderStreak();
  }

  document.addEventListener('click', function (e) {
    var markBtn = e.target.closest('[data-mark-today]');
    if (markBtn) {
      onMarkToday();
      return;
    }
    var removeBtn = e.target.closest('[data-remove-id]');
    if (removeBtn) {
      var id = removeBtn.getAttribute('data-remove-id');
      var act = state.activities.filter(function (a) { return a.id === id; })[0];
      if (!act) return;
      var desc = Streak.ACTIVITY_TYPES[act.type] + (act.note ? ' (' + act.note + ')' : '') +
        ', ' + Streak.formatDateLabel(act.date, today).toLowerCase();
      confirmDialog('Remover a atividade "' + desc + '"?', 'Remover').then(function (ok) {
        if (!ok) return;
        state.activities = Streak.removeActivity(state.activities, id);
        persist();
        renderStreak();
        toast('Atividade removida');
      });
    }
  });

  $('activity-more').addEventListener('click', function () {
    state.showAllActivities = !state.showAllActivities;
    renderActivityList();
  });

  /* ----------------------------------------------- formulário de atividade */

  function setupActivityForm() {
    var select = $('act-type');
    Streak.FORM_TYPES.forEach(function (type) {
      var opt = document.createElement('option');
      opt.value = type;
      opt.textContent = Streak.ACTIVITY_TYPES[type];
      select.appendChild(opt);
    });
    $('act-date').value = today;
    $('act-date').max = today;
    updateNoteRequirement();
  }

  function updateNoteRequirement() {
    var isOther = $('act-type').value === 'outro';
    $('act-note').required = isOther;
    $('act-note-hint').textContent = isOther ? '(obrigatória)' : '(opcional)';
    $('act-note').placeholder = isOther ? 'Ex.: Vôlei de praia' : 'Ex.: pelada com amigos';
  }

  function showFormError(message, field) {
    var el = $('activity-error');
    el.textContent = message;
    el.hidden = !message;
    ['type', 'note', 'date'].forEach(function (f) {
      $('act-' + f).classList.toggle('is-invalid', f === field);
      $('act-' + f).setAttribute('aria-invalid', String(f === field));
    });
  }

  $('act-type').addEventListener('change', function () {
    updateNoteRequirement();
    showFormError('', null);
  });

  $('activity-form').addEventListener('submit', function (e) {
    e.preventDefault();
    refreshToday();
    var res = Streak.createActivity({
      type: $('act-type').value,
      note: $('act-note').value,
      date: $('act-date').value
    }, state.activities, today);
    if (!res.ok) {
      showFormError(res.error, res.field);
      $('act-' + res.field).focus();
      return;
    }
    showFormError('', null);
    state.activities = Streak.addActivity(state.activities, res.activity);
    persist();
    renderStreak();
    $('act-note').value = '';
    $('act-date').value = today;
    toast('Atividade salva: ' + Streak.ACTIVITY_TYPES[res.activity.type].toLowerCase() + ', ' + Streak.formatDateLabel(res.activity.date, today).toLowerCase());
  });

  /* ------------------------------------------------- virada do dia / foco */

  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible') {
      refreshToday();
      if (timer.state === 'running') {
        timer.sync(); // aplica imediatamente o que venceu enquanto a aba estava oculta
        setWakeLock(true);
      }
      renderTimer();
    }
  });
  window.addEventListener('focus', refreshToday);
  setInterval(refreshToday, 30000);

  /* --------------------------------------------------------------- início */

  if (loaded.status === 'unavailable') showStorageWarning('unavailable');
  else if (loaded.status === 'corrupted') {
    showStorageWarning('corrupted');
    persist(); // grava uma estrutura válida no lugar da corrompida
  }

  fillSettingsForm();
  renderSoundToggle();
  setupActivityForm();
  renderTimer();
  renderStreak();
})();
