/**
 * Flexatone — ui/view-rotation.js
 * Layer 4 (ui): "⟳ View rotation" of the shared Timeline monitor — the 3-D view of the studio turns over time
 * about the X / Y / Z axes (Space: the perspective view; Chaos: the 3D portrait). View only, never the sound.
 *   ⟳ View rotation (Timeline header) → X / Y / Z lanes at the top of the Timeline, in degrees.
 *   Lanes use the automation gestures (ui/automation.js): double-click = add a node, drag = time + angle,
 *   click the line = curve the segment (◇), two-finger click = remove; the selected node's time and angle
 *   are typed (or stepped ▲ / ▼) under the Timeline.
 *   Presets write the nodes of the three lanes for the length of the Timeline (one undo step).
 *   The 3-D view shows the rotation at the playhead while playing, at the cue while stopped, and at each frame's
 *   time in a video export (the monitors are drawn at that time). Model and maths: core/view-rotation.js.
 *   Studios without a 3-D view keep the button, switched off, with the reason.
 * 계층 4 (ui): 공용 타임라인의 "⟳ 시점 회전" — 스튜디오의 3D 뷰가 시간에 따라 X / Y / Z 축으로 회전 (보기 전용).
 * 타임라인 맨 위의 X / Y / Z 레인(도)을 오토메이션과 같은 조작으로 편집: 더블클릭 = 노드 추가, 드래그 = 시간·각도,
 * 선 클릭 = 곡선화, 두 손가락 클릭 = 제거, 선택한 노드는 타임라인 아래에서 직접 입력. 프리셋은 세 레인의 노드를 씀.
 * 재생 중에는 재생 헤드, 정지 중에는 큐, 동영상 내보내기에서는 각 프레임 시각의 회전을 보여 줌.
 */

import { t, I18N } from '../core/i18n.js';
import { appState, dispatch } from '../core/state.js';
import { clamp, roundTo } from '../core/math-utils.js';
import { AUTOMATION_KEY } from '../core/automation.js';
import { HELP_DB } from './option-inspector.js';
import { lanesOf, selectLane, selectedLaneId } from './automation.js';
import { VIEW_AXES, VIEW_RANGES, VIEW_COLORS, VIEW_PRESETS, VIEW_TOOL, VIEW_PERIOD, VIEW_LOCKS, viewLanesOf, viewLaneTime, laneRotationAt, viewPoseOf, setViewPose, turnPose, nearestEuler, putNode, view3dOf, viewKeyOf, viewSettingsOf, makeViewLane, rangeFor, TOUR_TIME, TOUR_ENDS, TOUR_MAX_STOPS, normalizeTour, tourPlanesOf, tourLength } from '../core/view-rotation.js';

