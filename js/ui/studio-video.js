/**
 * Flexatone — ui/studio-video.js
 * Layer 4 (ui): "Export video" for every studio (button in the ③ Send & export box, ui/studio-monitors.js).
 *   - Monitors: every canvas the studio shows right now (main monitor, 2-D / 3-D views, timeline, lanes …) is
 *     listed; tick the ones to record.
 *   - Layout: each chosen monitor is a tile on the video frame. Presets (grid, focus, rows, columns), then move
 *     a tile by dragging it in the preview and resize it with its corner handle (or type x / y / w / h in %).
 *     Fit per tile: Stretch 0–100 % (0 = the monitor keeps its proportions, 100 = it takes the tile's shape),
 *     Fill (0 % = the whole monitor shows, 100 % = the tile is filled and the monitor cropped), Zoom (crop
 *     further in) and Pan (which part shows). In the
 *     preview: wheel over a tile = zoom, Shift-drag = pan, ⌥/Alt-drag (or "Pick zoom area") = draw the part of
 *     the monitor to zoom into (it then fills the tile as far as its proportions allow). "Apply to all tiles" copies the fit of the selected one.
 *   - Monitor resolution: 'match' (default) draws the monitors again, while the video is made, at the pixel size
 *     their tiles have in the frame (devicePixelRatio is raised for the time of the recording; every studio canvas
 *     sizes its backing store from it — ui/canvas-size.js, ui/canvases.js), so zoomed or enlarged monitors stay
 *     sharp; capped per canvas (8192 px a side, 36 Mpx). 'screen' = the on-screen pixels, as before.
 *   - Time per monitor (folded box): each tile can have time ranges [from, to|end] in time-code seconds; outside
 *     them the tile is left empty. No range = the whole video. Kept per studio in layout.spans (by monitor key).
 *     A monitor with views (registerVideoVariants — Chaos: the portrait in x–z / x–y / y–z / 3D) gives each range a
 *     view; overlapping ranges fade (the later one over the overlap) or the earlier / later one wins (layout.overlap).
 *     "Take turns" (layout.cycle): listed monitors (and views) show one after another every N s, in order, repeating,
 *     with an optional cross-fade — "Same size" on: in one shared box (the whole frame at first, moved / resized in the
 *     preview) or in the first one's tile; off: each in its own tile (its own size). Only the monitors checked there
 *     take turns; the others keep their own ranges. In the preview, tiles that show nothing at the "Preview at" time
 *     keep a dashed outline and their corner, so they can still be moved and resized.
 *   - Shift-click in the preview selects several tiles (moved, resized by fields, fitted and rotated together);
 *     ↶ / ↷ (⌘/Ctrl+Z, ⌘/Ctrl+Shift+Z) undo / redo the dialog's options and this studio's layout, ranges and turns.
 *   - States: view-only settings of the studio a studio registers here (registerVideoStates) — e.g. the Space
 *     Studio's source-name size, waves and views. They are applied while the dialog is open (the preview shows
 *     them) and put back when it closes. Plus overlays: monitor names, title, time code (each placed in a band or a corner), borders, background.
 *   - Recording: the studio's own transport plays in real time; the frames are the live monitors composited
 *     into one canvas, the sound is the master output (post-limiter, what you hear). MediaRecorder → MP4 where
 *     the browser can, else WebM. Length = until playback ends, or a fixed number of seconds.
 *   - Progress: a percentage is always on screen while a video is made — in the dialog and in a floating badge
 *     (showVideoProgress, also used by the Manager's video export), which stays when the dialog is minimised.
 * 계층 4 (ui): 모든 스튜디오의 "동영상 내보내기". 지금 보이는 모니터(2D·3D 뷰, 타임라인 …)를 고르고, 미리보기에서
 * 끌어 배치·모서리로 크기 조절. 스튜디오가 등록한 보기 상태(스페이스: 이름 크기·파동·뷰)를 녹화용으로 바꿈(닫으면 복원).
 * 스튜디오 트랜스포트를 실시간 재생하며 모니터 합성 화면 + 마스터 출력을 녹화. 진행률(%)은 항상 표시 (떠 있는 배지 포함).
 */

import { t, I18N } from '../core/i18n.js';
import { appState, setTransport, subscribe } from '../core/state.js';
import { clamp } from '../core/math-utils.js';
import { StudioRegistry } from '../studios/registry.js';
import { ensureAudioCtx, triggerDownload } from '../audio/audio-engine.js';
import { getMasterOutput, beginOfflineLoudness, advanceOfflineLoudness, endOfflineLoudness } from '../audio/output-bus.js';
import { outputBandsCanvas, resetOutputHistory, drawOutputMetersNow } from './output-panel.js';
import { studioNaturalSec, tempoPlayable, playRates, renderTempoBuffer } from '../audio/tempo-player.js';
import { studioRates } from '../core/studio-tempo.js';
import { activeTransport, stopAllAudio } from './studio-host.js';
import { HELP_DB, getHelp } from './option-inspector.js';
import { getProjectFileName } from './file-name-chip.js';
import { restoreOpts, persistOpts } from './persist-opts.js';
import { renderVideoOffline, offlineVideoAvailable, pickSaveTarget, saveBlob, applyOutputStage, soundForVideo, videoSoundKey, confirmVideoStop, videoSizeOf, videoSizeOptions } from './video-encode.js';
import { suspendAutosave } from '../core/autosave.js';
import * as mixer from '../audio/manager-mixer.js';
import { awaitInstanceBuffer } from '../audio/instance-source.js';
import { renderSpaceBuffer } from '../studios/space/space-audio.js';
import { getSpaceParams, getSpaceDocTarget } from '../studios/space/space-doc.js';
import { setMonitorBg, isLightColor, shadeColor } from './monitor-bg.js';
import { setFrameMask } from './frame-mask.js';
import { setCueHidden } from './transport-lines.js';
import { followEpoch } from './view-nav.js';
import { hasNowSounding, nowSoundingCanvas, getNowFormula, setNowFormula, NOW_FORMULA_FS } from './now-formula.js';

Object.assign(I18N.en, {
  'svid.button': '🎬 Export video',
  'svid.buttonTip': 'Record the monitors of this studio (choose which, lay them out) with its sound as a video',
  'svid.title': 'Export video',
  'svid.sub': (name) => `${name} · monitors + sound → MP4`,
  'svid.monitors': 'Monitors',
  'svid.monitorsNone': 'This studio shows no monitor canvas right now.',
  'svid.mon.main': 'Main monitor',
  'svid.mon.gain': 'Gain envelope',
  'svid.nowfFs': 'Text size',
  'svid.nowfFsTip': 'Font size of the Now sounding tile (px at 540 lines; 1080p doubles it). Rows wrap to the tile width; when they do not fit its height the text gets smaller. Same setting as the window (Settings → Playback).',
  'svid.layout': 'Layout',
  'svid.preset.grid': 'Grid',
  'svid.preset.focus': 'Focus',
  'svid.preset.rows': 'Rows',
  'svid.preset.cols': 'Columns',
  'svid.layoutHint': 'Drag a tile in the preview to move it, its corner to resize it. Wheel over a tile = zoom its monitor, Shift-drag = pan, ⌥/Alt-drag = draw the area to zoom into. Click a tile to edit it below; Shift-click selects several (moved and edited together).',
  'svid.tile': 'Selected tile',
  'svid.tileNone': 'Click a tile in the preview.',
  'svid.fit': 'Fit',
  'svid.stretch': 'Stretch',
  'svid.stretchTip': '0 % = the monitor keeps its proportions; 100 % = it is stretched to the shape of the tile. In between: partly stretched.',
  'svid.fill': 'Fill',
  'svid.fillTip': '0 % = the whole monitor shows (empty bands where the shapes differ); 100 % = the tile is filled, the monitor cropped.',
  'svid.fill.all': 'Whole',
  'svid.fill.full': 'Fill',
  'svid.zoom': 'Zoom',
  'svid.zoomTip': 'Crop further into the monitor (wheel over the tile in the preview).',
  'svid.panX': 'Pan ↔',
  'svid.panY': 'Pan ↕',
  'svid.panTip': 'Which part of the monitor shows when it is cropped or smaller than the tile (Shift-drag the tile in the preview).',
  'svid.rot': 'Rotate',
  'svid.rotTip': 'Turns the monitor in its tile, in degrees clockwise (−180…180; typed values wrap). Stretch and Fill follow the turned monitor: at 90° Fill 0 % still shows all of it. The number box: type, drag up/down, or use its arrows.',
  'svid.fitReset': 'Reset',
  'svid.zoomPick': '⬚ Pick zoom area',
  'svid.zoomPickTip': 'Then drag a rectangle over the tile in the preview: that part of the monitor is zoomed to fill the tile (also: ⌥/Alt-drag at any time).',
  'svid.fitAll': 'Apply to all tiles',
  'svid.front': 'Bring to front',
  'svid.gap': 'Gap (px)',
  'svid.states': 'States',
  'svid.statesNone': 'This studio has no view states to choose.',
  'svid.statesNote': 'Applied while this dialog is open; put back when it closes.',
  'svid.overlay': 'Overlays',
  'svid.ov.names': 'Monitor names',
  'svid.ov.title': 'Title (studio · file)',
  'svid.ov.time': 'Time code',
  'svid.ov.border': 'Tile borders',
  'svid.ovPosTip': 'Where it sits on the frame. A band keeps a strip free for it and the monitors take the rest; the other places draw it over the picture.',
  'svid.ovPos.band-top': 'Band at top',
  'svid.ovPos.band-bottom': 'Band at bottom',
  'svid.ovPos.tl': 'Top left',
  'svid.ovPos.tc': 'Top centre',
  'svid.ovPos.tr': 'Top right',
  'svid.ovPos.bl': 'Bottom left',
  'svid.ovPos.bc': 'Bottom centre',
  'svid.ovPos.br': 'Bottom right',
  'svid.background': 'Background',
  'svid.bg.dark': 'Dark',
  'svid.bg.black': 'Black',
  'svid.bg.white': 'White',
  'svid.bg.custom': 'Colour…',
  'svid.bgTip': 'Background of the frame and of every monitor (the monitors show it while this dialog is open, and get their own back when it closes).',
  'svid.output': 'Output',
  'svid.size': 'Size',
  'svid.fps': 'Frame rate',
  'svid.res': 'Monitor resolution',
  'svid.res.match': (k) => `Match the video (sharp) · ${k}×`,
  'svid.res.screen': (k) => `As on screen · ${k}×`,
  'svid.resTip': 'Match: while the video is made, each monitor is drawn again at the pixel size its tile has in the video, so enlarged or zoomed monitors stay sharp (slower, more memory). As on screen: the monitors\' screen pixels are scaled up.',
  'svid.resPrep': 'Drawing the monitors at the video resolution…',
  'svid.format': 'Format',
  'svid.length': 'Length',
  'svid.len.play': 'Until playback ends',
  'svid.len.fixed': 'Fixed (s)',
  'svid.start': 'Start',
  'svid.start.cue': 'From the cue',
  'svid.start.zero': 'From 0',
  'svid.audio': 'Include sound',
  'svid.tempo': (r) => `⏱ Rendered at the playback speed you set: ×${r}.`,
  'svid.mode': 'Method',
  'svid.mode.render': 'Render (offline, every frame)',
  'svid.mode.live': 'Live recording (real time)',
  'svid.modeTip': 'Render: each frame is drawn for its own time and encoded (H.264 + AAC MP4); works in a background tab and never drops frames. Live: records the screen while the studio plays (the tab must stay in front).',
  'svid.master': 'Space Master: the sound is the Manager cycle (as tuned in the Manager), the views follow its time.',
  'svid.rAudio': 'Rendering the sound…',
  'svid.rFrames': (pct, i, n) => `Rendering ${pct}% · frame ${i} / ${n}`,
  'svid.rMux': 'Writing the file…',
  'svid.saved': (f, mb) => `Saved ${f} (${mb} MB) · 100%`,
  'svid.renderFail': (m) => `Render failed: ${m}`,
  'svid.record': 'Record',
  'svid.stop': 'Stop',
  'svid.minimize': 'Minimise',
  'svid.show': 'Show',
  'svid.cancel': 'Cancel',
  'svid.close': 'Close',
  'svid.note': (sec) => (sec > 0 ? `About ${sec.toFixed(1)} s; recording takes as long as the playback. The picture is the monitors at their on-screen resolution.` : 'Playback length unknown (endless studio): choose a fixed length.'),
  'svid.unsupported': 'This browser cannot record video (MediaRecorder / canvas capture missing).',
  'svid.noMonitor': 'Choose at least one monitor.',
  'svid.noAudio': 'Nothing plays in this studio — recording a silent video of the fixed length.',
  'svid.noAudioPlay': 'Nothing plays in this studio. Choose a fixed length to record the picture only.',
  'svid.preparing': 'Preparing…',
  'svid.recording': (pct, a, b) => `Recording ${pct}% · ${a} / ${b} s`,
  'svid.saving': 'Saving… 100%',
  'svid.done': (f, mb) => `Saved ${f} (${mb} MB) · 100%`,
  'svid.cancelled': 'Recording cancelled.',
  'svid.spans': 'Time per monitor',
  'svid.spansTip': 'For each tile: the times (in seconds of the time code) during which it shows in the video. No range = the whole video. Outside its ranges the tile is left empty (background). Useful when one monitor has several views or options: show each for a part of the piece.',
  'svid.spansAlways': 'whole video',
  'svid.spansAdd': '+ Range',
  'svid.spansAddTip': 'Add a time range for this monitor (starts where its last range ends).',
  'svid.spansDel': 'Remove this range',
  'svid.spansFrom': 'from (s)',
  'svid.spansTo': 'to (s) — empty = to the end',
  'svid.spansEnd': 'end',
  'svid.spansClear': 'Clear all',
  'svid.view': 'View',
  'svid.previewAt': 'Preview at',
  'svid.previewAtTip': 'Show the preview as the video looks at this time (views, fades, hidden tiles). ✕ = every tile as on screen.',
  'svid.viewKeep': 'as on screen',
  'svid.overlap': 'Overlap',
  'svid.overlapTip': 'Where two ranges of this monitor overlap (no split of the tile): Fade = the later one fades in over the overlap (in and out when it lies inside the earlier one); Earlier first / Later first = that range shows, the other waits.',
  'svid.overlap.fade': 'Fade',
  'svid.overlap.first': 'Earlier first',
  'svid.overlap.last': 'Later first',
  'svid.cyc': 'Take turns',
  'svid.cycTip': 'Only the monitors you check here take turns: one after another, each for the interval, in the order below, starting again after the last one (1 → 2 → … → 1). They follow this order instead of their own time ranges; the unchecked monitors stay as they are.',
  'svid.cycSec': 'Every',
  'svid.cycSecTip': 'How long each one shows (seconds).',
  'svid.cycFade': 'Fade',
  'svid.cycFadeTip': 'Cross-fade at each change (seconds; 0 = cut). It takes the last part of each turn.',
  'svid.cycPlace': 'Where',
  'svid.cycPlaceTip': 'Shared box: each one in turn shows in one box of its own — the whole frame at first; drag it in the preview to move it, its corner to resize it (the other tiles stay on top of it). First one\'s tile: each one in turn shows in the tile of the first one in the list (move / resize that tile).',
  'svid.cycPlace.frame': 'Shared box',
  'svid.cycSame': 'Same size',
  'svid.cycSameTip': 'On: every monitor that takes turns shows in the same box (one size for all; choose which box under "Where"). Off: each shows in its own tile, with its own size and place, and the others wait (empty) — resize each tile in the preview (the ones not showing now are drawn dashed).',
  'svid.cycBoxFull': 'Whole frame',
  'svid.cycBoxFullTip': 'Put the shared box back over the whole frame.',
  'svid.cycPlace.first': 'First one\'s tile',
  'svid.cycPlace.own': 'Own tile',
  'svid.cycFrom': 'From (s)',
  'svid.cycFromTip': 'Time code at which the first one starts its turn. Empty = the start of the video (the cue, or 0).',
  'svid.cycFromAuto': 'video start',
  'svid.cycMons': 'Monitors that take turns',
  'svid.cycOrder': 'Order',
  'svid.cycView': '+ View',
  'svid.cycViewTip': 'One more turn of this monitor, in its next view.',
  'svid.cycFill': 'Check all',
  'svid.cycNone': 'Uncheck all',
  'svid.cycUp': 'Earlier',
  'svid.cycDown': 'Later',
  'svid.cycDel': 'Remove from the turns',
  'svid.cycEmpty': 'Check the monitors that should take turns; the others stay as they are.',
  'svid.cycSeq': 'Sequence',
  'svid.cycSeqTip': 'The order of the turns by monitor number (the numbers in the list above), separated by commas or spaces. A number may come more than once: 1, 3, 1, 2, 4 shows monitor 1 twice in each round. A number that is not checked yet gets checked; a monitor left out is unchecked.',
  'svid.cycDup': 'One more turn of this monitor (a copy of this turn, right after it)',
  'svid.undo': 'Undo (⌘/Ctrl+Z)',
  'svid.redo': 'Redo (⌘/Ctrl+Shift+Z)',
  'svid.lp.btn': 'Presets',
  'svid.lp.btnTip': 'Layout presets: save this layout under a name, pick a saved one in the bar at the bottom',
  'svid.lp.title': 'Layout presets',
  'svid.lp.none': 'No preset yet — name the layout and save it.',
  'svid.lp.name': 'Preset name',
  'svid.lp.save': '＋ Save this layout',
  'svid.lp.apply': (n) => `Use the layout "${n}"`,
  'svid.lp.applyOther': (n, st) => `Use the layout "${n}" (saved in ${st}): its tile places go to this studio's monitors in order`,
  'svid.lp.del': (n) => `Delete the preset "${n}"`,
  'svid.lp.delAsk': (n) => `Delete the layout preset "${n}"? This cannot be undone.`,
  'svid.lp.saved': (n) => `Layout preset "${n}" saved.`,
  'svid.lp.replaced': (n) => `Layout preset "${n}" replaced.`,
  'svid.lp.over': (n) => `Overwrite the preset "${n}" with the layout on the frame now`,
  'svid.lp.overAsk': (n) => `Overwrite the layout preset "${n}" with the layout on the frame now? Its old layout is lost.`,
  'svid.lp.other': 'Other studios',
  'svid.lp.auto': (n) => `Layout ${n}`,
  'svid.tileMore': (n) => `+ ${n} more (moved and edited together)`,
  'svid.cycFollows': 'follows the turns',
  'svid.badge': (label, pct) => `🎬 ${label} ${pct}%`,
});
Object.assign(I18N.ko, {
  'svid.button': '🎬 동영상 내보내기',
  'svid.buttonTip': '이 스튜디오의 모니터를 (골라서 배치해) 소리와 함께 동영상으로 녹화',
  'svid.title': '동영상 내보내기',
  'svid.sub': (name) => `${name} · 모니터 + 소리 → MP4`,
  'svid.monitors': '모니터',
  'svid.monitorsNone': '지금 이 스튜디오에 보이는 모니터 캔버스가 없습니다.',
  'svid.mon.main': '주 모니터',
  'svid.mon.gain': '게인 엔벨로프',
  'svid.nowfFs': '글씨 크기',
  'svid.nowfFsTip': '지금 지나가는 함수 타일의 글꼴 크기 (540줄 기준 px, 1080p는 두 배). 타일 폭에 맞춰 줄바꿈하고, 높이에 안 들어가면 글씨가 작아집니다. 창(설정 → 재생)과 같은 설정입니다.',
  'svid.layout': '레이아웃',
  'svid.preset.grid': '격자',
  'svid.preset.focus': '주 화면 크게',
  'svid.preset.rows': '세로 쌓기',
  'svid.preset.cols': '가로 나란히',
  'svid.layoutHint': '미리보기에서 타일을 끌면 이동, 모서리를 끌면 크기 조절. 타일 위 휠 = 모니터 확대, Shift-끌기 = 모니터 이동, ⌥/Alt-끌기 = 확대할 영역 그리기. 타일을 클릭하면 아래에서 편집, Shift-클릭 = 여러 타일 선택 (함께 이동·편집).',
  'svid.tile': '선택한 타일',
  'svid.tileNone': '미리보기에서 타일을 클릭하세요.',
  'svid.fit': '맞춤',
  'svid.stretch': '늘이기',
  'svid.stretchTip': '0 % = 모니터 비율 유지; 100 % = 타일 모양에 맞게 늘임. 그 사이 = 일부만 늘임.',
  'svid.fill': '채움',
  'svid.fillTip': '0 % = 모니터 전체가 보임 (모양이 다르면 빈 띠); 100 % = 타일을 꽉 채우고 모니터는 잘림.',
  'svid.fill.all': '전체',
  'svid.fill.full': '꽉',
  'svid.zoom': '확대',
  'svid.zoomTip': '모니터를 더 확대해 자름 (미리보기에서 타일 위 휠).',
  'svid.panX': '이동 ↔',
  'svid.panY': '이동 ↕',
  'svid.panTip': '잘리거나 타일보다 작을 때 모니터의 어느 부분을 보일지 (미리보기에서 Shift-끌기).',
  'svid.rot': '회전',
  'svid.rotTip': '타일 안에서 모니터를 시계 방향으로 돌리는 각도 (−180…180, 범위 밖 값은 감아 돌림). 늘이기·채움은 돌린 모니터 기준: 90°에서도 채움 0 %면 전체가 보입니다. 숫자 칸: 직접 입력, 위아래 드래그, 화살표 버튼.',
  'svid.fitReset': '초기화',
  'svid.zoomPick': '⬚ 확대 영역 고르기',
  'svid.zoomPickTip': '누른 뒤 미리보기의 타일 위에 사각형을 끌면 그 부분이 타일을 채우도록 확대됩니다 (언제든 ⌥/Alt-끌기로도 가능).',
  'svid.fitAll': '모든 타일에 적용',
  'svid.front': '맨 앞으로',
  'svid.gap': '간격 (px)',
  'svid.states': '상태',
  'svid.statesNone': '이 스튜디오에는 고를 보기 상태가 없습니다.',
  'svid.statesNote': '이 창이 열려 있는 동안 적용되고, 닫으면 원래대로 돌아갑니다.',
  'svid.overlay': '오버레이',
  'svid.ov.names': '모니터 이름',
  'svid.ov.title': '제목 (스튜디오 · 파일)',
  'svid.ov.time': '타임코드',
  'svid.ov.border': '타일 테두리',
  'svid.ovPosTip': '프레임에서의 위치. 띠는 그만큼의 줄을 비워 두고 모니터가 나머지를 씁니다. 다른 위치는 화면 위에 겹쳐 그립니다.',
  'svid.ovPos.band-top': '위쪽 띠',
  'svid.ovPos.band-bottom': '아래쪽 띠',
  'svid.ovPos.tl': '왼쪽 위',
  'svid.ovPos.tc': '가운데 위',
  'svid.ovPos.tr': '오른쪽 위',
  'svid.ovPos.bl': '왼쪽 아래',
  'svid.ovPos.bc': '가운데 아래',
  'svid.ovPos.br': '오른쪽 아래',
  'svid.background': '배경',
  'svid.bg.dark': '어둡게',
  'svid.bg.black': '검정',
  'svid.bg.white': '흰색',
  'svid.bg.custom': '색 지정…',
  'svid.bgTip': '프레임과 모든 모니터의 배경색 (이 창이 열려 있는 동안 모니터에 적용되고, 닫으면 원래대로 돌아갑니다).',
  'svid.output': '출력',
  'svid.size': '크기',
  'svid.fps': '프레임 레이트',
  'svid.res': '모니터 해상도',
  'svid.res.match': (k) => `동영상에 맞춤 (선명) · ${k}×`,
  'svid.res.screen': (k) => `화면 그대로 · ${k}×`,
  'svid.resTip': '맞춤: 동영상을 만드는 동안 각 모니터를 동영상 속 타일 크기의 픽셀로 다시 그려서, 키우거나 확대해도 선명합니다 (더 느리고 메모리를 더 씀). 화면 그대로: 화면의 픽셀을 늘려서 씀.',
  'svid.resPrep': '모니터를 동영상 해상도로 그리는 중…',
  'svid.format': '형식',
  'svid.length': '길이',
  'svid.len.play': '재생이 끝날 때까지',
  'svid.len.fixed': '고정 (초)',
  'svid.start': '시작',
  'svid.start.cue': '큐에서',
  'svid.start.zero': '0초부터',
  'svid.audio': '소리 포함',
  'svid.tempo': (r) => `⏱ 설정한 재생 속도 ×${r}로 렌더됩니다.`,
  'svid.mode': '방식',
  'svid.mode.render': '렌더 (오프라인, 모든 프레임)',
  'svid.mode.live': '실시간 녹화',
  'svid.modeTip': '렌더: 프레임마다 그 시각의 화면을 그려 인코딩합니다 (H.264 + AAC MP4). 백그라운드 탭에서도 되고 프레임이 빠지지 않습니다. 실시간: 스튜디오를 재생하며 화면을 녹화합니다 (탭이 앞에 있어야 함).',
  'svid.master': '스페이스 마스터: 소리는 매니저 사이클(매니저에서 조율한 그대로), 뷰는 그 시간을 따라갑니다.',
  'svid.rAudio': '소리 렌더링 중…',
  'svid.rFrames': (pct, i, n) => `렌더링 ${pct}% · 프레임 ${i} / ${n}`,
  'svid.rMux': '파일 쓰는 중…',
  'svid.saved': (f, mb) => `${f} 저장 (${mb} MB) · 100%`,
  'svid.renderFail': (m) => `렌더 실패: ${m}`,
  'svid.record': '녹화',
  'svid.stop': '정지',
  'svid.minimize': '최소화',
  'svid.show': '보기',
  'svid.cancel': '취소',
  'svid.close': '닫기',
  'svid.note': (sec) => (sec > 0 ? `약 ${sec.toFixed(1)}초. 재생 시간만큼 녹화됩니다. 화면은 모니터의 화면 해상도 그대로입니다.` : '재생 길이를 알 수 없습니다(끝없는 스튜디오): 고정 길이를 고르세요.'),
  'svid.unsupported': '이 브라우저는 동영상을 녹화할 수 없습니다 (MediaRecorder / 캔버스 캡처 없음).',
  'svid.noMonitor': '모니터를 하나 이상 고르세요.',
  'svid.noAudio': '이 스튜디오에서 재생되는 소리가 없습니다 — 고정 길이의 무음 동영상을 녹화합니다.',
  'svid.noAudioPlay': '이 스튜디오에서 재생되는 소리가 없습니다. 화면만 녹화하려면 고정 길이를 고르세요.',
  'svid.preparing': '준비 중…',
  'svid.recording': (pct, a, b) => `녹화 중 ${pct}% · ${a} / ${b}초`,
  'svid.saving': '저장 중… 100%',
  'svid.done': (f, mb) => `${f} 저장 (${mb} MB) · 100%`,
  'svid.cancelled': '녹화를 취소했습니다.',
  'svid.spans': '모니터별 시간',
  'svid.spansTip': '타일마다 동영상에 보일 시간 구간 (타임코드 기준 초). 구간이 없으면 동영상 전체. 구간 밖에서는 그 타일 자리가 비어 있습니다 (배경). 한 모니터에 여러 보기·옵션이 있을 때 곡의 부분마다 다른 것을 보여 줄 때 씁니다.',
  'svid.spansAlways': '동영상 전체',
  'svid.spansAdd': '+ 구간',
  'svid.spansAddTip': '이 모니터에 시간 구간 추가 (마지막 구간이 끝나는 곳에서 시작).',
  'svid.spansDel': '이 구간 삭제',
  'svid.spansFrom': '시작 (초)',
  'svid.spansTo': '끝 (초) — 비우면 끝까지',
  'svid.spansEnd': '끝',
  'svid.spansClear': '모두 지우기',
  'svid.view': '보기',
  'svid.previewAt': '미리보기 시각',
  'svid.previewAtTip': '이 시각의 동영상 모습으로 미리보기 (보기, 페이드, 숨은 타일). ✕ = 모든 타일을 화면 그대로.',
  'svid.viewKeep': '화면 그대로',
  'svid.overlap': '겹칠 때',
  'svid.overlapTip': '이 모니터의 두 구간이 겹치는 곳 (타일을 나누지 않음): 페이드 = 뒤 구간이 겹치는 동안 서서히 나타남 (앞 구간 안에 들어 있으면 나타났다 사라짐); 앞 구간 우선 / 뒤 구간 우선 = 그 구간이 보이고 다른 쪽은 기다림.',
  'svid.overlap.fade': '페이드',
  'svid.overlap.first': '앞 구간 우선',
  'svid.overlap.last': '뒤 구간 우선',
  'svid.cyc': '번갈아 보이기',
  'svid.cycTip': '여기서 체크한 모니터만 번갈아 나옵니다: 정한 간격마다 아래 순서대로 하나씩, 마지막 다음에는 처음부터 다시 (1 → 2 → … → 1). 체크한 모니터는 자기 시간 구간 대신 이 순서를 따르고, 체크하지 않은 모니터는 그대로입니다.',
  'svid.cycSec': '간격',
  'svid.cycSecTip': '하나가 보이는 시간 (초).',
  'svid.cycFade': '페이드',
  'svid.cycFadeTip': '바뀔 때마다 겹쳐 바뀌는 시간 (초; 0 = 바로 전환). 각 차례의 끝부분을 씁니다.',
  'svid.cycPlace': '자리',
  'svid.cycPlaceTip': '공유 상자: 차례가 된 모니터가 하나의 상자에 나옴 — 처음엔 프레임 전체; 미리보기에서 끌어 옮기고 모서리로 크기 조절 (다른 타일은 그 위에 그대로). 첫 모니터 타일: 목록 첫 모니터의 타일 자리에 차례로 나옴 (그 타일을 옮기고 크기 조절).',
  'svid.cycPlace.frame': '공유 상자',
  'svid.cycSame': '크기 맞춤',
  'svid.cycSameTip': '켜면: 번갈아 나오는 모니터가 모두 같은 상자에 나옴 (크기 하나; 어느 상자인지는 "자리"에서). 끄면: 각자 자기 타일에 자기 크기·위치로 나오고 나머지는 기다림 (빈 자리) — 미리보기에서 타일마다 크기 조절 (지금 안 보이는 타일은 점선).',
  'svid.cycBoxFull': '프레임 전체',
  'svid.cycBoxFullTip': '공유 상자를 다시 프레임 전체로.',
  'svid.cycPlace.first': '첫 모니터 타일',
  'svid.cycPlace.own': '각자 타일',
  'svid.cycFrom': '시작 (초)',
  'svid.cycFromTip': '첫 모니터의 차례가 시작되는 타임코드. 비우면 동영상 시작 (큐 또는 0).',
  'svid.cycFromAuto': '동영상 시작',
  'svid.cycMons': '번갈아 나올 모니터',
  'svid.cycOrder': '순서',
  'svid.cycView': '+ 보기',
  'svid.cycViewTip': '이 모니터의 차례를 하나 더 (다음 보기로).',
  'svid.cycFill': '모두 체크',
  'svid.cycNone': '모두 해제',
  'svid.cycUp': '앞으로',
  'svid.cycDown': '뒤로',
  'svid.cycDel': '차례에서 빼기',
  'svid.cycEmpty': '번갈아 나올 모니터를 체크하세요. 체크하지 않은 모니터는 그대로입니다.',
  'svid.cycSeq': '차례 번호',
  'svid.cycSeqTip': '차례 순서를 모니터 번호(위 목록의 번호)로 적습니다. 쉼표나 띄어쓰기로 구분. 같은 번호를 여러 번 쓸 수 있습니다: 1, 3, 1, 2, 4 는 한 바퀴에 1번 모니터가 두 번 나옵니다. 아직 체크하지 않은 번호는 체크되고, 빠진 모니터는 체크가 풀립니다.',
  'svid.cycDup': '이 모니터의 차례를 하나 더 (이 차례를 복제해 바로 뒤에)',
  'svid.undo': '실행 취소 (⌘/Ctrl+Z)',
  'svid.redo': '다시 실행 (⌘/Ctrl+Shift+Z)',
  'svid.lp.btn': '프리셋',
  'svid.lp.btnTip': '레이아웃 프리셋: 지금 레이아웃을 이름으로 저장하고, 아래쪽 줄에서 저장한 것을 고름',
  'svid.lp.title': '레이아웃 프리셋',
  'svid.lp.none': '아직 프리셋이 없습니다 — 이름을 적고 저장하세요.',
  'svid.lp.name': '프리셋 이름',
  'svid.lp.save': '＋ 지금 레이아웃 저장',
  'svid.lp.apply': (n) => `레이아웃 "${n}" 사용`,
  'svid.lp.applyOther': (n, st) => `레이아웃 "${n}" 사용 (${st}에서 저장): 타일 자리를 이 스튜디오의 모니터에 순서대로 적용`,
  'svid.lp.del': (n) => `프리셋 "${n}" 삭제`,
  'svid.lp.delAsk': (n) => `레이아웃 프리셋 "${n}"을(를) 삭제할까요? 되돌릴 수 없습니다.`,
  'svid.lp.saved': (n) => `레이아웃 프리셋 "${n}" 저장됨.`,
  'svid.lp.replaced': (n) => `레이아웃 프리셋 "${n}" 덮어씀.`,
  'svid.lp.over': (n) => `프리셋 "${n}"을(를) 지금 프레임의 레이아웃으로 덮어쓰기`,
  'svid.lp.overAsk': (n) => `레이아웃 프리셋 "${n}"을(를) 지금 프레임의 레이아웃으로 덮어쓸까요? 이전 레이아웃은 사라집니다.`,
  'svid.lp.other': '다른 스튜디오',
  'svid.lp.auto': (n) => `레이아웃 ${n}`,
  'svid.tileMore': (n) => `+ ${n}개 더 (함께 이동·편집)`,
  'svid.cycFollows': '번갈아 보이기 순서를 따름',
  'svid.badge': (label, pct) => `🎬 ${label} ${pct}%`,
});
HELP_DB['app.studioVideo'] = {
  en: { title: 'Export video', summary: 'Records this studio as a video: the monitors you choose, laid out freely on the frame, with the sound you hear.', detail: 'Tick monitors (2-D and 3-D views, timeline, lanes …), pick a layout preset, then drag tiles in the preview to move them and their corner to resize. States are view-only settings of the studio (Space: name size, waves, views) used for the recording and put back afterwards. Recording plays the studio in real time (until the playback ends or for a fixed time); the progress in % is shown in the dialog and in a floating badge. The picture has the on-screen resolution of each monitor.', formula: '' },
  ko: { title: '동영상 내보내기', summary: '이 스튜디오를 동영상으로 녹화합니다: 고른 모니터를 화면에 자유롭게 배치하고, 들리는 소리를 함께 담습니다.', detail: '모니터(2D·3D 뷰, 타임라인, 레인 …)를 체크하고 레이아웃 프리셋을 고른 뒤, 미리보기에서 타일을 끌어 옮기고 모서리를 끌어 크기를 바꿉니다. 상태는 스튜디오의 보기 전용 설정(스페이스: 이름 크기·파동·뷰)으로, 녹화에 쓰이고 끝나면 원래대로 돌아갑니다. 녹화는 스튜디오를 실시간 재생합니다(재생이 끝날 때까지 또는 고정 시간). 진행률(%)은 창과 떠 있는 배지에 표시됩니다. 화면은 각 모니터의 화면 해상도 그대로입니다.', formula: '' },
};

