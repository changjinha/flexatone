/**
 * ui/curve-slot.js
 * Shared editor of a "curve slot": wherever a studio lets you choose a curve engine (Tempo curve, Cloud
 * curve, Space profile, Risset shape, Field guiding, Glissando), this one component draws
 *   1. the engine list — the same list everywhere, grouped by family; an engine the slot cannot use stays
 *      in the list, switched off, with the reason (modules/engine-traits.js)
 *   2. the engine's parameters (sliders, toggles, selects, formula, polynomial points)
 *   3. engine 16 "Line": pick a pitch line of any studio and use it as the function
 *   4. the function operators (core/curve-ops.js): add / reorder / switch off / remove
 *   5. the measured properties of the curve as it is now, and a note when the slot would like another
 * 공용 "곡선 슬롯" 편집기: 스튜디오가 곡선 엔진을 고르게 하는 모든 곳에서 같은 컴포넌트가
 * 엔진 목록(패밀리별, 쓸 수 없는 엔진은 사유와 함께 꺼짐) · 파라미터 · 16번 "선" 엔진(다른 스튜디오의 선을 함수로)
 * · 함수 연산자 · 지금 곡선의 측정된 성질을 그린다.
 */

import { clamp, roundTo, deepClone } from '../core/math-utils.js';
import { I18N, t, getLang } from '../core/i18n.js';
import { createDefaultCurveParams } from '../core/state.js';
import { listInstances, isFocused } from '../core/manager-state.js';
import { PARAM_SCHEMAS, schemaVisible, compileCurveFormula, setCurveFormulaExpr, pruneCurveFormulaVars, curveFormulaVarsStale, getEngineLabel, getEngineDef } from '../modules/curve-engine.js';
import { createFormulaInput, formulaVarRange } from './formula-input.js';
import { finalCurveLines } from '../modules/curve-final-formula.js';
import { slotEngines, measureCurveTraits, curveSlotIssues, ENGINE_FAMILIES, TRAIT_KEYS } from '../modules/engine-traits.js';
import { CURVE_OP_TYPES, MAX_CURVE_OPS, OP_SCHEMAS, createCurveOp, curveOpsSignature } from '../core/curve-ops.js';
import { listSendSources, listSourceLines, MEAN_LINE } from '../studios/trajectory-link.js';
import { captureCurveLine, curveLineState, lineIsOwn, startCurveLineFollow } from '../studios/curve-line-follow.js';
import { listRecipes, findRecipe, applyRecipe, saveUserRecipe, deleteUserRecipe, describeCurveSteps, recipeName, RECIPE_FAMILIES } from '../studios/curve-recipes.js';
import '../audio/send-sources.js'; // registers the studios that offer lines / 선을 내놓는 스튜디오 등록
import { el, setToggle, num } from './panels.js';
import { createStudioControls, STUDIO_BTN, STUDIO_SELECT, lvl } from './studio-controls.js';
import { HELP_DB } from './option-inspector.js';