Object.assign(I18N.en, {
  'vr.title': 'View rotation',
  'vr.btn': '⟳ View rotation',
  'vr.btnTip': 'Turn the 3-D view over time about the X / Y / Z axes (also in the video export)',
  'vr.none': 'This studio has no 3-D view to turn.',
  'vr.axes': 'Axes',
  'vr.axisTip': (a) => `${a} axis: show its lane in the Timeline (double-click the lane to add a node)`,
  'vr.on': 'On = this axis turns the view',
  'vr.show': 'Show / hide the lane',
  'vr.del': 'Delete this lane (undo brings it back)',
  'vr.range': 'Angle span',
  'vr.extent': 'Extent',
  'vr.extentTip': 'Whole timeline: the lanes run once over the timeline. Repeat: the first N seconds of the lanes repeat until the end.',
  'vr.mode.timeline': 'Whole timeline',
  'vr.mode.loop': 'Repeat every',
  'vr.period': 'seconds per repeat',
  'vr.sec': 's',
  'vr.lock': 'Listener',
  'vr.lockTip': 'Lock the 3-D view to the listener: when the listener turns, the scene turns the other way about the listener, so its front keeps one direction on screen. Yaw = heading only; Yaw · pitch · roll = the whole head frame. The X / Y / Z lanes and the orbit drag are added on top.',
  'vr.lock.off': 'Free',
  'vr.lock.yaw': 'Lock to yaw',
  'vr.lock.full': 'Lock to yaw · pitch · roll',
  'vr.follow': 'Centre on listener',
  'vr.followTip': 'The view looks at the listener: it stays in the middle when it moves.',
  'vr.preset': 'Preset',
  'vr.master': 'Space Master',
  'vr.rangeTip': 'Angle span of the selected lane (none selected: all three). 360° = one full turn',
  'vr.presets': 'Presets',
  'vk.btn': '◆ Key',
  'vk.btnTip': 'Pose keys: drag the 3D view to turn it, then ✓ Set writes the pose as X / Y / Z rotation nodes at the playhead (Timeline ⟳ View rotation). Move the playhead and repeat for the next key.',
  'vk.hint': 'Drag the view to turn it, then ✓ Set',
  'vk.at': (s) => `at ${s.toFixed(2)} s`,
  'vk.set': '✓ Set key',
  'vk.setTip': 'Write this pose as X / Y / Z nodes at the playhead (a node already there is replaced). One undo step.',
  'vk.cancel': '✕',
  'vk.cancelTip': 'Drop the turn not yet set (back to the lanes)',
  'vk.done': (s) => `View key set at ${s.toFixed(2)} s`,
  'vk.tour': 'The axis tour is on — it replaces the rotation lanes. Turn it off to set keys.',
  'vk.only3d': 'Keys turn the 3D projection — choose 3D.',
  'vr.presetTip': 'Writes the X / Y / Z lanes for the whole Timeline — or for one repeat (replaces their nodes; undo brings them back)',
  'vr.clear': 'Clear',
  'vr.clearTip': 'Remove every node of the three lanes (the view stops turning)',
  'vr.hidden': 'The 3-D view is not on screen.',
  'vr.reveal': 'Show the 3-D view',
  'vr.hint': 'Double-click a lane: add a node · drag: time + angle · click the line: curve it · two-finger click: remove. Stopped = the view shows the cue\'s rotation.',
  'vr.applied': (name, sec) => `View rotation “${name}” over ${sec.toFixed(1)} s`,
  'vr.p.drift': 'Slow drift 45°',
  'vr.p.turntable': 'Turntable 360°',
  'vr.p.sway': 'Sway ±20°',
  'vr.p.orbitNod': 'Turn + nod',
  'vr.p.wobble': 'Wobble (3 axes)',
  'vr.p.accel': 'Accelerating spin',
  'vr.p.tumble': 'Tumble (3 axes)',
  'vt.title': 'Axis tour',
  'vt.on': 'Turn the 3-D view from one axis view to the next',
  'vt.tip': 'The 3-D view rests at each stop with that plane flat on screen, then turns smoothly to the next one (also in the video export). While it is on it replaces the X / Y / Z rotation lanes and the turn sliders.',
  'vt.stop.home': '3D (the view as set)',
  'vt.stop.xy': 'x–y plane (x →, y ↑)',
  'vt.stop.xz': 'x–z plane (x →, z ↑)',
  'vt.stop.yz': 'y–z plane (y →, z ↑)',
  'vt.stop.gone': (id) => `${id} — not available now (passed over)`,
  'vt.remove': '— remove this stop —',
  'vt.add': '+ Add a stop…',
  'vt.rest': 'rest',
  'vt.restTip': 'Seconds the view rests at this stop (empty = the Rest time below)',
  'vt.move': 'Move',
  'vt.moveTip': 'Seconds one turn from a stop to the next takes (smooth start and stop)',
  'vt.hold': 'Rest',
  'vt.holdTip': 'Seconds the view rests at a stop that has no time of its own',
  'vt.end': 'At the end',
  'vt.end.repeat': 'Repeat (turn back to the first stop)',
  'vt.end.stay': 'Stay at the last stop',
  'vt.total': (one, len) => `One pass ${one.toFixed(1)} s · piece ${len.toFixed(1)} s`,
  'vt.fit': 'Fit to the piece',
  'vt.fitTip': 'Set the Move time so that one pass takes exactly the length of the piece',
  'vt.fitNo': 'The rests alone are longer than the piece — shorten them first.',
});
Object.assign(I18N.ko, {
  'vr.title': '시점 회전',
  'vr.btn': '⟳ 시점 회전',
  'vr.btnTip': '3D 뷰를 시간에 따라 X / Y / Z 축으로 회전합니다 (동영상 내보내기에도 적용)',
  'vr.none': '이 스튜디오에는 회전할 3D 뷰가 없습니다.',
  'vr.axes': '축',
  'vr.axisTip': (a) => `${a}축: 타임라인에 레인 표시 (레인을 더블클릭하면 노드 추가)`,
  'vr.on': '켜짐 = 이 축이 시점을 회전',
  'vr.show': '레인 보이기 / 숨기기',
  'vr.del': '이 레인 삭제 (실행 취소로 복구)',
  'vr.range': '각도 폭',
  'vr.extent': '적용 범위',
  'vr.extentTip': '전체 타임라인: 레인이 타임라인 전체에 걸쳐 한 번 진행. 반복: 레인의 처음 N초가 끝까지 반복.',
  'vr.mode.timeline': '전체 타임라인',
  'vr.mode.loop': '반복 주기',
  'vr.period': '한 번 반복하는 시간(초)',
  'vr.sec': '초',
  'vr.lock': '청취자',
  'vr.lockTip': '3D 뷰를 청취자에 고정: 청취자가 돌면 장면이 청취자를 중심으로 반대로 돌아, 청취자의 정면이 화면에서 한 방향을 유지합니다. 요 = 헤딩만, 요·피치·롤 = 머리 좌표계 전체. X / Y / Z 레인과 오비트 드래그는 그 위에 더해집니다.',
  'vr.lock.off': '고정 안 함',
  'vr.lock.yaw': '요에 고정',
  'vr.lock.full': '요·피치·롤에 고정',
  'vr.follow': '청취자를 중심에',
  'vr.followTip': '뷰가 청취자를 바라봅니다: 청취자가 움직여도 가운데에 있습니다.',
  'vr.preset': '프리셋',
  'vr.master': '스페이스 마스터',
  'vr.rangeTip': '선택한 레인의 각도 범위 (선택이 없으면 셋 다). 360° = 한 바퀴',
  'vr.presets': '프리셋',
  'vk.btn': '◆ 키',
  'vk.btnTip': '포즈 키: 3D 뷰를 드래그해 돌린 뒤 ✓ 확정을 누르면 그 자세가 재생 위치에 X / Y / Z 회전 노드로 기록됩니다 (타임라인 ⟳ 시점 회전). 재생 위치를 옮겨 다음 키를 반복.',
  'vk.hint': '뷰를 드래그해 돌린 뒤 ✓ 확정',
  'vk.at': (s) => `${s.toFixed(2)}초`,
  'vk.set': '✓ 확정',
  'vk.setTip': '이 자세를 재생 위치에 X / Y / Z 노드로 기록 (그 자리의 노드는 대체). 실행 취소 한 단계.',
  'vk.cancel': '✕',
  'vk.cancelTip': '아직 확정하지 않은 회전을 버림 (레인 값으로 돌아감)',
  'vk.done': (s) => `${s.toFixed(2)}초에 시점 키를 기록했습니다`,
  'vk.tour': '축 정렬 순회가 켜져 있어 회전 레인을 대신합니다. 키를 찍으려면 순회를 끄세요.',
  'vk.only3d': '키는 3D 투영을 돌립니다 — 3D를 고르세요.',
  'vr.presetTip': '타임라인 전체 길이(반복 모드에서는 한 주기)에 맞춰 X / Y / Z 레인을 씁니다 (기존 노드 대체, 실행 취소로 복구)',
  'vr.clear': '지우기',
  'vr.clearTip': '세 레인의 노드를 모두 제거 (회전 멈춤)',
  'vr.hidden': '3D 뷰가 화면에 없습니다.',
  'vr.reveal': '3D 뷰 보이기',
  'vr.hint': '레인 더블클릭: 노드 추가 · 드래그: 시간·각도 · 선 클릭: 곡선화 · 두 손가락 클릭: 제거. 정지 중에는 큐 위치의 회전이 보입니다.',
  'vr.applied': (name, sec) => `시점 회전 “${name}” · ${sec.toFixed(1)}초`,
  'vr.p.drift': '느린 표류 45°',
  'vr.p.turntable': '턴테이블 360°',
  'vr.p.sway': '좌우 흔들림 ±20°',
  'vr.p.orbitNod': '선회 + 끄덕임',
  'vr.p.wobble': '세 축 흔들림',
  'vr.p.accel': '가속 회전',
  'vr.p.tumble': '텀블 (세 축)',
  'vt.title': '축 정렬 순회',
  'vt.on': '3D 뷰를 축 정렬 보기에서 다음 보기로 회전',
  'vt.tip': '3D 뷰가 각 정지점에서 그 평면을 화면에 평평하게 둔 채 머물렀다가 다음 정지점으로 부드럽게 회전합니다 (동영상 내보내기에도 적용). 켜져 있는 동안 X / Y / Z 회전 레인과 회전 슬라이더를 대신합니다.',
  'vt.stop.home': '3D (설정한 시점 그대로)',
  'vt.stop.xy': 'x–y 평면 (x →, y ↑)',
  'vt.stop.xz': 'x–z 평면 (x →, z ↑)',
  'vt.stop.yz': 'y–z 평면 (y →, z ↑)',
  'vt.stop.gone': (id) => `${id} — 지금은 사용할 수 없음 (건너뜀)`,
  'vt.remove': '— 이 정지점 제거 —',
  'vt.add': '+ 정지점 추가…',
  'vt.rest': '정지',
  'vt.restTip': '이 정지점에서 머무는 시간(초) (비우면 아래의 정지 시간)',
  'vt.move': '이동',
  'vt.moveTip': '한 정지점에서 다음 정지점까지 회전하는 시간(초) (부드럽게 출발·정지)',
  'vt.hold': '정지',
  'vt.holdTip': '자체 시간이 없는 정지점에서 머무는 시간(초)',
  'vt.end': '끝나면',
  'vt.end.repeat': '반복 (첫 정지점으로 다시 회전)',
  'vt.end.stay': '마지막 정지점에 머무름',
  'vt.total': (one, len) => `한 바퀴 ${one.toFixed(1)}초 · 작품 ${len.toFixed(1)}초`,
  'vt.fit': '작품 길이에 맞춤',
  'vt.fitTip': '한 바퀴가 작품 길이와 정확히 같아지도록 이동 시간을 설정',
  'vt.fitNo': '정지 시간만으로 작품보다 깁니다 — 먼저 정지 시간을 줄이세요.',
});
HELP_DB['app.viewTour'] = {
  en: { title: 'Axis tour', summary: 'The 3-D view turns from one axis-aligned view to the next: it rests at each stop, then turns smoothly to the following one — on screen and in the video export. View only.', detail: 'Stops are visited in the listed order. x–y / x–z / y–z put that coordinate plane flat on screen (first axis to the right, second up); "3D" is the view as you set it by dragging (with the turn sliders). Chaos Studio also offers the 3-D mapping axes that carry a parameter (A / B / C, any direction): a pair of them as a plane (first to the right, second up — made perpendicular when they are not), or one axis alone pointing up. Move = seconds one turn takes, with a smooth start and stop along the shortest turn. Rest = seconds the view stands still at a stop; a stop can have its own rest time. At the end the tour repeats (it turns back to the first stop) or stays at the last stop. "Fit to the piece" sets Move so that one pass is as long as the piece. While the tour is on it replaces the X / Y / Z rotation lanes and the turn sliders; the scroll sliders and the listener lock still apply. A stop whose axis is no longer mapped is passed over. Saved with the project.' },
  ko: { title: '축 정렬 순회', summary: '3D 뷰가 축에 정렬된 보기에서 다음 보기로 회전합니다: 각 정지점에서 머물렀다가 다음으로 부드럽게 회전 — 화면과 동영상 내보내기 모두. 보기 전용.', detail: '정지점은 목록 순서대로 방문합니다. x–y / x–z / y–z는 그 좌표 평면을 화면에 평평하게 놓고(첫 축이 오른쪽, 둘째 축이 위), "3D"는 드래그로 정한 시점(회전 슬라이더 포함) 그대로입니다. 카오스 스튜디오는 매개변수가 매핑된 3D 매핑 축(A / B / C, 임의 방향)도 제공합니다: 두 축의 평면(첫째가 오른쪽, 둘째가 위 — 수직이 아니면 수직으로 맞춤) 또는 한 축만 위를 향하는 보기. 이동 = 한 번 회전하는 시간(초)으로, 최단 회전을 따라 부드럽게 출발·정지합니다. 정지 = 정지점에서 멈춰 있는 시간(초)이며 정지점마다 따로 정할 수 있습니다. 끝나면 반복(첫 정지점으로 다시 회전)하거나 마지막 정지점에 머뭅니다. "작품 길이에 맞춤"은 한 바퀴가 작품 길이와 같아지도록 이동 시간을 정합니다. 순회가 켜져 있는 동안 X / Y / Z 회전 레인과 회전 슬라이더를 대신하며, 스크롤 슬라이더와 청취자 고정은 그대로 적용됩니다. 축의 매핑이 없어진 정지점은 건너뜁니다. 프로젝트에 저장됩니다.' },
};
HELP_DB['app.viewKey'] = {
  en: { title: 'View pose keys', summary: 'Turn the 3-D view by hand and set the pose as a key of the Timeline ⟳ view rotation — the rotation then moves from key to key over time.', detail: 'Press ◆ Key: dragging the view now turns the scene itself (left / right about the screen\'s up axis, up / down about its right axis) instead of the camera. The pose is only shown until you press ✓ Set: it is then written as X / Y / Z nodes at the playhead (while stopped: the cue), all three axes at once, so the view is exactly this pose at that time; a node already at that time is replaced, and the angles are chosen to continue the lanes (no jump of a full turn). Move the playhead and repeat. ✕ drops a turn not yet set; pressing ◆ Key again leaves the mode. Between keys the lanes move as usual (each axis on its own, curves editable in the Timeline). With Repeat every N s the key is put at the time within the repeat. Not while the axis tour is on.' },
  ko: { title: '시점 포즈 키', summary: '3D 뷰를 손으로 돌리고 그 자세를 타임라인 ⟳ 시점 회전의 키로 확정합니다 — 회전은 시간에 따라 키에서 키로 이어집니다.', detail: '◆ 키를 누르면 드래그가 카메라 대신 장면 자체를 돌립니다 (좌우 = 화면 위쪽 축 중심, 상하 = 화면 오른쪽 축 중심). 자세는 ✓ 확정을 누를 때까지 화면에만 보이고, 확정하면 재생 위치(정지 중에는 큐)에 X / Y / Z 노드로 세 축이 함께 기록되어 그 시각의 뷰가 정확히 이 자세가 됩니다. 그 시각에 이미 노드가 있으면 대체되며, 각도는 레인이 이어지도록(한 바퀴 튀지 않게) 고릅니다. 재생 위치를 옮겨 반복하세요. ✕ = 확정 전 회전 버리기, ◆ 키를 다시 누르면 모드 종료. 키 사이는 평소처럼 레인이 이어집니다 (축마다 따로, 곡선은 타임라인에서 편집). N초마다 반복 모드에서는 주기 안의 시각에 기록됩니다. 축 정렬 순회가 켜져 있으면 쓸 수 없습니다.' },
};
HELP_DB['app.viewRotation'] = {
  en: { title: 'View rotation', summary: 'The 3-D view of the studio turns over time about the X, Y and Z axes — on screen while playing and in the video export. It never changes the sound.', detail: 'Press ⟳ View rotation in the Timeline header and pick an axis: its lane (degrees over time) opens at the top of the Timeline. Double-click the lane to add a node, drag a node to set its time and angle, click the line to curve that segment (drag its ◇), two-finger click a node to remove it. The selected node\'s time and angle are shown under the Timeline: type them or use ▲ / ▼ (Shift = ×10). Between two nodes the angle moves from one to the other, so 0° → 360° is one full turn; Range sets how many degrees a lane spans. Presets write all three lanes for the length of the Timeline. The turn is added to the view you set by dragging (orbit): the scene turns about the point the view looks at, X first, then Y, then Z (world axes — in the Space Studio Z is up, so Z is a turntable). While stopped the view shows the rotation at the cue. Space Studio: the perspective view of the quad layout. Chaos Studio: the 3D portrait. Saved with the project. Space Studio — Listener: the view can be locked to the listener (yaw, or yaw · pitch · roll): the scene turns about the listener against its turn, so the listener keeps facing one way on screen; Centre on listener keeps it in the middle.', formula: 'p′ = c + Rz(γ)·Ry(β)·Rx(α)·(p − c)' },
  ko: { title: '시점 회전', summary: '스튜디오의 3D 뷰가 시간에 따라 X·Y·Z 축을 중심으로 회전합니다 — 재생 중 화면과 동영상 내보내기 모두에 적용. 소리는 바뀌지 않습니다.', detail: '타임라인 헤더의 ⟳ 시점 회전을 누르고 축을 고르면 타임라인 맨 위에 그 축의 레인(시간에 따른 각도)이 열립니다. 레인을 더블클릭하면 노드 추가, 노드를 끌면 시간·각도 이동, 선을 클릭하면 그 구간이 곡선(◇를 끌어 조절), 노드를 두 손가락 클릭하면 제거. 선택한 노드의 시간과 각도는 타임라인 아래에 표시되며 직접 입력하거나 ▲ / ▼로 조정합니다(Shift = ×10). 두 노드 사이에서 각도가 이어지므로 0° → 360°는 한 바퀴이고, 범위는 레인이 담는 각도 폭입니다. 프리셋은 타임라인 길이에 맞춰 세 레인을 한꺼번에 씁니다. 회전은 드래그로 정한 시점(오비트)에 더해지며, 장면이 뷰의 중심점을 기준으로 X, Y, Z 순서로 돕니다(세계 축 — 스페이스 스튜디오는 Z가 위쪽이라 Z = 턴테이블). 정지 중에는 큐 위치의 회전이 보입니다. 스페이스 스튜디오: quad 배치의 원근 뷰. 카오스 스튜디오: 3D 초상. 프로젝트에 저장됩니다. 스페이스 스튜디오 — 청취자: 뷰를 청취자에 고정(요, 또는 요·피치·롤)하면 장면이 청취자를 중심으로 청취자 회전의 반대로 돌아 청취자가 화면에서 한 방향을 계속 봅니다. 청취자를 중심에 = 청취자가 가운데 유지.', formula: 'p′ = c + Rz(γ)·Ry(β)·Rx(α)·(p − c)' },
};

