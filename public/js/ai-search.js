// KI-Suche: Text ohne Seitenwechsel auswerten lassen und danach zum Ergebnis gehen. Der Text bleibt im Browser
// (sessionStorage, bis der Tab geschlossen wird) und steht nie in der Adresse – nur eine Zufallskennung hinter dem #.
(function () {
  var KEY = 'ki-suche-';
  var id = (/^#s=([a-z0-9]{1,12})$/.exec(location.hash) || [])[1] || null;
  function load(k) { try { return k && sessionStorage.getItem(KEY + k); } catch (e) { return null; } }
  function save(k, v) { try { sessionStorage.setItem(KEY + k, v); return true; } catch (e) { return false; } }
  var text = load(id);

  var form = document.querySelector('form[data-ask]');
  if (form) {
    var area = form.querySelector('textarea'), btn = form.querySelector('button[type=submit]');
    var err = form.querySelector('[data-ask-error]'), status = form.querySelector('[data-ask-status]');
    var busy = false;
    var setBusy = function (on) { busy = on; btn.disabled = on; status.textContent = on ? 'Einen Moment, wir werten deinen Text aus …' : ''; };
    if (text && !area.value) { area.value = text; area.focus(); }
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var value = area.value.trim();
      if (busy || !value) return;
      err.hidden = true;
      setBusy(true);
      fetch(form.action, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ text: value }) })
        .then(function (r) { return r.json(); })
        .then(function (d) {
          if (!d.url) throw new Error(d.error || '');
          var k = Math.random().toString(36).slice(2, 10);
          location.href = d.url + (save(k, value) ? '#s=' + k : '');
        })
        .catch(function (x) {
          setBusy(false);
          // Eigene Meldung vom Server; Netzfehler und unlesbare Antworten bekommen einen festen Satz
          err.textContent = x && x.constructor === Error && x.message ? x.message : 'Das hat gerade nicht geklappt. Bitte versuche es noch einmal.';
          err.hidden = false;
        });
    });
    // Zurück-Taste: Seite aus dem Zwischenspeicher wieder bedienbar machen
    addEventListener('pageshow', function (e) { if (e.persisted) setBusy(false); });
    var ex = document.querySelector('[data-ask-examples]');
    if (ex) {
      ex.hidden = false;
      ex.addEventListener('click', function (e) {
        var b = e.target.closest('button');
        if (!b || busy) return;
        area.value = b.textContent;
        form.requestSubmit();
      });
    }
  }

  // Ergebnis: eigenen Text zeigen und die Kennung an alle weiteren Links hängen
  var asked = document.querySelector('[data-asked]');
  if (asked && text) {
    asked.textContent = text;
    asked.hidden = false;
    document.querySelector('[data-ask-edit]').textContent = 'Ändern';
    document.querySelectorAll('a[data-keep]').forEach(function (a) { a.href += '#s=' + id; });
    document.querySelectorAll('form[data-keep]').forEach(function (f) { f.action += '#s=' + id; });
  }

  // Lange Liste: zuerst 8 Treffer
  var list = document.querySelector('[data-ask-list]'), more = document.querySelector('[data-ask-more]');
  if (list && more && list.children.length > 10) {
    var rest = [].slice.call(list.children, 8);
    rest.forEach(function (li) { li.hidden = true; });
    var b = more.querySelector('button');
    b.textContent = 'Weitere ' + rest.length + ' anzeigen';
    more.hidden = false;
    b.addEventListener('click', function () {
      rest.forEach(function (li) { li.hidden = false; });
      more.hidden = true;
      rest[0].querySelector('a').focus();
    });
  }
})();