Object.assign(I18N.en, {
  'final.title': 'Final function',
  'final.tip': 'The function as it plays now: the formula above with every value put in, then each operator that is on, then reverse / inverse.',
  'final.spline': (n) => `Bézier spline, ${n} anchors`,
  'final.line': (n) => `${n} samples of the line, straight between them`,
  'final.lineEnds': 'rescaled to start 0, end 1',
  'final.lineFrom': (name) => `g = pitch line of the Glissando voice “${name}”`,
  'final.defaults': 'default values',
  'final.mean': 'weighted mean of',
  'final.chord': 'straight line between the ends of',
  'final.depth': 'depth',
  'param.lineRef': 'Line',
  'param.lineFit': 'Scale',
  'lineFit.ends': 'Start 0 → end 1',
  'lineFit.range': 'Lowest 0 … highest 1',
  'slot.engine': 'Function',
  'slot.family.ramp': 'Ramp / easing',
  'slot.family.arrival': 'Arrival (physics)',
  'slot.family.osc': 'Oscillation',
  'slot.family.step': 'Steps',
  'slot.family.profile': 'Flow profile',
  'slot.family.source': 'From a studio',
  'slot.family.meta': 'Your own / combined',
  'slot.na.spline': 'needs the spline editor (Glissando, Cloud)',
  'slot.na.nodes': 'needs the node editor (Glissando)',
  'slot.na.editor': 'this panel has no editor for it',
  'slot.na.here': 'not available in this place',
  'slot.na.monotone': 'this place needs a curve that never goes back',
  'slot.na.bounded': 'this place needs a curve that stays inside 0 … 1',
  'slot.na.starts': 'this place needs a curve that starts at 0',
  'slot.na.arrives': 'this place needs a curve that arrives at 1',
  'slot.trait.monotone': 'one way',
  'slot.trait.bounded': 'inside 0…1',
  'slot.trait.starts': 'starts at 0',
  'slot.trait.arrives': 'arrives at 1',
  'slot.traitsTip': 'Measured on the curve as it is now (parameters and operators included). Lit = true.',
  'slot.issue.soft': (list) => `This place works best with a curve that is: ${list}. It still plays — values outside are limited.`,
  'slot.issue.hard': (list) => `This place needs a curve that is: ${list}.`,
  'slot.makeBounded': 'Keep inside 0…1',
  'slot.makeBoundedTip': 'Adds a “Fold” operator at the end of the chain (clamp to 0 … 1).',
  'slot.poly.y': (i) => `Point ${i} height`,
  'slot.line.none': '— no line yet —',
  'slot.line.pickStudio': 'Studio',
  'slot.line.pickLine': 'Line',
  'slot.line.update': 'Update',
  'slot.line.follow': 'Follow',
  'slot.line.followTip': 'On: the curve reads the line again whenever the source changes. Off: it keeps the copy it has.',
  'slot.line.own': 'A line of this same document is not followed by itself (it would chase its own tail) — use Update.',
  'slot.env.line': 'Line from a studio',
  'slot.line.updateTip': 'Read the line again from its studio now.',
  'slot.line.changed': 'The source line has changed since it was read (Follow is off).',
  'slot.line.missing': 'The source line no longer exists — the stored copy is used.',
  'slot.line.from': (studio, name) => `${studio} · ${name}`,
  'slot.line.empty': 'No studio has a line to offer yet.',
  'slot.line.mean': 'Mean of all lines',
  'slot.line.editor': 'editor',
  'slot.recipe': 'Recipe',
  'slot.recipe.pick': 'Recipe…',
  'slot.recipe.family.shape': 'Shapes (function + operators)',
  'slot.recipe.family.law': 'Made by a law (Chaos, Fractal)',
  'slot.recipe.family.mine': 'My recipes',
  'slot.recipe.na': 'not available in this place',
  'slot.recipe.save': 'Save',
  'slot.recipe.saveTip': 'Save this function with its operators as a recipe (on this computer). The same name replaces the old one.',
  'slot.recipe.name': 'name of my recipe',
  'slot.recipe.delete': 'Delete',
  'slot.recipe.deleteTip': 'Delete the recipe chosen last from “My recipes”. Curves that already use it do not change.',
  'slot.recipe.failed': 'This recipe could not make its line.',
  'slot.recipe.chainTip': 'The chain as it is now: source, then each operator that is switched on.',
  'recipe.step.reverse': 'Reverse',
  'recipe.step.inverse': 'Inverse',
  'slot.ops': 'Operators',
  'slot.ops.add': '+ Operator',
  'slot.ops.none': 'No operator — the function as it is.',
  'slot.ops.full': (n) => `At most ${n} operators.`,
  'slot.ops.up': 'Apply earlier',
  'slot.ops.down': 'Apply later',
  'slot.ops.remove': 'Remove',
  'slot.ops.onTip': 'Switch this operator on / off (kept in the list).',
  'slot.ops.order': 'Applied from top to bottom.',
  'curveOp.type.warp': 'Time warp (f∘g)',
  'curveOp.type.repeat': 'Repeat',
  'curveOp.type.wobble': 'Wobble (+ oscillation)',
  'curveOp.type.quantize': 'Quantize',
  'curveOp.type.smooth': 'Smooth',
  'curveOp.type.fold': 'Fold / limit',
  'curveOp.type.induct': 'Inertia (induction)',
  'curveOp.type.fractalize': 'Fractalize (copies of itself)',
  'curveOp.copies': 'Copies',
  'curveOp.scale': 'Copy height d',
  'curveOp.depth': 'Depth',
  'curveOp.sign': 'Sign',
  'curveOp.fractalize.same': 'Same',
  'curveOp.fractalize.alternate': 'Alternate (+ − + −)',
  'curveOp.tau': 'Response time',
  'curveOp.ring': 'Ringing',
  'curveOp.engine': 'Warp by',
  'curveOp.amount': 'Amount',
  'curveOp.n': 'Repeats',
  'curveOp.mode': 'Mode',
  'curveOp.amp': 'Depth',
  'curveOp.freq': 'Cycles',
  'curveOp.taper': 'End taper',
  'curveOp.steps': 'Steps',
  'curveOp.width': 'Width',
  'curveOp.lo': 'Low',
  'curveOp.hi': 'High',
  'curveOp.repeat.loop': 'Loop',
  'curveOp.repeat.stairs': 'Stairs',
  'curveOp.repeat.pingpong': 'Ping-pong',
  'curveOp.fold.clamp': 'Clamp',
  'curveOp.fold.fold': 'Fold back',
  'curveOp.fold.wrap': 'Wrap',
});
Object.assign(I18N.ko, {
  'final.title': '최종 함수',
  'final.tip': '지금 연주되는 함수: 위 식에 모든 값을 넣고, 켜진 연산자를 차례로 적용하고, 뒤집기/반전까지 반영한 식.',
  'final.spline': (n) => `베지어 스플라인, 앵커 ${n}개`,
  'final.line': (n) => `선의 표본 ${n}개, 그 사이는 직선`,
  'final.lineEnds': '시작 0 · 끝 1로 다시 맞춤',
  'final.lineFrom': (name) => `g = 글리산도 보이스 “${name}”의 음고 선`,
  'final.defaults': '기본값',
  'final.mean': '가중 평균',
  'final.chord': '양 끝을 잇는 직선:',
  'final.depth': '깊이',
  'param.lineRef': '선',
  'param.lineFit': '맞춤',
  'lineFit.ends': '시작 0 → 끝 1',
  'lineFit.range': '최저 0 … 최고 1',
  'slot.engine': '함수',
  'slot.family.ramp': '램프 · 이징',
  'slot.family.arrival': '도착 (물리)',
  'slot.family.osc': '진동',
  'slot.family.step': '계단',
  'slot.family.profile': '유동 프로파일',
  'slot.family.source': '스튜디오에서 받기',
  'slot.family.meta': '직접 만들기 · 조합',
  'slot.na.spline': '스플라인 편집기가 필요 (글리산도, 클라우드)',
  'slot.na.nodes': '노드 편집기가 필요 (글리산도)',
  'slot.na.editor': '이 패널에는 편집기가 없음',
  'slot.na.here': '이 자리에서는 쓸 수 없음',
  'slot.na.monotone': '이 자리는 되돌아가지 않는 곡선이 필요',
  'slot.na.bounded': '이 자리는 0 … 1 안에 머무는 곡선이 필요',
  'slot.na.starts': '이 자리는 0에서 시작하는 곡선이 필요',
  'slot.na.arrives': '이 자리는 1에 도착하는 곡선이 필요',
  'slot.trait.monotone': '한 방향',
  'slot.trait.bounded': '0…1 안',
  'slot.trait.starts': '0에서 시작',
  'slot.trait.arrives': '1에 도착',
  'slot.traitsTip': '지금의 곡선을 그대로 잰 결과 (파라미터 · 연산자 포함). 불이 켜진 것이 참.',
  'slot.issue.soft': (list) => `이 자리는 다음 성질의 곡선에서 가장 잘 동작합니다: ${list}. 그래도 재생은 되며 범위 밖 값은 제한됩니다.`,
  'slot.issue.hard': (list) => `이 자리는 다음 성질의 곡선이 필요합니다: ${list}.`,
  'slot.makeBounded': '0…1 안에 두기',
  'slot.makeBoundedTip': '사슬 끝에 “접기” 연산자를 추가합니다 (0 … 1로 제한).',
  'slot.poly.y': (i) => `점 ${i} 높이`,
  'slot.line.none': '— 아직 선 없음 —',
  'slot.line.pickStudio': '스튜디오',
  'slot.line.pickLine': '선',
  'slot.line.update': '다시 읽기',
  'slot.line.follow': '따라가기',
  'slot.line.followTip': '켬: 원본이 바뀔 때마다 선을 다시 읽습니다. 끔: 지금의 사본을 유지합니다.',
  'slot.line.own': '같은 문서의 선은 저절로 따라가지 않습니다 (자기 꼬리를 쫓게 됨) — “다시 읽기”를 쓰세요.',
  'slot.env.line': '스튜디오의 선',
  'slot.line.updateTip': '원본 스튜디오에서 지금 선을 다시 읽습니다.',
  'slot.line.changed': '읽어 온 뒤로 원본 선이 바뀌었습니다 (따라가기 꺼짐).',
  'slot.line.missing': '원본 선이 더 이상 없습니다 — 저장된 사본을 씁니다.',
  'slot.line.from': (studio, name) => `${studio} · ${name}`,
  'slot.line.empty': '아직 선을 내놓는 스튜디오가 없습니다.',
  'slot.line.mean': '모든 선의 평균',
  'slot.line.editor': '에디터',
  'slot.recipe': '레시피',
  'slot.recipe.pick': '레시피…',
  'slot.recipe.family.shape': '모양 (함수 + 연산자)',
  'slot.recipe.family.law': '법칙이 만든 선 (카오스, 프랙탈)',
  'slot.recipe.family.mine': '내 레시피',
  'slot.recipe.na': '이 자리에서는 쓸 수 없음',
  'slot.recipe.save': '저장',
  'slot.recipe.saveTip': '이 함수와 연산자를 레시피로 저장합니다 (이 컴퓨터에). 같은 이름은 예전 것을 대체합니다.',
  'slot.recipe.name': '내 레시피 이름',
  'slot.recipe.delete': '삭제',
  'slot.recipe.deleteTip': '“내 레시피”에서 마지막으로 고른 레시피를 삭제합니다. 이미 그것을 쓰는 곡선은 바뀌지 않습니다.',
  'slot.recipe.failed': '이 레시피의 선을 만들지 못했습니다.',
  'slot.recipe.chainTip': '지금의 사슬: 원천, 그리고 켜져 있는 연산자 순서대로.',
  'recipe.step.reverse': '시간 반전',
  'recipe.step.inverse': '값 반전',
  'slot.ops': '연산자',
  'slot.ops.add': '+ 연산자',
  'slot.ops.none': '연산자 없음 — 함수 그대로.',
  'slot.ops.full': (n) => `연산자는 최대 ${n}개.`,
  'slot.ops.up': '먼저 적용',
  'slot.ops.down': '나중에 적용',
  'slot.ops.remove': '제거',
  'slot.ops.onTip': '이 연산자를 켜기 / 끄기 (목록에는 남음).',
  'slot.ops.order': '위에서 아래로 적용.',
  'curveOp.type.warp': '시간 왜곡 (f∘g)',
  'curveOp.type.repeat': '반복',
  'curveOp.type.wobble': '떨림 (+ 진동)',
  'curveOp.type.quantize': '양자화',
  'curveOp.type.smooth': '스무딩',
  'curveOp.type.fold': '접기 · 제한',
  'curveOp.type.induct': '관성 (유도)',
  'curveOp.type.fractalize': '프랙탈화 (자기 사본)',
  'curveOp.copies': '사본 수',
  'curveOp.scale': '사본 높이 d',
  'curveOp.depth': '깊이',
  'curveOp.sign': '부호',
  'curveOp.fractalize.same': '같게',
  'curveOp.fractalize.alternate': '번갈아 (+ − + −)',
  'curveOp.tau': '반응 시간',
  'curveOp.ring': '울림',
  'curveOp.engine': '왜곡 함수',
  'curveOp.amount': '정도',
  'curveOp.n': '반복 수',
  'curveOp.mode': '방식',
  'curveOp.amp': '깊이',
  'curveOp.freq': '주기 수',
  'curveOp.taper': '끝 줄임',
  'curveOp.steps': '단 수',
  'curveOp.width': '폭',
  'curveOp.lo': '아래',
  'curveOp.hi': '위',
  'curveOp.repeat.loop': '되풀이',
  'curveOp.repeat.stairs': '계단',
  'curveOp.repeat.pingpong': '왕복',
  'curveOp.fold.clamp': '자르기',
  'curveOp.fold.fold': '되접기',
  'curveOp.fold.wrap': '돌려 감기',
});