const CHIP = 'px-2 py-0.5 rounded-md text-[10.5px] border transition';
const CHIP_OFF = `${CHIP} bg-slate-900 border-slate-700 text-slate-300 hover:bg-slate-800`;
const CHIP_ON = `${CHIP} bg-sky-600/30 border-sky-400/60 text-sky-100`;

const ui = { open: false };
let hooks = { redraw: () => {}, toast: () => {} };
let els = null;

const mk = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
const axisName = (a) => a[1].toUpperCase();

// ==========================================================================
// Data: the lanes and the extent settings of the document on screen / 데이터
// ==========================================================================

/** View lanes shown in the Timeline, X / Y / Z order, each with its colour and storage key. / 타임라인에 보이는 시점 레인 */
export function shownViewLanes(studio) {
  if (!view3dOf(studio)) return [];
  const key = viewKeyOf(studio);
  const lanes = viewLanesOf(key);
  return VIEW_AXES.map((k) => lanes[k]).filter((l) => l?.show).map((lane) => ({ lane, color: VIEW_COLORS[lane.pid], key }));
}

/** Seconds per repeat when the rotation repeats, else 0. / 반복 모드의 주기(초), 아니면 0 */
export function viewLoopOf(studio) {
  if (!view3dOf(studio)) return 0;
  const s = viewSettingsOf(viewKeyOf(studio));
  return s.mode === 'loop' ? s.period : 0;
}