const FORMATS = [
  { id: 'mp4', ext: 'mp4', label: 'MP4 (H.264 / AAC)', mimes: ['video/mp4;codecs=avc1.640033,mp4a.40.2', 'video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4;codecs=avc1', 'video/mp4'] },
  { id: 'webm', ext: 'webm', label: 'WebM (VP9 / Opus)', mimes: ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'] },
];
const BG = { dark: { bg: '#0b0d11', tile: '#12151b', text: '#d6dae1', sub: '#939ba8', line: '#2f3641' }, black: { bg: '#000000', tile: '#000000', text: '#f5f6f8', sub: '#a3a3a3', line: '#262626' }, white: { bg: '#f5f6f8', tile: '#ffffff', text: '#12151b', sub: '#4a5361', line: '#b9c0ca' } };
/** The frame's colours: a theme, or one chosen colour (text and lines follow its lightness). / 프레임 색 */
function themeOf() {
  if (opts.theme !== 'custom') return BG[opts.theme] || BG.dark;
  const bg = /^#[0-9a-f]{6}$/i.test(opts.bgColor || '') ? opts.bgColor.toLowerCase() : BG.dark.bg;
  const light = isLightColor(bg);
  return { bg, tile: bg, text: light ? '#12151b' : '#f5f6f8', sub: light ? '#4a5361' : '#a3a3a3', line: shadeColor(bg, light ? -0.25 : 0.25) };
}
/** Monitors take the frame's background (the dark theme = each monitor's own). / 모니터 배경 = 프레임 배경 */
function applyMonitorBg(hooks, on = true) {
  setMonitorBg(on && opts.theme !== 'dark' ? themeOf().bg : null);
  try { hooks?.renderNow?.(['all']); } catch (err) { console.error(err); }
}

// ==========================================================================
// Studio view states (registered by studios) / 스튜디오 보기 상태 (스튜디오가 등록)
// ==========================================================================

const STATE_REG = new Map(); // studio → () => StateDef[]
const HOOK_REG = new Map(); // studio → { defaultTiles?, prepare?, release? }
const VARIANT_REG = new Map(); // studio → () => VariantDef[]

/**
 * A studio whose monitor canvas can show the same thing in several ways (Chaos: the portrait in x–z / x–y / y–z /
 * 3D) offers them here; "Time per monitor" then gives each time range of that monitor a view, and overlapping
 * ranges are faded or one of them wins (per monitor). `defs()` returns
 * [{ canvas, id, label?, options: [[value, label]], draw(value | null) }] — draw paints the canvas in that view
 * right now (synchronously; null = as the document says).
 * 한 모니터 캔버스가 여러 보기를 가진 스튜디오 (카오스: x–z / x–y / y–z / 3D 초상) — 구간마다 보기, 겹침은 페이드/우선
 */
export function registerVideoVariants(studio, defs) {
  VARIANT_REG.set(studio, defs);
}

/**
 * A studio offers view-only states for its video. `defs()` returns
 * [{ id, label, type: 'range'|'toggle'|'select', min, max, step, options: [[value, label]], get(), set(v) }].
 * Optional `hooks`:
 *   - defaultTiles(monitors) → { preset: 'grid'|'focus'|'rows'|'cols', keys: [monitor key…] } | null — the first
 *     layout of the dialog (keys in preset order: for 'focus' the first one is the large tile);
 *   - prepare({ onStatus, cancelled }) → Promise — offline render, after the sound and before the frames
 *     (e.g. Space: emphasis envelopes); release() — after the render.
 * 스튜디오가 동영상용 보기 상태를 등록. hooks: 첫 배치(defaultTiles), 렌더 전 준비(prepare) / 뒤 정리(release).
 */
export function registerVideoStates(studio, defs, hooks = {}) {
  STATE_REG.set(studio, defs);
  HOOK_REG.set(studio, hooks);
}
const hookOf = (name) => HOOK_REG.get(studio)?.[name] || null;

// ==========================================================================
// Progress badge (shared with the Manager's video export) / 진행률 배지 (매니저 동영상과 공용)
// ==========================================================================

let badge = null;

/**
 * Show / update the floating progress badge. frac 0…1 (shown as a whole %). / 떠 있는 진행률 배지
 * @param {{ label?: string, frac: number, text?: string, onStop?: Function, onShow?: Function, icon?: string }} p
 */
export function showVideoProgress({ label = t('svid.title'), frac = 0, text = '', onStop = null, onShow = null, icon = '🎬' }) {
  if (!badge) {
    badge = document.createElement('div');
    badge.className = 'fx-vid-badge';
    badge.setAttribute('role', 'status');
    badge.setAttribute('aria-live', 'polite');
    badge.innerHTML = '<div class="fx-vid-badge-row"><b data-b="pct"></b><span data-b="text"></span><button type="button" data-b="show"></button><button type="button" data-b="stop"></button></div><div class="fx-vid-badge-bar"><span></span></div>';
    badge.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-b]');
      if (b?.dataset.b === 'stop') badge._onStop?.();
      if (b?.dataset.b === 'show') badge._onShow?.();
    });
    document.body.appendChild(badge);
  }
  const pct = Math.floor(clamp(frac, 0, 1) * 100);
  badge.querySelector('[data-b="pct"]').textContent = `${icon} ${label} ${pct}%`;
  badge.querySelector('[data-b="text"]').textContent = text;
  badge.querySelector('.fx-vid-badge-bar span').style.width = `${pct}%`;
  const stop = badge.querySelector('[data-b="stop"]');
  stop.textContent = `■ ${t('svid.stop')}`;
  stop.hidden = !onStop;
  const show = badge.querySelector('[data-b="show"]');
  show.textContent = t('svid.show');
  show.hidden = !onShow;
  badge._onStop = onStop;
  badge._onShow = onShow;
}

/** Remove the badge (after a short moment showing 100 %). / 배지 제거 */
export function hideVideoProgress(delayMs = 0) {
  const b = badge;
  if (!b) return;
  badge = null;
  if (delayMs > 0) setTimeout(() => b.remove(), delayMs);
  else b.remove();
}

// ==========================================================================
// Options (kept across reloads in localStorage — ui/persist-opts.js; per studio for monitors / layout) / 옵션 (새로고침 후에도 유지)
// ==========================================================================

const opts = {
  size: '1080p',
  fps: 30,
  format: null,
  length: 'play',
  fixedSec: 10,
  start: 'cue',
  audio: true,
  theme: 'dark',
  bgColor: '#1e293b', // the 'custom' theme's colour / 직접 고른 배경색
  gap: 0,
  res: 'match', // monitor resolution: 'match' (drawn again at the video's pixel size) | 'screen' / 모니터 해상도
  ov: { names: true, title: true, time: true, border: false },
  ovPos: { title: 'band-top', time: 'br' }, // where title / time code sit (band-top|band-bottom|tl|tc|tr|bl|bc|br) / 제목·타임코드 위치
  mode: null, // 'render' (offline, frame-exact; default where WebCodecs exists) | 'live' (real-time recording) / 렌더 방식
};
const perStudio = new Map(); // studio → { tiles: [{ key, x, y, w, h, stretch, fill, zoom, panX, panY, rot }], preset, spans }
/**
 * Time ranges per monitor key: { key: [[from, to|null], …] } in seconds of the time code; no entry = the whole
 * video. Kept apart from the tiles so a layout preset or a ticked monitor does not lose them.
 * 모니터별 시간 구간 (타임코드 초, to=null → 끝까지). 타일과 따로 보관 — 프리셋을 바꿔도 남음
 */
const OVERLAP_MODES = ['fade', 'first', 'last'];
function cleanOverlap(raw) {
  const out = {};
  for (const [k, v] of Object.entries(raw && typeof raw === 'object' ? raw : {})) if (OVERLAP_MODES.includes(v)) out[k] = v;
  return out;
}
function cleanSpans(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [k, list] of Object.entries(raw)) {
    if (!Array.isArray(list)) continue;
    const ok = list.filter((r) => Array.isArray(r) && Number.isFinite(r[0]) && (r[1] === null || Number.isFinite(r[1]))).map((r) => [Math.max(0, r[0]), r[1] === null ? null : Math.max(0, r[1]), typeof r[2] === 'string' ? r[2] : null]);
    if (ok.length) out[k] = ok;
  }
  return out;
}
/**
 * "Take turns": the listed monitors show one after another, `sec` each, in order, repeating; `fade` s cross-fade at
 * each change; place = 'frame' (each fills the frame) | 'first' (in the first one's tile) | 'own' (each in its own
 * tile); from = time code of the first turn (null = the video's start). items = [[key, view|null], …]; a monitor may
 * be listed more than once (1, 3, 1, 2, 4), each entry is one turn. 'frame' is the shared box: box = {x, y, w, h} in
 * fractions of the frame (default the whole frame), moved / resized in the preview. "Same size" off = place 'own';
 * shared = the box place to go back to when it is turned on again ('frame' | 'first').
 * 번갈아 보이기: 목록의 모니터가 sec초씩 순서대로 반복; fade = 전환 페이드; place = 자리; from = 첫 차례 타임코드;
 * 'frame' = 공유 상자 (box, 미리보기에서 옮기고 크기 조절); "크기 맞춤" 끔 = 'own', shared = 다시 켤 때의 자리
 */
