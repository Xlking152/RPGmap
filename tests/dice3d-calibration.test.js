import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_3D_DICE_PER_ROLL,
  extractDice3dRollQueue,
  getDice3dSpec,
  resolveTargetFace,
  splitPercentileValue,
} from '../src/contracts/dice3d.js';
import { getPolyhedronData } from '../src/ui/dice3d/geometry.js';
import {
  buildFaceMaterialRemap,
  detectLandedFaceIndex,
  rotateVectorByQuaternion,
  simulateDiceRoll,
} from '../src/ui/dice3d/physics.js';

test('d100 percentile splitting maps 1..100 into tens (00..90) and ones (0..9)', () => {
  const cases = [
    [100, '00', '0', 0, 0],
    [1, '00', '1', 0, 1],
    [7, '00', '7', 0, 7],
    [10, '10', '0', 10, 0],
    [40, '40', '0', 40, 0],
    [73, '70', '3', 70, 3],
    [99, '90', '9', 90, 9],
  ];
  for (const [value, tensLabel, onesLabel, tensValue, onesValue] of cases) {
    const split = splitPercentileValue(value);
    assert.equal(split.originalValue, value);
    assert.equal(split.tensLabel, tensLabel);
    assert.equal(split.onesLabel, onesLabel);
    assert.equal(split.tensValue, tensValue);
    assert.equal(split.onesValue, onesValue);
  }
});

test('extractDice3dRollQueue preserves dropped/isExplodedRoll/crit flags and splits d100', () => {
  const payload = {
    kind: 'dice-roll',
    label: '精准检定',
    roll: {
      terms: [
        {
          kind: 'dice',
          sides: 20,
          dice: [
            { value: 20, dropped: false, isExplodedRoll: false, critSuccess: true, critFail: false },
            { value: 1, dropped: true, isExplodedRoll: false, critSuccess: false, critFail: true },
          ],
        },
        {
          kind: 'dice',
          sides: 10,
          dice: [
            { value: 10, dropped: false, exploded: true, isExplodedRoll: false, critSuccess: true, critFail: false },
            { value: 7, dropped: false, exploded: false, isExplodedRoll: true, critSuccess: false, critFail: false },
          ],
        },
        {
          kind: 'dice',
          sides: 100,
          dice: [
            { value: 73, dropped: false, isExplodedRoll: false, critSuccess: false, critFail: false },
          ],
        },
        {
          kind: 'dice',
          sides: 5, // 非标准 3D 骰应静默跳过
          dice: [{ value: 3 }],
        },
      ],
    },
  };

  const queue = extractDice3dRollQueue(payload);
  assert.equal(queue.truncated, false);
  assert.equal(queue.omittedCount, 0);
  assert.equal(queue.hasExplodedWave, true);
  assert.equal(queue.items.length, 6);

  assert.equal(queue.items[0].dieType, 'd20');
  assert.equal(queue.items[0].value, 20);
  assert.equal(queue.items[0].critSuccess, true);
  assert.equal(queue.items[0].dropped, false);
  assert.equal(queue.items[0].wave, 0);

  assert.equal(queue.items[1].dieType, 'd20');
  assert.equal(queue.items[1].value, 1);
  assert.equal(queue.items[1].dropped, true);
  assert.equal(queue.items[1].critFail, true);

  assert.equal(queue.items[3].dieType, 'd10');
  assert.equal(queue.items[3].isExplodedRoll, true);
  assert.equal(queue.items[3].wave, 1);

  assert.equal(queue.items[4].dieType, 'd100-tens');
  assert.equal(queue.items[4].targetLabel, '70');
  assert.equal(queue.items[5].dieType, 'd100-ones');
  assert.equal(queue.items[5].targetLabel, '3');
  assert.equal(queue.items[4].pairId, queue.items[5].pairId);
});

