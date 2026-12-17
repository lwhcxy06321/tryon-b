/* 影随试衣 · B 线（照片级 AI 试穿）前端逻辑
 * 纯静态：页面直接调用火山方舟 Seedream 图像编辑接口，不需要自建后端。
 * 没有 API Key 时进入演示模式：用示例人物 + 示例单品可看预生成结果。
 */
(() => {
  'use strict';

  // ---------- 常量 ----------
  const SLOT_DEFS = [
    { id: 'top',    label: '上衣', en: 'TOP',    hint: 'T恤 · 卫衣 · 毛衣 · 衬衫' },
    { id: 'coat',   label: '外套', en: 'OUTER',  hint: '夹克 · 棉服 · 西装 · 风衣' },
    { id: 'bottom', label: '下装', en: 'BOTTOM', hint: '牛仔裤 · 西裤 · 短裤 · 半身裙' },
    { id: 'shoes',  label: '鞋子', en: 'SHOES',  hint: '运动鞋 · 皮鞋 · 靴子' }
  ];

  const MODELS = [
    { id: 'doubao-seedream-4-5-251128',   name: 'Seedream 4.5 ｜ 推荐 · 新用户 200 张免费 · 0.25 元/张', price: 0.25 },
    { id: 'doubao-seedream-5-0-pro-260628', name: 'Seedream 5.0 Pro ｜ 最精细 · 1K 0.30 元 / 2K 0.60 元', price: 0.30 },
    { id: 'doubao-seedream-5-5-261028',   name: 'Seedream 5.5 ｜ 最新 · 约 0.38 元/张（含输入图）', price: 0.38 },
    { id: 'doubao-seedream-4-0-250828',   name: 'Seedream 4.0 ｜ 经典 · 0.20 元/张 · 新用户 200 张免费', price: 0.20 },
    { id: 'doubao-seedream-5-0-260128',   name: 'Seedream 5.0 Lite ｜ 0.22 元/张', price: 0.22 }
  ];

  const API_URL = 'https://ark.cn-beijing.volces.com/api/v3/images/generations';
  const LS_CONFIG = 'tryon-b.config.v1';
  const LS_HISTORY = 'tryon-b.history.v1';
  const MAX_EDGE = { person: 1536, garment: 1024 };

  // ---------- 状态 ----------
  const state = {
    config: { apiKey: '', model: MODELS[0].id, size: '2K' },
    person: null,                        // { src, demo }
    slots: { top: null, coat: null, bottom: null, shoes: null },  // { src, demo, label }
    demo: null,                          // demo/manifest.json
    busy: false,
    history: []
  };

  const $ = id => document.getElementById(id);

  // ---------- 配置 ----------
  function loadConfig() {
    try {
      const raw = localStorage.getItem(LS_CONFIG);
      if (raw) Object.assign(state.config, JSON.parse(raw));
    } catch (e) { /* ignore */ }
  }
  function saveConfig() {
    try { localStorage.setItem(LS_CONFIG, JSON.stringify(state.config)); } catch (e) { /* ignore */ }
  }
  function currentModel() {
    return MODELS.find(m => m.id === state.config.model) || MODELS[0];
  }

  // ---------- 工具 ----------
  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('图片加载失败'));
      img.src = src;
    });
  }

  // 压缩到指定最长边，输出 JPEG（透明区域按白底处理，避免 PNG 透明变黑）
  async function toDataUrl(src, maxEdge, quality = 0.92) {
    const img = await loadImage(src);
    const scale = Math.min(1, maxEdge / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * scale));
    const h = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    return canvas.toDataURL('image/jpeg', quality);
  }

  function fileToDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error('读取文件失败'));
      reader.readAsDataURL(file);
    });
  }

  function setNote(text, kind = '') {
    const el = $('resultNote');
    if (!text) { el.hidden = true; el.innerHTML = ''; return; }
    el.hidden = false;
    el.className = 'note' + (kind ? ' ' + kind : '');
    el.innerHTML = text;
  }

  // ---------- 提示词 ----------
  function buildPrompt(garments, opts = {}) {
    const order = ['top', 'coat', 'bottom', 'shoes'];
    const nameMap = { top: '上衣', coat: '外套', bottom: '下装', shoes: '鞋子' };
    const refs = [];
    const map = {};
    let idx = 2;
    for (const k of order) {
      if (garments[k]) { map[k] = idx; refs.push(`图${idx}是${nameMap[k]}`); idx++; }
    }
    const actions = [];
    if (map.top) actions.push(`把图1人物身上的上衣换成图${map.top}的这件上衣`);
    if (map.coat) actions.push(`在图1人物身上穿上图${map.coat}的这件外套`);
    if (map.bottom) actions.push(`把图1人物身上的下装换成图${map.bottom}的这件下装`);
    if (map.shoes) actions.push(`把图1人物脚上的鞋子换成图${map.shoes}的这双鞋子`);

    return [
      `${opts.firstLine || '图1是一张人物照片'}，${refs.join('，')}。`,
      `请对图1${opts.ar ? '中的目标' : '人物'}完成换装：${actions.join('；').replace(/图1人物/g, opts.ar ? '图1中的主体' : '图1人物')}。`,
      '要求：',
      '1. 保持图1人物的脸、发型、肤色、体型、姿势、手部动作和背景环境不变，不要改变人物身份；',
      '2. 新换上的衣物要像真实穿着一样贴合身体：肩线、腰线、袖长、裤长、鞋码与人物姿势和透视一致；',
      '3. 布料有自然的褶皱、垂坠、阴影和明暗过渡，颜色、图案和款式忠实于对应参考图，不要改款；',
      '4. 成品质感是一张真实的手机或相机实拍照片，画面干净，不要添加文字、水印、拼贴或多余物品。',
      ...(opts.ar ? ['5. 保持图1的取景构图、拍摄角度、光线和地面/背景完全一致，只改变穿着的商品，看起来像 AR 实时合成一样自然；画面里不要出现手机边框、界面、文字或角标。'] : [])
    ].join('\n');
  }

  // ---------- 演示预设匹配 ----------
  function sameSlots(a, b) {
    const keys = ['top', 'coat', 'bottom', 'shoes'];
    return keys.every(k => (a[k] || null) === (b[k] || null));
  }

  function findDemoPreset() {
    if (!state.demo || !state.person || !state.person.demo) return null;
    const chosen = {};
    for (const s of SLOT_DEFS) {
      const cur = state.slots[s.id];
      if (!cur) continue;
      if (!cur.demo) return null;   // 混入了用户自己的单品 → 不走预生成示例
      chosen[s.id] = cur.src;
    }
    if (!Object.keys(chosen).length) return null;
    return (state.demo.presets || []).find(p => p.person === state.person.src && sameSlots(p.garments || {}, chosen)) || null;
  }

  // ---------- 渲染：单品槽 ----------
  function renderSlots() {
    const wrap = $('slots');
    wrap.innerHTML = '';
    for (const def of SLOT_DEFS) {
      const slot = state.slots[def.id];
      const card = document.createElement('div');
      card.className = 'slot' + (slot ? ' has-garment' : '');
      card.dataset.slot = def.id;

      const head = document.createElement('div');
      head.className = 'slot-head';
      head.innerHTML = `<span><span class="slot-title">${def.label}</span><span class="slot-en">${def.en}</span></span>`;
      const clear = document.createElement('button');
      clear.className = 'clear';
      clear.textContent = '清除';
      clear.hidden = !slot;
      clear.addEventListener('click', ev => {
        ev.stopPropagation();
        state.slots[def.id] = null;
        renderSlots();
        refreshButton();
      });
      head.appendChild(clear);

      const body = document.createElement('div');
      body.className = 'slot-body';
      body.title = '点击上传' + def.label;
      if (slot) {
        const img = document.createElement('img');
        img.src = slot.src;
        img.alt = def.label;
        body.appendChild(img);
      } else {
        const hint = document.createElement('div');
        hint.className = 'slot-hint';
        hint.innerHTML = `＋ ${def.hint}<br><span class="dim">点击上传 / 拖图进来</span>`;
        body.appendChild(hint);
      }
      body.addEventListener('click', () => pickFileForSlot(def.id));
      body.addEventListener('dragover', e => { e.preventDefault(); body.classList.add('dragover'); });
      body.addEventListener('dragleave', () => body.classList.remove('dragover'));
      body.addEventListener('drop', e => {
        e.preventDefault();
        body.classList.remove('dragover');
        const f = e.dataTransfer.files && e.dataTransfer.files[0];
        if (f) setSlotFromFile(def.id, f);
      });

      card.append(head, body);

      // 示例单品缩略图
      const samples = (state.demo && state.demo.garments && state.demo.garments[def.id]) || [];
      if (samples.length) {
        const row = document.createElement('div');
        row.className = 'slot-samples';
        const lab = document.createElement('span');
        lab.textContent = '示例：';
        row.appendChild(lab);
        for (const s of samples) {
          const t = document.createElement('img');
          t.className = 'sample-thumb';
          t.src = s.src;
          t.alt = s.label || def.label;
          t.title = s.label + '（点击选用）';
          t.addEventListener('click', () => {
            state.slots[def.id] = { src: s.src, demo: true, label: s.label || def.label };
            renderSlots();
            refreshButton();
          });
          row.appendChild(t);
        }
        card.appendChild(row);
      }
      wrap.appendChild(card);
    }
  }

  function pickFileForSlot(slotId) {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.onchange = () => { const f = input.files && input.files[0]; if (f) setSlotFromFile(slotId, f); };
    input.click();
  }

  async function setSlotFromFile(slotId, file) {
    if (!/^image\//.test(file.type)) { setNote('只能上传图片文件（jpg / png / webp）。', 'bad'); return; }
    try {
      const raw = await fileToDataUrl(file);
      state.slots[slotId] = { src: raw, demo: false, label: file.name };
      renderSlots();
      refreshButton();
      setNote('');
    } catch (e) { setNote('读取图片失败：' + e.message, 'bad'); }
  }

  // ---------- 人物 ----------
  function setPerson(src, demo, label) {
    state.person = { src, demo: !!demo, label: label || '' };
    const img = $('personPreview');
    img.src = src;
    img.hidden = false;
    $('personEmpty').hidden = true;
    $('personZone').classList.add('has-img');
    refreshButton();
  }

  function clearPerson() {
    state.person = null;
    $('personPreview').hidden = true;
    $('personEmpty').hidden = false;
    $('personZone').classList.remove('has-img');
    refreshButton();
  }

  async function setPersonFromFile(file) {
    if (!/^image\//.test(file.type)) { setNote('只能上传图片文件（jpg / png / webp）。', 'bad'); return; }
    try {
      const raw = await fileToDataUrl(file);
      setPerson(raw, false, file.name);
      setNote('');
    } catch (e) { setNote('读取图片失败：' + e.message, 'bad'); }
  }

  // ---------- 演示数据 ----------
  async function loadDemo() {
    try {
      const res = await fetch('demo/manifest.json', { cache: 'no-store' });
      if (!res.ok) return;
      state.demo = await res.json();
      renderSlots();
      renderDemoGallery();
      renderArRail();
      updateArScene();
      refreshButton();
    } catch (e) { /* 没有示例数据也能用 */ }
  }

  function renderDemoGallery() {
    const sec = $('demoSection');
    const gallery = $('demoGallery');
    if (!state.demo || !state.demo.presets || !state.demo.presets.length) { sec.hidden = true; return; }
    sec.hidden = false;
    gallery.innerHTML = '';
    for (const p of state.demo.presets) {
      const fig = document.createElement('figure');
      const img = document.createElement('img');
      img.src = p.result;
      img.alt = p.title || '示例';
      img.loading = 'lazy';
      img.addEventListener('click', () => openLightbox(p.result));
      const cap = document.createElement('figcaption');
      cap.innerHTML = `<b>${p.title || ''}</b><span>示例结果</span>`;
      fig.append(img, cap);
      gallery.appendChild(fig);
    }
  }

  // ---------- 设置 ----------
  function renderEngineBadge() {
    const badge = $('engineBadge');
    if (state.config.apiKey) {
      badge.textContent = '● 引擎就绪：' + currentModel().name.split('｜')[0].trim();
      badge.className = 'badge ok';
    } else {
      badge.textContent = '○ 演示模式 · 未填 API Key';
      badge.className = 'badge demo';
    }
    $('costHint').textContent = state.config.apiKey ? `约 ${currentModel().price} / 张` : '填 Key 后可用自己照片生成';
  }

  function openSettings() {
    $('inpKey').value = state.config.apiKey || '';
    $('selModel').value = state.config.model;
    $('selSize').value = state.config.size;
    $('settingsModal').hidden = false;
  }
  function closeSettings() { $('settingsModal').hidden = true; }

  function initSettings() {
    const sel = $('selModel');
    for (const m of MODELS) {
      const opt = document.createElement('option');
      opt.value = m.id; opt.textContent = m.name;
      sel.appendChild(opt);
    }
    $('btnSettings').addEventListener('click', openSettings);
    $('btnCloseSettings').addEventListener('click', closeSettings);
    $('btnSaveSettings').addEventListener('click', () => {
      state.config.apiKey = $('inpKey').value.trim();
      state.config.model = $('selModel').value;
      state.config.size = $('selSize').value;
      saveConfig();
      renderEngineBadge();
      closeSettings();
      setNote('');
    });
    $('settingsModal').addEventListener('click', e => { if (e.target === $('settingsModal')) closeSettings(); });
  }

  // ---------- 生成 ----------
  function refreshButton() {
    const hasPerson = !!state.person;
    const hasGarment = SLOT_DEFS.some(s => state.slots[s.id]);
    $('btnGenerate').disabled = state.busy || !hasPerson || !hasGarment;
    $('btnGenerate').textContent = state.busy ? '生成中…' : '生成试穿效果';
  }

  function setBusy(on, text) {
    state.busy = on;
    $('busyMask').hidden = !on;
    if (text) $('busyText').textContent = text;
    refreshButton();
  }

  function showResult(src, meta = {}) {
    const img = $('resultImg');
    img.src = src;
    img.hidden = false;
    $('resultEmpty').hidden = true;
    $('aiTag').hidden = false;
    $('resultActions').hidden = false;
    $('btnDownload').href = src;
    $('btnDownload').download = 'tryon-result-' + Date.now() + '.jpg';
    if (meta.elapsed) {
      setNote(`✅ 生成完成，用时 ${(meta.elapsed / 1000).toFixed(1)} 秒${meta.model ? ' · ' + meta.model : ''}${meta.demo ? ' · 示例结果（演示模式）' : ''}`);
    }
  }

  async function generate() {
    if (state.busy) return;
    if (!state.person) { setNote('请先上传人物照片。', 'bad'); return; }
    if (!SLOT_DEFS.some(s => state.slots[s.id])) { setNote('请至少选择一件要试穿的单品。', 'bad'); return; }

    const hasKey = !!state.config.apiKey;

    // 演示模式：示例人物 + 示例单品完全匹配时，直接给出预生成结果
    if (!hasKey) {
      const preset = findDemoPreset();
      if (preset) {
        showResult(preset.result, { demo: true, elapsed: 1 });
        setNote('当前是<b>演示模式</b>（未填 API Key）：显示的是预先生成的示例结果。想用自己的照片/衣服生成，点右上角「引擎设置」填入火山方舟 API Key。');
        pushHistory(preset.result, '示例 · ' + (preset.title || ''));
        return;
      }
      setNote('当前是<b>演示模式</b>：未填 API Key，无法生成你自己的照片。<br>① 想看效果 → 点「用示例人物」并在四个槽位里选「示例」单品，再点生成；<br>② 想生成自己的 → 点右上角「引擎设置」填火山方舟 API Key（新用户有免费额度）。', 'bad');
      return;
    }

    // 真实生成
    setNote('');
    setBusy(true, 'AI 正在为你试穿…');
    const t0 = performance.now();
    try {
      const order = ['top', 'coat', 'bottom', 'shoes'];
      const images = [];
      const personUrl = await toDataUrl(state.person.src, MAX_EDGE.person);
      images.push(personUrl);
      const garmentsForPrompt = {};
      for (const k of order) {
        if (!state.slots[k]) continue;
        images.push(await toDataUrl(state.slots[k].src, MAX_EDGE.garment));
        garmentsForPrompt[k] = true;
      }
      setBusy(true, 'AI 正在生成（约 10–30 秒）…');
      const result = await callSeedream(images, buildPrompt(garmentsForPrompt));
      const elapsed = performance.now() - t0;
      showResult(result, { elapsed, model: currentModel().name.split('｜')[0].trim() });
      pushHistory(result, currentModel().name.split('｜')[0].trim());
    } catch (err) {
      console.error(err);
      setNote('生成失败：' + escapeHtml(err.message || String(err)), 'bad');
    } finally {
      setBusy(false);
    }
  }

  async function callSeedream(images, prompt) {
    const body = {
      model: state.config.model,
      prompt,
      image: images,
      size: state.config.size || '2K',
      sequential_image_generation: 'disabled',
      response_format: 'b64_json',
      watermark: false
    };
    let res;
    try {
      res = await fetch(API_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': 'Bearer ' + state.config.apiKey
        },
        body: JSON.stringify(body)
      });
    } catch (e) {
      throw new Error('网络请求失败：请检查网络连接（需要能访问 ark.cn-beijing.volces.com）');
    }
    const text = await res.text();
    let data = null;
    try { data = JSON.parse(text); } catch (e) { /* 非 JSON */ }
    if (!res.ok) {
      const msg = (data && data.error && (data.error.message || data.error.code)) || text.slice(0, 200) || ('HTTP ' + res.status);
      if (res.status === 401) throw new Error('API Key 无效或已过期（401）');
      if (res.status === 429) throw new Error('请求太频繁（429），等几秒再试');
      if (res.status === 404) throw new Error('模型不存在或未开通（404）：' + msg);
      throw new Error(`HTTP ${res.status}：${msg}`);
    }
    const item = data && data.data && data.data[0];
    if (!item) throw new Error('接口没有返回图片');
    if (item.b64_json) return 'data:image/jpeg;base64,' + item.b64_json;
    if (item.url) return item.url;
    throw new Error('接口返回格式无法识别');
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  // ---------- 历史记录 ----------
  function pushHistory(src, label) {
    state.history.unshift({ src, label: label || '', time: new Date().toLocaleTimeString('zh-CN', { hour12: false }) });
    state.history = state.history.slice(0, 8);
    renderHistory();
  }

  function renderHistory() {
    const sec = $('historySection');
    const grid = $('historyGrid');
    if (!state.history.length) { sec.hidden = true; return; }
    sec.hidden = false;
    grid.innerHTML = '';
    state.history.forEach(item => {
      const fig = document.createElement('figure');
      const img = document.createElement('img');
      img.src = item.src;
      img.alt = '历史结果';
      img.addEventListener('click', () => openLightbox(item.src));
      const cap = document.createElement('figcaption');
      cap.innerHTML = `<b>${escapeHtml(item.label)}</b><span>${item.time}</span>`;
      fig.append(img, cap);
      grid.appendChild(fig);
    });
  }

  function clearHistory() {
    state.history = [];
    renderHistory();
  }

  // ---------- 大图预览 ----------
  function openLightbox(src) {
    $('lightboxImg').src = src;
    $('lightbox').hidden = false;
  }
  function closeLightbox() { $('lightbox').hidden = true; }

  // ---------- 摄像头 ----------
  let cameraStream = null;
  let countdownTimer = null;

  async function openCamera() {
    try {
      cameraStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 1706 } },
        audio: false
      });
      const video = $('cameraVideo');
      video.srcObject = cameraStream;
      $('cameraModal').hidden = false;
      $('countdown').hidden = true;
      startCountdown();
    } catch (e) {
      setNote('打不开摄像头：' + escapeHtml(e.message || '') + '<br>（浏览器需要允许摄像头权限；localhost 或 https 才可用）', 'bad');
    }
  }

  function startCountdown() {
    let n = 3;
    const el = $('countdown');
    el.hidden = false;
    el.textContent = n;
    clearInterval(countdownTimer);
    countdownTimer = setInterval(() => {
      n--;
      if (n <= 0) { clearInterval(countdownTimer); el.hidden = true; captureCamera(); return; }
      el.textContent = n;
    }, 1000);
  }

  function captureCamera() {
    const video = $('cameraVideo');
    if (!video.videoWidth) { setNote('摄像头画面还没准备好，请再点一次。', 'bad'); closeCamera(); return; }
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, 1280 / Math.max(video.videoWidth, video.videoHeight));
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    const ctx = canvas.getContext('2d');
    ctx.save();
    ctx.translate(canvas.width, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    ctx.restore();
    const dataUrl = canvas.toDataURL('image/jpeg', 0.92);
    closeCamera();
    setPerson(dataUrl, false, '摄像头拍摄');
    setNote('');
  }

  function closeCamera() {
    clearInterval(countdownTimer);
    if (cameraStream) { cameraStream.getTracks().forEach(t => t.stop()); cameraStream = null; }
    $('cameraVideo').srcObject = null;
    $('cameraModal').hidden = true;
  }

  // ---------- 事件绑定 ----------
  function bindEvents() {
    // 人物上传
    const zone = $('personZone');
    zone.addEventListener('click', () => $('personFile').click());
    zone.addEventListener('dragover', e => { e.preventDefault(); zone.classList.add('dragover'); });
    zone.addEventListener('dragleave', () => zone.classList.remove('dragover'));
    zone.addEventListener('drop', e => {
      e.preventDefault();
      zone.classList.remove('dragover');
      const f = e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) setPersonFromFile(f);
    });
    $('personFile').addEventListener('change', e => {
      const f = e.target.files && e.target.files[0];
      if (f) setPersonFromFile(f);
      e.target.value = '';
    });

    $('btnPersonDemo').addEventListener('click', () => {
      if (!state.demo || !state.demo.person) { setNote('没有找到示例人物数据。', 'bad'); return; }
      setPerson(state.demo.person, true, '示例人物');
      setNote('');
    });

    $('btnCamera').addEventListener('click', openCamera);
    $('btnCameraCancel').addEventListener('click', closeCamera);
    $('btnCameraShoot').addEventListener('click', () => { clearInterval(countdownTimer); $('countdown').hidden = true; captureCamera(); });

    $('btnGenerate').addEventListener('click', generate);
    $('btnRegenerate').addEventListener('click', generate);
    $('btnClearHistory').addEventListener('click', clearHistory);
    $('lightbox').addEventListener('click', closeLightbox);

    document.addEventListener('keydown', e => {
      if (e.key === 'Escape') { closeLightbox(); closeSettings(); }
    });
  }


  // ============================================================
  // AR 试穿视图（仿得物 AR：手机取景框 + 青绿发光边 + 一键合成）
  // ============================================================
  const AR_CATS = ['shoes', 'top', 'coat', 'bottom'];
  const arState = { category: 'shoes', cameraOn: false, stream: null, busy: false, resultShown: false };

  function catLabel(id) { const d = SLOT_DEFS.find(x => x.id === id); return d ? d.label : id; }
  function slotLabel(id) { const d = SLOT_DEFS.find(x => x.id === id); return d ? d.en : id; }

  function renderArCats() {
    const wrap = $('arCats');
    wrap.innerHTML = '';
    for (const id of AR_CATS) {
      const b = document.createElement('button');
      b.className = 'ar-cat' + (arState.category === id ? ' active' : '');
      b.innerHTML = `${catLabel(id)}${state.slots[id] ? '<span class="picked-dot"></span>' : ''}`;
      b.addEventListener('click', () => { arState.category = id; renderArCats(); renderArRail(); });
      wrap.appendChild(b);
    }
  }

  function renderArRail() {
    const rail = $('arRail');
    rail.innerHTML = '';
    const list = (state.demo && state.demo.garments && state.demo.garments[arState.category]) || [];
    if (!list.length) {
      const d = document.createElement('div');
      d.className = 'dim small';
      d.textContent = '示例单品加载中…';
      rail.appendChild(d);
      return;
    }
    const cur = state.slots[arState.category];
    for (const g of list) {
      const c = document.createElement('div');
      c.className = 'ar-card' + (cur && cur.src === g.src ? ' active' : '');
      const img = document.createElement('img');
      img.src = g.src; img.alt = g.label;
      const sp = document.createElement('span');
      sp.textContent = g.label + (cur && cur.src === g.src ? ' ✓ 已选' : '');
      c.append(img, sp);
      c.addEventListener('click', () => {
        if (cur && cur.src === g.src) delete state.slots[arState.category];
        else state.slots[arState.category] = { src: g.src, demo: true, label: g.label };
        resetArResult();
        renderArCats(); renderArRail(); renderArChosen(); updateArScene(); renderSlots(); refreshButton();
      });
      rail.appendChild(c);
    }
  }

  function renderArChosen() {
    const wrap = $('arChosen');
    wrap.innerHTML = '';
    const picked = AR_CATS.filter(k => state.slots[k]);
    if (!picked.length) {
      wrap.innerHTML = '<span class="empty">还没有选择 — 点上面的单品卡片试试（演示请点「示例」款）</span>';
      return;
    }
    for (const k of picked) {
      const chip = document.createElement('span');
      chip.className = 'ar-chip';
      chip.textContent = `${catLabel(k)} · ${state.slots[k].label || ''}`;
      const x = document.createElement('button');
      x.textContent = '✕'; x.title = '移除';
      x.addEventListener('click', () => {
        delete state.slots[k];
        resetArResult();
        renderArCats(); renderArRail(); renderArChosen(); updateArScene(); renderSlots(); refreshButton();
      });
      chip.appendChild(x);
      wrap.appendChild(chip);
    }
  }

  function arIsShoesOnly() { return !state.slots.top && !state.slots.coat && !state.slots.bottom; }
  function arDemoScene() {
    if (!state.demo || !state.demo.ar || !state.demo.ar.scenes) return 'demo/person.jpg';
    const id = arIsShoesOnly() ? 'shoes' : 'body';
    const sc = state.demo.ar.scenes.find(s => s.id === id);
    return sc ? sc.src : state.demo.person;
  }

  function updateArScene() {
    // 取景画面（示例）
    const sc = arDemoScene();
    const img = $('arFrameImg');
    if (img.getAttribute('src') !== sc) img.src = sc;
    // 准星
    const ret = $('arReticle');
    const shoesOnly = arIsShoesOnly();
    ret.className = 'ar-reticle ' + (shoesOnly ? 'mode-shoes' : 'mode-body');
    $('arReticleText').textContent = shoesOnly ? '对准脚部 · 自动贴合' : '对准全身 · 自动贴合';
    // 提示条
    const tip = $('arTip');
    if (arState.cameraOn) tip.hidden = true;
    else { tip.hidden = false; tip.textContent = '示例画面 · 点右侧「📷 开启摄像头 AR 取景」可用实时画面'; }
  }

  function resetArResult() {
    arState.resultShown = false;
    $('arResultWrap').hidden = true;
    $('arResultActions').hidden = true;
    $('arNote').hidden = true;
  }

  function arNote(text, kind = '') {
    const el = $('arNote');
    if (!text) { el.hidden = true; return; }
    el.hidden = false; el.className = 'note' + (kind ? ' ' + kind : ''); el.innerHTML = text;
  }

  function setArBusy(on, text) {
    arState.busy = on;
    $('arBusy').hidden = !on;
    if (text) $('arBusyText').textContent = text;
    $('btnArShoot').disabled = on;
  }

  function showArResult(src, meta = {}) {
    $('arResultImg').src = src;
    $('arResultWrap').hidden = false;
    $('arResultActions').hidden = false;
    arState.resultShown = true;
    const a = $('btnArSave');
    a.href = src;
    a.download = 'ar-tryon-' + Date.now() + '.jpg';
    if (meta.demo) arNote('演示模式（未填 API Key）：显示的是预生成的示例结果。填 Key 并开启摄像头后，就是对你眼前的真实画面实时合成。');
    else if (meta.elapsed) arNote(`✅ AR 合成完成，用时 ${(meta.elapsed / 1000).toFixed(1)} 秒${meta.model ? ' · ' + meta.model : ''}`);
  }

  function arChosenAllDemo() {
    const chosen = {};
    for (const k of AR_CATS) {
      const cur = state.slots[k];
      if (!cur) continue;
      if (!cur.demo) return null;
      chosen[k] = cur.src;
    }
    return Object.keys(chosen).length ? chosen : null;
  }

  async function startArCamera() {
    if (arState.cameraOn) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      arNote('当前环境不支持摄像头（需用 https 或 localhost 打开页面）。先用示例画面看效果。', 'bad');
      return;
    }
    try {
      arState.stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 1706 } },
        audio: false
      });
      const v = $('arVideo');
      v.srcObject = arState.stream;
      v.hidden = false;
      $('arFrameImg').hidden = true;
      arState.cameraOn = true;
      resetArResult();
      $('btnArCamera').textContent = '● 摄像头已开启（实时取景）';
      updateArScene();
      arNote('实时取景中：把镜头对准脚 / 身体，选好单品后点「◉ AR 试穿」。');
    } catch (e) {
      arNote('打不开摄像头：' + escapeHtml(e.message || '') + '<br>已继续使用示例画面。', 'bad');
    }
  }

  function stopArCamera() {
    if (arState.stream) { arState.stream.getTracks().forEach(t => t.stop()); arState.stream = null; }
    const v = $('arVideo');
    v.srcObject = null; v.hidden = true;
    $('arFrameImg').hidden = false;
    arState.cameraOn = false;
    $('btnArCamera').textContent = '📷 开启摄像头 AR 取景';
    updateArScene();
  }

  function captureArFrame() {
    const v = $('arVideo');
    const vw = v.videoWidth, vh = v.videoHeight;
    if (!vw || !vh) return null;
    const scale = Math.min(1, MAX_EDGE.person / Math.max(vw, vh));
    const c = document.createElement('canvas');
    c.width = Math.round(vw * scale); c.height = Math.round(vh * scale);
    c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.92);
  }

  async function arShoot() {
    if (arState.busy) return;
    const chosen = AR_CATS.filter(k => state.slots[k]);
    if (!chosen.length) { arNote('请先在上面选一件单品（演示模式请点「示例」款）。', 'bad'); return; }
    resetArResult();
    const hasKey = !!state.config.apiKey;

    if (!hasKey) {
      if (arState.cameraOn) {
        arNote('已开启摄像头，但还没填 API Key：实时画面需要 Key 才能合成。<br>点右上角「⚙ 引擎设置」填火山方舟 API Key；或点「用示例画面」先看演示效果。', 'bad');
        return;
      }
      const allDemo = arChosenAllDemo();
      const scene = arDemoScene();
      const presets = (state.demo && state.demo.ar && state.demo.ar.presets) || [];
      const preset = allDemo && presets.find(p => p.scene === scene && sameSlots(p.garments || {}, allDemo));
      if (preset) { showArResult(preset.result, { demo: true }); return; }
      arNote('这个组合没有对应的示例结果。演示模式内置的 AR 预设：<br>· 只选「鞋子」→ 脚部特写换鞋<br>· 「上衣 + 下装 + 鞋子」→ 全身三件<br>· 「上衣 + 外套 + 下装 + 鞋子」→ 全身整套<br>（自己上传的单品 / 实时摄像头需填 API Key 生成）', 'bad');
      return;
    }

    setArBusy(true, 'AR 正在合成…');
    const t0 = performance.now();
    try {
      let frameSrc;
      if (arState.cameraOn) {
        frameSrc = captureArFrame();
        if (!frameSrc) throw new Error('摄像头画面还没准备好，请稍等再点一次');
      } else {
        frameSrc = await toDataUrl($('arFrameImg').src, MAX_EDGE.person);
      }
      const images = [frameSrc];
      const garmentsForPrompt = {};
      for (const k of ['top', 'coat', 'bottom', 'shoes']) {
        if (!state.slots[k]) continue;
        images.push(await toDataUrl(state.slots[k].src, MAX_EDGE.garment));
        garmentsForPrompt[k] = true;
      }
      setArBusy(true, 'AR 正在合成（约 10–30 秒）…');
      const firstLine = arState.cameraOn
        ? '图1是一张手机实时取景拍摄的照片'
        : '图1是一张手机拍摄的照片';
      const result = await callSeedream(images, buildPrompt(garmentsForPrompt, { ar: true, firstLine }));
      showArResult(result, { elapsed: performance.now() - t0, model: currentModel().name.split('｜')[0].trim() });
      pushHistory(result, 'AR · ' + currentModel().name.split('｜')[0].trim());
    } catch (err) {
      console.error(err);
      arNote('合成失败：' + escapeHtml(err.message || String(err)), 'bad');
    } finally {
      setArBusy(false);
    }
  }

  function switchView(which) {
    const isAr = which === 'ar';
    $('arView').hidden = !isAr;
    $('photoView').hidden = isAr;
    $('tabAr').classList.toggle('active', isAr);
    $('tabPhoto').classList.toggle('active', !isAr);
    if (!isAr) stopArCamera();
    else updateArScene();
  }

  function initAr() {
    $('tabAr').addEventListener('click', () => switchView('ar'));
    $('tabPhoto').addEventListener('click', () => switchView('photo'));
    $('btnArCamera').addEventListener('click', startArCamera);
    $('btnArDemo').addEventListener('click', () => {
      stopArCamera(); resetArResult(); arNote('已切换为示例画面：选好单品后点「◉ AR 试穿」看演示结果。');
    });
    $('btnArShoot').addEventListener('click', arShoot);
    $('btnArAgain').addEventListener('click', () => { resetArResult(); arNote(''); });
    renderArCats(); renderArRail(); renderArChosen(); updateArScene();
    switchView('ar');
  }

  // ---------- 启动 ----------
  function init() {
    loadConfig();
    initSettings();
    bindEvents();
    renderSlots();
    renderEngineBadge();
    refreshButton();
    initAr();
    loadDemo();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();