/** Seconds of the document the studio shows (its own length when it tells one). / 화면 문서의 길이 */
export function viewLength(studio, fallback = 10) {
  let len = 0;
  try { len = Number(view3dOf(studio)?.length?.()) || 0; } catch { len = 0; }
  return Math.max(1, len || fallback);
}

/** Seconds a preset is written for: one repeat, or the whole timeline. / 프리셋을 쓰는 길이 */
const spanOf = (settings, T) => (settings.mode === 'loop' ? settings.period : T);

/**
 * Edit lanes and settings of the document on screen in one undo step:
 * fn({ get(axis), lanes, view }) — lanes = every lane stored under the key, view = { mode, period, preset }.
 * 화면 문서의 레인·설정을 한 번에 편집 (실행 취소 한 단계)
 */
function editView(studio, fn, { history = true, coalesceKey = null } = {}) {
  const key = viewKeyOf(studio);
  dispatch({
    type: 'viewRotation/set',
    history,
    coalesceKey,
    scope: ['automation'],
    mutate: (st) => {
      const all = { ...(st.studioParams?.[AUTOMATION_KEY] || {}) };
      const lanes = lanesOf(key).map((l) => ({ ...l, nodes: l.nodes.map((n) => ({ ...n })) }));
      const view = { ...viewSettingsOf(key, st) };
      fn({ get: (axis) => lanes.find((l) => l.tool === VIEW_TOOL && l.pid === axis), lanes, view });
      all[key] = { ...(all[key] || {}), lanes, view };
      st.studioParams = { ...(st.studioParams || {}), [AUTOMATION_KEY]: all };
    },
  });
  hooks.redraw();
}

/** The lane the Angle-span chips act on: the selected view lane, else every view lane. / 각도 폭 칩이 적용되는 레인 */
const selectedView = (studio) => Object.values(viewLanesOf(viewKeyOf(studio))).find((l) => l.id === selectedLaneId()) || null;
const currentRange = (studio) => selectedView(studio)?.max || Math.max(0, ...Object.values(viewLanesOf(viewKeyOf(studio))).map((l) => l.max)) || 360;

