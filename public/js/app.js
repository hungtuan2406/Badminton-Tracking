(function () {
  'use strict';

  const { createCourtTransform, judgeLanding, getCourtWireframeLines, COURT_DIMS } = window.BadmintonHomography;
  const { detectBadmintonCourt, validateCourtPerspective } = window.BadmintonCourtDetector;
  const { BadmintonMatch } = window.BadmintonScoring;
  const { BadmintonCVEngine } = window.BadmintonCV;
  const BadmintonAIPose = window.BadmintonAIPose;
  const { TrackNetShuttleAI } = window.BadmintonShuttleAI;
  const BadmintonAudio = window.BadmintonAudio;

  const DISPLAY_W = 960;
  const DISPLAY_H = 540;
  const ANALYSIS_W = 416;
  const ANALYSIS_H = 234;
  const SHUTTLE_W = 576;
  const SHUTTLE_H = 324;
  const RECORD_W = 800;
  const RECORD_H = 450;
  const POSE_W = 480;
  const POSE_H = 270;

  const analysisCanvas = document.createElement('canvas');
  analysisCanvas.width = ANALYSIS_W;
  analysisCanvas.height = ANALYSIS_H;
  const analysisCtx = analysisCanvas.getContext('2d', { willReadFrequently: true });

  const shuttleCanvas = document.createElement('canvas');
  shuttleCanvas.width = SHUTTLE_W;
  shuttleCanvas.height = SHUTTLE_H;
  const shuttleCtx = shuttleCanvas.getContext('2d', { willReadFrequently: true });

  const poseCanvas = document.createElement('canvas');
  poseCanvas.width = POSE_W;
  poseCanvas.height = POSE_H;
  const poseCtx = poseCanvas.getContext('2d');

  const farPoseCanvas = document.createElement('canvas');
  farPoseCanvas.width = 384;
  farPoseCanvas.height = 216;
  const farPoseCtx = farPoseCanvas.getContext('2d');

  const recordCanvas = document.createElement('canvas');
  recordCanvas.width = RECORD_W;
  recordCanvas.height = RECORD_H;
  const recordCtx = recordCanvas.getContext('2d');

  const cropCanvas = document.createElement('canvas');
  cropCanvas.width = 140;
  cropCanvas.height = 180;
  const cropCtx = cropCanvas.getContext('2d');

  // Core instances
  const match = new BadmintonMatch({ mode: 'doubles', bestOf: 1 });
  const cv = new BadmintonCVEngine({ analysisWidth: ANALYSIS_W, analysisHeight: ANALYSIS_H });
  cv.setMode('doubles');
  const aiPose = new BadmintonAIPose();
  const shuttleAi = new TrackNetShuttleAI();
  const audio = new BadmintonAudio();

  // Views & Navigation
  const viewSetup = document.getElementById('viewSetup');
  const viewArena = document.getElementById('viewArena');
  const viewHistory = document.getElementById('viewHistory');
  const navSetup = document.getElementById('navSetup');
  const navArena = document.getElementById('navArena');
  const navHistory = document.getElementById('navHistory');

  const setupStageSlot = document.getElementById('setupStageSlot');
  const arenaStageSlot = document.getElementById('arenaStageSlot');
  const videoStage = document.getElementById('videoStage');

  // Canvas & Media
  const displayCanvas = document.getElementById('displayCanvas');
  const displayCtx = displayCanvas.getContext('2d');
  const miniCanvas = document.getElementById('miniCourtCanvas');
  const miniCtx = miniCanvas.getContext('2d');
  const videoEl = document.getElementById('videoEl');
  const replayVideoEl = document.getElementById('replayVideoEl');
  const replayEmptyPlaceholder = document.getElementById('replayEmptyPlaceholder');

  // Header & Modals
  const aiBadge = document.getElementById('aiBadge');
  const shuttleAiBadge = document.getElementById('shuttleAiBadge');
  const btnOpenTuning = document.getElementById('btnOpenTuning');
  const btnCloseTuning = document.getElementById('btnCloseTuning');
  const tuningModal = document.getElementById('tuningModal');
  const btnMobileConnect = document.getElementById('btnMobileConnect');
  const btnCloseMobileModal = document.getElementById('btnCloseMobileModal');
  const mobileModal = document.getElementById('mobileModal');
  const lanUrlBox = document.getElementById('lanUrlBox');
  const btnToggleSfx = document.getElementById('btnToggleSfx');
  const btnToggleVoice = document.getElementById('btnToggleVoice');
  const httpsWarnBanner = document.getElementById('httpsWarnBanner');
  const btnSwitchHttps = document.getElementById('btnSwitchHttps');

  // Setup Controls
  const btnCamera = document.getElementById('btnCamera');
  const selCameraDevice = document.getElementById('selCameraDevice');
  const btnFlipCam = document.getElementById('btnFlipCam');
  const btnMirrorCam = document.getElementById('btnMirrorCam');
  const fileVideoInput = document.getElementById('fileVideoInput');
  const btnCalibrate = document.getElementById('btnCalibrate');
  const btnUseSavedCorners = document.getElementById('btnUseSavedCorners');
  const btnResetBg = document.getElementById('btnResetBg');
  const calibBanner = document.getElementById('calibBanner');
  const calibGuideText = document.getElementById('calibGuideText');
  const btnResetCorners = document.getElementById('btnResetCorners');
  const btnDoneCalib = document.getElementById('btnDoneCalib');
  const courtAlertBanner = document.getElementById('courtAlertBanner');
  const courtAlertText = document.getElementById('courtAlertText');

  const statusDot = document.getElementById('statusDot');
  const statusText = document.getElementById('statusText');
  const gateCourtBadge = document.getElementById('gateCourtBadge');
  const gatePlayersBadge = document.getElementById('gatePlayersBadge');

  const btnModeSingles = document.getElementById('btnModeSingles');
  const btnModeDoubles = document.getElementById('btnModeDoubles');
  const rosterCards = document.getElementById('rosterCards');
  const btnUnlockAll = document.getElementById('btnUnlockAll');

  const checkinTitle = document.getElementById('checkinTitle');
  const checkinHint = document.getElementById('checkinHint');
  const scanWaitingControls = document.getElementById('scanWaitingControls');
  const scanProgressFill = document.getElementById('scanProgressFill');
  const btnStartScanMode = document.getElementById('btnStartScanMode');
  const btnCaptureNow = document.getElementById('btnCaptureNow');

  const confirmBox = document.getElementById('confirmBox');
  const confirmThumbImg = document.getElementById('confirmThumbImg');
  const confirmNameInput = document.getElementById('confirmNameInput');
  const confirmColorSwatch = document.getElementById('confirmColorSwatch');
  const btnConfirmPlayer = document.getElementById('btnConfirmPlayer');
  const btnRescanPlayer = document.getElementById('btnRescanPlayer');

  const btnEnterArena = document.getElementById('btnEnterArena');
  const startGateReason = document.getElementById('startGateReason');
  const b2CourtPill = document.getElementById('b2CourtPill');
  const b2CourtHint = document.getElementById('b2CourtHint');

  // Arena Controls
  const recBadge = document.getElementById('recBadge');
  const recTimer = document.getElementById('recTimer');
  const callBanner = document.getElementById('callBanner');
  const callBadge = document.getElementById('callBadge');
  const callDetail = document.getElementById('callDetail');
  const smashBanner = document.getElementById('smashBanner');
  const smashBannerSpeed = document.getElementById('smashBannerSpeed');

  const arenaModePill = document.getElementById('arenaModePill');
  const camZoomWrap = document.getElementById('camZoomWrap');
  const rngCamZoom = document.getElementById('rngCamZoom');
  const valCamZoom = document.getElementById('valCamZoom');

  const valRallyTime = document.getElementById('valRallyTime');
  const valRallyShots = document.getElementById('valRallyShots');
  const valShotSpeed = document.getElementById('valShotSpeed');
  const valMaxSmash = document.getElementById('valMaxSmash');

  const btnArenaCalib = document.getElementById('btnArenaCalib');
  const btnFocusShuttle = document.getElementById('btnFocusShuttle');
  const btnRefocusPlayers = document.getElementById('btnRefocusPlayers');
  const btnAutoDetectCorners = document.getElementById('btnAutoDetectCorners');
  const calibQualityText = document.getElementById('calibQualityText');
  const selShuttleColor = document.getElementById('selShuttleColor');
  const btnToggleArenaSide = document.getElementById('btnToggleArenaSide');
  const btnCloseArenaSide = document.getElementById('btnCloseArenaSide');
  const arenaSideDrawer = document.getElementById('arenaSideDrawer');
  const btnStopArena = document.getElementById('btnStopArena');
  const broadcastPlayerBars = document.getElementById('broadcastPlayerBars');
  const arenaPlayersBar = document.getElementById('arenaPlayersBar');
  const arenaSmashLog = document.getElementById('arenaSmashLog');
  const arenaSmashCount = document.getElementById('arenaSmashCount');

  // History / Replay Controls
  const replayPlayerBox = document.getElementById('replayPlayerBox');
  const btnPlayPause = document.getElementById('btnPlayPause');
  const btnStepBack = document.getElementById('btnStepBack');
  const btnStepFwd = document.getElementById('btnStepFwd');
  const btnReplayFullscreen = document.getElementById('btnReplayFullscreen');
  const videoScrubber = document.getElementById('videoScrubber');
  const timeLabel = document.getElementById('timeLabel');
  const downloadRecLink = document.getElementById('downloadRecLink');
  const btnExportStats = document.getElementById('btnExportStats');
  const replayHighlights = document.getElementById('replayHighlights');
  const btnNewMatchFromHistory = document.getElementById('btnNewMatchFromHistory');
  const replaySummaryStrip = document.getElementById('replaySummaryStrip');
  const savedMatchesList = document.getElementById('savedMatchesList');
  const roomBadge = document.getElementById('roomBadge');
  const btnChangeRoom = document.getElementById('btnChangeRoom');
  const btnCopyRoomLink = document.getElementById('btnCopyRoomLink');
  const cloudNoticeBar = document.getElementById('cloudNoticeBar');
  const speedBtns = document.querySelectorAll('.speed-btn');
  let activeHistoryMatchId = null;

  // Auth & Account UI Refs
  const railGuestBox = document.getElementById('railGuestBox');
  const railUserBox = document.getElementById('railUserBox');
  const railUserAvatar = document.getElementById('railUserAvatar');
  const railUserInitials = document.getElementById('railUserInitials');
  const railUserName = document.getElementById('railUserName');
  const railUserEmail = document.getElementById('railUserEmail');
  const btnOpenAuthModal = document.getElementById('btnOpenAuthModal');
  const btnLogout = document.getElementById('btnLogout');
  const historyAuthGate = document.getElementById('historyAuthGate');
  const pendingSaveBanner = document.getElementById('pendingSaveBanner');
  const historyGoogleBtnWrap = document.getElementById('historyGoogleBtnWrap');
  const btnHistoryLogin = document.getElementById('btnHistoryLogin');
  const btnHistoryRegister = document.getElementById('btnHistoryRegister');
  const authModal = document.getElementById('authModal');
  const authModalTitle = document.getElementById('authModalTitle');
  const btnCloseAuthModal = document.getElementById('btnCloseAuthModal');
  const modalGoogleBtnWrap = document.getElementById('modalGoogleBtnWrap');
  const googleSetupHint = document.getElementById('googleSetupHint');
  const tabAuthLogin = document.getElementById('tabAuthLogin');
  const tabAuthRegister = document.getElementById('tabAuthRegister');
  const authForm = document.getElementById('authForm');
  const authNameField = document.getElementById('authNameField');
  const authNameInput = document.getElementById('authNameInput');
  const authEmailInput = document.getElementById('authEmailInput');
  const authPasswordInput = document.getElementById('authPasswordInput');
  const authErrorBox = document.getElementById('authErrorBox');
  const btnAuthSubmit = document.getElementById('btnAuthSubmit');

  let currentUser = null;
  let pendingUnsavedRecording = null; // { blob, mode, stats, highlights, ext }
  let authMode = 'login';
  let serverGoogleClientId = '';
  let gsiLoaded = false;

  function setAuthError(msg) {
    if (!authErrorBox) return;
    if (!msg) {
      authErrorBox.classList.add('hidden');
      authErrorBox.textContent = '';
    } else {
      authErrorBox.textContent = msg;
      authErrorBox.classList.remove('hidden');
    }
  }

  function setAuthMode(mode) {
    authMode = mode === 'register' ? 'register' : 'login';
    const isReg = authMode === 'register';
    if (tabAuthLogin) tabAuthLogin.classList.toggle('active', !isReg);
    if (tabAuthRegister) tabAuthRegister.classList.toggle('active', isReg);
    if (authNameField) authNameField.classList.toggle('hidden', !isReg);
    if (authModalTitle) authModalTitle.textContent = isReg ? '✨ Đăng ký Tài khoản mới' : '🔐 Đăng nhập Tài khoản';
    if (btnAuthSubmit) btnAuthSubmit.textContent = isReg ? '✨ Tạo tài khoản' : '🔐 Đăng nhập';
    if (authPasswordInput) authPasswordInput.setAttribute('autocomplete', isReg ? 'new-password' : 'current-password');
    setAuthError('');
  }

  function openAuthModal(mode = 'login') {
    setAuthMode(mode);
    if (authModal) authModal.classList.remove('hidden');
    setTimeout(() => {
      if (authMode === 'register' && authNameInput) authNameInput.focus();
      else if (authEmailInput) authEmailInput.focus();
    }, 50);
  }

  function closeAuthModal() {
    if (authModal) authModal.classList.add('hidden');
    setAuthError('');
  }

  function renderAuthUI() {
    const loggedIn = Boolean(currentUser && currentUser.id);
    if (railGuestBox) railGuestBox.classList.toggle('hidden', loggedIn);
    if (railUserBox) railUserBox.classList.toggle('hidden', !loggedIn);
    if (historyAuthGate) historyAuthGate.classList.toggle('hidden', loggedIn);
    if (savedMatchesList) savedMatchesList.classList.toggle('hidden', !loggedIn);
    if (pendingSaveBanner) {
      pendingSaveBanner.classList.toggle('hidden', loggedIn || !pendingUnsavedRecording);
    }

    if (loggedIn) {
      if (railUserName) railUserName.textContent = currentUser.name || currentUser.email;
      if (railUserEmail) railUserEmail.textContent = currentUser.email || '';
      if (currentUser.avatarUrl && railUserAvatar && railUserInitials) {
        railUserAvatar.src = currentUser.avatarUrl;
        railUserAvatar.classList.remove('hidden');
        railUserInitials.classList.add('hidden');
      } else if (railUserAvatar && railUserInitials) {
        railUserAvatar.classList.add('hidden');
        railUserInitials.classList.remove('hidden');
        const initial = (currentUser.name || currentUser.email || 'U').trim().charAt(0).toUpperCase();
        railUserInitials.textContent = initial;
      }
    }
  }

  async function onAuthSuccess(user) {
    currentUser = user || null;
    closeAuthModal();
    if (authPasswordInput) authPasswordInput.value = '';
    renderAuthUI();

    if (pendingUnsavedRecording && currentUser) {
      const pending = pendingUnsavedRecording;
      pendingUnsavedRecording = null;
      const saved = await saveMatchAndVideoToHistory(pending.blob, pending.snapshot);
      if (saved && replaySummaryStrip && pending.snapshot) {
        replaySummaryStrip.textContent = `Max Smash: ${pending.snapshot.stats.maxSmashKmh} km/h • Cú đánh: ${pending.snapshot.rallyShots} • Bước chạy: Đội A ${pending.snapshot.stats.teamASteps}, Đội B ${pending.snapshot.stats.teamBSteps} • ✅ Đã lưu vào tài khoản ${currentUser.name}!`;
      }
    } else if (currentUser) {
      await loadSavedMatches();
    }
  }

  async function handleGoogleCredentialResponse(response) {
    if (!response || !response.credential) return;
    setAuthError('');
    try {
      const res = await fetch('/api/auth/google', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ credential: response.credential })
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setAuthError(data.error || 'Đăng nhập Google thất bại.');
        return;
      }
      await onAuthSuccess(data.user);
    } catch {
      setAuthError('Không kết nối được server để xác thực Google.');
    }
  }

  function initGoogleIdentityServices(clientId) {
    serverGoogleClientId = clientId || '';
    const hasGoogle = Boolean(serverGoogleClientId);
    if (googleSetupHint) googleSetupHint.classList.toggle('hidden', hasGoogle);
    if (modalGoogleBtnWrap) modalGoogleBtnWrap.classList.toggle('hidden', !hasGoogle);
    if (historyGoogleBtnWrap) historyGoogleBtnWrap.classList.toggle('hidden', !hasGoogle);
    if (!hasGoogle || gsiLoaded) return;
    gsiLoaded = true;

    const mountButtons = () => {
      if (!window.google || !window.google.accounts || !window.google.accounts.id) return;
      window.google.accounts.id.initialize({
        client_id: serverGoogleClientId,
        callback: handleGoogleCredentialResponse
      });
      if (modalGoogleBtnWrap) {
        modalGoogleBtnWrap.innerHTML = '';
        window.google.accounts.id.renderButton(modalGoogleBtnWrap, {
          theme: 'outline',
          size: 'large',
          width: 340,
          text: 'continue_with',
          locale: 'vi'
        });
      }
      if (historyGoogleBtnWrap) {
        historyGoogleBtnWrap.innerHTML = '';
        window.google.accounts.id.renderButton(historyGoogleBtnWrap, {
          theme: 'filled_blue',
          size: 'large',
          width: 290,
          text: 'signin_with',
          locale: 'vi'
        });
      }
    };

    if (window.google && window.google.accounts && window.google.accounts.id) {
      mountButtons();
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = mountButtons;
    document.head.appendChild(script);
  }

  if (btnOpenAuthModal) btnOpenAuthModal.addEventListener('click', () => openAuthModal('login'));
  if (btnCloseAuthModal) btnCloseAuthModal.addEventListener('click', closeAuthModal);
  if (authModal) {
    authModal.addEventListener('click', (e) => {
      if (e.target === authModal) closeAuthModal();
    });
  }
  if (tabAuthLogin) tabAuthLogin.addEventListener('click', () => setAuthMode('login'));
  if (tabAuthRegister) tabAuthRegister.addEventListener('click', () => setAuthMode('register'));
  if (btnHistoryLogin) btnHistoryLogin.addEventListener('click', () => openAuthModal('login'));
  if (btnHistoryRegister) btnHistoryRegister.addEventListener('click', () => openAuthModal('register'));

  if (authForm) {
    authForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      setAuthError('');
      const email = (authEmailInput && authEmailInput.value.trim()) || '';
      const password = (authPasswordInput && authPasswordInput.value) || '';
      const name = (authNameInput && authNameInput.value.trim()) || '';
      if (btnAuthSubmit) {
        btnAuthSubmit.disabled = true;
        btnAuthSubmit.textContent = authMode === 'register' ? '⏳ Đang tạo...' : '⏳ Đang đăng nhập...';
      }
      try {
        const endpoint = authMode === 'register' ? '/api/auth/register' : '/api/auth/login';
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, email, password })
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          setAuthError(data.error || 'Có lỗi xảy ra, vui lòng kiểm tra lại.');
          return;
        }
        await onAuthSuccess(data.user);
      } catch {
        setAuthError('Không kết nối được server.');
      } finally {
        if (btnAuthSubmit) {
          btnAuthSubmit.disabled = false;
          setAuthMode(authMode);
        }
      }
    });
  }

  if (btnLogout) {
    btnLogout.addEventListener('click', async () => {
      try {
        await fetch('/api/auth/logout', { method: 'POST' });
      } catch {}
      currentUser = null;
      activeHistoryMatchId = null;
      if (replayVideoEl && replayVideoEl.src && replayVideoEl.src.includes('/api/videos/')) {
        replayVideoEl.pause();
        replayVideoEl.removeAttribute('src');
        replayVideoEl.load();
        enableReplayControls(false);
        replayEmptyPlaceholder.classList.remove('hidden');
        downloadRecLink.classList.add('hidden');
        if (btnExportStats) btnExportStats.classList.add('hidden');
        renderReplayHighlights([]);
        replaySummaryStrip.textContent = 'Đăng nhập để xem lại video đã tải lên tài khoản của bạn.';
      }
      if (savedMatchesList) savedMatchesList.innerHTML = '';
      renderAuthUI();
    });
  }

  // Room / CLB isolation for multi-user Cloud deployment
  const ROOM_STORAGE_KEY = 'badminton_vision_room_id_v1';
  const sanitizeRoomId = (raw) => String(raw || '').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32);
  function resolveInitialRoomId() {
    try {
      const params = new URLSearchParams(window.location.search);
      const urlRoom = sanitizeRoomId(params.get('room'));
      if (urlRoom) {
        localStorage.setItem(ROOM_STORAGE_KEY, urlRoom);
        return urlRoom;
      }
      const stored = sanitizeRoomId(localStorage.getItem(ROOM_STORAGE_KEY));
      if (stored) return stored;
      const host = window.location.hostname || '';
      const isLocalHost = host === 'localhost' || host === '127.0.0.1' || host.startsWith('192.168.') || host.startsWith('10.');
      const generated = isLocalHost ? 'local' : `club_${Math.random().toString(36).slice(2, 8)}`;
      localStorage.setItem(ROOM_STORAGE_KEY, generated);
      return generated;
    } catch {
      return 'local';
    }
  }
  let currentRoomId = resolveInitialRoomId();
  function syncRoomBadgeUI() {
    if (roomBadge) {
      roomBadge.textContent = `🔑 Phòng: ${currentRoomId}`;
    }
  }
  syncRoomBadgeUI();

  // Mobile Field Modal Controls
  const offlineModelStatus = document.getElementById('offlineModelStatus');
  const btnPreloadTrackNet = document.getElementById('btnPreloadTrackNet');

  // Tuning Controls
  const chkAiPose = document.getElementById('chkAiPose');
  const chkTrackNet = document.getElementById('chkTrackNet');
  const fileOnnxInput = document.getElementById('fileOnnxInput');
  const chkShowOverlay = document.getElementById('chkShowOverlay');
  const chkHeatmap = document.getElementById('chkHeatmap');

  // State
  const SAVED_CORNERS_KEY = 'badminton_vision_saved_corners_v1';
  let activeView = 'setup'; // 'setup' | 'arena' | 'history'
  let isScrubbingVideo = false;
  let sourceMode = 'idle'; // 'idle' | 'camera' | 'video'
  let cameraFacingMode = 'environment';
  let selectedDeviceId = '';
  let isCameraMirrored = false;
  let userOverrodeMirror = false;
  let lastVideoTimestamp = -1;
  let latestCvResult = null;
  let lastCvAnalyzeMs = 0;
  let lastRecordCompositeMs = 0;
  let cameraHasNewFrame = true;
  let vfcSupported = typeof HTMLVideoElement !== 'undefined' && 'requestVideoFrameCallback' in HTMLVideoElement.prototype;
  let vfcHandle = null;
  let wakeLock = null;
  let isCalibrating = false;
  let manualCalibrated = false;
  let courtDetected = false;
  let courtConfirmCount = 0;
  let courtAutoFallback = false;
  let videoPreScanActive = false;
  let videoPreScanUntilMs = 0;
  let bestVideoCourtScore = 0;
  let lastCourtCheckMs = 0;

  let isScanning = false;
  let checkinIdx = 0;
  let scanProgress = 0;
  let nextScanReadyMs = 0;
  let pendingScan = null; // { playerId, candidate, snapshotUrl }
  let latestCvCandidates = [];
  let draggedCornerIdx = -1;
  let isFocusingShuttle = false;
  let shuttleFocusTap = null; // { x, y, untilMs }
  let cachedNearPoses = [];
  let cachedFarPoses = [];
  let posePassCounter = 0;
  const smoothFootRender = {};
  let cachedSpeedBarGrad = null;
  function resetSmoothRenderCache() {
    for (const k of Object.keys(smoothFootRender)) delete smoothFootRender[k];
  }
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && (sourceMode === 'camera' || activeView === 'arena')) {
      requestWakeLock();
    }
  });
  let lastBarsHtml = '';
  let lastScanDetectedParts = [];

  let cameraStream = null;
  let activeVideoTrack = null;
  let mediaRecorder = null;
  let recordedChunks = [];
  let recordedHighlights = [];
  let currentMatchStatsExport = null;
  let lastRecordedExt = 'webm';
  let isLiveRecording = false;
  let recStartMs = 0;
  let pendingAutoSaveOnStop = false;
  let replayObjectUrl = null;
  let videoObjectUrl = null;
  let lastLoopMs = performance.now();
  let callBannerTimer = null;
  let smashBannerTimer = null;

  function getDefaultCorners() {
    return [
      { x: DISPLAY_W * 0.24, y: DISPLAY_H * 0.56 },
      { x: DISPLAY_W * 0.72, y: DISPLAY_H * 0.56 },
      { x: DISPLAY_W * 0.84, y: DISPLAY_H * 0.92 },
      { x: DISPLAY_W * 0.12, y: DISPLAY_H * 0.92 }
    ];
  }

  function getB1ScanBoxAnalysis() {
    return {
      x: ANALYSIS_W * 0.11,
      y: ANALYSIS_H * 0.05,
      w: ANALYSIS_W * 0.78,
      h: ANALYSIS_H * 0.90
    };
  }

  function syncMirrorUI() {
    const mirrorActive = sourceMode === 'camera' && isCameraMirrored;
    if (videoEl) videoEl.classList.toggle('mirrored', mirrorActive);
    if (btnMirrorCam) {
      btnMirrorCam.classList.toggle('active', mirrorActive);
      btnMirrorCam.textContent = mirrorActive ? '🪞 Đang lật gương' : '🪞 Lật gương';
    }
  }

  function drawSourceFrame(ctx, src, dx, dy, dw, dh, sx = null, sy = null, sw = null, sh = null) {
    const mirror = sourceMode === 'camera' && isCameraMirrored && src === videoEl;
    const srcW = src === videoEl ? (videoEl.videoWidth || DISPLAY_W) : (src.width || DISPLAY_W);
    const srcH = src === videoEl ? (videoEl.videoHeight || DISPLAY_H) : (src.height || DISPLAY_H);
    const hasCrop = sx !== null && sy !== null && sw !== null && sh !== null;
    const rx = hasCrop ? sx : 0;
    const ry = hasCrop ? sy : 0;
    const rw = hasCrop ? sw : srcW;
    const rh = hasCrop ? sh : srcH;

    if (!mirror) {
      ctx.drawImage(src, rx, ry, rw, rh, dx, dy, dw, dh);
      return;
    }
    const mirroredRx = Math.max(0, srcW - rx - rw);
    ctx.save();
    ctx.translate(dx + dw, dy);
    ctx.scale(-1, 1);
    ctx.drawImage(src, mirroredRx, ry, rw, rh, 0, 0, dw, dh);
    ctx.restore();
  }

  let displayCorners = getDefaultCorners();
  let displayTransform = null;

  function updateCalibQualityUI() {
    if (!calibQualityText || typeof validateCourtPerspective !== 'function') return;
    const chk = validateCourtPerspective(displayCorners, DISPLAY_W, DISPLAY_H);
    calibQualityText.textContent = chk.reason;
    calibQualityText.style.color = chk.valid ? '#34d399' : '#fbbf24';
  }

  function applyCalibration(corners) {
    displayCorners = corners.map((p) => ({ ...p }));
    displayTransform = createCourtTransform(displayCorners);
    const scaleX = ANALYSIS_W / DISPLAY_W;
    const scaleY = ANALYSIS_H / DISPLAY_H;
    cv.setCourtTransform(
      createCourtTransform(displayCorners.map((p) => ({ x: p.x * scaleX, y: p.y * scaleY })))
    );
    updateCalibQualityUI();
  }
  applyCalibration(displayCorners);

  // --- Screen / View Switcher ---
  function switchView(viewName) {
    if (viewName === 'arena' && sourceMode !== 'video') {
      if (!cv.areAllPlayersLocked()) {
        setStatus('calib', '⛔ Bước 1 chưa xong: Cần quét đủ bộ phận tất cả VĐV trước!');
        audio.playOutCall();
        return;
      }
      if (!courtDetected && !manualCalibrated) {
        courtAlertBanner.classList.remove('hidden');
        setStatus('idle', '⛔ Bước 2 chưa xong: Không quét được sân cầu lông! Không thể vào quay.');
        audio.playOutCall();
        return;
      }
    }

    activeView = viewName;
    viewSetup.classList.toggle('hidden', viewName !== 'setup');
    viewArena.classList.toggle('hidden', viewName !== 'arena');
    viewHistory.classList.toggle('hidden', viewName !== 'history');

    navSetup.classList.toggle('active', viewName === 'setup');
    navArena.classList.toggle('active', viewName === 'arena');
    navHistory.classList.toggle('active', viewName === 'history');

    // Move live stage canvas into active view slot cleanly
    if (viewName === 'setup') {
      if (videoStage.parentElement !== setupStageSlot) {
        setupStageSlot.appendChild(videoStage);
      }
      if (broadcastPlayerBars) broadcastPlayerBars.classList.add('hidden');
    } else if (viewName === 'arena') {
      if (videoStage.parentElement !== arenaStageSlot) {
        arenaStageSlot.appendChild(videoStage);
      }
      // In-video pro telemetry bar is rendered cleanly onto displayCanvas so it also saves into recorded video
      if (broadcastPlayerBars) broadcastPlayerBars.classList.add('hidden');
    }

    if (viewName !== 'history' && replayVideoEl && !replayVideoEl.paused) {
      replayVideoEl.pause();
    }

    if (viewName === 'history') {
      loadSavedMatches();
    }
  }

  navSetup.addEventListener('click', () => {
    if (isLiveRecording) {
      setStatus('live', 'Hãy bấm "⏹ Kết Thúc & Lưu" trước khi quay lại Thiết lập.');
      return;
    }
    switchView('setup');
  });
  navArena.addEventListener('click', () => {
    if (activeView === 'arena') return;
    if (isLiveRecording) {
      switchView('arena');
      return;
    }
    enterArenaAndStartMatch();
  });
  navHistory.addEventListener('click', () => {
    if (isLiveRecording) {
      setStatus('live', 'Hãy bấm "⏹ Kết Thúc & Lưu" trước khi xem Lịch sử.');
      return;
    }
    switchView('history');
  });

  // --- Wake Lock & PWA ---
  async function requestWakeLock() {
    try {
      if ('wakeLock' in navigator && !wakeLock) {
        wakeLock = await navigator.wakeLock.request('screen');
        wakeLock.addEventListener('release', () => { wakeLock = null; });
      }
    } catch {}
  }

  function releaseWakeLock() {
    if (wakeLock) {
      wakeLock.release().catch(() => {});
      wakeLock = null;
    }
  }

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }

  if (
    !window.isSecureContext &&
    window.location.hostname !== 'localhost' &&
    window.location.hostname !== '127.0.0.1'
  ) {
    httpsWarnBanner.classList.remove('hidden');
  }
  btnSwitchHttps.addEventListener('click', () => {
    window.location.href = `https://${window.location.hostname}:3443${window.location.pathname}`;
  });

  // --- AI Pose & TrackNetV3 Shuttle AI ---
  function updateShuttleBadge(status, msg) {
    shuttleAiBadge.textContent =
      status === 'ready' ? '🤖 TrackNetV3 AI' : status === 'loading' ? '⏳ Tải TrackNet...' : '🎯 CV MHT HD';
    shuttleAiBadge.classList.toggle('ready', status === 'ready');
    if (msg) shuttleAiBadge.title = msg;
  }

  function initAiDetectorIfWanted() {
    aiPose.enabled = chkAiPose.checked;
    shuttleAi.enabled = chkTrackNet.checked;
    if (chkAiPose.checked) {
      aiPose.init((status) => {
        aiBadge.textContent = status === 'ready' ? '🤖 AI MoveNet' : status === 'loading' ? '⏳ Tải AI...' : 'CV Offline';
        aiBadge.classList.toggle('ready', status === 'ready');
      });
    }
    if (chkTrackNet.checked) {
      shuttleAi.init(updateShuttleBadge);
    } else {
      updateShuttleBadge('unavailable', 'Đang chạy 🎯 CV MHT HD mượt — Bấm nếu muốn bật TrackNetV3 AI');
      if (typeof shuttleAi.isModelCached === 'function') {
        shuttleAi.isModelCached().then((cached) => {
          if (cached && !chkTrackNet.checked) {
            updateShuttleBadge('unavailable', 'Đang chạy 🎯 CV MHT HD mượt — TrackNetV3 AI đã sẵn sàng (bấm để bật)');
          }
        }).catch(() => {});
      }
    }
  }
  chkAiPose.addEventListener('change', () => {
    aiPose.enabled = chkAiPose.checked;
    if (chkAiPose.checked) initAiDetectorIfWanted();
    else {
      aiBadge.textContent = 'CV Offline';
      aiBadge.classList.remove('ready');
    }
  });
  chkTrackNet.addEventListener('change', () => {
    shuttleAi.enabled = chkTrackNet.checked;
    if (chkTrackNet.checked) {
      shuttleAi.init(updateShuttleBadge);
    } else {
      shuttleAi.reset();
      updateShuttleBadge('unavailable', 'Đang chạy 🎯 CV MHT HD mượt — Bấm nếu muốn bật TrackNetV3 AI');
    }
  });
  if (shuttleAiBadge) {
    shuttleAiBadge.addEventListener('click', () => {
      chkTrackNet.checked = !chkTrackNet.checked;
      chkTrackNet.dispatchEvent(new Event('change'));
    });
  }
  fileOnnxInput.addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    chkTrackNet.checked = true;
    shuttleAi.enabled = true;
    await shuttleAi.loadLocalFile(file, updateShuttleBadge);
  });

  // --- Roster & Strict B1 -> B2 -> B3 Readiness UI ---
  function getCheckinOrder() {
    return match.mode === 'doubles' ? ['A1', 'A2', 'B1', 'B2'] : ['A', 'B'];
  }

  function renderRosterCards() {
    const players = Object.values(cv.players);
    rosterCards.innerHTML = players
      .map((p) => {
        const imgHtml = p.snapshotUrl
          ? `<img class="roster-thumb" src="${p.snapshotUrl}" alt="${p.label}" />`
          : `<div class="roster-thumb" style="display:grid;place-items:center;background:${p.color}22;border-color:${p.color}66;color:#0f172a;font-weight:800">${p.id}</div>`;
        const rescanBtn = p.confirmed
          ? `<button class="btn btn-xs btn-outline btn-rescan-one" data-pid="${p.id}" title="Quét lại ${p.label}">🔄</button>`
          : '';
        return `
          <div class="roster-card ${p.confirmed ? 'confirmed' : ''}" style="border-left:4px solid ${p.color}">
            ${imgHtml}
            <div class="roster-info">
              <div class="roster-name">${p.label}</div>
              <div class="roster-status">${p.confirmed ? '☑️ Đã quét đủ thân' : '⏳ Chưa quét'}</div>
            </div>
            ${rescanBtn}
          </div>
        `;
      })
      .join('');

    rosterCards.querySelectorAll('.btn-rescan-one').forEach((btn) => {
      btn.addEventListener('click', () => {
        const pid = btn.dataset.pid;
        if (cv.players[pid]) {
          cv.players[pid].unlock();
          courtDetected = false;
          courtConfirmCount = 0;
          manualCalibrated = false;
          isScanning = true;
          scanProgress = 0;
          scanProgressFill.style.width = '0%';
          refreshScanPanel();
        }
      });
    });
  }

  function updateReadinessUI() {
    const players = Object.values(cv.players);
    const lockedCount = players.filter((p) => p.locked).length;
    const confirmedCount = players.filter((p) => p.confirmed).length;
    const totalReq = players.length;
    const isVideoMode = sourceMode === 'video';
    const allConfirmed = confirmedCount === totalReq;
    const hasCourt = courtDetected || manualCalibrated;

    gatePlayersBadge.textContent = isVideoMode
      ? `☑️ Bước 1 • VĐV: Tự nhận diện (${lockedCount}/${totalReq})`
      : allConfirmed
        ? `☑️ Bước 1 • VĐV: Đủ ${confirmedCount}/${totalReq}`
        : `⏳ Bước 1 • VĐV: ${confirmedCount}/${totalReq}`;
    gatePlayersBadge.className = `gate-pill ${isVideoMode || allConfirmed ? 'ok' : 'warn'}`;

    if (isVideoMode) {
      gateCourtBadge.textContent = '✅ Bước 2 • Sân: Tự nhận diện theo video';
      gateCourtBadge.className = 'gate-pill ok';
      if (b2CourtPill) b2CourtPill.textContent = '✅ Sẵn sàng';
      if (b2CourtHint) b2CourtHint.textContent = 'Video quay sẵn tự nhận diện sân và VĐV.';
    } else if (!allConfirmed) {
      gateCourtBadge.textContent = '🔒 Bước 2 • Sân: Chờ xong Bước 1';
      gateCourtBadge.className = 'gate-pill warn';
      if (b2CourtPill) {
        b2CourtPill.textContent = '🔒 Chờ Bước 1';
        b2CourtPill.className = 'badge';
      }
      if (b2CourtHint) b2CourtHint.textContent = 'Hãy quét đủ từng VĐV ở Bước 1 trước, sau đó cam mới chuyển sang quét sân.';
    } else if (hasCourt) {
      gateCourtBadge.textContent = manualCalibrated ? '✅ Bước 2 • Sân: Đã khớp 4 góc' : '✅ Bước 2 • Sân: Đã quét được sân';
      gateCourtBadge.className = 'gate-pill ok';
      if (b2CourtPill) {
        b2CourtPill.textContent = '✅ Đã thấy sân';
        b2CourtPill.className = 'badge badge-gold';
      }
      if (b2CourtHint) b2CourtHint.textContent = '✅ Đã nhận diện đúng sân cầu lông — Bấm nút xanh bên dưới để vào quay!';
    } else {
      gateCourtBadge.textContent = '🔍 Bước 2 • Sân: Chưa thấy sân cầu lông';
      gateCourtBadge.className = 'gate-pill warn';
      if (b2CourtPill) {
        b2CourtPill.textContent = '🔍 Đang quét sân';
        b2CourtPill.className = 'badge';
      }
      if (b2CourtHint) b2CourtHint.textContent = 'Hướng camera về sân cầu lông (thấy rõ vạch sân) hoặc bấm 🎯 Chỉnh 4 góc sân.';
    }

    // Only show Step 2 no-court alert AFTER Step 1 is finished in camera mode!
    const showAlert = sourceMode === 'camera' && allConfirmed && !hasCourt && !isCalibrating;
    courtAlertBanner.classList.toggle('hidden', !showAlert);
    if (showAlert && courtAlertText) {
      courtAlertText.textContent = 'Bước 2: Chưa quét được sân cầu lông! Hãy hướng camera đúng sân có vạch kẻ biên (hoặc bấm Chỉnh 4 góc sân).';
    }

    const readyToStart = isVideoMode ? Boolean(hasCourt && !isCalibrating) : allConfirmed && hasCourt;
    btnEnterArena.disabled = !readyToStart;
    if (isVideoMode) {
      startGateReason.textContent = isCalibrating
        ? '📐 Bước 1 (Setup Sân): Kéo 4 chấm vàng đúng 4 góc sân trên video → Bấm "✅ Xong & Đo Thông Số"!'
        : '✅ Sân video đã khớp chuẩn — Bấm nút bên trên để bắt đầu đo thông số!';
      startGateReason.style.color = isCalibrating ? '#b45309' : '#047857';
    } else if (readyToStart) {
      startGateReason.textContent = '✅ Bước 1 & Bước 2 hoàn tất — Sẵn sàng vào quay & phân tích sân đấu!';
      startGateReason.style.color = '#047857';
    } else if (!allConfirmed) {
      startGateReason.textContent = `⏳ Bước 1 chưa xong (${confirmedCount}/${totalReq} VĐV). Hoàn thành Bước 1 → Bước 2 mới mở khóa quay.`;
      startGateReason.style.color = '';
    } else {
      startGateReason.textContent = '⛔ Bước 2 chưa xong: Không quét được sân cầu lông — Chưa thể vào quay!';
      startGateReason.style.color = '#be123c';
    }
  }

  function refreshScanPanel() {
    if (sourceMode === 'video') {
      isScanning = false;
      pendingScan = null;
      confirmBox.classList.add('hidden');
      scanWaitingControls.classList.remove('hidden');
      scanProgress = manualCalibrated ? 100 : 50;
      scanProgressFill.style.width = `${scanProgress}%`;
      btnStartScanMode.textContent = '🎯 Chỉnh lại 4 góc sân';
      checkinTitle.textContent = manualCalibrated ? '✅ Sân Video Đã Khóa Chuẩn' : '📐 Bước 1: Setup Sân Video';
      checkinHint.textContent = manualCalibrated
        ? 'Đã khóa 4 góc sân — bấm Vào Phân Tích Trực Tiếp để đo bước chạy, chạm cầu & tốc độ.'
        : 'Kéo 4 chấm vàng đúng 4 góc sân cầu lông trong video rồi bấm "✅ Xong & Đo Thông Số".';
      renderRosterCards();
      updateReadinessUI();
      return;
    }

    const order = getCheckinOrder();
    const firstUnconfirmed = order.findIndex((id) => !cv.players[id].confirmed);
    checkinIdx = firstUnconfirmed >= 0 ? firstUnconfirmed : order.length;

    renderRosterCards();
    updateReadinessUI();

    if (pendingScan) {
      scanWaitingControls.classList.add('hidden');
      confirmBox.classList.remove('hidden');
      const p = cv.players[pendingScan.playerId];
      checkinTitle.textContent = `☑️ Xác nhận đúng người: ${p.label}`;
      checkinHint.textContent = 'Kiểm tra ảnh & màu áo rồi bấm Tích Xác Nhận (hoặc Quét lại).';
      return;
    }

    confirmBox.classList.add('hidden');
    scanWaitingControls.classList.remove('hidden');

    if (checkinIdx >= order.length) {
      isScanning = false;
      btnStartScanMode.textContent = '🎯 Bắt đầu quét VĐV';
      checkinTitle.textContent = `✅ Bước 1 Hoàn tất: Đã quét đủ ${order.length}/${order.length} VĐV!`;
      checkinHint.textContent = courtDetected || manualCalibrated
        ? '✅ Đã xong Bước 1 & Bước 2! Bấm nút xanh bên dưới để vào quay.'
        : '👉 Chuyển sang Bước 2: Hãy quay camera về phía sân cầu lông để quét sân!';
      scanProgress = 100;
      scanProgressFill.style.width = '100%';
      return;
    }

    const pid = order[checkinIdx];
    const player = cv.players[pid];
    btnStartScanMode.textContent = isScanning ? '⏸ Tạm dừng quét' : '🎯 Bắt đầu quét VĐV';
    checkinTitle.textContent = `📸 Bước 1: Quét VĐV ${checkinIdx + 1}/${order.length} (${player.label})`;
    checkinHint.textContent = isScanning
      ? `Mời ${player.label} đứng trọn ĐẦU ĐẾN CHÂN vào khung quét để tự động nhận diện.`
      : 'Bật Camera hoặc bấm "Bắt đầu quét VĐV" để quét lần lượt từng người.';
  }

  function autoLockPlayerFromB1(playerId, candidate) {
    const player = cv.players[playerId];
    if (!player || !candidate) return;
    const snapUrl = cropCandidateSnapshot(candidate.bbox);
    cv.confirmScannedCandidate(playerId, candidate, performance.now(), snapUrl);
    scanProgress = 0;
    scanProgressFill.style.width = '0%';
    nextScanReadyMs = performance.now() + 1200;
    audio.playInCall();

    const order = getCheckinOrder();
    const nextMissing = order.findIndex((id) => !cv.players[id].confirmed);
    if (nextMissing < 0) {
      isScanning = false;
      audio.speak('Đã quét đủ người chơi. Bước hai, mời hướng camera vào sân cầu lông.');
      setStatus('calib', '✅ Xong Bước 1! Chuyển sang Bước 2: Hướng camera vào sân cầu lông để quét vạch sân.');
    } else {
      audio.speak(`Đã quét xong ${player.label}. Mời người tiếp theo.`);
      setStatus('live', `✅ Đã quét xong ${player.label}! Mời VĐV tiếp theo bước vào khung (đợi 1 giây)...`);
    }
    renderBroadcastPlayerBars(cv.getPlayerSummaries());
    refreshScanPanel();
  }

  function cropCandidateSnapshot(bbox) {
    if (!bbox) return null;
    const scaleX = DISPLAY_W / ANALYSIS_W;
    const scaleY = DISPLAY_H / ANALYSIS_H;
    const sx = Math.max(0, bbox.x * scaleX - 16);
    const sy = Math.max(0, bbox.y * scaleY - 18);
    const sw = Math.min(DISPLAY_W - sx, Math.max(40, bbox.w * scaleX + 32));
    const sh = Math.min(DISPLAY_H - sy, Math.max(60, bbox.h * scaleY + 30));

    cropCtx.clearRect(0, 0, cropCanvas.width, cropCanvas.height);
    const srcEl = videoEl.readyState >= 2 ? videoEl : displayCanvas;
    try {
      const vw = srcEl === videoEl ? (videoEl.videoWidth || DISPLAY_W) : DISPLAY_W;
      const vh = srcEl === videoEl ? (videoEl.videoHeight || DISPLAY_H) : DISPLAY_H;
      const rx = vw / DISPLAY_W;
      const ry = vh / DISPLAY_H;
      drawSourceFrame(cropCtx, srcEl, 0, 0, cropCanvas.width, cropCanvas.height, sx * rx, sy * ry, sw * rx, sh * ry);
      return cropCanvas.toDataURL('image/jpeg', 0.85);
    } catch {
      return null;
    }
  }

  function presentScanForConfirmation(playerId, candidate) {
    const player = cv.players[playerId];
    if (!player || !candidate) return;

    const snapUrl = cropCandidateSnapshot(candidate.bbox);
    const rgb = candidate.signature ? candidate.signature.torsoRgb : [56, 189, 248];
    pendingScan = { playerId, candidate, snapshotUrl: snapUrl };

    confirmThumbImg.src = snapUrl || '';
    confirmNameInput.value = player.label;
    confirmColorSwatch.style.background = `rgb(${Math.round(rgb[0])}, ${Math.round(rgb[1])}, ${Math.round(rgb[2])})`;
    audio.playInCall();
    refreshScanPanel();
  }

  btnStartScanMode.addEventListener('click', async () => {
    if (sourceMode === 'idle') {
      const ok = await startCamera();
      if (!ok) return;
    }
    if (cv.areAllPlayersLocked()) {
      refreshScanPanel();
      return;
    }
    isScanning = !isScanning;
    scanProgress = 0;
    scanProgressFill.style.width = '0%';
    if (isScanning) {
      cv.captureScanReference();
    } else {
      cv.clearScanReference();
    }
    refreshScanPanel();
  });

  btnCaptureNow.addEventListener('click', async () => {
    if (sourceMode === 'idle') {
      const ok = await startCamera();
      if (!ok) return;
    }
    const order = getCheckinOrder();
    const pid = order[checkinIdx];
    if (!pid) return;
    const scanBox = getB1ScanBoxAnalysis();
    const check = cv.validateFullBodyInScanBox(scanBox, window.validateFullBodyInBox, true);
    if (check.valid && check.candidate) {
      presentScanForConfirmation(pid, check.candidate);
      return;
    }
    checkinHint.textContent = check.reason;
    audio.playOutCall();
  });

  btnConfirmPlayer.addEventListener('click', () => {
    if (!pendingScan) return;
    const { playerId, candidate, snapshotUrl } = pendingScan;
    const newName = confirmNameInput.value.trim();
    if (newName) cv.setPlayerName(playerId, newName);

    cv.confirmScannedCandidate(playerId, candidate, performance.now(), snapshotUrl);
    const p = cv.players[playerId];
    pendingScan = null;
    scanProgress = 0;
    nextScanReadyMs = performance.now() + 900;
    audio.playInCall();
    audio.speak(`Đã xác nhận ${p.label}`);
    renderBroadcastPlayerBars(cv.getPlayerSummaries());
    refreshScanPanel();
  });

  btnRescanPlayer.addEventListener('click', () => {
    pendingScan = null;
    scanProgress = 0;
    scanProgressFill.style.width = '0%';
    isScanning = true;
    refreshScanPanel();
  });

  btnUnlockAll.addEventListener('click', () => {
    pendingScan = null;
    scanProgress = 0;
    scanProgressFill.style.width = '0%';
    courtDetected = false;
    courtConfirmCount = 0;
    manualCalibrated = false;
    isScanning = sourceMode === 'camera';
    cv.unlockAllPlayers();
    renderBroadcastPlayerBars(cv.getPlayerSummaries());
    refreshScanPanel();
  });

  // --- Mode & Saved Court Corners Persistence ---
  function loadSavedCorners() {
    try {
      const raw = localStorage.getItem(SAVED_CORNERS_KEY);
      if (!raw) return null;
      const pts = JSON.parse(raw);
      if (Array.isArray(pts) && pts.length === 4 && pts.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y))) {
        return pts;
      }
    } catch {}
    return null;
  }

  function saveCornersToStorage(corners) {
    try {
      if (Array.isArray(corners) && corners.length === 4) {
        localStorage.setItem(SAVED_CORNERS_KEY, JSON.stringify(corners.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) }))));
        refreshSavedCornerButton();
      }
    } catch {}
  }

  function refreshSavedCornerButton() {
    if (!btnUseSavedCorners) return;
    btnUseSavedCorners.classList.toggle('hidden', !loadSavedCorners());
  }

  function renderArenaHudSummary() {
    if (arenaModePill) {
      const modeStr = match.mode === 'doubles' ? 'Đánh Đôi' : 'Đánh Đơn';
      const fpsStr = activeVideoTrack && activeVideoTrack.getSettings ? activeVideoTrack.getSettings().frameRate : null;
      arenaModePill.textContent = fpsStr ? `${modeStr} • ${Math.round(fpsStr)}fps` : modeStr;
    }
    if (arenaSmashCount && arenaSmashLog) {
      arenaSmashCount.textContent = `${recordedHighlights.length} pha`;
      if (recordedHighlights.length === 0) {
        arenaSmashLog.innerHTML = '<div class="empty-note">Chưa có cú đập mạnh nào.</div>';
      } else {
        arenaSmashLog.innerHTML = [...recordedHighlights]
          .reverse()
          .slice(0, 20)
          .map(
            (h) => `
            <div class="rally-item">
              <span>⚡ ${formatSec(h.elapsedSec)} • <strong>${h.hitterLabel || 'VĐV'}</strong></span>
              <strong>${h.speedKmh} km/h</strong>
            </div>
          `
          )
          .join('');
      }
    }
  }

  function setPlayMode(mode) {
    const isDoubles = mode === 'doubles';
    btnModeSingles.classList.toggle('active', !isDoubles);
    btnModeDoubles.classList.toggle('active', isDoubles);

    match.setMode(mode, 1);
    cv.setMode(mode);
    cv.resetTracking(false);
    pendingScan = null;
    scanProgress = 0;

    renderArenaHudSummary();
    refreshScanPanel();
    renderBroadcastPlayerBars(cv.getPlayerSummaries());
    renderMiniCourt(cv.getPlayerSummaries(), null);
  }

  btnModeSingles.addEventListener('click', () => setPlayMode('singles'));
  btnModeDoubles.addEventListener('click', () => setPlayMode('doubles'));

  // --- Camera / Video Sources ---
  async function populateCameraDevices() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const cams = devices.filter((d) => d.kind === 'videoinput');
      if (cams.length > 1) {
        selCameraDevice.innerHTML = cams
          .map((c, idx) => `<option value="${c.deviceId}">${c.label || `Camera ${idx + 1}`}</option>`)
          .join('');
        if (selectedDeviceId) selCameraDevice.value = selectedDeviceId;
        selCameraDevice.classList.remove('hidden');
      } else {
        selCameraDevice.classList.add('hidden');
      }
    } catch {}
  }

  function configureCameraTrackControls(stream) {
    activeVideoTrack = stream && stream.getVideoTracks ? stream.getVideoTracks()[0] || null : null;
    if (!activeVideoTrack || !camZoomWrap) {
      if (camZoomWrap) camZoomWrap.classList.add('hidden');
      return { fps: null };
    }
    const settings = typeof activeVideoTrack.getSettings === 'function' ? activeVideoTrack.getSettings() : {};
    const caps = typeof activeVideoTrack.getCapabilities === 'function' ? activeVideoTrack.getCapabilities() : {};
    if (caps.zoom && typeof caps.zoom.min === 'number' && caps.zoom.max > caps.zoom.min) {
      rngCamZoom.min = caps.zoom.min;
      rngCamZoom.max = caps.zoom.max;
      rngCamZoom.step = caps.zoom.step || 0.1;
      // Default to widest physical camera zoom (e.g. 0.5x/1.0x) so B1 sees full body easily
      const wideZoom = caps.zoom.min;
      activeVideoTrack.applyConstraints({ advanced: [{ zoom: wideZoom }] }).catch(() => {});
      rngCamZoom.value = wideZoom;
      valCamZoom.textContent = `${Number(wideZoom).toFixed(1)}x`;
      camZoomWrap.classList.remove('hidden');
    } else {
      camZoomWrap.classList.add('hidden');
    }
    if (!userOverrodeMirror) {
      const label = String(activeVideoTrack.label || '').toLowerCase();
      const isExplicitBack = settings.facingMode === 'environment' || /\b(back|rear|sau|traseira)\b/.test(label);
      isCameraMirrored = settings.facingMode === 'user' || !isExplicitBack;
    }
    syncMirrorUI();
    return { fps: settings.frameRate ? Math.round(settings.frameRate) : null };
  }

  if (rngCamZoom) {
    rngCamZoom.addEventListener('input', () => {
      const z = Number(rngCamZoom.value);
      valCamZoom.textContent = `${z.toFixed(1)}x`;
      if (activeVideoTrack && typeof activeVideoTrack.applyConstraints === 'function') {
        activeVideoTrack.applyConstraints({ advanced: [{ zoom: z }] }).catch(() => {});
      }
    });
  }

  function attachVideoFramePump() {
    if (!vfcSupported || !videoEl) return;
    if (vfcHandle && typeof videoEl.cancelVideoFrameCallback === 'function') {
      try {
        videoEl.cancelVideoFrameCallback(vfcHandle);
      } catch {}
    }
    const onFrame = () => {
      cameraHasNewFrame = true;
      if (sourceMode === 'camera' && !videoEl.paused && !videoEl.ended) {
        vfcHandle = videoEl.requestVideoFrameCallback(onFrame);
      } else {
        vfcHandle = null;
      }
    };
    vfcHandle = videoEl.requestVideoFrameCallback(onFrame);
  }

  function stopCurrentSource() {
    releaseWakeLock();
    if (vfcHandle && videoEl && typeof videoEl.cancelVideoFrameCallback === 'function') {
      try {
        videoEl.cancelVideoFrameCallback(vfcHandle);
      } catch {}
      vfcHandle = null;
    }
    if (isLiveRecording && mediaRecorder && mediaRecorder.state === 'recording') {
      mediaRecorder.stop();
    }
    isLiveRecording = false;
    videoPreScanActive = false;
    videoPreScanUntilMs = 0;
    bestVideoCourtScore = 0;
    recBadge.classList.add('hidden');
    activeVideoTrack = null;
    latestCvResult = null;
    resetSmoothRenderCache();
    releaseWakeLock();
    if (btnStopArena) {
      btnStopArena.disabled = false;
      btnStopArena.textContent = '⏹ Kết Thúc & Lưu';
    }
    if (camZoomWrap) camZoomWrap.classList.add('hidden');

    if (cameraStream) {
      cameraStream.getTracks().forEach((t) => t.stop());
      cameraStream = null;
    }
    if (videoEl) {
      videoEl.pause();
      videoEl.srcObject = null;
      if (videoObjectUrl) {
        URL.revokeObjectURL(videoObjectUrl);
        videoObjectUrl = null;
      }
      videoEl.removeAttribute('src');
      videoEl.classList.add('cam-source-hidden');
      videoEl.classList.remove('mirrored');
    }
    btnFlipCam.classList.add('hidden');
    if (btnMirrorCam) btnMirrorCam.classList.add('hidden');
  }

  async function startCamera() {
    stopCurrentSource();
    initAiDetectorIfWanted();
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        throw new Error('Trên điện thoại hãy mở đường dẫn HTTPS (bấm 📱 ĐT)');
      }
      const wideBase = selectedDeviceId
        ? { deviceId: { exact: selectedDeviceId }, width: { ideal: 1920 }, height: { ideal: 1080 }, aspectRatio: { ideal: 16 / 9 } }
        : { width: { ideal: 1920 }, height: { ideal: 1080 }, aspectRatio: { ideal: 16 / 9 }, facingMode: { ideal: cameraFacingMode } };
      const fallbackVideo = selectedDeviceId
        ? { deviceId: { exact: selectedDeviceId }, width: { ideal: 1280 }, height: { ideal: 720 } }
        : { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: { ideal: cameraFacingMode } };

      let stream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { ...wideBase, frameRate: { ideal: 60, max: 60 } },
          audio: false
        });
      } catch {
        try {
          stream = await navigator.mediaDevices.getUserMedia({ video: wideBase, audio: false });
        } catch {
          stream = await navigator.mediaDevices.getUserMedia({ video: fallbackVideo, audio: false });
        }
      }

      cameraStream = stream;
      videoEl.srcObject = stream;
      videoEl.classList.remove('cam-source-hidden');
      await videoEl.play();
      sourceMode = 'camera';
      const camMeta = configureCameraTrackControls(stream);
      cameraHasNewFrame = true;
      attachVideoFramePump();
      courtDetected = false;
      courtConfirmCount = 0;
      courtAutoFallback = false;
      manualCalibrated = false;
      cv.resetTracking(false);
      if (shuttleAi) shuttleAi.reset();
      pendingScan = null;
      isScanning = !cv.areAllPlayersLocked();
      scanProgress = 0;
      scanProgressFill.style.width = '0%';
      nextScanReadyMs = 0;
      requestWakeLock();
      btnFlipCam.classList.remove('hidden');
      if (btnMirrorCam) btnMirrorCam.classList.remove('hidden');
      populateCameraDevices();
      const fpsLabel = camMeta.fps ? ` (${camMeta.fps}fps)` : '';
      setStatus('live', `Đã bật Camera góc rộng${fpsLabel} — Bước 1: Đứng vào khung nét đứt để quét`);
      renderArenaHudSummary();
      refreshScanPanel();
      return true;
    } catch (err) {
      setStatus('idle', `Không mở được Camera: ${err.message}`);
      return false;
    }
  }

  function startVideoFile(file) {
    if (!file) return;
    stopCurrentSource();
    initAiDetectorIfWanted();
    if (shuttleAi) shuttleAi.reset();
    lastVideoTimestamp = -1;
    videoObjectUrl = URL.createObjectURL(file);
    let autoStarted = false;

    const handleLoadedFrame = () => {
      if (autoStarted || videoEl.readyState < 2) return;
      autoStarted = true;
      sourceMode = 'video';
      videoEl.pause();
      videoEl.classList.remove('cam-source-hidden');
      isScanning = false;
      pendingScan = null;
      videoPreScanActive = false;
      videoPreScanUntilMs = 0;
      courtDetected = false;
      courtConfirmCount = 0;
      courtAutoFallback = false;
      manualCalibrated = false;
      bestVideoCourtScore = 0;
      cv.resetTracking(false);
      requestWakeLock();

      analysisCtx.drawImage(videoEl, 0, 0, ANALYSIS_W, ANALYSIS_H);
      const imgData = analysisCtx.getImageData(0, 0, ANALYSIS_W, ANALYSIS_H);
      const resCourt = detectBadmintonCourt(imgData);
      if (resCourt.detected && resCourt.corners) {
        courtDetected = true;
        courtAutoFallback = false;
        bestVideoCourtScore = resCourt.confidence || 0.7;
        const sx = DISPLAY_W / ANALYSIS_W;
        const sy = DISPLAY_H / ANALYSIS_H;
        applyCalibration(resCourt.corners.map((c) => ({ x: c.x * sx, y: c.y * sy })));
      } else {
        courtDetected = true;
        courtAutoFallback = true;
        applyCalibration(getDefaultCorners());
      }

      // Open mandatory Court Setup FIRST for pre-recorded videos before starting match telemetry!
      isCalibrating = true;
      calibBanner.classList.remove('hidden');
      if (calibGuideText) {
        calibGuideText.innerHTML = '📐 <strong>Setup Sân Video:</strong> Kéo 4 chấm vàng đúng 4 góc ngoài sân đôi (6.10m × 13.40m) → bấm <strong>✅ Xong &amp; Đo Thông Số</strong>.';
      }
      btnDoneCalib.textContent = '✅ Xong & Đo Thông Số';
      btnCalibrate.classList.add('active');
      displayCanvas.classList.add('calibrating');

      const initCv = cv.processFrame(imgData, 0);
      latestCvResult = initCv;
      latestCvCandidates = initCv.candidates || [];
      if (chkAiPose.checked && aiPose.status === 'ready') {
        runEnhancedAiPose(performance.now());
      }

      setStatus('calib', `📐 Hãy chỉnh 4 góc sân trên video (${file.name}), sau đó bấm "✅ Xong & Đo Thông Số"!`);
      refreshScanPanel();
      drawDisplayOverlay(latestCvResult);
    };

    videoEl.onloadedmetadata = () => {
      sourceMode = 'video';
      videoEl.classList.remove('cam-source-hidden');
      try {
        if (Number.isFinite(videoEl.duration) && videoEl.duration > 0.6) {
          videoEl.currentTime = Math.min(0.25, videoEl.duration * 0.08);
        }
      } catch {}
      if (videoEl.readyState >= 2) handleLoadedFrame();
    };
    videoEl.onseeked = () => {
      if (sourceMode === 'video' && activeView === 'setup' && !autoStarted) handleLoadedFrame();
    };
    videoEl.onloadeddata = handleLoadedFrame;
    videoEl.onended = () => {
      if (sourceMode === 'video' && activeView === 'arena' && !videoPreScanActive) {
        setStatus('live', '✅ Video đã chạy hết thời lượng — Đang tự động dừng & lưu trận đấu...');
        stopArenaAndSave();
      }
    };
    videoEl.src = videoObjectUrl;
    videoEl.loop = false;
  }

  btnCamera.addEventListener('click', startCamera);
  selCameraDevice.addEventListener('change', () => {
    selectedDeviceId = selCameraDevice.value;
    startCamera();
  });
  btnFlipCam.addEventListener('click', () => {
    selectedDeviceId = '';
    userOverrodeMirror = false;
    cameraFacingMode = cameraFacingMode === 'environment' ? 'user' : 'environment';
    startCamera();
  });
  if (btnMirrorCam) {
    btnMirrorCam.addEventListener('click', () => {
      userOverrodeMirror = true;
      isCameraMirrored = !isCameraMirrored;
      syncMirrorUI();
      cv.resetBackground();
    });
  }
  fileVideoInput.addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    if (file) {
      startVideoFile(file);
      e.target.value = '';
    }
  });

  // --- Enter Arena & Start Live Recording ---
  function startMediaRecording() {
    if (typeof MediaRecorder === 'undefined') {
      isLiveRecording = true;
      recStartMs = performance.now();
      recBadge.classList.remove('hidden');
      return;
    }

    let recordStream = null;
    try {
      if (videoEl.readyState >= 2) {
        drawSourceFrame(recordCtx, videoEl, 0, 0, RECORD_W, RECORD_H);
        recordCtx.drawImage(displayCanvas, 0, 0, RECORD_W, RECORD_H);
      }
      if (typeof recordCanvas.captureStream === 'function') {
        recordStream = recordCanvas.captureStream(30);
      } else if (cameraStream) {
        recordStream = cameraStream;
      }
    } catch {
      recordStream = cameraStream;
    }

    if (!recordStream) return;

    const isAppleMobile = typeof navigator !== 'undefined' && /iPhone|iPad|iPod/i.test(navigator.userAgent);
    const mimeCandidates = isAppleMobile
      ? ['video/mp4;codecs=avc1.42E01E', 'video/mp4', 'video/webm;codecs=vp8', 'video/webm']
      : ['video/webm;codecs=vp8', 'video/webm;codecs=vp9', 'video/webm', 'video/mp4'];
    const mime =
      typeof MediaRecorder.isTypeSupported === 'function'
        ? mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || ''
        : '';

    try {
      recordedChunks = [];
      mediaRecorder = mime
        ? new MediaRecorder(recordStream, { mimeType: mime, videoBitsPerSecond: 1800000 })
        : new MediaRecorder(recordStream);
    } catch {
      if (cameraStream && recordStream !== cameraStream) {
        try {
          mediaRecorder = new MediaRecorder(cameraStream);
        } catch {
          return;
        }
      } else {
        return;
      }
    }

    lastRecordedExt = (mime || mediaRecorder.mimeType || '').includes('mp4') ? 'mp4' : 'webm';
    downloadRecLink.setAttribute('download', `badminton-live-match.${lastRecordedExt}`);

    mediaRecorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) recordedChunks.push(ev.data);
    };
    mediaRecorder.onstop = async () => {
      try {
        if (recordedChunks.length > 0) {
          const blobType = mime || mediaRecorder.mimeType || 'video/webm';
          const rawBlob = new Blob(recordedChunks, { type: blobType });
          const recDurationMs = Math.max(400, performance.now() - recStartMs);
          let blob = rawBlob;
          if (window.BadmintonWebmFix && typeof window.BadmintonWebmFix.fixWebmBlobDuration === 'function') {
            try {
              blob = await window.BadmintonWebmFix.fixWebmBlobDuration(rawBlob, recDurationMs);
            } catch {
              blob = rawBlob;
            }
          }
          const shouldSave = pendingAutoSaveOnStop || Boolean(match.matchWinner);
          pendingAutoSaveOnStop = false;
          let saved = false;
          if (shouldSave) {
            if (currentUser) {
              pendingUnsavedRecording = null;
              saved = await saveMatchAndVideoToHistory(blob);
            } else {
              const snap = match.getSnapshot();
              const stats = cv.getSummaryStats();
              pendingUnsavedRecording = {
                blob,
                snapshot: {
                  mode: snap.mode,
                  stats,
                  rallyShots: cv.rallyShots,
                  highlights: [...recordedHighlights],
                  ext: lastRecordedExt
                }
              };
            }
          }
          openReplayInHistory(blob, saved);
        } else if (pendingAutoSaveOnStop) {
          pendingAutoSaveOnStop = false;
          if (currentUser) {
            await saveMatchAndVideoToHistory(null);
          }
          switchView('history');
        }
      } finally {
        if (btnStopArena) {
          btnStopArena.disabled = false;
          btnStopArena.textContent = '⏹ Kết Thúc & Lưu';
        }
      }
    };

    try {
      mediaRecorder.start(500);
    } catch {
      mediaRecorder.start();
    }
    isLiveRecording = true;
    recStartMs = performance.now();
    recTimer.textContent = '00:00';
    recBadge.classList.remove('hidden');
  }

  function enterArenaAndStartMatch(opts = {}) {
    const isVideoAuto = sourceMode === 'video' || Boolean(opts && opts.autoFromVideo);
    if (!isVideoAuto) {
      if (!cv.areAllPlayersLocked()) {
        setStatus('calib', '⛔ Bước 1 chưa xong: Hãy quét đủ bộ phận tất cả VĐV trước!');
        audio.playOutCall();
        return;
      }
      if (!courtDetected && !manualCalibrated) {
        courtAlertBanner.classList.remove('hidden');
        setStatus('idle', '⛔ Bước 2 chưa xong: Không quét được sân cầu lông! Không thể vào quay.');
        audio.playOutCall();
        return;
      }
    } else if (!courtDetected && !manualCalibrated) {
      courtDetected = true;
      courtAutoFallback = true;
      applyCalibration(getDefaultCorners());
    }

    isScanning = false;
    isCalibrating = false;
    calibBanner.classList.add('hidden');
    recordedHighlights = [];
    match.reset({ mode: match.mode, bestOf: 1 });
    cv.resetTracking(true);
    resetSmoothRenderCache();

    if (isVideoAuto && videoEl && videoEl.readyState >= 2) {
      videoEl.loop = false;
      try {
        videoEl.currentTime = 0;
        lastVideoTimestamp = -1;
      } catch {}
      videoEl.play().catch(() => {});
      setStatus('live', '🎞️ Đang phân tích toàn bộ video — sẽ tự động dừng và lưu khi hết video.');
    }

    switchView('arena');
    renderArenaHudSummary();
    renderBroadcastPlayerBars(cv.getPlayerSummaries());
    renderMiniCourt(cv.getPlayerSummaries(), null);

    if (!isLiveRecording) {
      startMediaRecording();
    }
  }

  btnEnterArena.addEventListener('click', () => enterArenaAndStartMatch());

  async function stopArenaAndSave() {
    if (pendingAutoSaveOnStop) return;
    pendingAutoSaveOnStop = true;
    isLiveRecording = false;
    videoPreScanActive = false;
    videoPreScanUntilMs = 0;
    bestVideoCourtScore = 0;
    recBadge.classList.add('hidden');
    if (btnStopArena) {
      btnStopArena.disabled = true;
      btnStopArena.textContent = '⏳ Đang lưu...';
    }
    if (sourceMode === 'video' && videoEl && !videoEl.paused) {
      videoEl.pause();
    }
    releaseWakeLock();
    if (mediaRecorder && mediaRecorder.state === 'recording') {
      mediaRecorder.stop();
    } else {
      try {
        pendingAutoSaveOnStop = false;
        await saveMatchAndVideoToHistory(null);
        switchView('history');
      } finally {
        if (btnStopArena) {
          btnStopArena.disabled = false;
          btnStopArena.textContent = '⏹ Kết Thúc & Lưu';
        }
      }
    }
  }

  btnStopArena.addEventListener('click', stopArenaAndSave);
  btnToggleArenaSide.addEventListener('click', () => arenaSideDrawer.classList.toggle('hidden'));
  btnCloseArenaSide.addEventListener('click', () => arenaSideDrawer.classList.add('hidden'));

  // --- Save & History Archive ---
  function renderReplayHighlights(highlights) {
    if (!replayHighlights) return;
    if (!highlights || highlights.length === 0) {
      replayHighlights.classList.add('hidden');
      replayHighlights.innerHTML = '';
      return;
    }
    replayHighlights.classList.remove('hidden');
    replayHighlights.innerHTML = highlights
      .map(
        (h, idx) =>
          `<button class="highlight-chip" data-sec="${h.elapsedSec}" data-idx="${idx}">⚡ ${formatSec(h.elapsedSec)} • ${h.speedKmh} km/h (${h.hitterLabel || 'VĐV'})</button>`
      )
      .join('');

    replayHighlights.querySelectorAll('.highlight-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        replayHighlights.querySelectorAll('.highlight-chip').forEach((c) => c.classList.remove('active'));
        chip.classList.add('active');
        const targetSec = Math.max(0, Number(chip.dataset.sec) - 1.0);
        if (replayVideoEl && replayVideoEl.src) {
          replayVideoEl.currentTime = targetSec;
          replayVideoEl.playbackRate = 0.5;
          speedBtns.forEach((b) => b.classList.toggle('active', b.dataset.rate === '0.5'));
          replayVideoEl.play().catch(() => {});
        }
      });
    });
  }

  async function saveMatchAndVideoToHistory(videoBlob, overrideSnap = null) {
    if (!currentUser) {
      renderAuthUI();
      return false;
    }
    const mode = overrideSnap ? overrideSnap.mode : match.getSnapshot().mode;
    const stats = overrideSnap ? overrideSnap.stats : cv.getSummaryStats();
    const rallyShotsVal = overrideSnap ? overrideSnap.rallyShots : cv.rallyShots;
    const hlList = overrideSnap ? overrideSnap.highlights : recordedHighlights;
    const vidExt = (overrideSnap && overrideSnap.ext) || lastRecordedExt;
    let videoMeta = {};

    if (videoBlob && videoBlob.size > 0) {
      try {
        const upRes = await fetch('/api/videos', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/octet-stream',
            'X-Video-Ext': vidExt
          },
          body: videoBlob
        });
        if (upRes.ok) {
          const upData = await upRes.json();
          videoMeta = { videoUrl: upData.url, videoFilename: upData.filename };
        }
      } catch {}
    }

    const payload = {
      mode,
      roomId: currentRoomId,
      maxSmashKmh: stats.maxSmashKmh,
      maxFlightSpeedKmh: stats.maxFlightSpeedKmh,
      smashCount: stats.smashCount,
      rallyShots: rallyShotsVal,
      teamASteps: stats.teamASteps,
      teamBSteps: stats.teamBSteps,
      players: stats.players,
      highlights: hlList,
      ...videoMeta
    };
    currentMatchStatsExport = payload;

    try {
      const res = await fetch(`/api/matches?room=${encodeURIComponent(currentRoomId)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if (res.status === 401) {
        currentUser = null;
        renderAuthUI();
        return false;
      }
      if (res.ok) {
        const resJson = await res.json().catch(() => null);
        if (resJson && resJson.match && resJson.match.id) {
          activeHistoryMatchId = resJson.match.id;
        }
        await loadSavedMatches();
        return true;
      }
    } catch {}
    return false;
  }

  function enableReplayControls(enabled) {
    btnPlayPause.disabled = !enabled;
    if (btnStepBack) btnStepBack.disabled = !enabled;
    if (btnStepFwd) btnStepFwd.disabled = !enabled;
    if (btnReplayFullscreen) btnReplayFullscreen.disabled = !enabled;
    videoScrubber.disabled = !enabled;
    if (!enabled) {
      btnPlayPause.textContent = '▶ Phát';
      timeLabel.textContent = '00:00 / 00:00';
      videoScrubber.value = 0;
    }
  }

  function syncReplayPlayButton() {
    if (!replayVideoEl.src) {
      btnPlayPause.textContent = '▶ Phát';
      return;
    }
    if (replayVideoEl.ended) {
      btnPlayPause.textContent = '▶ Phát lại';
    } else if (replayVideoEl.paused) {
      btnPlayPause.textContent = '▶ Phát';
    } else {
      btnPlayPause.textContent = '⏸ Tạm dừng';
    }
  }

  function attachReplayMetadataHandlers(autoPlay = true) {
    const syncDur = () => {
      enableReplayControls(true);
      if (Number.isFinite(replayVideoEl.duration) && replayVideoEl.duration > 0) {
        videoScrubber.max = replayVideoEl.duration;
        timeLabel.textContent = `${formatSec(replayVideoEl.currentTime)} / ${formatSec(replayVideoEl.duration)}`;
      }
      syncReplayPlayButton();
    };
    replayVideoEl.onloadedmetadata = () => {
      syncDur();
      if (autoPlay) replayVideoEl.play().catch(() => {});
    };
    replayVideoEl.ondurationchange = syncDur;
  }

  function openReplayInHistory(blob, autoSaved = false) {
    if (replayObjectUrl) URL.revokeObjectURL(replayObjectUrl);
    replayObjectUrl = URL.createObjectURL(blob);
    downloadRecLink.href = replayObjectUrl;
    downloadRecLink.classList.remove('hidden');
    if (btnExportStats) btnExportStats.classList.remove('hidden');
    replayEmptyPlaceholder.classList.add('hidden');

    replayVideoEl.src = replayObjectUrl;
    attachReplayMetadataHandlers(true);

    const stats = cv.getSummaryStats();
    if (!currentMatchStatsExport) {
      currentMatchStatsExport = {
        mode: match.mode,
        maxSmashKmh: stats.maxSmashKmh,
        maxFlightSpeedKmh: stats.maxFlightSpeedKmh,
        smashCount: stats.smashCount,
        rallyShots: cv.rallyShots,
        teamASteps: stats.teamASteps,
        teamBSteps: stats.teamBSteps,
        players: stats.players,
        highlights: recordedHighlights
      };
    }
    renderReplayHighlights(recordedHighlights);
    const saveNote = autoSaved
      ? ' • ✅ Đã lưu vào tài khoản!'
      : !currentUser
        ? ' • 🔐 Đăng nhập bên dưới để lưu lên tài khoản'
        : '';
    replaySummaryStrip.textContent = `Max Smash: ${stats.maxSmashKmh} km/h • Cú đánh: ${cv.rallyShots} • Bước chạy: Đội A ${stats.teamASteps}, Đội B ${stats.teamBSteps}${saveNote}`;
    renderAuthUI();
    switchView('history');
  }

  function playSavedVideoFromHistory(url, label, matchRecord = null) {
    replayEmptyPlaceholder.classList.add('hidden');
    downloadRecLink.href = `${url}?download=1`;
    downloadRecLink.classList.remove('hidden');
    if (btnExportStats) btnExportStats.classList.remove('hidden');
    if (matchRecord) {
      currentMatchStatsExport = matchRecord;
      activeHistoryMatchId = matchRecord.id || null;
      savedMatchesList.querySelectorAll('.saved-item').forEach((card) => {
        card.classList.toggle('playing', Boolean(activeHistoryMatchId && card.dataset.id === activeHistoryMatchId));
      });
    }
    renderReplayHighlights(matchRecord?.highlights || []);
    replayVideoEl.src = url;
    attachReplayMetadataHandlers(true);
    replaySummaryStrip.textContent = `Đang xem lại từ Lịch sử: ${label}`;
  }

  if (btnExportStats) {
    btnExportStats.addEventListener('click', () => {
      const data = currentMatchStatsExport || {
        exportedAt: new Date().toISOString(),
        ...cv.getSummaryStats(),
        highlights: recordedHighlights
      };
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `badminton-stats-${Date.now()}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    });
  }

  async function loadSavedMatches() {
    renderAuthUI();
    if (!currentUser) return;
    try {
      const res = await fetch(`/api/matches?room=${encodeURIComponent(currentRoomId)}`);
      if (res.status === 401) {
        currentUser = null;
        renderAuthUI();
        return;
      }
      const data = await res.json();
      const list = data.matches || [];
      if (list.length === 0) {
        savedMatchesList.innerHTML = '<div class="empty-note">Chưa có trận đấu nào được lưu.</div>';
        return;
      }
      savedMatchesList.innerHTML = list
        .slice(0, 30)
        .map((m, idx) => {
          const dObj = new Date(m.savedAt);
          const dateStr = Number.isNaN(dObj.getTime())
            ? ''
            : dObj.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' });
          const timeStr = Number.isNaN(dObj.getTime())
            ? ''
            : dObj.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
          const dtLabel = dateStr ? `${dateStr} • ${timeStr}` : timeStr;
          const modeTxt = m.mode === 'doubles' ? 'Đôi' : 'Đơn';
          const hlCount = Array.isArray(m.highlights) ? m.highlights.length : 0;
          const hlTxt = hlCount > 0 ? ` • ${hlCount} smash` : '';
          const playDownloadHtml = m.videoUrl
            ? `
                <button class="btn btn-xs btn-primary btn-history-play" data-idx="${idx}">▶ Xem lại</button>
                <a class="btn btn-xs btn-accent" href="${m.videoUrl}?download=1" download="${m.videoFilename || 'match.webm'}">⬇ Tải Video</a>
              `
            : '';
          const isPlayingCard = activeHistoryMatchId && m.id === activeHistoryMatchId;
          return `
            <div class="saved-item${isPlayingCard ? ' playing' : ''}" data-id="${m.id}">
              <div class="saved-item-top">
                <span><strong>${modeTxt}</strong>${hlTxt} • 📅 ${dtLabel}</span>
                <span class="mono">⚡ ${m.maxSmashKmh || 0} km/h</span>
              </div>
              <div class="saved-item-actions">
                ${playDownloadHtml}
                <button class="btn btn-xs btn-outline btn-history-delete" data-id="${m.id}" data-url="${m.videoUrl || ''}" title="Xóa trận này khỏi lịch sử">🗑️ Xóa</button>
              </div>
            </div>
          `;
        })
        .join('');

      savedMatchesList.querySelectorAll('.btn-history-play').forEach((btn) => {
        btn.addEventListener('click', () => {
          const rec = list[Number(btn.dataset.idx)];
          if (!rec || !rec.videoUrl) return;
          const modeTxt = rec.mode === 'doubles' ? 'Đôi' : 'Đơn';
          playSavedVideoFromHistory(rec.videoUrl, `${modeTxt} • Max ${rec.maxSmashKmh || 0} km/h`, rec);
        });
      });

      savedMatchesList.querySelectorAll('.btn-history-delete').forEach((btn) => {
        let confirmArmed = false;
        let resetTimer = null;
        btn.addEventListener('click', async () => {
          if (!confirmArmed) {
            confirmArmed = true;
            btn.textContent = '✓ Xác nhận xóa?';
            btn.classList.add('btn-danger');
            clearTimeout(resetTimer);
            resetTimer = setTimeout(() => {
              confirmArmed = false;
              btn.textContent = '🗑️ Xóa';
              btn.classList.remove('btn-danger');
            }, 3000);
            return;
          }
          clearTimeout(resetTimer);
          btn.disabled = true;
          btn.textContent = 'Đang xóa...';
          try {
            const delRes = await fetch(`/api/matches/${encodeURIComponent(btn.dataset.id)}?room=${encodeURIComponent(currentRoomId)}`, {
              method: 'DELETE'
            });
            if (delRes.ok) {
              if (btn.dataset.url && replayVideoEl.src && replayVideoEl.src.includes(btn.dataset.url)) {
                replayVideoEl.pause();
                replayVideoEl.removeAttribute('src');
                replayVideoEl.load();
                activeHistoryMatchId = null;
                enableReplayControls(false);
                replayEmptyPlaceholder.classList.remove('hidden');
                downloadRecLink.classList.add('hidden');
                if (btnExportStats) btnExportStats.classList.add('hidden');
                renderReplayHighlights([]);
                replaySummaryStrip.textContent = 'Chọn một trận đấu đã lưu để xem chi tiết thông số Smash và bước chạy.';
              }
              await loadSavedMatches();
            } else {
              btn.disabled = false;
              btn.textContent = '🗑️ Xóa';
            }
          } catch {
            btn.disabled = false;
            btn.textContent = '🗑️ Xóa';
          }
        });
      });
    } catch {
      savedMatchesList.innerHTML = '<div class="empty-note">Không tải được lịch sử.</div>';
    }
  }

  document.getElementById('btnRefreshHistory').addEventListener('click', loadSavedMatches);
  if (btnChangeRoom) {
    btnChangeRoom.addEventListener('click', () => {
      const entered = window.prompt('Nhập mã Phòng / CLB của bạn (chữ, số, dấu - hoặc _):', currentRoomId);
      if (entered === null) return;
      const clean = sanitizeRoomId(entered);
      if (!clean) return;
      currentRoomId = clean;
      try {
        localStorage.setItem(ROOM_STORAGE_KEY, currentRoomId);
      } catch {}
      syncRoomBadgeUI();
      loadSavedMatches();
    });
  }
  if (btnCopyRoomLink) {
    btnCopyRoomLink.addEventListener('click', () => {
      const shareUrl = `${window.location.origin}/?room=${encodeURIComponent(currentRoomId)}`;
      navigator.clipboard?.writeText(shareUrl).catch(() => {});
      btnCopyRoomLink.textContent = '✅ Đã chép';
      setTimeout(() => {
        btnCopyRoomLink.textContent = '🔗 Link phòng';
      }, 1500);
    });
  }
  btnNewMatchFromHistory.addEventListener('click', () => {
    replayVideoEl.pause();
    switchView('setup');
  });

  // --- Replay Controls ---
  function toggleReplayPlayback() {
    if (!replayVideoEl.src) return;
    if (replayVideoEl.paused || replayVideoEl.ended) {
      if (replayVideoEl.ended) replayVideoEl.currentTime = 0;
      replayVideoEl.play().catch(() => {});
    } else {
      replayVideoEl.pause();
    }
  }

  function stepReplaySeconds(delta) {
    if (!replayVideoEl.src || !Number.isFinite(replayVideoEl.duration)) return;
    const nextTime = Math.max(0, Math.min(replayVideoEl.duration, (replayVideoEl.currentTime || 0) + delta));
    replayVideoEl.currentTime = nextTime;
    videoScrubber.value = nextTime;
    timeLabel.textContent = `${formatSec(nextTime)} / ${formatSec(replayVideoEl.duration)}`;
  }

  btnPlayPause.addEventListener('click', toggleReplayPlayback);
  replayVideoEl.addEventListener('click', toggleReplayPlayback);
  replayVideoEl.addEventListener('dblclick', () => {
    if (btnReplayFullscreen && !btnReplayFullscreen.disabled) btnReplayFullscreen.click();
  });
  replayVideoEl.addEventListener('play', syncReplayPlayButton);
  replayVideoEl.addEventListener('pause', syncReplayPlayButton);
  replayVideoEl.addEventListener('ended', syncReplayPlayButton);

  if (btnStepBack) btnStepBack.addEventListener('click', () => stepReplaySeconds(-3));
  if (btnStepFwd) btnStepFwd.addEventListener('click', () => stepReplaySeconds(3));
  if (btnReplayFullscreen) {
    btnReplayFullscreen.addEventListener('click', () => {
      const target = replayPlayerBox || replayVideoEl;
      if (!document.fullscreenElement) {
        target.requestFullscreen?.().catch(() => {});
      } else {
        document.exitFullscreen?.().catch(() => {});
      }
    });
  }

  document.addEventListener('keydown', (e) => {
    if (activeView !== 'history' || !replayVideoEl.src) return;
    const tag = (e.target && e.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || tag === 'BUTTON') return;
    if (e.code === 'Space') {
      e.preventDefault();
      toggleReplayPlayback();
    } else if (e.code === 'ArrowLeft') {
      e.preventDefault();
      stepReplaySeconds(-3);
    } else if (e.code === 'ArrowRight') {
      e.preventDefault();
      stepReplaySeconds(3);
    }
  });

  speedBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      speedBtns.forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      replayVideoEl.playbackRate = Number(btn.dataset.rate) || 1;
    });
  });

  videoScrubber.addEventListener('pointerdown', () => { isScrubbingVideo = true; });
  videoScrubber.addEventListener('mousedown', () => { isScrubbingVideo = true; });
  videoScrubber.addEventListener('touchstart', () => { isScrubbingVideo = true; }, { passive: true });
  const endScrub = () => { isScrubbingVideo = false; };
  videoScrubber.addEventListener('pointerup', endScrub);
  videoScrubber.addEventListener('mouseup', endScrub);
  videoScrubber.addEventListener('touchend', endScrub);
  videoScrubber.addEventListener('change', () => {
    if (Number.isFinite(replayVideoEl.duration)) {
      replayVideoEl.currentTime = Number(videoScrubber.value);
    }
    isScrubbingVideo = false;
  });
  videoScrubber.addEventListener('input', () => {
    if (Number.isFinite(replayVideoEl.duration)) {
      replayVideoEl.currentTime = Number(videoScrubber.value);
      timeLabel.textContent = `${formatSec(Number(videoScrubber.value))} / ${formatSec(replayVideoEl.duration)}`;
    }
  });

  // --- Calibration, Shuttle Focus & Player Refocus (Setup & Live Arena) ---
  function toggleCalibrationMode() {
    isCalibrating = !isCalibrating;
    if (isCalibrating && isFocusingShuttle) {
      isFocusingShuttle = false;
      if (btnFocusShuttle) btnFocusShuttle.classList.remove('active');
    }
    calibBanner.classList.toggle('hidden', !isCalibrating);
    btnCalibrate.classList.toggle('active', isCalibrating);
    if (btnArenaCalib) btnArenaCalib.classList.toggle('active', isCalibrating);
    displayCanvas.classList.toggle('calibrating', isCalibrating);
    updateCalibQualityUI();
  }

  btnCalibrate.addEventListener('click', toggleCalibrationMode);
  if (btnArenaCalib) btnArenaCalib.addEventListener('click', toggleCalibrationMode);

  if (btnFocusShuttle) {
    btnFocusShuttle.addEventListener('click', () => {
      isFocusingShuttle = !isFocusingShuttle;
      if (isFocusingShuttle && isCalibrating) {
        isCalibrating = false;
        calibBanner.classList.add('hidden');
        if (btnArenaCalib) btnArenaCalib.classList.remove('active');
      }
      btnFocusShuttle.classList.toggle('active', isFocusingShuttle);
      displayCanvas.classList.toggle('calibrating', isFocusingShuttle);
      setStatus(
        'calib',
        isFocusingShuttle
          ? '🏸 Bấm/chạm trực tiếp vào QUẢ CẦU TRẮNG trên màn hình để khóa focus!'
          : 'Đã thoát chế độ chạm chọn quả cầu.'
      );
    });
  }

  if (btnRefocusPlayers) {
    btnRefocusPlayers.addEventListener('click', () => {
      cv.unlockAllPlayers();
      cachedNearPoses = [];
      cachedFarPoses = [];
      cv.resetBackground();
      if (latestCvCandidates && latestCvCandidates.length > 0) {
        cv.autoLockDetectedPlayers(latestCvCandidates, performance.now());
      }
      renderBroadcastPlayerBars(cv.getPlayerSummaries());
      setStatus('live', '🔄 Đã reset & quét lại các VĐV nằm bên trong 4 góc sân!');
    });
  }

  if (btnAutoDetectCorners) {
    btnAutoDetectCorners.addEventListener('click', () => {
      if (videoEl && videoEl.readyState >= 2) {
        drawSourceFrame(analysisCtx, videoEl, 0, 0, ANALYSIS_W, ANALYSIS_H);
        const imgData = analysisCtx.getImageData(0, 0, ANALYSIS_W, ANALYSIS_H);
        const resCourt = detectBadmintonCourt(imgData);
        if (resCourt.detected && resCourt.corners) {
          const sx = DISPLAY_W / ANALYSIS_W;
          const sy = DISPLAY_H / ANALYSIS_H;
          applyCalibration(resCourt.corners.map((c) => ({ x: c.x * sx, y: c.y * sy })));
          cv.resetBackground();
          courtDetected = true;
          courtAutoFallback = false;
          setStatus('live', '✅ Đã tự động bắt lại 4 góc sân trên khung hình hiện tại!');
        } else {
          setStatus('calib', resCourt.reason || 'Chưa bắt rõ đường kẻ biên — hãy kéo 4 chấm vàng bằng tay.');
        }
      }
    });
  }

  if (selShuttleColor) {
    selShuttleColor.addEventListener('change', () => {
      cv.setConfig({ shuttleColorMode: selShuttleColor.value });
      setStatus('live', `Đã chuyển lọc cầu: ${selShuttleColor.options[selShuttleColor.selectedIndex].text}`);
    });
  }

  btnDoneCalib.addEventListener('click', () => {
    isCalibrating = false;
    manualCalibrated = true;
    courtDetected = true;
    courtAutoFallback = false;
    calibBanner.classList.add('hidden');
    btnDoneCalib.textContent = 'Xong';
    if (calibGuideText) {
      calibGuideText.innerHTML = '🎯 Kéo <strong>4 góc ngoài sân đôi (6.10m × 13.40m)</strong>: Trên-Trái → Trên-Phải → Dưới-Phải → Dưới-Trái.';
    }
    btnCalibrate.classList.remove('active');
    if (btnArenaCalib) btnArenaCalib.classList.remove('active');
    displayCanvas.classList.remove('calibrating');
    saveCornersToStorage(displayCorners);
    cv.resetBackground();
    refreshScanPanel();

    if (sourceMode === 'video' && activeView === 'setup') {
      if (videoEl && videoEl.readyState >= 2) {
        drawSourceFrame(analysisCtx, videoEl, 0, 0, ANALYSIS_W, ANALYSIS_H);
        const frameImg = analysisCtx.getImageData(0, 0, ANALYSIS_W, ANALYSIS_H);
        cv._lastImageData = frameImg;
        cv.autoLockDetectedPlayers(latestCvCandidates, performance.now());
      }
      enterArenaAndStartMatch({ autoFromVideo: true });
    }
  });

  if (btnUseSavedCorners) {
    btnUseSavedCorners.addEventListener('click', () => {
      const saved = loadSavedCorners();
      if (!saved) return;
      applyCalibration(saved);
      manualCalibrated = true;
      courtDetected = true;
      courtAutoFallback = false;
      isCalibrating = false;
      calibBanner.classList.add('hidden');
      btnCalibrate.classList.remove('active');
      displayCanvas.classList.remove('calibrating');
      cv.resetBackground();
      updateReadinessUI();
      setStatus('live', '📌 Đã áp dụng lại 4 góc sân đã lưu từ lần trước!');
    });
  }

  btnResetCorners.addEventListener('click', () => {
    applyCalibration(getDefaultCorners());
    cv.resetBackground();
  });

  btnResetBg.addEventListener('click', () => cv.resetBackground());

  function getCanvasCoords(evt) {
    const rect = displayCanvas.getBoundingClientRect();
    return {
      x: ((evt.clientX - rect.left) / rect.width) * DISPLAY_W,
      y: ((evt.clientY - rect.top) / rect.height) * DISPLAY_H
    };
  }

  displayCanvas.addEventListener('pointerdown', (evt) => {
    const pt = getCanvasCoords(evt);
    if (isFocusingShuttle && !isCalibrating) {
      const ax = (pt.x / DISPLAY_W) * ANALYSIS_W;
      const ay = (pt.y / DISPLAY_H) * ANALYSIS_H;
      const tapMs = sourceMode === 'video' ? (videoEl.currentTime || 0) * 1000 : performance.now();
      cv.focusShuttleAtPixel(ax, ay, tapMs);
      shuttleFocusTap = { x: pt.x, y: pt.y, untilMs: performance.now() + 1800 };
      isFocusingShuttle = false;
      if (btnFocusShuttle) btnFocusShuttle.classList.remove('active');
      displayCanvas.classList.remove('calibrating');
      setStatus('live', '🎯 Đã khóa focus ngay tại vị trí quả cầu vừa chọn!');
      return;
    }
    if (!isCalibrating) return;
    let closest = -1;
    let minD = 42;
    displayCorners.forEach((c, idx) => {
      const d = Math.hypot(c.x - pt.x, c.y - pt.y);
      if (d < minD) {
        minD = d;
        closest = idx;
      }
    });
    if (closest >= 0) {
      draggedCornerIdx = closest;
      displayCanvas.setPointerCapture(evt.pointerId);
    }
  });

  displayCanvas.addEventListener('pointermove', (evt) => {
    if (!isCalibrating || draggedCornerIdx < 0) return;
    const pt = getCanvasCoords(evt);
    displayCorners[draggedCornerIdx] = {
      x: Math.max(10, Math.min(DISPLAY_W - 10, pt.x)),
      y: Math.max(10, Math.min(DISPLAY_H - 10, pt.y))
    };
    applyCalibration(displayCorners);
  });

  displayCanvas.addEventListener('pointerup', () => { draggedCornerIdx = -1; });

  // --- Modals & Audio ---
  btnOpenTuning.addEventListener('click', () => tuningModal.classList.remove('hidden'));
  btnCloseTuning.addEventListener('click', () => tuningModal.classList.add('hidden'));
  tuningModal.addEventListener('click', (e) => {
    if (e.target === tuningModal) tuningModal.classList.add('hidden');
  });

  async function refreshOfflineAiModalStatus() {
    if (!offlineModelStatus) return;
    if (shuttleAi.status === 'ready') {
      offlineModelStatus.textContent = '✅ Sẵn sàng (đã nạp vào bộ nhớ)';
      return;
    }
    const cached = await shuttleAi.isModelCached();
    if (cached) {
      offlineModelStatus.textContent = '✅ Đã lưu cache trên máy (dùng được offline)';
      return;
    }
    try {
      const info = await fetch('/api/server-info').then((r) => r.json());
      offlineModelStatus.textContent = info.localModelAvailable
        ? '✅ Đã có sẵn TrackNetV3 FP16 offline trên server (22.7 MB)'
        : '⚠️ Chưa lưu cache offline (cần mạng hoặc nạp file .onnx)';
    } catch {
      offlineModelStatus.textContent = '⚠️ Chưa lưu cache offline (cần mạng hoặc nạp file .onnx)';
    }
  }

  btnMobileConnect.addEventListener('click', async () => {
    mobileModal.classList.remove('hidden');
    refreshOfflineAiModalStatus();
    try {
      const info = await fetch('/api/server-info').then((r) => r.json());
      if (cloudNoticeBar) cloudNoticeBar.classList.toggle('hidden', !info.isCloud);
      const roomShareUrl = `${window.location.origin}/?room=${encodeURIComponent(currentRoomId)}`;
      const isPublicOrigin = info.isCloud || (window.location.protocol === 'https:' && window.location.hostname !== 'localhost');
      const httpsList = isPublicOrigin ? [roomShareUrl] : (info.httpsUrls || []);
      const httpList = isPublicOrigin ? [] : (info.lanUrls || [window.location.origin]);
      lanUrlBox.innerHTML = [
        ...httpsList.map(
          (u) =>
            `<div class="lan-url-row"><span>🔒 HTTPS: <strong>${u}</strong></span><button class="btn btn-xs btn-outline btn-copy-url" data-url="${u}">📋 Copy</button></div>`
        ),
        ...httpList.map(
          (u) =>
            `<div class="lan-url-row"><span>🌐 HTTP: <strong>${u}</strong></span><button class="btn btn-xs btn-outline btn-copy-url" data-url="${u}">📋 Copy</button></div>`
        )
      ].join('');
      lanUrlBox.querySelectorAll('.btn-copy-url').forEach((btn) => {
        btn.addEventListener('click', () => {
          navigator.clipboard?.writeText(btn.dataset.url).catch(() => {});
          btn.textContent = '✅ Đã chép';
          setTimeout(() => {
            btn.textContent = '📋 Copy';
          }, 1500);
        });
      });
    } catch {
      lanUrlBox.textContent = window.location.origin;
    }
  });
  if (btnPreloadTrackNet) {
    btnPreloadTrackNet.addEventListener('click', async () => {
      if (offlineModelStatus) offlineModelStatus.textContent = '⏳ Đang tải & lưu vào bộ nhớ...';
      const ok = await shuttleAi.init(updateShuttleBadge);
      if (offlineModelStatus) {
        offlineModelStatus.textContent = ok
          ? '✅ Đã tải & lưu sẵn TrackNetV3 AI trên điện thoại!'
          : '❌ Không tải được từ mạng (hãy chọn file .onnx trong ⚙️ Tinh chỉnh)';
      }
    });
  }
  btnCloseMobileModal.addEventListener('click', () => mobileModal.classList.add('hidden'));
  mobileModal.addEventListener('click', (e) => {
    if (e.target === mobileModal) mobileModal.classList.add('hidden');
  });

  btnToggleSfx.addEventListener('click', () => {
    audio.sfxEnabled = !audio.sfxEnabled;
    btnToggleSfx.classList.toggle('active', audio.sfxEnabled);
  });
  btnToggleVoice.addEventListener('click', () => {
    audio.voiceEnabled = !audio.voiceEnabled;
    btnToggleVoice.classList.toggle('active', audio.voiceEnabled);
  });

  // Tuning Sliders
  const rngSmashThresh = document.getElementById('rngSmashThresh');
  const rngMotionThresh = document.getElementById('rngMotionThresh');
  const rngBrightThresh = document.getElementById('rngBrightThresh');
  const rngStride = document.getElementById('rngStride');
  const rngFlightScale = document.getElementById('rngFlightScale');

  rngSmashThresh.addEventListener('input', () => {
    const v = Number(rngSmashThresh.value);
    document.getElementById('valSmashThresh').textContent = `${v} km/h`;
    cv.setConfig({ smashThresholdKmh: v });
  });
  rngMotionThresh.addEventListener('input', () => {
    const v = Number(rngMotionThresh.value);
    document.getElementById('valMotionThresh').textContent = `${v}`;
    cv.setConfig({ motionThreshold: v });
  });
  rngBrightThresh.addEventListener('input', () => {
    const v = Number(rngBrightThresh.value);
    document.getElementById('valBrightThresh').textContent = `${v}`;
    cv.setConfig({ brightnessThreshold: v });
  });
  rngStride.addEventListener('input', () => {
    const v = Number(rngStride.value);
    document.getElementById('valStride').textContent = `${v.toFixed(2)} m`;
    cv.setConfig({ strideLengthM: v });
  });
  rngFlightScale.addEventListener('input', () => {
    const v = Number(rngFlightScale.value);
    document.getElementById('valFlightScale').textContent = `${v.toFixed(2)}x`;
    cv.setConfig({ flightScale: v });
  });

  const LIGHTING_PRESETS = {
    indoor: { motion: 22, bright: 145, scale: 0.78 },
    bright: { motion: 26, bright: 185, scale: 0.78 },
    dim: { motion: 16, bright: 120, scale: 0.78 }
  };
  document.querySelectorAll('.preset-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.preset-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      const p = LIGHTING_PRESETS[btn.dataset.preset] || LIGHTING_PRESETS.indoor;
      rngMotionThresh.value = p.motion;
      rngBrightThresh.value = p.bright;
      rngFlightScale.value = p.scale;
      document.getElementById('valMotionThresh').textContent = `${p.motion}`;
      document.getElementById('valBrightThresh').textContent = `${p.bright}`;
      document.getElementById('valFlightScale').textContent = `${p.scale.toFixed(2)}x`;
      cv.setConfig({ motionThreshold: p.motion, brightnessThreshold: p.bright, flightScale: p.scale });
      cv.resetBackground();
    });
  });

  function setStatus(type, msg) {
    statusDot.className = `dot ${type}`;
    statusText.textContent = msg;
  }

  function showCallout(inBounds, title, detail) {
    callBadge.textContent = title;
    callDetail.textContent = detail;
    callBanner.classList.toggle('out', !inBounds);
    callBanner.classList.remove('hidden');
    clearTimeout(callBannerTimer);
    callBannerTimer = setTimeout(() => callBanner.classList.add('hidden'), 2200);
  }

  function showSmashAlert(speedKmh) {
    smashBannerSpeed.textContent = speedKmh;
    smashBanner.classList.remove('hidden');
    clearTimeout(smashBannerTimer);
    smashBannerTimer = setTimeout(() => smashBanner.classList.add('hidden'), 1400);
  }

  function handleCVEvents(events) {
    if (activeView !== 'arena') return;
    for (const ev of events) {
      if (ev.type === 'smash') {
        const elapsedSec = isLiveRecording
          ? Math.max(0, (performance.now() - recStartMs) / 1000)
          : sourceMode === 'video'
            ? videoEl.currentTime || 0
            : 0;
        if (recordedHighlights.length < 40) {
          recordedHighlights.push({
            elapsedSec: Number(elapsedSec.toFixed(1)),
            speedKmh: ev.speedKmh,
            hitterLabel: ev.hitterLabel || (ev.hitterSide === 'far' ? 'Đội B' : 'Đội A')
          });
          renderArenaHudSummary();
        }
        audio.playSmash();
        showSmashAlert(ev.speedKmh);
        audio.speak(`Đập cầu ${ev.speedKmh} kilômét giờ`);
      }
    }
  }

  function formatRallyTime(ms) {
    const totalCs = Math.floor(ms / 10);
    const cs = totalCs % 100;
    const totalSec = Math.floor(totalCs / 100);
    const s = totalSec % 60;
    const m = Math.floor(totalSec / 60);
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
  }

  function formatSec(sec) {
    if (!Number.isFinite(sec)) return '00:00';
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  function renderBroadcastPlayerBars(players) {
    if (arenaPlayersBar) {
      const stripHtml = Object.values(players)
        .map(
          (p) => `
            <div class="ap-chip" style="border-left-color:${p.color}">
              <span class="ap-dot" style="background:${p.color};box-shadow:0 0 0 3px ${p.color}30"></span>
              <strong>${p.label}</strong>
              <span class="ap-stat"><b>${p.steps}</b> bước</span>
              <span class="ap-stat"><b>${p.hits}</b> chạm</span>
              <span class="ap-spd">${p.topSpeedMps.toFixed(1)} m/s</span>
            </div>
          `
        )
        .join('');
      if (stripHtml !== lastBarsHtml) {
        lastBarsHtml = stripHtml;
        arenaPlayersBar.innerHTML = stripHtml;
      }
    }
    if (broadcastPlayerBars) broadcastPlayerBars.classList.add('hidden');
  }

  function renderSpeedMetrics(stats) {
    valRallyTime.textContent = formatRallyTime(stats.rallyTimeMs);
    valRallyShots.textContent = stats.totalHits ?? stats.rallyShots;
    valShotSpeed.textContent = stats.lastShotSpeedKmh || stats.currentSpeedKmh;
    valMaxSmash.textContent = stats.maxSmashKmh;
  }

  function renderMiniCourt(players, shuttle) {
    const w = miniCanvas.width;
    const h = miniCanvas.height;
    const pad = 14;
    const cw = w - pad * 2;
    const ch = h - pad * 2;
    const toMini = (mx, my) => ({
      x: pad + (mx / COURT_DIMS.WIDTH_DOUBLES) * cw,
      y: pad + (my / COURT_DIMS.LENGTH) * ch
    });

    miniCtx.clearRect(0, 0, w, h);
    miniCtx.fillStyle = '#080c12';
    miniCtx.fillRect(0, 0, w, h);

    const isDoubles = match.mode === 'doubles';
    const activeLeft = isDoubles ? 0 : COURT_DIMS.SIDE_ALLEY;
    const activeWidth = isDoubles ? COURT_DIMS.WIDTH_DOUBLES : COURT_DIMS.WIDTH_SINGLES;
    const tl = toMini(activeLeft, 0);
    const br = toMini(activeLeft + activeWidth, COURT_DIMS.LENGTH);
    miniCtx.fillStyle = '#0f2b22';
    miniCtx.fillRect(tl.x, tl.y, br.x - tl.x, br.y - tl.y);

    for (const l of getCourtWireframeLines()) {
      const p1 = toMini(l.x1, l.y1);
      const p2 = toMini(l.x2, l.y2);
      miniCtx.strokeStyle = l.type === 'net' ? '#fbbf24' : 'rgba(255,255,255,0.5)';
      miniCtx.lineWidth = l.type === 'net' ? 2 : 1;
      miniCtx.beginPath();
      miniCtx.moveTo(p1.x, p1.y);
      miniCtx.lineTo(p2.x, p2.y);
      miniCtx.stroke();
    }

    if (chkHeatmap.checked) {
      for (const p of Object.values(players)) {
        miniCtx.fillStyle = `${p.color}24`;
        for (const hp of p.heatmap) {
          const pt = toMini(hp.x, hp.y);
          miniCtx.beginPath();
          miniCtx.arc(pt.x, pt.y, 4, 0, Math.PI * 2);
          miniCtx.fill();
        }
      }
    }

    for (const p of Object.values(players)) {
      if (!p.pos) continue;
      const pt = toMini(p.pos.x, p.pos.y);
      miniCtx.fillStyle = p.color;
      miniCtx.strokeStyle = '#fff';
      miniCtx.lineWidth = 1.5;
      miniCtx.beginPath();
      miniCtx.arc(pt.x, pt.y, 6, 0, Math.PI * 2);
      miniCtx.fill();
      miniCtx.stroke();
    }

    if (shuttle) {
      const spt = toMini(shuttle.mx, shuttle.my);
      miniCtx.fillStyle = '#fde047';
      miniCtx.beginPath();
      miniCtx.arc(spt.x, spt.y, 4, 0, Math.PI * 2);
      miniCtx.fill();
    }
  }

  function drawDisplayOverlay(cvResult) {
    displayCtx.clearRect(0, 0, DISPLAY_W, DISPLAY_H);
    const showOverlay = chkShowOverlay.checked;
    const scaleX = DISPLAY_W / ANALYSIS_W;
    const scaleY = DISPLAY_H / ANALYSIS_H;

    const b1Done = cv.areAllPlayersLocked();
    // Keep match playback in Arena completely free of distracting court wireframe lines unless calibrating corners!
    if (showOverlay && displayTransform && (isCalibrating || (activeView === 'setup' && (courtDetected || manualCalibrated) && b1Done))) {
      const isDoubles = match.mode === 'doubles';
      for (const l of getCourtWireframeLines()) {
        const p1 = displayTransform.toPixels(l.x1, l.y1);
        const p2 = displayTransform.toPixels(l.x2, l.y2);
        displayCtx.strokeStyle =
          l.type === 'net'
            ? 'rgba(251, 191, 36, 0.72)'
            : l.type === 'outer' && isDoubles
              ? 'rgba(52, 211, 153, 0.72)'
              : l.type === 'singles' && !isDoubles
                ? 'rgba(56, 189, 248, 0.72)'
                : 'rgba(255, 255, 255, 0.24)';
        displayCtx.lineWidth = l.type === 'net' ? 2 : 1.3;
        displayCtx.beginPath();
        displayCtx.moveTo(p1.x, p1.y);
        displayCtx.lineTo(p2.x, p2.y);
        displayCtx.stroke();
      }
    }

    if (showOverlay && cvResult && activeView === 'arena') {
      const frameClockMs = cv._lastFrameMs || 0;
      const animSec = performance.now() * 0.001;
      const breathe = Math.sin(animSec * 4.2);
      const renderedTags = [];

      for (const p of Object.values(cvResult.players)) {
        const inCourt =
          p.pos &&
          p.pos.x >= -0.22 &&
          p.pos.x <= 6.32 &&
          p.pos.y >= -0.25 &&
          p.pos.y <= 13.65;
        const isFresh = frameClockMs === 0 || Math.abs(frameClockMs - (p.lastUpdateMs || 0)) < 1100;
        if (!inCourt || !isFresh) continue;

        const isNear = p.pos.y >= 6.7;
        const targetFoot = p.footPx || (p.bbox ? { x: p.bbox.x + p.bbox.w * 0.5, y: p.bbox.y + p.bbox.h } : null);
        const bwMin = isNear ? 28 : 16;
        const bwMax = isNear ? 96 : 46;
        const bhMin = isNear ? 56 : 28;
        const bhMax = isNear ? 195 : 88;
        const rawBw = p.bbox ? Math.max(bwMin, Math.min(bwMax, p.bbox.w * scaleX)) : isNear ? 52 : 28;
        const rawClampH = p.bbox ? Math.max(bhMin, Math.min(bhMax, p.bbox.h * scaleY)) : isNear ? 105 : 46;

        let fx = null;
        let fy = null;
        let fw = rawBw;
        let fh = rawClampH;

        if (targetFoot) {
          const tx = targetFoot.x * scaleX;
          const ty = targetFoot.y * scaleY;
          const prevRender = smoothFootRender[p.id];
          fx = prevRender ? prevRender.x + (tx - prevRender.x) * 0.42 : tx;
          fy = prevRender ? prevRender.y + (ty - prevRender.y) * 0.42 : ty;
          fh = prevRender && prevRender.h ? prevRender.h + (rawClampH - prevRender.h) * 0.35 : rawClampH;
          fw = prevRender && prevRender.w ? prevRender.w + (rawBw - prevRender.w) * 0.35 : rawBw;
          smoothFootRender[p.id] = { x: fx, y: fy, w: fw, h: fh };

          const depthScale = 0.55 + Math.max(0, Math.min(1, p.pos.y / 13.4)) * 0.65;
          const rx = 24 * depthScale;
          const ry = 8.0 * depthScale;
          displayCtx.save();

          // Lightweight court contact aura under athlete shoes (zero per-frame gradient allocation)
          displayCtx.fillStyle = `${p.color}24`;
          displayCtx.beginPath();
          displayCtx.ellipse(fx, fy, rx + 6, ry + 3.5, 0, 0, Math.PI * 2);
          displayCtx.fill();

          const pulseScale = 1 + (p.currentSpeedMps >= 0.4 ? breathe * 0.04 : 0);
          displayCtx.strokeStyle = `${p.color}55`;
          displayCtx.lineWidth = 3.0;
          displayCtx.beginPath();
          displayCtx.ellipse(fx, fy, (rx + 2) * pulseScale, (ry + 1) * pulseScale, 0, 0, Math.PI * 2);
          displayCtx.stroke();

          displayCtx.strokeStyle = p.color;
          displayCtx.lineWidth = 2.2;
          displayCtx.beginPath();
          displayCtx.ellipse(fx, fy, rx, ry, 0, 0, Math.PI * 2);
          displayCtx.stroke();

          if (p.currentSpeedMps >= 0.5) {
            const mpsTxt = `${p.currentSpeedMps.toFixed(1)} m/s`;
            displayCtx.font = '600 9.5px "Be Vietnam Pro", sans-serif';
            const mw = displayCtx.measureText(mpsTxt).width + 12;
            const my = Math.min(DISPLAY_H - 38, fy + ry + 5);
            displayCtx.fillStyle = 'rgba(13, 20, 26, 0.82)';
            displayCtx.beginPath();
            displayCtx.roundRect(fx - mw * 0.5, my, mw, 15, 7.5);
            displayCtx.fill();
            displayCtx.fillStyle = '#34d399';
            displayCtx.textAlign = 'center';
            displayCtx.textBaseline = 'middle';
            displayCtx.fillText(mpsTxt, fx, my + 7.5);
          }
          displayCtx.restore();
        } else if (displayTransform) {
          const dispPt = displayTransform.toPixels(p.pos.x, p.pos.y);
          fx = dispPt.x;
          fy = dispPt.y;
          const ringPts = displayTransform.projectCourtCircle(p.pos.x, p.pos.y, 0.52, 24);
          if (ringPts.length > 2) {
            displayCtx.save();
            displayCtx.strokeStyle = p.color;
            displayCtx.lineWidth = 2.4;
            displayCtx.beginPath();
            ringPts.forEach((pt, i) => (i === 0 ? displayCtx.moveTo(pt.x, pt.y) : displayCtx.lineTo(pt.x, pt.y)));
            displayCtx.closePath();
            displayCtx.stroke();
            displayCtx.fillStyle = `${p.color}20`;
            displayCtx.fill();
            displayCtx.restore();
          }
        }

        if (fx !== null && fy !== null) {
          const bxFrame = Math.max(4, Math.min(DISPLAY_W - fw - 4, fx - fw * 0.5));
          const byFrame = Math.max(14, fy - fh);
          const corner = Math.max(6, Math.min(13, Math.round(fh * 0.16)));

          // Sleek sports tactical corner-bracket box hugging the real athlete head-to-shoe
          displayCtx.save();
          displayCtx.fillStyle = `${p.color}0e`;
          displayCtx.fillRect(bxFrame, byFrame, fw, fh);
          displayCtx.strokeStyle = `${p.color}cc`;
          displayCtx.lineWidth = 1.9;
          displayCtx.lineCap = 'round';
          displayCtx.beginPath();
          // Top-left
          displayCtx.moveTo(bxFrame, byFrame + corner);
          displayCtx.lineTo(bxFrame, byFrame);
          displayCtx.lineTo(bxFrame + corner, byFrame);
          // Top-right
          displayCtx.moveTo(bxFrame + fw - corner, byFrame);
          displayCtx.lineTo(bxFrame + fw, byFrame);
          displayCtx.lineTo(bxFrame + fw, byFrame + corner);
          // Bottom-left
          displayCtx.moveTo(bxFrame, byFrame + fh - corner);
          displayCtx.lineTo(bxFrame, byFrame + fh);
          displayCtx.lineTo(bxFrame + corner, byFrame + fh);
          // Bottom-right
          displayCtx.moveTo(bxFrame + fw - corner, byFrame + fh);
          displayCtx.lineTo(bxFrame + fw, byFrame + fh);
          displayCtx.lineTo(bxFrame + fw, byFrame + fh - corner);
          displayCtx.stroke();

          const idTxt = p.label;
          const statTxt = p.steps > 0 ? ` · ${p.steps}b` : '';
          displayCtx.font = '700 11px "Be Vietnam Pro", sans-serif';
          const fullW = displayCtx.measureText(idTxt + statTxt).width + 22;
          let tagY = Math.max(22, byFrame - 12);
          for (const prevTag of renderedTags) {
            if (Math.abs(fx - prevTag.x) < (fullW + prevTag.w) * 0.48 && Math.abs(tagY - prevTag.y) < 22) {
              tagY = Math.max(16, prevTag.y - 23);
            }
          }
          renderedTags.push({ x: fx, y: tagY, w: fullW });

          const bx0 = Math.max(6, Math.min(DISPLAY_W - fullW - 6, fx - fullW * 0.5));
          const by0 = tagY - 10;

          displayCtx.fillStyle = 'rgba(15, 23, 34, 0.88)';
          displayCtx.strokeStyle = 'rgba(255, 255, 255, 0.24)';
          displayCtx.lineWidth = 1.2;
          displayCtx.beginPath();
          displayCtx.roundRect(bx0, by0, fullW, 20, 10);
          displayCtx.fill();
          displayCtx.stroke();

          displayCtx.fillStyle = p.color;
          displayCtx.beginPath();
          displayCtx.arc(bx0 + 10, tagY, 3.5, 0, Math.PI * 2);
          displayCtx.fill();

          displayCtx.textBaseline = 'middle';
          displayCtx.textAlign = 'left';
          displayCtx.fillStyle = '#ffffff';
          displayCtx.font = '700 11px "Be Vietnam Pro", sans-serif';
          displayCtx.fillText(idTxt, bx0 + 17, tagY);
          if (statTxt) {
            const iw = displayCtx.measureText(idTxt).width;
            displayCtx.fillStyle = '#cbd5e1';
            displayCtx.font = '500 10px "Be Vietnam Pro", sans-serif';
            displayCtx.fillText(statTxt, bx0 + 17 + iw, tagY);
          }
          displayCtx.restore();
        }
      }

      // Soft organic pulse ripple at stroke origin + clean shot trajectory path
      if (cvResult.shotVector && cvResult.shotVector.points && cvResult.shotVector.points.length >= 2) {
        const sv = cvResult.shotVector;
        const org = sv.points[0];
        const ox = org.px * scaleX, oy = org.py * scaleY;
        const strikeAge = frameClockMs - (cv.lastStrikeTimeMs || 0);
        if (strikeAge >= 0 && strikeAge < 420) {
          const frac = strikeAge / 420;
          const alpha = (1 - frac) * 0.72;
          const rRing = 5 + frac * (sv.isSmash ? 30 : 20);
          displayCtx.save();
          displayCtx.strokeStyle = sv.isSmash ? `rgba(244, 63, 94, ${alpha.toFixed(2)})` : `rgba(56, 189, 248, ${alpha.toFixed(2)})`;
          displayCtx.lineWidth = 2.4 * (1 - frac * 0.45);
          displayCtx.beginPath();
          displayCtx.arc(ox, oy, rRing, 0, Math.PI * 2);
          displayCtx.stroke();
          displayCtx.restore();
        }

        displayCtx.save();
        displayCtx.strokeStyle = sv.isSmash ? 'rgba(251, 113, 133, 0.55)' : 'rgba(56, 189, 248, 0.45)';
        displayCtx.lineWidth = sv.isSmash ? 2.2 : 1.6;
        displayCtx.setLineDash([5, 4]);
        displayCtx.beginPath();
        sv.points.forEach((pt, idx) => {
          const x = pt.px * scaleX, y = pt.py * scaleY;
          if (idx === 0) displayCtx.moveTo(x, y);
          else displayCtx.lineTo(x, y);
        });
        displayCtx.stroke();
        displayCtx.setLineDash([]);
        displayCtx.restore();
      }

      // Lively Natural Sunset / Sky Shuttle Arc Trail
      const nowFrameMs = cv._lastFrameMs || 0;
      const trail = (cvResult.trail || []).filter((tp) => nowFrameMs === 0 || nowFrameMs - tp.t <= 420);
      if (trail.length >= 2) {
        const isFastShot = (cvResult.shuttle && cvResult.shuttle.speedKmh >= 120) || (cvResult.trailSpeedKmh >= 120);
        displayCtx.save();
        displayCtx.lineCap = 'round';
        displayCtx.lineJoin = 'round';
        for (let i = 1; i < trail.length; i++) {
          const p0 = trail[i - 1], p1 = trail[i];
          const frac = i / (trail.length - 1);
          const x0 = p0.px * scaleX, y0 = p0.py * scaleY;
          const x1 = p1.px * scaleX, y1 = p1.py * scaleY;
          if (Math.hypot(x1 - x0, y1 - y0) > DISPLAY_W * 0.28) continue;
          displayCtx.strokeStyle = isFastShot
            ? `rgba(244, 63, 94, ${(0.08 + frac * 0.22).toFixed(2)})`
            : `rgba(56, 189, 248, ${(0.08 + frac * 0.20).toFixed(2)})`;
          displayCtx.lineWidth = 5.5 + frac * 7.5;
          displayCtx.beginPath();
          displayCtx.moveTo(x0, y0);
          displayCtx.lineTo(x1, y1);
          displayCtx.stroke();
          displayCtx.strokeStyle = isFastShot
            ? `rgba(251, 146, 60, ${(0.20 + frac * 0.78).toFixed(2)})`
            : `rgba(56, 189, 248, ${(0.18 + frac * 0.76).toFixed(2)})`;
          displayCtx.lineWidth = 1.6 + frac * 4.4;
          displayCtx.beginPath();
          displayCtx.moveTo(x0, y0);
          displayCtx.lineTo(x1, y1);
          displayCtx.stroke();
        }
        for (let i = Math.max(1, Math.floor(trail.length * 0.45)); i < trail.length; i++) {
          const p0 = trail[i - 1], p1 = trail[i];
          const frac = i / (trail.length - 1);
          const x0 = p0.px * scaleX, y0 = p0.py * scaleY;
          const x1 = p1.px * scaleX, y1 = p1.py * scaleY;
          if (Math.hypot(x1 - x0, y1 - y0) > DISPLAY_W * 0.28) continue;
          displayCtx.strokeStyle = `rgba(255, 255, 255, ${(0.35 + frac * 0.60).toFixed(2)})`;
          displayCtx.lineWidth = 1 + frac * 1.2;
          displayCtx.beginPath();
          displayCtx.moveTo(x0, y0);
          displayCtx.lineTo(x1, y1);
          displayCtx.stroke();
        }
        displayCtx.restore();
      }

      if (cvResult.shuttle) {
        const sx = cvResult.shuttle.px * scaleX;
        const sy = cvResult.shuttle.py * scaleY;
        const spd = cvResult.shuttle.speedKmh || 0;
        const isSmashSpeed = spd >= 135;

        // Clean bright focus target reticle around feather shuttlecock
        displayCtx.save();
        const retColor = isSmashSpeed ? '#fb7185' : '#facc15';
        displayCtx.fillStyle = isSmashSpeed ? 'rgba(244, 63, 94, 0.22)' : 'rgba(250, 204, 21, 0.18)';
        displayCtx.beginPath();
        displayCtx.arc(sx, sy, 12, 0, Math.PI * 2);
        displayCtx.fill();
        displayCtx.strokeStyle = retColor;
        displayCtx.lineWidth = 2.0;
        displayCtx.beginPath();
        displayCtx.arc(sx, sy, 8.5, 0, Math.PI * 2);
        displayCtx.moveTo(sx - 13, sy);
        displayCtx.lineTo(sx - 9.5, sy);
        displayCtx.moveTo(sx + 9.5, sy);
        displayCtx.lineTo(sx + 13, sy);
        displayCtx.moveTo(sx, sy - 13);
        displayCtx.lineTo(sx, sy - 9.5);
        displayCtx.moveTo(sx, sy + 9.5);
        displayCtx.lineTo(sx, sy + 13);
        displayCtx.stroke();
        displayCtx.fillStyle = '#ffffff';
        displayCtx.beginPath();
        displayCtx.arc(sx, sy, 2.8, 0, Math.PI * 2);
        displayCtx.fill();
        displayCtx.restore();

        // Crisp friendly rounded Speed Tag floating beside shuttle
        displayCtx.save();
        const spdText = isSmashSpeed ? `🔥 ${spd} km/h` : `${spd} km/h`;
        displayCtx.font = '700 11.5px "Outfit", "Be Vietnam Pro", sans-serif';
        const pillW = Math.max(66, displayCtx.measureText(spdText).width + 18);
        const pillX = Math.max(8, Math.min(DISPLAY_W - pillW - 8, sx + 14));
        const pillY = Math.max(8, Math.min(DISPLAY_H - 38, sy - 11));
        displayCtx.fillStyle = isSmashSpeed ? 'rgba(225, 29, 72, 0.92)' : 'rgba(15, 23, 34, 0.90)';
        displayCtx.strokeStyle = isSmashSpeed ? 'rgba(255, 255, 255, 0.55)' : 'rgba(250, 204, 21, 0.82)';
        displayCtx.lineWidth = 1.4;
        displayCtx.beginPath();
        displayCtx.roundRect(pillX, pillY, pillW, 22, 11);
        displayCtx.fill();
        displayCtx.stroke();
        displayCtx.fillStyle = isSmashSpeed ? '#ffffff' : '#fde047';
        displayCtx.textAlign = 'center';
        displayCtx.textBaseline = 'middle';
        displayCtx.fillText(spdText, pillX + pillW * 0.5, pillY + 11);
        displayCtx.restore();
      }

      if (shuttleFocusTap && performance.now() < shuttleFocusTap.untilMs) {
        displayCtx.save();
        displayCtx.strokeStyle = '#10b981';
        displayCtx.lineWidth = 2;
        displayCtx.setLineDash([4, 3]);
        displayCtx.beginPath();
        displayCtx.arc(shuttleFocusTap.x, shuttleFocusTap.y, 18, 0, Math.PI * 2);
        displayCtx.stroke();
        displayCtx.restore();
      }

      // Natural Sports TV Broadcast Scoreboard Card (Top-Left cleanly below REC badge)
      const stats = cv.getSummaryStats();
      const liveSpeed = cvResult.shuttle ? cvResult.shuttle.speedKmh : (stats.lastShotSpeedKmh || stats.currentSpeedKmh || 0);
      const isLiveSmash = liveSpeed >= 135;
      const cardX = 12;
      const cardY = isLiveRecording ? 44 : 12;
      const cardW = 198;
      const cardH = 58;
      displayCtx.save();
      displayCtx.fillStyle = 'rgba(15, 22, 31, 0.88)';
      displayCtx.strokeStyle = isLiveSmash ? 'rgba(244, 63, 94, 0.68)' : 'rgba(255, 255, 255, 0.18)';
      displayCtx.lineWidth = 1.2;
      displayCtx.beginPath();
      displayCtx.roundRect(cardX, cardY, cardW, cardH, 13);
      displayCtx.fill();
      displayCtx.stroke();

      // Status dot & friendly label
      displayCtx.fillStyle = isLiveSmash ? '#fb7185' : '#10b981';
      displayCtx.beginPath();
      displayCtx.arc(cardX + 15, cardY + 14, 3.5, 0, Math.PI * 2);
      displayCtx.fill();

      displayCtx.textAlign = 'left';
      displayCtx.textBaseline = 'middle';
      displayCtx.font = '700 9.5px "Be Vietnam Pro", sans-serif';
      displayCtx.fillStyle = isLiveSmash ? '#fda4af' : '#cbd5e1';
      displayCtx.fillText(isLiveSmash ? 'CÚ ĐẬP MẠNH' : 'TỐC ĐỘ CẦU', cardX + 23, cardY + 14);

      // Large vivid speed number
      displayCtx.font = '800 23px "Outfit", "Be Vietnam Pro", sans-serif';
      displayCtx.fillStyle = '#ffffff';
      displayCtx.textBaseline = 'top';
      displayCtx.fillText(`${liveSpeed}`, cardX + 12, cardY + 23);
      const bigW = displayCtx.measureText(`${liveSpeed}`).width;
      displayCtx.font = '600 10.5px "Be Vietnam Pro", sans-serif';
      displayCtx.fillStyle = '#94a3b8';
      displayCtx.fillText('km/h', cardX + 16 + bigW, cardY + 32);

      // Smooth warm speed bar on right side of card
      const barTrackX = cardX + 106, barTrackY = cardY + 33, barTrackW = 78;
      const spdFrac = Math.min(1, Math.max(0, liveSpeed / 300));
      displayCtx.fillStyle = 'rgba(255, 255, 255, 0.12)';
      displayCtx.beginPath();
      displayCtx.roundRect(barTrackX, barTrackY, barTrackW, 6, 3);
      displayCtx.fill();
      if (spdFrac > 0.02) {
        if (!cachedSpeedBarGrad) {
          cachedSpeedBarGrad = displayCtx.createLinearGradient(barTrackX, 0, barTrackX + barTrackW, 0);
          cachedSpeedBarGrad.addColorStop(0, '#10b981');
          cachedSpeedBarGrad.addColorStop(0.55, '#facc15');
          cachedSpeedBarGrad.addColorStop(1, '#f43f5e');
        }
        displayCtx.fillStyle = cachedSpeedBarGrad;
        displayCtx.beginPath();
        displayCtx.roundRect(barTrackX, barTrackY, Math.max(6, barTrackW * spdFrac), 6, 3);
        displayCtx.fill();
      }
      displayCtx.font = '600 9px "Be Vietnam Pro", sans-serif';
      displayCtx.fillStyle = '#fbbf24';
      displayCtx.fillText(`Max ${stats.maxSmashKmh}`, cardX + 106, cardY + 11);
      displayCtx.fillStyle = '#6ee7b7';
      displayCtx.fillText(`${stats.totalHits ?? stats.rallyShots} chạm`, cardX + 106, cardY + 44);

      // Clean Frosted Pill Lower-Third Athlete Ticker docked gently at bottom edge
      const activePlayers = Object.values(stats.players).filter((pl) => pl.pos || pl.hits > 0 || pl.steps > 0);
      if (activePlayers.length > 0) {
        const teamA = activePlayers.filter((pl) => pl.team === 'A');
        const teamB = activePlayers.filter((pl) => pl.team === 'B');
        const ordered = [...teamA, ...teamB];
        const hasSplit = teamA.length > 0 && teamB.length > 0;
        const segW = 148;
        const barW = Math.min(DISPLAY_W - 24, ordered.length * segW + (hasSplit ? 28 : 20));
        const barX = (DISPLAY_W - barW) * 0.5;
        const barY = DISPLAY_H - 32;

        displayCtx.fillStyle = 'rgba(15, 22, 31, 0.84)';
        displayCtx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
        displayCtx.lineWidth = 1;
        displayCtx.beginPath();
        displayCtx.roundRect(barX, barY, barW, 24, 12);
        displayCtx.fill();
        displayCtx.stroke();

        displayCtx.textBaseline = 'middle';
        displayCtx.textAlign = 'left';
        let cursorX = barX + 14;
        const drawSeg = (pl) => {
          displayCtx.fillStyle = pl.color;
          displayCtx.beginPath();
          displayCtx.arc(cursorX, barY + 12, 3.8, 0, Math.PI * 2);
          displayCtx.fill();
          displayCtx.fillStyle = '#ffffff';
          displayCtx.font = '700 10.5px "Be Vietnam Pro", sans-serif';
          displayCtx.fillText(pl.label, cursorX + 8, barY + 12);
          displayCtx.fillStyle = '#cbd5e1';
          displayCtx.font = '500 10px "Be Vietnam Pro", sans-serif';
          displayCtx.fillText(`${pl.steps} bước · ${pl.hits} chạm`, cursorX + 29, barY + 12);
          cursorX += segW;
        };
        teamA.forEach(drawSeg);
        if (hasSplit) {
          displayCtx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
          displayCtx.lineWidth = 1;
          displayCtx.beginPath();
          displayCtx.moveTo(cursorX - 4, barY + 6);
          displayCtx.lineTo(cursorX - 4, barY + 18);
          displayCtx.stroke();
          cursorX += 10;
        }
        teamB.forEach(drawSeg);
      }
      displayCtx.restore();
    }

    // Setup View: draw ONLY clean B1 Full-Body Scan Box (zero random candidate boxes)
    if (activeView === 'setup' && !isCalibrating && sourceMode !== 'idle') {
      if (isScanning && !pendingScan && !cv.areAllPlayersLocked()) {
        const b1Box = getB1ScanBoxAnalysis();
        const boxX = b1Box.x * scaleX;
        const boxY = b1Box.y * scaleY;
        const boxW = b1Box.w * scaleX;
        const boxH = b1Box.h * scaleY;
        displayCtx.save();
        displayCtx.setLineDash([10, 6]);
        displayCtx.strokeStyle = scanProgress > 5 ? '#10b981' : '#f59e0b';
        displayCtx.lineWidth = 3;
        displayCtx.strokeRect(boxX, boxY, boxW, boxH);
        displayCtx.fillStyle = 'rgba(11, 17, 23, 0.90)';
        displayCtx.fillRect(boxX, Math.max(4, boxY - 46), boxW, 44);
        displayCtx.fillStyle = scanProgress >= 85 ? '#34d399' : scanProgress > 5 ? '#fde047' : '#e2e8f0';
        displayCtx.font = 'bold 12px sans-serif';
        displayCtx.textAlign = 'center';
        const order = getCheckinOrder();
        const curId = order[checkinIdx];
        const curLabel = curId && cv.players[curId] ? cv.players[curId].label : '';
        displayCtx.fillText(
          `BƯỚC 1 • QUÉT CƠ THỂ (${curLabel}) ${Math.round(scanProgress)}%`,
          DISPLAY_W / 2,
          Math.max(18, boxY - 30)
        );
        const allParts = [
          ['Đầu/Mặt', 'Đầu'],
          ['Vai', 'Vai'],
          ['Tay', 'Tay'],
          ['Hông', 'Hông'],
          ['Đầu gối', 'Gối'],
          ['Chân/Bàn chân', 'Chân']
        ];
        const partLine = allParts
          .map(([full, short]) => `${lastScanDetectedParts.includes(full) ? '✓' : '○'} ${short}`)
          .join('  ');
        displayCtx.font = '600 11px sans-serif';
        displayCtx.fillStyle = lastScanDetectedParts.length > 0 ? '#6ee7b7' : '#94a3b8';
        displayCtx.fillText(partLine, DISPLAY_W / 2, Math.max(34, boxY - 12));
        displayCtx.restore();

        // Draw clear MoveNet skeleton bones + glowing body-part dots inside B1 scan frame (never flickers between ticks)
        if (cv._aiPoses && cv._aiPoses.length > 0 && performance.now() - (cv._aiPoseWallMs || 0) < 1500) {
          const SKELETON_EDGES = [
            ['left_ear', 'left_eye'], ['right_ear', 'right_eye'], ['left_eye', 'nose'], ['right_eye', 'nose'],
            ['left_shoulder', 'right_shoulder'], ['left_shoulder', 'left_elbow'], ['left_elbow', 'left_wrist'],
            ['right_shoulder', 'right_elbow'], ['right_elbow', 'right_wrist'],
            ['left_shoulder', 'left_hip'], ['right_shoulder', 'right_hip'], ['left_hip', 'right_hip'],
            ['left_hip', 'left_knee'], ['left_knee', 'left_ankle'], ['right_hip', 'right_knee'], ['right_knee', 'right_ankle']
          ];
          displayCtx.save();
          for (const p of cv._aiPoses) {
            const byName = {};
            for (const kp of p.keypoints || []) {
              if (kp && kp.name && (kp.score || 0) >= 0.16) byName[kp.name] = kp;
            }
            displayCtx.strokeStyle = 'rgba(16, 185, 129, 0.85)';
            displayCtx.lineWidth = 2.4;
            for (const [aName, bName] of SKELETON_EDGES) {
              const ka = byName[aName];
              const kb = byName[bName];
              if (!ka || !kb) continue;
              const ax = ka.x * scaleX, ay = ka.y * scaleY;
              const bx = kb.x * scaleX, by = kb.y * scaleY;
              if (
                ax >= boxX - 24 && ax <= boxX + boxW + 24 && ay >= boxY - 24 && ay <= boxY + boxH + 24 &&
                bx >= boxX - 24 && bx <= boxX + boxW + 24 && by >= boxY - 24 && by <= boxY + boxH + 24
              ) {
                displayCtx.beginPath();
                displayCtx.moveTo(ax, ay);
                displayCtx.lineTo(bx, by);
                displayCtx.stroke();
              }
            }
            for (const kp of p.keypoints || []) {
              if ((kp.score || 0) < 0.16) continue;
              const kx = kp.x * scaleX;
              const ky = kp.y * scaleY;
              if (kx >= boxX - 20 && kx <= boxX + boxW + 20 && ky >= boxY - 20 && ky <= boxY + boxH + 20) {
                displayCtx.fillStyle = (kp.score || 0) >= 0.22 ? '#10b981' : '#f59e0b';
                displayCtx.strokeStyle = '#ffffff';
                displayCtx.lineWidth = 1.5;
                displayCtx.beginPath();
                displayCtx.arc(kx, ky, 4.8, 0, Math.PI * 2);
                displayCtx.fill();
                displayCtx.stroke();
              }
            }
          }
          displayCtx.restore();
        }
      }
    }

    if (isCalibrating) {
      const cornerLabels = ['1. Trên-Trái (0,0)', '2. Trên-Phải (6.10m)', '3. Dưới-Phải (6.10,13.4m)', '4. Dưới-Trái (13.4m)'];
      if (displayTransform) {
        const netMid = displayTransform.toPixels(3.05, 6.7);
        const topMid = displayTransform.toPixels(3.05, 0);
        const sideMid = displayTransform.toPixels(6.1, 6.7);
        displayCtx.save();
        displayCtx.font = 'bold 11px sans-serif';
        const drawTag = (tx, ty, msg, fg) => {
          const wTag = displayCtx.measureText(msg).width + 12;
          displayCtx.fillStyle = 'rgba(11, 17, 23, 0.82)';
          displayCtx.fillRect(tx - wTag / 2, ty - 9, wTag, 18);
          displayCtx.fillStyle = fg;
          displayCtx.textAlign = 'center';
          displayCtx.textBaseline = 'middle';
          displayCtx.fillText(msg, tx, ty);
        };
        drawTag(netMid.x, netMid.y, 'LƯỚI 6.70m', '#fbbf24');
        drawTag(topMid.x, Math.max(18, topMid.y - 14), 'Rộng 6.10m', '#34d399');
        drawTag(Math.min(DISPLAY_W - 48, sideMid.x + 42), sideMid.y, 'Dài 13.40m', '#38bdf8');
        displayCtx.restore();
      }

      displayCorners.forEach((c, idx) => {
        displayCtx.fillStyle = idx === draggedCornerIdx ? '#34d399' : '#f59e0b';
        displayCtx.strokeStyle = '#fff';
        displayCtx.lineWidth = 2.5;
        displayCtx.beginPath();
        displayCtx.arc(c.x, c.y, 10, 0, Math.PI * 2);
        displayCtx.fill();
        displayCtx.stroke();
        displayCtx.fillStyle = 'rgba(0,0,0,0.82)';
        const lbl = cornerLabels[idx];
        const lw = Math.max(92, displayCtx.measureText(lbl).width + 12);
        displayCtx.fillRect(c.x + 12, c.y - 10, lw, 18);
        displayCtx.fillStyle = '#fbbf24';
        displayCtx.font = 'bold 11px sans-serif';
        displayCtx.fillText(lbl, c.x + 16, c.y + 3);
      });

      // 3x Magnifier Loupe when dragging any court corner so pixel lines align with centimeter accuracy
      if (draggedCornerIdx >= 0 && videoEl && videoEl.readyState >= 2) {
        const dc = displayCorners[draggedCornerIdx];
        const vw = videoEl.videoWidth || DISPLAY_W;
        const vh = videoEl.videoHeight || DISPLAY_H;
        const sx = (dc.x / DISPLAY_W) * vw;
        const sy = (dc.y / DISPLAY_H) * vh;
        const loupeR = 56;
        const lx = dc.x < DISPLAY_W * 0.5 ? DISPLAY_W - loupeR - 18 : loupeR + 18;
        const ly = DISPLAY_H - loupeR - 18;
        const cropSpan = 36;
        displayCtx.save();
        displayCtx.beginPath();
        displayCtx.arc(lx, ly, loupeR, 0, Math.PI * 2);
        displayCtx.clip();
        drawSourceFrame(
          displayCtx,
          videoEl,
          lx - loupeR,
          ly - loupeR,
          loupeR * 2,
          loupeR * 2,
          Math.max(0, sx - cropSpan),
          Math.max(0, sy - cropSpan),
          cropSpan * 2,
          cropSpan * 2
        );
        displayCtx.strokeStyle = '#ef4444';
        displayCtx.lineWidth = 1.5;
        displayCtx.beginPath();
        displayCtx.moveTo(lx - 14, ly);
        displayCtx.lineTo(lx + 14, ly);
        displayCtx.moveTo(lx, ly - 14);
        displayCtx.lineTo(lx, ly + 14);
        displayCtx.stroke();
        displayCtx.restore();
        displayCtx.save();
        displayCtx.strokeStyle = '#34d399';
        displayCtx.lineWidth = 3;
        displayCtx.beginPath();
        displayCtx.arc(lx, ly, loupeR, 0, Math.PI * 2);
        displayCtx.stroke();
        displayCtx.restore();
      }
    }
  }

  function scalePoseToAnalysis(pose, offX, offY, scaleX, scaleY) {
    return {
      score: pose.score,
      bbox: {
        x: offX + pose.bbox.x * scaleX,
        y: offY + pose.bbox.y * scaleY,
        w: pose.bbox.w * scaleX,
        h: pose.bbox.h * scaleY
      },
      footPx: {
        x: offX + pose.footPx.x * scaleX,
        y: offY + pose.footPx.y * scaleY
      },
      keypoints: (pose.keypoints || []).map((kp) => ({
        ...kp,
        x: offX + kp.x * scaleX,
        y: offY + kp.y * scaleY
      }))
    };
  }

  function runEnhancedAiPose(nowMs, afterSetCb = null) {
    if (!chkAiPose.checked || aiPose.status !== 'ready' || aiPose.busy || videoEl.readyState < 2) return;
    const aiMode = activeView === 'setup' && isScanning && !cv.areAllPlayersLocked() ? 'setup' : 'arena';
    const isFarCropTurn =
      (activeView === 'arena' || videoPreScanActive) &&
      displayTransform &&
      posePassCounter % 2 === 1;
    posePassCounter += 1;

    if (isFarCropTurn) {
      // Optical-zoom MoveNet + COCO-SSD pass focused exclusively on the far half-court across the net
      const tlFar = displayTransform.toPixels(0, 0);
      const trFar = displayTransform.toPixels(COURT_DIMS.WIDTH_DOUBLES, 0);
      const nlFar = displayTransform.toPixels(0, COURT_DIMS.HALF_LENGTH);
      const nrFar = displayTransform.toPixels(COURT_DIMS.WIDTH_DOUBLES, COURT_DIMS.HALF_LENGTH);
      const dispMinX = Math.max(0, Math.min(tlFar.x, nlFar.x) - DISPLAY_W * 0.04);
      const dispMaxX = Math.min(DISPLAY_W, Math.max(trFar.x, nrFar.x) + DISPLAY_W * 0.04);
      const dispMinY = Math.max(0, Math.min(tlFar.y, trFar.y) - DISPLAY_H * 0.09);
      // Stop strictly near net foot line so low-angle near players' shorts/skirts don't enter far AI crop
      const dispMaxY = Math.min(DISPLAY_H, Math.max(nlFar.y, nrFar.y) + DISPLAY_H * 0.015);
      const cw = Math.max(40, dispMaxX - dispMinX);
      const ch = Math.max(40, dispMaxY - dispMinY);
      const vw = videoEl.videoWidth || DISPLAY_W;
      const vh = videoEl.videoHeight || DISPLAY_H;
      drawSourceFrame(
        farPoseCtx,
        videoEl,
        0,
        0,
        farPoseCanvas.width,
        farPoseCanvas.height,
        (dispMinX / DISPLAY_W) * vw,
        (dispMinY / DISPLAY_H) * vh,
        (cw / DISPLAY_W) * vw,
        (ch / DISPLAY_H) * vh
      );
      const offAx = (dispMinX / DISPLAY_W) * ANALYSIS_W;
      const offAy = (dispMinY / DISPLAY_H) * ANALYSIS_H;
      const scX = ((cw / DISPLAY_W) * ANALYSIS_W) / farPoseCanvas.width;
      const scY = ((ch / DISPLAY_H) * ANALYSIS_H) / farPoseCanvas.height;
      aiPose.detectAsync(
        farPoseCanvas,
        nowMs,
        (poses, ts) => {
          const avgNearAiH = cachedNearPoses.length > 0
            ? cachedNearPoses.reduce((s, np) => s + (np.bbox ? np.bbox.h : 0), 0) / cachedNearPoses.length
            : 0;
          const maxFarH = avgNearAiH > 40 ? Math.min(ANALYSIS_H * 0.30, avgNearAiH * 0.65) : ANALYSIS_H * 0.32;
          cachedFarPoses = poses
            .map((p) => scalePoseToAnalysis(p, offAx, offAy, scX, scY))
            .filter((p) => {
              if (!cv.transform) return true;
              const mp = cv.transform.toMeters(p.footPx.x, p.footPx.y);
              if (mp.y >= 6.48 || p.bbox.h > maxFarH) return false;
              const insideNear = cachedNearPoses.some(
                (np) =>
                  np.bbox &&
                  np.bbox.h > p.bbox.h * 1.15 &&
                  p.footPx.x >= np.bbox.x - 6 &&
                  p.footPx.x <= np.bbox.x + np.bbox.w + 6 &&
                  p.bbox.y >= np.bbox.y - 8 &&
                  p.footPx.y <= np.bbox.y + np.bbox.h + 6
              );
              return !insideNear;
            });
          cv.setAIPoses([...cachedNearPoses, ...cachedFarPoses], ts);
          if (afterSetCb) afterSetCb(ts);
        },
        { mode: aiMode, isFarCrop: true }
      );
      return;
    }

    drawSourceFrame(poseCtx, videoEl, 0, 0, POSE_W, POSE_H);
    const scX = ANALYSIS_W / POSE_W;
    const scY = ANALYSIS_H / POSE_H;
    aiPose.detectAsync(
      poseCanvas,
      nowMs,
      (poses, ts) => {
        const scaled = poses.map((p) => scalePoseToAnalysis(p, 0, 0, scX, scY));
        if (aiMode === 'setup' || !cv.transform) {
          cachedNearPoses = scaled;
          cv.setAIPoses(scaled, ts);
        } else {
          const maxFarH = ANALYSIS_H * 0.36;
          cachedNearPoses = scaled.filter((p) => {
            const mp = cv.transform.toMeters(p.footPx.x, p.footPx.y);
            return mp.y >= 6.50;
          });
          const farFromFull = scaled.filter((p) => {
            const mp = cv.transform.toMeters(p.footPx.x, p.footPx.y);
            if (mp.y >= 6.50 || p.bbox.h > maxFarH) return false;
            const insideNear = cachedNearPoses.some(
              (np) =>
                np.bbox &&
                np.bbox.h > p.bbox.h * 1.25 &&
                p.footPx.x >= np.bbox.x - 4 &&
                p.footPx.x <= np.bbox.x + np.bbox.w + 4 &&
                p.bbox.y >= np.bbox.y - 6 &&
                p.footPx.y <= np.bbox.y + np.bbox.h + 4
            );
            return !insideNear;
          });
          if (farFromFull.length > 0) {
            cachedFarPoses = farFromFull;
          }
          cv.setAIPoses([...cachedNearPoses, ...cachedFarPoses], ts);
        }
        if (afterSetCb) afterSetCb(ts);
      },
      { mode: aiMode }
    );
  }

  // --- Main Loop ---
  let lastUiUpdateMs = 0;
  let lastOverlayDrawMs = 0;
  function tick(nowMs) {
    const dtSec = Math.min((nowMs - lastLoopMs) / 1000, 0.06);
    lastLoopMs = nowMs;

    if (document.hidden && !isLiveRecording) {
      requestAnimationFrame(tick);
      return;
    }

    if (isLiveRecording) {
      recTimer.textContent = formatSec((nowMs - recStartMs) / 1000);
    }

    if (activeView === 'history' && Number.isFinite(replayVideoEl.duration)) {
      if (!isScrubbingVideo && !replayVideoEl.seeking) {
        videoScrubber.value = replayVideoEl.currentTime;
      }
      timeLabel.textContent = `${formatSec(replayVideoEl.currentTime)} / ${formatSec(replayVideoEl.duration)}`;
    }

    let hasFrame = false;
    let processThisFrame = false;
    let frameTimestampMs = nowMs;

    if (activeView !== 'history') {
      if ((sourceMode === 'camera' || sourceMode === 'video') && videoEl.readyState >= 2) {
        hasFrame = true;

        if (sourceMode === 'video') {
          const vt = videoEl.currentTime;
          if (vt !== lastVideoTimestamp && nowMs - lastCvAnalyzeMs >= 28) {
            if (vt < lastVideoTimestamp) {
              // Video looped back to start -> clear frame buffers cleanly
              cv.resetBackground();
              cv.predictedPos = null;
              if (shuttleAi) shuttleAi.reset();
            }
            lastVideoTimestamp = vt;
            lastCvAnalyzeMs = nowMs;
            frameTimestampMs = vt * 1000;
            drawSourceFrame(analysisCtx, videoEl, 0, 0, ANALYSIS_W, ANALYSIS_H);
            if (activeView === 'arena') drawSourceFrame(shuttleCtx, videoEl, 0, 0, SHUTTLE_W, SHUTTLE_H);
            processThisFrame = true;
          }
        } else if ((!vfcSupported || cameraHasNewFrame) && nowMs - lastCvAnalyzeMs >= 32) {
          cameraHasNewFrame = false;
          lastCvAnalyzeMs = nowMs;
          drawSourceFrame(analysisCtx, videoEl, 0, 0, ANALYSIS_W, ANALYSIS_H);
          if (activeView === 'arena') drawSourceFrame(shuttleCtx, videoEl, 0, 0, SHUTTLE_W, SHUTTLE_H);
          processThisFrame = true;
        }

        if (processThisFrame && chkAiPose.checked && aiPose.status === 'ready' && (activeView === 'arena' || isScanning || videoPreScanActive)) {
          aiPose.minIntervalMs = activeView === 'arena' ? 650 : 180;
          runEnhancedAiPose(nowMs);
        }
        if (processThisFrame && activeView === 'arena' && chkTrackNet.checked && shuttleAi.status === 'ready') {
          shuttleAi.pushFrame(videoEl, frameTimestampMs, (dets) => {
            const evs = cv.ingestTrackNetDetections(dets);
            if (evs.length > 0) handleCVEvents(evs);
          });
        }
      } else {
        displayCtx.fillStyle = '#090e14';
        displayCtx.fillRect(0, 0, DISPLAY_W, DISPLAY_H);
        displayCtx.fillStyle = '#e2e8f0';
        displayCtx.font = '600 18px sans-serif';
        displayCtx.textAlign = 'center';
        displayCtx.fillText('Bấm "📷 Bật Camera Thật" để quay trực tiếp sân cầu lông của bạn', DISPLAY_W / 2, DISPLAY_H / 2 - 10);
        displayCtx.font = '14px sans-serif';
        displayCtx.fillStyle = '#64748b';
        displayCtx.fillText('Hoặc chọn "🎞️ Chọn Video Quay Sẵn" để tự nhận diện sân, người & đo tốc độ cầu ngay', DISPLAY_W / 2, DISPLAY_H / 2 + 18);
        displayCtx.textAlign = 'start';
      }
    }

    if (hasFrame && processThisFrame) {
      const imgData = analysisCtx.getImageData(0, 0, ANALYSIS_W, ANALYSIS_H);
      cv._lastImageData = imgData;
      const b1Done = cv.areAllPlayersLocked();

      // B2 Court Scanning: ONLY active AFTER B1 finishes (or during pre-recorded video 2-step scan)
      const shouldScanCourt =
        !isCalibrating &&
        !manualCalibrated &&
        ((sourceMode === 'camera' && activeView === 'setup' && b1Done) ||
          (sourceMode === 'video' && (videoPreScanActive || courtAutoFallback)));

      if (shouldScanCourt && (videoPreScanActive || nowMs - lastCourtCheckMs >= 360)) {
        lastCourtCheckMs = nowMs;
        const resCourt = detectBadmintonCourt(imgData);
        if (resCourt.detected && resCourt.corners) {
          courtConfirmCount += 1;
          if (courtConfirmCount >= 3 || (sourceMode === 'video' && (resCourt.confidence || 0.6) >= bestVideoCourtScore)) {
            courtDetected = true;
            courtAutoFallback = false;
            bestVideoCourtScore = resCourt.confidence || 0.7;
            const sx = DISPLAY_W / ANALYSIS_W;
            const sy = DISPLAY_H / ANALYSIS_H;
            applyCalibration(resCourt.corners.map((c) => ({ x: c.x * sx, y: c.y * sy })));
          }
        } else if (sourceMode === 'camera') {
          courtConfirmCount = Math.max(0, courtConfirmCount - 1);
          if (courtConfirmCount === 0) courtDetected = false;
        }
        updateReadinessUI();
      }

      // B1 Full-Body Player Scan (Strictly requires full head-to-foot body inside scan frame)
      if (activeView === 'setup' && isScanning && !pendingScan && !b1Done) {
        const order = getCheckinOrder();
        const pid = order[checkinIdx];
        const scanBox = getB1ScanBoxAnalysis();
        if (nowMs < nextScanReadyMs) {
          checkinHint.textContent = '⏳ Mời người tiếp theo bước vào khung quét...';
          scanProgress = 0;
          scanProgressFill.style.width = '0%';
        } else if (aiPose.status === 'loading') {
          checkinHint.textContent = '⏳ Đang khởi động AI quét toàn thân (chỉ mất vài giây)...';
        } else {
          const check = pid
            ? cv.validateFullBodyInScanBox(scanBox, window.validateFullBodyInBox, chkAiPose.checked)
            : { valid: false, reason: '', partPercent: 0, detectedParts: [] };
          lastScanDetectedParts = check.detectedParts || [];
          if (!check.valid) {
            checkinHint.textContent = check.reason;
            const targetPct = Number.isFinite(check.partPercent) ? check.partPercent : 0;
            if (scanProgress < targetPct) {
              scanProgress = Math.min(targetPct, scanProgress + dtSec * 90);
            } else {
              scanProgress = Math.max(targetPct, scanProgress - dtSec * 70);
            }
            scanProgressFill.style.width = `${Math.round(scanProgress)}%`;
          } else {
            checkinHint.textContent = check.reason;
            scanProgress = Math.max(scanProgress, 85);
            scanProgress = Math.min(100, scanProgress + dtSec * 65);
            scanProgressFill.style.width = `${Math.round(scanProgress)}%`;
            if (scanProgress >= 100) {
              lastScanDetectedParts = [];
              autoLockPlayerFromB1(pid, check.candidate);
            }
          }
        }
      }

      // B3 Arena Real Motion & Coherent Shuttle Speed Analysis (never waste CPU running CV in Camera Setup!)
      if (activeView === 'arena' || sourceMode === 'video') {
        const shuttleImgData =
          activeView === 'arena' ? shuttleCtx.getImageData(0, 0, SHUTTLE_W, SHUTTLE_H) : null;
        latestCvResult = cv.processFrame(imgData, frameTimestampMs, shuttleImgData);
        latestCvCandidates = latestCvResult.candidates || [];

        if (sourceMode === 'video' && !cv.areAllPlayersLocked()) {
          cv.autoLockDetectedPlayers(latestCvCandidates, frameTimestampMs);
          if (videoPreScanActive) updateReadinessUI();
        }

        if (latestCvResult.events.length > 0 && activeView === 'arena') {
          handleCVEvents(latestCvResult.events);
        }
      }
    }

    if (sourceMode === 'video' && videoPreScanActive && nowMs >= videoPreScanUntilMs) {
      videoPreScanActive = false;
      setStatus('live', '✅ Đã quét VĐV 2 bên & đo khung sân — Bắt đầu phân tích trên sân!');
      refreshScanPanel();
      enterArenaAndStartMatch({ autoFromVideo: true });
    }

    if (hasFrame) {
      const needRedraw =
        processThisFrame ||
        isCalibrating ||
        (shuttleFocusTap && nowMs < shuttleFocusTap.untilMs) ||
        (activeView === 'setup' && nowMs - lastOverlayDrawMs >= 120);
      if (needRedraw) {
        lastOverlayDrawMs = nowMs;
        drawDisplayOverlay(latestCvResult);
      }
      if (isLiveRecording && activeView === 'arena' && nowMs - lastRecordCompositeMs >= 30) {
        lastRecordCompositeMs = nowMs;
        drawSourceFrame(recordCtx, videoEl, 0, 0, RECORD_W, RECORD_H);
        recordCtx.drawImage(displayCanvas, 0, 0, RECORD_W, RECORD_H);
      }
    }

    if (activeView === 'arena' && nowMs - lastUiUpdateMs > 120) {
      lastUiUpdateMs = nowMs;
      const stats = cv.getSummaryStats();
      renderSpeedMetrics(stats);
      renderBroadcastPlayerBars(stats.players);
      if (!arenaSideDrawer.classList.contains('hidden')) {
        renderMiniCourt(stats.players, latestCvResult ? latestCvResult.shuttle : null);
      }
    }

    requestAnimationFrame(tick);
  }

  renderArenaHudSummary();
  refreshSavedCornerButton();
  refreshScanPanel();
  renderBroadcastPlayerBars(cv.getPlayerSummaries());
  renderAuthUI();
  Promise.all([
    fetch('/api/server-info').then((r) => r.json()).catch(() => null),
    fetch('/api/auth/me').then((r) => r.json()).catch(() => null)
  ]).then(([info, meData]) => {
    if (info) {
      if (cloudNoticeBar) cloudNoticeBar.classList.toggle('hidden', !info.isCloud);
      initGoogleIdentityServices(info.googleClientId || '');
    }
    if (meData && meData.user) {
      currentUser = meData.user;
    }
    renderAuthUI();
    if (currentUser) loadSavedMatches();
  });
  initAiDetectorIfWanted();
  requestAnimationFrame(tick);

  window.__badmintonApp = { match, cv, aiPose, shuttleAi, switchView };
})();
