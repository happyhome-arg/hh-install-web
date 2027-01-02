// hh_qr.js — Escáner de códigos QR con la cámara, para la versión web.
// Lo carga lib/core/utils/escaner_qr_web.dart y lo usa por window.hhQr.
// Dibuja su propia pantalla encima de la app. El lector es zxing (hh_zxing.js y
// hh_zxing.wasm, en el mismo sitio). Antes se probó jsQR y con poca luz no leía.
(function () {
  'use strict';
  var actual = null, cargaLector = null;

  function cargarLector() {
    return cargaLector || (cargaLector = new Promise(function (ok, mal) {
      var s = document.createElement('script');
      s.src = 'hh_zxing.js?v=1';
      s.onload = ok;
      s.onerror = function () { mal(new Error('lector')); };
      document.head.appendChild(s);
    }).then(function () {
      return window.ZXingWASM.prepareZXingModule({
        overrides: { locateFile: function () { return new URL('hh_zxing.wasm?v=1', document.baseURI).href; } },
        fireImmediately: true
      });
    }).catch(function (e) { cargaLector = null; throw e; }));
  }

  function el(tag, css, texto) {
    var e = document.createElement(tag);
    e.style.cssText = css;
    if (texto) e.textContent = texto;
    return e;
  }

  function mensajeCamara(e) {
    var n = e && e.name;
    if (n === 'NotAllowedError' || n === 'SecurityError') {
      return 'No hay permiso para usar la cámara. Activalo en los ajustes del navegador para esta página, o escribí el código abajo.';
    }
    if (n === 'NotFoundError' || n === 'OverconstrainedError') return 'No encontré una cámara. Escribí el código abajo.';
    if (n === 'NotReadableError') return 'Otra aplicación está usando la cámara. Cerrala y probá de nuevo, o escribí el código abajo.';
    return 'No se pudo abrir la cámara. Escribí el código abajo.';
  }

  // alLeer(texto) devuelve un JSON: {texto, tipo: ok|info|mal, contador, cerrar}
  function abrir(titulo, contador, alLeer) {
    cerrar();
    return new Promise(function (terminar) {
      var s = { vivo: true, stream: null, ultimo: null, visto: 0, audio: null, timer: null };
      var boton = 'font:600 16px Poppins,sans-serif;border:0;border-radius:12px;padding:12px 16px;';
      var capa = el('div', 'position:fixed;inset:0;z-index:2147483000;background:#111;color:#fff;display:flex;' +
        'flex-direction:column;font-family:"Nunito Sans",sans-serif;padding:env(safe-area-inset-top) 0 env(safe-area-inset-bottom)');
      capa.id = 'hh-qr';
      var arriba = el('div', 'display:flex;align-items:center;gap:12px;padding:12px 16px');
      var tit = el('div', 'flex:1;font:600 17px Poppins,sans-serif', titulo);
      var cont = el('div', 'font:700 17px Poppins,sans-serif', contador || '');
      cont.id = 'hh-qr-contador';
      var luz = el('button', boton + 'background:#333;color:#fff;padding:8px 12px;display:none', 'Luz');
      arriba.append(tit, cont, luz);
      var medio = el('div', 'position:relative;flex:1;min-height:0;overflow:hidden;background:#000');
      var video = el('video', 'width:100%;height:100%;object-fit:cover');
      video.setAttribute('playsinline', '');
      video.muted = true;
      var marco = el('div', 'position:absolute;left:50%;top:50%;width:min(62vw,280px);height:min(62vw,280px);' +
        'transform:translate(-50%,-50%);border:4px solid #fff;border-radius:20px;box-shadow:0 0 0 2000px rgba(0,0,0,.35)');
      medio.append(video, marco);
      var aviso = el('div', 'min-height:52px;padding:12px 16px;display:flex;align-items:center;justify-content:center;' +
        'text-align:center;font-weight:700;font-size:16px;background:#222', 'Apuntá al QR de la herramienta');
      aviso.id = 'hh-qr-aviso';
      aviso.setAttribute('role', 'status');
      var form = el('form', 'display:flex;gap:8px;padding:12px 16px 4px');
      var campo = el('input', 'flex:1;min-width:0;font-size:16px;padding:12px;border-radius:12px;border:1px solid #666;' +
        'background:#fff;color:#111');
      campo.placeholder = 'O escribí el código';
      campo.setAttribute('aria-label', 'Código de la herramienta');
      campo.autocomplete = 'off';
      campo.setAttribute('autocapitalize', 'characters');
      var ir = el('button', boton + 'background:#444;color:#fff', 'Buscar');
      ir.type = 'submit';
      form.append(campo, ir);
      var pie = el('div', 'padding:8px 16px 16px');
      var listo = el('button', boton + 'width:100%;background:#6C46FF;color:#fff', 'Listo');
      listo.id = 'hh-qr-listo';
      pie.append(listo);
      capa.append(arriba, medio, aviso, form, pie);
      // Que los toques y las teclas no le lleguen a la app que está abajo.
      ['keydown', 'keyup', 'keypress', 'pointerdown', 'pointerup', 'pointermove', 'touchstart', 'touchend', 'touchmove',
        'mousedown', 'mouseup', 'click', 'wheel'].forEach(function (t) {
        capa.addEventListener(t, function (ev) { ev.stopPropagation(); });
      });
      document.body.appendChild(capa);

      function despertarAudio() {
        try {
          s.audio = s.audio || new (window.AudioContext || window.webkitAudioContext)();
          if (s.audio.state === 'suspended') s.audio.resume();
        } catch (e) { /* sin sonido */ }
      }
      function sonar(tipo) {
        try {
          if (navigator.vibrate) navigator.vibrate(tipo === 'mal' ? [80, 60, 80] : 60);
          if (!s.audio || s.audio.state !== 'running') return;
          var o = s.audio.createOscillator(), g = s.audio.createGain(), t = s.audio.currentTime;
          o.frequency.value = tipo === 'ok' ? 1100 : (tipo === 'mal' ? 260 : 620);
          g.gain.setValueAtTime(0.25, t);
          g.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
          o.connect(g); g.connect(s.audio.destination);
          o.start(t); o.stop(t + 0.2);
        } catch (e) { /* sin sonido */ }
      }
      despertarAudio();
      capa.addEventListener('pointerdown', despertarAudio, true);

      function fin() {
        if (!s.vivo) return;
        s.vivo = false;
        clearTimeout(s.timer);
        if (s.stream) s.stream.getTracks().forEach(function (t) { t.stop(); });
        try { if (s.audio) s.audio.close(); } catch (e) { /* nada */ }
        capa.remove();
        if (actual === s) actual = null;
        terminar(null);
      }
      s.fin = fin;
      actual = s;

      function procesar(texto) {
        var r;
        try { r = JSON.parse(alLeer(texto)); } catch (e) { r = { texto: 'No se pudo leer ese código', tipo: 'mal' }; }
        var color = r.tipo === 'ok' ? '#1E8E4E' : (r.tipo === 'mal' ? '#B3261E' : '#8A5A00');
        aviso.textContent = r.texto;
        aviso.style.background = color;
        marco.style.borderColor = color;
        setTimeout(function () { marco.style.borderColor = '#fff'; }, 600);
        if (r.contador != null) cont.textContent = r.contador;
        sonar(r.tipo);
        if (r.cerrar) setTimeout(fin, 150);
      }

      listo.onclick = fin;
      form.onsubmit = function (ev) {
        ev.preventDefault();
        var t = campo.value.trim();
        if (!t) return;
        campo.value = '';
        procesar(t);
      };

      var lienzo = document.createElement('canvas');
      var ctx = lienzo.getContext('2d', { willReadFrequently: true });

      // Mira el cuadrado del centro: una vuelta entero y otra acercado.
      var acercar = false;
      function leer() {
        var w = video.videoWidth, h = video.videoHeight;
        if (!w || !h) return Promise.resolve(null);
        var lado = Math.min(w, h) * (acercar ? 0.6 : 1), px = Math.min(Math.round(lado), 800);
        acercar = !acercar;
        lienzo.width = lienzo.height = px;
        ctx.drawImage(video, (w - lado) / 2, (h - lado) / 2, lado, lado, 0, 0, px, px);
        return window.ZXingWASM.readBarcodes(ctx.getImageData(0, 0, px, px), {
          formats: ['QRCode'], tryHarder: true, maxNumberOfSymbols: 1
        }).then(function (r) { return r.length && r[0].isValid !== false && r[0].text ? r[0].text : null; });
      }

      function vuelta() {
        if (!s.vivo) return;
        leer().then(function (t) {
          if (!s.vivo) return;
          var ahora = Date.now();
          // El mismo QR quieto frente a la cámara cuenta una sola vez.
          if (t && (t !== s.ultimo || ahora - s.visto > 1500)) procesar(t);
          if (t) { s.ultimo = t; s.visto = ahora; }
        }, function () { /* un cuadro que falló: sigue */ }).then(function () {
          if (s.vivo) s.timer = setTimeout(vuelta, 60);
        });
      }

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        aviso.textContent = mensajeCamara(null);
        return;
      }
      navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }
      }).then(function (stream) {
        if (!s.vivo) { stream.getTracks().forEach(function (t) { t.stop(); }); return; }
        s.stream = stream;
        video.srcObject = stream;
        var pista = stream.getVideoTracks()[0];
        try {
          var puede = pista.getCapabilities ? pista.getCapabilities() : {};
          if (puede.torch) {
            var prendida = false;
            luz.style.display = '';
            luz.onclick = function () {
              prendida = !prendida;
              pista.applyConstraints({ advanced: [{ torch: prendida }] }).catch(function () {});
              luz.style.background = prendida ? '#6C46FF' : '#333';
            };
          }
        } catch (e) { /* sin luz */ }
        var p = video.play();
        if (p && p.catch) p.catch(function () {});
        return cargarLector().then(vuelta, function () {
          aviso.textContent = 'No se pudo cargar el lector. Revisá la conexión, o escribí el código abajo.';
        });
      }).catch(function (e) {
        if (s.vivo) { aviso.textContent = mensajeCamara(e); aviso.style.background = '#8A5A00'; }
      });
    });
  }

  function cerrar() { if (actual) actual.fin(); }

  window.hhQr = { abrir: abrir, cerrar: cerrar };
})();