const H = (en, ko) => ({ en: { title: en[0], summary: en[1], detail: en[2] }, ko: { title: ko[0], summary: ko[1], detail: ko[2] } });
Object.assign(HELP_DB, {
  'slot.engine': H(
    ['Function', 'The curve this place follows — the same list in every studio.', 'Grouped by family. An entry that is greyed out cannot be used here; its reason is written beside it (for example “needs the spline editor”). Below the list: the function’s parameters, then the operators.'],
    ['함수', '이 자리가 따르는 곡선 — 모든 스튜디오에서 같은 목록.', '패밀리별로 묶여 있습니다. 회색 항목은 이 자리에서 쓸 수 없으며 사유가 옆에 적혀 있습니다 (예: “스플라인 편집기가 필요”). 목록 아래에 함수의 파라미터, 그 아래에 연산자가 있습니다.'],
  ),
  'slot.line': H(
    ['Line as a function', 'Use a pitch line of any studio (a Chaos orbit, a Wave ridge, a Fractal line, a Glissando voice …) as the curve.', 'Pick the studio and the line. The curve stores its own copy of the line (129 samples). With Follow on (the default) the copy is read again a moment after the source changes; with Follow off it stays until you press Update. A line of the same document is never followed by itself. Scale: “Start 0 → end 1” makes the line begin at 0 and arrive at 1; “Lowest 0 … highest 1” keeps its shape inside its own range.'],
    ['선을 함수로', '어느 스튜디오의 음고 선이든 (카오스 궤도, 웨이브 능선, 프랙탈 선, 글리산도 보이스 …) 곡선으로 씁니다.', '스튜디오와 선을 고르세요. 곡선은 선의 사본(표본 129개)을 저장합니다. 따라가기가 켜져 있으면(기본) 원본이 바뀐 직후에 사본을 다시 읽고, 꺼져 있으면 “다시 읽기”를 누를 때까지 그대로입니다. 같은 문서의 선은 저절로 따라가지 않습니다. 맞춤: “시작 0 → 끝 1”은 선이 0에서 시작해 1에 도착하게, “최저 0 … 최고 1”은 선 자체의 범위 안에서 모양을 유지합니다.'],
  ),
  'slot.ops': H(
    ['Operators', 'Small operations applied to the function, from top to bottom.', 'Time warp: the function is read through another function (f∘g). Repeat: loop, rising stairs or ping-pong. Wobble: an oscillation added on top. Quantize: value steps. Smooth: moving average. Fold / limit: clamp, fold back or wrap into a range. Inertia (induction): the curve resists change like the current in a coil — it lags behind sudden moves and, with Ringing, overshoots and settles. Fractalize: the whole curve, minus the straight line between its two ends, is added onto itself again — Copies times shorter and d times as high — once per Depth; the two ends and the joins stay where they were, d = 0 changes nothing, and Copies × |d| above 1 makes a rough (fractal) line. It is the Fractal Studio’s “FIF on a base curve” with equal pieces, usable on any curve. Each operator can be switched off without removing it. The order matters.'],
    ['연산자', '함수에 위에서 아래로 차례로 적용하는 작은 연산.', '시간 왜곡: 함수를 다른 함수를 통해 읽습니다 (f∘g). 반복: 되풀이 · 올라가는 계단 · 왕복. 떨림: 위에 진동을 더합니다. 양자화: 값 계단. 스무딩: 이동 평균. 접기 · 제한: 범위로 자르기 · 되접기 · 돌려 감기. 관성 (유도): 코일의 전류처럼 변화에 저항 — 갑작스러운 움직임을 뒤늦게 따라가고, 울림을 주면 지나쳤다가 자리 잡습니다. 프랙탈화: 양 끝을 잇는 직선을 뺀 곡선 전체를, 길이는 1/사본 수 · 높이는 d배로 줄여 깊이마다 자기 위에 다시 더합니다 — 양 끝과 이음점은 제자리에 남고, d = 0이면 변화가 없으며, 사본 수 × |d|가 1을 넘으면 거친(프랙탈) 선이 됩니다. 프랙탈 스튜디오의 “곡선 기준선 FIF”를 같은 길이 구간으로 쓴 것이며 어느 곡선에서나 쓸 수 있습니다. 각 연산자는 지우지 않고 끌 수 있습니다. 순서가 결과를 바꿉니다.'],
  ),
  'slot.recipe': H(
    ['Recipe', 'A ready-made chain: a source, then operators. Choosing one fills this place; every step stays editable.', 'Shapes combine a function with operators (an S-curve in 8 steps, a glide with a shiver …). “Made by a law” takes a line produced by a studio’s equations — a Lorenz orbit, a fractal coastline, the devil’s staircase — as a fixed copy. The line under the list shows the chain as it is now. Save keeps your own chain as a recipe on this computer (not in the project file); a curve keeps working without its recipe.'],
    ['레시피', '미리 만든 사슬: 원천, 그리고 연산자. 고르면 이 자리가 채워지고 모든 단계를 계속 고칠 수 있습니다.', '모양은 함수와 연산자를 조합합니다 (S자 8단 계단, 떨리는 글라이드 …). “법칙이 만든 선”은 스튜디오의 방정식이 만든 선 — 로렌츠 궤도, 프랙탈 해안선, 악마의 계단 — 을 고정 사본으로 가져옵니다. 목록 아래 줄은 지금의 사슬을 보여 줍니다. 저장은 직접 만든 사슬을 이 컴퓨터에 레시피로 보관합니다 (프로젝트 파일에는 들어가지 않음). 곡선은 레시피가 없어도 그대로 동작합니다.'],
  ),
  'slot.traits': H(
    ['Measured properties', 'What the curve is like right now.', 'One way = never goes back. Inside 0…1 = never leaves the range. Starts at 0 / arrives at 1 = its two ends. They are measured on the curve itself, with its parameters and operators.'],
    ['측정된 성질', '지금 곡선의 모습.', '한 방향 = 되돌아가지 않음. 0…1 안 = 범위를 벗어나지 않음. 0에서 시작 / 1에 도착 = 양 끝. 파라미터와 연산자를 포함한 곡선 자체를 잰 결과입니다.'],
  ),
  'slot.final': H(
    ['Final function', 'The function as it plays now, under the general formula.', 'f(t) is the engine with every slider value put in (folded into plain coefficients where that is exact; a polynomial is multiplied out). Each operator that is on adds one step — F₁, G₂ … — applied to the step before it, in list order. y(t) is the result with reverse (t → 1 − t) and inverse (1 − y). Multi-Morph lists each node E₁, E₂ … under the fold.'],
    ['최종 함수', '지금 연주되는 함수 — 일반식 바로 아래.', 'f(t)는 모든 슬라이더 값을 넣은 엔진 식입니다 (정확할 때는 계수로 정리, 다항식은 전개). 켜진 연산자마다 한 단계(F₁, G₂ …)가 앞 단계에 목록 순서대로 적용됩니다. y(t)는 뒤집기(t → 1 − t)와 반전(1 − y)까지 반영한 결과입니다. 다중 모핑은 합성식 아래에 노드 E₁, E₂ …를 적습니다.'],
  ),
});

