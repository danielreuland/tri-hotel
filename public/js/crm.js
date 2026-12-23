// CRM: Dialoge öffnen und schließen (<button data-dialog="id">, <button data-close>)
document.addEventListener('click', function (e) {
  var open = e.target.closest('[data-dialog]');
  if (open) {
    var d = document.getElementById(open.getAttribute('data-dialog'));
    if (d) d.showModal();
    return;
  }
  var close = e.target.closest('[data-close]');
  if (close) close.closest('dialog').close();
});