test('extractDice3dRollQueue handles MCP dice-roll-batch and enforces 24-die cap without half-splitting d100', () => {
  const batchPayload = {
    kind: 'dice-roll-batch',
    label: 'MCP 批量检定',
    results: [
      {
        label: '攻击',
        terms: [{ kind: 'dice', sides: 20, dice: [{ value: 15 }] }],
      },
      {
        label: '火球伤害',
        terms: [{ kind: 'dice', sides: 6, dice: Array.from({ length: 30 }, (_, i) => ({ value: (i % 6) + 1 })) }],
      },
    ],
  };

  const queue = extractDice3dRollQueue(batchPayload);
  assert.equal(queue.items.length, MAX_3D_DICE_PER_ROLL);
  assert.equal(queue.totalExtracted, 31);
  assert.equal(queue.truncated, true);
  assert.equal(queue.omittedCount, 7);

  // 13 颗 d100 共 26 颗物理骰，截断后应为 24 颗（12 对），绝不拆出半颗 d100
  const d100Payload = {
    kind: 'dice-roll',
    roll: {
      terms: [{ kind: 'dice', sides: 100, dice: Array.from({ length: 13 }, (_, i) => ({ value: i + 1 })) }],
    },
  };
  const d100Queue = extractDice3dRollQueue(d100Payload);
  assert.equal(d100Queue.items.length, 24);
  assert.equal(d100Queue.truncated, true);
  assert.equal(d100Queue.omittedCount, 2);
});

test('Physics simulation & face-remap calibration match 100% for d4/d6/d8/d10/d12/d20/d100', () => {
  const dieCases = [
    { dieType: 'd4', testValues: [1, 2, 3, 4] },
    { dieType: 'd6', testValues: [1, 3, 6] },
    { dieType: 'd8', testValues: [1, 5, 8] },
    { dieType: 'd10', testValues: [1, 6, 10] },
    { dieType: 'd12', testValues: [1, 7, 12] },
    { dieType: 'd20', testValues: [1, 13, 20] },
    { dieType: 'd100-tens', testValues: [0, 40, 90] },
    { dieType: 'd100-ones', testValues: [0, 5, 9] },
  ];

  let seedCounter = 1001;
  for (const { dieType, testValues } of dieCases) {
    const spec = getDice3dSpec(dieType);
    const poly = getPolyhedronData(dieType);
    assert.equal(poly.faceCount, spec.faceCount);
    assert.equal(poly.faceNormals.length, spec.faceCount);

    for (const value of testValues) {
      seedCounter += 37;
      const target = resolveTargetFace(dieType, value);
      assert.ok(target, `target face should resolve for ${dieType}:${value}`);

      const sim = simulateDiceRoll([
        {
          id: `${dieType}-${value}`,
          dieType,
          sides: spec.sides,
          value,
          targetFaceIndex: target.faceIndex,
          targetLabel: target.label,
          wave: 0,
        },
      ], { seed: seedCounter });

      assert.equal(sim.results.length, 1);
      const res = sim.results[0];
      assert.ok(res.frames.length > 0);
      assert.equal(detectLandedFaceIndex(dieType, res.finalQuaternion), res.landedFaceIndex);

      // 校准映射必须是严格双射且落地检测面 100% 匹配目标权威点数
      const sorted = [...res.faceRemap].sort((a, b) => a - b);
      assert.deepEqual(sorted, Array.from({ length: spec.faceCount }, (_, idx) => idx));
      assert.equal(res.faceRemap[res.landedFaceIndex], target.faceIndex);
      assert.equal(spec.labels[res.faceRemap[res.landedFaceIndex]], target.label);

      // 验证 d4 底面法线朝下、其余多面体朝上面法线朝上
      const worldNormal = rotateVectorByQuaternion(poly.faceNormals[res.landedFaceIndex], res.finalQuaternion);
      if (dieType === 'd4') {
        assert.ok(worldNormal[1] < -0.5, `d4 landed bottom face should point down, got y=${worldNormal[1]}`);
      } else {
        assert.ok(worldNormal[1] > 0.5, `${dieType} landed top face should point up, got y=${worldNormal[1]}`);
      }
    }
  }
});