const CYCLE_PLACES = ['frame', 'first', 'own'];
const CYCLE_SHARED = ['frame', 'first'];
const FULL_BOX = { x: 0, y: 0, w: 1, h: 1 };
/** The shared box, clamped into the frame (at least 4 % a side). / 공유 상자 (프레임 안으로) */
function cleanBox(b) {
  if (!b || typeof b !== 'object' || !['x', 'y', 'w', 'h'].every((k) => Number.isFinite(b[k]))) return { ...FULL_BOX };
  const w = clamp(b.w, 0.04, 1); const h = clamp(b.h, 0.04, 1);
  return { x: clamp(b.x, 0, 1 - w), y: clamp(b.y, 0, 1 - h), w, h };
}
const isFullBox = (b) => b.x <= 0.001 && b.y <= 0.001 && b.w >= 0.999 && b.h >= 0.999;
function cleanCycle(raw) {
  const c = raw && typeof raw === 'object' ? raw : {};
  const num = (v, d, lo, hi) => (Number.isFinite(v) ? clamp(v, lo, hi) : d);
  return {
    on: !!c.on,
    sec: num(c.sec, 5, 0.1, 3600),
    fade: num(c.fade, 0.5, 0, 600),
    place: CYCLE_PLACES.includes(c.place) ? c.place : 'frame',
    from: Number.isFinite(c.from) ? Math.max(0, c.from) : null,
    box: cleanBox(c.box),
    shared: CYCLE_SHARED.includes(c.shared) ? c.shared : 'frame',
    items: Array.isArray(c.items) ? c.items.filter((x) => Array.isArray(x) && typeof x[0] === 'string').map((x) => [x[0], typeof x[1] === 'string' ? x[1] : null]) : [],
  };
}
const lastVideoState = new Map(); // `${studio}:${id}` → value chosen in the dialog / 대화상자에서 고른 값
// Restore the last settings (options, layouts, chosen view states) / 지난 설정 복원
{
  const raw = restoreOpts('studioVideo', opts);
  for (const [sid, L] of Object.entries(raw?.layouts || {})) {
    if (!L || typeof L !== 'object') continue;
    const tilesOk = Array.isArray(L.tiles) && L.tiles.every((x) => x && typeof x.key === 'string' && ['x', 'y', 'w', 'h'].every((k) => Number.isFinite(x[k])));
    perStudio.set(sid, { tiles: tilesOk && L.tiles.length ? L.tiles.map((x) => ({ ...{ stretch: 0, fill: 0, zoom: 1, panX: 0, panY: 0, rot: 0 }, ...x })) : null, preset: typeof L.preset === 'string' ? L.preset : 'grid', auto: !!L.auto, spans: cleanSpans(L.spans), overlap: cleanOverlap(L.overlap), cycle: cleanCycle(L.cycle) });
  }
  for (const [k, v] of Object.entries(raw?.states || {})) if (['string', 'number', 'boolean'].includes(typeof v)) lastVideoState.set(k, v);
}
const saveOpts = persistOpts('studioVideo', () => ({
  ...opts,
  layouts: Object.fromEntries([...perStudio].filter(([, L]) => L.tiles && !L.auto).map(([sid, L]) => [sid, { tiles: L.tiles, preset: L.preset, auto: false, spans: L.spans || {}, overlap: L.overlap || {}, cycle: L.cycle || cleanCycle(null) }])),
  states: Object.fromEntries(lastVideoState),
}));
// fit of a tile: stretch 0…1 (proportions kept ↔ tile's shape), fill 0…1 (whole ↔ filled), zoom ≥ 1, pan −1…1,
// rot = rotation of the monitor in degrees (−180…180, clockwise)
// 타일 맞춤: stretch 0…1 (비율 유지↔타일 모양), fill 0…1 (전체↔꽉), zoom ≥ 1, pan −1…1, rot = 회전 각도 (시계 방향)
const FIT_KEYS = ['stretch', 'fill', 'zoom', 'panX', 'panY', 'rot'];
const FIT_DEFAULT = { stretch: 0, fill: 0, zoom: 1, panX: 0, panY: 0, rot: 0 };
/** Degrees → (−180, 180]. / 각도를 (−180, 180]로 */
const wrapDeg = (d) => { let v = ((Number(d) || 0) % 360 + 360) % 360; if (v > 180) v -= 360; return Math.round(v * 10) / 10; };
const CORNERS = ['tl', 'tc', 'tr', 'bl', 'bc', 'br'];
const OV_POS = { title: ['band-top', 'band-bottom', ...CORNERS], time: CORNERS };
const fitOf = (tl) => Object.fromEntries(FIT_KEYS.map((k) => [k, tl?.[k] ?? FIT_DEFAULT[k]]));

let dlg = null;
let studio = null;
let monitors = []; // [{ key, name, canvas }]
let lastScan = 0;
let selKey = null;
let selMore = new Set(); // more selected tiles (Shift-click), moved and edited with selKey's / Shift-클릭으로 더 고른 타일
const isSel = (key) => key === selKey || selMore.has(key);
/** The selected tiles, the main one (selKey) last so the controls end on its values. / 선택한 타일 (주 타일이 마지막) */
function selTiles() {
  const list = tiles();
  const main = list.find((x) => x.key === selKey);
  return main ? [...list.filter((x) => x.key !== selKey && selMore.has(x.key)), main] : [];
}
let drag = null;
let zoomPick = false; // "Pick zoom area" armed: the next drag in a tile draws the area / 확대 영역 고르기 대기
let raf = null;
let job = null;
let dlgHooks = null; // the studio hooks of the open dialog (renderNow …) / 열린 창의 훅
let savedStates = null; // [{ def, value }] to put back / 복원용
let previewSec = null; // "Preview at" time of the ranges (null = the preview shows every tile as on screen) / 미리보기 시각
let spansOpen = false; // the "Time per monitor" box is folded unless opened / 모니터별 시간 칸은 평소 접힘

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const sizeOf = () => videoSizeOf(opts.size);
const layoutOf = () => { if (!perStudio.has(studio)) perStudio.set(studio, { tiles: null, preset: 'grid', spans: {} }); const L = perStudio.get(studio); if (!L.spans) L.spans = {}; if (!L.overlap) L.overlap = {}; if (!L.cycle) L.cycle = cleanCycle(null); return L; };
const cycleOf = () => layoutOf().cycle;
/** Time code where the video starts (the cue, or 0). / 동영상이 시작하는 타임코드 */
const videoStartSec = () => (masterMode() || hookOf('noCue') || opts.start === 'zero' ? 0 : Math.max(0, Number(appState.transport.cueSec) || 0));
/**
 * The turns at sec: { c, items, keys, act: [{ key, opt, alpha }] } (act[1] = the next one fading in), or null when
 * "Take turns" is off / has no ticked monitor / there is no clock (the preview shows the tiles as laid out).
 * 그 시각의 차례 (act[1] = 페이드로 나타나는 다음 것); 꺼졌거나 시계가 없으면 null
 */
function cycleAt(sec) {
  const c = cycleOf();
  if (!c.on || sec === null || !Number.isFinite(sec)) return null;
  const ticked = new Set(tiles().map((x) => x.key));
  const items = c.items.filter(([k]) => ticked.has(k));
  if (!items.length) return null;
  const iv = Math.max(0.1, c.sec);
  const n = items.length;
  const d = Math.max(0, sec - (c.from ?? videoStartSec()));
  const slot = Math.floor(d / iv);
  const i = slot % n;
  const fade = n > 1 ? Math.min(c.fade, iv) : 0;
  const local = d - slot * iv;
  const f = fade > 0 && local > iv - fade ? clamp((local - (iv - fade)) / fade, 0, 1) : 0;
  const act = [{ key: items[i][0], opt: items[i][1], alpha: c.place === 'own' ? 1 - f : 1 }];
  if (f > 0) { const nx = items[(i + 1) % n]; act.push({ key: nx[0], opt: nx[1], alpha: f }); }
  return { c, items, keys: new Set(items.map((x) => x[0])), act };
}
const overlapOf = (key) => layoutOf().overlap[key] || 'fade';
function variantDefs() {
  try { return VARIANT_REG.get(studio)?.() || []; } catch (err) { console.error('[Flexatone] video variants:', err); return []; }
}
/** The view choice of a monitor (its canvas registered a VariantDef), or null. / 모니터의 보기 선택 */
const variantOf = (key) => { const cv = canvasOf(key); return cv ? variantDefs().find((d) => d.canvas === cv) || null : null; };
/**
 * What a tile shows at sec: [{ opt, alpha }] in drawing order ([] = nothing; opt null = as on screen). Ranges that
 * overlap: 'first' / 'last' = the earlier / later starting one alone; 'fade' = each later one over the ones before,
 * its alpha rising over the overlap (rising then falling when it ends inside an earlier one).
 * 그 시각의 타일 층: 겹침 = 앞/뒤 우선 또는 페이드 (뒤 구간이 겹침 동안 나타남; 앞 구간 안이면 나타났다 사라짐)
 */
function layersAt(key, sec) {
  const list = spansOf(key);
  if (!list.length || sec === null || !Number.isFinite(sec)) return [{ opt: null, alpha: 1 }];
  const act = list.map((r, i) => ({ a: r[0], b: r[1] ?? Infinity, opt: r[2] ?? null, i })).filter((s) => sec >= s.a && sec < s.b);
  if (!act.length) return [];
  act.sort((x, y) => x.a - y.a || x.i - y.i);
  const mode = overlapOf(key);
  if (act.length === 1 || mode === 'first') return [{ opt: act[0].opt, alpha: 1 }];
  if (mode === 'last') return [{ opt: act[act.length - 1].opt, alpha: 1 }];
  const out = [{ opt: act[0].opt, alpha: 1 }];
  for (let j = 1; j < act.length; j++) {
    const s = act[j];
    const prevEnd = Math.max(...act.slice(0, j).map((p) => p.b));
    let alpha = 1;
    if (prevEnd >= s.b) { const len = s.b - s.a; if (Number.isFinite(len) && len > 0) alpha = 1 - Math.abs((2 * (sec - s.a)) / len - 1); } // inside: in and out / 안: 나타났다 사라짐
    else { const len = prevEnd - s.a; if (len > 0) alpha = clamp((sec - s.a) / len, 0, 1); } // across: fades in / 걸침: 나타남
    out.push({ opt: s.opt, alpha });
  }
  return out;
}
const spansOf = (key) => layoutOf().spans[key] || [];
const fmtSpanSec = (v) => (v === null ? '' : String(Math.round(v * 100) / 100));
/** "0–5, 12–end" for the preview badge. / 미리보기 배지 글 */
const spansText = (key) => {
  const v = variantOf(key);
  const lab = (o) => (o === null || !v ? '' : ` ${v.options.find((x) => x[0] === o)?.[1] ?? o}`);
  return spansOf(key).map(([a, b, o]) => `${fmtSpanSec(a)}–${b === null ? t('svid.spansEnd') : fmtSpanSec(b)}${lab(o ?? null)}`).join(', ');
};
const studioName = (id) => { const p = StudioRegistry.get(id); return p?.name?.[appState.lang] || p?.name?.en || id; };

function supportedFormats() {
  const MR = globalThis.MediaRecorder;
  if (!MR) return [];
  const out = [];
  for (const f of FORMATS) {
    const mime = f.mimes.find((m) => { try { return MR.isTypeSupported(m); } catch { return false; } });
    if (mime) out.push({ ...f, mime });
  }
  return out;
}

// ==========================================================================
// Monitor discovery / 모니터 찾기
// ==========================================================================

function visible(cv) {
  if (!cv.isConnected || !cv.width || !cv.height) return false;
  const r = cv.getBoundingClientRect();
  if (r.width < 60 || r.height < 30) return false;
  return !!(cv.offsetParent || getComputedStyle(cv).position === 'fixed');
}

const ID_NAMES = { mainCanvas: 'svid.mon.main', gainCanvas: 'svid.mon.gain' };

function monitorName(cv, rack) {
  const vn = cv.dataset.videoName || ID_NAMES[cv.id];
  if (vn) return t(vn);
  const help = cv.dataset.help || cv.closest('[data-help]')?.dataset.help;
  const h = help && getHelp(help);
  if (h?.title) return h.title;
  const head = rack?.querySelector('h2, h3, .uppercase');
  const txt = head?.textContent?.trim();
  return txt ? txt.slice(0, 40) : (cv.id || 'Monitor');
}

/** Canvases of the studio on screen, with a stable key and a name. / 화면의 스튜디오 캔버스 */
function scanMonitors(force = false) {
  const now = performance.now();
  if (!force && now - lastScan < 400) return monitors;
  lastScan = now;
  const all = [...document.querySelectorAll('canvas')].filter((cv) => !cv.closest('header, #managerPanel, .mgr-vid-backdrop, .fx-vid-backdrop, .fx-vid-badge, [role="dialog"], .fx-nowf-win') && visible(cv));
  const counts = new Map();
  const out = [];
  for (const cv of all) {
    const rack = cv.closest('[data-rack]');
    const base = `${rack?.dataset.rack || cv.id || 'canvas'}|${cv.dataset.videoName || cv.dataset.help || ''}`;
    const n = (counts.get(base) || 0) + 1;
    counts.set(base, n);
    out.push({ key: `${base}#${n}`, name: monitorName(cv, rack), canvas: cv, area: cv.width * cv.height, monitor: !!cv.closest('[data-window="1"], [data-monitor]') });
  }
  // "Now sounding" (ui/now-formula.js): not on screen, always offered where the studio feeds it (off until
  // ticked); its canvas is redrawn for each frame in drawFrame / 지금 지나가는 함수: 화면 밖 캔버스, 항상 목록에 (기본 해제)
  if (hasNowSounding(studio)) out.push({ key: NOWF_KEY, name: t('nowf.title'), canvas: nowSoundingCanvas(studio), area: 0, monitor: false, extra: true });
  // same names → numbered / 같은 이름은 번호
  const byName = new Map();
  for (const m of out) byName.set(m.name, (byName.get(m.name) || 0) + 1);
  const seen = new Map();
  for (const m of out) if (byName.get(m.name) > 1) { const k = (seen.get(m.name) || 0) + 1; seen.set(m.name, k); m.name = `${m.name} ${k}`; }
  monitors = out;
  return out;
}

const NOWF_KEY = 'nowf|now-sounding#1';
const canvasOf = (key) => monitors.find((m) => m.key === key)?.canvas || null;

/** The "Now sounding" canvas drawn for the time shown, filling a tile of w × h frame px (font × k); the rows
 * wrap to the tile width and the font shrinks when they would not fit — nothing is cut. / 타일을 채워 그림 (줄바꿈) */
function nowCanvasFor(w, h, k) {
  return nowSoundingCanvas(studio, { w, h, k, top: opts.ov.names ? 24 * k : 0 }); // under the monitor name / 모니터 이름 아래
}

// ==========================================================================
// Layout / 레이아웃
// ==========================================================================

function presetTiles(keys, preset) {
  const n = keys.length;
  if (!n) return [];
  const tile = (key, x, y, w, h) => ({ key, x, y, w, h, ...FIT_DEFAULT });
  if (preset === 'rows') return keys.map((k, i) => tile(k, 0, i / n, 1, 1 / n));
  if (preset === 'cols') return keys.map((k, i) => tile(k, i / n, 0, 1 / n, 1));
  if (preset === 'focus' && n > 1) {
    const rest = keys.slice(1);
    const { w, h } = sizeOf();
    if (w >= h) return [tile(keys[0], 0, 0, 0.7, 1), ...rest.map((k, i) => tile(k, 0.7, i / rest.length, 0.3, 1 / rest.length))];
    return [tile(keys[0], 0, 0, 1, 0.7), ...rest.map((k, i) => tile(k, i / rest.length, 0.7, 1 / rest.length, 0.3))];
  }
  const { w, h } = sizeOf();
  let cols = Math.ceil(Math.sqrt(n * (w / h) / 1.6));
  cols = clamp(cols, 1, n);
  const rows = Math.ceil(n / cols);
  return keys.map((k, i) => tile(k, (i % cols) / cols, Math.floor(i / cols) / rows, 1 / cols, 1 / rows));
}

/** Tiles of the studio; first open: the monitors (largest first) in a grid. / 타일 (처음엔 모니터 격자) */
function tiles() {
  const L = layoutOf();
  if (!L.tiles) {
    const list = scanMonitors(true);
    // the studio's own first layout (Space: 3-D perspective left, top / front / side on the right) / 스튜디오의 첫 배치
    let own = null;
    try { own = hookOf('defaultTiles')?.(list) || null; } catch (err) { console.error('[Flexatone] video layout:', err); }
    if (own?.keys?.length) { // { preset, keys }: a layout preset over these monitors, in this order / 프리셋 + 순서
      L.tiles = presetTiles(own.keys, own.preset || 'grid');
      L.preset = own.preset || 'grid';
      L.auto = true;
      return L.tiles;
    }
    // the largest canvas is the main monitor (as in ui/rack-layout.js), then the other monitors / 가장 큰 캔버스 = 주 모니터
    const bySize = list.slice().sort((a, b) => b.area - a.area);
    const keys = bySize.filter((m, i) => i === 0 || m.monitor).map((m) => m.key);
    L.tiles = presetTiles(keys.slice(0, 4), keys.length > 1 ? 'focus' : 'grid');
    L.preset = keys.length > 1 ? 'focus' : 'grid';
    L.auto = true;
  }
  return L.tiles;
}

function applyPreset(preset) {
  const L = layoutOf();
  const keys = tiles().map((x) => x.key);
  const fits = new Map(tiles().map((x) => [x.key, fitOf(x)]));
  L.tiles = presetTiles(keys, preset).map((x) => ({ ...x, ...(fits.get(x.key) || {}) }));
  L.preset = preset;
  L.auto = false;
}

function toggleMonitor(key, on) {
  const L = layoutOf();
  const keys = tiles().map((x) => x.key).filter((k) => k !== key);
  if (on) keys.push(key);
  const fits = new Map(tiles().map((x) => [x.key, fitOf(x)]));
  L.tiles = presetTiles(keys, L.preset && L.preset !== 'custom' ? L.preset : 'grid').map((x) => ({ ...x, ...(fits.get(x.key) || {}) }));
  L.auto = false;
  if (!on && selKey === key) selKey = null;
  if (!on) selMore.delete(key);
}

// ---- layout presets: layouts saved under a name (this browser, like the dialog's other settings) / 레이아웃 프리셋
// [{ id, name, studio, gap, L: { tiles, preset, spans, overlap, cycle } }] — picked in the bar at the bottom of the
// dialog (the Presets button next to ↶ ↷). A preset of another studio gives only its tile places, in order.
// 이름으로 저장한 레이아웃 (이 브라우저 설정). 창 아래쪽 줄에서 고름. 다른 스튜디오의 프리셋은 타일 자리만 순서대로 적용.
const LP_KEY = 'flexatone.render.studioVideoLayouts';
// The presets also live in a file of the project folder, user-presets/video-layouts.json (not committed: .gitignore),
// so every browser and port of this folder shows the same ones. The dev server (.claude/devserver.py) takes the PUT;
// on a host that cannot write (a plain static server) they stay in this browser until a write goes through.
// 프리셋은 프로젝트 폴더의 user-presets/video-layouts.json에도 저장 (커밋 안 함) — 이 폴더의 모든 브라우저·포트가 같은 프리셋을 봄.
// 쓰기를 못 하는 서버에서는 이 브라우저에 남겨 두었다가 쓸 수 있을 때 파일로 보냄.
const LP_FILE = 'user-presets/video-layouts.json';
const LP_DIRTY_KEY = 'flexatone.render.studioVideoLayouts.unsent';
let lpOpen = false;
let layoutPresets = [];
function lpClean(raw) {
  const out = [];
  for (const p of Array.isArray(raw) ? raw : []) {
    const tl = p?.L?.tiles;
    if (!p || typeof p.name !== 'string' || typeof p.studio !== 'string' || !Array.isArray(tl) || !tl.length) continue;
    if (!tl.every((x) => x && typeof x.key === 'string' && ['x', 'y', 'w', 'h'].every((k) => Number.isFinite(x[k])))) continue;
    out.push({
      id: typeof p.id === 'string' ? p.id : `lp${out.length}`,
      name: p.name,
      studio: p.studio,
      gap: Number.isFinite(p.gap) ? clamp(p.gap, 0, 60) : 0,
      L: { tiles: tl.map((x) => ({ ...FIT_DEFAULT, ...x })), preset: typeof p.L.preset === 'string' ? p.L.preset : 'custom', spans: cleanSpans(p.L.spans), overlap: cleanOverlap(p.L.overlap), cycle: cleanCycle(p.L.cycle) },
    });
  }
  return out;
}
try { layoutPresets = lpClean(JSON.parse(globalThis.localStorage?.getItem(LP_KEY) || '[]')); } catch { layoutPresets = []; }
const lpUnsent = () => { try { return globalThis.localStorage?.getItem(LP_DIRTY_KEY) === '1'; } catch { return false; } };
function lpLocal(unsent) {
  try {
    globalThis.localStorage?.setItem(LP_KEY, JSON.stringify(layoutPresets));
    if (unsent) globalThis.localStorage?.setItem(LP_DIRTY_KEY, '1'); else globalThis.localStorage?.removeItem(LP_DIRTY_KEY);
  } catch { /* session only */ }
}
/** Write the presets to the project folder; false when the host cannot write. / 프로젝트 폴더에 쓰기 */
async function lpPutFile() {
  try {
    const body = JSON.stringify({ format: 'flexatone-video-layouts', version: 1, presets: layoutPresets }, null, 1);
    const r = await fetch(LP_FILE, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body });
    if (!r.ok) return false;
    lpLocal(false);
    return true;
  } catch { return false; }
}
function lpStore() {
  lpLocal(true);
  lpPutFile();
}
/**
 * Read the folder's presets (each time the dialog opens). The file is the truth; presets of this browser that never
 * reached it (first run, or saved while the host could not write) are sent instead.
 * 폴더의 프리셋 읽기 (창을 열 때마다). 파일이 기준; 아직 파일에 못 간 이 브라우저의 프리셋은 파일로 보냄.
 */