const D = createDefaultCurveParams();
/** Keys an engine needs beyond its schema defaults. / 스키마 기본값 외에 엔진이 필요로 하는 키 */
const EXTRA_KEYS = { formula: ['formulaExpr', 'formulaVars', 'formulaNorm'], polynomial: ['polyPoints'] };

/** Fill the parameters an engine needs when a compact curve object does not have them yet. / 빠진 파라미터 채우기 */
export function seedEngineParams(curve, id = curve.engine) {
  for (const s of PARAM_SCHEMAS[id] || []) {
    if (curve[s.key] !== undefined) continue;
    if (s.key in D) curve[s.key] = deepClone(D[s.key]);
    else if ('default' in s) curve[s.key] = s.default;
  }
  for (const k of EXTRA_KEYS[id] || []) if (curve[k] === undefined) curve[k] = deepClone(D[k]);
  return curve;
}

// ==========================================================================
// Lines as functions / 선을 함수로
// ==========================================================================

/** Studios (and Manager instances) that offer lines. / 선을 내놓는 스튜디오 (인스턴스별) */
export function listCurveLineSources() {
  const out = [];
  for (const studio of listSendSources()) {
    const insts = listInstances().filter((i) => i.studio === studio);
    if (!insts.length) out.push({ value: `${studio}|`, studio, inst: null, label: `${t(`studio.${studio}`)} (${t('slot.line.editor')})` });
    for (const inst of insts) out.push({ value: `${studio}|${inst.id}`, studio, inst: inst.id, label: `${t(`studio.${studio}`)} · ${inst.name}${isFocused(inst) ? ' ●' : ''}` });
  }
  return out;
}

export { captureCurveLine, curveLineState };
startCurveLineFollow(); // followed lines are read again after every document change / 따라가는 선은 문서가 바뀔 때마다 다시 읽음

const lineName = (line) => (line.key === MEAN_LINE ? t('slot.line.mean') : line.name || String(line.key));

/**
 * Two selects — studio (or Manager instance), then one of its lines. `onTake(capture)` gets the line as
 * a sample table. `current()` = the stored reference to show as chosen (or null).
 * 선택 상자 둘 — 스튜디오(또는 인스턴스), 그 선. onTake(capture)로 선의 표본 표를 받음.
 * @returns {{ rows: HTMLElement[], empty: boolean, sync: () => void }}
 */