function toggleAxis(studio, axis) {
  const has = viewLanesOf(viewKeyOf(studio))[axis];
  if (has && has.show && selectedLaneId() !== has.id) { selectLane(has); hooks.redraw(); return; } // shown: first click selects it / 보이는 레인: 첫 클릭은 선택
  editView(studio, ({ get, lanes }) => {
    const l = get(axis);
    if (l) l.show = !l.show; else lanes.push(makeViewLane(axis, { range: 360 }));
  });
  const now = viewLanesOf(viewKeyOf(studio))[axis];
  selectLane(now?.show ? now : null);
  hooks.redraw();
}

function setRange(studio, range) {
  const only = selectedView(studio)?.pid || null; // the selected lane, else all three / 선택한 레인, 없으면 셋 다
  editView(studio, ({ get, lanes }) => {
    for (const k of VIEW_AXES) {
      const l = get(k);
      if (!l || (only && only !== k)) continue;
      const need = Math.max(range, rangeFor(l.nodes, 0)); // never narrower than its nodes need / 노드가 필요한 범위보다 좁히지 않음
      l.min = -need; l.max = need;
    }
    if (!VIEW_AXES.some((k) => get(k))) lanes.push(makeViewLane('rz', { range }));
  });
}

/** Write a preset's nodes into the three lanes (inside an editView). / 프리셋 노드를 세 레인에 씀 */
function writePreset({ get, lanes }, preset, span) {
  const built = preset.build(span);
  for (const k of VIEW_AXES) {
    const nodes = (built[k] || []).map((n) => ({ ...n }));
    const range = rangeFor(nodes); // each lane as narrow as its angles allow / 레인마다 각도에 맞는 가장 좁은 범위
    const l = get(k);
    if (l) Object.assign(l, { nodes, min: -range, max: range, on: true, show: nodes.length > 0 });
    else if (nodes.length) lanes.push(makeViewLane(k, { range, nodes }));
  }
}

/** Are the lanes still exactly what the preset wrote for `span` seconds? / 레인이 프리셋 그대로인가 */
function matchesPreset(studio, preset, span) {
  const built = preset.build(span);
  const lanes = viewLanesOf(viewKeyOf(studio));
  return VIEW_AXES.every((k) => {
    const a = built[k] || [];
    const b = lanes[k]?.nodes || [];
    return a.length === b.length && a.every((n, i) => Math.abs(n.t - b[i].t) < 1e-3 && Math.abs(n.v - b[i].v) < 1e-6 && Math.abs(n.c - b[i].c) < 1e-6);
  });
}

/** Apply a preset by id for a timeline of T seconds ('' = remove every node). / 프리셋 적용 ('' = 노드 모두 제거) */
export function applyViewPreset(studio, id, T, { toast = true } = {}) {
  const preset = VIEW_PRESETS.find((p) => p.id === id) || null;
  editView(studio, (e) => {
    if (preset) writePreset(e, preset, spanOf(e.view, T));
    else for (const k of VIEW_AXES) { const l = e.get(k); if (l) l.nodes = []; }
    e.view.preset = preset ? preset.id : '';
  });
  selectLane(null);
  if (preset && toast) hooks.toast(t('vr.applied', t(`vr.p.${preset.id}`), spanOf(viewSettingsOf(viewKeyOf(studio)), T)));
}

/**
 * Whole timeline / repeat every N seconds. Lanes that still are the chosen preset are written again for the
 * new length; lanes edited by hand stay as they are. / 적용 범위 변경: 프리셋 그대로인 레인은 새 길이로 다시 씀
 */
export function setViewExtent(studio, patch, T) {
  const key = viewKeyOf(studio);
  const old = viewSettingsOf(key);
  const preset = VIEW_PRESETS.find((p) => p.id === old.preset) || null;
  const follow = !!preset && matchesPreset(studio, preset, spanOf(old, T));
  editView(studio, (e) => {
    if (patch.mode) e.view.mode = patch.mode === 'loop' ? 'loop' : 'timeline';
    if (patch.period !== undefined && Number.isFinite(Number(patch.period))) e.view.period = roundTo(clamp(Number(patch.period), VIEW_PERIOD.min, VIEW_PERIOD.max), 3);
    if (follow) writePreset(e, preset, spanOf(e.view, T)); else if (preset) e.view.preset = '';
  }, { coalesceKey: patch.period !== undefined ? `vr:period:${key}` : null });
}

/** Listener lock ('off' | 'yaw' | 'full') and / or follow (centre on the listener). / 청취자 고정·따라가기 */
export function setViewLock(studio, patch) {
  if (!view3dOf(studio)?.listener) return;
  editView(studio, (e) => {
    if (patch.lock !== undefined) e.view.lock = VIEW_LOCKS.includes(patch.lock) ? patch.lock : 'off';
    if (patch.follow !== undefined) e.view.follow = !!patch.follow;
  });
}

// ==========================================================================
// Pose keys: turn the view by hand, ✓ Set writes it at the playhead / 포즈 키: 손으로 돌리고 ✓ 확정 = 재생 위치에 기록
// ==========================================================================

/**
 * Write a pose (degrees) as X / Y / Z nodes at scene time `sec` (all three axes; lanes made when missing, widened
 * when the angle does not fit). Returns the angles written. / 포즈를 sec 시각의 X / Y / Z 노드로 기록
 */
export function writeViewKey(studio, sec, rot) {
  const key = viewKeyOf(studio);
  const at = viewLaneTime(viewSettingsOf(key), sec);
  const v = nearestEuler(rot, laneRotationAt(studio, sec));
  editView(studio, ({ get, lanes, view }) => {
    for (const k of VIEW_AXES) {
      const val = v[k[1]];
      let l = get(k);
      const made = !l;
      if (made) { l = makeViewLane(k, { range: 360 }); lanes.push(l); }
      l.nodes = putNode(l.nodes, at, val);
      l.on = true; l.show = true;
      const need = rangeFor(l.nodes, made ? 30 : l.max || 30); // a new lane as narrow as its angles allow / 새 레인은 각도에 맞게 좁게
      l.min = -need; l.max = need;
    }
    view.preset = ''; // as drawn now / 이제 직접 그린 것
  });
  return v;
}

/**
 * ◆ Key button + bar (✓ Set / ✕) for a studio's 3-D monitor. The studio routes its view drag to `drag()` while
 * `active()` and draws viewPoseOf(studio) in place of the lanes.
 * @param {string} studio
 * @param {{ sec: () => number, camera: () => ({ right: number[], up: number[] }), usable?: () => string, redraw: () => void, toast?: (s: string) => void }} o
 *   usable: '' = keys can be set now, else the reason (tooltip, button off)
 * 3D 모니터용 ◆ 키 버튼 + 바. 모드 중에는 스튜디오가 드래그를 drag()로 보내고 viewPoseOf(studio)를 그림.
 */