test('Exploded rolls simulate in wave 1 with positive startDelay after wave 0', () => {
  const queue = extractDice3dRollQueue({
    kind: 'dice-roll',
    roll: {
      terms: [{
        kind: 'dice',
        sides: 10,
        dice: [
          { value: 10, exploded: true, isExplodedRoll: false },
          { value: 8, exploded: false, isExplodedRoll: true },
        ],
      }],
    },
  });

  const sim = simulateDiceRoll(queue.items, { seed: 4242 });
  assert.equal(sim.results.length, 2);
  assert.equal(sim.results[0].startDelay, 0);
  assert.ok(sim.results[1].startDelay > 0, 'exploded roll should launch in delayed second wave');
  assert.equal(
    buildFaceMaterialRemap('d10', sim.results[1].landedFaceIndex, sim.results[1].targetFaceIndex)[sim.results[1].landedFaceIndex],
    sim.results[1].targetFaceIndex,
  );
});

test('L2 .glb faceNormals q_fix aligns arbitrary model target face with landed world normal (q_render = q_sim * q_fix)', async () => {
  const {
    computeGlbFaceFixQuaternion,
    createGlbDiceLoader,
    multiplyQuaternions,
    resolveGlbTargetFaceNormal,
  } = await import('../src/ui/dice3d/glb-loader.js');

  const sampleNormals = {
    '1': [0, 1, 0],
    '6': [0, -1, 0],
    '13': [0.57735, 0.57735, -0.57735],
    '20': [-0.3568, 0.9342, 0],
  };

  for (const [dieType, targetValue, label] of [
    ['d6', 1, '1'],
    ['d6', 6, '6'],
    ['d20', 13, '13'],
    ['d20', 20, '20'],
  ]) {
    const spec = getDice3dSpec(dieType);
    const poly = getPolyhedronData(dieType);
    const target = resolveTargetFace(dieType, targetValue);
    const sim = simulateDiceRoll([{
      id: `glb-${dieType}-${targetValue}`,
      dieType,
      sides: spec.sides,
      value: targetValue,
      targetFaceIndex: target.faceIndex,
      targetLabel: label,
      wave: 0,
    }], { seed: 7000 + targetValue * 19 });

    const res = sim.results[0];
    const landedNormal = poly.faceNormals[res.landedFaceIndex];
    const targetNormal = resolveGlbTargetFaceNormal(sampleNormals, label, targetValue);
    assert.ok(targetNormal);

    const qFix = computeGlbFaceFixQuaternion(targetNormal, landedNormal);
    const qRender = multiplyQuaternions(res.finalQuaternion, qFix);

    const expectedWorldNormal = rotateVectorByQuaternion(landedNormal, res.finalQuaternion);
    const actualGlbWorldNormal = rotateVectorByQuaternion(targetNormal, qRender);
    const dot = expectedWorldNormal[0] * actualGlbWorldNormal[0]
      + expectedWorldNormal[1] * actualGlbWorldNormal[1]
      + expectedWorldNormal[2] * actualGlbWorldNormal[2];
    assert.ok(dot > 0.9999, `${dieType} target=${label} should align with landed normal, got dot=${dot}`);
  }

  // 验证 404 与超时情况下平滑降级返回 null，不抛异常
  const loader404 = createGlbDiceLoader({
    timeoutMs: 200,
    fetchImpl: async () => ({ ok: false, status: 404 }),
  });
  assert.equal(await loader404.instantiateDieModel({ url: '/api/dice-packs/demo/missing.glb' }), null);

  const loaderTimeout = createGlbDiceLoader({
    timeoutMs: 200,
    fetchImpl: async (_url, { signal }) => new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(new Error('aborted')));
    }),
  });
  assert.equal(await loaderTimeout.instantiateDieModel({ url: '/api/dice-packs/demo/slow.glb' }), null);
});
