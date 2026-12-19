/* ============================================================
   StomBooking — интерактивная запись: услуга → врач → день → слот → контакты
   Работает автономно (frontend). Заявки складываются в localStorage;
   для боевого режима достаточно определить window.BOOKING_ENDPOINT —
   заявка уйдёт POST-запросом JSON на этот адрес.
   ============================================================ */
(function () {
  'use strict';

  var C = window.CLINIC || {};
  var SERVICES = C.services || [];
  var DOCTORS = C.doctors || [];
  var SLOT_MIN = 30;          // длительность слота, мин
  var LEAD_MIN = 90;          // за сколько минут до приёма ещё можно записаться сегодня
  var DAYS_AHEAD = 14;        // горизонт записи, дней
  var STORE_REQ = 'stom_booking_requests_v1';
  var STORE_BOOKED = 'stom_booking_v1';

  var SHORT = {
    consult: 'Консультация — не знаю, что беспокоит',
    terapiya: 'Терапия и лечение зубов', gigiena: 'Гигиена и профилактика', otbelivanie: 'Отбеливание зубов',
    restavraciya: 'Реставрация зубов', ortopediya: 'Ортопедия и протезирование', viniry: 'Виниры',
    ortodontiya: 'Ортодонтия', parodontologiya: 'Лечение дёсен', hirurgiya: 'Имплантация и хирургия',
    rentgen: 'Рентгенология', udalenie: 'Удаление зубов', kostnaya: 'Костная пластика', desny: 'Пластика дёсен'
  };
  var WD = ['воскресенье', 'понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота'];
  var WD_SHORT = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];
  var MON = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
  var MON_SHORT = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];

  function pad(n) { return n < 10 ? '0' + n : '' + n; }
  function isoDate(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function parseISO(s) { var p = s.split('-'); return new Date(+p[0], +p[1] - 1, +p[2]); }
  function addDays(d, n) { return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n); }
  function fmtTime(m) { return pad(Math.floor(m / 60)) + ':' + pad(m % 60); }
  function humanDate(iso) {
    var d = parseISO(iso);
    return d.getDate() + ' ' + MON[d.getMonth()] + ', ' + WD[d.getDay()];
  }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function hash(str) {
    var h = 2166136261;
    for (var i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    h ^= h >>> 13; h = Math.imul(h, 0x5bd1e995); h ^= h >>> 15;
    return h >>> 0;
  }

  /* ---------- графики врачей (по данным сайта) ---------- */
  function getShift(doctorId, date) {
    var dow = date.getDay(), day = date.getDate();
    if (doctorId === 'dolotin') {
      if (dow === 1 || dow === 2 || dow === 5) return { start: 14 * 60, end: 20 * 60 };
      if (dow === 4 || dow === 6) return { start: 10 * 60, end: 13 * 60 };
      return null;
    }
    if (doctorId === 'pershina') {
      if (dow === 0) return null;
      return day % 2 === 0 ? { start: 15 * 60, end: 20 * 60 } : { start: 9 * 60, end: 15 * 60 };
    }
    if (doctorId === 'pashko') {
      if (dow >= 2 && dow <= 5 && day % 2 === 0) return { start: 9 * 60, end: 14 * 60 };
      if (dow >= 1 && dow <= 5 && day % 2 === 1) return { start: 16 * 60, end: 20 * 60 };
      return null;
    }
    if (doctorId === 'sherbakova') {
      if (dow === 1 || dow === 2) return { start: 9 * 60 + 30, end: 13 * 60 };
      if (dow === 4) return { start: 15 * 60 + 30, end: 19 * 60 };
      return null;
    }
    return null;
  }

  function loadBooked() {
    try { return JSON.parse(localStorage.getItem(STORE_BOOKED) || '[]'); } catch (e) { return []; }
  }
  function saveBooked(arr) {
    try { localStorage.setItem(STORE_BOOKED, JSON.stringify(arr.slice(-400))); } catch (e) {}
  }

  /** Слоты конкретного врача на дату: [{time, label, busy}] */
  function slotsForDoctor(doctorId, date, booked) {
    var sh = getShift(doctorId, date);
    if (!sh) return [];
    var iso = isoDate(date);
    var now = Date.now();
    var out = [];
    for (var t = sh.start; t + SLOT_MIN <= sh.end; t += SLOT_MIN) {
      var dt = new Date(date.getFullYear(), date.getMonth(), date.getDate(), Math.floor(t / 60), t % 60);
      var tooLate = dt.getTime() < now + LEAD_MIN * 60000;
      var isBooked = booked.indexOf(doctorId + '|' + iso + '|' + t) !== -1;
      var pseudoBusy = (hash(doctorId + '|' + iso + '|' + t) % 100) < 40;
      out.push({ time: t, label: fmtTime(t), busy: tooLate || isBooked || pseudoBusy, hard: tooLate || isBooked });
    }
    // в рабочий день оставляем минимум 2 свободных окна (если день ещё не прошёл)
    var freeIdx = out.map(function (s, i) { return (!s.busy && !s.hard) ? i : -1; }).filter(function (i) { return i >= 0; });
    if (freeIdx.length < 2) {
      for (var i = 0; i < out.length && freeIdx.length < 2; i++) {
        if (!out[i].busy) continue;
        if (out[i].hard) continue;
        out[i].busy = false; freeIdx.push(i);
      }
      // если все слоты «заняты» псевдослучайно, но день не прошёл — освобождаем первые два не-просроченных
      if (freeIdx.length === 0) {
        for (var j = 0; j < out.length && freeIdx.length < 2; j++) {
          if (!out[j].hard) { out[j].busy = false; freeIdx.push(j); }
        }
      }
    }
    return out;
  }

  /* ---------- виджет ---------- */
  function BookingWidget(root) {
    this.root = root;
    this.state = { step: 0, service: 'consult', doctor: 'any', date: null, time: null, assigned: null };
    this.booked = loadBooked();
    this.buildStatic();
    this.renderServices();
    this.renderDoctors();
    this.showStep(0);
    this.bind();
  }

  BookingWidget.prototype.bookableDoctors = function () {
    return DOCTORS.filter(function (d) { return d.bookable; });
  };

  BookingWidget.prototype.qualifiedDoctors = function (serviceId) {
    var all = this.bookableDoctors();
    if (!serviceId || serviceId === 'consult') return all;
    var q = all.filter(function (d) { return (d.specialties || []).indexOf(serviceId) !== -1; });
    return q.length ? q : all;
  };

  BookingWidget.prototype.doctorById = function (id) {
    for (var i = 0; i < DOCTORS.length; i++) if (DOCTORS[i].id === id) return DOCTORS[i];
    return null;
  };

  BookingWidget.prototype.serviceById = function (id) {
    if (id === 'consult') return { id: 'consult', title: 'Консультация', short: 'Первичный приём: осмотр, диагностика и план лечения.' };
    for (var i = 0; i < SERVICES.length; i++) if (SERVICES[i].id === id) return SERVICES[i];
    return null;
  };

  BookingWidget.prototype.buildStatic = function () {
    var steps = ['Услуга', 'Время', 'Контакты', 'Готово'];
    var stepsHtml = steps.map(function (s, i) {
      return '<li class="bk__step" data-step="' + i + '"' + (i === 0 ? ' aria-current="step"' : '') + '><span class="bk__step-n"><span>' + (i + 1) + '</span></span><span class="bk__step-t">' + s + '</span></li>';
    }).join('');
    this.root.innerHTML =
      '<ol class="bk__steps" aria-label="Этапы записи">' + stepsHtml + '</ol>' +
      /* Шаг 1 */
      '<div class="bk__pane" data-pane="0" tabindex="-1">' +
        '<div class="bk__label"><span>Что вас беспокоит?</span><span class="bk__hint">Шаг 1 из 3 · выберите услугу</span></div>' +
        '<div class="bk__options" data-services role="group" aria-label="Выберите услугу"></div>' +
        '<div class="bk__label"><span>К какому врачу?</span><span class="bk__hint" data-doc-hint></span></div>' +
        '<div class="bk__doctors" data-doctors role="group" aria-label="Выберите врача"></div>' +
        '<div class="bk__actions bk__actions--end">' +
          '<button type="button" class="bk-btn bk-btn--primary" data-go="1">Выбрать дату и время <span aria-hidden="true">→</span></button>' +
        '</div>' +
      '</div>' +
      /* Шаг 2 */
      '<div class="bk__pane" data-pane="1" tabindex="-1" hidden>' +
        '<div class="bk__label"><span>Выберите день</span><span class="bk__hint" data-days-hint></span></div>' +
        '<div class="bk__days" data-days role="group" aria-label="Дни для записи"></div>' +
        '<div class="bk__label"><span>Свободное время</span><span class="bk__hint" data-slots-hint></span></div>' +
        '<div class="bk__slots" data-slots role="group" aria-label="Свободные слоты"></div>' +
        '<div class="bk__empty" data-slots-empty hidden></div>' +
        '<div class="bk__legend"><span><i class="free"></i>свободно</span><span><i class="busy"></i>занято</span><span><i class="sel"></i>ваш выбор</span></div>' +
        '<div class="bk__actions">' +
          '<button type="button" class="bk__back" data-go="0">← Назад</button>' +
          '<button type="button" class="bk-btn bk-btn--primary" data-go="2" data-next-time disabled>Продолжить <span aria-hidden="true">→</span></button>' +
        '</div>' +
      '</div>' +
      /* Шаг 3 */
      '<div class="bk__pane" data-pane="2" tabindex="-1" hidden>' +
        '<div class="bk__label"><span>Проверьте детали и оставьте контакты</span><span class="bk__hint">Шаг 3 из 3</span></div>' +
        '<div class="bk__summary" data-summary></div>' +
        '<div class="bk__fields">' +
          '<label class="bk__field"><span>Ваше имя</span><input type="text" name="bk-name" autocomplete="name" placeholder="Как к вам обращаться" maxlength="60" data-name><span class="bk__field-err" data-err-name>Укажите имя</span></label>' +
          '<label class="bk__field"><span>Телефон</span><input type="tel" name="bk-phone" autocomplete="tel" inputmode="tel" placeholder="+7 (___) ___-__-__" data-phone><span class="bk__field-err" data-err-phone>Введите телефон полностью</span></label>' +
        '</div>' +
        '<label class="bk__consent" data-consent-wrap><input type="checkbox" data-consent><span>Согласен с <button type="button" class="bk__linkbtn" data-doc="' + esc((C.docs && C.docs.consent) || '../shared/docs/consent-pd.pdf') + '" data-doc-title="Согласие на обработку персональных данных">согласием на обработку персональных данных</button> и <button type="button" class="bk__linkbtn" data-doc="' + esc((C.docs && C.docs.privacy) || '../shared/docs/privacy-policy.pdf') + '" data-doc-title="Политика обработки персональных данных">политикой конфиденциальности</button></span></label>' +
        '<div class="bk__submit-err" data-submit-err></div>' +
        '<div class="bk__actions">' +
          '<button type="button" class="bk__back" data-go="1">← Назад</button>' +
          '<button type="button" class="bk-btn bk-btn--primary" data-submit>Записаться на приём</button>' +
        '</div>' +
        '<p class="bk__note">Нажимая «Записаться на приём», вы соглашаетесь на обработку персональных данных. Администратор перезвонит, чтобы подтвердить запись.</p>' +
      '</div>' +
      /* Шаг 4 */
      '<div class="bk__pane bk__pane--done" data-pane="3" tabindex="-1" hidden>' +
        '<div class="bk__done-icon" aria-hidden="true">✓</div>' +
        '<h3 data-done-title>Заявка на запись принята</h3>' +
        '<p class="bk__done-text" data-done-text></p>' +
        '<div class="bk__summary" data-done-summary></div>' +
        '<div class="bk__actions">' +
          '<button type="button" class="bk-btn bk-btn--ghost" data-reset>Записаться ещё раз</button>' +
          '<a class="bk-btn bk-btn--primary" href="' + esc(C.phoneHref || 'tel:+74012766670') + '">Позвонить в клинику</a>' +
        '</div>' +
      '</div>';
    this.els = {
      steps: Array.prototype.slice.call(this.root.querySelectorAll('.bk__step')),
      panes: Array.prototype.slice.call(this.root.querySelectorAll('.bk__pane')),
      services: this.root.querySelector('[data-services]'),
      doctors: this.root.querySelector('[data-doctors]'),
      docHint: this.root.querySelector('[data-doc-hint]'),
      days: this.root.querySelector('[data-days]'),
      daysHint: this.root.querySelector('[data-days-hint]'),
      slots: this.root.querySelector('[data-slots]'),
      slotsHint: this.root.querySelector('[data-slots-hint]'),
      slotsEmpty: this.root.querySelector('[data-slots-empty]'),
      nextTime: this.root.querySelector('[data-next-time]'),
      summary: this.root.querySelector('[data-summary]'),
      doneSummary: this.root.querySelector('[data-done-summary]'),
      doneTitle: this.root.querySelector('[data-done-title]'),
      doneText: this.root.querySelector('[data-done-text]'),
      name: this.root.querySelector('[data-name]'),
      phone: this.root.querySelector('[data-phone]'),
      consent: this.root.querySelector('[data-consent]'),
      consentWrap: this.root.querySelector('[data-consent-wrap]'),
      errName: this.root.querySelector('[data-err-name]'),
      errPhone: this.root.querySelector('[data-err-phone]'),
      submitErr: this.root.querySelector('[data-submit-err]'),
      booked: loadBooked()
    };
  };

  BookingWidget.prototype.bind = function () {
    var self = this;
    this.root.addEventListener('click', function (e) {
      var t = e.target.closest('button, [data-go]');
      if (!t || !self.root.contains(t)) return;

      if (t.hasAttribute('data-service')) {
        self.state.service = t.getAttribute('data-service');
        var q = self.qualifiedDoctors(self.state.service).map(function (d) { return d.id; });
        if (self.state.doctor !== 'any' && q.indexOf(self.state.doctor) === -1) self.state.doctor = 'any';
        self.state.date = null; self.state.time = null; self.state.assigned = null;
        self.renderServices(); self.renderDoctors();
        return;
      }
      if (t.hasAttribute('data-doctor')) {
        self.state.doctor = t.getAttribute('data-doctor');
        self.state.date = null; self.state.time = null; self.state.assigned = null;
        self.renderDoctors();
        return;
      }
      if (t.hasAttribute('data-day')) {
        if (t.disabled) return;
        self.state.date = t.getAttribute('data-day');
        self.state.time = null; self.state.assigned = null;
        self.renderDays(); self.renderSlots();
        return;
      }
      if (t.hasAttribute('data-slot')) {
        if (t.disabled) return;
        self.state.time = +t.getAttribute('data-slot');
        // если выбран «любой врач» — назначаем конкретного свободного
        self.state.assigned = self.resolveDoctor(self.state.date, self.state.time);
        self.renderSlots();
        self.renderSummary(self.els.summary);
        self.els.nextTime.disabled = self.state.time == null;
        return;
      }
      if (t.hasAttribute('data-go')) {
        var to = +t.getAttribute('data-go');
        if (to === 2 && self.state.time == null) return;
        self.showStep(to);
        return;
      }
      if (t.hasAttribute('data-submit')) { self.submit(); return; }
      if (t.hasAttribute('data-reset')) { self.reset(); return; }
    });

    // «любой врач» карточка
    this.root.addEventListener('keydown', function (e) {
      if ((e.key === 'Enter' || e.key === ' ') && e.target.matches && e.target.matches('.bk-opt, .bk-day, .bk-slot')) {
        // нативные button обрабатывают сами
      }
    });

    this.els.phone.addEventListener('input', function () { self.els.phone.value = formatPhone(self.els.phone.value); });
    this.els.name.addEventListener('input', function () { self.els.name.classList.remove('is-invalid'); self.els.errName.classList.remove('is-visible'); });
    this.els.phone.addEventListener('input', function () { self.els.phone.classList.remove('is-invalid'); self.els.errPhone.classList.remove('is-visible'); });
    this.els.consent.addEventListener('change', function () { self.els.consentWrap.classList.remove('is-invalid'); });
  };

  BookingWidget.prototype.resolveDoctor = function (iso, time) {
    if (this.state.doctor !== 'any') return this.state.doctor;
    var date = parseISO(iso);
    var q = this.qualifiedDoctors(this.state.service);
    for (var i = 0; i < q.length; i++) {
      var slots = slotsForDoctor(q[i].id, date, this.els.booked);
      for (var j = 0; j < slots.length; j++) {
        if (slots[j].time === time && !slots[j].busy) return q[i].id;
      }
    }
    return q.length ? q[0].id : null;
  };

  /** Свободные слоты на дату с учётом выбора врача (или объединение по профильным врачам) */
  BookingWidget.prototype.slotsForDate = function (date) {
    var booked = this.els.booked;
    if (this.state.doctor !== 'any') return slotsForDoctor(this.state.doctor, date, booked);
    var q = this.qualifiedDoctors(this.state.service);
    var byTime = {};
    q.forEach(function (d) {
      slotsForDoctor(d.id, date, booked).forEach(function (s) {
        if (!byTime[s.time] || (!s.busy && byTime[s.time].busy)) byTime[s.time] = s;
      });
    });
    return Object.keys(byTime).map(function (k) { return byTime[k]; }).sort(function (a, b) { return a.time - b.time; });
  };

  BookingWidget.prototype.renderServices = function () {
    var self = this;
    var opts = [{ id: 'consult' }].concat(SERVICES);
    this.els.services.innerHTML = opts.map(function (s) {
      var id = s.id;
      var label = SHORT[id] || s.title;
      var sel = self.state.service === id;
      return '<button type="button" class="bk-opt' + (id === 'consult' ? ' bk-opt--consult' : '') + (sel ? ' is-selected' : '') + '" data-service="' + id + '" aria-pressed="' + sel + '"><span class="bk-opt__dot" aria-hidden="true"></span><span>' + esc(label) + '</span></button>';
    }).join('');
  };

  BookingWidget.prototype.renderDoctors = function () {
    var self = this;
    var q = this.qualifiedDoctors(this.state.service);
    var anyLabel = (this.state.service === 'consult' || q.length === this.bookableDoctors().length) ? 'Любой свободный специалист' : 'Любой профильный врач';
    var html = '<button type="button" class="bk-doc bk-doc--any' + (this.state.doctor === 'any' ? ' is-selected' : '') + '" data-doctor="any" aria-pressed="' + (this.state.doctor === 'any') + '">' +
      '<span class="bk-doc__ico" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l1.9 4.6L19 9l-4 3.2L16.2 18 12 15.2 7.8 18 9 12.2 5 9l5.1-1.4z"/></svg></span>' +
      '<span class="bk-doc__txt"><span class="bk-doc__name">' + anyLabel + '</span><span class="bk-doc__role">Подберём врача под ваш запрос</span></span></button>';
    html += q.map(function (d) {
      var sel = self.state.doctor === d.id;
      return '<button type="button" class="bk-doc' + (sel ? ' is-selected' : '') + '" data-doctor="' + d.id + '" aria-pressed="' + sel + '">' +
        (d.photo ? '<img src="' + esc(C.imgBase || '../shared/img/') + esc(d.photo) + '" alt="" loading="lazy">' : '') +
        '<span class="bk-doc__txt"><span class="bk-doc__name">' + esc(d.shortName || d.name) + '</span><span class="bk-doc__role">' + esc(d.role) + '</span></span></button>';
    }).join('');
    this.els.doctors.innerHTML = html;
    this.els.docHint.textContent = this.state.doctor === 'any' ? 'Покажем окна всех профильных врачей' : 'График выбранного врача';
  };

  BookingWidget.prototype.renderDays = function () {
    var today = new Date();
    var html = '';
    var count = 0, firstAvail = null;
    for (var i = 0; i < DAYS_AHEAD; i++) {
      var d = addDays(today, i);
      var iso = isoDate(d);
      var slots = this.slotsForDate(d);
      var hasFree = slots.some(function (s) { return !s.busy; });
      if (hasFree) { count++; if (!firstAvail) firstAvail = iso; }
      var sel = this.state.date === iso;
      var label = d.getDate() + ' ' + MON[d.getMonth()] + ', ' + WD[d.getDay()] + (hasFree ? ', есть свободные окна' : ', записи нет');
      html += '<button type="button" class="bk-day' + (sel ? ' is-selected' : '') + (i === 0 ? ' is-today' : '') + '" data-day="' + iso + '"' + (hasFree ? '' : ' disabled') + ' aria-pressed="' + sel + '" aria-label="' + esc(label) + '">' +
        '<span class="bk-day__wd">' + (i === 0 ? 'сегодня' : WD_SHORT[d.getDay()]) + '</span>' +
        '<span class="bk-day__d">' + d.getDate() + '</span>' +
        '<span class="bk-day__m">' + MON_SHORT[d.getMonth()] + '</span>' +
        '<span class="bk-day__dot' + (hasFree ? '' : ' bk-day__dot--off') + '" aria-hidden="true"></span></button>';
    }
    this.els.days.innerHTML = html;
    this.els.daysHint.textContent = 'Свободно дней: ' + count + ' из ' + DAYS_AHEAD;
    return firstAvail;
  };

  BookingWidget.prototype.renderSlots = function () {
    var self = this;
    var empty = this.els.slotsEmpty;
    if (!this.state.date) {
      this.els.slots.innerHTML = '';
      empty.hidden = false; empty.textContent = 'Выберите день — покажем свободные окна.';
      this.els.slotsHint.textContent = '';
      this.els.nextTime.disabled = true;
      return;
    }
    var date = parseISO(this.state.date);
    var slots = this.slotsForDate(date);
    var free = slots.filter(function (s) { return !s.busy; }).length;
    var docName = this.state.doctor === 'any' ? 'у профильных врачей' : (this.doctorById(this.state.doctor) || {}).shortName || '';
    this.els.slotsHint.textContent = free ? ('Свободно ' + free + ' ' + plural(free, 'окно', 'окна', 'окон') + ' · ' + docName) : '';
    if (!slots.length || !free) {
      this.els.slots.innerHTML = '';
      empty.hidden = false;
      empty.textContent = this.state.doctor === 'any'
        ? 'В этот день свободных окон нет. Выберите другую дату.'
        : 'Врач не принимает в этот день. Выберите другую дату или другого специалиста.';
      this.els.nextTime.disabled = true;
      return;
    }
    empty.hidden = true;
    this.els.slots.innerHTML = slots.map(function (s) {
      var sel = self.state.time === s.time;
      return '<button type="button" class="bk-slot' + (sel ? ' is-selected' : '') + '" data-slot="' + s.time + '"' + (s.busy ? ' disabled' : '') + ' aria-pressed="' + sel + '" aria-label="' + s.label + (s.busy ? ' — занято' : ' — свободно') + '">' + s.label + '</button>';
    }).join('');
    this.els.nextTime.disabled = this.state.time == null;
  };

  BookingWidget.prototype.summaryRows = function () {
    var st = this.state;
    var svc = this.serviceById(st.service);
    var doc = this.doctorById(st.doctor === 'any' ? st.assigned : st.doctor) || null;
    var rows = [];
    rows.push(['Услуга', svc ? (SHORT[svc.id] || svc.title) : '—']);
    rows.push(['Врач', doc ? doc.name : 'Подберёт администратор']);
    if (st.date) rows.push(['Дата', humanDate(st.date)]);
    if (st.time != null) rows.push(['Время', fmtTime(st.time)]);
    rows.push(['Адрес', C.address || 'г. Калининград, ул. Некрасова, д. 3']);
    return rows;
  };

  BookingWidget.prototype.renderSummary = function (el) {
    el.innerHTML = this.summaryRows().map(function (r) {
      return '<div class="bk__summary-row"><span>' + esc(r[0]) + '</span><b>' + esc(r[1]) + '</b></div>';
    }).join('');
  };

  BookingWidget.prototype.showStep = function (n) {
    this.state.step = n;
    if (n === 1) {
      // при входе на шаг даты: если дата не выбрана — выбираем первый доступный день
      var first = null;
      if (!this.state.date) {
        for (var i = 0; i < DAYS_AHEAD; i++) {
          var d = addDays(new Date(), i);
          if (this.slotsForDate(d).some(function (s) { return !s.busy; })) { first = isoDate(d); break; }
        }
        this.state.date = first;
      } else {
        var cur = parseISO(this.state.date);
        if (!this.slotsForDate(cur).some(function (s) { return !s.busy; })) {
          this.state.date = null;
          for (var k = 0; k < DAYS_AHEAD; k++) {
            var dd = addDays(new Date(), k);
            if (this.slotsForDate(dd).some(function (s) { return !s.busy; })) { this.state.date = isoDate(dd); break; }
          }
        }
      }
      this.renderDays();
      this.renderSlots();
    }
    if (n === 2) this.renderSummary(this.els.summary);
    this.els.panes.forEach(function (p, i) { p.hidden = i !== n; });
    this.els.steps.forEach(function (s, i) {
      s.classList.toggle('is-active', i === n);
      s.classList.toggle('is-done', i < n);
      if (i === n) s.setAttribute('aria-current', 'step'); else s.removeAttribute('aria-current');
    });
    var pane = this.els.panes[n];
    if (pane && n !== 2) pane.focus && pane.focus({ preventScroll: true });
  };

  BookingWidget.prototype.submit = function () {
    var self = this, st = this.state, els = this.els;
    var ok = true;
    els.errName.classList.remove('is-visible'); els.errPhone.classList.remove('is-visible');
    els.name.classList.remove('is-invalid'); els.phone.classList.remove('is-invalid');
    els.consentWrap.classList.remove('is-invalid'); els.submitErr.classList.remove('is-visible');
    if (els.name.value.trim().length < 2) { ok = false; els.name.classList.add('is-invalid'); els.errName.classList.add('is-visible'); }
    var digits = els.phone.value.replace(/\D/g, '');
    if (digits.length !== 11) { ok = false; els.phone.classList.add('is-invalid'); els.errPhone.classList.add('is-visible'); }
    if (!els.consent.checked) { ok = false; els.consentWrap.classList.add('is-invalid'); }
    if (!ok) return;
    if (st.date == null || st.time == null) { this.showStep(1); return; }

    var svc = this.serviceById(st.service);
    var docId = st.doctor === 'any' ? (st.assigned || this.resolveDoctor(st.date, st.time)) : st.doctor;
    var doc = this.doctorById(docId);
    var req = {
      id: 'req_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
      serviceId: st.service, serviceTitle: svc ? svc.title : '',
      doctorId: docId, doctorName: doc ? doc.name : '',
      date: st.date, time: fmtTime(st.time), slotMinutes: SLOT_MIN,
      name: els.name.value.trim(), phone: els.phone.value.trim(),
      createdAt: new Date().toISOString(), status: 'new'
    };
    // сохраняем локально
    try {
      var all = JSON.parse(localStorage.getItem(STORE_REQ) || '[]');
      all.push(req);
      localStorage.setItem(STORE_REQ, JSON.stringify(all));
    } catch (e) {}
    if (docId) {
      this.els.booked.push(docId + '|' + st.date + '|' + st.time);
      saveBooked(this.els.booked);
    }
    // боевая отправка (если задан endpoint)
    if (window.BOOKING_ENDPOINT) {
      try {
        fetch(window.BOOKING_ENDPOINT, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(req) }).catch(function () {});
      } catch (e) {}
    }
    // экран успеха
    els.doneTitle.textContent = 'Заявка на запись принята';
    els.doneText.textContent = (req.name.split(' ')[0] || '') + ', спасибо! Администратор клиники перезвонит в течение 15 минут в рабочее время, чтобы подтвердить запись и ответить на вопросы.';
    els.doneSummary.innerHTML = [
      ['Услуга', SHORT[req.serviceId] || req.serviceTitle || '—'],
      ['Врач', doc ? doc.name : 'Подберёт администратор'],
      ['Дата и время', humanDate(req.date) + ', ' + req.time],
      ['Телефон', req.phone],
      ['Адрес', C.address || '']
    ].map(function (r) { return '<div class="bk__summary-row"><span>' + esc(r[0]) + '</span><b>' + esc(r[1]) + '</b></div>'; }).join('');
    this.els.booked = loadBooked();
    this.showStep(3);
    this.root.dispatchEvent(new CustomEvent('bk:submit', { detail: req, bubbles: true }));
    showToast('Заявка сохранена — администратор свяжется с вами');
  };

  BookingWidget.prototype.reset = function () {
    this.state = { step: 0, service: 'consult', doctor: 'any', date: null, time: null, assigned: null };
    this.els.name.value = ''; this.els.phone.value = ''; this.els.consent.checked = false;
    this.els.name.classList.remove('is-invalid'); this.els.phone.classList.remove('is-invalid');
    this.els.errName.classList.remove('is-visible'); this.els.errPhone.classList.remove('is-visible');
    this.renderServices(); this.renderDoctors(); this.showStep(0);
  };

  /** Предвыбор услуги/врача из карточек и модальных окон */
  BookingWidget.prototype.preselect = function (opts) {
    opts = opts || {};
    if (opts.service) {
      var exists = opts.service === 'consult' || SERVICES.some(function (s) { return s.id === opts.service; });
      if (exists) this.state.service = opts.service;
    }
    if (opts.doctor) {
      var q = this.qualifiedDoctors(this.state.service).map(function (d) { return d.id; });
      if (q.indexOf(opts.doctor) !== -1) this.state.doctor = opts.doctor;
    }
    this.state.date = null; this.state.time = null; this.state.assigned = null;
    this.renderServices(); this.renderDoctors(); this.showStep(0);
    var target = this.root.closest('[data-booking-section]') || this.root;
    var y = target.getBoundingClientRect().top + window.pageYOffset - 84;
    window.scrollTo({ top: y, behavior: 'smooth' });
    this.root.classList.remove('is-flash'); void this.root.offsetWidth; this.root.classList.add('is-flash');
  };

  /* ---------- утилиты ---------- */
  function plural(n, one, few, many) {
    var n10 = n % 10, n100 = n % 100;
    if (n10 === 1 && n100 !== 11) return one;
    if (n10 >= 2 && n10 <= 4 && (n100 < 12 || n100 > 14)) return few;
    return many;
  }
  function formatPhone(v) {
    var d = v.replace(/\D/g, '');
    if (!d) return '';
    if (d[0] === '8') d = '7' + d.slice(1);
    if (d[0] !== '7') d = '7' + d;
    d = d.slice(0, 11);
    var out = '+7';
    if (d.length > 1) out += ' (' + d.slice(1, 4);
    if (d.length >= 4) out += ') ' + d.slice(4, 7);
    if (d.length >= 7) out += '-' + d.slice(7, 9);
    if (d.length >= 9) out += '-' + d.slice(9, 11);
    return out;
  }
  function showToast(msg) {
    var t = document.querySelector('.toast');
    if (!t) { t = document.createElement('div'); t.className = 'toast'; t.setAttribute('role', 'status'); document.body.appendChild(t); }
    t.textContent = msg; t.classList.add('is-on');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(function () { t.classList.remove('is-on'); }, 3800);
  }

  window.StomBooking = { init: initAll, Widget: BookingWidget, formatPhone: formatPhone, slotsForDoctor: slotsForDoctor, getShift: getShift };
  var instances = [];
  function initAll() {
    document.querySelectorAll('[data-booking]').forEach(function (el) {
      if (el.__bk) return;
      var w = new BookingWidget(el);
      el.__bk = w; instances.push(w);
    });
    window.booking = instances[0] || null;
    document.dispatchEvent(new CustomEvent('booking:ready', { detail: { instances: instances } }));
    // предвыбор услуги/врача из ссылки: index.html?book_service=terapiya#booking
    try {
      var q = new URLSearchParams(location.search);
      var bs = q.get('book_service'), bd = q.get('book_doctor');
      if ((bs || bd) && instances[0]) {
        setTimeout(function () { instances[0].preselect({ service: bs || undefined, doctor: bd || undefined }); }, 300);
      }
    } catch (e) {}
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initAll); else initAll();
})();