async function lpLoadFile() {
  let file = null;
  try {
    const r = await fetch(LP_FILE, { cache: 'no-store' });
    if (r.ok) { const o = await r.json(); file = lpClean(Array.isArray(o) ? o : o?.presets); }
    else if (r.status !== 404) return;
  } catch { return; }
  if (file && !lpUnsent()) { layoutPresets = file; lpLocal(false); }
  else if (file) { // unsent presets of this browser join the folder's (same id: this browser's) / 못 보낸 것을 합침
    const ids = new Set(layoutPresets.map((p) => p.id));
    layoutPresets = [...file.filter((p) => !ids.has(p.id)), ...layoutPresets];
    lpLocal(true);
    await lpPutFile();
  } else if (layoutPresets.length) await lpPutFile();
  if (dlg) renderLpBar();
}
const lpTilesJson = (list) => JSON.stringify((list || []).map((x) => ({ key: x.key, x: x.x, y: x.y, w: x.w, h: x.h, ...fitOf(x) })));
/** Is this preset the layout on the frame now? / 지금 레이아웃과 같은 프리셋인가 */
const lpIsCurrent = (p) => p.studio === studio && p.gap === opts.gap && lpTilesJson(p.L.tiles) === lpTilesJson(layoutOf().tiles);

/** Save the layout on the frame under `name` (the same name in this studio is replaced). / 지금 레이아웃을 이름으로 저장 */
function lpSaveCurrent(name, hooks, opts2) {
  const L = layoutOf();
  if (!tiles().length) { hooks?.showToast?.(t('svid.noMonitor'), 'error'); return; }
  const mine = layoutPresets.filter((p) => p.studio === studio);
  let nm = String(name || '').trim().slice(0, 60);
  if (!nm) { let n = mine.length + 1; while (mine.some((p) => p.name === t('svid.lp.auto', n))) n++; nm = t('svid.lp.auto', n); }
  const data = JSON.parse(JSON.stringify({ tiles: L.tiles, preset: L.preset || 'custom', spans: L.spans || {}, overlap: L.overlap || {}, cycle: L.cycle || cleanCycle(null) }));
  const old = mine.find((p) => p.name === nm);
  if (old && !opts2?.noAsk && !globalThis.confirm?.(t('svid.lp.overAsk', nm))) return;
  if (old) { old.L = data; old.gap = opts.gap; } else layoutPresets.push({ id: `lp${Date.now().toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`, name: nm, studio, gap: opts.gap, L: data });
  lpStore();
  hooks?.showToast?.(t(old ? 'svid.lp.replaced' : 'svid.lp.saved', nm));
}

/** Put a saved layout on the frame (one undo step of the dialog). / 저장한 레이아웃 적용 (창의 실행 취소 한 단계) */
function lpApply(id) {
  const p = layoutPresets.find((x) => x.id === id);
  if (!p || job) return;
  const L = layoutOf();
  const d = JSON.parse(JSON.stringify(p.L));
  if (p.studio === studio) {
    Object.assign(L, { tiles: d.tiles, preset: d.preset, spans: d.spans, overlap: d.overlap, cycle: d.cycle });
  } else {
    // another studio's monitors have other keys: its tile places go to this studio's monitors, in order / 자리만 순서대로
    const keys = tiles().map((x) => x.key);
    for (const m of scanMonitors(true)) if (!keys.includes(m.key)) keys.push(m.key);
    L.tiles = d.tiles.slice(0, keys.length).map((x, i) => ({ ...x, key: keys[i] }));
    L.preset = 'custom';
  }
  L.auto = false;
  opts.gap = p.gap;
  selKey = null;
  selMore.clear();
  drag = null;
}

/** Overwrite a preset of this studio with the layout on the frame now (name kept). / 프리셋 덮어쓰기 (이름 유지) */
function lpOverwrite(id, hooks) {
  const p = layoutPresets.find((x) => x.id === id);
  if (!p || p.studio !== studio || job) return;
  if (!globalThis.confirm?.(t('svid.lp.overAsk', p.name))) return;
  lpSaveCurrent(p.name, hooks, { noAsk: true });
}

function lpDelete(id) {
  const p = layoutPresets.find((x) => x.id === id);
  if (!p || !globalThis.confirm?.(t('svid.lp.delAsk', p.name))) return;
  layoutPresets = layoutPresets.filter((x) => x.id !== id);
  lpStore();
}

/** The preset bar at the bottom of the dialog. / 창 아래쪽 프리셋 줄 */
function renderLpBar() {
  const bar = dlg?.querySelector('#svidLp');
  const btn = dlg?.querySelector('[data-v="presets"]');
  if (btn) { btn.classList.toggle('on', lpOpen); btn.setAttribute('aria-expanded', lpOpen ? 'true' : 'false'); }
  if (!bar) return;
  bar.hidden = !lpOpen;
  if (!lpOpen) return;
  const typed = bar.querySelector('[data-lpname]');
  const keep = typed ? typed.value : '';
  const hadFocus = typed && document.activeElement === typed;
  const chip = (p, other) => `<span class="fx-svid-lp-chip"><button class="mgr-btn tiny ${!other && lpIsCurrent(p) ? 'on' : ''}" data-lp="${esc(p.id)}" title="${esc(other ? t('svid.lp.applyOther', p.name, studioName(p.studio)) : t('svid.lp.apply', p.name))}">${esc(p.name)}${other ? ` <span class="mgr-muted">· ${esc(studioName(p.studio))}</span>` : ''}</button>${other ? '' : `<button class="mgr-btn tiny" data-lpover="${esc(p.id)}" title="${esc(t('svid.lp.over', p.name))}" aria-label="${esc(t('svid.lp.over', p.name))}">⤓</button>`}<button class="mgr-btn tiny" data-lpdel="${esc(p.id)}" title="${esc(t('svid.lp.del', p.name))}" aria-label="${esc(t('svid.lp.del', p.name))}">×</button></span>`;
  const mine = layoutPresets.filter((p) => p.studio === studio);
  const rest = layoutPresets.filter((p) => p.studio !== studio);
  bar.innerHTML = `<b>${esc(t('svid.lp.title'))}</b>
    ${mine.length ? mine.map((p) => chip(p, false)).join('') : `<span class="mgr-muted">${esc(t('svid.lp.none'))}</span>`}
    ${rest.length ? `<span class="mgr-muted fx-svid-lp-sep">${esc(t('svid.lp.other'))}</span>${rest.map((p) => chip(p, true)).join('')}` : ''}
    <span style="flex:1"></span>
    <input type="text" data-lpname="1" maxlength="60" placeholder="${esc(t('svid.lp.name'))}" value="${esc(keep)}">
    <button class="mgr-btn tiny" data-v="lpSave">${esc(t('svid.lp.save'))}</button>`;
  if (hadFocus) bar.querySelector('[data-lpname]')?.focus();
}

// ==========================================================================
// Frame / 프레임
// ==========================================================================

/**
 * Where the monitor (sw × sh) lands in the tile (dx, dy, dw, dh). Stretch first bends its aspect toward the
 * tile's (0 = own proportions, 1 = the tile's shape); then the scale goes from "whole
 * monitor shows" (fill 0) to "tile filled" (fill 1, geometric so the steps feel even), times zoom; pan −1…1
 * picks the visible part (or the side it leans to when it is smaller than the tile). The tile clips.
 * 모니터가 타일에 놓일 자리. 비율 유지: 배율은 전체(fill 0)→꽉(fill 1) (기하 보간) × zoom, pan으로 보일 부분 선택.
 */
/** Monitor width after stretching: its aspect moves (geometrically) toward the tile's. / 늘인 뒤 모니터 너비 */
function stretchedW(sw, sh, dw, dh, stretch) {
  return sh * (sw / sh) * ((dw / dh) / (sw / sh)) ** clamp(stretch, 0, 1);
}

/**
 * Fit geometry with rotation: the tile is seen from the monitor's own (turned) axes, so stretch aims at that shape
 * (90° → the tile's shape on its side); fill 0 = the turned monitor lies wholly inside the tile, fill 1 = it covers
 * the tile. At 0° this is the plain fit. / 회전 포함 맞춤: 모니터 축에서 본 타일 모양 기준, fill 0 = 회전한 모니터가
 * 타일 안에 다 들어감, fill 1 = 타일을 다 덮음.
 */
function fitGeom(sw, sh, dw, dh, tl) {
  const f = fitOf(tl);
  const a = (wrapDeg(f.rot) * Math.PI) / 180;
  const c = Math.abs(Math.cos(a)); const s = Math.abs(Math.sin(a));
  const tw = dw * c + dh * s; const th = dw * s + dh * c; // the tile in the monitor's axes / 모니터 축에서 본 타일
  const ew = stretchedW(sw, sh, tw, th, f.stretch); // stretch 1 → the tile's shape / 늘이기 100 % = 타일 모양
  const lo = Math.max(1e-9, Math.min(dw / (ew * c + sh * s), dh / (ew * s + sh * c)));
  const hi = Math.max(lo, tw / ew, th / sh);
  return { f, a, c, s, ew, lo, hi };
}

/**
 * Where the monitor lands: dx/dy/dw/dh = its rectangle before turning (centred on cx, cy), a = the angle (rad),
 * bw/bh = the box of the turned monitor. / 모니터 자리: 회전 전 사각형, 각도, 회전 후 외접 상자
 */
function fitRect(sw, sh, dx, dy, dw, dh, tl) {
  const G = fitGeom(sw, sh, dw, dh, tl);
  const { f, c, s: sn, ew, lo, hi } = G;
  const s = lo * (hi / lo) ** clamp(f.fill, 0, 1) * clamp(f.zoom, 1, 8);
  const w = ew * s;
  const h = sh * s;
  const bw = w * c + h * sn; const bh = w * sn + h * c;
  const cx = dx + dw / 2 + ((dw - bw) * clamp(f.panX, -1, 1)) / 2;
  const cy = dy + dh / 2 + ((dh - bh) * clamp(f.panY, -1, 1)) / 2;
  return { dx: cx - w / 2, dy: cy - h / 2, dw: w, dh: h, cx, cy, bw, bh, a: G.a };
}

const tileBox = (tl, W, H, gap) => {
  const g = gap / 2;
  return { x: tl.x * W + g, y: tl.y * H + g, w: Math.max(4, tl.w * W - gap), h: Math.max(4, tl.h * H - gap) };
};

function fmtTime(s) {
  const m = Math.floor(s / 60);
  return `${m}:${(s - m * 60).toFixed(2).padStart(5, '0')}`;
}

/** Title band heights (top / bottom) and tile gap of a W × H frame (as drawFrame lays it out). / 제목 띠 높이, 타일 간격 */
function frameGeom(W, H) {
  const k = Math.max(1, Math.min(W, H) / 540);
  const band = opts.ov.title ? Math.round(34 * k) : 0;
  const pos = opts.ovPos.title;
  return { k, gap: opts.gap * k, top: pos === 'band-top' ? band : 0, bot: pos === 'band-bottom' ? band : 0 };
}

/** A label box at a corner position, stacked inward when two share it. / 모서리 위치의 글상자 (같은 자리면 안쪽으로 쌓음) */
function placeLabel(pos, w, h, W, H, k, used) {
  const m = 8 * k;
  const x = pos[1] === 'l' ? m : pos[1] === 'r' ? W - m - w : (W - w) / 2;
  const off = used[pos] || 0;
  used[pos] = off + h + 4 * k;
  const y = pos[0] === 't' ? m + off : H - m - h - off;
  return { x, y };
}

/** Title and time code on the frame. / 제목·타임코드 그리기 */
function drawLabels(ctx, W, H, k, th, g, timeSec) {
  const used = {};
  if (opts.ov.title) {
    const file = getProjectFileName();
    const s = `Flexatone · ${studioName(studio)}${file ? ` · ${file}` : ''}`;
    ctx.font = `600 ${Math.round(16 * k)}px ui-sans-serif, system-ui, sans-serif`;
    ctx.textBaseline = 'middle';
    const pos = opts.ovPos.title;
    if (pos === 'band-top' || pos === 'band-bottom') {
      ctx.fillStyle = th.text;
      ctx.fillText(s, 12 * k, pos === 'band-top' ? g.top / 2 : H - g.bot / 2);
    } else {
      const tw = ctx.measureText(s).width;
      const bw = tw + 16 * k; const bh = 26 * k;
      const p = placeLabel(pos, bw, bh, W, H, k, used);
      ctx.fillStyle = 'rgba(11,13,17,.7)';
      ctx.fillRect(p.x, p.y, bw, bh);
      ctx.fillStyle = '#e5e7eb';
      ctx.fillText(s, p.x + 8 * k, p.y + bh / 2);
    }
    ctx.textBaseline = 'alphabetic';
  }
  if (opts.ov.time) {
    const sec = timeSec ?? Math.max(0, Number(appState.transport.playheadSec) >= 0 ? Number(appState.transport.playheadSec) : Number(appState.transport.cueSec) || 0);
    const s = fmtTime(sec);
    ctx.font = `600 ${Math.round(14 * k)}px ui-monospace, Menlo, monospace`;
    const tw = ctx.measureText(s).width;
    const bw = tw + 14 * k; const bh = 22 * k;
    const p = placeLabel(opts.ovPos.time, bw, bh, W, H, k, used);
    ctx.fillStyle = 'rgba(11,13,17,.75)';
    ctx.fillRect(p.x, p.y, bw, bh);
    ctx.fillStyle = '#fbbf24';
    ctx.fillText(s, p.x + 7 * k, p.y + 16 * k);
  }
}

/** Box of a tile in frame px. / 타일 상자 (프레임 픽셀) */
function tileBoxIn(tl, W, H) {
  const g = frameGeom(W, H);
  const b = tileBox(tl, W, H - g.top - g.bot, g.gap);
  b.y += g.top;
  return b;
}

/** Pointer → frame px. / 포인터 → 프레임 픽셀 */
function framePx(e, cv) {
  const r = cv.getBoundingClientRect();
  const { w, h } = sizeOf();
  return { x: ((e.clientX - r.left) / r.width) * w, y: ((e.clientY - r.top) / r.height) * h };
}

/**
 * Zoom so that the area (frame px, inside the tile) fills the tile as far as its proportions allow, centred
 * where it can be. Works on what the tile shows now, so areas can be picked again and again.
 * 고른 영역(프레임 픽셀)이 타일을 채우도록 확대·이동. 지금 보이는 화면 기준이라 거듭 고를 수 있음.
 */
function zoomToArea(tl, ax0, ay0, ax1, ay1) {
  const cv = canvasOf(tl.key);
  if (!cv || !cv.width || !cv.height) return false;
  const { w: W, h: H } = sizeOf();
  const b = tileBoxIn(tl, W, H);
  const x0 = clamp(Math.min(ax0, ax1), b.x, b.x + b.w); const x1 = clamp(Math.max(ax0, ax1), b.x, b.x + b.w);
  const y0 = clamp(Math.min(ay0, ay1), b.y, b.y + b.h); const y1 = clamp(Math.max(ay0, ay1), b.y, b.y + b.h);
  if (x1 - x0 < 4 || y1 - y0 < 4) return false;
  const r = fitRect(cv.width, cv.height, b.x, b.y, b.w, b.h, tl);
  const G = fitGeom(cv.width, cv.height, b.w, b.h, tl);
  // in stretched monitor units (width ew, height = the monitor's), turned back by the rotation / 늘인 모니터 단위 (회전 되돌림)
  const ew = G.ew; const mh = cv.height;
  const sc = r.dh / mh; // current scale / 지금 배율
  const cos = Math.cos(G.a); const sin = Math.sin(G.a);
  const us = []; const vs = [];
  for (const [x, y] of [[x0, y0], [x1, y0], [x0, y1], [x1, y1]]) {
    const px = x - r.cx; const py = y - r.cy;
    us.push((px * cos + py * sin) / sc + ew / 2);
    vs.push((-px * sin + py * cos) / sc + mh / 2);
  }
  const u0 = clamp(Math.min(...us), 0, ew); const u1 = clamp(Math.max(...us), 0, ew);
  const v0 = clamp(Math.min(...vs), 0, mh); const v1 = clamp(Math.max(...vs), 0, mh);
  if (u1 - u0 < 2 || v1 - v0 < 2) return false;
  const { lo, hi, c, s } = G;
  const au = u1 - u0; const av = v1 - v0;
  const want = Math.min(b.w / (au * c + av * s), b.h / (au * s + av * c)); // whole area visible / 영역 전체가 보이게
  const f = fitOf(tl);
  let base = lo * (hi / lo) ** clamp(f.fill, 0, 1);
  if (want < base) { tl.fill = hi > lo * 1.0001 ? clamp(Math.log(want / lo) / Math.log(hi / lo), 0, 1) : 0; base = lo * (hi / lo) ** tl.fill; }
  tl.zoom = clamp(want / base, 1, 8);
  const s2 = base * tl.zoom;
  const w2 = ew * s2; const h2 = mh * s2;
  const bw2 = w2 * c + h2 * s; const bh2 = w2 * s + h2 * c;
  // centre of the area at the centre of the tile: the monitor's centre goes to (tile centre − area offset)
  // 영역 중심을 타일 중심에: 모니터 중심 = 타일 중심 − (회전한) 영역 오프셋
  const ou = ((u0 + u1) / 2 - ew / 2) * s2; const ov = ((v0 + v1) / 2 - mh / 2) * s2;
  const ox = ou * cos - ov * sin; const oy = ou * sin + ov * cos;
  tl.panX = Math.abs(b.w - bw2) > 0.5 ? clamp((-2 * ox) / (b.w - bw2), -1, 1) : 0;
  tl.panY = Math.abs(b.h - bh2) > 0.5 ? clamp((-2 * oy) / (b.h - bh2), -1, 1) : 0;
  return true;
}

/** Marker of the shared box of "Take turns" (a unit's mk; not a tile). / 번갈아 보이기 공유 상자 표시 */
const CYC_BOX = { key: '@cycleBox' };
/** True when a tile is not drawn at its own place because "Take turns" shows it in a shared box. / 공유 상자로 가려진 타일 */
const hiddenByCycle = (cyc, key) => !!cyc && cyc.keys.has(key) && cyc.c.place !== 'own' && !(cyc.c.place === 'first' && key === cyc.items[0][0]);
/** Preview outline + resize corner of a box (solid = shared box, dashed = a tile showing nothing now). / 미리보기 테두리 + 모서리 */
function markBox(ctx, b, k, color, solid) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 2 * k;
  ctx.setLineDash(solid ? [] : [6 * k, 5 * k]);
  ctx.strokeRect(b.x + 1, b.y + 1, b.w - 2, b.h - 2);
  ctx.setLineDash([]);
  const hs = 14 * k;
  ctx.fillStyle = color;
  ctx.beginPath(); ctx.moveTo(b.x + b.w, b.y + b.h - hs); ctx.lineTo(b.x + b.w, b.y + b.h); ctx.lineTo(b.x + b.w - hs, b.y + b.h); ctx.closePath(); ctx.fill();
  ctx.restore();
}

