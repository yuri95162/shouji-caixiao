actions.openScan = () => startCamera(page);
async function startCamera(side) {
  const d = modal(
    side === 'stock' ? '扫码查库存' : side === 'in' ? '扫码入库' : '扫码出库',
    '<div class="viewfinder"><video playsinline muted autoplay></video><i></i></div><h3 id="scanGuide">正在打开相机…</h3><p id="readout" role="status"></p>',
    ib('torch', 'flashlight', '闪光灯') +
      (side === 'stock'
        ? ''
        : btn('swap', '切换为' + (side === 'in' ? '出库' : '入库'), 'arrow-left-right')) +
      btn('close', '完成', '', 'primary'),
    'camera',
  );
  const video = $('video', d),
    hint = $('#scanGuide'),
    output = $('#readout');
  let stream,
    active = true,
    timer,
    flash = false,
    detector,
    decoder,
    last = '',
    emptySince = null;
  const guide = () => {
    hint.textContent =
      side === 'stock'
        ? '对准设备序列号'
        : needsModel(side) && !prod(drafts.in.productId)
          ? '请扫描型号条码'
          : (needsModel(side) ? prod(drafts.in.productId).model + ' · ' : '') + '请扫描序列号';
  };
  d._cleanup = () => {
    active = false;
    clearTimeout(timer);
    stream?.getTracks().forEach((track) => track.stop());
    video.srcObject = null;
  };
  d._torch = async () => {
    const track = stream?.getVideoTracks()[0];
    check(track?.getCapabilities?.().torch, '此摄像头不支持闪光灯');
    try {
      await track.applyConstraints({ advanced: [{ torch: !flash }] });
    } catch {
      throw Error('此摄像头不支持闪光灯或切换失败');
    }
    flash = !flash;
    $('[data-act="torch"]', d).classList.toggle('accent', flash);
  };
  try {
    check(navigator.mediaDevices?.getUserMedia, '当前浏览器无法访问相机，请使用 HTTPS 网页或手动录入。');
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1600 } },
      audio: false,
    });
    if (!active) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }
    video.srcObject = stream;
    await video.play();
    if (!active) return;
    if (typeof window.BarcodeDetector === 'function') {
      try {
        detector = new BarcodeDetector();
      } catch {}
    }
    let misses = 0;
    async function decode() {
      if (detector) {
        try {
          const value = (await detector.detect(video))[0]?.rawValue;
          if (value) {
            misses = 0;
            return value;
          }
          // Some native detectors recognize only a subset of label formats.
          if (++misses % 3 !== 0) return '';
        } catch {
          detector = null;
        }
      }
      decoder ??= new ZXing.BrowserMultiFormatReader();
      try {
        return decoder.decode(video)?.getText() || '';
      } catch {
        return '';
      }
    }
    guide();
    output.textContent = '请将条码放在画面中央，连续扫码时先移开上一张标签。';
    async function frame() {
      if (!active) return;
      try {
        const code = upper(await decode());
        if (!active) return;
        if (code) emptySince = null;
        else {
          emptySince ??= performance.now();
          if (performance.now() - emptySince >= 1800) last = '';
        }
        if (code && last !== code) {
          last = code;

          if (side === 'stock') {
            closeAll();
            go('stock', { q: code });
            return;
          }
          const match = needsModel(side) && !prod(drafts.in.productId);
          if (!match && needsModel(side)) check(code !== drafts.in.sku, '请扫描设备序列号');
          const result = match ? '已选 ' + matchProduct(code) : '已添加 ' + addSN(side, code).sn;
          output.className = 'up';
          output.textContent = result;
          guide();
          if (match) paintModel();
          else paintAdded();
          navigator.vibrate?.(45);
        }
      } catch (e) {
        output.className = 'down';
        output.textContent = e.message;
      }
      if (active) timer = setTimeout(frame, 180);
    }
    frame();
  } catch (e) {
    d._cleanup();
    if (!d.open) return;
    $('.viewfinder', d).hidden = true;
    hint.textContent = '相机不可用';
    output.textContent =
      e.name === 'NotAllowedError'
        ? '请允许相机权限，或关闭此窗口手动录入。'
        : e.name === 'NotFoundError'
          ? '未检测到摄像头，请使用扫码枪或手动录入。'
          : e.name === 'NotReadableError'
            ? '摄像头正被占用，请关闭其他应用后重试。'
            : '无法打开相机，请检查设备或手动录入。';
  }
}
actions.swap = () => {
  go(page === 'in' ? 'out' : 'in');
  startCamera(page);
};
actions.torch = () => topDialog()?._torch?.();
document.addEventListener('visibilitychange', () => {
  if (document.hidden && topDialog()?.classList.contains('camera')) closeTop();
});
