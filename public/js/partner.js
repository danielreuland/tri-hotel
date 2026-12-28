// „Für Partner“: Angebot ohne Neuladen ins Formular übernehmen (Eingaben bleiben stehen). Ohne JavaScript erledigen das die Links selbst.
(function () {
  var input = document.querySelector('[data-offer-input]');
  if (!input) return;
  var chip = document.querySelector('[data-offer-chip]');
  function set(key, name) {
    input.value = key;
    chip.querySelector('[data-offer-label]').textContent = name;
    chip.hidden = !key;
  }
  function toForm() {
    document.getElementById('anfrage').scrollIntoView();
    document.getElementById('p-name').focus({ preventScroll: true });
  }
  document.querySelectorAll('[data-offer]').forEach(function (a) {
    a.addEventListener('click', function (e) {
      if (e.ctrlKey || e.metaKey || e.shiftKey || e.button) return;
      e.preventDefault();
      if (a.getAttribute('data-offer')) set(a.getAttribute('data-offer'), a.getAttribute('data-offer-name'));
      toForm();
    });
  });
  chip.querySelector('[data-offer-remove]').addEventListener('click', function (e) {
    e.preventDefault();
    set('', '');
    toForm();
  });
})();