/** One frame: tiles of live monitors + overlays. preview = editing marks. / 프레임 한 장 */
function drawFrame(ctx, W, H, { preview = false, timeSec = null } = {}) {
  const th = themeOf();
  const g = frameGeom(W, H);
  const { k, gap, top } = g;
  ctx.fillStyle = th.bg;
  ctx.fillRect(0, 0, W, H);
  const Hh = H - top - g.bot;
  // the clock of the time ranges = the time code (the playhead while recording live) / 구간 시계 = 타임코드
  const clock = preview ? previewSec : (timeSec ?? (Number(appState.transport.playheadSec) >= 0 ? Number(appState.transport.playheadSec) : null));
  // what is drawn where: one unit per tile, or per turn of "Take turns" (in the frame / the first one's tile / its own)
  // 그릴 단위: 타일마다, 또는 번갈아 보이기의 차례마다 (프레임 전체 / 첫 모니터 타일 / 자기 타일)
  const list = tiles();
  const cyc = cycleAt(clock);
  const ownBox = (tl) => { const b = tileBox(tl, W, Hh, gap); b.y += top; return b; };
  const units = [];
  const shared = (box, mk) => {
    const lead = cyc.act.length > 1 && cyc.act[1].alpha >= 0.5 ? 1 : 0;
    return cyc.act.map((a, j) => ({ tl: list.find((x) => x.key === a.key), box, layers: [{ opt: a.opt, alpha: a.alpha }], bg: j === 0, mk: j === 0 ? mk : null, cyc: true, named: j === lead }));
  };
  if (cyc && cyc.c.place === 'frame') units.push(...shared(ownBox(cyc.c.box), CYC_BOX));
  for (const tl of list) {
    if (cyc?.keys.has(tl.key)) {
      if (cyc.c.place === 'own') {
        const ls = cyc.act.filter((a) => a.key === tl.key).map((a) => ({ opt: a.opt, alpha: a.alpha }));
        if (ls.length) units.push({ tl, box: ownBox(tl), layers: ls, bg: true, mk: tl, cyc: true, named: true });
      } else if (cyc.c.place === 'first' && tl.key === cyc.items[0][0]) units.push(...shared(ownBox(tl), tl));
      continue;
    }
    const layers = layersAt(tl.key, clock);
    if (!layers.length) continue; // outside its time ranges: left empty / 구간 밖: 비움
    units.push({ tl, box: ownBox(tl), layers, bg: true, mk: tl, cyc: false, named: true });
  }
  for (const u of units) {
    const { tl, layers } = u;
    const b = u.box;
    if (!tl) continue;
    const vdef = u.cyc || layers.some((x) => x.opt !== null) ? variantOf(tl.key) : null;
    if (u.bg) { ctx.fillStyle = th.tile; ctx.fillRect(b.x, b.y, b.w, b.h); }
    const cv = tl.key === NOWF_KEY ? nowCanvasFor(b.w, b.h, k) : canvasOf(tl.key);
    if (cv && cv.width && cv.height) {
      const r = fitRect(cv.width, cv.height, b.x, b.y, b.w, b.h, tl);
      ctx.save();
      ctx.beginPath(); ctx.rect(b.x, b.y, b.w, b.h); ctx.clip();
      if (r.a) { ctx.translate(r.cx, r.cy); ctx.rotate(r.a); }
      // one layer per active range: the monitor is drawn in that range's view, then copied at its alpha
      // 활성 구간마다 한 층: 그 구간의 보기로 모니터를 그리고 그 알파로 복사
      for (const ly of vdef ? layers : [{ opt: null, alpha: 1 }]) {
        if (ly.alpha <= 0) continue;
        if (vdef) { try { vdef.draw(ly.opt); } catch (err) { console.error('[Flexatone] video view:', err); } }
        ctx.globalAlpha = ly.alpha;
        try {
          if (r.a) ctx.drawImage(cv, -r.dw / 2, -r.dh / 2, r.dw, r.dh); else ctx.drawImage(cv, r.dx, r.dy, r.dw, r.dh);
        } catch { /* canvas being resized */ }
      }
      ctx.globalAlpha = 1;
      ctx.restore();
    }
    if (opts.ov.border && u.bg) { ctx.strokeStyle = th.line; ctx.lineWidth = Math.max(1, k); ctx.strokeRect(b.x + 0.5, b.y + 0.5, b.w - 1, b.h - 1); }
    if (opts.ov.names && u.named) {
      let name = monitors.find((m) => m.key === tl.key)?.name || '';
      const vo = u.cyc ? layers[0].opt : null;
      if (vo !== null && vdef) name += ` · ${vdef.options.find((x) => x[0] === vo)?.[1] ?? vo}`;
      ctx.font = `${Math.round(11 * k)}px ui-monospace, Menlo, monospace`;
      const tw = ctx.measureText(name).width;
      ctx.fillStyle = 'rgba(11,13,17,.7)';
      ctx.fillRect(b.x + 4 * k, b.y + 4 * k, tw + 10 * k, 17 * k);
      ctx.fillStyle = '#d6dae1';
      ctx.fillText(name, b.x + 9 * k, b.y + 16.5 * k);
    }
    if (preview && u.mk === CYC_BOX) { markBox(ctx, b, k, '#fbbf24', true); continue; }
    if (preview && u.mk) {
      const tl = u.mk;
      const on = isSel(tl.key);
      ctx.strokeStyle = on ? '#38bdf8' : 'rgba(56,189,248,.35)';
      ctx.lineWidth = (tl.key === selKey ? 3 : on ? 2 : 1.5) * k;
      ctx.setLineDash(on ? [] : [6 * k, 5 * k]);
      ctx.strokeRect(b.x + 1, b.y + 1, b.w - 2, b.h - 2);
      ctx.setLineDash([]);
      const hs = 14 * k;
      ctx.fillStyle = on ? '#38bdf8' : 'rgba(56,189,248,.55)';
      if (spansOf(tl.key).length) { // its time ranges / 시간 구간 표시
        const s = `⏱ ${spansText(tl.key)}`;
        ctx.font = `${Math.round(11 * k)}px ui-monospace, Menlo, monospace`;
        const tw = Math.max(20 * k, Math.min(ctx.measureText(s).width, b.w - 30 * k));
        ctx.fillStyle = 'rgba(11,13,17,.78)';
        ctx.fillRect(b.x + 4 * k, b.y + b.h - 21 * k, tw + 10 * k, 17 * k);
        ctx.fillStyle = '#fbbf24';
        ctx.fillText(s, b.x + 9 * k, b.y + b.h - 8.5 * k, tw);
      }
      ctx.beginPath(); ctx.moveTo(b.x + b.w, b.y + b.h - hs); ctx.lineTo(b.x + b.w, b.y + b.h); ctx.lineTo(b.x + b.w - hs, b.y + b.h); ctx.closePath(); ctx.fill();
      if (drag?.mode === 'zoom' && drag.tl === tl && drag.area) { // the area being drawn / 그리는 중인 확대 영역
        const a = drag.area;
        const ax = clamp(Math.min(a.x0, a.x1), b.x, b.x + b.w); const ay = clamp(Math.min(a.y0, a.y1), b.y, b.y + b.h);
        const aw = clamp(Math.max(a.x0, a.x1), b.x, b.x + b.w) - ax; const ah = clamp(Math.max(a.y0, a.y1), b.y, b.y + b.h) - ay;
        ctx.save();
        ctx.beginPath(); ctx.rect(b.x, b.y, b.w, b.h); ctx.rect(ax, ay, aw, ah); ctx.fillStyle = 'rgba(0,0,0,.45)'; ctx.fill('evenodd');
        ctx.strokeStyle = '#fbbf24'; ctx.lineWidth = 2 * k; ctx.setLineDash([8 * k, 5 * k]); ctx.strokeRect(ax, ay, aw, ah);
        ctx.restore();
      }
    }
  }
  // preview: tiles that show nothing now keep a dashed outline and their corner, so they can still be moved and
  // resized (not the ones hidden behind a shared box of "Take turns") / 미리보기: 지금 비어 있는 타일도 점선 + 모서리
  if (preview) {
    const marked = new Set(units.map((u) => u.mk).filter(Boolean));
    for (const tl of list) {
      if (marked.has(tl) || hiddenByCycle(cyc, tl.key)) continue;
      markBox(ctx, ownBox(tl), k, isSel(tl.key) ? '#38bdf8' : 'rgba(56,189,248,.45)', false);
    }
  }
  if (!tiles().length) {
    ctx.fillStyle = th.sub;
    ctx.font = `${Math.round(14 * k)}px ui-sans-serif, system-ui, sans-serif`;
    ctx.fillText(t('svid.noMonitor'), 20 * k, H / 2);
  }
  drawLabels(ctx, W, H, k, th, g, timeSec);
}

// ==========================================================================
// Dialog / 대화상자
// ==========================================================================

/** Open the studio's Export video dialog. / 동영상 내보내기 열기 */
export function openStudioVideoDialog({ hooks } = {}) {
  if (dlg) { dlg.classList.remove('is-min'); dlg.focus(); return; }
  const formats = supportedFormats();
  if (!offlineVideoAvailable() && (!formats.length || !HTMLCanvasElement.prototype.captureStream)) { hooks?.showToast?.(t('svid.unsupported'), 'error'); return; }
  if (formats.length && (!opts.format || !formats.some((f) => f.id === opts.format))) opts.format = formats[0].id;
  if (!opts.mode || (opts.mode === 'render' && !offlineVideoAvailable())) opts.mode = offlineVideoAvailable() ? 'render' : 'live';
  studio = StudioRegistry.resolveStudioId();
  selKey = null;
  selMore.clear();
  // States first: a video default may change which monitors exist (Space: the four views) / 상태 먼저 (모니터가 바뀔 수 있음)
  const relayout = captureStates();
  // View rotation is not set here: the render follows the Timeline ⟳ lanes exactly as they are (no rewrite on open).
  // 시점 회전은 여기서 정하지 않음: 렌더는 타임라인 ⟳ 레인을 그대로 따름 (열 때 다시 쓰지 않음)
  if (relayout) { try { hooks?.renderNow?.(['all']); } catch (err) { console.error(err); } }
  scanMonitors(true);
  const L = layoutOf();
  if (L.tiles && !L.tiles.some((x) => canvasOf(x.key))) L.tiles = null; // none of the saved tiles is on screen: start again / 저장된 타일이 화면에 없으면 새로
  tiles();
  if (relayout) {
    // the rebuilt monitors get their size a moment later: lay out again if nothing was chosen yet / 크기가 정해진 뒤 다시 배치
    setTimeout(() => {
      if (!dlg || job) return;
      scanMonitors(true);
      if (layoutOf().auto) layoutOf().tiles = null;
      tiles();
      renderOpts();
      if (hist && !hist.past.length) hist.cur = histSnap(); // the late layout is the starting point / 늦은 배치가 시작점
    }, 250);
  }
  dlg = document.createElement('div');
  dlg.className = 'mgr-vid-backdrop fx-vid-backdrop';
  dlg.tabIndex = -1;
  dlg.innerHTML = `
    <div class="mgr-vid fx-svid" role="dialog" aria-label="${esc(t('svid.title'))}">
      <div class="mgr-vid-head"><b>${esc(t('svid.button'))}</b><span class="mgr-muted">${esc(t('svid.sub', studioName(studio)))}</span><span style="flex:1"></span><button class="mgr-btn" data-v="undo" title="${esc(t('svid.undo'))}">↶</button><button class="mgr-btn" data-v="redo" title="${esc(t('svid.redo'))}">↷</button><button class="mgr-btn" data-v="presets" aria-expanded="false" aria-controls="svidLp" title="${esc(t('svid.lp.btnTip'))}">▤ ${esc(t('svid.lp.btn'))}</button><button class="mgr-btn" data-v="close">✕</button></div>
      <div class="mgr-vid-body">
        <div class="fx-svid-left">
          <div class="mgr-vid-preview"><canvas id="svidCanvas"></canvas></div>
          <div class="mgr-muted fx-svid-hint">${esc(t('svid.layoutHint'))}</div>
        </div>
        <div class="mgr-vid-opts" id="svidOpts"></div>
      </div>
      <div class="fx-svid-lp" id="svidLp" hidden></div>
      <div class="mgr-vid-foot">
        <div class="mgr-vid-progress"><span id="svidBar"></span></div>
        <b class="mgr-mono" id="svidPct">0%</b>
        <span class="mgr-mono mgr-muted" id="svidStatus"></span>
        <span style="flex:1"></span>
        <button class="mgr-btn" data-v="min" hidden>▾ ${esc(t('svid.minimize'))}</button>
        <button class="mgr-btn" data-v="cancel">${esc(t('svid.close'))}</button>
        <button class="mgr-btn play" data-v="record">● ${esc(t('svid.record'))}</button>
      </div>
    </div>`;
  document.body.appendChild(dlg);
  dlg.addEventListener('change', onChange);
  dlg.addEventListener('input', onInput);
  dlg.addEventListener('click', (e) => onClick(e, hooks));
  for (const ev of ['change', 'input', 'click']) dlg.addEventListener(ev, histSoon); // after the handlers above / 위 처리 뒤에
  dlg.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape' && !job) close();
    if (e.key === 'Enter' && e.target?.matches?.('[data-lpname]')) { e.preventDefault(); lpSaveCurrent(e.target.value, hooks); e.target.value = ''; renderLpBar(); return; }
    const k = e.key.toLowerCase();
    if ((e.metaKey || e.ctrlKey) && !e.altKey && (k === 'z' || k === 'y')) {
      e.preventDefault();
      const a = document.activeElement;
      if (a && a !== dlg && dlg.contains(a) && a.matches('input, select')) a.blur(); // a typed value counts first / 입력 중인 값 먼저 반영
      histStep(k === 'y' || e.shiftKey ? 1 : -1);
    }
  });
  const cv = dlg.querySelector('#svidCanvas');
  cv.addEventListener('pointerdown', onDown);
  cv.addEventListener('wheel', onWheel, { passive: false });
  cv.addEventListener('pointermove', onMove);
  cv.addEventListener('pointerup', onUp);
  cv.addEventListener('pointercancel', onUp);
  cv.addEventListener('pointerup', histSoon);
  cv.addEventListener('pointerup', () => { if (lpOpen) renderLpBar(); });
  cv.addEventListener('wheel', histSoon);
  dlgHooks = hooks;
  applyMonitorBg(hooks);
  renderOpts();
  histReset();
  lpLoadFile();
  dlg.focus();
  previewLoop();
}

function close() {
  if (job) return;
  cancelAnimationFrame(raf);
  raf = null;
  saveOpts();
  previewSec = null;
  resetVariants();
  restoreStates();
  applyMonitorBg(dlgHooks, false);
  dlgHooks = null;
  dlg?.remove();
  dlg = null;
}

function stateDefs() {
  try { return STATE_REG.get(studio)?.() || []; } catch (err) { console.error('[Flexatone] video states:', err); return []; }
}

/**
 * Remember the studio's view states to put back on close. Returns true when a state that rebuilds the monitors
 * (relayout) was changed. / 닫을 때 복원할 상태 기억 (모니터를 다시 만드는 상태가 바뀌면 true)
 */
function captureStates() {
  const defs = stateDefs();
  savedStates = defs.map((def) => ({ id: def.id, value: def.get() }));
  let relayout = false;
  // States with a video default (e.g. Space emphasis) start at it — or at the last choice made here
  // 동영상 기본값이 있는 상태는 그 값(또는 여기서 마지막으로 고른 값)으로 시작
  for (const def of defs) {
    if (!('videoDefault' in def)) continue;
    const k = `${studio}:${def.id}`;
    const v = lastVideoState.has(k) ? lastVideoState.get(k) : def.videoDefault;
    try { if (def.get() !== v) { def.set(v); if (def.relayout) relayout = true; } } catch (err) { console.error(err); }
  }
  return relayout;
}

function restoreStates() {
  if (!savedStates) return;
  const defs = stateDefs();
  for (const s of savedStates) {
    const def = defs.find((d) => d.id === s.id);
    try { if (def && def.get() !== s.value) def.set(s.value); } catch (err) { console.error(err); }
  }
  savedStates = null;
}

/** Fit controls of the selected tile: slider + number box (type, drag up/down, ▲▼). / 선택한 타일의 맞춤 조절 */
function fitControls(sel) {
  const f = fitOf(sel);
  const row = (k, min, max, step, unit, tip, nmin = min, nmax = max) => `<label title="${esc(tip)}">${esc(t(`svid.${k}`))} <span class="fx-svid-range"><input type="range" min="${min}" max="${max}" step="${step}" value="${fitVal(sel, k)}" data-tile="${k}"><input type="number" class="fx-svid-num" min="${nmin}" max="${nmax}" step="${step}" value="${fitVal(sel, k)}" data-tile="${k}"><span class="mgr-muted fx-svid-unit">${unit}</span></span></label>`;
  return `${row('stretch', 0, 100, 1, '%', t('svid.stretchTip'))}
    ${row('fill', 0, 100, 1, '%', t('svid.fillTip'))}
    <div class="mgr-vid-row"><button class="mgr-btn tiny" data-fill="0">${esc(t('svid.fill.all'))} 0 %</button><button class="mgr-btn tiny" data-fill="1">${esc(t('svid.fill.full'))} 100 %</button></div>
    ${row('zoom', 100, 800, 5, '%', t('svid.zoomTip'), 100, 800)}
    ${row('panX', -100, 100, 1, '', t('svid.panTip'))}
    ${row('panY', -100, 100, 1, '', t('svid.panTip'))}
    ${row('rot', -180, 180, 1, '°', t('svid.rotTip'), -360, 360)}
    <div class="mgr-vid-row"><button class="mgr-btn tiny" data-rot="-90" title="${esc(t('svid.rotTip'))}">↺ 90°</button><button class="mgr-btn tiny" data-rot="0">0°</button><button class="mgr-btn tiny" data-rot="90" title="${esc(t('svid.rotTip'))}">↻ 90°</button><button class="mgr-btn tiny" data-rot="180">180°</button></div>
    <div class="mgr-vid-row"><button class="mgr-btn tiny ${zoomPick ? 'on' : ''}" data-v="zoomPick" title="${esc(t('svid.zoomPickTip'))}">${esc(t('svid.zoomPick'))}</button></div>
    <div class="mgr-vid-row"><button class="mgr-btn tiny" data-v="fitReset">${esc(t('svid.fitReset'))}</button><button class="mgr-btn tiny" data-v="fitAll">${esc(t('svid.fitAll'))}</button></div>`;
}
/** A fit field as the controls show it (% / degrees). / 조절 칸에 보이는 값 */
function fitVal(tl, k) {
  const f = fitOf(tl);
  return k === 'rot' ? wrapDeg(f.rot) : Math.round(f[k] * 100);
}

/** The "Match the video" factor follows the tiles. / “동영상에 맞춤” 배율 갱신 */
function updateResLabel() {
  const o = dlg?.querySelector('#svidOpts select[data-o="res"] option[value="match"]');
  if (o && !job) o.textContent = t('svid.res.match', fmtScale(sharpScale()));
}

/** Slider / number value → tile field; the other control of the pair follows. / 슬라이더·숫자 값 → 타일 값 (짝 조절 동기화) */
function setTileFit(tl, k, raw, src = null) {
  const v = Number(raw);
  if (!Number.isFinite(v)) return;
  if (k === 'fill' || k === 'stretch') tl[k] = clamp(v / 100, 0, 1);
  else if (k === 'zoom') tl.zoom = clamp(v / 100, 1, 8);
  else if (k === 'rot') tl.rot = wrapDeg(v);
  else tl[k] = clamp(v / 100, -1, 1);
  syncFit(tl, k, src);
}
/** Put a fit field into its controls (except the one being edited). / 맞춤 값을 조절에 반영 (편집 중인 칸 제외) */
function syncFit(tl, k, src = null) {
  const val = String(fitVal(tl, k));
  for (const el of dlg?.querySelectorAll(`[data-tile="${k}"]`) || []) if (el !== src && !el.dataset.scrubbing && el.value !== val) el.value = val;
}

/** Text size of the "Now sounding" tile (the same setting as its window). / 지금 지나가는 함수 타일 글씨 크기 */
function nowFsRow() {
  const F = NOW_FORMULA_FS;
  const v = getNowFormula().fs;
  return `<label style="margin-left:22px" title="${esc(t('svid.nowfFsTip'))}">${esc(t('svid.nowfFs'))} <span class="fx-svid-range"><input type="range" min="${F.min}" max="${F.max}" step="${F.step}" value="${v}" data-nowfs="1"><span class="mgr-mono" data-nowfsv="1">${v}</span></span></label>`;
}

function renderOpts() {
  const box = dlg?.querySelector('#svidOpts');
  if (!box) return;
  renderLpBar();
  const list = scanMonitors(true);
  const chosen = new Set(tiles().map((x) => x.key));
  const L = layoutOf();
  const sel = tiles().find((x) => x.key === selKey);
  const pct = (v) => Math.round(v * 1000) / 10;
  const defs = stateDefs();
  const stateRow = (d) => {
    const v = d.get();
    if (d.type === 'range') return `<label title="${esc(d.help || '')}">${esc(d.label)} <span class="fx-svid-range"><input type="range" min="${d.min}" max="${d.max}" step="${d.step}" value="${v}" data-st="${d.id}"><span class="mgr-mono" data-stv="${d.id}">${d.fmt ? esc(d.fmt(v)) : v}</span></span></label>`;
    // a sub-option (parent) is indented and off while its parent is off / 하위 옵션은 들여쓰고 상위가 꺼지면 비활성
    const par = d.parent ? defs.find((x) => x.id === d.parent) : null;
    const dis = par && !par.get();
    if (d.type === 'toggle') return `<label title="${esc(d.help || '')}"${par ? ` style="margin-left:18px;${dis ? 'opacity:.45' : ''}"` : ''}><input type="checkbox" data-st="${d.id}" ${v ? 'checked' : ''} ${dis ? 'disabled data-off="1"' : ''}> ${esc(d.label)}</label>`;
    return `<label title="${esc(d.help || '')}">${esc(d.label)} <select data-st="${d.id}">${d.options.map(([o, lab]) => `<option value="${esc(o)}" ${String(v) === String(o) ? 'selected' : ''}>${esc(lab)}</option>`).join('')}</select></label>`;
  };
  const formats = supportedFormats();
  const was = box.querySelector('details.fx-svid-spans');
  if (was) spansOpen = was.open;
  box.innerHTML = `
    <fieldset><legend>${esc(t('svid.monitors'))}</legend>
      ${list.length ? list.map((m) => `<label class="fx-svid-mon"><input type="checkbox" data-mon="${esc(m.key)}" ${chosen.has(m.key) ? 'checked' : ''}> <span>${esc(m.name)}</span><span class="mgr-muted mgr-mono">${m.canvas.width}×${m.canvas.height}</span></label>${m.key === NOWF_KEY ? nowFsRow() : ''}`).join('') : `<div class="mgr-muted">${esc(t('svid.monitorsNone'))}</div>`}
    </fieldset>
    <fieldset><legend>${esc(t('svid.layout'))}</legend>
      <div class="mgr-vid-row" style="flex-wrap:wrap">${['grid', 'focus', 'rows', 'cols'].map((p) => `<button class="mgr-btn tiny ${L.preset === p ? 'on' : ''}" data-preset="${p}">${esc(t(`svid.preset.${p}`))}</button>`).join('')}</div>
      <label>${esc(t('svid.gap'))} <input type="number" min="0" max="60" step="1" value="${opts.gap}" data-o="gap" style="width:56px"></label>
      <div class="fx-svid-tile">
        <div class="mgr-muted">${esc(t('svid.tile'))}: ${sel ? `<b style="color:#d6dae1">${esc(monitors.find((m) => m.key === sel.key)?.name || '')}</b>${selTiles().length > 1 ? ` <span style="color:#38bdf8">${esc(t('svid.tileMore', selTiles().length - 1))}</span>` : ''}` : esc(t('svid.tileNone'))}</div>
        ${sel ? `<div class="fx-svid-xywh">${['x', 'y', 'w', 'h'].map((k) => `<label>${k} % <input type="number" min="${k === 'w' || k === 'h' ? 2 : 0}" max="100" step="0.5" value="${pct(sel[k])}" data-tile="${k}" style="width:58px"></label>`).join('')}</div>
        ${fitControls(sel)}
        <div class="mgr-vid-row"><button class="mgr-btn tiny" data-v="front">${esc(t('svid.front'))}</button></div>` : ''}
      </div>
    </fieldset>
    ${spansBox()}
    <fieldset><legend>${esc(t('svid.states'))}</legend>
      ${defs.length ? defs.map(stateRow).join('') + `<div class="mgr-muted">${esc(t('svid.statesNote'))}</div>` : `<div class="mgr-muted">${esc(t('svid.statesNone'))}</div>`}
    </fieldset>
    <fieldset><legend>${esc(t('svid.overlay'))}</legend>
      ${['names', 'title', 'time', 'border'].map((k) => `<label><input type="checkbox" data-ov="${k}" ${opts.ov[k] ? 'checked' : ''}> ${esc(t(`svid.ov.${k}`))}${OV_POS[k] ? ` <select data-ovpos="${k}" title="${esc(t('svid.ovPosTip'))}" ${opts.ov[k] ? '' : 'disabled'}>${OV_POS[k].map((p) => `<option value="${p}" ${opts.ovPos[k] === p ? 'selected' : ''}>${esc(t(`svid.ovPos.${p}`))}</option>`).join('')}</select>` : ''}</label>`).join('')}
      <label title="${esc(t('svid.bgTip'))}">${esc(t('svid.background'))} <select data-o="theme">${['dark', 'black', 'white', 'custom'].map((k) => `<option value="${k}" ${opts.theme === k ? 'selected' : ''}>${esc(t(`svid.bg.${k}`))}</option>`).join('')}</select>${opts.theme === 'custom' ? ` <input type="color" value="${esc(opts.bgColor)}" data-o="bgColor" style="width:40px;height:22px;padding:0;vertical-align:middle">` : ''}</label>
    </fieldset>
    <fieldset><legend>${esc(t('svid.output'))}</legend>
      <label>${esc(t('svid.size'))} <select data-o="size">${videoSizeOptions(opts.size)}</select></label>
      <label title="${esc(t('svid.resTip'))}">${esc(t('svid.res'))} <select data-o="res">${['match', 'screen'].map((k) => `<option value="${k}" ${opts.res === k ? 'selected' : ''}>${esc(t(`svid.res.${k}`, fmtScale(k === 'match' ? sharpScale() : screenDpr())))}</option>`).join('')}</select></label>
      <label>${esc(t('svid.fps'))} <select data-o="fps">${[24, 30, 60].map((k) => `<option value="${k}" ${opts.fps === k ? 'selected' : ''}>${k}</option>`).join('')}</select></label>
      <label>${esc(t('svid.format'))} <select data-o="format">${formats.map((f) => `<option value="${f.id}" ${opts.format === f.id ? 'selected' : ''}>${esc(f.label)}</option>`).join('')}</select></label>
      <label>${esc(t('svid.length'))} <select data-o="length">${['play', 'fixed'].map((k) => `<option value="${k}" ${opts.length === k ? 'selected' : ''}>${esc(t(`svid.len.${k}`))}</option>`).join('')}</select></label>
      ${opts.length === 'fixed' ? `<label>${esc(t('svid.len.fixed'))} <input type="number" min="1" max="1800" step="1" value="${opts.fixedSec}" data-o="fixedSec" style="width:64px"></label>` : ''}
      <label>${esc(t('svid.start'))} <select data-o="start">${['cue', 'zero'].map((k) => `<option value="${k}" ${opts.start === k ? 'selected' : ''}>${esc(t(`svid.start.${k}`))}</option>`).join('')}</select></label>
      <label title="${esc(t('svid.modeTip'))}">${esc(t('svid.mode'))} <select data-o="mode">${(offlineVideoAvailable() ? ['render', 'live'] : ['live']).map((k) => `<option value="${k}" ${opts.mode === k ? 'selected' : ''}>${esc(t(`svid.mode.${k}`))}</option>`).join('')}</select></label>
      <label><input type="checkbox" data-o="audio" ${opts.audio ? 'checked' : ''}> ${esc(t('svid.audio'))}</label>
      <div class="mgr-muted fx-svid-tempo" style="color:#fbbf24"></div>
      ${masterMode() ? `<div class="mgr-muted">${esc(t('svid.master'))}</div>` : ''}
    </fieldset>
    <div class="mgr-muted mgr-vid-note">${esc(t('svid.note', expectedSec()))}</div>`;
  syncTempoNote();
  setBusy(!!job);
}