const keyModes = new Set(); // studios in ◆ Key mode (kept when a panel is built again) / ◆ 키 모드인 스튜디오
export function createViewKeyBar(studio, { sec, camera, usable = () => '', redraw, liveRedraw = redraw, toast = () => {} }) {
  const isOn = () => keyModes.has(studio);
  const btn = mk('button', CHIP_OFF, t('vk.btn'));
  btn.type = 'button';
  btn.dataset.help = 'app.viewKey';
  btn.dataset.viewKey = studio;
  const bar = mk('div', 'hidden flex flex-wrap items-center gap-2 rounded-md border border-amber-400/40 bg-amber-500/10 px-2 py-1 text-[11px] text-amber-100');
  bar.dataset.help = 'app.viewKey';
  bar.dataset.viewKeyBar = studio;
  const hint = mk('span', 'text-amber-200/90');
  const when = mk('span', 'font-mono tabular-nums text-amber-300');
  const angles = mk('span', 'font-mono tabular-nums text-slate-300');
  const setBtn = mk('button', 'px-2 py-0.5 rounded-md bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold', t('vk.set'));
  setBtn.type = 'button'; setBtn.title = t('vk.setTip'); setBtn.dataset.viewKeySet = '1';
  const cancelBtn = mk('button', CHIP_OFF, t('vk.cancel'));
  cancelBtn.type = 'button'; cancelBtn.title = t('vk.cancelTip');
  bar.append(hint, when, angles, setBtn, cancelBtn);
  const leave = () => { keyModes.delete(studio); setViewPose(studio, null); };
  const sync = () => {
    const why = usable();
    const on0 = isOn();
    if (why && on0) leave();
    const on = isOn();
    btn.className = on ? CHIP_ON : CHIP_OFF;
    btn.disabled = !!why;
    btn.classList.toggle('opacity-40', !!why);
    btn.title = why || t('vk.btnTip');
    bar.classList.toggle('hidden', !on);
    if (!on) return;
    const s = sec();
    const p = viewPoseOf(studio);
    const r = p || laneRotationAt(studio, s);
    hint.textContent = t('vk.hint');
    when.textContent = t('vk.at', s);
    angles.innerHTML = '';
    for (const k of VIEW_AXES) { const sp = mk('span', 'mr-1.5', `${axisName(k)} ${Number(r[k[1]]).toFixed(1)}°`); sp.style.color = VIEW_COLORS[k]; angles.append(sp); }
    setBtn.disabled = !p;
    setBtn.classList.toggle('opacity-40', !p);
    cancelBtn.disabled = !p;
  };
  btn.addEventListener('click', () => { if (usable()) return; if (isOn()) leave(); else keyModes.add(studio); sync(); redraw(); });
  setBtn.addEventListener('click', () => {
    const p = viewPoseOf(studio);
    if (!p) return;
    const s = sec();
    writeViewKey(studio, s, p);
    setViewPose(studio, null); // the lanes now give this pose / 이제 레인이 이 자세를 냄
    toast(t('vk.done', s));
    sync(); redraw();
  });
  cancelBtn.addEventListener('click', () => { setViewPose(studio, null); sync(); redraw(); });
  return {
    btn, bar, sync,
    active: isOn,
    /** Turn the pose by a drag of dx, dy pixels. / 드래그(px)로 포즈 회전 */
    drag(dx, dy) {
      if (!isOn()) return;
      const cam = camera();
      const base = viewPoseOf(studio) || laneRotationAt(studio, sec());
      setViewPose(studio, turnPose(base, cam.right, cam.up, dx * 0.5, dy * 0.5));
      sync(); liveRedraw(); // the monitors only (ui/live-view.js) / 모니터만
    },
    leave() { leave(); sync(); },
  };
}

// ==========================================================================
// Axis tour (core/view-rotation.js): controls in the Timeline panel (the render window has none: it follows the Timeline)
// 축 정렬 순회: 타임라인 패널의 조절부 (렌더창에는 없음 — 렌더는 타임라인을 따름)
// ==========================================================================

const escHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
/** Stops the studio offers now: [[id, label]]. / 지금 고를 수 있는 정지점 */
function tourOptions(studio) {
  return tourPlanesOf(studio).map((p) => [p.id, p.label || t(`vt.stop.${p.id}`)]);
}
/**
 * HTML of the tour controls; every control carries data-vr="tour.…" and is handled by changeViewTour on `change`.
 * cls = { row, muted, btn } class names of the host. / 순회 조절부 HTML (모든 컨트롤은 change에서 changeViewTour가 처리)
 */