export function createLineSelects({ current = () => null, onTake, help = 'slot.line' }) {
  const sources = listCurveLineSources();
  if (!sources.length) return { rows: [el('p', { class: 'text-[11px] text-slate-500', text: t('slot.line.empty'), dataset: { help } })], empty: true, sync: () => {} };
  const ref = current();
  let pick = sources.find((s) => ref && s.value === `${ref.studio}|${ref.inst || ''}`) || sources[0];
  const lineSel = el('select', { class: `${STUDIO_SELECT} min-w-0 max-w-full`, dataset: { help } });
  const fillLines = () => {
    const lines = listSourceLines(pick.studio, pick.inst);
    lineSel.replaceChildren(el('option', { value: '', text: t('slot.line.none') }), ...lines.map((l) => el('option', { value: String(l.key), text: lineName(l) })));
    const r = current();
    lineSel.value = r && r.studio === pick.studio && (r.inst || null) === (pick.inst || null) && lines.some((l) => String(l.key) === String(r.line)) ? String(r.line) : '';
  };
  lineSel.addEventListener('keydown', (e) => e.stopPropagation());
  lineSel.addEventListener('change', () => {
    const key = lineSel.value;
    if (key === '') return;
    const line = listSourceLines(pick.studio, pick.inst).find((l) => String(l.key) === key);
    const cap = captureCurveLine({ studio: pick.studio, inst: pick.inst, line: key, name: line ? lineName(line) : key });
    if (cap) onTake(cap);
  });
  const studioSel = el('select', { class: `${STUDIO_SELECT} min-w-0 max-w-full`, dataset: { help }, on: { change: (e) => { pick = sources.find((s) => s.value === e.target.value) || pick; fillLines(); } } }, sources.map((s) => el('option', { value: s.value, text: s.label })));
  studioSel.addEventListener('keydown', (e) => e.stopPropagation());
  studioSel.value = pick.value;
  fillLines();
  const row = (labelKey, node) => el('label', { class: 'flex items-center justify-between gap-2 text-[11px] text-slate-300 min-w-0' }, [t(labelKey), node]);
  return { rows: [row('slot.line.pickStudio', studioSel), row('slot.line.pickLine', lineSel)], empty: false, sync: () => {} };
}

// ==========================================================================
// The component / 컴포넌트
// ==========================================================================

const LAST_MINE = new Map();
const SMALL_BTN = 'px-1.5 py-0.5 rounded border border-slate-700 bg-slate-900 hover:bg-slate-800 text-[11px] text-slate-300 leading-none';
/**
 * "Final function" readout: the curve's function with the values it plays now (modules/curve-final-formula.js).
 * Put it right under the engine's general formula. / 최종 함수 표시 — 엔진 일반식 바로 아래에 둔다.
 * @param {() => object|null} get   the curve object as it is now
 * @param {(fn: () => void) => void} push  register a sync callback
 */
export function createFinalFormula(get, push) {
  const body = el('code', { class: 'block font-mono text-[10px] leading-snug text-sky-200 whitespace-pre-wrap break-words', dataset: { finalFormula: '1' } });
  const box = el('div', { class: 'flex flex-col gap-0.5 rounded border border-sky-900/60 bg-slate-950/70 px-1.5 py-1 min-w-0', title: t('final.tip'), dataset: { help: 'slot.final' } }, [
    el('span', { class: 'text-[9px] uppercase tracking-wider text-sky-400/80', text: t('final.title') }),
    body,
  ]);
  let last = null;
  push(() => {
    const c = get();
    const txt = c ? finalCurveLines(c).join('\n') : '';
    if (txt === last) return;
    last = txt;
    body.textContent = txt;
    box.hidden = !txt;
  });
  return box;
}

/** The engine's general formula with the final function right under it. / 엔진 일반식 + 바로 아래 최종 함수 */
function formulaPair(get, push) {
  const general = el('code', { class: 'block font-mono text-[10px] text-slate-400 break-words', dataset: { help: 'slot.engine' } });
  let lastId = null;
  push(() => {
    const id = get()?.engine ?? null;
    if (id === lastId) return;
    lastId = id;
    general.textContent = getEngineDef(id)?.formula || '';
  });
  return el('div', { class: 'flex flex-col gap-1 min-w-0' }, [general, createFinalFormula(get, push)]);
}

const STALE_MS = 2000;

/**
 * @param {object} o
 * @param {string} o.slot                       slot name in CURVE_SLOTS (modules/engine-traits.js)
 * @param {string} o.key                        prefix of the undo-coalescing keys (one per place)
 * @param {() => object|null} o.get             the curve object as it is now
 * @param {(fn: (curve: object) => void, coalesceKey?: string|null) => void} o.edit  edit the curve object
 * @param {() => void} o.commit                 close the undo gesture
 * @param {(fn: () => void) => void} o.push     register a "sync from the document" callback of the studio
 * @param {string} [o.accent]                   slider accent class
 * @param {string} [o.help]                     help key of the place (parameters fall back to engine.<id>)
 * @param {boolean} [o.engine=true]             draw the engine list (false: the studio keeps its own tabs)
 * @param {boolean} [o.params=true]             draw the parameters (false: the place has its own; the line picker is still drawn)
 * @param {(curve: object, id: string) => void} [o.onEngine]  how the place switches engine (default: set + seed)
 * @param {boolean} [o.ops=true]                draw the operator list
 * @param {1|2|3} [o.opsLevel=2]                view level of the operator list
 * @param {boolean} [o.traits=true]             draw the measured properties
 * @param {boolean} [o.recipes=ops]             draw the recipe list (ready-made chains, save your own)
 * @param {boolean} [o.formula=params]         draw the general formula and the final function under it
 * @returns {HTMLElement}
 */
