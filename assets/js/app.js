/* ============================================================
   Сайт «Новые технологии» — общие сценарии: шапка, меню,
   поиск по документам и прайс-листу
   ============================================================ */
(function () {
  'use strict';

  /* ---------- шапка и мобильное меню ---------- */
  var header = document.getElementById('header');
  var burger = document.querySelector('[data-burger]');
  var nav = document.getElementById('nav');
  if (header && burger && nav) {
    var onScroll = function () { header.classList.toggle('is-scrolled', window.scrollY > 8); };
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
    var setNav = function (open) {
      nav.classList.toggle('is-open', open);
      burger.classList.toggle('is-open', open);
      burger.setAttribute('aria-expanded', String(open));
      burger.setAttribute('aria-label', open ? 'Закрыть меню' : 'Открыть меню');
      document.body.classList.toggle('nav-open', open);
    };
    burger.addEventListener('click', function () { setNav(!nav.classList.contains('is-open')); });
    nav.querySelectorAll('a').forEach(function (a) { a.addEventListener('click', function () { setNav(false); }); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && nav.classList.contains('is-open')) setNav(false); });
    document.addEventListener('click', function (e) {
      if (nav.classList.contains('is-open') && !nav.contains(e.target) && !burger.contains(e.target)) setNav(false);
    });
  }

  /* ---------- поиск по документам ---------- */
  var docSearch = document.querySelector('[data-docs-search]');
  if (docSearch) {
    var docItems = Array.prototype.slice.call(document.querySelectorAll('[data-doc-item]'));
    var docGroups = Array.prototype.slice.call(document.querySelectorAll('[data-doc-group]'));
    var docCount = document.querySelector('[data-docs-count]');
    var docEmpty = document.querySelector('[data-docs-empty]');
    var total = docItems.length;
    var applyDocs = function () {
      var q = docSearch.value.trim().toLowerCase();
      var shown = 0;
      docItems.forEach(function (it) {
        var hay = (it.textContent || '').toLowerCase();
        var ok = !q || hay.indexOf(q) !== -1;
        it.hidden = !ok;
        if (ok) shown++;
      });
      docGroups.forEach(function (g) {
        var any = g.querySelector('[data-doc-item]:not([hidden])');
        g.hidden = !any;
      });
      if (docCount) docCount.textContent = 'Показано ' + shown + ' из ' + total;
      if (docEmpty) docEmpty.hidden = shown !== 0;
    };
    docSearch.addEventListener('input', applyDocs);
  }

  /* ---------- прайс-лист: поиск и категории ---------- */
  var priceSearch = document.querySelector('[data-price-search]');
  if (priceSearch) {
    var rows = Array.prototype.slice.call(document.querySelectorAll('[data-price-row]'));
    var cats = Array.prototype.slice.call(document.querySelectorAll('[data-price-cat]'));
    var pCount = document.querySelector('[data-price-count]');
    var pEmpty = document.querySelector('[data-price-empty]');
    var chips = Array.prototype.slice.call(document.querySelectorAll('[data-price-jump]'));
    var pTotal = rows.length;

    var applyPrice = function () {
      var q = priceSearch.value.trim().toLowerCase();
      var terms = q.split(/\s+/).filter(Boolean);
      var shown = 0;
      rows.forEach(function (r) {
        var hay = r.getAttribute('data-search') || '';
        var ok = terms.every(function (t) { return hay.indexOf(t) !== -1; });
        r.hidden = !ok;
        if (ok) shown++;
      });
      cats.forEach(function (c) {
        var any = c.querySelector('[data-price-row]:not([hidden])');
        c.hidden = !any;
      });
      if (pCount) pCount.textContent = 'Показано ' + shown + ' из ' + pTotal;
      if (pEmpty) pEmpty.hidden = shown !== 0;
    };
    priceSearch.addEventListener('input', applyPrice);

    chips.forEach(function (chip) {
      chip.addEventListener('click', function () {
        var id = chip.getAttribute('data-price-jump');
        var el = document.getElementById(id);
        if (!el) return;
        chips.forEach(function (c) { c.classList.toggle('is-active', c === chip); });
        var y = el.getBoundingClientRect().top + window.pageYOffset - 158;
        window.scrollTo({ top: y, behavior: 'smooth' });
      });
    });
  }
})();
