/* Chat do site: paste <script src="https://<crm>/webchat.js" data-chat="<chave>" async></script> before </body>. */
(function () {
  var script = document.currentScript;
  if (!script) return;
  var key = script.getAttribute('data-chat') || '';
  if (!/^[a-f0-9]{24}$/.test(key) || document.getElementById('crm-webchat-button')) return;
  var origin = new URL(script.src).origin;
  var color = script.getAttribute('data-color') || '#1f6f5c';
  var label = script.getAttribute('data-label') || 'Fale conosco';
  var open = false;
  var frame = null;

  var button = document.createElement('button');
  button.id = 'crm-webchat-button';
  button.type = 'button';
  button.textContent = label;
  button.setAttribute('aria-expanded', 'false');
  button.style.cssText = 'position:fixed;right:20px;bottom:20px;z-index:2147483000;border:0;border-radius:999px;padding:12px 18px;' +
    'font:600 15px/1.2 system-ui,sans-serif;color:#fff;background:' + color + ';box-shadow:0 6px 20px rgba(0,0,0,.2);cursor:pointer';

  function toggle() {
    open = !open;
    if (open && !frame) {
      frame = document.createElement('iframe');
      frame.src = origin + '/chat/' + key;
      frame.title = label;
      frame.style.cssText = 'position:fixed;right:20px;bottom:76px;z-index:2147483000;width:min(380px,calc(100vw - 40px));' +
        'height:min(560px,calc(100vh - 110px));border:0;border-radius:16px;box-shadow:0 12px 40px rgba(0,0,0,.25);background:#fff';
      document.body.appendChild(frame);
    }
    if (frame) frame.style.display = open ? 'block' : 'none';
    button.setAttribute('aria-expanded', open ? 'true' : 'false');
    button.textContent = open ? 'Fechar' : label;
  }

  button.addEventListener('click', toggle);
  document.body.appendChild(button);
})();
