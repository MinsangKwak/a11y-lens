'use strict';
// 속성 테스트 도구. 사례를 손으로 고르지 않고 무작위 입력 수백 건에 같은 성질이 성립하는지 본다.
// 의존성 없이 둔다. 씨앗을 고정해 같은 입력이 다시 나오고, 실패하면 씨앗과 입력을 알려 준다.
// PROP_SEED 로 씨앗을, PROP_RUNS 로 횟수를 바꿔 더 넓게 돌릴 수 있다.

const SEED = Number(process.env.PROP_SEED) || 20261130;
const RUNS = Number(process.env.PROP_RUNS) || 0;

// mulberry32. 씨앗 하나로 같은 수열을 낸다
export const rng = (seed = SEED) => {
  let state = seed | 0;
  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const r = {
    float: () => next(),
    // 양 끝을 포함한 정수
    int: (min, max) => min + Math.floor(next() * (max - min + 1)),
    bool: (p = 0.5) => next() < p,
    pick: (list) => list[Math.floor(next() * list.length)],
    array: (make, max = 8, min = 0) => Array.from({ length: r.int(min, max) }, () => make(r)),
    string: (alphabet, max = 12, min = 0) => Array.from({ length: r.int(min, max) }, () => r.pick([...alphabet])).join(''),
    bytes: (max = 64) => Uint8Array.from({ length: r.int(0, max) }, () => r.int(0, 255)),
    hex: () => '#' + r.int(0, 0xffffff).toString(16).padStart(6, '0'),
  };
  return r;
};

// 무작위 입력 runs 건에 check 가 성립하는지 본다. check 는 실패하면 던진다
export const forAll = async (make, check, { runs = 300, seed = SEED } = {}) => {
  const r = rng(seed);
  const total = RUNS || runs;
  for (let i = 0; i < total; i += 1) {
    const value = make(r);
    try {
      await check(value);
    } catch (error) {
      let shown;
      try { shown = JSON.stringify(value); } catch { shown = String(value); }
      error.message = `반례(씨앗 ${seed}, ${i + 1}번째): ${String(shown).slice(0, 600)}\n${error.message}`;
      throw error;
    }
  }
};