/** "Time per monitor": folded box, one row per tile with its ranges (add / remove). / 모니터별 시간 (접힘) */
function spansBox() {
  const list = tiles();
  const cyc = cycleOf();
  const inCyc = new Set(cyc.on ? cyc.items.map((x) => x[0]) : []);
  const n = list.filter((tl) => spansOf(tl.key).length).length + (cyc.on && inCyc.size ? 1 : 0);
  const rows = list.map((tl) => {
    if (inCyc.has(tl.key)) return `<div class="fx-svid-spanmon"><div class="mgr-vid-row"><b${tl.key === selKey ? ' style="color:#38bdf8"' : ''}>${esc(monitors.find((m) => m.key === tl.key)?.name || tl.key)}</b><span style="flex:1"></span><span class="mgr-muted">↻ ${esc(t('svid.cycFollows'))}</span></div></div>`;
    const key = esc(tl.key);
    const name = monitors.find((m) => m.key === tl.key)?.name || tl.key;
    const spans = spansOf(tl.key);
    const v = variantOf(tl.key);
    const optSel = (o, i) => (v ? `<select data-spanopt="${key}" data-si="${i}" title="${esc(v.label || t('svid.view'))}"><option value="" ${o == null ? 'selected' : ''}>${esc(t('svid.viewKeep'))}</option>${v.options.map(([val, lab]) => `<option value="${esc(val)}" ${o === val ? 'selected' : ''}>${esc(lab)}</option>`).join('')}</select>` : '');
    const ranges = spans.length
      ? spans.map(([a, b, o], i) => `<div class="fx-svid-span"><input type="number" min="0" step="0.1" value="${fmtSpanSec(a)}" data-span="${key}" data-si="${i}" data-se="0" title="${esc(t('svid.spansFrom'))}"><span>–</span><input type="number" min="0" step="0.1" value="${fmtSpanSec(b)}" placeholder="${esc(t('svid.spansEnd'))}" data-span="${key}" data-si="${i}" data-se="1" title="${esc(t('svid.spansTo'))}"><span class="mgr-muted">s</span>${optSel(o, i)}<button class="mgr-btn tiny" data-spandel="${key}" data-si="${i}" title="${esc(t('svid.spansDel'))}">✕</button></div>`).join('')
      : `<div class="mgr-muted fx-svid-span">${esc(t('svid.spansAlways'))}</div>`;
    return `<div class="fx-svid-spanmon"><div class="mgr-vid-row"><b${tl.key === selKey ? ' style="color:#38bdf8"' : ''}>${esc(name)}</b><span style="flex:1"></span><button class="mgr-btn tiny" data-spanadd="${key}" title="${esc(t('svid.spansAddTip'))}">${esc(t('svid.spansAdd'))}</button>${spans.length ? `<button class="mgr-btn tiny" data-spanclear="${key}">${esc(t('svid.spansClear'))}</button>` : ''}</div>${ranges}${v && spans.length > 1 ? `<label class="fx-svid-span" title="${esc(t('svid.overlapTip'))}">${esc(t('svid.overlap'))} <select data-overlap="${key}">${OVERLAP_MODES.map((m) => `<option value="${m}" ${overlapOf(tl.key) === m ? 'selected' : ''}>${esc(t(`svid.overlap.${m}`))}</option>`).join('')}</select></label>` : ''}</div>`;
  }).join('');
  return `<fieldset><details class="fx-svid-spans"${spansOpen ? ' open' : ''}><summary title="${esc(t('svid.spansTip'))}">${esc(t('svid.spans'))}${n ? ` <span class="mgr-muted">(${n})</span>` : ''}</summary>
      <div class="mgr-muted">${esc(t('svid.spansTip'))}</div>
      ${previewRow()}
      ${cycleBox()}
      ${rows || `<div class="mgr-muted">${esc(t('svid.noMonitor'))}</div>`}
    </details></fieldset>`;
}

/** "Take turns": on/off, interval, fade, place, start and the ordered list of monitors (and views). / 번갈아 보이기 */
function cycleBox() {
  const c = cycleOf();
  const head = `<label title="${esc(t('svid.cycTip'))}"><input type="checkbox" data-cyc="on" ${c.on ? 'checked' : ''}> <b>↻ ${esc(t('svid.cyc'))}</b></label>`;
  if (!c.on) return `<div class="fx-svid-cycle">${head}</div>`;
  const list = tiles();
  const nameOf = (key) => monitors.find((m) => m.key === key)?.name || key;
  const inCyc = new Set(c.items.map((x) => x[0]));
  const mons = list.map((tl, mi) => {
    const on = inCyc.has(tl.key);
    const v = variantOf(tl.key);
    return `<div class="fx-svid-span"><label><input type="checkbox" data-cycmon="${esc(tl.key)}" ${on ? 'checked' : ''}> <span class="mgr-muted mgr-mono">${mi + 1}</span> ${esc(nameOf(tl.key))}</label>${v && on ? `<button class="mgr-btn tiny" data-cycview="${esc(tl.key)}" title="${esc(t('svid.cycViewTip'))}">${esc(t('svid.cycView'))}</button>` : ''}</div>`;
  }).join('');
  const ticked = new Set(list.map((x) => x.key));
  const numOf = new Map(list.map((x, i) => [x.key, i + 1]));
  const seq = c.items.filter(([k]) => numOf.has(k)).map(([k]) => numOf.get(k)).join(', ');
  const rows = c.items.map(([key, o], i) => {
    const v = variantOf(key);
    const vsel = v ? `<select data-cycitem="${i}" title="${esc(v.label || t('svid.view'))}"><option value="" ${o == null ? 'selected' : ''}>${esc(t('svid.viewKeep'))}</option>${v.options.map(([val, lab]) => `<option value="${esc(val)}" ${o === val ? 'selected' : ''}>${esc(lab)}</option>`).join('')}</select>` : '';
    return `<div class="fx-svid-span"${ticked.has(key) ? '' : ' style="opacity:.5"'}><span class="mgr-muted mgr-mono">${i + 1}.</span><span class="fx-svid-cycname">${numOf.has(key) ? `<span class="mgr-muted mgr-mono">${numOf.get(key)}</span> ` : ''}${esc(nameOf(key))}</span>${vsel}<button class="mgr-btn tiny" data-cycdup="${i}" title="${esc(t('svid.cycDup'))}">⧉</button><button class="mgr-btn tiny" data-cycmove="-1" data-ci="${i}" title="${esc(t('svid.cycUp'))}" ${i ? '' : 'disabled data-off="1"'}>↑</button><button class="mgr-btn tiny" data-cycmove="1" data-ci="${i}" title="${esc(t('svid.cycDown'))}" ${i < c.items.length - 1 ? '' : 'disabled data-off="1"'}>↓</button><button class="mgr-btn tiny" data-cycdel="${i}" title="${esc(t('svid.cycDel'))}">✕</button></div>`;
  }).join('');
  return `<div class="fx-svid-cycle">${head}
    <div class="fx-svid-span"><label title="${esc(t('svid.cycSecTip'))}">${esc(t('svid.cycSec'))} <input type="number" min="0.1" step="0.5" value="${fmtSpanSec(c.sec)}" data-cyc="sec"></label><span class="mgr-muted">s</span><label title="${esc(t('svid.cycFadeTip'))}">${esc(t('svid.cycFade'))} <input type="number" min="0" step="0.1" value="${fmtSpanSec(c.fade)}" data-cyc="fade"></label><span class="mgr-muted">s</span></div>
    <div class="fx-svid-span"><label title="${esc(t('svid.cycSameTip'))}"><input type="checkbox" data-cyc="same" ${c.place !== 'own' ? 'checked' : ''}> ${esc(t('svid.cycSame'))}</label>${c.place !== 'own' ? `<label title="${esc(t('svid.cycPlaceTip'))}">${esc(t('svid.cycPlace'))} <select data-cyc="place">${CYCLE_SHARED.map((m) => `<option value="${m}" ${c.place === m ? 'selected' : ''}>${esc(t(`svid.cycPlace.${m}`))}</option>`).join('')}</select></label>` : ''}${c.place === 'frame' ? `<button class="mgr-btn tiny" data-cycboxfull="1" title="${esc(t('svid.cycBoxFullTip'))}" ${isFullBox(c.box) ? 'disabled data-off="1"' : ''}>${esc(t('svid.cycBoxFull'))}</button>` : ''}</div>
    <div class="fx-svid-span"><label title="${esc(t('svid.cycFromTip'))}">${esc(t('svid.cycFrom'))} <input type="number" min="0" step="0.1" value="${fmtSpanSec(c.from)}" placeholder="${esc(t('svid.cycFromAuto'))}" data-cyc="from"></label></div>
    <div class="mgr-muted">${esc(t('svid.cycMons'))}</div>
    ${mons}
    <div class="fx-svid-span"><button class="mgr-btn tiny" data-cycfill="1" ${list.length ? '' : 'disabled data-off="1"'}>${esc(t('svid.cycFill'))}</button><button class="mgr-btn tiny" data-cycnone="1" ${c.items.length ? '' : 'disabled data-off="1"'}>${esc(t('svid.cycNone'))}</button></div>
    <div class="fx-svid-span"><label title="${esc(t('svid.cycSeqTip'))}">${esc(t('svid.cycSeq'))} <input type="text" inputmode="numeric" data-cyc="seq" value="${esc(seq)}" placeholder="1, 3, 1, 2, 4" ${list.length ? '' : 'disabled'}></label></div>
    ${rows ? `<div class="mgr-muted">${esc(t('svid.cycOrder'))}</div>${rows}` : `<div class="mgr-muted fx-svid-span">${esc(t('svid.cycEmpty'))}</div>`}
  </div>`;
}
/** Click on a "Take turns" button: another view / check all / uncheck all / move / remove. / 번갈아 보이기 버튼 */
function editCycle(el) {
  const c = cycleOf();
  if (el.dataset.cycview) {
    // one more turn of this monitor in the view after its last turn's, right after that turn / 마지막 차례 다음 보기로 하나 더
    const key = el.dataset.cycview;
    const v = variantOf(key);
    let at = -1;
    c.items.forEach((x, i) => { if (x[0] === key) at = i; });
    const vi = v ? v.options.findIndex((x) => x[0] === c.items[at]?.[1]) : -1;
    const opt = v?.options.length ? v.options[(vi + 1) % v.options.length][0] : null;
    c.items.splice(at < 0 ? c.items.length : at + 1, 0, [key, opt]);
  } else if (el.dataset.cycboxfull) c.box = { ...FULL_BOX };
  else if (el.dataset.cycfill) { const have = new Set(c.items.map((x) => x[0])); for (const tl of tiles()) if (!have.has(tl.key)) c.items.push([tl.key, null]); }
  else if (el.dataset.cycnone) c.items = [];
  else if (el.dataset.cycdel !== undefined) c.items.splice(Number(el.dataset.cycdel), 1);
  else if (el.dataset.cycdup !== undefined) { const i = Number(el.dataset.cycdup); if (c.items[i]) c.items.splice(i + 1, 0, [...c.items[i]]); }
  else if (el.dataset.cycmove !== undefined) {
    const i = Number(el.dataset.ci); const j = i + Number(el.dataset.cycmove);
    if (j >= 0 && j < c.items.length) [c.items[i], c.items[j]] = [c.items[j], c.items[i]];
  }
  layoutOf().auto = false;
  spansOpen = true;
  renderOpts();
}
/**
 * The turns from a typed sequence of monitor numbers ("1, 3, 1, 2, 4"; numbers = the monitor list's, repeats allowed).
 * The n-th turn of a monitor keeps the view its n-th turn had (else its last one's); numbers out of range are
 * skipped; turns of monitors that are not in the layout now stay at the end. An empty text changes nothing.
 * 모니터 번호로 적은 차례 (반복 가능): 같은 모니터의 n번째 차례는 보기를 유지; 범위 밖 번호는 건너뜀
 */
function cycleFromSeq(items, text, keys) {
  const nums = (String(text).match(/\d+/g) || []).map(Number).filter((n) => n >= 1 && n <= keys.length);
  if (!nums.length) return items;
  const views = new Map(); // key → the views of its turns so far / 지금까지의 보기
  for (const [k, o] of items) { if (!views.has(k)) views.set(k, []); views.get(k).push(o); }
  const used = new Map();
  const out = nums.slice(0, 500).map((n) => {
    const key = keys[n - 1];
    const vs = views.get(key) || [];
    const j = used.get(key) || 0;
    used.set(key, j + 1);
    return [key, vs.length ? vs[Math.min(j, vs.length - 1)] : null];
  });
  const here = new Set(keys);
  return [...out, ...items.filter(([k]) => !here.has(k))];
}
/** A "Take turns" field changed. / 번갈아 보이기 값 */
function changeCycle(el) {
  const c = cycleOf();
  if (el.dataset.cycitem !== undefined) {
    const it = c.items[Number(el.dataset.cycitem)];
    if (it) it[1] = el.value || null;
  } else if (el.dataset.cycmon !== undefined) {
    const key = el.dataset.cycmon;
    if (el.checked) { if (!c.items.some((x) => x[0] === key)) c.items.push([key, null]); }
    else c.items = c.items.filter((x) => x[0] !== key);
  } else {
    const k = el.dataset.cyc;
    if (k === 'on') {
      c.on = el.checked;
      if (c.on && previewSec === null) setPreviewSec(c.from ?? videoStartSec()); // show the turns at once / 바로 차례를 보여 줌
    } else if (k === 'same') { // one box for all ↔ each in its own tile / 크기 맞춤 ↔ 각자 타일
      if (el.checked) c.place = CYCLE_SHARED.includes(c.shared) ? c.shared : 'frame';
      else { if (CYCLE_SHARED.includes(c.place)) c.shared = c.place; c.place = 'own'; }
    } else if (k === 'place') { c.place = CYCLE_SHARED.includes(el.value) ? el.value : 'frame'; c.shared = c.place; }
    else if (k === 'seq') c.items = cycleFromSeq(c.items, el.value, tiles().map((x) => x.key));
    else if (k === 'from') { const v = Number(el.value); c.from = el.value.trim() === '' || !Number.isFinite(v) ? null : Math.max(0, v); }
    else if (k === 'sec') { const v = Number(el.value); if (Number.isFinite(v) && v > 0) c.sec = clamp(v, 0.1, 3600); }
    else if (k === 'fade') { const v = Number(el.value); if (Number.isFinite(v)) c.fade = clamp(v, 0, 600); }
  }
  layoutOf().auto = false;
  spansOpen = true;
  renderOpts();
}

// ---- undo / redo of the dialog's settings (options + this studio's layout, spans, turns) / 설정 실행 취소·다시 실행
let hist = null; // { past: [json], cur: json, future: [json], timer }
function histSnap() {
  const L = layoutOf();
  return JSON.stringify({ opts, L: { tiles: L.tiles, preset: L.preset, auto: L.auto, spans: L.spans, overlap: L.overlap, cycle: L.cycle } });
}
function histReset() { hist = { past: [], cur: histSnap(), future: [], timer: 0 }; histButtons(); }
/** Record the settings as one step if they changed. / 바뀌었으면 한 단계로 기록 */
function histCommit() {
  if (!hist) return;
  clearTimeout(hist.timer);
  hist.timer = 0;
  const now = histSnap();
  if (now === hist.cur) return;
  hist.past.push(hist.cur);
  if (hist.past.length > 200) hist.past.shift();
  hist.cur = now;
  hist.future = [];
  histButtons();
}
/** After an edit: record it a moment later (a slider drag or typing = one step). / 잠시 뒤 기록 (끌기·입력 = 한 단계) */
function histSoon() {
  if (!hist || job) return;
  clearTimeout(hist.timer);
  hist.timer = setTimeout(histCommit, 350);
}
function histStep(dir) {
  if (!hist || job) return;
  histCommit();
  const from = dir < 0 ? hist.past : hist.future;
  const to = dir < 0 ? hist.future : hist.past;
  if (!from.length) return;
  to.push(hist.cur);
  const d = JSON.parse(from.pop());
  for (const k of Object.keys(opts)) if (k in d.opts) opts[k] = d.opts[k];
  Object.assign(layoutOf(), d.L);
  drag = null;
  zoomPick = false;
  const keys = new Set(tiles().map((x) => x.key));
  if (!keys.has(selKey)) selKey = null;
  for (const k of [...selMore]) if (!keys.has(k)) selMore.delete(k);
  hist.cur = histSnap();
  applyMonitorBg(dlgHooks);
  renderOpts();
  histButtons();
}
function histButtons() {
  const u = dlg?.querySelector('[data-v="undo"]');
  const r = dlg?.querySelector('[data-v="redo"]');
  if (u) u.disabled = !!job || !hist?.past.length;
  if (r) r.disabled = !!job || !hist?.future.length;
}

/** "Preview at": a time slider over the video (or the ranges' extent). / 미리보기 시각 슬라이더 */
function previewRow() {
  let max = expectedSec();
  for (const tl of tiles()) for (const [a, b] of spansOf(tl.key)) max = Math.max(max, a + 1, b ?? 0);
  max = Math.max(1, Math.ceil(max));
  const v = previewSec ?? 0;
  return `<label title="${esc(t('svid.previewAtTip'))}">${esc(t('svid.previewAt'))} <span class="fx-svid-range"><input type="range" min="0" max="${max}" step="0.05" value="${v}" data-pvsec="1"><input type="number" class="fx-svid-num" min="0" max="${max}" step="0.1" value="${previewSec === null ? '' : fmtSpanSec(previewSec)}" placeholder="—" data-pvsec="1"><span class="mgr-muted fx-svid-unit">s</span><button class="mgr-btn tiny" data-pvoff="1" ${previewSec === null ? 'disabled' : ''}>✕</button></span></label>`;
}
function setPreviewSec(v, src = null) {
  previewSec = v === null || !Number.isFinite(v) ? null : Math.max(0, v);
  if (previewSec === null) resetVariants();
  for (const el of dlg?.querySelectorAll('[data-pvsec]') || []) if (el !== src) el.value = previewSec === null ? (el.type === 'range' ? '0' : '') : fmtSpanSec(previewSec);
  const off = dlg?.querySelector('[data-pvoff]');
  if (off) off.disabled = previewSec === null;
}

/** Add / remove / clear a range of a tile. / 구간 추가·삭제·지우기 */
function editSpans(el) {
  const L = layoutOf();
  const key = el.dataset.spanadd ?? el.dataset.spandel ?? el.dataset.spanclear;
  const list = (L.spans[key] || []).map((r) => r.slice());
  if (el.dataset.spanadd !== undefined) {
    const last = list[list.length - 1];
    let from = 0;
    if (last) {
      if (last[1] === null) last[1] = last[0] + 5; // an open last range gets an end; the new one starts there / 열린 마지막 구간에 끝을 주고 거기서 시작
      from = last[1];
    }
    // a monitor with views: the next view after the last range's / 보기가 있는 모니터: 직전 구간의 다음 보기
    const v = variantOf(key);
    let opt = null;
    if (v?.options.length) { const i = v.options.findIndex((x) => x[0] === last?.[2]); opt = v.options[(i + 1) % v.options.length][0]; }
    list.push([from, null, opt]);
  } else if (el.dataset.spandel !== undefined) list.splice(Number(el.dataset.si), 1);
  else list.length = 0;
  if (list.length) L.spans[key] = list; else delete L.spans[key];
  L.auto = false;
  spansOpen = true;
  renderOpts();
}