export function viewTourHtml(studio, cls = {}) {
  if (!view3dOf(studio)) return '';
  const tour = viewSettingsOf(viewKeyOf(studio)).tour;
  const opts = tourOptions(studio);
  const T = viewLength(studio);
  const row = cls.row || '';
  const muted = cls.muted || '';
  const o = (val, lab, cur) => `<option value="${escHtml(val)}" ${cur === val ? 'selected' : ''}>${escHtml(lab)}</option>`;
  const stopRow = (s, i) => {
    const known = opts.some(([id]) => id === s.id);
    return `<div class="${row}" data-vt-stop="${i}"><span class="${muted}">${i + 1}.</span>
      <select data-vr="tour.stop" data-i="${i}">${known ? '' : o(s.id, t('vt.stop.gone', s.id), s.id)}${opts.map(([id, lab]) => o(id, lab, s.id)).join('')}${tour.stops.length > 1 ? o('__remove', t('vt.remove'), '') : ''}</select>
      <label title="${escHtml(t('vt.restTip'))}">${escHtml(t('vt.rest'))} <input type="number" data-vr="tour.stopHold" data-i="${i}" min="${TOUR_TIME.min}" max="${TOUR_TIME.max}" step="0.5" value="${s.hold ?? ''}" placeholder="${tour.hold}" style="width:56px"> ${escHtml(t('vr.sec'))}</label></div>`;
  };
  return `<label title="${escHtml(t('vt.tip'))}"><input type="checkbox" data-vr="tour.on" ${tour.on ? 'checked' : ''}> ${escHtml(t('vt.on'))}</label>
    ${tour.stops.map(stopRow).join('')}
    ${tour.stops.length < TOUR_MAX_STOPS ? `<div class="${row}"><select data-vr="tour.add">${o('', t('vt.add'), '')}${opts.map(([id, lab]) => o(id, lab, null)).join('')}</select></div>` : ''}
    <div class="${row}"><label title="${escHtml(t('vt.moveTip'))}">${escHtml(t('vt.move'))} <input type="number" data-vr="tour.move" min="${TOUR_TIME.min}" max="${TOUR_TIME.max}" step="0.5" value="${tour.move}" style="width:56px"> ${escHtml(t('vr.sec'))}</label>
      <label title="${escHtml(t('vt.holdTip'))}">${escHtml(t('vt.hold'))} <input type="number" data-vr="tour.hold" min="${TOUR_TIME.min}" max="${TOUR_TIME.max}" step="0.5" value="${tour.hold}" style="width:56px"> ${escHtml(t('vr.sec'))}</label></div>
    <div class="${row}"><label>${escHtml(t('vt.end'))} <select data-vr="tour.end">${TOUR_ENDS.map((e) => o(e, t(`vt.end.${e}`), tour.end)).join('')}</select></label></div>
    <div class="${row}"><span class="${muted}">${escHtml(t('vt.total', tourLength(tour), T))}</span>
      <label title="${escHtml(t('vt.fitTip'))}" class="${cls.btn || ''}"><input type="checkbox" data-vr="tour.fit" style="display:none">${escHtml(t('vt.fit'))}</label></div>`;
}
/** A control of viewTourHtml changed. / 순회 조절부의 컨트롤이 바뀜 */
export function changeViewTour(studio, el) {
  const k = String(el.dataset.vr || '').slice(5);
  const i = Number(el.dataset.i);
  const T = viewLength(studio);
  let refused = false;
  editView(studio, (e) => {
    const tour = normalizeTour(e.view.tour);
    if (k === 'on') tour.on = !!el.checked;
    else if (k === 'stop') { if (el.value === '__remove') tour.stops.splice(i, 1); else if (tour.stops[i]) tour.stops[i].id = el.value; }
    else if (k === 'stopHold') { if (tour.stops[i]) tour.stops[i].hold = el.value === '' ? null : Number(el.value); }
    else if (k === 'add') { if (el.value) tour.stops.push({ id: el.value, hold: null }); }
    else if (k === 'move') tour.move = Number(el.value);
    else if (k === 'hold') tour.hold = Number(el.value);
    else if (k === 'end') tour.end = el.value;
    else if (k === 'fit') {
      // one pass = the piece: Move = (piece − rests) / number of turns / 한 바퀴 = 작품 길이
      const n = tour.stops.length;
      const turns = tour.end === 'repeat' ? n : Math.max(0, n - 1);
      const rests = tour.stops.reduce((a, s) => a + (s.hold ?? tour.hold), 0);
      if (!turns || T - rests <= 0) refused = true; else tour.move = Math.min(TOUR_TIME.max, roundTo((T - rests) / turns, 2));
    }
    e.view.tour = normalizeTour(tour);
  });
  if (refused) hooks.toast(t('vt.fitNo'));
}

// ==========================================================================
// Panel in the Timeline / 타임라인의 패널
// ==========================================================================

/** Header button + panel (under the Timeline header). / 헤더 버튼 + 패널 */
export function buildViewRotationUI(h) {
  hooks = { ...hooks, ...h };
  const btn = mk('button', `fx-toggle ${CHIP_OFF}`, t('vr.btn'));
  btn.type = 'button';
  btn.dataset.help = 'app.viewRotation';
  btn.addEventListener('click', () => {
    if (btn.getAttribute('aria-disabled') === 'true') { hooks.toast(t('vr.none')); return; }
    ui.open = !ui.open;
    hooks.redraw();
  });
  const panel = mk('div', 'flex flex-col gap-1.5 rounded-lg border border-sky-500/30 bg-slate-950/70 p-2 hidden');
  panel.dataset.noFs = '1';
  panel.dataset.help = 'app.viewRotation';
  els = { btn, panel, sig: '' };
  return els;
}

function row(label, children) {
  const r = mk('div', 'flex flex-wrap items-center gap-1');
  r.append(mk('span', 'text-[10px] uppercase tracking-wider text-sky-300/80 mr-1', label), ...children);
  return r;
}