export function createCurveSlot({ slot, key, get, edit, commit, push, accent = '', help = 'slot.engine', engine = true, params = true, onEngine = null, ops = true, opsLevel = 2, traits = true, recipes = ops, formula = params }) {
  const studioId = String(slot).split('.')[0]; // the document this place belongs to / 이 자리가 속한 문서
  const root = el('div', { class: 'flex flex-col gap-1.5 min-w-0', dataset: { curveSlot: slot } });
  let local = [];
  let sig = null;
  let staleAt = 0;
  let lineState = 'none';
  // the recipe of “My recipes” chosen or saved last (Delete acts on it); kept per place, because a studio may rebuild its rack
  // 마지막으로 고르거나 저장한 내 레시피 — 스튜디오가 랙을 다시 지을 수 있으므로 자리별로 보관
  let lastMine = LAST_MINE.get(key) || null;
  const setLastMine = (r) => { lastMine = r; if (r) LAST_MINE.set(key, r); else LAST_MINE.delete(key); };
  const ctl = createStudioControls({ push: (fn) => local.push(fn), commit, accent, keyOf: (label, hlp, opts) => `${key}:${opts.id ?? label}`, probe: () => null });

  const signature = () => {
    const c = get();
    if (!c) return 'none';
    return [getLang(), c.engine, c.flowKind || '', (c.polyPoints || []).length, (c.formulaVars || []).map((v) => `${v.name}:${v.min}:${v.max}`).join(','), curveOpsSignature(c), c.lineRef ? `${c.lineRef.studio}|${c.lineRef.inst || ''}|${c.lineRef.line}` : ''].join('§');
  };

  const setEngine = (id) => {
    edit((c) => { if (onEngine) onEngine(c, id); else c.engine = id; seedEngineParams(c, id); });
    commit();
  };

  function engineSelect() {
    const list = slotEngines(slot);
    const groups = ENGINE_FAMILIES.map((fam) => {
      const items = list.filter((e) => e.family === fam);
      if (!items.length) return null;
      return el('optgroup', { label: t(`slot.family.${fam}`) }, items.map((e) => {
        const o = el('option', { value: e.id, text: e.ok ? getEngineLabel(e.id) : `${getEngineLabel(e.id)} — ${t(e.reasonKey)}` });
        if (!e.ok) o.disabled = true;
        return o;
      }));
    }).filter(Boolean);
    const s = el('select', { class: `${STUDIO_SELECT} min-w-0 max-w-full`, dataset: { help: 'slot.engine' }, on: { change: (e) => setEngine(e.target.value) } }, groups);
    s.addEventListener('keydown', (e) => e.stopPropagation());
    local.push(() => { if (document.activeElement !== s) s.value = String(get()?.engine ?? ''); });
    return el('label', { class: 'flex items-center justify-between gap-2 text-[11px] text-slate-300 min-w-0', dataset: { help: 'slot.engine' } }, [t('slot.engine'), s]);
  }

  function paramControls(c) {
    const out = [];
    const hlp = help || `engine.${c.engine}`;
    for (const s of PARAM_SCHEMAS[c.engine] || []) {
      if (!schemaVisible(s, c)) continue;
      if (!params && s.type !== 'line') continue;
      if (s.type === 'range') {
        out.push(ctl.slider(s.labelKey, hlp, () => num(get()?.[s.key], s.default), (val, ck) => edit((x) => {
          x[s.key] = s.integer ? Math.round(val) : val;
          if (x.symLock && s.key === 'x1') x.x2 = clamp(1 - x.x1, 0.52, 0.95);
          if (x.symLock && s.key === 'x2') x.x1 = clamp(1 - x.x2, 0.05, 0.48);
        }, ck), { id: `p:${s.key}`, min: s.softMin ?? s.min, max: s.softMax ?? s.max, step: s.step, integer: s.integer, def: s.default }));
      } else if (s.type === 'toggle') {
        const b = el('button', { class: `fx-toggle self-start ${STUDIO_BTN}`, dataset: { help: hlp }, on: { click: () => { edit((x) => { x[s.key] = !(x[s.key] ?? s.default); if (s.key === 'symLock' && x.symLock) x.x2 = clamp(1 - num(x.x1, 0.25), 0.52, 0.95); }); commit(); } } });
        local.push(() => { const on = !!(get()?.[s.key] ?? s.default); setToggle(b, on); b.textContent = s.offLabelKey && !on ? t(s.offLabelKey) : t(s.labelKey); });
        out.push(b);
      } else if (s.type === 'select') {
        out.push(ctl.labelled(s.labelKey, ctl.select(hlp, s.options.map((o) => [o.value, t(o.labelKey)]), () => get()?.[s.key] ?? s.default, (val) => edit((x) => { x[s.key] = val; })), s.key === 'lineFit' ? 'slot.line' : hlp));
      } else if (s.type === 'formula') {
        out.push(formulaControl());
      } else if (s.type === 'points') {
        out.push(...polyControls(c));
      } else if (s.type === 'line') {
        out.push(linePicker());
      }
    }
    return out;
  }

  function formulaControl() {
    // the variables are found in the formula: a new letter gets a slider, Enter / leaving the box drops unused ones
    // 변수는 수식에서 자동 인식: 새 글자 → 슬라이더, Enter / 칸을 떠나면 안 쓰는 변수 제거
    const fi = createFormulaInput({
      key: `${key}:formula`,
      get: () => get()?.formulaExpr ?? '',
      set: (text, ck) => edit((x) => setCurveFormulaExpr(x, text), ck),
      commit: () => { if (curveFormulaVarsStale(get())) edit((x) => { pruneCurveFormulaVars(x); }); commit(); },
      check: () => { const c = get(); return c ? compileCurveFormula(c) : { ok: true, error: null }; },
      push: (fn) => local.push(fn),
      help: 'engine.formula',
    });
    const vars = (get()?.formulaVars || []).map((fv, i) => {
      const getVar = () => get()?.formulaVars?.[i];
      return el('div', { class: 'flex flex-col gap-0.5' }, [
        ctl.slider(fv.name, 'engine.formula', () => num(getVar()?.value, 0), (val, ck) => edit((x) => { if (x.formulaVars?.[i]) x.formulaVars[i].value = val; }, ck), { id: `fv:${i}`, raw: true, min: fv.min, max: fv.max, step: Math.max(0.001, roundTo((fv.max - fv.min) / 200, 4)), def: fv.value }),
        formulaVarRange({ get: getVar, edit: (fn) => edit((x) => { if (x.formulaVars?.[i]) fn(x.formulaVars[i]); }), commit, push: (fn) => local.push(fn) }),
      ]);
    });
    return el('div', { class: 'flex flex-col gap-1' }, [fi.root, vars.length ? null : el('p', { class: 'text-[10px] text-slate-500', text: t('formula.noVars') }), ...vars].filter(Boolean));
  }

  function polyControls(c) {
    const pts = Array.isArray(c.polyPoints) && c.polyPoints.length ? c.polyPoints : D.polyPoints;
    return pts.map((_, i) => ctl.slider(t('slot.poly.y', i + 1), 'engine.polynomial', () => num(get()?.polyPoints?.[i]?.y, D.polyPoints[Math.min(i, D.polyPoints.length - 1)].y), (val, ck) => edit((x) => {
      if (!Array.isArray(x.polyPoints) || !x.polyPoints.length) x.polyPoints = deepClone(D.polyPoints);
      if (x.polyPoints[i]) x.polyPoints[i].y = val;
    }, ck), { id: `poly:${i}`, raw: true, min: -1, max: 2, step: 0.01 }));
  }

  function linePicker() {
    const sel = createLineSelects({
      current: () => get()?.lineRef || null,
      onTake: (cap) => { edit((x) => { x.lineY = cap.lineY; x.lineRef = cap.lineRef; if (!x.lineFit) x.lineFit = 'ends'; }); commit(); staleAt = 0; },
    });
    if (sel.empty) return sel.rows[0];
    const update = el('button', { class: STUDIO_BTN, text: t('slot.line.update'), title: t('slot.line.updateTip'), dataset: { help: 'slot.line' }, on: { click: () => { const r = get()?.lineRef; if (!r) return; const cap = captureCurveLine(r); if (!cap) return; edit((x) => { x.lineY = cap.lineY; x.lineRef = cap.lineRef; }); commit(); staleAt = 0; } } });
    const followBtn = el('button', { class: `fx-toggle ${STUDIO_BTN}`, text: t('slot.line.follow'), title: t('slot.line.followTip'), dataset: { help: 'slot.line' }, on: { click: () => { edit((x) => { x.lineFollow = x.lineFollow === false; }); commit(); staleAt = 0; } } });
    const note = el('span', { class: 'text-[10px] text-amber-300' });
    local.push(() => {
      const c = get();
      const now = performance.now();
      if (now - staleAt > STALE_MS) { staleAt = now; lineState = curveLineState(c); }
      const own = !!c?.lineRef && !!studioId && lineIsOwn(c.lineRef, studioId);
      setToggle(followBtn, c?.lineFollow !== false && !own);
      followBtn.disabled = own || lineState === 'none';
      followBtn.classList.toggle('opacity-40', followBtn.disabled);
      update.disabled = lineState === 'none' || lineState === 'missing';
      update.classList.toggle('opacity-40', update.disabled);
      update.classList.toggle('ring-1', lineState === 'changed');
      update.classList.toggle('ring-amber-400', lineState === 'changed');
      note.textContent = lineState === 'missing' ? t('slot.line.missing') : own ? t('slot.line.own') : lineState === 'changed' ? t('slot.line.changed') : '';
    });
    return el('div', { class: 'flex flex-col gap-1', dataset: { help: 'slot.line' } }, [
      ...sel.rows,
      el('div', { class: 'flex items-center gap-2 flex-wrap' }, [followBtn, update, note]),
    ]);
  }

  function recipeBlock() {
    const sel = el('select', { class: `${STUDIO_SELECT} min-w-0 max-w-full`, dataset: { help: 'slot.recipe' } });
    const note = el('span', { class: 'text-[10px] text-amber-300', dataset: { recipeNote: '1' } });
    const fill = () => {
      const all = listRecipes(slot);
      sel.replaceChildren(el('option', { value: '', text: t('slot.recipe.pick') }), ...RECIPE_FAMILIES.map((fam) => {
        const items = all.filter((r) => r.family === fam);
        if (!items.length) return null;
        return el('optgroup', { label: t(`slot.recipe.family.${fam}`) }, items.map((r) => {
          const o = el('option', { value: r.id, text: r.fits ? recipeName(r) : `${recipeName(r)} — ${t('slot.recipe.na')}` });
          if (!r.fits) o.disabled = true;
          return o;
        }));
      }).filter(Boolean));
      sel.value = '';
    };
    sel.addEventListener('keydown', (e) => e.stopPropagation());
    sel.addEventListener('change', () => {
      const r = findRecipe(sel.value);
      sel.value = '';
      if (!r) return;
      setLastMine(r.family === 'mine' ? r : null); // before the edit: the edit redraws this block / 편집이 이 블록을 다시 그리므로 먼저
      del.hidden = !lastMine;
      let ok = true;
      edit((x) => { ok = applyRecipe(x, r); });
      commit();
      if (!ok) root.querySelector('[data-recipe-note]')?.replaceChildren(t('slot.recipe.failed'));
      staleAt = 0;
    });
    const name = el('input', { type: 'text', spellcheck: false, placeholder: t('slot.recipe.name'), maxLength: 60, class: 'min-w-0 flex-1 px-1.5 py-1 rounded bg-slate-950 border border-slate-700 text-[11px] text-slate-200', dataset: { help: 'slot.recipe' } });
    name.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') save.click(); });
    const save = el('button', { class: STUDIO_BTN, text: t('slot.recipe.save'), title: t('slot.recipe.saveTip'), dataset: { help: 'slot.recipe' }, on: { click: () => {
      const c = get();
      const nm = name.value.trim();
      if (!c || !nm) { name.focus(); return; }
      const r = saveUserRecipe(c, nm);
      if (!r) return;
      name.value = '';
      setLastMine(r);
      del.hidden = false;
      fill();
    } } });
    const del = el('button', { class: STUDIO_BTN, text: t('slot.recipe.delete'), title: t('slot.recipe.deleteTip'), dataset: { help: 'slot.recipe' }, on: { click: () => { if (!lastMine) return; deleteUserRecipe(lastMine.id); setLastMine(null); del.hidden = true; fill(); } } });
    del.hidden = !lastMine;
    const chain = el('div', { class: 'text-[10px] font-mono text-slate-400 break-words', title: t('slot.recipe.chainTip'), dataset: { help: 'slot.recipe', curveChain: '1' } });
    let lastChain = '';
    local.push(() => { const txt = describeCurveSteps(get()).join(' → '); if (txt !== lastChain) { lastChain = txt; chain.textContent = txt; } });
    fill();
    return el('div', { class: 'flex flex-col gap-1', dataset: { help: 'slot.recipe', curveRecipe: '1' } }, [
      el('label', { class: 'flex items-center justify-between gap-2 text-[11px] text-slate-300 min-w-0' }, [t('slot.recipe'), sel]),
      chain,
      lvl(2, el('div', { class: 'flex items-center gap-1.5 min-w-0' }, [name, save, del])),
      note,
    ]);
  }

  function opCard(op, i, total) {
    const getOp = () => get()?.ops?.[i];
    const editOp = (fn, ck = null) => edit((x) => { if (x.ops?.[i]) fn(x.ops[i], x); }, ck);
    const onBtn = el('button', { class: `fx-toggle ${SMALL_BTN}`, text: t(`curveOp.type.${op.type}`), title: t('slot.ops.onTip'), dataset: { help: 'slot.ops' }, on: { click: () => { editOp((o) => { o.on = o.on === false; }); commit(); } } });
    local.push(() => setToggle(onBtn, getOp()?.on !== false));
    const move = (d) => () => { edit((x) => { const j = i + d; if (!x.ops || j < 0 || j >= x.ops.length) return; [x.ops[i], x.ops[j]] = [x.ops[j], x.ops[i]]; }); commit(); };
    const icon = (text, title, fn, off = false) => { const b = el('button', { class: SMALL_BTN, text, title, 'aria-label': title, dataset: { help: 'slot.ops' }, on: { click: fn } }); if (off) { b.disabled = true; b.classList.add('opacity-30'); } return b; };
    const rows = OP_SCHEMAS[op.type].map((s) => {
      if (s.type === 'range') return ctl.slider(s.labelKey, 'slot.ops', () => num(getOp()?.[s.key], s.default), (val, ck) => editOp((o) => { o[s.key] = s.integer ? Math.round(val) : val; if (o.type === 'fold' && o.hi - o.lo < 0.01) { if (s.key === 'lo') o.hi = o.lo + 0.01; else o.lo = o.hi - 0.01; } }, ck), { id: `op${i}:${s.key}`, min: s.min, max: s.max, step: s.step, integer: s.integer, def: s.default, compact: true });
      return ctl.labelled(s.labelKey, ctl.select('slot.ops', s.options.map((o) => [o.value, t(o.labelKey)]), () => getOp()?.[s.key] ?? s.default, (val) => editOp((o) => { o[s.key] = val; })), 'slot.ops');
    });
    const body = el('div', { class: 'grid grid-cols-1 gap-1' }, rows);
    local.push(() => { body.classList.toggle('opacity-40', getOp()?.on === false); });
    return el('div', { class: 'rounded-lg border border-slate-800 bg-slate-950/50 p-1.5 flex flex-col gap-1', dataset: { curveOp: op.type } }, [
      el('div', { class: 'flex items-center gap-1' }, [
        el('span', { class: 'text-[10px] font-mono text-slate-500 w-3', text: String(i + 1) }),
        onBtn,
        el('span', { class: 'flex-1' }),
        icon('↑', t('slot.ops.up'), move(-1), i === 0),
        icon('↓', t('slot.ops.down'), move(1), i === total - 1),
        icon('✕', t('slot.ops.remove'), () => { edit((x) => { x.ops.splice(i, 1); if (!x.ops.length) delete x.ops; }); commit(); }),
      ]),
      body,
    ]);
  }

  function opsBlock(c) {
    const list = Array.isArray(c.ops) ? c.ops : [];
    const full = list.length >= MAX_CURVE_OPS;
    const add = el('select', { class: `${STUDIO_SELECT} min-w-0`, title: full ? t('slot.ops.full', MAX_CURVE_OPS) : '', dataset: { help: 'slot.ops' }, on: { change: (e) => {
      const tp = e.target.value;
      e.target.value = '';
      if (!CURVE_OP_TYPES.includes(tp)) return;
      edit((x) => { if (!Array.isArray(x.ops)) x.ops = []; if (x.ops.length < MAX_CURVE_OPS) x.ops.push(createCurveOp(tp)); });
      commit();
    } } }, [el('option', { value: '', text: t('slot.ops.add') }), ...CURVE_OP_TYPES.map((tp) => el('option', { value: tp, text: t(`curveOp.type.${tp}`) }))]);
    add.addEventListener('keydown', (e) => e.stopPropagation());
    add.disabled = full;
    return lvl(opsLevel, el('div', { class: 'flex flex-col gap-1 border-t border-slate-800 pt-1.5', dataset: { help: 'slot.ops', curveOps: '1' } }, [
      el('div', { class: 'flex items-center justify-between gap-2' }, [
        el('span', { class: 'text-[11px] font-semibold text-slate-300', text: t('slot.ops') }),
        add,
      ]),
      list.length ? el('span', { class: 'text-[10px] text-slate-500', text: t('slot.ops.order') }) : el('span', { class: 'text-[10px] text-slate-500', text: t('slot.ops.none') }),
      ...list.map((op, i) => opCard(op, i, list.length)),
    ]));
  }

  function traitsRow() {
    const chips = TRAIT_KEYS.map((k) => {
      const chip = el('span', { class: 'px-1.5 py-0.5 rounded text-[10px] border', text: t(`slot.trait.${k}`), dataset: { trait: k } });
      return chip;
    });
    const note = el('span', { class: 'text-[10px] text-amber-300' });
    const fix = el('button', { class: STUDIO_BTN, text: t('slot.makeBounded'), title: t('slot.makeBoundedTip'), dataset: { help: 'slot.ops' }, on: { click: () => { edit((x) => { if (!Array.isArray(x.ops)) x.ops = []; if (x.ops.length < MAX_CURVE_OPS) x.ops.push(createCurveOp('fold')); }); commit(); } } });
    let lastJson = '';
    local.push(() => {
      const c = get();
      if (!c) return;
      const json = JSON.stringify(c, (k, v) => (k === 'lineRef' ? undefined : v));
      if (json === lastJson) return;
      lastJson = json;
      const tr = measureCurveTraits(c);
      chips.forEach((chip, i) => {
        const on = tr[TRAIT_KEYS[i]];
        chip.className = `px-1.5 py-0.5 rounded text-[10px] border ${on ? 'border-emerald-700 bg-emerald-900/40 text-emerald-200' : 'border-slate-800 text-slate-600 line-through'}`;
        chip.dataset.on = on ? '1' : '0';
      });
      const issues = curveSlotIssues(slot, c, tr);
      const hard = issues.filter((x) => x.hard);
      const names = (list) => list.map((x) => t(`slot.trait.${x.key}`)).join(', ');
      note.textContent = hard.length ? t('slot.issue.hard', names(hard)) : issues.length ? t('slot.issue.soft', names(issues)) : '';
      fix.hidden = !issues.some((x) => x.key === 'bounded');
    });
    return lvl(2, el('div', { class: 'flex flex-col gap-1', dataset: { help: 'slot.traits' } }, [
      el('div', { class: 'flex flex-wrap items-center gap-1', title: t('slot.traitsTip') }, chips),
      el('div', { class: 'flex flex-wrap items-center gap-2' }, [note, fix]),
    ]));
  }

  function render() {
    local = [];
    const c = get();
    if (!c) { root.replaceChildren(); return; }
    root.replaceChildren(...[
      recipes && recipeBlock(),
      engine && engineSelect(),
      formula && formulaPair(get, (fn) => local.push(fn)),
      ...paramControls(c),
      ops && opsBlock(c),
      traits && traitsRow(),
    ].filter(Boolean));
  }

  push(() => {
    if (!root.isConnected && sig !== null) return; // an old rack that was replaced / 교체된 옛 랙
    const s = signature();
    if (s !== sig) { sig = s; render(); }
    for (const fn of local) fn();
  });
  return root;
}