/** Expected length (s) of a recording with the current options. / 예상 길이 */
function expectedSec() {
  if (opts.length === 'fixed') return opts.fixedSec;
  if (masterMode()) return mixer.cycleLength();
  if (opts.mode === 'render' && hookOf('soundSec')) return Number(hookOf('soundSec')()) || 0; // own sound (Risset) / 자체 소리
  let nat = 0;
  try { nat = studioNaturalSec(studio) || 0; } catch { nat = 0; }
  if (!(nat > 0)) {
    const tp = activeTransport();
    const p = tp.pass?.();
    if (p) nat = p.endSec;
  }
  if (!(nat > 0)) return 0;
  const from = opts.start === 'zero' ? 0 : Math.max(0, Number(appState.transport.cueSec) || 0);
  return Math.max(0, (from >= nat - 0.05 ? nat : nat - from)) / docRate(); // heard seconds at the tempo / 템포로 들리는 초
}

/**
 * Speed of the studio's own transport (header ⏱, core/studio-tempo.js) that the video plays it at: document seconds
 * per video second. 1 where the video's sound is not the studio document (Space Master = Manager cycle, a studio
 * with its own sound — Risset scales that sound itself) or the studio has no tempo player.
 * 동영상이 스튜디오를 재생하는 속도 (헤더 ⏱ 템포): 비디오 1초당 문서 초. 자체 소리·스페이스 마스터는 1.
 */
function docRate() {
  if (masterMode() || hookOf('sound')) return 1;
  try {
    if (!tempoPlayable(studio)) return 1;
    const r = Number(playRates(studio).rate);
    return r > 0 && Number.isFinite(r) ? r : 1;
  } catch { return 1; }
}

/** Tempo the video's sound has (note under "Include sound"): Risset's own sound follows it too. / 알림용 배속 */
function shownRate() {
  if (!masterMode() && hookOf('sound') && studio === 'risset') {
    try { const r = Number(studioRates('risset').rate); return r > 0 && Number.isFinite(r) ? r : 1; } catch { return 1; }
  }
  return docRate();
}

const fmtRate = (r) => String(Math.round(r * 1000) / 1000);

function onInput(e) {
  if (e.target.dataset?.nowfs) { // live: the preview redraws the tile / 미리보기에 바로 반영
    const v = setNowFormula({ fs: Number(e.target.value) }).fs;
    const out = dlg.querySelector('[data-nowfsv]');
    if (out) out.textContent = String(v);
    return;
  }
  const el = e.target;
  if (el.dataset.pvsec) { setPreviewSec(el.value === '' ? null : Number(el.value), el); return; }
  if (el.dataset.o === 'bgColor') { opts.bgColor = el.value; applyMonitorBg(dlgHooks); return; }
  if (el.dataset.tile && FIT_KEYS.includes(el.dataset.tile)) {
    const sel = selTiles();
    if (sel.length) { layoutOf().auto = false; for (const tl of sel) setTileFit(tl, el.dataset.tile, el.value, el); }
    return;
  }
  if (el.dataset.st && el.type === 'range') {
    const def = stateDefs().find((d) => d.id === el.dataset.st);
    if (!def) return;
    def.set(Number(el.value));
    if ('videoDefault' in def) lastVideoState.set(`${studio}:${def.id}`, def.get());
    const out = dlg.querySelector(`[data-stv="${CSS.escape(def.id)}"]`);
    if (out) out.textContent = def.fmt ? def.fmt(Number(el.value)) : el.value;
  }
}

function onChange(e) {
  const el = e.target;
  if (el.dataset.nowfs) { setNowFormula({ fs: Number(el.value) }); return; }
  if (el.dataset.mon) { toggleMonitor(el.dataset.mon, el.checked); renderOpts(); return; }
  if (el.dataset.cyc !== undefined || el.dataset.cycitem !== undefined || el.dataset.cycmon !== undefined) { changeCycle(el); return; }
  if (el.dataset.spanopt !== undefined) { // a range's view / 구간의 보기
    const r = layoutOf().spans[el.dataset.spanopt]?.[Number(el.dataset.si)];
    if (r) { r[2] = el.value || null; layoutOf().auto = false; }
    return;
  }
  if (el.dataset.overlap !== undefined) { layoutOf().overlap[el.dataset.overlap] = OVERLAP_MODES.includes(el.value) ? el.value : 'fade'; layoutOf().auto = false; return; }
  if (el.dataset.span !== undefined) { // a range's from / to / 구간 시작·끝
    const L = layoutOf();
    const r = L.spans[el.dataset.span]?.[Number(el.dataset.si)];
    if (!r) return;
    const v = el.value.trim() === '' ? null : Math.max(0, Number(el.value));
    if (v !== null && !Number.isFinite(v)) return;
    if (el.dataset.se === '1') r[1] = v; else r[0] = v ?? 0;
    if (r[1] !== null && r[1] < r[0]) [r[0], r[1]] = [r[1], r[0]];
    L.auto = false;
    renderOpts();
    return;
  }
  if (el.dataset.st) {
    const def = stateDefs().find((d) => d.id === el.dataset.st);
    if (!def) return;
    if (def.type === 'toggle') def.set(el.checked);
    else if (def.type === 'select') def.set(el.value);
    else def.set(Number(el.value));
    if ('videoDefault' in def) lastVideoState.set(`${studio}:${def.id}`, def.get());
    if (stateDefs().some((d) => d.parent === def.id)) renderOpts(); // sub-options follow / 하위 옵션 갱신
    if (def.relayout) setTimeout(() => { scanMonitors(true); renderOpts(); }, 120); // monitors may have been rebuilt / 모니터가 다시 만들어졌을 수 있음
    return;
  }
  if (el.dataset.ov) { // a position menu is chosen only while its overlay is on / 위치는 체크됐을 때만
    opts.ov[el.dataset.ov] = el.checked;
    const sel = el.closest('fieldset')?.querySelector(`[data-ovpos="${el.dataset.ov}"]`);
    if (sel) sel.disabled = !el.checked;
    return;
  }
  if (el.dataset.ovpos) { opts.ovPos[el.dataset.ovpos] = el.value; return; }
  if (el.dataset.tile) {
    const sel = selTiles();
    const tl = sel[sel.length - 1];
    if (!tl) return;
    layoutOf().auto = false;
    const k = el.dataset.tile;
    if (FIT_KEYS.includes(k)) { for (const x of sel) setTileFit(x, k, el.value); syncFit(tl, k); updateResLabel(); }
    else {
      const v = clamp((Number(el.value) || 0) / 100, k === 'w' || k === 'h' ? 0.02 : 0, 1);
      const d = v - tl[k]; // x / y: every selected tile moves by the main one's step; w / h: all get the value / x·y는 같은 만큼, w·h는 같은 값
      for (const x of sel) {
        if (k === 'x' || k === 'y') x[k] = clamp(x[k] + d, 0, 1 - (k === 'x' ? x.w : x.h) * 0.02);
        else x[k] = v;
        x.w = Math.min(x.w, 1 - x.x);
        x.h = Math.min(x.h, 1 - x.y);
      }
      if (sel.length > 1) renderOpts();
    }
    return;
  }
  const k = el.dataset.o;
  if (!k) return;
  if (k === 'audio') opts.audio = el.checked;
  else if (k === 'fps' || k === 'gap') opts[k] = clamp(Number(el.value) || 0, 0, 120);
  else if (k === 'fixedSec') opts.fixedSec = clamp(Math.round(Number(el.value) || 10), 1, 1800);
  else opts[k] = el.value;
  // a new frame shape: the layout preset is laid out again for it (a hand-made layout stays) / 프레임 모양이 바뀌면 프리셋 다시 배치
  if (k === 'size') { const L = layoutOf(); if (L.tiles && L.preset && L.preset !== 'custom') { const auto = L.auto; applyPreset(L.preset); L.auto = auto; } }
  if (k === 'theme' || k === 'bgColor') applyMonitorBg(dlgHooks);
  if (k === 'size' || k === 'length' || k === 'start' || k === 'mode' || k === 'theme') renderOpts();
  else syncTempoNote();
}

// a tempo changed while the dialog is open (header ⏱, Manager tempo) / 창이 열린 채 템포가 바뀌면 알림 갱신
subscribe((e) => { if (dlg && !job && [...(e.scope || [])].some((x) => x === 'tempo' || x === 'manager')) syncTempoNote(); });

/** The notice under "Include sound" (shown only when the speed is not 1) and the length note. / 재생 속도 알림 + 길이 안내 */
function syncTempoNote() {
  if (!dlg) return;
  const r = shownRate();
  const box = dlg.querySelector('.fx-svid-tempo');
  if (box) {
    const on = Math.abs(r - 1) > 1e-6;
    box.hidden = !on;
    box.textContent = on ? t('svid.tempo', fmtRate(r)) : '';
  }
  const n = dlg.querySelector('.mgr-vid-note');
  if (n) n.textContent = t('svid.note', expectedSec());
}

async function onClick(e, hooks) {
  const el = e.target.closest('[data-v], [data-preset], [data-fill], [data-rot], [data-spanadd], [data-spandel], [data-spanclear], [data-pvoff], [data-cycview], [data-cycboxfull], [data-cycfill], [data-cycnone], [data-cycdel], [data-cycdup], [data-cycmove], [data-lp], [data-lpover], [data-lpdel]');
  if (!el && e.target === dlg && !job) { close(); return; }
  if (!el) return;
  if (el.dataset.lp) { lpApply(el.dataset.lp); applyMonitorBg(dlgHooks); renderOpts(); return; }
  if (el.dataset.lpover) { lpOverwrite(el.dataset.lpover, hooks); renderLpBar(); return; }
  if (el.dataset.lpdel) { lpDelete(el.dataset.lpdel); renderLpBar(); return; }
  if (el.dataset.spanadd !== undefined || el.dataset.spandel !== undefined || el.dataset.spanclear !== undefined) { editSpans(el); return; }
  if (el.dataset.pvoff) { setPreviewSec(null); return; }
  if (el.dataset.cycview || el.dataset.cycboxfull || el.dataset.cycfill || el.dataset.cycnone || el.dataset.cycdel !== undefined || el.dataset.cycdup !== undefined || el.dataset.cycmove !== undefined) { editCycle(el); return; }
  if (el.dataset.preset) { applyPreset(el.dataset.preset); renderOpts(); return; }
  if (el.dataset.rot !== undefined) {
    const sel = selTiles();
    if (sel.length) {
      const d = Number(el.dataset.rot);
      for (const tl of sel) tl.rot = d === 0 || d === 180 ? d : wrapDeg(fitOf(tl).rot + d); // ±90 turns from where it is / ±90은 지금 각도에서
      layoutOf().auto = false;
      syncFit(sel[sel.length - 1], 'rot');
      updateResLabel();
    }
    return;
  }
  if (el.dataset.fill) {
    const sel = selTiles();
    if (sel.length) { for (const tl of sel) { tl.fill = Number(el.dataset.fill); tl.zoom = 1; } layoutOf().auto = false; renderOpts(); }
    return;
  }
  switch (el.dataset.v) {
    case 'close': if (!job) close(); else dlg.classList.add('is-min'); break;
    case 'cancel': if (job) askStop(true); else close(); break;
    case 'min': dlg.classList.add('is-min'); break;
    case 'undo': histStep(-1); break;
    case 'redo': histStep(1); break;
    case 'presets': lpOpen = !lpOpen; renderLpBar(); break;
    case 'lpSave': { const inp = dlg.querySelector('[data-lpname]'); lpSaveCurrent(inp?.value, hooks); if (inp) inp.value = ''; renderLpBar(); break; }
    case 'front': {
      const L = layoutOf();
      for (const tl of selTiles()) { const i = L.tiles.indexOf(tl); if (i >= 0) L.tiles.push(L.tiles.splice(i, 1)[0]); }
      break;
    }
    case 'zoomPick': zoomPick = !zoomPick; renderOpts(); break;
    case 'fitReset': {
      const sel = selTiles();
      if (sel.length) { for (const tl of sel) Object.assign(tl, FIT_DEFAULT); renderOpts(); }
      break;
    }
    case 'fitAll': {
      const tl = tiles().find((x) => x.key === selKey);
      if (tl) { const f = fitOf(tl); for (const x of tiles()) Object.assign(x, f); layoutOf().auto = false; }
      break;
    }
    case 'record': if (!job) await record(hooks); else askStop(false); break;
    default: break;
  }
}

// ---- preview + layout editing / 미리보기 + 레이아웃 편집

function previewLoop() {
  cancelAnimationFrame(raf);
  const step = () => {
    if (!dlg) return;
    if (!job) {
      scanMonitors();
      const c = dlg.querySelector('#svidCanvas');
      const { w, h } = sizeOf();
      const k = Math.min(1, 960 / Math.max(w, h));
      const cw = Math.round(w * k);
      const ch = Math.round(h * k);
      if (c.width !== cw || c.height !== ch) { c.width = cw; c.height = ch; }
      const ctx = c.getContext('2d');
      ctx.save();
      ctx.scale(k, k);
      drawFrame(ctx, w, h, { preview: true });
      ctx.restore();
    }
    raf = requestAnimationFrame(step);
  };
  raf = requestAnimationFrame(step);
}

/** Pointer → frame fraction (0…1) inside the tile area. / 포인터 → 프레임 비율 */
function fracAt(e) {
  const c = e.currentTarget;
  const r = c.getBoundingClientRect();
  const { w, h } = sizeOf();
  const g = frameGeom(w, h);
  const top = g.top / h;
  const fx = (e.clientX - r.left) / r.width;
  const fy = ((e.clientY - r.top) / r.height - top) / (1 - top - g.bot / h);
  return { fx, fy, ar: (r.width / r.height) };
}

/**
 * The tile under the pointer: { tl, corner, geo } (geo = what a move / resize changes: the tile, or the shared box of
 * "Take turns", whose tl is the monitor showing in it now). Tiles hidden behind a shared box are skipped.
 * 포인터 아래 타일 (geo = 옮기기·크기 대상: 타일 또는 공유 상자; 공유 상자에 가려진 타일은 건너뜀)
 */
function hitTile(fx, fy) {
  const list = tiles();
  const cyc = cycleAt(previewSec);
  const inBox = (g) => fx >= g.x && fx <= g.x + g.w && fy >= g.y && fy <= g.y + g.h;
  const cornerOf = (g) => fx >= g.x + g.w - 0.035 && fy >= g.y + g.h - 0.035 * 1.6;
  for (let i = list.length - 1; i >= 0; i--) {
    const tl = list[i];
    if (hiddenByCycle(cyc, tl.key)) continue;
    if (inBox(tl)) return { tl, corner: cornerOf(tl), geo: tl };
  }
  if (cyc && cyc.c.place === 'frame' && inBox(cyc.c.box)) {
    const tl = list.find((x) => x.key === cyc.act[0].key);
    if (tl) return { tl, corner: cornerOf(cyc.c.box), geo: cyc.c.box, shared: true };
  }
  return null;
}

const snap = (v) => {
  const s = Math.round(v * 100) / 100;
  for (const g of [0, 0.25, 1 / 3, 0.5, 2 / 3, 0.75, 1]) if (Math.abs(s - g) < 0.012) return g;
  return s;
};