/** Render the button and the panel. T = length of the Timeline in seconds (presets). / 버튼·패널 그리기 */
export function renderViewRotationUI(studio, T) {
  if (!els) return;
  const { btn, panel } = els;
  const reg = view3dOf(studio);
  const can = !!reg;
  const key = can ? viewKeyOf(studio) : studio;
  const lanes = can ? viewLanesOf(key) : {};
  const cur = viewSettingsOf(key);
  const active = cur.tour.on || VIEW_AXES.some((k) => lanes[k]?.on && lanes[k].nodes.length) || (can && !!reg.listener && (cur.lock !== 'off' || cur.follow));
  btn.setAttribute('aria-disabled', can ? 'false' : 'true');
  btn.title = can ? t('vr.btnTip') : t('vr.none');
  btn.className = `fx-toggle ${ui.open && can ? CHIP_ON : CHIP_OFF}${can ? '' : ' opacity-60'}`;
  btn.textContent = `${t('vr.btn')}${active ? ' ●' : ''}`;
  const open = ui.open && can;
  panel.classList.toggle('hidden', !open);
  if (!open) { els.sig = ''; return; }
  const hidden = !!reg.hidden?.();
  const range = currentRange(studio);
  const set = viewSettingsOf(key);
  const sig = [key, appState.lang, selectedLaneId(), hidden, range, Math.round(T * 10), set.mode, set.period, set.preset, set.lock, set.follow, JSON.stringify(set.tour), tourOptions(studio).join('|'), VIEW_AXES.map((k) => { const l = lanes[k]; return l ? `${l.id}:${l.on}:${l.show}:${l.nodes.length}` : '-'; }).join(',')].join('§');
  if (els.sig === sig) return;
  if (panel.contains(document.activeElement) && document.activeElement.tagName === 'INPUT' && document.activeElement.type === 'number') return; // typing the period / 주기 입력 중
  els.sig = sig;
  const axisChips = VIEW_AXES.map((k) => {
    const l = lanes[k];
    const sel = l && selectedLaneId() === l.id;
    const box = mk('span', `inline-flex items-center gap-0.5 rounded-md border px-1 ${sel ? 'border-sky-400/70 bg-sky-600/20' : 'border-slate-700 bg-slate-900'}`);
    const dot = mk('span', 'inline-block w-2 h-2 rounded-full');
    dot.style.background = VIEW_COLORS[k];
    const name = mk('button', `text-[10.5px] px-1 ${l?.show ? 'text-slate-100' : 'text-slate-400'}`, `${axisName(k)}${l?.nodes.length ? ` ·${l.nodes.length}` : ''}`);
    name.type = 'button';
    name.title = t('vr.axisTip', axisName(k));
    name.dataset.vrAxis = k;
    name.addEventListener('click', () => toggleAxis(studio, k));
    box.append(dot, name);
    if (l) {
      const on = mk('button', `text-[10px] px-0.5 ${l.on ? 'text-rose-300' : 'text-slate-500'}`, l.on ? '●' : '○');
      on.type = 'button';
      on.title = t('vr.on');
      on.addEventListener('click', () => editView(studio, ({ get }) => { const q = get(k); if (q) q.on = !q.on; }));
      const eye = mk('button', `text-[10px] px-0.5 ${l.show ? 'text-sky-300' : 'text-slate-500'}`, l.show ? '◉' : '◎');
      eye.type = 'button';
      eye.title = t('vr.show');
      eye.addEventListener('click', () => editView(studio, ({ get }) => { const q = get(k); if (q) q.show = !q.show; }));
      const del = mk('button', 'text-[11px] px-0.5 text-slate-400 hover:text-rose-300', '×');
      del.type = 'button';
      del.title = t('vr.del');
      del.addEventListener('click', () => { if (selectedLaneId() === l.id) selectLane(null); editView(studio, ({ get, lanes: all }) => { const i = all.indexOf(get(k)); if (i >= 0) all.splice(i, 1); }); });
      box.prepend(on);
      box.append(eye, del);
    }
    return box;
  });
  const rangeChips = VIEW_RANGES.map((r) => {
    const b = mk('button', r === range ? CHIP_ON : CHIP_OFF, `±${r}°`);
    b.type = 'button';
    b.title = t('vr.rangeTip');
    b.addEventListener('click', () => setRange(studio, r));
    return b;
  });
  // Extent: once over the whole timeline, or the first N seconds repeating / 적용 범위: 전체 타임라인 / N초 반복
  const modeChips = ['timeline', 'loop'].map((m) => {
    const b = mk('button', set.mode === m ? CHIP_ON : CHIP_OFF, t(`vr.mode.${m}`));
    b.type = 'button';
    b.title = t('vr.extentTip');
    b.dataset.vrMode = m;
    b.addEventListener('click', () => setViewExtent(studio, { mode: m }, T));
    return b;
  });
  const per = mk('input', 'w-16 px-1 py-0.5 rounded bg-slate-950 border border-slate-700 text-right font-mono text-[11px] text-sky-200');
  per.type = 'number';
  per.min = String(VIEW_PERIOD.min);
  per.max = String(VIEW_PERIOD.max);
  per.step = '0.5';
  per.value = String(set.period);
  per.title = t('vr.period');
  per.dataset.vrPeriod = '1';
  per.disabled = set.mode !== 'loop';
  if (per.disabled) per.classList.add('opacity-50');
  per.addEventListener('keydown', (e) => e.stopPropagation()); // typing never reaches the app shortcuts / 단축키로 가지 않음
  per.addEventListener('change', () => { setViewExtent(studio, { period: Number(per.value) }, T); });
  const presetChips = VIEW_PRESETS.map((p) => {
    const b = mk('button', set.preset === p.id ? CHIP_ON : CHIP_OFF, t(`vr.p.${p.id}`));
    b.type = 'button';
    b.title = t('vr.presetTip');
    b.dataset.vrPreset = p.id;
    b.addEventListener('click', () => applyViewPreset(studio, p.id, T));
    return b;
  });
  const clear = mk('button', `${CHIP} bg-slate-900 border-slate-700 text-slate-400 hover:text-rose-300`, t('vr.clear'));
  clear.type = 'button';
  clear.title = t('vr.clearTip');
  clear.addEventListener('click', () => applyViewPreset(studio, '', T));
  // Listener lock (studios with a listener) / 청취자 고정
  const lockChips = !reg.listener ? [] : [
    ...VIEW_LOCKS.map((m) => {
      const b = mk('button', set.lock === m ? CHIP_ON : CHIP_OFF, t(`vr.lock.${m}`));
      b.type = 'button';
      b.title = t('vr.lockTip');
      b.dataset.vrLock = m;
      b.addEventListener('click', () => setViewLock(studio, { lock: m }));
      return b;
    }),
    (() => {
      const b = mk('button', set.follow ? CHIP_ON : CHIP_OFF, t('vr.follow'));
      b.type = 'button';
      b.title = t('vr.followTip');
      b.dataset.vrFollow = '1';
      b.addEventListener('click', () => setViewLock(studio, { follow: !set.follow }));
      return b;
    })(),
  ];
  // Axis tour: rest at axis views, turn between them / 축 정렬 순회
  const tourBox = mk('div', 'fx-vt flex flex-col gap-1 rounded-md border border-slate-800 bg-slate-900/60 p-1.5 text-[10.5px] text-slate-300');
  tourBox.dataset.help = 'app.viewTour';
  tourBox.innerHTML = `<div class="text-[10px] uppercase tracking-wider text-sky-300/80">${escHtml(t('vt.title'))}</div>${viewTourHtml(studio, { row: 'flex flex-wrap items-center gap-1.5', muted: 'text-slate-500', btn: 'fx-vt-btn' })}`;
  for (const c of tourBox.querySelectorAll('select, input[type="number"]')) c.className = 'px-1 py-0.5 rounded bg-slate-950 border border-slate-700 font-mono text-[10.5px] text-sky-200 max-w-[220px]';
  for (const c of tourBox.querySelectorAll('.fx-vt-btn')) c.className = `${CHIP_OFF} cursor-pointer`;
  tourBox.addEventListener('keydown', (e) => e.stopPropagation()); // typing never reaches the app shortcuts / 단축키로 가지 않음
  tourBox.addEventListener('change', (e) => { if (String(e.target.dataset?.vr || '').startsWith('tour.')) changeViewTour(studio, e.target); });
  const rows = [
    row(key === studio ? t('vr.axes') : `${t('vr.master')} · ${t('vr.axes')}`, axisChips),
    row(t('vr.range'), rangeChips),
    row(t('vr.extent'), [...modeChips, per, mk('span', 'text-[10.5px] text-slate-400', t('vr.sec'))]),
    row(t('vr.presets'), [...presetChips, clear]),
    ...(lockChips.length ? [row(t('vr.lock'), lockChips)] : []),
    tourBox,
  ];
  if (hidden) {
    const note = mk('div', 'flex flex-wrap items-center gap-1.5 text-[10.5px] text-amber-300', t('vr.hidden'));
    if (reg.reveal) {
      const b = mk('button', CHIP_ON, t('vr.reveal'));
      b.type = 'button';
      b.addEventListener('click', () => { reg.reveal(); hooks.redraw(); });
      note.append(b);
    }
    rows.push(note);
  }
  rows.push(mk('div', 'text-[10px] text-slate-500', t('vr.hint')));
  panel.replaceChildren(...rows);
}