function onDown(e) {
  if (job) return;
  const { fx, fy } = fracAt(e);
  const hit = hitTile(fx, fy);
  const zoomMode = !!hit && !hit.shared && (e.altKey || zoomPick) && !hit.corner;
  const shift = !!hit && e.shiftKey && !hit.corner && !zoomMode; // Shift: a click (no move) toggles the selection, a drag pans / Shift: 클릭 = 선택 토글, 끌기 = 이동
  if (!hit) { selKey = null; selMore.clear(); }
  else if (!shift && !isSel(hit.tl.key)) { selKey = hit.tl.key; selMore.clear(); }
  else if (!shift && hit.tl.key !== selKey) { if (selKey) selMore.add(selKey); selMore.delete(hit.tl.key); selKey = hit.tl.key; } // keep the group, this one leads / 그룹 유지, 이 타일이 주 타일
  if (hit) {
    const f = fitOf(hit.tl);
    const mode = zoomMode ? 'zoom' : shift ? 'pan' : hit.corner ? 'size' : 'move';
    const g = hit.geo;
    drag = { tl: hit.tl, geo: g, shared: !!hit.shared, mode, shift, moved: false, fx, fy, x: g.x, y: g.y, w: g.w, h: g.h, panX: f.panX, panY: f.panY, cx: e.clientX, cy: e.clientY };
    if (mode === 'move' && !hit.shared) drag.group = selTiles().map((tl) => ({ tl, x: tl.x, y: tl.y }));
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  renderOpts();
}

function onMove(e) {
  const { fx, fy } = fracAt(e);
  if (!drag) {
    const hit = !job && hitTile(fx, fy);
    e.currentTarget.style.cursor = hit ? (hit.corner ? 'nwse-resize' : (e.altKey || zoomPick) ? 'crosshair' : e.shiftKey ? 'grab' : 'move') : 'default';
    return;
  }
  const dx = fx - drag.fx;
  const dy = fy - drag.fy;
  const tl = drag.geo; // the tile, or the shared box of "Take turns" / 타일 또는 공유 상자
  if (drag.mode === 'pan') {
    if (!drag.moved && Math.hypot(e.clientX - drag.cx, e.clientY - drag.cy) < 4) return; // still a click / 아직 클릭
    drag.moved = true;
    panDrag(e);
    return;
  }
  if (drag.mode === 'zoom') {
    const p = framePx(e, e.currentTarget);
    if (!drag.area) { const p0 = framePx({ clientX: drag.cx, clientY: drag.cy }, e.currentTarget); drag.area = { x0: p0.x, y0: p0.y }; }
    drag.area.x1 = p.x; drag.area.y1 = p.y;
    return;
  }
  if (drag.mode === 'move') {
    tl.x = clamp(snap(drag.x + dx), 0, 1 - tl.w);
    tl.y = clamp(snap(drag.y + dy), 0, 1 - tl.h);
    if (Math.abs(tl.x + tl.w - 1) < 0.012) tl.x = 1 - tl.w;
    if (Math.abs(tl.y + tl.h - 1) < 0.012) tl.y = 1 - tl.h;
    if (drag.group?.length > 1) { // the other selected tiles move by the same step, all kept in the frame / 다른 선택 타일도 같은 만큼 (프레임 안에서)
      let ddx = tl.x - drag.x; let ddy = tl.y - drag.y;
      for (const g of drag.group) { ddx = clamp(ddx, -g.x, 1 - g.tl.w - g.x); ddy = clamp(ddy, -g.y, 1 - g.tl.h - g.y); }
      for (const g of drag.group) { g.tl.x = g.x + ddx; g.tl.y = g.y + ddy; }
    }
  } else {
    tl.w = clamp(snap(drag.x + drag.w + dx) - tl.x, 0.04, 1 - tl.x);
    tl.h = clamp(snap(drag.y + drag.h + dy) - tl.y, 0.04, 1 - tl.y);
  }
}

/** Shift-drag: the monitor follows the pointer (pan in the direction of its overflow). / Shift-끌기 = 이동 */
function panDrag(e) {
  const tl = drag.tl;
  const cv = canvasOf(tl.key);
  if (!cv || !cv.width) return;
  const r = e.currentTarget.getBoundingClientRect();
  const { w: W, h: H } = sizeOf();
  const px = W / r.width; // screen px → frame px / 화면 → 프레임 픽셀
  const b = { w: drag.geo.w * W, h: drag.geo.h * H }; // the box it shows in (its tile, or the shared box) / 보이는 상자
  const m = fitRect(cv.width, cv.height, 0, 0, b.w, b.h, { ...tl, panX: 0, panY: 0 });
  // dx = (dw − w)(1 + pan)/2 → d(pan) = 2·d(x) / (dw − w); dragging moves the picture with the pointer
  const sx = b.w - m.bw;
  const sy = b.h - m.bh;
  if (Math.abs(sx) > 1) tl.panX = clamp(drag.panX + (2 * (e.clientX - drag.cx) * px) / sx, -1, 1);
  if (Math.abs(sy) > 1) tl.panY = clamp(drag.panY + (2 * (e.clientY - drag.cy) * px) / sy, -1, 1);
}

/** Wheel over a tile: zoom its monitor. / 타일 위 휠 = 확대 */
function onWheel(e) {
  if (job) return;
  const { fx, fy } = fracAt(e);
  const hit = hitTile(fx, fy);
  if (!hit) return;
  e.preventDefault();
  hit.tl.zoom = clamp(Math.round(fitOf(hit.tl).zoom * Math.exp(-e.deltaY * 0.0015) * 100) / 100, 1, 8);
  layoutOf().auto = false;
  if (!isSel(hit.tl.key)) { selKey = hit.tl.key; selMore.clear(); renderOpts(); return; }
  if (selKey !== hit.tl.key) return;
  syncFit(hit.tl, 'zoom');
  updateResLabel();
}

function onUp() {
  if (!drag) return;
  if (drag.mode === 'pan' && drag.shift && !drag.moved) { // Shift-click: add / remove this tile / Shift-클릭: 선택에 넣기·빼기
    const key = drag.tl.key;
    if (!selKey) selKey = key;
    else if (key === selKey) { const nx = [...selMore][0] ?? null; selMore.delete(nx); selKey = nx; }
    else if (selMore.has(key)) selMore.delete(key);
    else selMore.add(key);
    drag = null;
    renderOpts();
    return;
  }
  if (drag.mode === 'pan') { drag = null; renderOpts(); return; }
  if (drag.mode === 'zoom') {
    const a = drag.area;
    if (a && a.x1 != null && zoomToArea(drag.tl, a.x0, a.y0, a.x1, a.y1)) { zoomPick = false; layoutOf().auto = false; }
    drag = null;
    renderOpts();
    return;
  }
  if (!drag.shared) layoutOf().preset = 'custom';
  drag = null;
  layoutOf().auto = false;
  renderOpts();
}

// ==========================================================================
// Recording / 녹화
// ==========================================================================

function setBusy(on) {
  if (!dlg) return;
  for (const el of dlg.querySelectorAll('#svidOpts input, #svidOpts select, #svidOpts button')) el.disabled = on || el.dataset.off === '1'; // a sub-option whose parent is off stays off / 상위가 꺼진 하위 옵션은 비활성 유지
  dlg.classList.toggle('busy', on);
  histButtons();
  const rec = dlg.querySelector('[data-v="record"]');
  if (rec) rec.textContent = on ? `■ ${t('svid.stop')}` : `● ${t('svid.record')}`;
  const cancel = dlg.querySelector('[data-v="cancel"]');
  if (cancel) cancel.textContent = on ? t('svid.cancel') : t('svid.close');
  const min = dlg.querySelector('[data-v="min"]');
  if (min) min.hidden = !on;
}

/** Progress everywhere: dialog bar, % and status, floating badge. / 진행률 표시 (창 + 배지) */
function progress(frac, text) {
  const pct = Math.floor(clamp(frac, 0, 1) * 100);
  const bar = dlg?.querySelector('#svidBar');
  if (bar) bar.style.width = `${pct}%`;
  const p = dlg?.querySelector('#svidPct');
  if (p) p.textContent = `${pct}%`;
  const st = dlg?.querySelector('#svidStatus');
  if (st) st.textContent = text;
  showVideoProgress({
    label: studioName(studio),
    frac,
    text,
    onStop: job ? () => askStop(false) : null,
    onShow: dlg?.classList.contains('is-min') ? () => dlg?.classList.remove('is-min') : null,
  });
}

async function record(hooks) {
  if (!tiles().length) { hooks?.showToast?.(t('svid.noMonitor'), 'error'); return; }
  if (opts.mode === 'render' && offlineVideoAvailable()) { await renderOffline(hooks); return; }
  const fmt = supportedFormats().find((f) => f.id === opts.format) || supportedFormats()[0];
  const { w: W, h: H } = sizeOf();
  const fixed = opts.length === 'fixed';
  const expect = expectedSec();
  if (!fixed && !(expect > 0)) { hooks?.showToast?.(t('svid.noAudioPlay'), 'error'); return; }
  job = { cancelled: false, stopped: false, tracks: [], nodes: [], prev: {} };
  setBusy(true);
  progress(0, t('svid.preparing'));
  const actx = await ensureAudioCtx();
  stopAllAudio();
  job.unsharp = await sharpenMonitors(hooks, (st) => progress(0, st));
  setCueHidden(true); // one line on the monitors: the playhead / 모니터에는 플레이헤드 하나만
  // transport set-up for the recording (put back afterwards) / 녹화용 트랜스포트 설정 (나중에 복원)
  job.prev = { loop: appState.transport.loop, cue: appState.transport.cueSec };
  const patch = {};
  if (!fixed && appState.transport.loop) patch.loop = false;
  if (opts.start === 'zero') patch.cueSec = 0;
  if (Object.keys(patch).length) setTransport(patch);

  const canvas = dlg.querySelector('#svidCanvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  const vStream = canvas.captureStream(opts.fps);
  job.tracks.push(...vStream.getVideoTracks());
  const out = getMasterOutput();
  if (opts.audio && out) {
    const dest = actx.createMediaStreamDestination();
    out.connect(dest);
    job.nodes.push([out, dest]);
    job.tracks.push(...dest.stream.getAudioTracks());
  }
  const rec = new MediaRecorder(new MediaStream(job.tracks), { mimeType: fmt.mime, videoBitsPerSecond: Math.round(clamp(W * H * opts.fps * 0.12, 2e6, 60e6)), audioBitsPerSecond: 256000 });
  const chunks = [];
  rec.ondataavailable = (ev) => { if (ev.data && ev.data.size) chunks.push(ev.data); };
  const done = new Promise((resolve) => { rec.onstop = resolve; });
  job.rec = rec;
  drawFrame(ctx, W, H);
  rec.start(1000);

  const tp = activeTransport();
  job.tp = tp;
  let started = false;
  try { started = (await tp.togglePlay()) !== false && tp.isPlaying(); } catch (err) { console.error(err); }
  if (!started && !fixed) { stopJob(true); hooks?.showToast?.(t('svid.noAudioPlay'), 'error'); }
  else if (!started) hooks?.showToast?.(t('svid.noAudio'), 'info');
  let total = fixed ? opts.fixedSec : expect;
  const pass = tp.pass?.();
  if (!fixed && pass && pass.endSec > pass.fromSec) total = pass.endSec - pass.fromSec;
  const t0 = performance.now();
  job.t0 = t0;
  let endAt = null;

  const tick = () => {
    if (!job || job.stopped) return;
    scanMonitors();
    const el = (performance.now() - t0) / 1000;
    drawFrame(ctx, W, H, { timeSec: fixed ? el : null });
    const playing = started && tp.isPlaying();
    if (fixed) {
      if (el >= total) { finish(); return; }
      progress(el / total, t('svid.recording', Math.floor((el / total) * 100), el.toFixed(1), total.toFixed(1)));
    } else {
      if (!playing && el > 0.3 && endAt === null) endAt = el;
      const frac = endAt !== null ? 1 : Math.min(0.99, el / Math.max(0.1, total));
      progress(frac, t('svid.recording', Math.floor(frac * 100), Math.min(el, total).toFixed(1), total.toFixed(1)));
      if (endAt !== null && el - endAt > 0.35) { finish(); return; } // short tail for the release / 릴리스 꼬리
    }
    job.raf = requestAnimationFrame(tick);
  };
  const finish = () => stopJob(false);
  job.raf = requestAnimationFrame(tick);
  await done;

  const j = job;
  job = null;
  cleanup(j);
  setBusy(false);
  if (j.cancelled) {
    progress(0, t('svid.cancelled'));
    hideVideoProgress(1500);
    renderOpts();
    return;
  }
  progress(1, t('svid.saving'));
  const blob = new Blob(chunks, { type: fmt.mime.split(';')[0] });
  const secs = (j.endSec ?? 0).toFixed(1);
  const filename = `Flexatone_${studio}_${W}x${H}_${secs}s.${fmt.ext}`;
  triggerDownload(blob, filename);
  const mb = (blob.size / 1048576).toFixed(1);
  progress(1, t('svid.done', filename, mb));
  hooks?.showToast?.(t('svid.done', filename, mb));
  hideVideoProgress(4000);
  dlg?.classList.remove('is-min');
  renderOpts();
}

/**
 * Stop asked from a button: when it throws work away (an offline render, or Cancel), ask first. A live recording's
 * Stop keeps what was recorded, so it stops at once. / 버리는 정지(오프라인 렌더, 취소)는 먼저 확인
 */
async function askStop(cancel) {
  if (!job || job.stopped) return;
  if ((job.offline || cancel) && !(await confirmVideoStop())) return;
  stopJob(cancel);
}

/** Stop recording (cancel = discard). / 녹화 정지 (cancel = 버림) */
function stopJob(cancel) {
  if (!job || job.stopped) return;
  if (job.offline) { job.cancelled = true; return; } // the render loop ends itself / 렌더 루프가 스스로 끝냄
  job.stopped = true;
  job.cancelled = cancel;
  job.endSec = job.rec ? (performance.now() - (job.t0 ?? performance.now())) / 1000 : 0;
  cancelAnimationFrame(job.raf);
  try { if (job.tp?.isPlaying()) job.tp.stop(); } catch (err) { console.error(err); }
  if (job.rec && job.rec.state !== 'inactive') job.rec.stop();
  else if (!job.rec) { const j = job; job = null; cleanup(j); setBusy(false); }
}

/** Views drawn for the frames: the monitors as the document says again. / 프레임용 보기 → 문서대로 되돌림 */
function resetVariants() {
  for (const d of variantDefs()) { try { d.draw(null); } catch (err) { console.error(err); } }
}

function cleanup(j) {
  resetVariants();
  if (!j) return;
  setCueHidden(false);
  if (j.unsharp) { j.unsharp(); j.unsharp = null; }
  cancelAnimationFrame(j.raf);
  for (const [a, b] of j.nodes) { try { a.disconnect(b); } catch { /* already gone */ } }
  for (const tr of j.tracks) { try { tr.stop(); } catch { /* ignore */ } }
  const patch = {};
  if (j.prev && 'loop' in j.prev && appState.transport.loop !== j.prev.loop) patch.loop = j.prev.loop;
  if (j.prev && opts.start === 'zero' && Number.isFinite(j.prev.cue)) patch.cueSec = j.prev.cue;
  if (Object.keys(patch).length) setTransport(patch);
}

// ==========================================================================
// Offline render (default): every frame drawn for its own time, H.264 + AAC MP4 (ui/video-encode.js)
// 오프라인 렌더 (기본): 프레임마다 그 시각을 그려 H.264 + AAC MP4로
// ==========================================================================

/** The Space Studio showing the Space Master: the sound is the Manager cycle. / 스페이스 마스터 표시 중 */
function masterMode() {
  try { return studio === 'space' && getSpaceDocTarget() === 'master'; } catch { return false; }
}

/** The studio's sound, offline, with the output stage (what the WAV export gives). / 스튜디오 소리 (오프라인) */
async function renderStudioAudio(seconds) {
  const own = hookOf('sound'); // a studio with its own sound for the video (Risset: endless field) / 자체 소리
  if (own && !masterMode()) return own({ seconds });
  if (masterMode()) { const r = await mixer.exportCycleWav({ download: false }); return r.ok ? r.buffer : null; }
  if (Math.abs(docRate() - 1) > 1e-9) return renderTempoBuffer(studio, 48000); // at the set playback speed, as the header Play / 설정 재생 속도로
  if (studio === 'space') return renderSpaceBuffer({ params: getSpaceParams() });
  const r = await awaitInstanceBuffer({ target: `@${studio}`, content: 'doc', sampleRate: 48000 });
  return r?.buffer ? applyOutputStage(r.buffer) : null;
}

/** Part of a buffer from `from` seconds, `dur` long (silence-padded). / 버퍼 일부 */
function sliceBuffer(buf, from, dur) {
  if (!buf) return null;
  const sr = buf.sampleRate;
  const a = Math.max(0, Math.round(from * sr));
  const n = Math.max(1, Math.round(dur * sr));
  const out = new AudioBuffer({ length: n, numberOfChannels: buf.numberOfChannels, sampleRate: sr });
  for (let c = 0; c < buf.numberOfChannels; c++) out.getChannelData(c).set(buf.getChannelData(c).subarray(a, Math.min(buf.length, a + n)));
  return out;
}

// ---- monitor resolution / 모니터 해상도

let dprDesc = null; // the window's own devicePixelRatio, while it is raised / 올리는 동안 원래 값
let realDpr = 1; // the screen's ratio, read before raising it / 올리기 전 화면 배율
const screenDpr = () => (dprDesc ? realDpr : globalThis.devicePixelRatio) || 1;
const fmtScale = (k) => (Math.round(k * 10) / 10).toString();

/**
 * Pixel ratio at which every chosen monitor has at least the pixels its tile shows in the video (never below
 * the screen's), capped so no studio canvas passes 8192 px a side or 36 Mpx. / 타일이 보여주는 픽셀만큼의 배율
 */
function sharpScale() {
  const { w: W, h: H } = sizeOf();
  let need = screenDpr();
  for (const tl of tiles()) {
    const cv = canvasOf(tl.key);
    if (!cv || !cv.clientWidth || !cv.clientHeight) continue;
    const b = tileBoxIn(tl, W, H);
    const r = fitRect(cv.width || 1, cv.height || 1, b.x, b.y, b.w, b.h, tl);
    // only what is in the tile counts (a zoomed monitor overflows it) / 타일 안에 보이는 부분 기준
    need = Math.max(need, r.dw / cv.clientWidth, r.dh / cv.clientHeight);
  }
  let cap = 16;
  // only the chosen monitors are drawn (the others are masked, ui/frame-mask.js) / 고른 모니터만 그림
  const chosen = new Set(tiles().map((tl) => canvasOf(tl.key)));
  for (const m of monitors) {
    if (!chosen.has(m.canvas)) continue;
    const cw = m.canvas.clientWidth; const ch = m.canvas.clientHeight;
    if (!cw || !ch) continue;
    cap = Math.min(cap, 8192 / Math.max(cw, ch), Math.sqrt(36e6 / (cw * ch)));
  }
  return Math.max(screenDpr(), Math.min(Math.ceil(need * 4) / 4, cap));
}

/**
 * Raise devicePixelRatio to `k` and redraw the studio, so its canvases get the pixels; returns the undo.
 * devicePixelRatio를 k로 올리고 다시 그림 (캔버스 픽셀이 늘어남); 되돌리는 함수를 돌려줌.
 */
async function sharpenMonitors(hooks, onStatus) {
  if (opts.res !== 'match' || dprDesc) return null;
  scanMonitors(true);
  const k = sharpScale();
  if (!(k > screenDpr() + 0.01)) return null;
  onStatus?.(t('svid.resPrep'));
  realDpr = globalThis.devicePixelRatio || 1;
  dprDesc = Object.getOwnPropertyDescriptor(window, 'devicePixelRatio') || { own: false };
  try { Object.defineProperty(window, 'devicePixelRatio', { configurable: true, get: () => k }); } catch (err) { console.error(err); dprDesc = null; return null; }
  try { hooks?.renderNow?.(['all']); } catch (err) { console.error(err); }
  await new Promise((r) => setTimeout(r, 150)); // canvases that draw on the next frame / 다음 프레임에 그리는 캔버스
  scanMonitors(true);
  return () => {
    const d = dprDesc;
    dprDesc = null;
    try {
      if (d && d.own === false) delete window.devicePixelRatio;
      else if (d) Object.defineProperty(window, 'devicePixelRatio', d);
    } catch (err) { console.error(err); }
    try { hooks?.renderNow?.(['all']); } catch (err) { console.error(err); }
    setTimeout(() => scanMonitors(true), 150);
  };
}

let lastMasked = null; // the monitor list the mask was made from / 가림을 만든 모니터 목록

/** Mask every monitor canvas of the studio that no tile shows. / 타일에 없는 모니터 캔버스를 가림 */
function maskUnchosen() {
  const list = scanMonitors(true);
  const chosen = new Set(tiles().map((tl) => canvasOf(tl.key)).filter(Boolean));
  setFrameMask(list.filter((m) => !m.extra && !chosen.has(m.canvas)).map((m) => m.canvas));
  lastMasked = list;
}

async function renderOffline(hooks) {
  const { w: W, h: H } = sizeOf();
  const fps = opts.fps;
  const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 16);
  const file = (getProjectFileName() || '').replace(/\.json$/i, '');
  const base = `${file ? `${file}_` : 'Flexatone_'}${masterMode() ? 'SpaceMaster' : studio}_${W}x${H}_${stamp}`;
  // the save window must open inside the click / 저장 창은 클릭 안에서
  const handle = await pickSaveTarget(`${base}.mp4`);
  if (handle === 'cancel') return;
  job = { cancelled: false, stopped: false, offline: true, tracks: [], nodes: [], prev: { cue: appState.transport.cueSec } };
  setBusy(true);
  stopAllAudio();
  if (masterMode()) mixer.stopAllManager();
  const ownSound = !masterMode() && !!hookOf('sound');
  const from = masterMode() || hookOf('noCue') || opts.start === 'zero' ? 0 : Math.max(0, Number(appState.transport.cueSec) || 0);
  // the studio's playback speed: the sound is rendered at it and frame tt shows document second from + tt·R
  // 재생 속도: 소리를 그 속도로 렌더하고, 프레임 tt는 문서 시각 from + tt·R
  const R = docRate();
  const fromA = from / R; // the start in the rendered sound / 렌더된 소리 안의 시작
  // the playhead moves every frame: no autosave until the end (each one copies the whole project)
  // 프레임마다 재생 위치가 바뀌므로 끝날 때까지 자동 저장 중지 (매번 프로젝트 전체를 복사함)
  const resumeAutosave = suspendAutosave();
  let prepared = false;
  let unsharp = null;
  let bandsFed = false;
  try {
    progress(0, t('svid.rAudio'));
    // Sound first, saved as a WAV and kept for the next render of the same document / 소리 먼저 — WAV로 저장, 다음 렌더에 재사용
    let audio = null;
    // the output bands among the tiles: they are fed the rendered sound (no live analyzer while rendering)
    // 출력 분석 대역이 타일에 있으면 렌더된 소리를 분석해 채움 (렌더 중엔 실시간 분석기가 없음)
    const bandsCv = outputBandsCanvas();
    const wantBands = !!bandsCv && tiles().some((tl) => canvasOf(tl.key) === bandsCv);
    if (opts.audio || opts.length === 'play' || wantBands) {
      // the Space Master's sound is the Manager cycle: the same key as the Manager video / 스페이스 마스터 소리 = 매니저 사이클
      // own sound: as long as the video (fixed length) or the studio's own length / 자체 소리: 고정 길이 또는 스튜디오 길이
      const ownSec = ownSound ? (opts.length === 'fixed' ? opts.fixedSec : Number(hookOf('soundSec')?.()) || 15) : 0;
      const key = await videoSoundKey(masterMode() ? { cycle: true } : ownSound ? { studio, sec: ownSec, own: hookOf('soundKey')?.() ?? null } : Math.abs(R - 1) > 1e-9 ? { studio, rate: R } : { studio });
      const got = await soundForVideo({ key, render: () => renderStudioAudio(ownSec), wavName: `${base}.wav`, onStatus: (s) => progress(0.03, s) });
      audio = got.buffer;
    }
    if (job.cancelled) throw new Error('cancelled');
    if (wantBands && audio) {
      beginOfflineLoudness(audio, fromA);
      resetOutputHistory();
      bandsFed = true;
    }
    let dur = opts.length === 'fixed' ? opts.fixedSec : (audio ? audio.duration - fromA : expectedSec());
    if (!(dur > 0.05)) throw new Error(t('svid.noAudioPlay'));
    dur = Math.min(dur, 3600);
    audio = opts.audio && audio ? sliceBuffer(audio, fromA, dur) : null;
    // the studio's own preparation (Space: emphasis envelopes, once — not per frame) / 스튜디오 준비 (스페이스: 강조 엔벨로프)
    const prepare = hookOf('prepare');
    if (prepare) {
      prepared = true;
      await prepare({ onStatus: (s) => progress(0.04, s), cancelled: () => !job || job.cancelled, duration: dur * R, from });
    }
    if (job.cancelled) throw new Error('cancelled');
    // Only the chosen monitors are drawn for each frame; the studio's other monitor canvases are left as they are
    // until the end (ui/frame-mask.js). / 프레임마다 고른 모니터만 그림, 나머지 모니터 캔버스는 끝날 때까지 그대로
    maskUnchosen();
    unsharp = await sharpenMonitors(hooks, (st) => progress(0.045, st));
    setCueHidden(true);
    const canvas = dlg.querySelector('#svidCanvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');
    const nFrames = Math.max(1, Math.round(dur * fps));
    const res = await renderVideoOffline({
      W, H, fps, duration: dur, canvas, audio,
      cancelled: () => !job || job.cancelled,
      draw: async (i, tt) => {
        const T = from + tt * R;
        // the frame is drawn as if playing at T: the playhead (not the cue) moves, its dots show and the
        // window follows it, as set in Settings / 재생 중인 것처럼: 플레이헤드·만나는 점·창 따라가기 (설정 그대로)
        setTransport({ playing: true, playheadSec: T });
        if (prepared) hookOf('seek')?.(T); // a studio whose picture runs on its own clock (Risset) / 자체 시계로 그리는 스튜디오
        const ep = followEpoch();
        try { hooks?.renderNow?.(['transport']); } catch (err) { console.error(err); }
        await Promise.resolve(); await Promise.resolve(); // let a scheduled follow move the window / 예약된 따라가기 실행
        if (followEpoch() !== ep) { try { hooks?.renderNow?.(['all']); } catch (err) { console.error(err); } }
        if (bandsFed) { advanceOfflineLoudness(fromA + tt); drawOutputMetersNow(); }
        if (scanMonitors() !== lastMasked) maskUnchosen(); // the studio rebuilt its monitors / 모니터가 새로 만들어짐
        drawFrame(ctx, W, H, { timeSec: T });
      },
      onProgress: (f, phase) => {
        if (phase === 'mux') progress(0.99, t('svid.rMux'));
        else { const p = 0.05 + f * 0.93; progress(p, t('svid.rFrames', Math.floor(p * 100), Math.round(f * nFrames), nFrames)); }
      },
    });
    if (!res) throw new Error('cancelled');
    const name = `${base}.${res.ext}`;
    const where = await saveBlob(res.blob, name, res.ext === 'mp4' ? handle : null);
    const mb = (res.blob.size / 1048576).toFixed(1);
    progress(1, t('svid.saved', where, mb));
    hooks?.showToast?.(t('svid.saved', where, mb));
    hideVideoProgress(5000);
  } catch (err) {
    if (String(err?.message) === 'cancelled') { progress(0, t('svid.cancelled')); hideVideoProgress(1500); }
    else { console.error('[Flexatone] video render:', err); progress(0, t('svid.renderFail', err?.message || err)); hooks?.showToast?.(t('svid.renderFail', err?.message || err), 'error'); hideVideoProgress(); }
  } finally {
    const prev = job?.prev;
    job = null;
    setFrameMask(null); // before the full redraw below / 아래 전체 다시 그리기 전에 해제
    lastMasked = null;
    if (unsharp) unsharp();
    if (bandsFed) { endOfflineLoudness(); resetOutputHistory(); drawOutputMetersNow(); }
    if (prepared) { try { hookOf('release')?.(); } catch (err) { console.error(err); } }
    resetVariants();
    setCueHidden(false);
    setTransport({ playing: false, playheadSec: -1, ...(prev && Number.isFinite(prev.cue) ? { cueSec: prev.cue } : {}) });
    try { hooks?.renderNow?.(['transport']); } catch (err) { console.error(err); }
    resumeAutosave();
    setBusy(false);
    dlg?.classList.remove('is-min');
    renderOpts();
  }
}
